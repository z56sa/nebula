/**
 * Top.gg vote webhook processing: verifies the shared secret and grants
 * automatic vote rewards (coins + DM notification).
 */
const crypto = require('crypto');
const metrics = require('../utils/metrics');
const logger = require('../utils/logger');

function verifySecret(headerValue) {
  const expected = String(process.env.TOPGG_WEBHOOK_SECRET || '').trim();
  if (!expected) return { configured: false, ok: false };
  const provided = String(headerValue || '').trim();
  if (!provided) return { configured: true, ok: false };
  const a = Buffer.from(expected);
  const b = Buffer.from(provided);
  if (a.length !== b.length) return { configured: true, ok: false };
  try {
    return { configured: true, ok: crypto.timingSafeEqual(a, b) };
  } catch {
    return { configured: true, ok: false };
  }
}

async function processVote(payload, deps = {}) {
  const database = deps.database || require('../database');
  const config = deps.config || (() => { try { return require('../../config.json'); } catch { return {}; } })();
  const client = deps.client || global._nebulaClient || null;
  const body = payload || {};
  const userId = String(body.user || body.userId || '').trim();
  if (!/^\d{5,25}$/.test(userId)) return { ok: false, error: 'invalid user id' };
  const type = String(body.type || 'upvote').toLowerCase();
  if (type === 'test') return { ok: true, test: true };
  if (type && type !== 'upvote') return { ok: true, ignored: true, type };

  const rewardGuildId = String(process.env.VOTE_REWARD_GUILD_ID || config.voteRewardGuildId || config.voteGuildId || '').trim();
  const coins = Math.max(0, Number(process.env.VOTE_REWARD_COINS || 100) || 0);
  let rewarded = 0;
  let rewardError = null;
  if (rewardGuildId && /^\d{5,25}$/.test(rewardGuildId) && coins > 0 && typeof database.addCoins === 'function') {
    try {
      database.addCoins(userId, rewardGuildId, coins, 'vote:topgg');
      rewarded = coins;
    } catch (e) {
      rewardError = e && e.message ? e.message : String(e);
    }
  }
  try {
    if (typeof database.recordVote === 'function') database.recordVote(userId, 'topgg', rewardGuildId || null, rewarded);
  } catch {}
  try { metrics.inc('topgg_votes_total'); } catch {}
  if (rewardError) logger.warn('[TopGG] reward failed: ' + rewardError);

  if (client && client.users && typeof client.users.fetch === 'function') {
    try {
      const user = await client.users.fetch(userId);
      if (user && typeof user.send === 'function') {
        const lines = ['Thank you for voting for **Nebula** on top.gg!'];
        if (rewarded > 0) lines.push(`You received **${rewarded}** Orbit coins as a reward.`);
        lines.push('You can vote again in 12 hours.');
        await user.send({ content: lines.join('\n') }).catch(() => {});
      }
    } catch {}
  }

  return { ok: true, userId, rewarded, rewardGuildId: rewardGuildId || null, rewardError };
}

function getStatus() {
  return {
    secretConfigured: !!String(process.env.TOPGG_WEBHOOK_SECRET || '').trim(),
    rewardGuildConfigured: !!String(process.env.VOTE_REWARD_GUILD_ID || '').trim(),
    rewardCoins: Math.max(0, Number(process.env.VOTE_REWARD_COINS || 100) || 0)
  };
}

module.exports = { verifySecret, processVote, getStatus };
