// وسيط بريفكس فقط: أُدمج داخل /tax (line) لتحرير موضع من حد الـ100
module.exports = {
  name: 'set-tax-line',
  description: 'تحديد خط لروم الضريبة',
  aliases: ['خط-الضريبة'],
  async executePrefix(message, args) {
    return require('./tax').executePrefix(message, ['line', ...(args || [])]);
  }
};
