const { tr: __tr } = require('../../utils/textI18n');
const E = require('../../utils/emojis');
const autoHealer = require('../../services/aiAutoHealer');
const { t } = require('../../utils/lang');
const { ChannelType, PermissionFlagsBits, ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder, ModalBuilder, TextInputBuilder, TextInputStyle, AttachmentBuilder, StringSelectMenuBuilder, UserSelectMenuBuilder } = require('discord.js');
const db = require('../../database');
const embedUtil = require('../../utils/embed');
const logger = require('../../utils/logger');
const config = require('../../config.json');
const caseService = require('../../services/caseService');
const moderationCenter = require('../../services/moderationCenter');
const antiAbuse = require('../../utils/antiAbuse');
const metrics = require('../../utils/metrics');
const { reportError } = require('../../utils/errorReporter');

// قفل لحظي ضد الضغط المزدوج: يمنع إنشاء تذكرتين بنفس اللحظة لنفس العضو
const _ticketCreating = new Set();

// 🔒 جلسات الكابتشا بالذاكرة — الجواب لا يُخبز في customId (كان يمكن كسره من أدوات المطوّر)
const captchaSessions = new Map(); // token -> { userId, guildId, type, answer, expires }
const crypto = require('crypto');

// تنظيف الجلسات المنتهية
function _pruneCaptchaSessions() {
  const now = Date.now();
  for (const [k, v] of captchaSessions) {
    if (!v || v.expires < now) captchaSessions.delete(k);
  }
}

// 🎫 Sprint 2: جلسات نموذج ما قبل فتح التذكرة (Modal Intake Form)
const _ticketFormSessions = new Map(); // token -> { userId, guildId, panelId, selectedCategoryType, categoryLabel, questions, expires }
function _pruneTicketFormSessions() {
  const now = Date.now();
  for (const [k, v] of _ticketFormSessions) {
    if (!v || v.expires < now) _ticketFormSessions.delete(k);
  }
}

function _isTicketsEnabled(settings) {
  if (!settings) return false;
  const v = settings.tickets_enabled;
  if (v === undefined || v === null || v === '') return false;
  return !['0', 'false', 'off', 'no'].includes(String(v).toLowerCase()) && Number(v) !== 0;
}

function _isTicketRatingEnabled(settings) {
  if (!settings) return true;
  const v = settings.ticket_rating_enabled;
  if (v === undefined || v === null || v === '') return true;
  return !['0', 'false', 'off', 'no'].includes(String(v).toLowerCase()) && Number(v) !== 0;
}

function _getTicketFormQuestions(guildId) {
  try {
    let raw = null;
    try { raw = db.getGuildFeature ? db.getGuildFeature(guildId, 'ticket_form', null) : null; } catch (e) {}
    if (!raw) {
      try {
        const row = db.db.prepare('SELECT feature_value FROM nebula_guild_features WHERE guild_id = ? AND feature_key = ?').get(String(guildId), 'ticket_form');
        raw = row?.feature_value || null;
      } catch (e) {}
    }
    if (!raw) return [];
    let parsed = raw;
    if (typeof raw === 'string') {
      try { parsed = JSON.parse(raw); } catch (e) { return []; }
    }
    const qs = Array.isArray(parsed) ? parsed : (parsed && Array.isArray(parsed.questions) ? parsed.questions : []);
    return qs.map(q => {
      if (typeof q === 'string') return { text: q.trim(), type: 'paragraph' };
      if (q && typeof q === 'object') return { text: String(q.text || q.question || '').trim(), type: q.type === 'short' ? 'short' : 'paragraph' };
      return null;
    }).filter(q => q && q.text).slice(0, 5);
  } catch (e) { return []; }
}

async function _findExistingTicketChannel(interaction, cleanCategory) {
  let existingTicket = null;
  try {
    const _open = db.getUserActiveTickets ? db.getUserActiveTickets(interaction.guild.id, interaction.user.id) : [];
    if (_open && _open.length) {
      for (const _tk of _open) {
        try {
          const _ch = interaction.guild.channels.cache.get(_tk.channel_id) || await interaction.guild.channels.fetch(_tk.channel_id).catch(() => null);
          if (_ch) { existingTicket = _ch; break; }
          // صف يتيم (القناة محذوفة يدوياً) — أغلقه لتنظيف السجل
          try { if (db.closeTicket) db.closeTicket(_tk.channel_id, null, 'channel-deleted'); } catch {}
        } catch {}
      }
    }
  } catch {}
  if (!existingTicket) {
    existingTicket = interaction.guild.channels.cache.find(
      c => c.name === `ticket-${interaction.user.username.toLowerCase()}` ||
        c.name === `ticket-${cleanCategory}-${interaction.user.username.toLowerCase()}` ||
        c.name.startsWith(`ticket-`) && c.name.endsWith(interaction.user.id.slice(-4))
    ) || null;
  }
  return existingTicket;
}

// إنشاء قناة التذكرة + رسالة الترحيب (يُستدعى بعد deferReply من الزر/القائمة أو من إرسال النموذج)
async function _createTicketChannel(interaction, client, ctx) {
  if (_ticketCreating.has(interaction.user.id)) {
    return interaction.editReply({
      content: E.timeout + E.timeout + __tr(' تذكرتك قيد الإنشاء الآن — انتظر لحظات.')
    }).catch(() => {});
  }
  _ticketCreating.add(interaction.user.id);
  try {
    const { panel, settings, selectedCategoryType, categoryLabel, catConfig, formAnswers } = ctx;
    let supportRoleId = catConfig?.role || panel?.support_role || settings.support_role || settings.ticket_role;
    let categoryId = catConfig?.category || panel?.category_id || settings.ticket_category;

    // تحقق مبكر: صلاحية إدارة القنوات + تجاهل رتبة/فئة محذوفة (رسالة واضحة بدل التعليق)
    try {
      const _me = interaction.guild.members.me || await interaction.guild.members.fetchMe().catch(() => null);
      if (!_me || !_me.permissions.has(PermissionFlagsBits.ManageChannels)) {
        _ticketCreating.delete(interaction.user.id);
        return interaction.editReply({ content: E.error + E.error + ' البوت يفتقد صلاحية **إدارة القنوات (Manage Channels)** — فعّلها من إعدادات السيرفر ثم أعد المحاولة.' }).catch(() => {});
      }
    } catch {}
    try {
      if (supportRoleId && !interaction.guild.roles.cache.has(String(supportRoleId))) {
        const _fr = await interaction.guild.roles.fetch(String(supportRoleId)).catch(() => null);
        if (!_fr) supportRoleId = null;
      }
    } catch {}
    try {
      if (categoryId) {
        const _c = interaction.guild.channels.cache.get(String(categoryId)) || await interaction.guild.channels.fetch(String(categoryId)).catch(() => null);
        if (!_c || _c.type !== ChannelType.GuildCategory) categoryId = null;
      }
    } catch { categoryId = null; }

    // رقم التذكرة للاسم — createTicket يتولى العدّ الرسمي وحده (منع القفز المزدوج)
    const ticketNum = (settings.ticket_counter || 0) + 1;
    const channelName = `ticket-${ticketNum}`;

    const permissionOverwrites = [
      {
        id: interaction.guild.id,
        deny: [PermissionFlagsBits.ViewChannel]
      },
      {
        id: interaction.user.id,
        allow: [
          PermissionFlagsBits.ViewChannel,
          PermissionFlagsBits.SendMessages,
          PermissionFlagsBits.AttachFiles,
          PermissionFlagsBits.ReadMessageHistory,
          PermissionFlagsBits.EmbedLinks
        ]
      },
      {
        id: client.user.id,
        allow: [
          PermissionFlagsBits.ViewChannel,
          PermissionFlagsBits.SendMessages,
          PermissionFlagsBits.ManageChannels,
          PermissionFlagsBits.ManageMessages,
          PermissionFlagsBits.EmbedLinks,
          PermissionFlagsBits.AttachFiles
        ]
      }
    ];

    if (supportRoleId) {
      permissionOverwrites.push({
        id: supportRoleId,
        allow: [
          PermissionFlagsBits.ViewChannel,
          PermissionFlagsBits.SendMessages,
          PermissionFlagsBits.AttachFiles,
          PermissionFlagsBits.ReadMessageHistory,
          PermissionFlagsBits.EmbedLinks
        ]
      });
    }

    const ticketChannel = await interaction.guild.channels.create({
      name: channelName,
      type: ChannelType.GuildText,
      parent: categoryId || null,
      permissionOverwrites: (() => {
        // إسقاط أي تجاوز لمعرف غير معروف (يمنع InvalidType) — مع الحفاظ دائماً على السيرفر/العضو/البوت
        try {
          const _keep = new Set([String(interaction.guild.id), String(interaction.user.id), String(client.user.id)]);
          const _safe = permissionOverwrites.filter(o => {
            try {
              const id = String(o && o.id);
              if (_keep.has(id)) return true;
              return interaction.guild.roles.cache.has(id) || interaction.guild.members.cache.has(id);
            } catch { return false; }
          });
          return _safe.length ? _safe : permissionOverwrites.filter(o => { try { return _keep.has(String(o && o.id)); } catch { return false; } });
        } catch { return permissionOverwrites; }
      })()
    });

    db.createTicket(interaction.guild.id, ticketChannel.id, interaction.user.id, selectedCategoryType, formAnswers || null);

    // Date string formatted like "Thursday, September 3, 2026 7:07 PM"
    const now = new Date();
    const formattedDate = now.toLocaleDateString('en-US', {
      weekday: 'long',
      year: 'numeric',
      month: 'long',
      day: 'numeric'
    }) + '\n' + now.toLocaleTimeString('en-US', {
      hour: 'numeric',
      minute: '2-digit',
      hour12: true
    });

    // Head Admin / Support display tag
    const adminTag = supportRoleId ? `<@&${supportRoleId}>` : 'None';

    // Welcome Embed - Exact match to Image 3
    const welcomeEmbed = new EmbedBuilder()
      .setColor('#06070a')
      .addFields(
        { name: '[ ' + E.user + E.user + ' ] : Ticket\nOwner', value: `<@${interaction.user.id}>`, inline: true },
        { name: '[ ' + E.shield + E.shield + ' ] : Ticket\nAdmins', value: adminTag, inline: true },
        { name: '[ ' + E.calendar + E.calendar + ' ] : Ticket Date', value: formattedDate, inline: false },
        { name: '[ ' + E.logs + E.logs + ' ] : Ticket\nNumber', value: `\`\`\`${ticketNum}\`\`\``, inline: true },
        { name: '[ ' + E.info + E.info + ' ] : Ticket\nSection', value: `\`\`\`${categoryLabel}\`\`\``, inline: true }
      );

    // NEBULA Sprint 2: إظهار إجابات نموذج ما قبل الفتح داخل رسالة الترحيب
    if (Array.isArray(formAnswers) && formAnswers.length) {
      for (const ans of formAnswers.slice(0, 5)) {
        const qName = String(ans?.question || 'Question').slice(0, 200);
        const aVal = String(ans?.answer || '—').slice(0, 400) || '—';
        try {
          welcomeEmbed.addFields({ name: `[ ${E.info}${E.info} ] : ${qName}`, value: aVal, inline: false });
        } catch (e) {}
      }
    }

    // Set thumbnail (User Avatar or Server Icon)
    welcomeEmbed.setThumbnail(interaction.user.displayAvatarURL({ dynamic: true, size: 256 }));

    // رسالة الترحيب المخصصة من الداشبورد (ticket_welcome_msg) — تُتجاهل إن كانت فارغة أو 'null' نصية
    try {
      const _twSet = db.getGuildSettings ? db.getGuildSettings(interaction.guildId) : {};
      const _twRaw = _twSet.ticket_welcome_msg;
      const _twTxt = (_twRaw === undefined || _twRaw === null) ? '' : String(_twRaw).trim();
      if (_twTxt && _twTxt.toLowerCase() !== 'null' && _twTxt.toLowerCase() !== 'undefined') welcomeEmbed.setDescription(_twTxt.slice(0, 4000));
    } catch {}

    // Check if server or panel has a welcome image (URL صالح فقط — قيم 'null'/التالفة تُتجاهل بدل رمي استثناء)
    const _rawWelcomeImg = panel?.welcome_image || settings.ticket_welcome_image;
    const _wImg = (_rawWelcomeImg === undefined || _rawWelcomeImg === null) ? '' : String(_rawWelcomeImg).trim();
    if (_wImg && /^https?:\/\//i.test(_wImg)) {
      try { welcomeEmbed.setImage(_wImg); } catch {}
    }

    const ticketButtonsRow = new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId('ticket_options_menu_btn')
        .setLabel('Ticket Options')
        .setEmoji(E.parse('folder'))
        .setStyle(ButtonStyle.Secondary),
      new ButtonBuilder()
        .setCustomId('claim_ticket')
        .setLabel('Claim')
        .setEmoji(E.parse('economy'))
        .setStyle(ButtonStyle.Secondary)
    );

    const mentionContent = `${interaction.user} ${supportRoleId ? `| <@&${supportRoleId}>` : ''}`;

    const pinnedMsg = await ticketChannel.send({
      content: mentionContent,
      embeds: [welcomeEmbed],
      components: [ticketButtonsRow]
    });

    // Auto-pin message (Image 3: Wicks pinned a message to this channel)
    try {
      await pinnedMsg.pin();
    } catch (e) {}

    // Ephemeral reply (Image 4: Ticket created: # 🎫 • 4)
    return interaction.editReply({
      content: `Ticket created: <#${ticketChannel.id}>`
    });
  } catch (err) {
    try {
      console.error('Ticket creation failed:', JSON.stringify({
        message: err?.message, code: err?.code, status: err?.status,
        method: err?.method, url: err?.url,
        raw: err?.rawError ? JSON.stringify(err.rawError).slice(0, 1000) : undefined,
        stack: err?.stack ? String(err.stack).split('\n').slice(0, 4).join(' | ') : undefined,
      }));
    } catch {}
    console.error('Ticket creation failed:', err?.message || err);
    const _code = err?.code;
    const _status = err?.status;
    const _tag = [_code !== undefined ? `code ${_code}` : '', _status ? `http ${_status}` : ''].filter(Boolean).join(' • ');
    const msg = (_code === 50013 || _code === 50001)
      ? E.error + E.error + ' فشل إنشاء التذكرة: البوت يفتقد صلاحية **إدارة القنوات (Manage Channels)** — منحه الصلاحية (وتأكد أنها مفعّلة داخل فئة التذاكر) ثم أعد المحاولة.'
      : E.error + E.error + ' فشل إنشاء قناة التذكرة' + (_tag ? ` [${_tag}]` : '') + (err?.message ? `: \`${String(err.message).slice(0, 200)}\`` : '') + ' — تحقق من صلاحيات البوت وفئة التذاكر.';
    return interaction.editReply({ content: msg }).catch(() => {});
  } finally {
    try { _ticketCreating.delete(interaction.user.id); } catch {}
  }
}

module.exports = {
  name: 'interactionCreate',
  async execute(interaction, client) {
    try {
      // 🩺 حساس دخول التحقق: يثبت وصول الحدث للمعالج قبل أي انتظار
      if (interaction.isButton() && ['btn_start_verification', 'btn_quick_verify', 'verify_button', 'verify_member'].includes(interaction.customId) && interaction.guildId) {
        try { caseService.logVerificationAttempt(db.db, interaction.guildId, interaction.user.id, 'started', 'button', interaction.customId); } catch (e) {}
      }
      if (await autoHealer.handleInteraction(interaction)) return;

      // Interactive moderation records center (buttons / selects / modals)
      if (String(interaction.customId || '').startsWith('mcase_')) {
        const handled = await moderationCenter.handleInteraction(interaction);
        if (handled) return;
      }

      // Global anti-abuse guard: throttle autocomplete, components (buttons/selects/modals)
      if (interaction.isAutocomplete()) {
        const acLimit = antiAbuse.checkComponentCooldown(interaction.user.id, 'autocomplete', {
          cooldownMs: antiAbuse.DEFAULTS.autocompleteCooldownMs
        });
        if (!acLimit.allowed) {
          await interaction.respond([]).catch(() => { });
          return;
        }
      } else if (
        interaction.isButton() ||
        (typeof interaction.isAnySelectMenu === 'function' && interaction.isAnySelectMenu()) ||
        interaction.isModalSubmit()
      ) {
        const compLimit = antiAbuse.checkComponentCooldown(interaction.user.id, interaction.customId || String(interaction.type));
        if (!compLimit.allowed) {
          return interaction.reply({
            content: t(interaction.guildId, 'events.common.cooldown', { seconds: (compLimit.retryAfterMs / 1000).toFixed(1) }),
            flags: 64
          }).catch(() => { });
        }
        try { metrics.inc('component_interactions_total'); } catch (_) {}
      }

      // Public bot onboarding buttons (quick setup / help)
      if (interaction.isButton() && String(interaction.customId || '').startsWith('onboard_')) {
        try {
          const handled = await require('../../services/guildOnboarding').handleInteraction(interaction);
          if (handled) return;
        } catch (e) {
          logger.error('Onboarding interaction error:', e);
        }
      }

      // Autocomplete
      if (interaction.isAutocomplete()) {
        try { metrics.inc('autocomplete_total'); } catch (_) {}
        try {
          const acCommand = client.commands.get(interaction.commandName);
          if (acCommand && typeof acCommand.autocomplete === 'function') {
            await acCommand.autocomplete(interaction);
          } else {
            await interaction.respond([]).catch(() => { });
          }
        } catch (e) {
          logger.error('autocomplete error:', e);
          try { metrics.inc('autocomplete_errors_total'); } catch (_) {}
          await interaction.respond([]).catch(() => { });
        }
        return;
      }

      // 📋 أوامر القائمة السياقية (نقر يمين على رسالة/عضو)
      if (interaction.isContextMenuCommand()) {
        const ctxCommand = client.contextCommands ? client.contextCommands.get(interaction.commandName) : null;
        if (!ctxCommand) {
          return interaction.reply({ content: t(interaction.guildId, 'events.common.cmd_not_found'), flags: 64 }).catch(() => { });
        }
        const ctxLimit = antiAbuse.checkCommandCooldown(interaction.user.id, 'ctx:' + interaction.commandName);
        if (!ctxLimit.allowed) {
          return interaction.reply({
            content: t(interaction.guildId, 'events.common.cooldown', { seconds: (ctxLimit.retryAfterMs / 1000).toFixed(1) }),
            flags: 64
          }).catch(() => { });
        }
        try {
          try { metrics.inc('context_commands_total'); } catch (_) {}
          await ctxCommand.execute(interaction, client);
          try { db.trackCommandUse(interaction.commandName); } catch (e) {}
        } catch (error) {
          logger.error(`خطأ أثناء تنفيذ أمر القائمة السياقية ${interaction.commandName}:`, error);
          try { metrics.inc('context_command_errors_total'); } catch (_) {}
          try { reportError(error instanceof Error ? error : new Error(String(error)), 'context:' + interaction.commandName); } catch (_) {}
          const payload = { content: t(interaction.guildId, 'events.common.slash_error_desc'), flags: 64 };
          if (interaction.replied || interaction.deferred) await interaction.followUp(payload).catch(() => { });
          else await interaction.reply(payload).catch(() => { });
        }
        return;
      }

      // 🗑️ زر حذف الرسالة من أمر «فحص الرسالة» السياقي (إعادة فحص صلاحية)
      if (interaction.isButton() && interaction.customId.startsWith('ctx_delmsg_')) {
        if (!interaction.memberPermissions || !interaction.memberPermissions.has(PermissionFlagsBits.ManageMessages)) {
          return interaction.reply({ content: t(interaction.guildId, 'ctx.message.no_permission'), flags: 64 }).catch(() => { });
        }
        const parts = interaction.customId.split('_');
        const msgId = parts[2];
        const chanId = parts[3];
        try {
          let ch = interaction.guild.channels.cache.get(chanId);
          if (!ch) ch = await interaction.guild.channels.fetch(chanId).catch(() => null);
          const m = ch ? (ch.messages.cache.get(msgId) || await ch.messages.fetch(msgId).catch(() => null)) : null;
          if (m) await m.delete();
          return interaction.reply({ content: t(interaction.guildId, 'ctx.message.deleted'), flags: 64 }).catch(() => { });
        } catch (e) {
          return interaction.reply({ content: t(interaction.guildId, 'ctx.message.no_permission'), flags: 64 }).catch(() => { });
        }
      }

      // 1. التعامل مع أوامر السلاش (Slash Commands)
      if (interaction.isChatInputCommand()) {
        const command = client.commands.get(interaction.commandName);
        if (!command) {
          return interaction.reply({ content: t(interaction.guildId, 'events.common.cmd_not_found'), flags: 64 }).catch(() => { });
        }
        const cmdCooldownSec = Number(command.cooldown);
        const cmdLimit = antiAbuse.checkCommandCooldown(interaction.user.id, interaction.commandName, {
          cooldownSec: Number.isFinite(cmdCooldownSec) ? cmdCooldownSec : undefined
        });
        if (!cmdLimit.allowed) {
          return interaction.reply({
            content: t(interaction.guildId, 'events.common.cooldown', { seconds: (cmdLimit.retryAfterMs / 1000).toFixed(1) }),
            flags: 64
          }).catch(() => { });
        }
        try { metrics.inc('slash_commands_total'); } catch (_) {}

        // فحص الأوامر المعطلة من لوحة الداشبورد
        if (interaction.guild) {
          try {
            const gSettings = db.getGuildSettings ? db.getGuildSettings(interaction.guild.id) : {};
            const disabledCmds = JSON.parse(gSettings?.disabled_commands || '[]');
            const slashName = '/' + interaction.commandName;
            if (disabledCmds.includes(slashName) || disabledCmds.includes(interaction.commandName)) {
              return interaction.reply({ content: t(interaction.guildId, 'events.common.cmd_disabled'), flags: 64 }).catch(() => {});
            }

            // فحص إعدادات الصلاحيات والقنوات المخصصة للأمر
            let cmdConfigs = {};
            try {
              cmdConfigs = typeof gSettings?.command_configs === 'string' ? JSON.parse(gSettings.command_configs) : (gSettings?.command_configs || {});
            } catch(e) {}
            const cfg = cmdConfigs[slashName] || cmdConfigs[interaction.commandName];
            if (cfg) {
              // فحص الرتب المسموح لها
              if (cfg.allowedRoles && Array.isArray(cfg.allowedRoles) && cfg.allowedRoles.length > 0) {
                const hasRole = interaction.member.roles.cache.some(r => cfg.allowedRoles.includes(r.id));
                const isAdmin = interaction.member.permissions.has(PermissionFlagsBits.Administrator);
                if (!hasRole && !isAdmin) {
                  return interaction.reply({ content: t(interaction.guildId, 'events.common.cmd_no_role'), flags: 64 }).catch(() => {});
                }
              }
              // فحص القنوات المسموح فيها
              if (cfg.allowedChannels && Array.isArray(cfg.allowedChannels) && cfg.allowedChannels.length > 0) {
                const isAdminCh = interaction.member.permissions.has(PermissionFlagsBits.Administrator) ||
                                  interaction.member.permissions.has(PermissionFlagsBits.ManageGuild);
                if (!isAdminCh && !cfg.allowedChannels.includes(interaction.channelId)) {
                  const allowedList = cfg.allowedChannels.map(id => `<#${id}>`).join(', ');
                  return interaction.reply({ content: t(interaction.guildId, 'events.common.cmd_wrong_channel', { channels: allowedList }), flags: 64 }).catch(() => {});
                }
              }
            }
          } catch(e) {}
        }

        try { db.trackCommandUse(interaction.commandName); } catch (e) {}
        try {
          await command.execute(interaction, client);
        } catch (error) {
          logger.error(`خطأ أثناء تنفيذ أمر السلاش ${interaction.commandName}:`, error);
          try { metrics.inc('slash_command_errors_total'); } catch (_) {}
          try { reportError(error instanceof Error ? error : new Error(String(error)), 'slash:' + interaction.commandName); } catch (_) {}
          const errorEmbed = embedUtil.error(t(interaction.guildId, 'events.common.slash_error_title'), t(interaction.guildId, 'events.common.slash_error_desc'));
          if (interaction.replied || interaction.deferred) {
            await interaction.followUp({ embeds: [errorEmbed], flags: 64 }).catch(() => { });
          } else {
            await interaction.reply({ embeds: [errorEmbed], flags: 64 }).catch(() => { });
          }
        }
        return;
      }

      // 🎙️ أزرار وقوائم الرومات الصوتية المؤقتة (Temp Voice Control Panel)
      if (
        (interaction.isButton() && interaction.customId.startsWith('tv_')) ||
        (interaction.isModalSubmit() && interaction.customId.startsWith('tv_mdl_')) ||
        (interaction.isUserSelectMenu() && interaction.customId.startsWith('tv_sel_'))
      ) {
        try {
          const { handleTempVoiceInteraction, handleTempVoiceModalOrSelect } = require('../../utils/tempVoiceManager');
          if (interaction.isButton()) {
            await handleTempVoiceInteraction(interaction);
          } else {
            await handleTempVoiceModalOrSelect(interaction);
          }
        } catch (e) {
          logger.error('خطأ في معالجة لوحة الروم الصوتي المؤقت:', e);
          if (!interaction.replied && !interaction.deferred) {
            await interaction.reply({ content: E.error + E.error + ' حدث خطأ أثناء معالجة الطلب.', flags: 64 }).catch(() => {});
          }
        }
        return;
      }

      // 1.9 زر فتح نافذة تقديم اقتراح (Suggest Panel Modal)
      if (interaction.isButton() && interaction.customId.startsWith('open_suggest_modal_')) {
        const { ModalBuilder, TextInputBuilder, TextInputStyle, ActionRowBuilder } = require('discord.js');
        if (!global._suggestCooldowns) global._suggestCooldowns = new Map();
        const COOLDOWN_MS = 60 * 60 * 1000;
        const lastSuggest = global._suggestCooldowns.get(interaction.user.id) || 0;
        const elapsed = Date.now() - lastSuggest;
        if (elapsed < COOLDOWN_MS) {
          const mins = Math.max(1, Math.floor((COOLDOWN_MS - elapsed) / 60000));
          const cdEmbed = new EmbedBuilder()
            .setColor(0xef4444)
            .setDescription(__tr("<:1549579715520634983:1578724384191938650> انتظر **{0} دقيقةً** قبل تقديم اقتراح جديد.", { 0: (mins) }));
          return interaction.reply({ embeds: [cdEmbed], flags: 64 });
        }
        const targetChannelId = interaction.customId.replace('open_suggest_modal_', '');
        const modal = new ModalBuilder()
          .setCustomId(`suggest_modal_${targetChannelId}_${interaction.id}`)
          .setTitle(__tr('تقديم اقتراح جديد'));

        const titleInput = new TextInputBuilder()
          .setCustomId('suggest_title')
          .setLabel(__tr('عنوان الاقتراح'))
          .setStyle(TextInputStyle.Short)
          .setRequired(true)
          .setMaxLength(100);

        const bodyInput = new TextInputBuilder()
          .setCustomId('suggest_body')
          .setLabel(__tr('محتوى الاقتراح'))
          .setStyle(TextInputStyle.Paragraph)
          .setRequired(true)
          .setMaxLength(1500);

        modal.addComponents(
          new ActionRowBuilder().addComponents(titleInput),
          new ActionRowBuilder().addComponents(bodyInput)
        );

        await interaction.showModal(modal);

        const submitted = await interaction.awaitModalSubmit({
          filter: m => m.customId === `suggest_modal_${targetChannelId}_${interaction.id}` && m.user.id === interaction.user.id,
          time: 5 * 60 * 1000
        }).catch(() => null);

        if (submitted) {
          const title = submitted.fields.getTextInputValue('suggest_title');
          const idea = submitted.fields.getTextInputValue('suggest_body');
          const targetChannel = await interaction.guild.channels.fetch(targetChannelId).catch(() => interaction.channel);
          const shortId = Math.random().toString(36).substring(2, 10);
          const ts = Math.floor(Date.now() / 1000);
          const divider = '──────────────────────────────────';
          const EMOJI = {
            idea: '<:1549579667822878841:1578724496997752842>',
            user: '<:1549579939060125747:1578724456946212956>',
            calendar: '<:1549579132399128610:1578724414982201454>',
            pending: '<:1549579715520634983:1578724384191938650>',
            down: '<:1549579491196542987:1578724344211701933>',
            up: '<:1549579708025540658:1578724278029918330>'
          };
          const embed = new EmbedBuilder()
            .setColor(0xf59e0b)
            .setTitle(__tr("{0} اقتراح جديد", { 0: (EMOJI.idea) }))
            .setDescription(
              `${EMOJI.user} <@${submitted.user.id}> • ${submitted.user.username}\n` +
              `${EMOJI.calendar} <t:${ts}:R> • \`${shortId}\`\n` +
              `${divider}\n` +
              `**${title}**\n${idea}\n` +
              `${divider}\n` +
              __tr("**الحالة:** {0} معلّق\n", { 0: (EMOJI.pending) }) +
              `${EMOJI.up} **0** • ${EMOJI.down} **0**\n` +
              `${E.offline + E.offline.repeat(10)} 0%`
            );
          const { ButtonBuilder, ButtonStyle } = require('discord.js');
          const voteRow = new ActionRowBuilder().addComponents(
            new ButtonBuilder().setCustomId('sp_up').setLabel('0').setEmoji(EMOJI.up).setStyle(ButtonStyle.Success),
            new ButtonBuilder().setCustomId('sp_down').setLabel('0').setEmoji(EMOJI.down).setStyle(ButtonStyle.Danger)
          );
          const adminRow = new ActionRowBuilder().addComponents(
            new ButtonBuilder().setCustomId('sp_accept').setLabel(__tr('قبول')).setEmoji('<:1549579886220419172:1578726491985019042>').setStyle(ButtonStyle.Success),
            new ButtonBuilder().setCustomId('sp_reject').setLabel(__tr('رفض')).setEmoji('<:1549579543105372200:1578740532648087633>').setStyle(ButtonStyle.Danger),
            new ButtonBuilder().setCustomId('sp_review').setLabel(__tr('قيد الدراسة')).setEmoji(E.parse('search')).setStyle(ButtonStyle.Secondary)
          );
          await targetChannel.send({ embeds: [embed], components: [voteRow, adminRow] });
          global._suggestCooldowns.set(submitted.user.id, Date.now());
          await submitted.reply({ content: E.success + E.success + __tr(' تم إرسال اقتراحك بنجاح!'), ephemeral: true });
        }
        return;
      }

      // 1.95 أزرار التصويت والإدارة للاقتراحات (sp_up, sp_down, sp_accept, sp_reject, sp_review)
      if (interaction.isButton() && ['sp_up', 'sp_down', 'sp_accept', 'sp_reject', 'sp_review'].includes(interaction.customId)) {
        const { ButtonBuilder, ButtonStyle, PermissionFlagsBits } = require('discord.js');
        if (!global._spVotes) global._spVotes = new Map();
        const msgId = interaction.message.id;
        if (!global._spVotes.has(msgId)) {
          global._spVotes.set(msgId, { up: new Set(), down: new Set() });
        }
        const voters = global._spVotes.get(msgId);
        const oldEmbed = interaction.message.embeds[0];
        if (!oldEmbed) return;

        let desc = oldEmbed.description || '';
        let color = oldEmbed.color || 0xf59e0b;

        if (interaction.customId === 'sp_up') {
          if (voters.up.has(interaction.user.id)) voters.up.delete(interaction.user.id);
          else { voters.up.add(interaction.user.id); voters.down.delete(interaction.user.id); }
        } else if (interaction.customId === 'sp_down') {
          if (voters.down.has(interaction.user.id)) voters.down.delete(interaction.user.id);
          else { voters.down.add(interaction.user.id); voters.up.delete(interaction.user.id); }
        } else {
          if (!interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild) && !interaction.memberPermissions?.has(PermissionFlagsBits.ModerateMembers)) {
            return interaction.reply({ content: E.error + E.error + __tr(' هذا الإجراء متاح للإدارة فقط.'), flags: 64 });
          }
          let statusLine = __tr('**الحالة:** ') + E.timeout + E.timeout + __tr(' معلّق');
          if (interaction.customId === 'sp_accept') {
            statusLine = `**الحالة:** <:1549579886220419172:1578726491985019042> مقبول (بواسطة <@${interaction.user.id}>)`;
            color = 0x10b981;
          } else if (interaction.customId === 'sp_reject') {
            statusLine = `**الحالة:** <:1549579543105372200:1578740532648087633> مرفوض (بواسطة <@${interaction.user.id}>)`;
            color = 0xef4444;
          } else if (interaction.customId === 'sp_review') {
            statusLine = `**الحالة:** ${E.search} قيد الدراسة (بواسطة <@${interaction.user.id}>)`;
            color = 0x3b82f6;
          }
          desc = desc.replace(/\*\*الحالة:\*\* .*/, statusLine);
        }

        const upCount = voters.up.size;
        const downCount = voters.down.size;
        const total = upCount + downCount;
        const ratio = total === 0 ? 0 : upCount / total;
        const filled = Math.round(ratio * 10);
        const bar = `${E.online + E.online.repeat(filled)}${E.offline + E.offline.repeat(10 - filled)} ${Math.round(ratio * 100)}%`;

        desc = desc
          .replace(/<:1549579708025540658:1578724278029918330> \*\*\d+\*\* • <:1549579491196542987:1578724344211701933> \*\*\d+\*\*/, `<:1549579708025540658:1578724278029918330> **${upCount}** • <:1549579491196542987:1578724344211701933> **${downCount}**`)
          .replace(/[🟩⬛]+ \d+%/, bar);

        const updatedEmbed = EmbedBuilder.from(oldEmbed).setColor(color).setDescription(desc);
        const voteRow = new ActionRowBuilder().addComponents(
          new ButtonBuilder().setCustomId('sp_up').setLabel(String(upCount)).setEmoji('<:1549579708025540658:1578724278029918330>').setStyle(ButtonStyle.Success),
          new ButtonBuilder().setCustomId('sp_down').setLabel(String(downCount)).setEmoji('<:1549579491196542987:1578724344211701933>').setStyle(ButtonStyle.Danger)
        );
        const adminRow = new ActionRowBuilder().addComponents(
          new ButtonBuilder().setCustomId('sp_accept').setLabel(__tr('قبول')).setEmoji('<:1549579886220419172:1578726491985019042>').setStyle(ButtonStyle.Success),
          new ButtonBuilder().setCustomId('sp_reject').setLabel(__tr('رفض')).setEmoji('<:1549579543105372200:1578740532648087633>').setStyle(ButtonStyle.Danger),
          new ButtonBuilder().setCustomId('sp_review').setLabel(__tr('قيد الدراسة')).setEmoji(E.parse('search')).setStyle(ButtonStyle.Secondary)
        );

        return interaction.update({ embeds: [updatedEmbed], components: [voteRow, adminRow] });
      }

      // 2.0 زر فحص رصيد المحفظة (Shop / Wallet Balance Button)
      if (interaction.isButton() && interaction.customId === 'shop_balance') {
        const guildId = interaction.guild.id;
        const userId = interaction.user.id;

        await interaction.deferReply({ flags: 64 }).catch(() => {});

        let userCoins = db.getCoins(userId, guildId);
        try {
          if (db.getTursoUser) {
            const tursoData = await db.getTursoUser(userId);
            if (tursoData && tursoData.coins !== null && tursoData.coins > userCoins) {
              userCoins = tursoData.coins;
            }
          }
        } catch (e) {}

        const balEmbed = new EmbedBuilder()
          .setColor('#2563EB')
          .setTitle(__tr('محفظتك في Nebula | رصيد السيرفر والداشبورد'))
          .setDescription(__tr("مرحباً {0}، رصيدك الحالي من عملة Orbit هو:\n\n{1} **{2}** Orbit\n\n> {3} **متصل ومتزامن مع Turso Cloud والداشبورد مباشرة!**\n> {4} يمكنك جمع المزيد عبر الراتب اليومي `#daily`، العمل `#work`، والتفاعل في الشات!", { 0: (interaction.user), 1: (E.star), 2: (userCoins.toLocaleString()), 3: (E.language), 4: (E.suggestions) }))
          .setFooter({ text: __tr('Nebula Economy System • متزامن مع تورسو') })
          .setTimestamp();
        return interaction.editReply({ embeds: [balEmbed] });
      }

      // 1.5 أزرار الرتب التلقائية (/selfrole)
      if (interaction.isButton() && interaction.customId.startsWith('selfrole_')) {
        const roleId = interaction.customId.replace('selfrole_', '');
        const role = interaction.guild.roles.cache.get(roleId);
        if (!role) return interaction.reply({ content: E.error + E.error + ' Role no longer exists.', ephemeral: true });
        try {
          if (interaction.member.roles.cache.has(roleId)) {
            await interaction.member.roles.remove(roleId);
            return interaction.reply({ content: `${E.minus} Removed ${role}`, ephemeral: true });
          } else {
            await interaction.member.roles.add(roleId);
            return interaction.reply({ content: `${E.success} Added ${role}`, ephemeral: true });
          }
        } catch {
          return interaction.reply({ content: E.error + E.error + ' Missing permissions to manage this role.', ephemeral: true });
        }
      }

      // 2. التعامل مع أزرار الرتب التفاعلية (Reaction Roles)
      if (interaction.isButton() && interaction.customId.startsWith('rr_')) {
        await interaction.deferReply({ flags: 64 }).catch(() => { });
        const rrData = db.getReactionRole(interaction.customId);
        if (rrData) {
          // 🔒 عزل سيرفر: اللوحة لازم تخص نفس السيرفر يلي انضغط فيها الزر
          if (rrData.guild_id && String(rrData.guild_id) !== String(interaction.guildId)) {
            return interaction.editReply({ content: E.lock + E.lock + __tr(' هذه اللوحة تخص سيرفراً آخر.') });
          }
          const role = interaction.guild.roles.cache.get(rrData.role_id);
          if (!role) {
            return interaction.editReply({ content: t(interaction.guildId, 'events.rr.not_found') });
          }

          // 🔒 هيراركية البوت: ما نكمل إلا إذا رتبة البوت أعلى من رتبة اللوحة
          const _rrBotTop = interaction.guild.members.me?.roles?.highest?.position || 0;
          if (role.position >= _rrBotTop) {
            return interaction.editReply({ content: E.warn + E.warn + __tr(' رتبة البوت أدنى من رتبة اللوحة — اطلب من الإدارة رفع رتبة البوت فوق رتب الأزرار.') });
          }

          try {
            if (interaction.member.roles.cache.has(role.id)) {
              await interaction.member.roles.remove(role);
              return interaction.editReply({ content: t(interaction.guildId, 'events.rr.removed', { role: role.name }) });
            } else {
              await interaction.member.roles.add(role);
              return interaction.editReply({ content: t(interaction.guildId, 'events.rr.added', { role: role.name }) });
            }
          } catch (_rrErr) {
            console.error('[RR] فشل تبديل الرتبة:', _rrErr?.message || _rrErr);
            return interaction.editReply({ content: E.error + E.error + __tr(' ما قدرت أطبّق الرتبة — تأكد أن رتبة البوت أعلى من رتبة اللوحة وإنها مش مُدارة.') });
          }
        }
        return;
      }

      // 2.1 التعامل مع تصويتات الاقتراحات (Suggestion Upvote & Downvote Buttons)
      if (interaction.isButton() && (interaction.customId === 'sugg_upvote' || interaction.customId === 'sugg_downvote')) {
        // Defer early to prevent "didn't respond in time" timeout (3s limit)
        await interaction.deferReply({ flags: 64 }).catch(() => {});

        const voteType = interaction.customId === 'sugg_upvote' ? 'up' : 'down';
        // 🔒 التصويت بعد الحسم الاداري ما ينمشي (الأزرار المعطلة client-side بس — حد JNI ذي المصير أضيق)
        const _stSugg = db.getSuggestion ? db.getSuggestion(interaction.message.id) : null;
        if (_stSugg?.status && _stSugg.status !== 'pending' && _stSugg.status !== 'considered') {
          return interaction.editReply({ content: E.lock + E.lock + __tr(' الاقتراح محسوم من الإدارة — التصويت مغلق.') });
        }
        const res = db.voteSuggestion(interaction.message.id, interaction.user.id, voteType);
        if (!res) {
          return interaction.editReply({ content: t(interaction.guildId, 'suggest.vote.not_found') });
        }

        const sugg = db.getSuggestion(interaction.message.id);
        const { buildSuggestionEmbed, buildSuggestionComponents } = require('../../utils/suggestionBuilder');

        // تحديث إيمبد الاقتراح بنسبة التصويت وشريط التقدم الحي
        try {
          const suggAuthor = sugg ? await client.users.fetch(sugg.user_id).catch(() => null) : null;
          const userObj = suggAuthor || { tag: t(interaction.guildId, 'suggest.unknown_member'), username: t(interaction.guildId, 'suggest.unknown_member') };

          const updatedEmbed = buildSuggestionEmbed({
            user: userObj,
            content: sugg?.content || interaction.message.embeds[0]?.description || '',
            title: sugg?.title || null,
            code: sugg?.id ? sugg.id.toString(36) : interaction.message.id.slice(-8),
            status: sugg?.status || 'pending',
            upvotes: res.upvotesCount,
            downvotes: res.downvotesCount,
            createdAt: sugg?.created_at ? sugg.created_at * 1000 : interaction.message.createdTimestamp,
            reviewerId: sugg?.reviewed_by || null,
            reason: sugg?.status_reason || null,
            lang: interaction.guildId
          });

          // الحفاظ على أزرار التصويت والإدارة بنفس الحالة
          const isClosed = sugg?.status && sugg.status !== 'pending' && sugg.status !== 'considered';
          const newComponents = buildSuggestionComponents({
            upvotes: res.upvotesCount,
            downvotes: res.downvotesCount,
            disabled: isClosed,
            lang: interaction.guildId
          });

          await interaction.message.edit({ embeds: [updatedEmbed], components: newComponents }).catch(() => {});
        } catch (e) {
          console.error('[Suggestion Vote Edit Error]:', e);
        }

        const actionText = res.action === 'removed' ? t(interaction.guildId, 'suggest.vote.action_removed') : (voteType === 'up' ? t(interaction.guildId, 'suggest.vote.action_up') : t(interaction.guildId, 'suggest.vote.action_down'));
        return interaction.editReply({ content: t(interaction.guildId, 'suggest.vote.done', { action: actionText }) });
      }

      // 2.1.1 التعامل مع قبول أو رفض أو دراسة الاقتراح إدارياً (Suggestion Staff Decision)
      if (interaction.isButton() && (interaction.customId === 'sugg_accept_btn' || interaction.customId === 'sugg_reject_btn' || interaction.customId === 'sugg_consider_btn')) {
        const _sgSettings = db.getGuildSettings ? db.getGuildSettings(interaction.guildId) : {};
        const _sgStaffRoles = String(_sgSettings.suggestions_staff_roles || '').split(/[,;\s]+/).filter(Boolean);
        const isStaffOrAdmin = interaction.member.permissions.has(PermissionFlagsBits.ManageGuild) ||
                                interaction.member.permissions.has(PermissionFlagsBits.Administrator) ||
                                interaction.member.permissions.has(PermissionFlagsBits.ModerateMembers) ||
                                _sgStaffRoles.some(rid => interaction.member.roles.cache.has(rid));

        if (!isStaffOrAdmin) {
          return interaction.reply({ content: t(interaction.guildId, 'suggest.staff.only'), flags: 64 });
        }

        let actionType = 'accept';
        let modalTitle = t(interaction.guildId, 'suggest.modal.accept_title');
        if (interaction.customId === 'sugg_reject_btn') {
          actionType = 'reject';
          modalTitle = t(interaction.guildId, 'suggest.modal.reject_title');
        } else if (interaction.customId === 'sugg_consider_btn') {
          actionType = 'consider';
          modalTitle = t(interaction.guildId, 'suggest.modal.consider_title');
        }

        const modal = new ModalBuilder()
          .setCustomId(`modal_sugg_${actionType}_${interaction.message.id}`)
          .setTitle(String(modalTitle).replace(/<a?:[^>]+>/g, '').trim().slice(0, 45));

        const isRequired = actionType === 'reject';
        const reasonInput = new TextInputBuilder()
          .setCustomId('sugg_decision_reason')
          .setLabel(String(actionType === 'accept' ? t(interaction.guildId, 'suggest.modal.label_accept') : (actionType === 'reject' ? t(interaction.guildId, 'suggest.modal.label_reject') : t(interaction.guildId, 'suggest.modal.label_consider'))).replace(/<a?:[^>]+>/g, '').trim().slice(0, 45))
          .setStyle(TextInputStyle.Paragraph)
          .setPlaceholder(actionType === 'accept' ? t(interaction.guildId, 'suggest.modal.ph_accept') : (actionType === 'reject' ? t(interaction.guildId, 'suggest.modal.ph_reject') : t(interaction.guildId, 'suggest.modal.ph_consider')))
          .setRequired(isRequired)
          .setMaxLength(500);

        modal.addComponents(new ActionRowBuilder().addComponents(reasonInput));
        return interaction.showModal(modal);
      }

      // 2.2 التعامل مع زر المشاركة في القيف اواي (Giveaway Enter Button)
      if (interaction.isButton() && interaction.customId === 'gw_enter_btn') {
        const gw = db.getGiveaway(interaction.message.id);
        if (!gw || gw.status !== 'active') {
          return interaction.reply({ content: t(interaction.guildId, 'events.gw.ended'), flags: 64 });
        }

        const entries = db.getGiveawayEntries(interaction.message.id);
        const hasJoined = entries.includes(interaction.user.id);

        if (hasJoined) {
          // رسالة تأكيد إلغاء الاشتراك مع أزرار
          const confirmRow = new ActionRowBuilder().addComponents(
            new ButtonBuilder()
              .setCustomId(`gw_leave_confirm_${interaction.message.id}`)
              .setLabel(t(interaction.guildId, 'events.gw.leave_confirm_label'))
              .setStyle(ButtonStyle.Danger)
              .setEmoji(E.parse('trash')),
            new ButtonBuilder()
              .setCustomId('gw_leave_cancel')
              .setLabel(t(interaction.guildId, 'events.gw.leave_cancel_label'))
              .setStyle(ButtonStyle.Secondary)
          );

          return interaction.reply({
            content: t(interaction.guildId, 'events.gw.leave_confirm_text', { prize: gw.prize }),
            components: [confirmRow],
            flags: 64
          });
        }

        if (gw.required_role && !interaction.member.roles.cache.has(gw.required_role)) {
          return interaction.reply({ content: t(interaction.guildId, 'events.gw.need_role', { role: gw.required_role }), flags: 64 });
        }
        if (Number(gw.min_account_age || 0) > 0) {
          const ageDays = (Date.now() - interaction.user.createdTimestamp) / (1000 * 60 * 60 * 24);
          if (ageDays < Number(gw.min_account_age)) {
            return interaction.reply({ content: t(interaction.guildId, 'events.gwpro.low_age', { min: gw.min_account_age, age: Math.floor(ageDays) }), flags: 64 });
          }
        }
        if (Number(gw.min_level || 0) > 0) {
          const userDb = db.getUser(interaction.user.id, interaction.guildId);
          if ((userDb.level || 0) < Number(gw.min_level)) {
            return interaction.reply({ content: t(interaction.guildId, 'events.gwpro.low_level', { min: gw.min_level, level: userDb.level || 0 }), flags: 64 });
          }
        }
        if (Number(gw.min_invites || 0) > 0) {
          const inv = db.getInvites ? db.getInvites(interaction.guildId, interaction.user.id) : null;
          if ((inv?.total || 0) < Number(gw.min_invites)) {
            return interaction.reply({ content: `❌ تحتاج إلى **${gw.min_invites}** دعوة صالحة للمشاركة (لديك ${inv?.total || 0}).`, flags: 64 });
          }
        }

        const res = db.addGiveawayEntry(interaction.message.id, interaction.user.id);
        return interaction.reply({ content: t(interaction.guildId, 'events.gw.joined', { prize: gw.prize, count: res.count }), flags: 64 });
      }

      // تأكيد إلغاء المشاركة (من الداشبورد أو أمر السلاش)
      if (interaction.isButton() && (interaction.customId.startsWith('gw_leave_confirm_') || interaction.customId.startsWith('slash_gw_leave_confirm_'))) {
        const isSlashGw = interaction.customId.startsWith('slash_gw_leave_confirm_');
        const targetMsgId = interaction.customId.replace(isSlashGw ? 'slash_gw_leave_confirm_' : 'gw_leave_confirm_', '');
        const gw = db.getGiveaway(targetMsgId);
        const res = db.removeGiveawayEntry(targetMsgId, interaction.user.id);

        if (isSlashGw) {
          try {
            const channel = interaction.channel;
            const originalMsg = await channel.messages.fetch(targetMsgId).catch(() => null);
            if (originalMsg) {
              const newRow = new ActionRowBuilder().addComponents(
                new ButtonBuilder()
                  .setCustomId('join_giveaway')
                  .setLabel(t(interaction.guildId, 'events.gw.join_btn', { count: res.count }))
                  .setStyle(ButtonStyle.Success),
                new ButtonBuilder()
                  .setCustomId('view_giveaway_entries')
                  .setLabel(t(interaction.guildId, 'events.gw.entries_btn'))
                  .setStyle(ButtonStyle.Secondary)
              );
              await originalMsg.edit({ components: [newRow] }).catch(() => {});
            }
          } catch (e) {}
        }

        return interaction.update({
          content: t(interaction.guildId, 'events.gw.left', { prize: gw ? gw.prize : t(interaction.guildId, 'events.gw.untitled'), count: res.count }),
          components: []
        });
      }






      // 📝 تسجيل محاولات التحقق (Phase A)
      const _modalText = (s) => String(s || '').replace(/<a?:[^>]+>/g, '').trim().slice(0, 45);
      const _logVerify = (result, method, detail) => {
        try { caseService.logVerificationAttempt(db.db, interaction.guild.id, interaction.user.id, result, method, detail); } catch (e) {}
      };

      // 2.4 نظام التحقق الأمني (Verification Button & Direct Role)
      if (interaction.isButton() && (interaction.customId === 'btn_start_verification' || interaction.customId === 'btn_quick_verify' || interaction.customId === 'verify_button' || interaction.customId === 'verify_member')) {
        const settings = db.getGuildSettings(interaction.guild.id);
        const roleId = caseService.resolveVerifiedRoleId(settings);
        try { logger.info('[VERIFY] button=' + interaction.customId + ' user=' + interaction.user.id + ' type=' + (settings.verification_type || 'button') + ' roleId=' + roleId); } catch (e) {}
        _logVerify('stage1', settings.verification_type || 'button', 'roleId=' + roleId + ' cacheHit=' + !!interaction.guild.roles.cache.get(roleId) + ' member=' + (!!interaction.member) + ' memberRoles=' + (interaction.member ? interaction.member.roles.cache.size : 'null'));
        if (!roleId) {
          _logVerify('failed', settings.verification_type || 'button', 'no_role_configured v=' + settings.verification_role + ' legacy=' + settings.verify_role);
          return interaction.reply({ content: t(interaction.guildId, 'events.verify.no_role'), flags: 64 });
        }
        const verifiedRole = interaction.guild.roles.cache.get(roleId) || null;
        const _vType = settings.verification_type || 'button';
        if (!verifiedRole && _vType === 'button') {
          // لا ننتظر جلب الرتبة من الشبكة قبل التأكيد — نؤكد ثم نمنح بالمعرف مباشرة
          await interaction.deferReply({ flags: 64 }).catch(() => {});
          try {
            await interaction.member.roles.add(roleId);
          } catch (err) {
            const _code = (err && err.code) || '?';
            _logVerify('failed', 'button', (_code === 10011 ? 'role_missing' : 'role_error') + ' code=' + _code + ':id=' + roleId + ' v=' + settings.verification_role + ' legacy=' + settings.verify_role);
            return interaction.editReply({ content: t(interaction.guildId, _code === 10011 ? 'events.verify.role_missing' : 'events.verify.role_error') }).catch(() => {});
          }
          if (settings.unverified_role && String(settings.unverified_role) !== String(roleId)) {
            const _uvRole = interaction.guild.roles.cache.get(String(settings.unverified_role));
            if (_uvRole && interaction.member.roles.cache.has(_uvRole.id)) {
              await interaction.member.roles.remove(_uvRole).catch(() => {});
            }
          }
          _logVerify('success', 'button', 'cache_miss_id_add');
          return interaction.editReply({ content: t(interaction.guildId, 'events.verify.done', { role: roleId }) });
        }
        if (interaction.member.roles.cache.has(roleId)) {
          _logVerify('success', settings.verification_type || 'button', 'already_verified');
          return interaction.reply({ content: t(interaction.guildId, 'events.verify.already'), flags: 64 });
        }

        // فحص عمر الحساب (Anti-Alt Check)
        if (settings.anti_alt_days && settings.anti_alt_days > 0) {
          const accountAgeDays = (Date.now() - interaction.user.createdTimestamp) / (1000 * 60 * 60 * 24);
          if (accountAgeDays < settings.anti_alt_days) {
            _logVerify('blocked', settings.verification_type || 'button', 'anti_alt:' + settings.anti_alt_days + 'd');
            return interaction.reply({
              content: t(interaction.guildId, 'events.verify.young', { days: settings.anti_alt_days, age: Math.floor(accountAgeDays) }),
              flags: 64
            });
          }
        }

        if (settings.verification_type === 'captcha') {
          const num1 = Math.floor(Math.random() * 9) + 1;
          const num2 = Math.floor(Math.random() * 9) + 1;
          const answer = num1 + num2;
          // 🔒 الجواب بالذاكرة والتوكن فقط في customId — صالح لاستخدام واحد ولمدة 5 دقائق
          const _tok = crypto.randomBytes(8).toString('hex');
          captchaSessions.set(_tok, { userId: interaction.user.id, guildId: interaction.guild.id, type: 'captcha', answer: String(answer), expires: Date.now() + 5 * 60 * 1000 });
          _pruneCaptchaSessions();
          const modal = new ModalBuilder()
            .setCustomId(`captcha_verify_${_tok}`)
            .setTitle(_modalText(t(interaction.guildId, 'events.verify.captcha_title')));
          const captchaInput = new TextInputBuilder()
            .setCustomId('captcha_answer')
            .setLabel(_modalText(t(interaction.guildId, 'events.verify.captcha_label', { a: num1, b: num2 })))
            .setStyle(TextInputStyle.Short)
            .setPlaceholder(t(interaction.guildId, 'events.verify.captcha_ph'))
            .setRequired(true)
            .setMinLength(1)
            .setMaxLength(3);
          modal.addComponents(new ActionRowBuilder().addComponents(captchaInput));
          _logVerify('stage2', 'captcha', 'before_showModal');
          try { await interaction.showModal(modal); } catch (e) { _logVerify('failed', 'captcha', 'modal_error code=' + ((e && e.code) || '?') + ':' + String((e && e.message) || '').slice(0, 100)); return interaction.reply({ content: t(interaction.guildId, 'events.verify.role_error2'), flags: 64 }).catch(() => {}); }
          _logVerify('stage3', 'captcha', 'after_showModal');
          return;
        } else if (settings.verification_type === 'code') {
          const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
          let code = '';
          for (let i = 0; i < 5; i++) code += chars.charAt(Math.floor(Math.random() * chars.length));

          const _tok = crypto.randomBytes(8).toString('hex');
          captchaSessions.set(_tok, { userId: interaction.user.id, guildId: interaction.guild.id, type: 'code', answer: String(code), expires: Date.now() + 5 * 60 * 1000 });
          _pruneCaptchaSessions();
          const modal = new ModalBuilder()
            .setCustomId(`code_verify_${_tok}`)
            .setTitle(_modalText(t(interaction.guildId, 'events.verify.code_title')));
          const codeInput = new TextInputBuilder()
            .setCustomId('code_answer')
            .setLabel(_modalText(t(interaction.guildId, 'events.verify.code_label', { code })))
            .setStyle(TextInputStyle.Short)
            .setPlaceholder(code)
            .setRequired(true)
            .setMinLength(5)
            .setMaxLength(5);
          modal.addComponents(new ActionRowBuilder().addComponents(codeInput));
          _logVerify('stage2', 'code', 'before_showModal');
          try { await interaction.showModal(modal); } catch (e) { _logVerify('failed', 'code', 'modal_error code=' + ((e && e.code) || '?') + ':' + String((e && e.message) || '').slice(0, 100)); return interaction.reply({ content: t(interaction.guildId, 'events.verify.role_error2'), flags: 64 }).catch(() => {}); }
          _logVerify('stage3', 'code', 'after_showModal');
          return;
        } else {
          await interaction.deferReply({ flags: 64 }).catch(() => { });
          try {
            await interaction.member.roles.add(verifiedRole);
            if (settings.unverified_role && String(settings.unverified_role) !== String(verifiedRole.id)) {
              const unverifiedRole = interaction.guild.roles.cache.get(settings.unverified_role);
              if (unverifiedRole && interaction.member.roles.cache.has(unverifiedRole.id)) {
                await interaction.member.roles.remove(unverifiedRole).catch(() => { });
              }
            }

            _logVerify('success', 'button', null);
            if (settings.log_channel) {
              const logCh = interaction.guild.channels.cache.get(settings.log_channel);
              if (logCh && logCh.isTextBased()) {
                logCh.send({
                  embeds: [new EmbedBuilder()
                    .setColor('#2ECC71')
                    .setTitle(t(interaction.guildId, 'events.verify.log_title'))
                    .addFields(
                      { name: t(interaction.guildId, 'events.verify.log_member'), value: `${interaction.user.tag} (${interaction.user.id})`, inline: true },
                      { name: t(interaction.guildId, 'events.verify.log_role'), value: `${verifiedRole.name}`, inline: true },
                      { name: t(interaction.guildId, 'events.verify.log_joined'), value: `<t:${Math.floor(interaction.member.joinedTimestamp / 1000)}:R>`, inline: true }
                    )
                    .setTimestamp()
                  ]
                }).catch(() => { });
              }
            }

            return interaction.editReply({
              content: t(interaction.guildId, 'events.verify.done', { role: verifiedRole.name })
            });
          } catch (err) {
            _logVerify('failed', 'button', 'role_error code=' + ((err && err.code) || '?') + ':' + String((err && err.message) || '').slice(0, 110));
            logger.error('فشل في إعطاء رتبة التحقق:', err);
            return interaction.editReply({ content: t(interaction.guildId, 'events.verify.role_error') });
          }
        }
      }

      // معالجة إجابة الكابتشا الحسابية والنصية (Captcha & Code Modal Submit)
      if (interaction.isModalSubmit() && (interaction.customId.startsWith('captcha_verify_') || interaction.customId.startsWith('code_verify_'))) {
        await interaction.deferReply({ flags: 64 }).catch(() => { });
        // 🔒 التحقق عبر جلسة الذاكرة (توكن) — يُحذف بعد أول استخدام والمنتهية الصلاحية ترفض
        const _tok = interaction.customId.split('_')[2] || '';
        const _sess = captchaSessions.get(_tok);
        captchaSessions.delete(_tok);
        const settings = db.getGuildSettings(interaction.guild.id);
        if (!_sess || _sess.userId !== interaction.user.id || _sess.guildId !== interaction.guild.id || _sess.expires < Date.now()) {
          _logVerify('expired', (_sess && _sess.type) || 'unknown', 'session_expired');
          return interaction.editReply({ content: E.timeout + E.timeout + __tr(' انتهت صلاحية الكابتشا أو صارت غير صالحة — اضغط زر التحقق من جديد.') });
        }
        const isCode = _sess.type === 'code';
        const userVal = isCode
          ? interaction.fields.getTextInputValue('code_answer').trim().toUpperCase()
          : parseInt(interaction.fields.getTextInputValue('captcha_answer'));

        const isMatch = isCode ? (userVal === String(_sess.answer).toUpperCase()) : (userVal === parseInt(_sess.answer, 10));

        if (isMatch) {
          const _vRoleId = caseService.resolveVerifiedRoleId(settings);
          if (!_vRoleId) {
            _logVerify('failed', isCode ? 'code' : 'captcha', 'no_role_configured v=' + settings.verification_role + ' legacy=' + settings.verify_role);
            return interaction.editReply({ content: t(interaction.guildId, 'events.verify.role_error2') });
          }
          {
            try {
              await interaction.member.roles.add(_vRoleId);
              if (settings.unverified_role && String(settings.unverified_role) !== String(_vRoleId)) {
                const unverifiedRole = interaction.guild.roles.cache.get(settings.unverified_role);
                if (unverifiedRole && interaction.member.roles.cache.has(unverifiedRole.id)) {
                  await interaction.member.roles.remove(unverifiedRole).catch(() => { });
                }
              }

              _logVerify('success', isCode ? 'code' : 'captcha', null);
              if (settings.log_channel) {
                const logCh = interaction.guild.channels.cache.get(settings.log_channel);
                if (logCh && logCh.isTextBased()) {
                  logCh.send({
                    embeds: [new EmbedBuilder()
                      .setColor('#2ECC71')
                      .setTitle(t(interaction.guildId, 'events.verify.log_title2'))
                      .addFields(
                        { name: t(interaction.guildId, 'events.verify.log_member'), value: `${interaction.user.tag} (${interaction.user.id})`, inline: true },
                        { name: t(interaction.guildId, 'events.verify.log_type'), value: isCode ? t(interaction.guildId, 'events.verify.type_code') : t(interaction.guildId, 'events.verify.type_captcha'), inline: true },
                        { name: t(interaction.guildId, 'events.verify.log_age'), value: `<t:${Math.floor(interaction.user.createdTimestamp / 1000)}:R>`, inline: true }
                      )
                      .setTimestamp()
                    ]
                  }).catch(() => { });
                }
              }

              return interaction.editReply({
                content: t(interaction.guildId, 'events.verify.correct', { member: interaction.member })
              });
            } catch (err) {
              _logVerify('failed', isCode ? 'code' : 'captcha', 'role_error code=' + ((err && err.code) || '?') + ':' + String((err && err.message) || '').slice(0, 110));
              return interaction.editReply({ content: t(interaction.guildId, 'events.verify.role_error2') });
            }
          }
        } else {
          _logVerify('failed', isCode ? 'code' : 'captcha', 'wrong_answer');
          return interaction.editReply({
            content: t(interaction.guildId, 'events.verify.wrong')
          });
        }
      }

      // 2.5 التعامل مع زر الاشتراك في القيف أواي (Giveaways Pro)
      if (interaction.isButton() && interaction.customId === 'join_giveaway') {
        await interaction.deferReply({ flags: 64 }).catch(() => { });
        const giveaway = db.getGiveaway(interaction.message.id);
        // 🔒 (سد R5-14) العمود الصحيح هو status — `ended` مو موجودة بالسكيما فالبوابة كانت ديد كود
        if (!giveaway || giveaway.status === 'ended') {
          return interaction.editReply({ content: t(interaction.guildId, 'events.gwpro.ended') });
        }

        const entries = db.getGiveawayEntries(interaction.message.id);
        const hasJoined = entries.includes(interaction.user.id);

        if (hasJoined) {
          const confirmRow = new ActionRowBuilder().addComponents(
            new ButtonBuilder()
              .setCustomId(`slash_gw_leave_confirm_${interaction.message.id}`)
              .setLabel(t(interaction.guildId, 'events.gw.leave_confirm_label'))
              .setStyle(ButtonStyle.Danger)
              .setEmoji(E.parse('trash')),
            new ButtonBuilder()
              .setCustomId('gw_leave_cancel')
              .setLabel(t(interaction.guildId, 'events.gw.leave_cancel_label'))
              .setStyle(ButtonStyle.Secondary)
          );

          return interaction.editReply({
            content: t(interaction.guildId, 'events.gw.leave_confirm_text', { prize: giveaway.prize }),
            components: [confirmRow]
          });
        } else {
          if (giveaway.required_role && !interaction.member.roles.cache.has(giveaway.required_role)) {
            return interaction.editReply({
              content: t(interaction.guildId, 'events.gwpro.need_role', { role: giveaway.required_role })
            });
          }

          if (giveaway.min_account_age > 0) {
            const ageDays = (Date.now() - interaction.user.createdTimestamp) / (1000 * 60 * 60 * 24);
            if (ageDays < giveaway.min_account_age) {
              return interaction.editReply({
                content: t(interaction.guildId, 'events.gwpro.low_age', { min: giveaway.min_account_age, age: Math.floor(ageDays) })
              });
            }
          }

          if (giveaway.min_level > 0) {
            const userDb = db.getUser(interaction.user.id, interaction.guild.id);
            if ((userDb.level || 0) < giveaway.min_level) {
              return interaction.editReply({
                content: t(interaction.guildId, 'events.gwpro.low_level', { min: giveaway.min_level, level: userDb.level || 0 })
              });
            }
          }

          if (Number(giveaway.min_invites || 0) > 0) {
            const inv = db.getInvites ? db.getInvites(interaction.guildId, interaction.user.id) : null;
            if ((inv?.total || 0) < Number(giveaway.min_invites)) {
              return interaction.editReply({
                content: `❌ تحتاج إلى **${giveaway.min_invites}** دعوة صالحة للمشاركة (لديك ${inv?.total || 0}).`
              });
            }
          }

          db.addGiveawayEntry(interaction.message.id, interaction.user.id);
          const newEntries = db.getGiveawayEntries(interaction.message.id);
          const hasBonus = giveaway.extra_role && interaction.member.roles.cache.has(giveaway.extra_role);

          const newRow = new ActionRowBuilder().addComponents(
            new ButtonBuilder()
              .setCustomId('join_giveaway')
              .setLabel(t(interaction.guildId, 'events.gw.join_btn', { count: newEntries.length }))
              .setStyle(ButtonStyle.Success),
            new ButtonBuilder()
              .setCustomId('view_giveaway_entries')
              .setLabel(t(interaction.guildId, 'events.gw.entries_btn'))
              .setStyle(ButtonStyle.Secondary)
          );
          await interaction.message.edit({ components: [newRow] }).catch(() => { });

          return interaction.editReply({
            content: t(interaction.guildId, 'events.gwpro.joined', { bonus: hasBonus ? t(interaction.guildId, 'events.gwpro.bonus') : '' })
          });
        }
      }

      // 2.6 استعراض المشتركين في القيف أواي
      if (interaction.isButton() && interaction.customId === 'view_giveaway_entries') {
        await interaction.deferReply({ flags: 64 }).catch(() => { });
        const giveaway = db.getGiveaway(interaction.message.id);
        if (!giveaway) {
          return interaction.editReply({ content: t(interaction.guildId, 'events.gwpro.not_found') });
        }
        const entries = db.getGiveawayEntries(interaction.message.id);
        if (entries.length === 0) {
          return interaction.editReply({ content: t(interaction.guildId, 'events.gwpro.no_entries') });
        }

        const topEntries = entries.slice(0, 30).map((id, i) => `${i + 1}. <@${id}>`).join('\n');
        const countText = entries.length > 30 ? t(interaction.guildId, 'events.gwpro.entries_more', { n: entries.length - 30 }) : '';

        return interaction.editReply({
          content: t(interaction.guildId, 'events.gwpro.entries_list', { count: entries.length, list: topEntries, more: countText })
        });
      }

      // 3. التعامل مع أزرار وقوائم التذاكر المخصصة (Custom Tickets)
      const isTicketButton = interaction.isButton() && (interaction.customId === 'open_ticket' || interaction.customId.startsWith('ticket_open_'));
      const isTicketSelect = interaction.isStringSelectMenu() && interaction.customId.startsWith('ticket_select_');

      // 3.0 إرسال نموذج ما قبل فتح التذكرة (Intake Modal Submit)
      if (interaction.isModalSubmit() && interaction.customId.startsWith('ticket_form_modal|')) {
        const _token = interaction.customId.slice('ticket_form_modal|'.length);
        _pruneTicketFormSessions();
        const _sess = _ticketFormSessions.get(_token);
        _ticketFormSessions.delete(_token);
        await interaction.deferReply({ flags: 64 }).catch(() => {});
        try {
          if (!_sess || String(_sess.userId) !== String(interaction.user.id) || String(_sess.guildId) !== String(interaction.guild.id)) {
            return interaction.editReply({ content: t(interaction.guildId, 'tickets.form.expired') }).catch(() => {});
          }
          const _settings = db.getGuildSettings ? db.getGuildSettings(interaction.guildId) : {};
          if (!_isTicketsEnabled(_settings)) return interaction.editReply({ content: E.ticket + E.ticket + ' نظام التذاكر معطل حالياً.' }).catch(() => {});
          const _panel = _sess.panelId ? db.getTicketPanel(_sess.panelId) : null;
          let _catConfig = null;
          if (_panel?.categories_json) {
            try { _catConfig = JSON.parse(_panel.categories_json)[_sess.selectedCategoryType]; } catch {}
          }
          if (_catConfig && (_catConfig.enabled === false || _catConfig.enabled === 0 || _catConfig.enabled === '0')) {
            return interaction.editReply({ content: E.warn + E.warn + ' ' + t(interaction.guildId, 'tickets.category.section_disabled') }).catch(() => {});
          }
          const _cleanCat = String(_sess.selectedCategoryType || 'General').replace(/[^a-zA-Z0-9\u0621-\u064A]/g, '-').slice(0, 15);
          if (_ticketCreating.has(interaction.user.id)) {
            return interaction.editReply({ content: E.timeout + E.timeout + __tr(' تذكرتك قيد الإنشاء الآن — انتظر لحظات.') }).catch(() => {});
          }
          const _existing = await _findExistingTicketChannel(interaction, _cleanCat);
          if (_existing) {
            return interaction.editReply({ content: t(interaction.guildId, 'events.ticket.exists', { channel: _existing.id }) }).catch(() => {});
          }
          const _answers = (_sess.questions || []).map((q, i) => {
            let answer = '';
            try { answer = String(interaction.fields.getTextInputValue('q' + i) || '').trim().slice(0, 1000); } catch (e) {}
            return { question: String(q.text || '').slice(0, 120), answer };
          }).filter(a => a.answer);
          return await _createTicketChannel(interaction, client, {
            panel: _panel, settings: _settings,
            selectedCategoryType: _sess.selectedCategoryType,
            categoryLabel: _sess.categoryLabel,
            catConfig: _catConfig,
            formAnswers: _answers
          });
        } catch (err) {
          console.error('Ticket form submit failed:', err?.message || err);
          return interaction.editReply({ content: E.error + E.error + ' فشل إنشاء التذكرة — جرّب مرة أخرى.' }).catch(() => {});
        }
      }

      if (isTicketButton || isTicketSelect) {
        try {
          const _tSettings = db.getGuildSettings ? db.getGuildSettings(interaction.guildId) : {};
          if (!_isTicketsEnabled(_tSettings)) {
            return interaction.reply({ content: E.ticket + E.ticket + ' نظام التذاكر معطل حالياً.', flags: 64 }).catch(() => {});
          }
          let panelId = null;
          let selectedCategoryType = 'General';
          let categoryLabel = 'Ticket';
          if (interaction.isButton() && interaction.customId.startsWith('ticket_open_')) {
            panelId = interaction.customId.replace('ticket_open_', '');
          } else if (interaction.isStringSelectMenu()) {
            panelId = interaction.customId.replace('ticket_select_', '');
            selectedCategoryType = interaction.values[0];
            const selectedOption = interaction.component?.options?.find(o => o.value === selectedCategoryType);
            categoryLabel = selectedOption ? (selectedOption.label || selectedCategoryType) : selectedCategoryType;
          }
          const panel = panelId ? db.getTicketPanel(panelId) : null;
          const settings = db.getGuildSettings(interaction.guild.id);
          let catConfig = null;
          if (panel?.categories_json) {
            try { catConfig = JSON.parse(panel.categories_json)[selectedCategoryType]; } catch {}
          }
          if (catConfig && (catConfig.enabled === false || catConfig.enabled === 0 || catConfig.enabled === '0')) {
            return interaction.reply({ content: E.warn + E.warn + ' ' + t(interaction.guildId, 'tickets.category.section_disabled'), flags: 64 }).catch(() => {});
          }
          const cleanCategory = selectedCategoryType.replace(/[^a-zA-Z0-9\u0621-\u064A]/g, '-').slice(0, 15);
          if (_ticketCreating.has(interaction.user.id)) {
            return interaction.reply({ content: E.timeout + E.timeout + __tr(' تذكرتك قيد الإنشاء الآن — انتظر لحظات.'), flags: 64 }).catch(() => {});
          }
          const existingTicket = await _findExistingTicketChannel(interaction, cleanCategory);
          if (existingTicket) {
            return interaction.reply({ content: t(interaction.guildId, 'events.ticket.exists', { channel: existingTicket.id }), flags: 64 }).catch(() => {});
          }
          const questions = _getTicketFormQuestions(interaction.guildId);
          if (questions.length) {
            _pruneTicketFormSessions();
            const token = `${interaction.user.id}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
            _ticketFormSessions.set(token, {
              userId: interaction.user.id,
              guildId: interaction.guild.id,
              panelId, selectedCategoryType, categoryLabel, questions,
              expires: Date.now() + 10 * 60 * 1000
            });
            const modalTitle = String(t(interaction.guildId, 'tickets.form.modal_title') || __tr('نموذج فتح التذكرة')).slice(0, 45);
            const modal = new ModalBuilder().setCustomId(`ticket_form_modal|${token}`).setTitle(modalTitle);
            for (let i = 0; i < questions.length; i++) {
              const q = questions[i];
              const input = new TextInputBuilder()
                .setCustomId('q' + i)
                .setLabel(String(q.text || ('Question ' + (i + 1))).slice(0, 45))
                .setStyle(q.type === 'short' ? TextInputStyle.Short : TextInputStyle.Paragraph)
                .setRequired(i === 0)
                .setMaxLength(q.type === 'short' ? 200 : 1000);
              modal.addComponents(new ActionRowBuilder().addComponents(input));
            }
            return interaction.showModal(modal);
          }
          await interaction.deferReply({ flags: 64 }).catch(() => {});
          return await _createTicketChannel(interaction, client, {
            panel, settings, selectedCategoryType, categoryLabel, catConfig, formAnswers: null
          });
        } catch (err) {
          try {
            console.error('Ticket open flow failed:', JSON.stringify({ message: err?.message, code: err?.code, status: err?.status }));
          } catch {}
          try {
            if (interaction.deferred || interaction.replied) return interaction.editReply({ content: E.error + E.error + ' فشل فتح التذكرة — جرّب مرة أخرى.' }).catch(() => {});
            return interaction.reply({ content: E.error + E.error + ' فشل فتح التذكرة — جرّب مرة أخرى.', flags: 64 }).catch(() => {});
          } catch {}
        }
      }

      // ==========================================
      // 4. خيارات التذكرة (Ticket Options Dropdown - Image 5)
      // ==========================================
      if (interaction.isButton() && interaction.customId === 'ticket_options_menu_btn') {
        const selectMenu = new StringSelectMenuBuilder()
          .setCustomId('ticket_actions_select')
          .setPlaceholder('Choose a Ticket Action')
          .addOptions([
            {
              label: 'Close with Reason',
              description: 'Close the ticket with reason',
              value: 'action_close_reason',
              emoji: E.parse('lock')
            },
            {
              label: 'Add User to Ticket',
              description: 'Add a user to the ticket',
              value: 'action_add_user',
              emoji: E.parse('members')
            },
            {
              label: 'Member PM Reminder',
              description: 'Send a PM reminder to the ticket creator',
              value: 'action_pm_reminder',
              emoji: E.parse('mail')
            },
            {
              label: 'Request Ticket Copy',
              description: 'Request a copy of the ticket',
              value: 'action_request_copy',
              emoji: E.parse('logs')
            }
          ]);

        const actionRow = new ActionRowBuilder().addComponents(selectMenu);

        return interaction.reply({
          components: [actionRow],
          flags: 64
        });
      }

      // 4.1 التعامل مع اختيار خيار من قائمة خيارات التذكرة (Dropdown Actions)
      if (interaction.isButton() && interaction.customId.startsWith('ticket_remove_mention_')) {
        if (!interaction.member.permissions.has('ManageChannels') && !interaction.member.permissions.has('Administrator')) {
          return interaction.reply({ content: E.error + E.error + __tr(' هذا الزر متاح للإدارة فقط.'), ephemeral: true });
        }
        const targetId = interaction.customId.replace('ticket_remove_mention_', '');
        await interaction.channel.permissionOverwrites.delete(targetId).catch(() => {});
        await interaction.message.edit({ components: [] }).catch(() => {});
        return interaction.reply({ content: __tr("{0} تم سحب صلاحية <@{1}> من هذه التذكرة.", { 0: (E.trash), 1: (targetId) }), ephemeral: true });
      }

      if (interaction.isButton() && interaction.customId.startsWith('escrow_')) {
        await interaction.deferReply({ ephemeral: true });
        try {
          const _dbMod = require('../../database');
          const db = _dbMod.db || _dbMod;
          const parts = interaction.customId.split('_');
          const action = parts[1];
          const tradeId = Number(parts[2]);
          const t = db.prepare('SELECT * FROM escrow_trades WHERE id = ?').get(tradeId);
          if (!t || t.status !== 'held') return interaction.editReply({ content: E.warn + E.warn + ' هذه الصفقة منتهية بالفعل.' });

          const isAdmin = interaction.member.permissions.has('Administrator');

          if (action === 'confirm') {
            if (!isAdmin) return interaction.editReply({ content: E.error + E.error + __tr(' تأكيد وإتمام الصفقة متاح للإدارة فقط لمنع الاحتيال.') });
            if ((t.currency || 'nebula') === 'nebula') {
              db.prepare('UPDATE users SET coins = coins + ? WHERE user_id = ?').run(t.amount, t.seller_id);
            }
            db.prepare('UPDATE escrow_trades SET status = ? WHERE id = ?').run('completed', tradeId);
            await interaction.message.edit({ components: [] }).catch(() => {});
            return interaction.editReply({ content: __tr("{0} تم تأكيد إتمام الصفقة #{1} لصالح <@{2}>.", { 0: (E.success), 1: (tradeId), 2: (t.seller_id) }) });
          }

          if (action === 'cancel') {
            if (!isAdmin) return interaction.editReply({ content: E.error + E.error + __tr(' إلغاء الصفقة متاح للإدارة فقط لمنع التلاعب.') });
            if ((t.currency || 'nebula') === 'nebula') {
              db.prepare('UPDATE users SET coins = coins + ? WHERE user_id = ?').run(t.amount, t.buyer_id);
            }
            db.prepare('UPDATE escrow_trades SET status = ? WHERE id = ?').run('cancelled', tradeId);
            await interaction.message.edit({ components: [] }).catch(() => {});
            return interaction.editReply({ content: __tr("{0} تم إلغاء الصفقة #{1}.", { 0: (E.refresh), 1: (tradeId) }) });
          }

          if (action === 'dispute') {
            db.prepare('UPDATE escrow_trades SET status = ? WHERE id = ?').run('disputed', tradeId);
            const modCh = interaction.guild.channels.cache.find(c => c.isTextBased() && c.name && (c.name.includes('moderator') || c.name.includes('logs') || c.name.includes('bot-status')));
            if (modCh) {
              await modCh.send({ content: `${E.shield} **نزاع في صفقة وساطة #${tradeId}** بين <@${t.buyer_id}> و <@${t.seller_id}> بمبلغ **${t.amount}** Orbit\n${E.invite} رابط الصفقة: ${interaction.message.url}` }).catch(() => {});
            }
            return interaction.editReply({ content: __tr("{0} تم فتح نزاع للصفقة #{1} وإرسال تنبيه للإدارة!", { 0: (E.shield), 1: (tradeId) }) });
          }
        } catch (err) {
          return interaction.editReply({ content: __tr("{0} خطأ: {1}", { 0: (E.error), 1: (err.message) }) });
        }
      }

      if (interaction.isButton() && interaction.customId.startsWith('auction_cancel_')) {
        await interaction.deferReply({ ephemeral: true });
        if (!interaction.member.permissions.has('Administrator')) {
          return interaction.editReply({ content: E.error + E.error + __tr(' إلغاء المزاد متاح للأدمن فقط.') });
        }
        const _dbMod = require('../../database');
        const db = _dbMod.db || _dbMod;
        const auctionId = Number(interaction.customId.split('_')[2]);
        const a = db.prepare('SELECT * FROM auctions WHERE id = ?').get(auctionId);
        if (!a || a.status !== 'active') return interaction.editReply({ content: E.warn + E.warn + ' المزاد منتهي بالفعل.' });
        db.prepare('UPDATE auctions SET status = ? WHERE id = ?').run('cancelled', auctionId);
        if (a.highest_bidder) {
          db.prepare('UPDATE users SET coins = coins + ? WHERE user_id = ?').run(Number(a.current_bid), a.highest_bidder);
        }
        await interaction.message.edit({ components: [] }).catch(() => {});
        return interaction.editReply({ content: __tr("{0} تم إلغاء المزاد #{1} وإرجاع Orbit للمزايد.", { 0: (E.trash), 1: (auctionId) }) });
      }

      if (interaction.isButton() && interaction.customId.startsWith('auction_bid_')) {
        await interaction.deferReply({ ephemeral: true });
        try {
          const _dbMod = require('../../database');
          const db = _dbMod.db || _dbMod;
          const parts = interaction.customId.split('_');
          const auctionId = Number(parts[2]);
          const mult = Number(parts[3] || 1);
          const a = db.prepare('SELECT * FROM auctions WHERE id = ?').get(auctionId);
          if (!a || a.status !== 'active' || Date.now() > a.ends_at) {
            return interaction.editReply({ content: E.clock + E.clock + __tr(' هذا المزاد منتهي.') });
          }
          if (a.highest_bidder === interaction.user.id) {
            return interaction.editReply({ content: E.trophy + E.trophy + __tr(' أنت بالفعل صاحب أعلى مزايدة حالياً!') });
          }
          const newBid = Number(a.current_bid) + Number(a.min_bid) * mult;
          const userRow = db.prepare('SELECT coins FROM users WHERE user_id = ?').get(interaction.user.id);
          const bal = Number(userRow?.coins || 0);
          if (bal < newBid) {
            return interaction.editReply({ content: __tr("{0} رصيدك غير كافٍ! تحتاج **{1}** Orbit ولديك **{2}** Orbit.", { 0: (E.error), 1: (newBid), 2: (bal) }) });
          }
          // حجز المبلغ الجديد وإرجاع المبلغ للمزايد السابق
          db.prepare('UPDATE users SET coins = coins - ? WHERE user_id = ?').run(newBid, interaction.user.id);
          if (a.highest_bidder) {
            db.prepare('UPDATE users SET coins = coins + ? WHERE user_id = ?').run(Number(a.current_bid), a.highest_bidder);
            interaction.client.users.fetch(a.highest_bidder).then(u => u.send(`${E.warn} تم تجاوز مزايدتك في مزاد **${a.item_name}**! تم إرجاع **${a.current_bid}** Orbit لرصيدك.`).catch(() => {})).catch(() => {});
          }
          // تمديد 30 ثانية إذا بقي أقل من 30 ثانية (منع القنص)
          let newEndsAt = a.ends_at;
          if (a.ends_at - Date.now() < 30000) newEndsAt = Date.now() + 30000;
          db.prepare('UPDATE auctions SET current_bid = ?, highest_bidder = ?, ends_at = ? WHERE id = ?').run(newBid, interaction.user.id, newEndsAt, auctionId);

          const endsTs = Math.floor(newEndsAt / 1000);
          const updatedEmbed = EmbedBuilder.from(interaction.message.embeds[0])
            .setFields(
              { name: E.economy + E.economy + __tr(' السعر الحالي'), value: `**${newBid}** Orbit`, inline: true },
              { name: E.stats + E.stats + __tr(' أقل زيادة'), value: `**+${a.min_bid}** Orbit`, inline: true },
              { name: E.trophy + E.trophy + __tr(' أعلى مزايد'), value: `<@${interaction.user.id}>`, inline: true },
              { name: E.timeout + E.timeout + __tr(' ينتهي'), value: `<t:${endsTs}:R>`, inline: false }
            );
          await interaction.message.edit({ embeds: [updatedEmbed] }).catch(() => {});
          return interaction.editReply({ content: __tr("{0} تمت مزايدتك بنجاح بمبلغ **{1}** Orbit!", { 0: (E.success), 1: (newBid) }) });
        } catch (err) {
          return interaction.editReply({ content: __tr("{0} خطأ: {1}", { 0: (E.error), 1: (err.message) }) });
        }
      }

      if (interaction.isButton() && interaction.customId === 'kb_solved') {
        await interaction.reply({ content: E.success + E.success + __tr(' سعيدون بحل مشكلتك! سيتم إغلاق التذكرة خلال 5 ثوانٍ...') });
        setTimeout(() => interaction.channel.delete().catch(() => {}), 5000);
        return;
      }

      if (interaction.isButton() && interaction.customId === 'kb_staff') {
        return interaction.reply({ content: E.bot + E.bot + __tr(' تم إرسال تنبيه لفريق الدعم الفني، سيتواصل معك أحد المشرفين قريباً.') });
      }

      if (interaction.isStringSelectMenu() && interaction.customId === 'roleshop_buy_select') {
        await interaction.deferReply({ ephemeral: true });
        try {
          const _dbMod = require('../../database');
          const db = _dbMod.db || _dbMod;
          const roleId = interaction.values[0];
          const role = interaction.guild.roles.cache.get(roleId);
          if (!role) return interaction.editReply({ content: E.error + E.error + __tr(' هذه الرتبة غير موجودة.') });
          const item = db.prepare('SELECT * FROM store_items WHERE guild_id = ? AND role_id = ?').get(interaction.guild.id, roleId);
          if (!item) return interaction.editReply({ content: E.error + E.error + __tr(' هذه الرتبة غير متوفرة في المتجر.') });
          const price = Number(item.price || 0);
          const userRow = db.prepare('SELECT coins FROM users WHERE user_id = ?').get(interaction.user.id);
          const balance = Number(userRow?.coins || 0);
          if (balance < price) {
            return interaction.editReply({ content: __tr("{0} رصيدك غير كافٍ! تحتاج **{1}** Orbit ولديك **{2}** Orbit.", { 0: (E.error), 1: (price), 2: (balance) }) });
          }
          await interaction.member.roles.add(role);
          db.prepare('UPDATE users SET coins = coins - ? WHERE user_id = ?').run(price, interaction.user.id);
          try {
            db.prepare('CREATE TABLE IF NOT EXISTS store_purchases (id INTEGER PRIMARY KEY AUTOINCREMENT, guild_id TEXT, user_id TEXT, username TEXT, role_name TEXT, price INTEGER, created_at TEXT)').run();
            db.prepare('INSERT INTO store_purchases (guild_id, user_id, username, role_name, price, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(interaction.guild.id, interaction.user.id, interaction.user.username, role.name, price, new Date().toISOString());
          } catch {}
          return interaction.editReply({ content: __tr("{0} مبروك! تم شراء رتبة {1} مقابل **{2}** Orbit.", { 0: (E.success), 1: (role), 2: (price) }) });
        } catch (err) {
          return interaction.editReply({ content: __tr("{0} تعذر منح الرتبة: {1}", { 0: (E.error), 1: (err.message) }) });
        }
      }

      if (interaction.isStringSelectMenu() && interaction.customId === 'ticket_actions_select') {
        const action = interaction.values[0];
        const ticketData = db.getTicket(interaction.channel.id);

        if (!ticketData) {
          return interaction.reply({ content: t(interaction.guildId, 'events.ticket.action_not_ticket'), flags: 64 });
        }

        // 🔒 بوابة الصلاحيات: الطاقم الإداري أو صاحب التذكرة
        // ⚠️ الإغلاق الذاتي لصاحب التذكرة مسموح — إضافة عضو/تذكير/نسخة السجل للطاقم فقط
        let _tStaff = interaction.member.permissions.has(PermissionFlagsBits.ManageChannels) ||
          interaction.member.permissions.has(PermissionFlagsBits.Administrator);
        try {
          if (!_tStaff) {
            const _ts = db.getGuildSettings(interaction.guild.id) || {};
            const _tid = _ts.support_role || _ts.ticket_role || _ts.staff_role;
            if (_tid && interaction.member.roles.cache.has(String(_tid))) _tStaff = true;
          }
        } catch {}
        const _tOwner = ticketData.user_id === interaction.user.id;

        // A. Close with Reason — الطاقم أو صاحب التذكرة فقط
        if (action === 'action_close_reason') {
          if (!_tStaff && !_tOwner) {
            return interaction.reply({ content: E.lock + E.lock + __tr(' هذا الإجراء للطاقم الإداري أو صاحب التذكرة فقط.'), flags: 64 });
          }
          const modal = new ModalBuilder()
            .setCustomId('modal_close_ticket_reason')
            .setTitle('Close Ticket with Reason');

          const reasonInput = new TextInputBuilder()
            .setCustomId('ticket_close_reason_input')
            .setLabel(t(interaction.guildId, 'events.ticket.close_label'))
            .setStyle(TextInputStyle.Paragraph)
            .setPlaceholder(t(interaction.guildId, 'events.ticket.close_ph'))
            .setRequired(false)
            .setMaxLength(500);

          modal.addComponents(new ActionRowBuilder().addComponents(reasonInput));
          return interaction.showModal(modal);
        }

        // B. Add User to Ticket — الطاقم فقط
        if (action === 'action_add_user') {
          if (!_tStaff) {
            return interaction.reply({ content: E.lock + E.lock + __tr(' إضافة أعضاء إلى التذكرة متاحة للطاقم الإداري فقط.'), flags: 64 });
          }
          const userSelect = new UserSelectMenuBuilder()
            .setCustomId('ticket_user_add_select')
            .setPlaceholder(t(interaction.guildId, 'events.ticket.add_user_ph'))
            .setMinValues(1)
            .setMaxValues(1);

          return interaction.reply({
            content: t(interaction.guildId, 'events.ticket.add_user_prompt'),
            components: [new ActionRowBuilder().addComponents(userSelect)],
            flags: 64
          });
        }

        // C. Member PM Reminder — الطاقم فقط
        if (action === 'action_pm_reminder') {
          if (!_tStaff) {
            return interaction.reply({ content: E.lock + E.lock + __tr(' تذكير صاحب التذكرة متاح للطاقم الإداري فقط.'), flags: 64 });
          }
          await interaction.deferReply({ flags: 64 });
          try {
            const ticketOwner = await client.users.fetch(ticketData.user_id).catch(() => null);
            if (!ticketOwner) {
              return interaction.editReply({ content: t(interaction.guildId, 'events.ticket.owner_not_found') });
            }

            const reminderEmbed = new EmbedBuilder()
              .setColor('#06070a')
              .setTitle(t(interaction.guildId, 'events.ticket.reminder_title'))
              .setDescription(t(interaction.guildId, 'events.ticket.reminder_desc', { user: ticketOwner.username, guild: interaction.guild.name, channel: interaction.channel.id }))
              .setTimestamp();

            await ticketOwner.send({ embeds: [reminderEmbed] });
            await interaction.channel.send({ content: t(interaction.guildId, 'events.ticket.reminder_sent', { user: ticketData.user_id }) });
            return interaction.editReply({ content: t(interaction.guildId, 'events.ticket.reminder_done') });
          } catch (e) {
            return interaction.editReply({ content: t(interaction.guildId, 'events.ticket.reminder_fail') });
          }
        }

        // D. Request Ticket Copy (Transcript directly to user) — الطاقم فقط (ملف السجل خاص)
        if (action === 'action_request_copy') {
          if (!_tStaff) {
            return interaction.reply({ content: E.lock + E.lock + __tr(' طلب نسخة السجل متاح للطاقم الإداري فقط.'), flags: 64 });
          }
          await interaction.deferReply({ flags: 64 });
          try {
            const { generateHtmlTranscript } = require('../../utils/transcript');
            const transcriptResult = await generateHtmlTranscript(interaction.channel);
            if (transcriptResult?.attachment) {
              await interaction.user.send({
                content: t(interaction.guildId, 'events.ticket.copy_content', { channel: interaction.channel.name, guild: interaction.guild.name }),
                files: [transcriptResult.attachment]
              }).catch(() => {});
              return interaction.editReply({ content: t(interaction.guildId, 'events.ticket.copy_done') });
            } else {
              return interaction.editReply({ content: t(interaction.guildId, 'events.ticket.copy_fail') });
            }
          } catch (e) {
            return interaction.editReply({ content: t(interaction.guildId, 'events.ticket.copy_error') });
          }
        }
      }

      // 4.2 إضافة مستخدم بعد اختياره من UserSelect
      if (interaction.isUserSelectMenu() && interaction.customId === 'ticket_user_add_select') {
        // 🔒 الطاقم فقط — دفاع ثانٍ حتى لو جيء قائمة الاختيار من مصدر مزيف
        try {
          const _tsS = db.getGuildSettings(interaction.guild.id) || {};
          const _tsR = _tsS.support_role || _tsS.ticket_role || _tsS.staff_role;
          const _tsOk = interaction.member.permissions.has(PermissionFlagsBits.ManageChannels) ||
            interaction.member.permissions.has(PermissionFlagsBits.Administrator) ||
            (_tsR && interaction.member.roles.cache.has(String(_tsR)));
          if (!_tsOk) {
            return interaction.reply({ content: E.lock + E.lock + __tr(' إضافة أعضاء إلى التذكرة متاحة للطاقم الإداري فقط.'), flags: 64 });
          }
        } catch (e) {
          return interaction.reply({ content: E.lock + E.lock + __tr(' تعذر التحقق من صلاحياتك.'), flags: 64 });
        }
        const targetUserId = interaction.values[0];
        await interaction.deferReply({ flags: 64 });

        try {
          await interaction.channel.permissionOverwrites.edit(targetUserId, {
            ViewChannel: true,
            SendMessages: true,
            AttachFiles: true,
            ReadMessageHistory: true,
            EmbedLinks: true
          });
          await interaction.channel.send({ content: t(interaction.guildId, 'events.ticket.user_added', { user: targetUserId, staff: interaction.user }) });
          return interaction.editReply({ content: t(interaction.guildId, 'events.ticket.user_added_ok', { user: targetUserId }) });
        } catch (e) {
          return interaction.editReply({ content: t(interaction.guildId, 'events.ticket.user_add_fail') });
        }
      }

      // ==========================================
      // 5. استلام التذكرة (Claim Ticket)
      // ==========================================
      if (interaction.isButton() && interaction.customId === 'claim_ticket') {
        const ticketData = db.getTicket(interaction.channel.id);
        const settings = db.getGuildSettings(interaction.guild.id);
        const supportRoleId = settings.support_role || settings.ticket_role || settings.staff_role;

        const isStaff = interaction.member.permissions.has(PermissionFlagsBits.ManageChannels) ||
          interaction.member.permissions.has(PermissionFlagsBits.Administrator) ||
          (supportRoleId && interaction.member.roles.cache.has(supportRoleId));

        // منع صاحب التذكرة من استلام تذكرته بنفسه (Image 5: "You cannot claim your own ticket.")
        if (ticketData?.user_id === interaction.user.id && !interaction.member.permissions.has(PermissionFlagsBits.Administrator)) {
          return interaction.reply({ content: 'You cannot claim your own ticket.', flags: 64 });
        }

        if (!isStaff) {
          return interaction.reply({ content: t(interaction.guildId, 'events.ticket.claim_staff'), flags: 64 });
        }

        if (ticketData?.claimed_by) {
          return interaction.reply({ content: t(interaction.guildId, 'events.ticket.claim_taken', { user: ticketData.claimed_by }), flags: 64 });
        }

        // 🔒 حماية سباق الاستلام (claimTicket صار شرطي claimed_by IS NULL ويرجع هل فعلاً صار استلام) — أوّل موظف يفوز
        const _claimOk = db.claimTicket(interaction.channel.id, interaction.user.id);
        if (!_claimOk) {
          const _cRow = db.getTicket(interaction.channel.id);
          return interaction.reply({ content: t(interaction.guildId, 'events.ticket.claim_taken', { user: _cRow?.claimed_by || 'موظف آخر للتو' }), flags: 64 });
        }
        if (db.recordStaffAction) {
          db.recordStaffAction(interaction.guild.id, interaction.user.id, 'ticket_claim', ticketData?.user_id || null, 'استلام تذكرة');
        }
        if (db.touchStaffShiftAction) db.touchStaffShiftAction(interaction.guild.id, interaction.user.id);

        // تعديل الصلاحيات
        await interaction.channel.permissionOverwrites.edit(interaction.user.id, {
          ViewChannel: true,
          SendMessages: true,
          AttachFiles: true,
          ReadMessageHistory: true
        }).catch(() => {});

        const updatedButtonsRow = new ActionRowBuilder().addComponents(
          new ButtonBuilder()
            .setCustomId('ticket_options_menu_btn')
            .setLabel('Ticket Options')
            .setEmoji(E.parse('folder'))
            .setStyle(ButtonStyle.Secondary),
          new ButtonBuilder()
            .setCustomId('unclaim_ticket')
            .setLabel('Unclaim')
            .setEmoji(E.parse('refresh'))
            .setStyle(ButtonStyle.Secondary)
        );

        const claimEmbed = new EmbedBuilder()
          .setColor('#10b981')
          .setDescription(t(interaction.guildId, 'events.ticket.claimed', { user: interaction.user }))
          .setTimestamp();

        await interaction.reply({ embeds: [claimEmbed] });
        return interaction.message.edit({ components: [updatedButtonsRow] }).catch(() => {});
      }

      // 5.5 إلغاء استلام التذكرة (Unclaim Ticket)
      if (interaction.isButton() && interaction.customId === 'unclaim_ticket') {
        const ticketData = db.getTicket(interaction.channel.id);
        const isClaimerOrAdmin = ticketData?.claimed_by === interaction.user.id || interaction.member.permissions.has(PermissionFlagsBits.Administrator);

        if (!isClaimerOrAdmin) {
          return interaction.reply({ content: t(interaction.guildId, 'events.ticket.unclaim_no_perm'), flags: 64 });
        }

        db.unclaimTicket(interaction.channel.id);

        const claimRow = new ActionRowBuilder().addComponents(
          new ButtonBuilder()
            .setCustomId('ticket_options_menu_btn')
            .setLabel('Ticket Options')
            .setEmoji(E.parse('folder'))
            .setStyle(ButtonStyle.Secondary),
          new ButtonBuilder()
            .setCustomId('claim_ticket')
            .setLabel('Claim')
            .setEmoji(E.parse('economy'))
            .setStyle(ButtonStyle.Secondary)
        );

        await interaction.reply({ content: t(interaction.guildId, 'events.ticket.unclaimed', { user: interaction.user }) });
        return interaction.message.edit({ components: [claimRow] }).catch(() => {});
      }

      // ==========================================
      // 5.5 معالجة قبول أو رفض أو دراسة الاقتراح بعد إرسال النموذج (Suggestion Modal Submit)
      // ==========================================
      if (interaction.isModalSubmit() && (interaction.customId.startsWith('modal_sugg_accept_') || interaction.customId.startsWith('modal_sugg_reject_') || interaction.customId.startsWith('modal_sugg_consider_'))) {
        await interaction.deferReply({ flags: 64 }).catch(() => {});
        // 🔒 بوابة ثانية: الزر مفحوص، لكن النموذج قد يُرسل مباشرة من عنصر بمعدلات — نفس فحص الزر بالضبط
        const _sgSettings = db.getGuildSettings ? db.getGuildSettings(interaction.guildId) : {};
        const _sgStaffRoles = String(_sgSettings.suggestions_staff_roles || '').split(/[,;\s]+/).filter(Boolean);
        const isStaffOrAdmin = interaction.member?.permissions?.has?.(PermissionFlagsBits.ManageGuild) ||
                                interaction.member?.permissions?.has?.(PermissionFlagsBits.Administrator) ||
                                interaction.member?.permissions?.has?.(PermissionFlagsBits.ModerateMembers) ||
                                _sgStaffRoles.some(rid => interaction.member?.roles?.cache?.has?.(rid));
        if (!isStaffOrAdmin) {
          return interaction.editReply({ content: t(interaction.guildId, 'suggest.staff.only') });
        }
        let actionType = 'accept';
        if (interaction.customId.startsWith('modal_sugg_reject_')) actionType = 'reject';
        if (interaction.customId.startsWith('modal_sugg_consider_')) actionType = 'consider';

        const prefix = `modal_sugg_${actionType}_`;
        const msgId = interaction.customId.replace(prefix, '');
        const defaultReasons = {
          accept: 'تمت الموافقة من قبل الإدارة',
          reject: 'تم الرفض من قبل الإدارة',
          consider: 'الفكرة مميزة وقيد الدراسة من قبل الفريق'
        };
        const reason = interaction.fields.getTextInputValue('sugg_decision_reason') || defaultReasons[actionType];

        const sugg = db.getSuggestion ? db.getSuggestion(msgId) : null;
        if (!sugg) {
          return interaction.editReply({ content: E.error + E.error + __tr(' لم يتم العثور على بيانات هذا الاقتراح في قاعدة البيانات.') });
        }

        const statusMap = { accept: 'accepted', reject: 'rejected', consider: 'considered' };
        const newStatus = statusMap[actionType];
        db.updateSuggestionStatus(msgId, newStatus, reason, interaction.user.id, interaction.guild.id);

        if (db.recordStaffAction) {
          db.recordStaffAction(interaction.guild.id, interaction.user.id, `sugg_${newStatus}`, sugg.user_id, reason);
        }

        const { buildSuggestionEmbed, buildSuggestionComponents } = require('../../utils/suggestionBuilder');

        // تحديث رسالة الاقتراح الأصلية
        try {
          const suggChannel = interaction.guild.channels.cache.get(sugg.channel_id) || await interaction.guild.channels.fetch(sugg.channel_id).catch(() => null);
          if (suggChannel) {
            const targetMsg = await suggChannel.messages.fetch(sugg.message_id).catch(() => null);
            if (targetMsg) {
              const suggAuthor = await client.users.fetch(sugg.user_id).catch(() => null);
              const userObj = suggAuthor || { tag: t(interaction.guildId, 'suggest.unknown_member'), username: t(interaction.guildId, 'suggest.unknown_member') };

              let upvotesList = [];
              let downvotesList = [];
              try { upvotesList = JSON.parse(sugg.upvotes || '[]'); } catch(e) {}
              try { downvotesList = JSON.parse(sugg.downvotes || '[]'); } catch(e) {}

              const updatedEmbed = buildSuggestionEmbed({
                user: userObj,
                content: sugg.content,
                title: sugg.title,
                code: sugg.id ? sugg.id.toString(36) : msgId.slice(-8),
                status: newStatus,
                upvotes: upvotesList.length,
                downvotes: downvotesList.length,
                createdAt: sugg.created_at ? sugg.created_at * 1000 : targetMsg.createdTimestamp,
                reviewerId: interaction.user.id,
                reason: reason,
                lang: interaction.guildId
              });

              // إذا تم القبول أو الرفض النهائي، نقفل الأزرار؛ إذا كانت قيد الدراسة تبقى الأزرار مفعلة
              const isFinal = newStatus === 'accepted' || newStatus === 'rejected';
              const newComponents = buildSuggestionComponents({
                upvotes: upvotesList.length,
                downvotes: downvotesList.length,
                disabled: isFinal,
                lang: interaction.guildId
              });

              await targetMsg.edit({ embeds: [updatedEmbed], components: newComponents });
            }
          }
        } catch (editErr) {
          console.error('Error updating suggestion message:', editErr);
        }

        // إرسال إشعار في الخاص لصاحب الاقتراح (حسب suggestions_dm_notify)
        try {
          const _dmSet = db.getGuildSettings ? db.getGuildSettings(interaction.guildId) : {};
          const _dmVal = _dmSet.suggestions_dm_notify;
          const _dmOn = (_dmVal === undefined || _dmVal === null || _dmVal === '') ? true : (String(_dmVal).toLowerCase() !== '0' && String(_dmVal).toLowerCase() !== 'false' && Number(_dmVal) !== 0);
          if (_dmOn) {
          const owner = await client.users.fetch(sugg.user_id).catch(() => null);
          if (owner) {
            const statusTitles = {
              accepted: t(interaction.guildId, 'suggest.notify.accepted'),
              rejected: t(interaction.guildId, 'suggest.notify.rejected'),
              considered: t(interaction.guildId, 'suggest.notify.considered')
            };
            const statusColors = {
              accepted: '#22c55e',
              rejected: '#ef4444',
              considered: '#3b82f6'
            };
            const notifyEmbed = new EmbedBuilder()
              .setColor(statusColors[newStatus] || '#9333ea')
              .setTitle(statusTitles[newStatus] || t(interaction.guildId, 'suggest.notify.default'))
              .setDescription(t(interaction.guildId, 'suggest.notify.desc', { user: owner.username, guild: interaction.guild.name, content: sugg.content.slice(0, 300), status: newStatus, reason }))
              .setTimestamp();
            await owner.send({ embeds: [notifyEmbed] }).catch(() => {});
          }
          } // end _dmOn
        } catch (e) {}

        // سجل قرارات الاقتراحات في روم اللوق المحدد
        try {
          const _lgSet = db.getGuildSettings ? db.getGuildSettings(interaction.guildId) : {};
          if (_lgSet.suggestions_log_channel) {
            const _lgCh = interaction.guild.channels.cache.get(_lgSet.suggestions_log_channel) || await interaction.guild.channels.fetch(_lgSet.suggestions_log_channel).catch(() => null);
            if (_lgCh && _lgCh.isTextBased()) {
              await _lgCh.send({ embeds: [new EmbedBuilder().setColor(newStatus === 'accepted' ? '#22c55e' : newStatus === 'rejected' ? '#ef4444' : '#3b82f6').setTitle(E.suggestions + E.suggestions + ' قرار اقتراح: ' + newStatus).addFields({ name: 'المقترح', value: `<@${sugg.user_id}>`, inline: true }, { name: 'المراجع', value: `<@${interaction.user.id}>`, inline: true }, { name: 'السبب', value: String(reason).slice(0, 1000) || '—', inline: false }).setTimestamp()] }).catch(() => {});
            }
          }
        } catch {}

        const actionLabels = { accept: t(interaction.guildId, 'suggest.button.accept'), reject: t(interaction.guildId, 'suggest.button.reject'), consider: t(interaction.guildId, 'suggest.action.consider_label') };
        return interaction.editReply({
          content: t(interaction.guildId, 'suggest.action.done', { action: actionLabels[actionType] })
        });
      }

      // ==========================================
      // 6. إغلاق التذكرة واللوق الاحترافي (Close with Reason & Log Embed - Image 1)
      // ==========================================
      if (interaction.isModalSubmit() && interaction.customId === 'modal_close_ticket_reason') {
        const reason = interaction.fields.getTextInputValue('ticket_close_reason_input') || t(interaction.guildId, 'events.ticket.close_no_reason');
        const ticketData = db.getTicket(interaction.channel.id);
        const settings = db.getGuildSettings(interaction.guild.id) || {};
        const staffClaimerId = ticketData?.claimed_by || null;

        // 🔒 الطاقم أو صاحب التذكرة فقط — دفاع ثانٍ حتى لو جاء المودال من مصدر مزيف
        const _cRole = settings.support_role || settings.ticket_role || settings.staff_role;
        const _closerStaff = interaction.member.permissions.has(PermissionFlagsBits.ManageChannels) ||
          interaction.member.permissions.has(PermissionFlagsBits.Administrator) ||
          (_cRole && interaction.member.roles.cache.has(String(_cRole)));
        const _closerOwner = ticketData && ticketData.user_id === interaction.user.id;
        if (!_closerStaff && !_closerOwner) {
          return interaction.reply({ content: E.lock + E.lock + __tr(' هذا الإجراء للطاقم الإداري أو صاحب التذكرة فقط.'), flags: 64 });
        }

        await interaction.deferReply().catch(() => {});

        db.closeTicket(interaction.channel.id, interaction.user.id, reason);

        // تسجيل نشاط الإدارة — فقط عند الإغلاق بيد الطاقم الفعلي (إغلاق صاحب التذكرة ما يعتبر نشاط ستاف)
        if (_closerStaff && db.recordStaffAction) {
          db.recordStaffAction(interaction.guild.id, interaction.user.id, 'ticket_close', ticketData ? ticketData.user_id : null, reason);
        }

        // توليد Transcript HTML وحفظ أرشيف التذكرة (حتى لو فشل توليد HTML)
        let transcriptResult = null;
        let transcriptSaveId = null;
        try {
          const { generateHtmlTranscript } = require('../../utils/transcript');
          transcriptResult = await generateHtmlTranscript(interaction.channel);
          if (transcriptResult) {
            const trSave = db.saveTranscript(interaction.guild.id, interaction.channel.id, ticketData?.user_id || 'unknown', interaction.user.id, reason, transcriptResult.html);
            transcriptSaveId = trSave?.lastInsertRowid || null;
          }
        } catch (tErr) {}
        try {
          if (db.archiveTicket) {
            db.archiveTicket({
              guild_id: interaction.guild.id,
              channel_id: interaction.channel.id,
              channel_name: interaction.channel.name,
              user_id: ticketData?.user_id || 'unknown',
              category: ticketData?.category || 'General',
              claimed_by: staffClaimerId || null,
              closed_by: interaction.user.id,
              reason,
              created_at: ticketData?.created_at || null,
              closed_at: Math.floor(Date.now() / 1000),
              transcript_id: transcriptSaveId
            });
          }
        } catch (e) {}
        try { require('../../utils/achievements').evaluateAchievements(interaction.user.id, interaction.guild.id, { force: true }); } catch (e) {}

        // Format dates exactly as shown in Image 1
        const createdDateObj = ticketData?.created_at ? new Date(ticketData.created_at * 1000) : new Date();
        const closedDateObj = new Date();

        const formatFullDateTime = (d) => {
          return d.toLocaleDateString('en-US', {
            weekday: 'long',
            year: 'numeric',
            month: 'long',
            day: 'numeric'
          }) + '\n' + d.toLocaleTimeString('en-US', {
            hour: 'numeric',
            minute: '2-digit',
            hour12: true
          });
        };

        const openTimeFormatted = formatFullDateTime(createdDateObj);
        const closeTimeFormatted = formatFullDateTime(closedDateObj);

        const noReasonEn = t('EN', 'events.ticket.close_no_reason');
        const noReasonAr = t('AR', 'events.ticket.close_no_reason');
        const closeReasonText = (reason && reason.trim() !== noReasonAr && reason.trim() !== noReasonEn) ? reason : t(interaction.guildId, 'events.ticket.close_no_reason');

        // إرسال اللوق لقناة السجلات (Exact 1:1 match to Wicks screenshot)
        const logChannelId = settings.ticket_log_channel || settings.log_channel;
        if (logChannelId) {
          try {
            const logChannel = interaction.guild.channels.cache.get(logChannelId) || await interaction.guild.channels.fetch(logChannelId).catch(() => null);
            if (logChannel && logChannel.isTextBased()) {
              const closeLogEmbed = new EmbedBuilder()
                .setColor('#06070a')
                .setAuthor({
                  name: interaction.guild.name,
                  iconURL: interaction.guild.iconURL({ dynamic: true }) || undefined
                })
                .setTitle('Ticket Closed')
                .addFields(
                  { name: 'Opened By', value: ticketData?.user_id ? `<@${ticketData.user_id}>` : 'Unknown', inline: true },
                  { name: 'Claimed By', value: staffClaimerId ? `<@${staffClaimerId}>` : 'No one', inline: true },
                  { name: 'Closed By', value: `<@${interaction.user.id}>`, inline: true },
                  { name: 'Open Time', value: openTimeFormatted, inline: true },
                  { name: 'Close Time', value: closeTimeFormatted, inline: true },
                  { name: '\u200B', value: '\u200B', inline: true },
                  { name: 'Close Reason', value: `\`\`\`fix\n${closeReasonText}\n\`\`\``, inline: false }
                )
                .setThumbnail('https://cdn.discordapp.com/emojis/1215354964654559282.png'); // Document icon

              const viewTranscriptBtnRow = new ActionRowBuilder().addComponents(
                new ButtonBuilder()
                  .setCustomId(`view_transcript_${interaction.channel.id}`)
                  .setLabel('View Ticket')
                  .setEmoji(E.parse('point'))
                  .setStyle(ButtonStyle.Secondary)
              );

              const files = transcriptResult?.attachment ? [transcriptResult.attachment] : [];
              await logChannel.send({ embeds: [closeLogEmbed], components: [viewTranscriptBtnRow], files }).catch(() => {});
            }
          } catch (logErr) {}
        }

        // إرسال نسخة في الخاص لصاحب التذكرة مع أزرار التقييم
        // 🔒 (سد M10): بوابة التقييم تعتمد على transcript محفوظ — إذا فشل التوليد/الحفظ ما تنرسل أزرار تقييم هدر، بس رسالة الختام تصير بلا أزرار
        const _trSaved = typeof db.getTranscript === 'function' ? db.getTranscript(interaction.channel.id) : null;
        const _ratingEnabled = _isTicketRatingEnabled(settings);
        if (ticketData?.user_id && _ratingEnabled) {
          try {
            const ticketOwner = await client.users.fetch(ticketData.user_id).catch(() => null);
            if (ticketOwner) {
              const ratingEmbed = new EmbedBuilder()
                .setColor('#06070a')
                .setTitle(t(interaction.guildId, 'events.ticket.rating_title'))
                .setDescription(t(interaction.guildId, 'events.ticket.rating_desc', { user: ticketOwner.username, guild: interaction.guild.name, reason }))
                .setFooter({ text: t(interaction.guildId, 'events.ticket.rating_footer') })
                .setTimestamp();

              const userFiles = transcriptResult?.attachment ? [transcriptResult.attachment] : [];
              if (_trSaved) {
                const ratingRow = new ActionRowBuilder().addComponents(
                  new ButtonBuilder().setCustomId(`rate_ticket_1_${interaction.channel.id}_${staffClaimerId || '0'}_${interaction.guild.id}`).setLabel(E.star + E.star + ' 1').setStyle(ButtonStyle.Secondary),
                  new ButtonBuilder().setCustomId(`rate_ticket_2_${interaction.channel.id}_${staffClaimerId || '0'}_${interaction.guild.id}`).setLabel(E.star + E.star + ' 2').setStyle(ButtonStyle.Secondary),
                  new ButtonBuilder().setCustomId(`rate_ticket_3_${interaction.channel.id}_${staffClaimerId || '0'}_${interaction.guild.id}`).setLabel(E.star + E.star + ' 3').setStyle(ButtonStyle.Secondary),
                  new ButtonBuilder().setCustomId(`rate_ticket_4_${interaction.channel.id}_${staffClaimerId || '0'}_${interaction.guild.id}`).setLabel(E.star + E.star + ' 4').setStyle(ButtonStyle.Primary),
                  new ButtonBuilder().setCustomId(`rate_ticket_5_${interaction.channel.id}_${staffClaimerId || '0'}_${interaction.guild.id}`).setLabel(t(interaction.guildId, 'events.ticket.rate_5')).setStyle(ButtonStyle.Success)
                );
                await ticketOwner.send({ embeds: [ratingEmbed], components: [ratingRow], files: userFiles }).catch(() => {});
              } else {
                // نسخة بلا أزرار: العضو يستلم الختام بس ما نصيّده تقييم يفشل إذا ضغط
                await ticketOwner.send({ embeds: [ratingEmbed], files: userFiles }).catch(() => {});
              }
            }
          } catch (e) {}
        }

        await interaction.editReply({ content: t(interaction.guildId, 'events.ticket.closed') });

        setTimeout(async () => {
          try {
            db.deleteTicket(interaction.channel.id);
            await interaction.channel.delete().catch(() => {});
          } catch (err) {}
        }, 3000);
        return;
      }

      // زر عرض التذكرة من اللوق
      if (interaction.isButton() && interaction.customId.startsWith('view_transcript_')) {
        const ticketChannelId = interaction.customId.replace('view_transcript_', '');
        const trans = db.getTranscript(ticketChannelId);
        // 🔒 عزل سيرفر: السجل لازم يخص نفس سيرفر الضاغط
        if (trans && String(trans.guild_id || '') !== String(interaction.guildId)) {
          return interaction.reply({ content: E.lock + E.lock + __tr(' هذا السجل يخص سيرفراً آخر.'), flags: 64 });
        }
        // 🔒 بوابة مثل الداشبورد: صاحب التذكرة أو الطاقم الإداري فقط
        if (trans) {
          const _vtOwner = String(trans.user_id || '') === String(interaction.user.id);
          let _vtStaff = false;
          try {
            _vtStaff = interaction.member && (
              interaction.member.permissions?.has(PermissionFlagsBits.ManageChannels) ||
              interaction.member.permissions?.has(PermissionFlagsBits.Administrator)
            );
            if (!_vtStaff && interaction.member?.roles?.cache) {
              const _vts = db.getGuildSettings(interaction.guildId || trans.guild_id) || {};
              const _vtRid = _vts.support_role || _vts.ticket_role || _vts.staff_role;
              _vtStaff = !!(_vtRid && interaction.member.roles.cache.has(String(_vtRid)));
            }
          } catch {}
          if (!_vtOwner && !_vtStaff) {
            return interaction.reply({ content: E.lock + E.lock + __tr(' هذا السجل متاح لصاحب التذكرة أو الطاقم الإداري فقط.'), flags: 64 });
          }
        }
        if (trans && trans.html_content) {
          const buffer = Buffer.from(trans.html_content, 'utf-8');
          const attachment = new AttachmentBuilder(buffer, { name: `transcript-${ticketChannelId}.html` });
          return interaction.reply({
            content: t(interaction.guildId, 'events.ticket.view_transcript'),
            files: [attachment],
            flags: 64
          });
        } else {
          return interaction.reply({ content: t(interaction.guildId, 'events.ticket.transcript_missing'), flags: 64 });
        }
      }

      // 7. زر التحقق وتوثيق الحساب (Verification System)
      if (interaction.isButton() && interaction.customId === 'verify_user_btn') {
        await interaction.deferReply({ flags: 64 }).catch(() => { });
        const settings = db.getGuildSettings(interaction.guild.id);
        const _verifyRoleId = settings.verify_role || settings.verification_role;
        if (!_verifyRoleId) {
          return interaction.editReply({ content: t(interaction.guildId, 'events.verify2.no_role') });
        }

        const role = interaction.guild.roles.cache.get(_verifyRoleId);
        if (!role) {
          return interaction.editReply({ content: t(interaction.guildId, 'events.verify2.role_missing') });
        }

        if (interaction.member.roles.cache.has(role.id)) {
          return interaction.editReply({ content: t(interaction.guildId, 'events.verify2.already') });
        }

        // 🔒 فحص عمر الحساب (Anti-Alt) — نفس شرط زر التحقق الرئيسي حتى ما يتجاوز بقرار الزر الأصلي
        if (settings.anti_alt_days && settings.anti_alt_days > 0) {
          const accountAgeDays = (Date.now() - interaction.user.createdTimestamp) / (1000 * 60 * 60 * 24);
          if (accountAgeDays < settings.anti_alt_days) {
            return interaction.editReply({ content: t(interaction.guildId, 'events.verify.young', { days: settings.anti_alt_days, age: Math.floor(accountAgeDays) }) });
          }
        }

        try {
          await interaction.member.roles.add(role);
          return interaction.editReply({ content: t(interaction.guildId, 'events.verify2.done', { role: role.name }) });
        } catch (err) {
          return interaction.editReply({ content: t(interaction.guildId, 'events.verify2.error') });
        }
      }

      // 7.5 اختيار لون العضو (Color Picker Buttons: color_pick_<roleId> أو color_pick_reset)
      if (interaction.isButton() && interaction.customId.startsWith('color_pick_')) {
        await interaction.deferReply({ flags: 64 }).catch(() => { });
        try {
          const settings = db.getGuildSettings(interaction.guild.id);
          const { isEnabled } = require('../../utils/isEnabled');
          if (!isEnabled(settings.colors_enabled, false)) {
            return interaction.editReply({ content: E.colors + E.colors + __tr(' نظام الألوان معطل حالياً.') });
          }
          if (settings.colors_required_role && !interaction.member.roles.cache.has(settings.colors_required_role)) {
            return interaction.editReply({ content: __tr("{0} تحتاج إلى رتبة <@&{1}> لتتمكن من اختيار الألوان.", { 0: (E.error), 1: (settings.colors_required_role) }) });
          }
          const roleId = interaction.customId.replace('color_pick_', '');
          const pool = String(settings.color_role_ids || '').split(/[,;\s]+/).map(s => s.trim()).filter(Boolean);

          // إزالة اللون والرجوع للوضع الافتراضي
          if (roleId === 'reset' || roleId === 'none') {
            let removedCount = 0;
            for (const rid of pool) {
              if (interaction.member.roles.cache.has(rid)) {
                await interaction.member.roles.remove(rid).catch(() => {});
                removedCount++;
              }
            }
            return interaction.editReply({ content: removedCount > 0 ? E.star + E.star + ' تم إزالة لونك بنجاح والرجوع للون الافتراضي.' : E.info + E.info + __tr(' ليس لديك أي رتبة لون حالياً لإزالتها.') });
          }

          if (!pool.includes(roleId)) {
            return interaction.editReply({ content: E.warn + E.warn + __tr(' هذه الرتبة لم تعد ضمن قائمة الألوان المعتمدة.') });
          }
          const role = interaction.guild.roles.cache.get(roleId) || await interaction.guild.roles.fetch(roleId).catch(() => null);
          if (!role) return interaction.editReply({ content: E.warn + E.warn + __tr(' الرتبة لم تعد موجودة في السيرفر.') });

          // التحقق من صلاحيات البوت وترتيب الرتب
          const botHighest = interaction.guild.members.me?.roles.highest?.position || 0;
          if (role.position >= botHighest) {
            return interaction.editReply({ content: E.warn + E.warn + __tr(' رتبة البوت أدنى من هذه الرتبة — يجب رفع رتبة البوت فوق رتب الألوان في إعدادات السيرفر.') });
          }

          for (const rid of pool) {
            if (rid !== roleId && interaction.member.roles.cache.has(rid)) {
              await interaction.member.roles.remove(rid).catch(() => {});
            }
          }
          if (!interaction.member.roles.cache.has(roleId)) {
            await interaction.member.roles.add(role).catch(() => {});
          }
          return interaction.editReply({ content: __tr("{0} تم تعيين لونك بنجاح إلى: <@&{1}> ({2})", { 0: (E.colors), 1: (role.id), 2: (role.name) }) });
        } catch(err) {
          console.error('[Color Picker Error]', err);
          return interaction.editReply({ content: E.error + E.error + __tr(' حدث خطأ أثناء تعيين اللون: ') + err.message });
        }
      }

      // 8. الضغط على نجوم التقييم (Ticket Rating Stars Button)
      if (interaction.isButton() && interaction.customId.startsWith('rate_ticket_')) {
        const parts = interaction.customId.split('_');
        const rating = Math.min(5, Math.max(1, parseInt(parts[2], 10) || 5));
        const ticketId = parts[3] || '0';
        const staffId = parts[4] || '0';
        const guildId = parts[5] || interaction.guildId;
        const _tLang = guildId || interaction.guildId;
        // 🎫 Sprint 2: احترام مفتاح ticket_rating_enabled
        try {
          const _rSet = db.getGuildSettings ? db.getGuildSettings(guildId) : null;
          if (_rSet && !_isTicketRatingEnabled(_rSet)) {
            return interaction.reply({ content: E.warn + E.warn + ' ' + t(_tLang, 'tickets.rating.disabled'), flags: 64 });
          }
        } catch {}
        // 🔒 بوابة تقييم: التذكرة لازم تكون موجودة، لصاحبها فقط، وتطابق سيرفر الزر — يمنع تزوير نقاط الطاقم بأزرار مضروبة
        const _rtTicket = db.getTranscript ? db.getTranscript(ticketId) : null;
        if (!_rtTicket) {
          return interaction.reply({ content: E.warn + E.warn + __tr(' التذكرة غير موجودة — ما نقدر نتحقق من صحة التقييم.'), flags: 64 });
        }
        if (String(_rtTicket.user_id || '') !== String(interaction.user.id)) {
          return interaction.reply({ content: E.lock + E.lock + __tr(' هذا الزر مخصص لصاحب التذكرة فقط.'), flags: 64 });
        }
        if (String(_rtTicket.guild_id || '') !== String(guildId)) {
          return interaction.reply({ content: E.lock + E.lock + __tr(' بيانات التقييم ما تطابق التذكرة.'), flags: 64 });
        }
        try {
          const modal = new ModalBuilder()
            .setCustomId(`modal_review_${rating}_${ticketId}_${staffId}_${guildId || '0'}`.slice(0, 100))
            .setTitle(_modalText(t(_tLang, 'events.ticket.rate_title', { rating })));

          const commentInput = new TextInputBuilder()
            .setCustomId('review_comment')
            .setLabel(String(t(_tLang, 'events.ticket.rate_label')).slice(0, 45))
            .setStyle(TextInputStyle.Paragraph)
            .setPlaceholder(String(t(_tLang, 'events.ticket.rate_ph')).slice(0, 100))
            .setRequired(false)
            .setMaxLength(500);

          const row = new ActionRowBuilder().addComponents(commentInput);
          modal.addComponents(row);

          return await interaction.showModal(modal);
        } catch (e) {
          // fallback: حفظ التقييم مباشرة بدون نافذة التعليق
          try {
            await interaction.deferReply({ flags: 64 }).catch(() => {});
            if (db.addTicketRating) {
              try { db.addTicketRating(guildId, ticketId, interaction.user.id, (staffId && staffId !== '0') ? staffId : 'staff', rating, t(_tLang, 'events.ticket.rate_no_comment')); } catch {}
            }
            return interaction.editReply({ content: t(_tLang, 'events.ticket.feedback_done') }).catch(() => {});
          } catch { return; }
        }
      }

      // 9. إرسال نموذج التقييم (Ticket Rating Modal Submit)
      if (interaction.isModalSubmit() && interaction.customId.startsWith('modal_review_')) {
        await interaction.deferReply({ flags: 64 }).catch(() => { });
        const parts = interaction.customId.split('_');
        const rating = Math.min(5, Math.max(1, parseInt(parts[2], 10) || 5));
        const ticketId = parts[3];
        const staffId = parts[4] !== '0' ? parts[4] : null;
        const guildId = parts[5] || interaction.guildId;
        try {
          const _rSet = db.getGuildSettings ? db.getGuildSettings(guildId) : null;
          if (_rSet && !_isTicketRatingEnabled(_rSet)) {
            return interaction.editReply({ content: E.warn + E.warn + ' ' + t(guildId || interaction.guildId, 'tickets.rating.disabled') });
          }
        } catch {}
        const comment = interaction.fields.getTextInputValue('review_comment') || t(guildId || interaction.guildId, 'events.ticket.rate_no_comment');

        // 🔒 نفس بوابة الزر: التذكرة موجودة + صاحبها نفس الضاغط + السيرفر مطابق — سد تزييف النقاط عبر النافذة
        const _rvTicket = db.getTranscript ? db.getTranscript(ticketId) : null;
        if (!_rvTicket || String(_rvTicket.user_id || '') !== String(interaction.user.id)) {
          return interaction.editReply({ content: E.lock + E.lock + __tr(' ما نقدر نتحقق من ملكية التذكرة — التقييم أُلغي.') });
        }
        if (String(_rvTicket.guild_id || '') !== String(guildId)) {
          return interaction.editReply({ content: E.lock + E.lock + __tr(' بيانات التقييم ما تطابق التذكرة.') });
        }

        if (db.addTicketRating) {
          db.addTicketRating(guildId, ticketId, interaction.user.id, staffId || 'staff', rating, String(comment).slice(0, 1000));
        }

        const settings = db.getGuildSettings(guildId);
        const feedbackChannelId = settings?.ticket_feedback_channel || settings?.ticket_rating_channel || settings?.ticket_log_channel || settings?.log_channel || settings?.feedback_channel;
        if (feedbackChannelId) {
          const targetGuild = client.guilds.cache.get(guildId);
          const feedbackChan = targetGuild?.channels.cache.get(feedbackChannelId);
          if (feedbackChan && feedbackChan.isTextBased()) {
            const starsEmoji = E.star + E.star.repeat(rating) + '☆'.repeat(5 - rating);
            const feedbackEmbed = new EmbedBuilder()
              .setColor(rating >= 4 ? (config.colors.success || '#10b981') : (rating === 3 ? (config.colors.warning || '#f59e0b') : (config.colors.danger || '#ef4444')))
              .setTitle(t(guildId || interaction.guildId, 'events.ticket.feedback_title'))
              .addFields(
                { name: t(guildId || interaction.guildId, 'events.ticket.feedback_member'), value: `<@${interaction.user.id}> (\`${interaction.user.tag}\`)`, inline: true },
                { name: t(guildId || interaction.guildId, 'events.ticket.feedback_staff'), value: staffId ? `<@${staffId}>` : t(guildId || interaction.guildId, 'events.ticket.feedback_team'), inline: true },
                { name: t(guildId || interaction.guildId, 'events.ticket.feedback_level'), value: `\`${starsEmoji}\` (${rating}/5)`, inline: true },
                { name: t(guildId || interaction.guildId, 'events.ticket.feedback_comment'), value: `\`\`\`${comment}\`\`\`` }
              )
              .setFooter({ text: targetGuild.name, iconURL: targetGuild.iconURL({ dynamic: true }) || undefined })
              .setTimestamp();

            await feedbackChan.send({ embeds: [feedbackEmbed] }).catch(() => { });
          }
        }

        return interaction.editReply({ content: t(guildId || interaction.guildId, 'events.ticket.feedback_done') });
      }

      // ==========================================
      // 10. نظام التقديمات (Applications System Handlers)
      // ==========================================
      // ==========================================
      // 10. نظام التقديمات والتوظيف (Applications System Handlers)
      // ==========================================
      // فتح نموذج التقديم عبر اختيار من القائمة أو ضغطة زر
      if ((interaction.isStringSelectMenu() && interaction.customId === 'select_apply_form') || (interaction.isButton() && interaction.customId.startsWith('btn_apply_'))) {
        const appId = interaction.isStringSelectMenu() ? interaction.values[0] : interaction.customId.replace('btn_apply_', '');
        const app = db.getApplication(appId);

        if (!app || app.status !== 'open') {
          return interaction.reply({ content: t(interaction.guildId, 'events.app.closed'), flags: 64 });
        }

        let questions = [];
        try {
          questions = typeof app.questions === 'string' ? JSON.parse(app.questions) : app.questions;
        } catch (e) {
          questions = [{ text: t(interaction.guildId, 'events.app.q_fallback'), type: 'paragraph' }];
        }

        const modal = new ModalBuilder()
          .setCustomId(`modal_submit_app_${app.id}`)
          .setTitle(String(app.title || '').slice(0, 45));

        questions.slice(0, 5).forEach((q, idx) => {
          const qText = typeof q === 'object' ? (q.text || t(interaction.guildId, 'events.app.q_default', { n: idx + 1 })) : String(q);
          const isShort = typeof q === 'object' && q.type === 'short';

          const input = new TextInputBuilder()
            .setCustomId(`q_${idx}`)
            .setLabel(qText.slice(0, 45))
            .setStyle(isShort ? TextInputStyle.Short : TextInputStyle.Paragraph)
            .setRequired(true)
            .setMaxLength(1000);
          modal.addComponents(new ActionRowBuilder().addComponents(input));
        });

        return interaction.showModal(modal);
      }

      // استلام إجابات التقديم وحفظها وإرسالها للإدارة
      if (interaction.isModalSubmit() && interaction.customId.startsWith('modal_submit_app_')) {
        await interaction.deferReply({ flags: 64 }).catch(() => { });
        const appId = interaction.customId.replace('modal_submit_app_', '');
        const app = db.getApplication(appId);

        // 🔒 عزل سيرفر: النموذج لازم يخص نفس سيرفر الضاغط
        if (!app || String(app.guild_id || '') !== String(interaction.guildId)) {
          return interaction.editReply({ content: t(interaction.guildId, 'events.app.not_found') });
        }

        // 🔒 سد سبام التقديم: طلب معلّق واحد لكل عضو — ما يقدر يغرق قناة المراجعة بإعادات
        const _pendSubs = db.getPendingSubmissions ? (db.getPendingSubmissions(interaction.guild.id) || []) : [];
        if (_pendSubs.some(s => String(s.user_id) === String(interaction.user.id))) {
          return interaction.editReply({ content: E.timeout + E.timeout + __tr(' عندك طلب تقديم معلّق بالفعل — انتظر قرار الإدارة قبل الإعادة.') });
        }

        let questions = [];
        try {
          questions = typeof app.questions === 'string' ? JSON.parse(app.questions) : app.questions;
        } catch (e) {
          questions = [];
        }

        const answers = [];
        questions.slice(0, 5).forEach((q, idx) => {
          const qText = typeof q === 'object' ? (q.text || t(interaction.guildId, 'events.app.q_default', { n: idx + 1 })) : String(q);
          const ans = interaction.fields.getTextInputValue(`q_${idx}`) || t(interaction.guildId, 'events.app.no_answer');
          answers.push({ question: qText, answer: ans });
        });

        const submission = db.createSubmission(interaction.guild.id, app.id, interaction.user.id, answers);

        // إرسال الطلب لقناة السجلات / المراجعة
        const logChannelId = app.log_channel || db.getGuildSettings(interaction.guild.id)?.log_channel;
        if (logChannelId) {
          const logChan = interaction.guild.channels.cache.get(logChannelId);
          if (logChan) {
            const reviewEmbed = new EmbedBuilder()
              .setColor('#9333ea')
              .setTitle(t(interaction.guildId, 'events.app.review_title', { title: app.title, id: submission.id }))
              .setDescription(t(interaction.guildId, 'events.app.review_desc', { user: interaction.user, tag: interaction.user.tag, id: interaction.user.id, ts: submission.submitted_at }))
              .setThumbnail(interaction.user.displayAvatarURL({ dynamic: true }))
              .setFooter({ text: t(interaction.guildId, 'events.app.review_footer', { app: app.id }) })
              .setTimestamp();

            answers.forEach((item, i) => {
              reviewEmbed.addFields({
                name: t(interaction.guildId, 'events.app.field_q', { i: i + 1, q: item.question }),
                value: `\`\`\`${item.answer.slice(0, 1000)}\`\`\``
              });
            });

            const actionRow = new ActionRowBuilder().addComponents(
              new ButtonBuilder()
                .setCustomId(`btn_app_accept_${submission.id}`)
                .setLabel(t(interaction.guildId, 'events.app.btn_accept'))
                .setStyle(ButtonStyle.Success),
              new ButtonBuilder()
                .setCustomId(`btn_app_reject_${submission.id}`)
                .setLabel(t(interaction.guildId, 'events.app.btn_reject'))
                .setStyle(ButtonStyle.Danger),
              new ButtonBuilder()
                .setCustomId(`btn_app_review_${submission.id}`)
                .setLabel(t(interaction.guildId, 'events.app.btn_review'))
                .setStyle(ButtonStyle.Secondary)
            );

            await logChan.send({ embeds: [reviewEmbed], components: [actionRow] }).catch(() => { });
          }
        }

        return interaction.editReply({
          content: t(interaction.guildId, 'events.app.received')
        });
      }

      // مراجعة طلب التقديم (Under Review)
      if (interaction.isButton() && interaction.customId.startsWith('btn_app_review_')) {
        const subId = interaction.customId.replace('btn_app_review_', '');
        const submission = db.getSubmission(subId);

        if (!submission) {
          return interaction.reply({ content: t(interaction.guildId, 'events.app.sub_missing'), flags: 64 });
        }

        // 🔒 عزل سيرفر: الطلب يخص نفس سيرفر الضاغط
        if (String(submission.guild_id || '') !== String(interaction.guildId)) {
          return interaction.reply({ content: E.lock + E.lock + __tr(' هذا الطلب يخص سيرفراً آخر.'), flags: 64 });
        }

        const app = db.getApplication(submission.app_id);
        const reviewerRole = app?.reviewer_role;
        const hasPerm = interaction.member.permissions.has(PermissionFlagsBits.ManageGuild) ||
                        (reviewerRole && interaction.member.roles.cache.has(reviewerRole));

        if (!hasPerm) {
          return interaction.reply({ content: t(interaction.guildId, 'events.app.no_perm_review'), flags: 64 });
        }

        const oldEmbed = interaction.message.embeds[0];
        const updatedEmbed = EmbedBuilder.from(oldEmbed)
          .setColor('#eab308')
          .setTitle(oldEmbed.title.replace(/\[.*\]/, '').trim() + t(interaction.guildId, 'events.app.suffix_review'))
          .addFields({ name: t(interaction.guildId, 'events.app.field_review'), value: `${interaction.user} (<t:${Math.floor(Date.now() / 1000)}:R>)`, inline: false });

        return interaction.update({ embeds: [updatedEmbed] });
      }

      // قبول طلب التقديم (Accept Application)
      if (interaction.isButton() && interaction.customId.startsWith('btn_app_accept_')) {
        const subId = interaction.customId.replace('btn_app_accept_', '');
        const submission = db.getSubmission(subId);

        if (!submission || submission.status !== 'pending') {
          return interaction.reply({ content: t(interaction.guildId, 'events.app.already'), flags: 64 });
        }

        // 🔒 عزل سيرفر: الطلب يخص نفس سيرفر الضاغط — مانع قبول/رفض عابر للسيرفرات
        if (String(submission.guild_id || '') !== String(interaction.guildId)) {
          return interaction.reply({ content: E.lock + E.lock + __tr(' هذا الطلب يخص سيرفراً آخر.'), flags: 64 });
        }

        const app = db.getApplication(submission.app_id);
        const reviewerRole = app?.reviewer_role;
        const hasPerm = interaction.member.permissions.has(PermissionFlagsBits.ManageGuild) ||
                        (reviewerRole && interaction.member.roles.cache.has(reviewerRole));

        if (!hasPerm) {
          return interaction.reply({ content: t(interaction.guildId, 'events.app.no_perm_accept'), flags: 64 });
        }

        await interaction.deferUpdate().catch(() => { });
        // 🔒 سد الضغط المزدوج: التحديث شرطي status='pending' — لو الضغطة الأسبع سرقت النقطة مرتين تنرفض هني
        const _statusRes = db.updateSubmissionStatus(subId, 'accepted', interaction.user.id, interaction.guild.id, true);
        if (!_statusRes || _statusRes.changes === 0) {
          return interaction.editReply({ content: E.warn + E.warn + ' سبقه موظف آخر — الطلب انقبل/انرفض قبل شوية.', components: [] }).catch(() => {});
        }
        db.addApplicationPoint(interaction.guild.id, interaction.user.id);

        // إعطاء الرتبة للمتقدم إن وجدت
        if (app && app.accepted_role) {
          const role = interaction.guild.roles.cache.get(app.accepted_role);
          const member = interaction.guild.members.cache.get(submission.user_id) || await interaction.guild.members.fetch(submission.user_id).catch(() => null);
          if (role && member) {
            await member.roles.add(role).catch(() => { });
          }
        }

        // إشعار العضو بالخاص
        const applicantUser = client.users.cache.get(submission.user_id) || await client.users.fetch(submission.user_id).catch(() => null);
        if (applicantUser) {
          applicantUser.send({
            embeds: [new EmbedBuilder()
              .setColor('#10b981')
              .setTitle(t(interaction.guildId, 'events.app.dm_accept_title'))
              .setDescription(t(interaction.guildId, 'events.app.dm_accept_desc', { title: app ? app.title : t(interaction.guildId, 'events.app.rank_fallback'), guild: interaction.guild.name }))
              .setFooter({ text: interaction.guild.name, iconURL: interaction.guild.iconURL({ dynamic: true }) || undefined })
              .setTimestamp()
            ]
          }).catch(() => { });
        }

        const oldEmbed = interaction.message.embeds[0];
        const updatedEmbed = EmbedBuilder.from(oldEmbed)
          .setColor('#10b981')
          .setTitle(oldEmbed.title.replace(/\[.*\]/, '').trim() + t(interaction.guildId, 'events.app.suffix_accepted'))
          .addFields({ name: t(interaction.guildId, 'events.app.field_accepted'), value: `${interaction.user} (<t:${Math.floor(Date.now() / 1000)}:R>)`, inline: false });

        return interaction.editReply({ embeds: [updatedEmbed], components: [] });
      }

      // فتح نافذة سبب الرفض (Reject Application Modal)
      if (interaction.isButton() && interaction.customId.startsWith('btn_app_reject_')) {
        const subId = interaction.customId.replace('btn_app_reject_', '');
        const submission = db.getSubmission(subId);

        if (!submission || submission.status !== 'pending') {
          return interaction.reply({ content: t(interaction.guildId, 'events.app.already'), flags: 64 });
        }

        // 🔒 عزل سيرفر: الطلب يخص نفس سيرفر الضاغط
        if (String(submission.guild_id || '') !== String(interaction.guildId)) {
          return interaction.reply({ content: E.lock + E.lock + __tr(' هذا الطلب يخص سيرفراً آخر.'), flags: 64 });
        }

        const app = db.getApplication(submission.app_id);
        const reviewerRole = app?.reviewer_role;
        const hasPerm = interaction.member.permissions.has(PermissionFlagsBits.ManageGuild) ||
                        (reviewerRole && interaction.member.roles.cache.has(reviewerRole));

        if (!hasPerm) {
          return interaction.reply({ content: t(interaction.guildId, 'events.app.no_perm_reject'), flags: 64 });
        }

        const modal = new ModalBuilder()
          .setCustomId(`modal_reject_reason_${subId}`)
          .setTitle(_modalText(t(interaction.guildId, 'events.app.reject_title')));

        const reasonInput = new TextInputBuilder()
          .setCustomId('reject_reason')
          .setLabel(t(interaction.guildId, 'events.app.reject_label'))
          .setStyle(TextInputStyle.Paragraph)
          .setPlaceholder(t(interaction.guildId, 'events.app.reject_ph'))
          .setRequired(false)
          .setMaxLength(500);

        modal.addComponents(new ActionRowBuilder().addComponents(reasonInput));
        return interaction.showModal(modal);
      }

      // معالجة سبب الرفض وإرساله للعضو
      if (interaction.isModalSubmit() && interaction.customId.startsWith('modal_reject_reason_')) {
        await interaction.deferReply({ flags: 64 }).catch(() => { });
        const subId = interaction.customId.replace('modal_reject_reason_', '');
        const submission = db.getSubmission(subId);

        if (!submission || submission.status !== 'pending') {
          return interaction.editReply({ content: t(interaction.guildId, 'events.app.already') });
        }

        // 🔒 عزل سيرفر: الطلب يخص نفس سيرفر الضاغط
        if (String(submission.guild_id || '') !== String(interaction.guildId)) {
          return interaction.editReply({ content: E.lock + E.lock + __tr(' هذا الطلب يخص سيرفراً آخر.') });
        }

        const reason = interaction.fields.getTextInputValue('reject_reason') || t(interaction.guildId, 'events.app.reject_default');
        const app = db.getApplication(submission.app_id);

        // 🔒 بوابة ثانية موحدة مع زر الرفض (النموذج قد يُرسل مباشرة): ManageGuild أو رتبة المراجع
        const reviewerRole = app?.reviewer_role;
        const hasPerm = (interaction.member?.permissions?.has?.(PermissionFlagsBits.ManageGuild)) ||
                        (reviewerRole && interaction.member?.roles?.cache?.has?.(reviewerRole));
        if (!hasPerm) {
          return interaction.editReply({ content: t(interaction.guildId, 'events.app.no_perm_reject') });
        }

        // 🔒 (سد R5-3) نفس بوابة القبول من R4: التحديث شرطي بـ pending — الضغط التوأم لاثنين موظفين ما يكسب نقطة مزدوجة
        const _rejRes = db.updateSubmissionStatus(subId, 'rejected', interaction.user.id, interaction.guild.id, true);
        if (!_rejRes || _rejRes.changes === 0) {
          return interaction.editReply({ content: E.warn + E.warn + ' سبقه موظف آخر — الطلب انقبل/انرفض قبل شوية.' }).catch(() => {});
        }
        db.addApplicationPoint(interaction.guild.id, interaction.user.id);

        // إشعار العضو بالخاص مع السبب
        const applicantUser = client.users.cache.get(submission.user_id) || await client.users.fetch(submission.user_id).catch(() => null);
        if (applicantUser) {
          applicantUser.send({
            embeds: [new EmbedBuilder()
              .setColor('#ef4444')
              .setTitle(t(interaction.guildId, 'events.app.dm_reject_title'))
              .setDescription(t(interaction.guildId, 'events.app.dm_reject_desc', { title: app ? app.title : t(interaction.guildId, 'events.app.rank_fallback'), guild: interaction.guild.name, reason }))
              .setFooter({ text: interaction.guild.name, iconURL: interaction.guild.iconURL({ dynamic: true }) || undefined })
              .setTimestamp()
            ]
          }).catch(() => { });
        }

        // تحديث رسالة المشرفين
        const logChannelId = app?.log_channel || db.getGuildSettings(interaction.guild.id)?.log_channel;
        if (logChannelId) {
          const logChan = interaction.guild.channels.cache.get(logChannelId);
          if (logChan) {
            try {
              const msgs = await logChan.messages.fetch({ limit: 30 });
              const targetMsg = msgs.find(m => m.embeds[0] && m.embeds[0].title && m.embeds[0].title.includes(`(#${submission.id})`));
              if (targetMsg) {
                const oldEmbed = targetMsg.embeds[0];
                const updatedEmbed = EmbedBuilder.from(oldEmbed)
                  .setColor('#ef4444')
                  .setTitle(oldEmbed.title.replace(/\[.*\]/, '').trim() + t(interaction.guildId, 'events.app.suffix_rejected'))
                  .addFields(
                    { name: t(interaction.guildId, 'events.app.field_rejected'), value: `${interaction.user} (<t:${Math.floor(Date.now() / 1000)}:R>)`, inline: true },
                    { name: t(interaction.guildId, 'events.app.field_reason'), value: `\`\`\`${reason}\`\`\``, inline: false }
                  );
                await targetMsg.edit({ embeds: [updatedEmbed], components: [] });
              }
            } catch(e) {}
          }
        }

        return interaction.editReply({ content: t(interaction.guildId, 'events.app.rejected_ok') });
      }

      // ==========================================
      // 11. نظام تسجيل حضور وانصراف الإدارة (Staff Shift Login / Logout)
      // ==========================================
      if (interaction.isButton() && (interaction.customId === 'staff_login_btn' || interaction.customId === 'staff_logout_btn')) {
        let shiftDeferred = false;
        try {
          await interaction.deferReply({ ephemeral: true });
          shiftDeferred = true;
        } catch (e) {
          return; // فشل deferReply = الـ interaction منتهية الصلاحية
        }
        try {
          const settings = db.getGuildSettings(interaction.guild.id) || {};
          const staffRoleId = settings.staff_role;

          // التحقق من أن العضو من طاقم الإدارة (مالك، صلاحيات إدارية/إشرافية، أو يحمل رتب الإدارة المحددة)
          const hasStaffPermissions =
            interaction.member.id === interaction.guild.ownerId ||
            interaction.member.permissions.has(PermissionFlagsBits.Administrator) ||
            interaction.member.permissions.has(PermissionFlagsBits.ManageGuild) ||
            interaction.member.permissions.has(PermissionFlagsBits.ModerateMembers) ||
            interaction.member.permissions.has(PermissionFlagsBits.ManageMessages) ||
            interaction.member.permissions.has(PermissionFlagsBits.KickMembers) ||
            interaction.member.permissions.has(PermissionFlagsBits.BanMembers);

          const hasStaffRole =
            (staffRoleId && interaction.member.roles.cache.has(staffRoleId)) ||
            (settings.admin_role && interaction.member.roles.cache.has(settings.admin_role)) ||
            (settings.mod_role && interaction.member.roles.cache.has(settings.mod_role));

          // متاح لجميع أفراد الإدارة أو من يملكون الرتب المحددة
          const isStaff = hasStaffPermissions || hasStaffRole;

          if (!isStaff) {
            return interaction.editReply({
              content: t(interaction.guildId, 'events.shift.staff_only')
            });
          }

          const logChannelId = settings.staff_log_channel || settings.log_channel;
          const logChannel = logChannelId
            ? (interaction.guild.channels.cache.get(logChannelId) || await interaction.guild.channels.fetch(logChannelId).catch(() => null))
            : null;

          // تسجيل الدخول (Login)
          if (interaction.customId === 'staff_login_btn') {
            const result = db.startStaffShift(interaction.guild.id, interaction.user.id);
            if (!result.success && result.error === 'already_active') {
              const startedAt = result.shift?.start_time || Math.floor(Date.now() / 1000);
              return interaction.editReply({
                content: t(interaction.guildId, 'events.shift.already_in', { ts: startedAt })
              });
            }

            const nowUnix = Math.floor(Date.now() / 1000);
            const loginEmbed = new EmbedBuilder()
              .setColor('#10b981')
              .setTitle(t(interaction.guildId, 'events.shift.login_title'))
              .setThumbnail(interaction.user.displayAvatarURL({ dynamic: true }))
              .addFields(
                { name: t(interaction.guildId, 'events.shift.f_admin'), value: `${interaction.user} (\`${interaction.user.tag}\`)`, inline: true },
                { name: t(interaction.guildId, 'events.shift.f_id'), value: `\`${interaction.user.id}\``, inline: true },
                { name: t(interaction.guildId, 'events.shift.f_start'), value: `<t:${nowUnix}:F>\n(<t:${nowUnix}:R>)`, inline: false }
              )
              .setFooter({ text: interaction.guild.name, iconURL: interaction.guild.iconURL({ dynamic: true }) || undefined })
              .setTimestamp();

            if (logChannel && logChannel.isTextBased()) {
              await logChannel.send({ embeds: [loginEmbed] }).catch(() => {});
            }

            return interaction.editReply({
              content: t(interaction.guildId, 'events.shift.login_ok', { ts: nowUnix })
            });
          }

          // تسجيل الخروج (Logout)
          if (interaction.customId === 'staff_logout_btn') {
            const result = db.endStaffShift(interaction.guild.id, interaction.user.id, 'user');
            if (!result.success && result.error === 'not_active') {
              return interaction.editReply({
                content: t(interaction.guildId, 'events.shift.not_active')
              });
            }

            const durationHours = Math.floor(result.duration / 3600);
            const durationMins = Math.floor((result.duration % 3600) / 60);
            const durationSecs = result.duration % 60;
            const durationStr = durationHours > 0
              ? t(interaction.guildId, 'events.shift.dur_h', { h: durationHours, m: durationMins, s: durationSecs })
              : t(interaction.guildId, 'events.shift.dur_m', { m: durationMins, s: durationSecs });

            const logoutEmbed = new EmbedBuilder()
              .setColor('#ef4444')
              .setTitle(t(interaction.guildId, 'events.shift.logout_title'))
              .setThumbnail(interaction.user.displayAvatarURL({ dynamic: true }))
              .addFields(
                { name: t(interaction.guildId, 'events.shift.f_admin'), value: `${interaction.user} (\`${interaction.user.tag}\`)`, inline: true },
                { name: t(interaction.guildId, 'events.shift.f_duration'), value: `\`${durationStr}\``, inline: true },
                { name: t(interaction.guildId, 'events.shift.f_points'), value: t(interaction.guildId, 'events.shift.points_val', { n: result.pointsEarned }), inline: true },
                { name: t(interaction.guildId, 'events.shift.f_start2'), value: `<t:${result.startTime}:T>`, inline: true },
                { name: t(interaction.guildId, 'events.shift.f_end'), value: `<t:${result.endTime}:T>`, inline: true },
                { name: t(interaction.guildId, 'events.shift.f_exit_type'), value: t(interaction.guildId, 'events.shift.exit_manual'), inline: true }
              )
              .setFooter({ text: interaction.guild.name, iconURL: interaction.guild.iconURL({ dynamic: true }) || undefined })
              .setTimestamp();

            if (logChannel && logChannel.isTextBased()) {
              await logChannel.send({ embeds: [logoutEmbed] }).catch(() => {});
            }

            return interaction.editReply({
              content: t(interaction.guildId, 'events.shift.logout_ok', { dur: durationStr, pts: result.pointsEarned })
            });
          }
        } catch (shiftErr) {
          logger.error('[STAFF SHIFT ERROR]', shiftErr);
          if (shiftDeferred) {
            await interaction.editReply({ content: t(interaction.guildId, 'events.common.unexpected') }).catch(() => {});
          }
        }
      }
    } catch (err) {
      logger.error('خطأ في interactionCreate:', err);
      try { metrics.inc('interaction_errors_total'); } catch (_) {}
      try { reportError(err instanceof Error ? err : new Error(String(err)), 'interactionCreate'); } catch (_) {}
    }
  }
};