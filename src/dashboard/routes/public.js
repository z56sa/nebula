/**
 * Public (unauthenticated) dashboard API routes.
 * Extracted from server.js in Sprint 1 (modularization) with identical behaviour.
 *
 * Routes:
 *  - GET /api/version  : deployed commit (cached, no process spawn per request)
 *  - GET /api/bot-info : public bot stats used by the landing/status pages
 */
const express = require('express');
const config = require('../../../config.json');

function createPublicRoutes({ client } = {}) {
  const router = express.Router();
  let cachedCommit = null;

  function resolveCommit() {
    if (cachedCommit !== null) return cachedCommit;
    let commit = (process.env.RENDER_GIT_COMMIT || '').toString().slice(0, 7) || 'unknown';
    if (!commit || commit === 'unknown') {
      try {
        commit = require('child_process').execSync('git rev-parse --short HEAD', { timeout: 5000 }).toString().trim() || 'unknown';
      } catch (e) {}
    }
    cachedCommit = commit;
    return cachedCommit;
  }

  router.get('/api/version', (req, res) => {
    res.json({ ok: true, commit: resolveCommit() });
  });

  router.get('/api/bot-info', async (req, res) => {
    try {
      const botUser = client?.user;
      const guildsCount = client?.guilds?.cache?.size || 0;
      const ping = client?.ws?.ping || 0;

      // حساب إجمالي الأعضاء من كل السيرفرات
      let totalMembers = 0;
      if (client?.guilds?.cache) {
        client.guilds.cache.forEach(guild => {
          totalMembers += guild.memberCount || 0;
        });
      }

      const guildsList = [];
      if (client?.guilds?.cache) {
        client.guilds.cache.forEach(g => {
          // استبعاد سيرفر الدعم أو سيرفر البوت الخاص
          const gName = (g.name || '').toLowerCase();
          if (gName.includes('nebula') || gName.includes('support') || g.id === '1558818246944227418' || g.id === process.env.GUILD_ID) {
            return;
          }
          const iconUrl = g.icon ? `https://cdn.discordapp.com/icons/${g.id}/${g.icon}.png?size=128` : null;
          guildsList.push({
            id: g.id,
            name: g.name,
            icon: iconUrl,
            memberCount: g.memberCount || 0
          });
        });
        guildsList.sort((a, b) => b.memberCount - a.memberCount);
      }

      res.json({
        id: botUser?.id || config.clientId,
        username: botUser?.username || config.botName || 'Nebula',
        avatar: botUser
          ? (botUser.avatar ? `https://cdn.discordapp.com/avatars/${botUser.id}/${botUser.avatar}.png?size=128` : `https://cdn.discordapp.com/embed/avatars/${parseInt(botUser.discriminator || '0') % 5}.png`)
          : null,
        guildsCount,
        ping: Math.max(0, ping),
        usersCount: totalMembers,
        uptime: Math.round(process.uptime()),
        startedAt: global._nebulaBootTime || null,
        shards: {
          count: (client?.shard && client.shard.count) || 1,
          ids: client?.shard && client.shard.ids ? Array.from(client.shard.ids) : [0]
        },
        commit: resolveCommit(),
        guilds: guildsList
      });
    } catch (err) {
      res.json({ id: config.clientId, guildsCount: 0, ping: 0, usersCount: 0 });
    }
  });

  return router;
}

module.exports = createPublicRoutes;
module.exports.createPublicRoutes = createPublicRoutes;
