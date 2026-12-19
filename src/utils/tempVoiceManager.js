const { tr: __tr } = require('./textI18n');
const E = require('./emojis');
const {
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  PermissionFlagsBits,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
  UserSelectMenuBuilder
} = require('discord.js');
const db = require('../database');

/**
 * Builds the interactive Temp Voice Control Panel components
 * @param {string} channelId
 * @param {string} ownerId
 */
function buildTempVoicePanel(channelId, ownerId) {
  const embed = new EmbedBuilder()
    .setColor('#5865F2')
    .setTitle(E.voice + E.voice + __tr(' لوحة تحكم الروم الصوتي المؤقت'))
    .setDescription(
      __tr("مرحباً بك في رومك المؤقت <#{0}>!\n", { 0: (channelId) }) +
      __tr("أنت صاحب هذا الروم (<@{0}>)، يمكنك التحكم بإعداداته عبر الأزرار أدناه:", { 0: (ownerId) })
    )
    .addFields(
      { name: E.lock + E.lock + __tr(' قفل / فتح'), value: __tr('منع أو السماح للجميع بالدخول'), inline: true },
      { name: E.eye + E.eye + __tr(' إخفاء / إظهار'), value: __tr('إخفاء الروم عن غير المتواجدين'), inline: true },
      { name: E.members + E.members + __tr(' تحديد العدد'), value: __tr('تحديد الحد الأقصى للمستخدمين'), inline: true },
      { name: E.edit + E.edit + __tr(' تغيير الاسم'), value: __tr('تعديل اسم الروم الصوتي'), inline: true },
      { name: E.ban + E.ban + __tr(' طرد عضو'), value: __tr('طرد مستخدم من الروم الصوتي'), inline: true },
      { name: E.trophy + E.trophy + __tr(' نقل الملكية'), value: __tr('نقل ملكية الروم لشخص آخر'), inline: true }
    )
    .setFooter({ text: __tr('Nebula Voice System • التحكم متاح لصاحب الروم فقط') })
    .setTimestamp();

  const row1 = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(`tv_lock_${channelId}`)
      .setLabel(__tr('قفل / فتح'))
      .setEmoji(E.parse('lock'))
      .setStyle(ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId(`tv_hide_${channelId}`)
      .setLabel(__tr('إخفاء / إظهار'))
      .setEmoji(E.parse('eye'))
      .setStyle(ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId(`tv_limit_${channelId}`)
      .setLabel(__tr('تحديد العدد'))
      .setEmoji(E.parse('members'))
      .setStyle(ButtonStyle.Primary)
  );

  const row2 = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(`tv_rename_${channelId}`)
      .setLabel(__tr('تغيير الاسم'))
      .setEmoji(E.parse('edit'))
      .setStyle(ButtonStyle.Primary),
    new ButtonBuilder()
      .setCustomId(`tv_kick_${channelId}`)
      .setLabel(__tr('طرد عضو'))
      .setEmoji(E.parse('ban'))
      .setStyle(ButtonStyle.Danger),
    new ButtonBuilder()
      .setCustomId(`tv_transfer_${channelId}`)
      .setLabel(__tr('نقل الملكية'))
      .setEmoji(E.parse('trophy'))
      .setStyle(ButtonStyle.Success)
  );

  return { embeds: [embed], components: [row1, row2] };
}

/**
 * Handles interactions for Temp Voice control buttons and modals
 * @param {import('discord.js').Interaction} interaction
 */
async function handleTempVoiceInteraction(interaction) {
  const { customId, guild, member } = interaction;

  // Extract channelId from customId
  const parts = customId.split('_');
  const action = parts[1];
  const channelId = parts[2];

  const channel = guild.channels.cache.get(channelId);
  if (!channel) {
    return interaction.reply({ content: E.error + E.error + __tr(' لم يتم العثور على هذا الروم الصوتي، ربما تم حذفه.'), ephemeral: true });
  }

  // Verify ownership
  const tempVoiceRecord = db.getTempVoice ? db.getTempVoice(channelId) : null;
  const isOwner = (tempVoiceRecord && tempVoiceRecord.user_id === member.id) ||
                  member.permissions.has(PermissionFlagsBits.Administrator);

  if (!isOwner) {
    return interaction.reply({
      content: `${E.error} أنت لست صاحب هذا الروم الصوتي! المالك الحالي هو: <@${tempVoiceRecord?.user_id || 'مجهول'}>`,
      ephemeral: true
    });
  }

  // 1. Lock / Unlock
  if (action === 'lock') {
    const everyoneRole = guild.roles.everyone;
    const currentPerm = channel.permissionOverwrites.cache.get(everyoneRole.id);
    const isLocked = currentPerm && currentPerm.deny.has(PermissionFlagsBits.Connect);

    try {
      await channel.permissionOverwrites.edit(everyoneRole, {
        Connect: isLocked ? null : false
      });
      return interaction.reply({
        content: isLocked ? E.unlock + E.unlock + ' تم فتح الروم الصوتي للجميع.' : E.lock + E.lock + __tr(' تم قفل الروم الصوتي ومنع الدخول.'),
        ephemeral: true
      });
    } catch (err) {
      return interaction.reply({ content: __tr("{0} فشل تعديل الأذونات: {1}", { 0: (E.error), 1: (err.message) }), ephemeral: true });
    }
  }

  // 2. Hide / Unhide
  if (action === 'hide') {
    const everyoneRole = guild.roles.everyone;
    const currentPerm = channel.permissionOverwrites.cache.get(everyoneRole.id);
    const isHidden = currentPerm && currentPerm.deny.has(PermissionFlagsBits.ViewChannel);

    try {
      await channel.permissionOverwrites.edit(everyoneRole, {
        ViewChannel: isHidden ? null : false
      });
      return interaction.reply({
        content: isHidden ? E.eye + E.eye + ' أصبح الروم مرئياً للجميع الآن.' : __tr('🕶️ تم إخفاء الروم الصوتي عن الأعضاء الآخرين.'),
        ephemeral: true
      });
    } catch (err) {
      return interaction.reply({ content: __tr("{0} فشل تعديل الرؤية: {1}", { 0: (E.error), 1: (err.message) }), ephemeral: true });
    }
  }

  // 3. User Limit (Show Modal)
  if (action === 'limit') {
    const modal = new ModalBuilder()
      .setCustomId(`tv_mdl_limit_${channelId}`)
      .setTitle(__tr('تحديد عدد أعضاء الروم'));

    const input = new TextInputBuilder()
      .setCustomId('limit_input')
      .setLabel(__tr('الحد الأقصى (0 = بلا حدود، حتى 99)'))
      .setStyle(TextInputStyle.Short)
      .setPlaceholder(__tr('مثال: 5'))
      .setMaxLength(2)
      .setRequired(true);

    modal.addComponents(new ActionRowBuilder().addComponents(input));
    return interaction.showModal(modal);
  }

  // 4. Rename Channel (Show Modal)
  if (action === 'rename') {
    const modal = new ModalBuilder()
      .setCustomId(`tv_mdl_rename_${channelId}`)
      .setTitle(__tr('تغيير اسم الروم الصوتي'));

    const input = new TextInputBuilder()
      .setCustomId('rename_input')
      .setLabel(__tr('الاسم الجديد للروم'))
      .setStyle(TextInputStyle.Short)
      .setPlaceholder(channel.name)
      .setMaxLength(100)
      .setRequired(true);

    modal.addComponents(new ActionRowBuilder().addComponents(input));
    return interaction.showModal(modal);
  }

  // 5. Kick Member (Select Menu)
  if (action === 'kick') {
    const select = new UserSelectMenuBuilder()
      .setCustomId(`tv_sel_kick_${channelId}`)
      .setPlaceholder(__tr('اختر العضو الذي ترغب بطرده من الروم'))
      .setMinValues(1)
      .setMaxValues(1);

    const row = new ActionRowBuilder().addComponents(select);
    return interaction.reply({
      content: __tr('اختر العضو المراد طرده من الروم الصوتي:'),
      components: [row],
      ephemeral: true
    });
  }

  // 6. Transfer Ownership (Select Menu)
  if (action === 'transfer') {
    const select = new UserSelectMenuBuilder()
      .setCustomId(`tv_sel_transfer_${channelId}`)
      .setPlaceholder(__tr('اختر المالك الجديد للروم الصوتي'))
      .setMinValues(1)
      .setMaxValues(1);

    const row = new ActionRowBuilder().addComponents(select);
    return interaction.reply({
      content: __tr('اختر العضو الذي تريد نقل ملكية هذا الروم إليه:'),
      components: [row],
      ephemeral: true
    });
  }
}

/**
 * Handles Modals and Select Menus for Temp Voice controls
 * @param {import('discord.js').Interaction} interaction
 */
async function handleTempVoiceModalOrSelect(interaction) {
  const { customId, guild } = interaction;

  // Handle Modals
  if (interaction.isModalSubmit()) {
    if (customId.startsWith('tv_mdl_limit_')) {
      const channelId = customId.replace('tv_mdl_limit_', '');
      const channel = guild.channels.cache.get(channelId);
      if (!channel) return interaction.reply({ content: E.error + E.error + __tr(' لم يتم العثور على الروم.'), ephemeral: true });

      const rawLimit = interaction.fields.getTextInputValue('limit_input').trim();
      const limit = parseInt(rawLimit);
      if (isNaN(limit) || limit < 0 || limit > 99) {
        return interaction.reply({ content: E.error + E.error + __tr(' الرجاء إدخال رقم صحيح بين 0 و 99.'), ephemeral: true });
      }

      try {
        await channel.setUserLimit(limit);
        return interaction.reply({
          content: limit === 0 ? E.success + E.success + ' تم إلغاء الحد الأقصى للمستخدمين (مفتوح).' : `${E.success} تم ضبط الحد الأقصى إلى: **${limit}** عضو.`,
          ephemeral: true
        });
      } catch (err) {
        return interaction.reply({ content: __tr("{0} فشل تحديث العدد: {1}", { 0: (E.error), 1: (err.message) }), ephemeral: true });
      }
    }

    if (customId.startsWith('tv_mdl_rename_')) {
      const channelId = customId.replace('tv_mdl_rename_', '');
      const channel = guild.channels.cache.get(channelId);
      if (!channel) return interaction.reply({ content: E.error + E.error + __tr(' لم يتم العثور على الروم.'), ephemeral: true });

      const newName = interaction.fields.getTextInputValue('rename_input').trim();
      if (!newName) return interaction.reply({ content: E.error + E.error + __tr(' لا يمكن أن يكون الاسم فارغاً.'), ephemeral: true });

      try {
        await channel.setName(newName);
        return interaction.reply({ content: __tr("{0} تم تغيير اسم الروم الصوتي إلى: **{1}**", { 0: (E.success), 1: (newName) }), ephemeral: true });
      } catch (err) {
        return interaction.reply({ content: __tr("{0} فشل تغيير الاسم (قد يكون هناك قيود معدل من ديسكورد): {1}", { 0: (E.error), 1: (err.message) }), ephemeral: true });
      }
    }
  }

  // Handle User Select Menus
  if (interaction.isUserSelectMenu()) {
    if (customId.startsWith('tv_sel_kick_')) {
      const channelId = customId.replace('tv_sel_kick_', '');
      const channel = guild.channels.cache.get(channelId);
      if (!channel) return interaction.reply({ content: E.error + E.error + __tr(' لم يتم العثور على الروم.'), ephemeral: true });

      const targetId = interaction.values[0];
      const targetMember = guild.members.cache.get(targetId);

      if (!targetMember || targetMember.voice.channelId !== channelId) {
        return interaction.reply({ content: E.error + E.error + __tr(' هذا العضو غير متواجد حالياً داخل رومك الصوتي.'), ephemeral: true });
      }

      try {
        await targetMember.voice.disconnect('طرده صاحب الروم المؤقت');
        return interaction.reply({ content: __tr("{0} تم طرد <@{1}> من الروم الصوتي بنجاح.", { 0: (E.success), 1: (targetId) }), ephemeral: true });
      } catch (err) {
        return interaction.reply({ content: __tr("{0} فشل طرد العضو: {1}", { 0: (E.error), 1: (err.message) }), ephemeral: true });
      }
    }

    if (customId.startsWith('tv_sel_transfer_')) {
      const channelId = customId.replace('tv_sel_transfer_', '');
      const channel = guild.channels.cache.get(channelId);
      if (!channel) return interaction.reply({ content: E.error + E.error + __tr(' لم يتم العثور على الروم.'), ephemeral: true });

      const targetId = interaction.values[0];
      if (targetId === interaction.user.id) {
        return interaction.reply({ content: E.error + E.error + __tr(' أنت المالك بالفعل!'), ephemeral: true });
      }

      try {
        if (db.db) {
          db.db.prepare('UPDATE temp_voices SET user_id = ? WHERE channel_id = ?').run(targetId, channelId);
        }

        // Update permissions on channel
        await channel.permissionOverwrites.edit(targetId, {
          ManageChannels: true,
          MoveMembers: true,
          MuteMembers: true,
          DeafenMembers: true,
          Connect: true,
          Speak: true
        }).catch(() => {});

        return interaction.reply({ content: __tr("{0} تم نقل ملكية الروم الصوتي إلى <@{1}> بنجاح!", { 0: (E.trophy), 1: (targetId) }), ephemeral: true });
      } catch (err) {
        return interaction.reply({ content: __tr("{0} فشل نقل الملكية: {1}", { 0: (E.error), 1: (err.message) }), ephemeral: true });
      }
    }
  }
}

module.exports = {
  buildTempVoicePanel,
  handleTempVoiceInteraction,
  handleTempVoiceModalOrSelect
};
