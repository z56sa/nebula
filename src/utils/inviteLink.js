// صلاحيات دعوة البوت العامة — بدون Administrator
// تشمل: إدارة الرتب/القنوات/الرسائل/الويب هوك، طرد/حظر/كتم، الصوت المؤقت،
// عرض سجل التدقيق، إنشاء الدعوات، وإدارة الإيموجيات — كل ما تستخدمه أوامر البوت فعلياً.
const INVITE_PERMISSIONS = '1385025629431';

function buildInviteUrl(clientId) {
  return `https://discord.com/oauth2/authorize?client_id=${clientId}&permissions=${INVITE_PERMISSIONS}&scope=bot%20applications.commands`;
}

module.exports = { INVITE_PERMISSIONS, buildInviteUrl };
