// وسيط بريفكس فقط: أمر السلاش /untimeout دُمج داخل /timeout (remove) لتحرير موضع من حد الـ100
module.exports = {
  name: 'untimeout',
  description: 'فك العزل / رفع الإسكات عن عضو في السيرفر (Untimeout)',
  aliases: ['فك_عزل', 'فك_التايم_اوت', 'un-timeout', 'unto'],
  async executePrefix(message, args) {
    return require('./timeout').executePrefix(message, ['remove', ...(args || [])]);
  }
};
