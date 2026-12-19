const { tr: __tr } = require('../../utils/textI18n');
// وسيط بريفكس فقط: أمر السلاش /untimeout دُمج داخل /timeout (remove) لتحرير موضع من حد الـ100
module.exports = {
  name: 'untimeout',
  description: __tr('فك العزل / رفع الإسكات عن عضو في السيرفر (Untimeout)'),
  aliases: ['فك_عزل', 'فك_التايم_اوت', 'un-timeout', 'unto'],
  async executePrefix(message, args) {
    return require('./timeout').executePrefix(message, ['remove', ...(args || [])]);
  }
};
