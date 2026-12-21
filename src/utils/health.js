/**
 * Health & readiness snapshot builder.
 * Kept dependency-free so it can be unit-tested without Discord/SQLite.
 */
const pkg = require('../../package.json');

function _shardInfo(client) {
  try {
    const shard = client && client.shard;
    if (!shard) {
      return {
        sharded: false,
        count: 1,
        ids: [],
        ready: client && typeof client.isReady === 'function' && client.isReady() ? 1 : 0
      };
    }
    const count = Number.isFinite(Number(shard.count)) ? Number(shard.count) : 1;
    const ids = Array.isArray(shard.ids) ? shard.ids.slice() : [];
    const ready = ids.length || (client && typeof client.isReady === 'function' && client.isReady() ? count : 0);
    return { sharded: true, count, ids, ready };
  } catch {
    return { sharded: false, count: 1, ids: [], ready: 0 };
  }
}

function buildHealth(options = {}) {
  const {
    client,
    getDbHealth,
    tursoSync,
    startedAt = Date.now(),
    gatewayDisabled = process.env.DISABLE_BOT_GATEWAY === '1'
  } = options;

  let dbResult = { ok: false, latencyMs: null };
  try {
    if (typeof getDbHealth === 'function') {
      const r = getDbHealth() || {};
      dbResult = { ok: !!r.ok, latencyMs: r.latencyMs ?? null, error: r.error || undefined };
    }
  } catch (e) {
    dbResult = { ok: false, latencyMs: null, error: e && e.message ? e.message : 'db health error' };
  }

  let discordReady = false;
  let pingMs = null;
  let guilds = 0;
  try {
    discordReady = !!(client && typeof client.isReady === 'function' && client.isReady());
    const ping = client && client.ws ? Number(client.ws.ping) : NaN;
    pingMs = Number.isFinite(ping) ? Math.round(ping) : null;
    guilds = client && client.guilds && client.guilds.cache ? client.guilds.cache.size : 0;
  } catch {}

  let turso = { enabled: false, queued: 0, processing: false, dropped: 0, lastError: null };
  try {
    if (tursoSync && typeof tursoSync.getStatus === 'function') {
      const s = tursoSync.getStatus() || {};
      turso = {
        enabled: !!s.enabled,
        queued: Number(s.queued) || 0,
        processing: !!s.processing,
        dropped: Number(s.dropped) || 0,
        lastError: s.lastError || null
      };
    } else if (tursoSync) {
      turso = {
        enabled: !!tursoSync.enabled,
        queued: Array.isArray(tursoSync.syncQueue) ? tursoSync.syncQueue.length : 0,
        processing: !!tursoSync.isProcessingQueue,
        dropped: Number(tursoSync._droppedStatements) || 0,
        lastError: tursoSync.lastPacketError || null
      };
    }
  } catch {}

  const mem = process.memoryUsage();
  const uptimeSec = Math.max(0, Math.floor((Date.now() - Number(startedAt || Date.now())) / 1000));
  const version = String(process.env.RENDER_GIT_COMMIT || '').slice(0, 7) || pkg.version || 'unknown';
  const ready = dbResult.ok && (gatewayDisabled || discordReady);

  return {
    ok: ready,
    service: 'nebula',
    version,
    uptimeSec,
    timestamp: new Date().toISOString(),
    node: process.version,
    discord: {
      ready: discordReady,
      gatewayDisabled: !!gatewayDisabled,
      pingMs,
      guilds,
      shards: _shardInfo(client)
    },
    db: {
      ok: dbResult.ok,
      engine: 'sqlite',
      latencyMs: dbResult.latencyMs,
      ...(dbResult.error ? { error: dbResult.error } : {}),
      turso
    },
    memory: {
      rssMb: +(mem.rss / 1048576).toFixed(1),
      heapUsedMb: +(mem.heapUsed / 1048576).toFixed(1),
      heapTotalMb: +(mem.heapTotal / 1048576).toFixed(1)
    }
  };
}

function toPublicHealth(snapshot) {
  const s = snapshot || {};
  const discord = s.discord || {};
  return {
    status: s.ok ? 'ok' : 'degraded',
    service: s.service || 'nebula',
    version: s.version || 'unknown',
    uptimeSec: s.uptimeSec ?? 0,
    timestamp: s.timestamp,
    discord: discord.gatewayDisabled ? 'disabled' : (discord.ready ? 'ready' : 'connecting'),
    db: s.db && s.db.ok ? 'ok' : 'degraded',
    shards: discord.shards || { sharded: false, count: 1, ids: [], ready: 0 }
  };
}

function toPrometheusLines(snapshot) {
  const s = snapshot || {};
  const lines = [];
  const add = (name, value, help) => {
    if (help) lines.push(`# HELP ${name} ${help}`);
    lines.push(`# TYPE ${name} gauge`);
    lines.push(`${name} ${Number(value) || 0}`);
  };
  add('nebula_up', s.ok ? 1 : 0, 'Whether the service is ready');
  add('nebula_uptime_seconds', s.uptimeSec || 0, 'Process uptime in seconds');
  add('nebula_discord_ready', s.discord && s.discord.ready ? 1 : 0, 'Discord gateway readiness');
  add('nebula_discord_guilds', s.discord ? s.discord.guilds : 0, 'Cached guild count');
  add('nebula_discord_ping_ms', s.discord && Number.isFinite(s.discord.pingMs) ? s.discord.pingMs : 0, 'Discord websocket ping in ms');
  add('nebula_db_ok', s.db && s.db.ok ? 1 : 0, 'Local SQLite health');
  add('nebula_turso_queued', s.db && s.db.turso ? s.db.turso.queued : 0, 'Pending Turso sync statements');
  add('nebula_turso_dropped_total', s.db && s.db.turso ? s.db.turso.dropped : 0, 'Dropped Turso sync statements');
  add('nebula_memory_rss_bytes', Math.round((s.memory ? s.memory.rssMb : 0) * 1048576), 'Resident set size');
  add('nebula_memory_heap_used_bytes', Math.round((s.memory ? s.memory.heapUsedMb : 0) * 1048576), 'Heap used');
  return lines;
}

module.exports = {
  buildHealth,
  toPublicHealth,
  toPrometheusLines
};
