const { tr: __tr } = require('../../utils/textI18n');
// وسيط بريفكس فقط: أُدمج داخل /tax (room) لتحرير موضع من حد الـ100
module.exports = {
  name: 'set-tax-room',
  description: __tr('تحديد روم يحسب فيه الضريبة تلقائيا'),
  aliases: ['تحديد-روم-الضريبة'],
  async executePrefix(message, args) {
    return require('./tax').executePrefix(message, ['room', ...(args || [])]);
  }
};
