/**
 * Small bounded TTL cache with hit/miss statistics and optional Prometheus metrics.
 * Used for hot read paths (guild language, auto-responders, guild settings).
 */
class TtlCache {
  constructor({ ttlMs = 3000, max = 1000, name = 'cache', metrics = null } = {}) {
    this.ttlMs = Math.max(0, Number(ttlMs) || 0);
    this.max = Math.max(1, Number(max) || 1000);
    this.name = String(name || 'cache');
    this._metrics = metrics;
    this._map = new Map();
    this._hits = 0;
    this._misses = 0;
    this._evictions = 0;
  }

  get(key) {
    const k = String(key);
    const entry = this._map.get(k);
    if (!entry) {
      this._misses++;
      this._inc('cache_misses_total');
      return undefined;
    }
    if (this.ttlMs > 0 && entry.exp <= Date.now()) {
      this._map.delete(k);
      this._misses++;
      this._inc('cache_misses_total');
      return undefined;
    }
    // Refresh LRU position
    this._map.delete(k);
    this._map.set(k, entry);
    this._hits++;
    this._inc('cache_hits_total');
    return entry.value;
  }

  set(key, value) {
    const k = String(key);
    if (this._map.has(k)) this._map.delete(k);
    else if (this._map.size >= this.max) {
      const oldest = this._map.keys().next().value;
      if (oldest !== undefined) {
        this._map.delete(oldest);
        this._evictions++;
      }
    }
    this._map.set(k, { value, exp: this.ttlMs > 0 ? Date.now() + this.ttlMs : Infinity });
    return value;
  }

  delete(key) {
    return this._map.delete(String(key));
  }

  clear() {
    this._map.clear();
  }

  has(key) {
    const entry = this._map.get(String(key));
    if (!entry) return false;
    if (this.ttlMs > 0 && entry.exp <= Date.now()) {
      this._map.delete(String(key));
      return false;
    }
    return true;
  }

  get size() {
    return this._map.size;
  }

  stats() {
    const total = this._hits + this._misses;
    return {
      name: this.name,
      size: this._map.size,
      max: this.max,
      ttlMs: this.ttlMs,
      hits: this._hits,
      misses: this._misses,
      evictions: this._evictions,
      hitRate: total ? Number((this._hits / total).toFixed(4)) : 0
    };
  }

  resetStats() {
    this._hits = 0;
    this._misses = 0;
    this._evictions = 0;
  }

  _inc(metric) {
    try {
      if (this._metrics && typeof this._metrics.inc === 'function') {
        this._metrics.inc(metric, { cache: this.name });
      }
    } catch {}
  }
}

module.exports = { TtlCache };
