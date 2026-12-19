const { tr: __tr } = require('../../utils/textI18n');
const E = require('../../utils/emojis');
const { sendServerLog } = require('../../utils/serverLogger');
const { AuditLogEvent } = require('discord.js');
const { getAuditActor } = require('../../utils/auditActor');

module.exports = [
  {
    name: 'emojiCreate',
    async execute(emoji) {
      const actor = await getAuditActor(emoji.guild, AuditLogEvent.EmojiCreate, emoji.id);
      await sendServerLog(emoji.guild, 'emoji_create', 'emojis', {
        title: E.plus + E.plus + __tr(' إضافة إيموجي'),
        desc: __tr(`تم إضافة إيموجي جديد`),
        actor,
        fields: [
          { name: E.fun + E.fun + __tr(' الإيموجي'), value: `${emoji} (${emoji.name})`, inline: true },
          { name: E.user + E.user + __tr(' الأيدي'), value: emoji.id, inline: true },
          { name: E.lock + E.lock + __tr(' مخصص لرتبة؟'), value: emoji.roles?.cache.size > 0 ? __tr('نعم') : __tr('لا'), inline: true }
        ],
        thumbnail: emoji.imageURL()
      });
    }
  },
  {
    name: 'emojiDelete',
    async execute(emoji) {
      const actor = await getAuditActor(emoji.guild, AuditLogEvent.EmojiDelete, emoji.id);
      await sendServerLog(emoji.guild, 'emoji_delete', 'emojis', {
        title: E.trash + E.trash + __tr(' حذف إيموجي'),
        desc: __tr(`تم حذف إيموجي`),
        actor,
        fields: [
          { name: E.fun + E.fun + __tr(' الاسم'), value: emoji.name, inline: true },
          { name: E.user + E.user + __tr(' الأيدي'), value: emoji.id, inline: true }
        ],
        thumbnail: emoji.imageURL()
      });
    }
  },
  {
    name: 'emojiUpdate',
    async execute(oldEmoji, newEmoji) {
      const changes = [];
      if (oldEmoji.name !== newEmoji.name) changes.push(`الاسم: \`${oldEmoji.name}\` → \`${newEmoji.name}\``);
      if (!changes.length) return;
      const actor = await getAuditActor(newEmoji.guild, AuditLogEvent.EmojiUpdate, newEmoji.id);
      await sendServerLog(newEmoji.guild, 'emoji_update', 'emojis', {
        title: E.edit + E.edit + __tr(' تعديل إيموجي'),
        desc: __tr(`تم تعديل إيموجي`),
        actor,
        fields: [
          { name: E.fun + E.fun + __tr(' الإيموجي'), value: `${newEmoji} (${newEmoji.name})`, inline: true },
          { name: E.applications + E.applications + __tr(' التغييرات'), value: changes.join('\n'), inline: false }
        ],
        thumbnail: newEmoji.imageURL()
      });
    }
  },
  {
    name: 'stickerCreate',
    async execute(sticker) {
      if (!sticker.guild) return;
      const actor = await getAuditActor(sticker.guild, AuditLogEvent.StickerCreate, sticker.id);
      await sendServerLog(sticker.guild, 'sticker_create', 'emojis', {
        title: E.avatar + E.avatar + __tr(' إضافة ستيكر'),
        desc: __tr(`تم إضافة ستيكر جديد`),
        actor,
        fields: [
          { name: E.avatar + E.avatar + __tr(' الاسم'), value: sticker.name, inline: true },
          { name: E.user + E.user + __tr(' الأيدي'), value: sticker.id, inline: true }
        ]
      });
    }
  },
  {
    name: 'stickerDelete',
    async execute(sticker) {
      if (!sticker.guild) return;
      const actor = await getAuditActor(sticker.guild, AuditLogEvent.StickerDelete, sticker.id);
      await sendServerLog(sticker.guild, 'sticker_delete', 'emojis', {
        title: E.trash + E.trash + __tr(' حذف ستيكر'),
        desc: __tr(`تم حذف ستيكر`),
        actor,
        fields: [
          { name: E.avatar + E.avatar + __tr(' الاسم'), value: sticker.name, inline: true },
          { name: E.user + E.user + __tr(' الأيدي'), value: sticker.id, inline: true }
        ]
      });
    }
  },
  {
    name: 'stickerUpdate',
    async execute(oldSticker, newSticker) {
      if (!newSticker.guild) return;
      const changes = [];
      if (oldSticker.name !== newSticker.name) changes.push(`الاسم: \`${oldSticker.name}\` → \`${newSticker.name}\``);
      if (!changes.length) return;
      const actor = await getAuditActor(newSticker.guild, AuditLogEvent.StickerUpdate, newSticker.id);
      await sendServerLog(newSticker.guild, 'sticker_update', 'emojis', {
        title: E.edit + E.edit + __tr(' تعديل ستيكر'),
        desc: __tr(`تم تعديل ستيكر`),
        actor,
        fields: [
          { name: E.avatar + E.avatar + __tr(' الاسم'), value: newSticker.name, inline: true },
          { name: E.applications + E.applications + __tr(' التغييرات'), value: changes.join('\n'), inline: false }
        ]
      });
    }
  }
];
