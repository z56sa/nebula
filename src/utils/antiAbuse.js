/**
 * Anti-Abuse & Granular Command Rate Limiter
 * Prevents command/button spam per user & guild.
 */
const cooldowns = new Map();

function checkRateLimit(userId, actionKey, limitMs = 3000) {
    const key = `${userId}:${actionKey}`;
    const now = Date.now();
    const expiresAt = cooldowns.get(key) || 0;

    if (now < expiresAt) {
        const remainingSec = ((expiresAt - now) / 1000).toFixed(1);
        return { allowed: false, remainingSec };
    }

    cooldowns.set(key, now + limitMs);
    return { allowed: true, remainingSec: 0 };
}

module.exports = { checkRateLimit };
