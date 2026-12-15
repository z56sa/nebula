const E = require('../../utils/emojis');
const { sendServerLog } = require('../../utils/serverLogger');

module.exports = [
  {
    name: 'autoModerationRuleCreate',
    async execute(rule) {
      if (!rule.guild) return;
      await sendServerLog(rule.guild, 'automod_rule_create', 'automod', {
        title: E.plus + E.plus + ' إنشاء قاعدة أوتو مود',
        desc: `تم إنشاء قاعدة حماية جديدة`,
        fields: [
          { name: E.copy + E.copy + ' اسم القاعدة', value: rule.name, inline: true },
          { name: E.user + E.user + ' الأيدي', value: rule.id, inline: true }
        ]
      });
    }
  },
  {
    name: 'autoModerationRuleDelete',
    async execute(rule) {
      if (!rule.guild) return;
      await sendServerLog(rule.guild, 'automod_rule_delete', 'automod', {
        title: E.trash + E.trash + ' حذف قاعدة أوتو مود',
        desc: `تم حذف قاعدة حماية`,
        fields: [
          { name: E.copy + E.copy + ' اسم القاعدة', value: rule.name, inline: true }
        ]
      });
    }
  },
  {
    name: 'autoModerationRuleUpdate',
    async execute(oldRule, newRule) {
      if (!newRule.guild) return;
      const changes = [];
      if (oldRule?.name !== newRule.name) changes.push(`الاسم: \`${oldRule?.name}\` → \`${newRule.name}\``);
      if (oldRule?.enabled !== newRule.enabled) changes.push(`الحالة: ${oldRule?.enabled ? 'مفعل' : 'معطل'} → ${newRule.enabled ? 'مفعل' : 'معطل'}`);
      if (!changes.length) return;
      await sendServerLog(newRule.guild, 'automod_rule_update', 'automod', {
        title: E.edit + E.edit + ' تعديل قاعدة أوتو مود',
        desc: `تم تعديل قاعدة حماية`,
        fields: [
          { name: E.copy + E.copy + ' القاعدة', value: newRule.name, inline: true },
          { name: E.applications + E.applications + ' التغييرات', value: changes.join('\n'), inline: false }
        ]
      });
    }
  },
  {
    name: 'autoModerationActionExecution',
    async execute(execution) {
      if (!execution.guild) return;
      const isSpam = execution.ruleTriggerType === 3;
      const isBlock = execution.action?.type === 1;
      const isTimeout = execution.action?.type === 3;

      let eventId = 'automod_action_trigger';
      let title = E.info + E.info + ' إجراء أوتو مود';
      if (isSpam) { eventId = 'automod_spam_detect'; title = E.info + E.info + ' رقابة السبام'; }
      else if (isBlock) { eventId = 'automod_content_block'; title = E.trash + E.trash + ' حظر محتوى'; }
      else if (isTimeout) { eventId = 'automod_timeout'; title = E.lock + E.lock + ' عزل تلقائي'; }

      await sendServerLog(execution.guild, eventId, 'automod', {
        title,
        desc: `تم تنفيذ إجراء أوتو مود`,
        fields: [
          { name: E.user + E.user + ' العضو', value: `<@${execution.userId}>`, inline: true },
          { name: E.pin + E.pin + ' القناة', value: execution.channelId ? `<#${execution.channelId}>` : 'غير محدد', inline: true },
          { name: E.applications + E.applications + ' المحتوى المحظور', value: execution.content?.slice(0, 500) || '*[لا يوجد]*', inline: false }
        ]
      });
    }
  }
];
