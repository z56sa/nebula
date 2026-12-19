const { tr: __tr } = require('../../utils/textI18n');
const { SlashCommandBuilder, EmbedBuilder, PermissionFlagsBits } = require('discord.js');
const db = require('../../database');

module.exports = {
  name: 'levelrole',
  description: __tr('إدارة مكافآت رتب المستويات للنص والصوت'),
  aliases: ['level-roles', 'levelrewards', 'رتب_المستويات'],
  data: new SlashCommandBuilder()
    .setName('levelrole')
    .setDescription('Configure automatic level role rewards')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageRoles)
    .addSubcommand(sub =>
      sub.setName('add')
        .setDescription('Add a role reward for reaching a level')
        .addRoleOption(o => o.setName('role').setDescription('Role to award').setRequired(true))
        .addIntegerOption(o => o.setName('level').setDescription('Level required (1-1000)').setRequired(true).setMinValue(1).setMaxValue(1000))
        .addStringOption(o => o.setName('type').setDescription('Reward type: text, voice or shared').setRequired(false)
          .addChoices(
            { name: 'Text level', value: 'text' },
            { name: 'Voice level', value: 'voice' },
            { name: 'Shared (text + voice)', value: 'shared' }
          ))
        .addIntegerOption(o => o.setName('voice_level').setDescription('Voice level (used for voice/shared rewards)').setRequired(false).setMinValue(1).setMaxValue(1000))
    )
    .addSubcommand(sub =>
      sub.setName('remove')
        .setDescription('Remove a level role reward by ID, level or role')
        .addIntegerOption(o => o.setName('id').setDescription('Reward row ID from /levelrole list').setRequired(false).setMinValue(1))
        .addIntegerOption(o => o.setName('level').setDescription('Remove rewards tied to this level').setRequired(false).setMinValue(1).setMaxValue(1000))
        .addRoleOption(o => o.setName('role').setDescription('Remove rewards tied to this role').setRequired(false))
    )
    .addSubcommand(sub =>
      sub.setName('list')
        .setDescription('List configured level role rewards')
    ),

  async execute(interaction) {
    const gid = interaction.guild.id;
    if (!interaction.member.permissions.has(PermissionFlagsBits.ManageRoles) && !interaction.member.permissions.has(PermissionFlagsBits.ManageGuild)) {
      return interaction.reply({ content: __tr('❌ تحتاج صلاحية `Manage Roles` لإدارة مكافآت المستويات.'), flags: 64 });
    }
    const sub = interaction.options.getSubcommand();
    if (sub === 'add') {
      const role = interaction.options.getRole('role');
      const level = interaction.options.getInteger('level');
      const type = interaction.options.getString('type') || 'text';
      const voiceLevel = interaction.options.getInteger('voice_level') || level;
      try {
        const effectiveVoiceLevel = type === 'text' ? 0 : voiceLevel;
        const res = db.addLevelReward(gid, level, role.id, type, effectiveVoiceLevel);
        const row = res?.lastInsertRowid ? db.db.prepare('SELECT * FROM level_rewards WHERE id = ?').get(res.lastInsertRowid) : null;
        try { if (row && db.tursoSync?.queueTableRowSync) db.tursoSync.queueTableRowSync('level_rewards', 'id', row); } catch (e) {}
        return interaction.reply({ content: `✅ تمت إضافة مكافأة المستوى: ${role} عند المستوى **${type === 'text' ? level : (voiceLevel || level)}** (${type}).`, flags: 64 });
      } catch (e) {
        return interaction.reply({ content: __tr("❌ تعذرت الإضافة: {0}", { 0: (e.message) }), flags: 64 });
      }
    }
    if (sub === 'remove') {
      const id = interaction.options.getInteger('id');
      const level = interaction.options.getInteger('level');
      const role = interaction.options.getRole('role');
      if (!id && !level && !role) {
        return interaction.reply({ content: __tr('❌ حدد `id` أو `level` أو `role` للحذف.'), flags: 64 });
      }
      try {
        let changes = 0;
        if (id) {
          changes += db.db.prepare('DELETE FROM level_rewards WHERE guild_id = ? AND id = ?').run(gid, id).changes || 0;
        } else {
          const clauses = ['guild_id = ?'];
          const args = [gid];
          if (level) { clauses.push('level = ?'); args.push(level); }
          if (role) { clauses.push('role_id = ?'); args.push(role.id); }
          changes += db.db.prepare(`DELETE FROM level_rewards WHERE ${clauses.join(' AND ')}`).run(...args).changes || 0;
        }
        return interaction.reply({ content: changes > 0 ? __tr("✅ تم حذف {0} مكافأة مستوى.", { 0: (changes) }) : __tr('ℹ️ لم يتم العثور على مكافآت مطابقة.'), flags: 64 });
      } catch (e) {
        return interaction.reply({ content: __tr("❌ تعذر الحذف: {0}", { 0: (e.message) }), flags: 64 });
      }
    }
    if (sub === 'list') {
      const rows = db.getLevelRewards ? db.getLevelRewards(gid) : [];
      if (!rows.length) return interaction.reply({ content: __tr('ℹ️ لا توجد مكافآت مستويات مضافة.'), flags: 64 });
      const lines = rows.map(r => `• **#${r.id}** — ${r.reward_type === 'text' ? `مستوى ${r.level}` : `${r.reward_type === 'voice' ? 'صوتي' : 'مشترك'} ${r.voice_level || r.level}`} — <@&${r.role_id}>`).join('\n');
      const embed = new EmbedBuilder().setColor('#8b5cf6').setTitle(__tr('🎁 مكافآت رتب المستويات')).setDescription(lines.slice(0, 4000));
      return interaction.reply({ embeds: [embed], flags: 64 });
    }
  },

  async executePrefix(message, args = []) {
    if (!message.member?.permissions?.has(PermissionFlagsBits.ManageRoles) && !message.member?.permissions?.has(PermissionFlagsBits.ManageGuild)) {
      return message.reply(__tr('❌ تحتاج صلاحية `Manage Roles`.'));
    }
    const action = String(args[0] || 'list').toLowerCase();
    if (action === 'list') {
      const rows = db.getLevelRewards ? db.getLevelRewards(message.guild.id) : [];
      return message.reply(rows.length ? rows.map(r => `#${r.id} — ${r.reward_type || 'text'} ${r.voice_level || r.level} — <@&${r.role_id}>`).join('\n').slice(0, 2000) : 'ℹ️ لا توجد مكافآت مستويات.');
    }
    return message.reply(__tr('استخدم `/levelrole add` أو `/levelrole remove` أو `/levelrole list`.'));
  }
};
