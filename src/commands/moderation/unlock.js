// وسيط بريفكس فقط: أمر السلاش /unlock دُمج داخل /lock (unlock) لتحرير موضع من حد الـ100
module.exports = {
  name: 'unlock',
  description: 'فتح الروم الحالي للسماح للأعضاء بالكتابة',
  aliases: ['فتح'],
  async executePrefix(message, args) {
    return require('./lock').executePrefix(message, ['unlock', ...(args || [])]);
  }
};
