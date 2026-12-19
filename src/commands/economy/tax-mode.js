const { tr: __tr } = require('../../utils/textI18n');
// وسيط بريفكس فقط: أُدمج داخل /tax (mode) لتحرير موضع من حد الـ100
module.exports = {
  name: 'tax-mode',
  description: __tr('تحديد نمط الضريبة'),
  aliases: ['نمط-الضريبة'],
  async executePrefix(message, args) {
    return require('./tax').executePrefix(message, ['mode', ...(args || [])]);
  }
};
