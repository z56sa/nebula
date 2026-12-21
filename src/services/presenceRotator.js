/**
 * Rotating bot presence for public/global deployments.
 * Only runs when the server has no custom saved presence (set via /set state).
 */
const { ActivityType } = require('discord.js');
const logger = require('../utils/logger');

const INTERVAL_MS = Math.max(60 * 1000, Number(process.env.PRESENCE_ROTATE_MS) || 5 * 60 * 1000);

let _timer = null;
let _client = null;
let _index = 0;

function buildActivities(client) {
  const guildCount = (client && client.guilds && client.guilds.cache ? client.guilds.cache.size : 0) || 0;
  const name = (client && client.user && client.user.username) || 'Nebula';
  return [
    { name: `${guildCount} servers`, type: ActivityType.Watching },
    { name: '/help', type: ActivityType.Listening },
    { name: `${name} | /help`, type: ActivityType.Playing }
  ];
}

function applyNext(client) {
  try {
    if (!client || !client.user || typeof client.user.setPresence !== 'function') return;
    const activities = buildActivities(client);
    if (!activities.length) return;
    const activity = activities[_index % activities.length];
    _index++;
    client.user.setPresence({ activities: [activity], status: 'online' });
  } catch (e) {
    logger.debug('[Presence] rotation failed: ' + (e && e.message ? e.message : e));
  }
}

function start(client) {
  if (_timer || !client) return false;
  _client = client;
  _index = 0;
  _timer = setInterval(() => applyNext(_client), INTERVAL_MS);
  if (typeof _timer.unref === 'function') _timer.unref();
  logger.debug('[Presence] rotation enabled.');
  return true;
}

function stop() {
  if (_timer) {
    clearInterval(_timer);
    _timer = null;
  }
  _client = null;
}

function getStatus() {
  return { running: !!_timer, intervalMs: INTERVAL_MS };
}

module.exports = {
  start,
  stop,
  applyNext,
  buildActivities,
  getStatus
};
