// وسيط بريفكس فقط: أمر السلاش /unbanall دُمج داخل /unban (all) لتحرير موضع من حد الـ100
module.exports = {
  name: 'unbanall',
  description: 'Bulk unban members from the server',
  async executePrefix(message, args) {
    return require('./unban').executePrefix(message, ['all', ...(args || [])]);
  }
};
