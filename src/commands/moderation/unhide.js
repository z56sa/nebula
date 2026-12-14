// وسيط بريفكس فقط: أمر السلاش /unhide دُمج داخل /hide (unhide) لتحرير موضع من حد الـ100
module.exports = {
  name: 'unhide',
  description: 'إظهار الروم الحالي وإلغاء إخفائه عن الأعضاء',
  aliases: ['انهايد', 'الغاء-الاخفاء', 'show', 'اظهار', 'شو'],
  async executePrefix(message, args) {
    return require('./hide').executePrefix(message, ['unhide', ...(args || [])]);
  }
};
