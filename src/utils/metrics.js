/**
 * Lightweight in-process metrics (Prometheus-compatible text exposition).
 * No external dependencies; safe for single-process or sharded deployments.
 */
const counters = new Map();
const gauges = new Map();

function _labelString(labels) {
  if (!labels || typeof labels !== 'object') return '';
  const entries = Object.entries(labels)
    .filter(([, v]) => v !== undefined && v !== null)
    .sort(([a], [b]) => a.localeCompare(b));
  if (!entries.length) return '';
  const inner = entries.map(([k, v]) => `${_sanitizeLabelName(k)}="${_escapeLabelValue(v)}"`).join(',');
  return `{${inner}}`;
}

function _sanitizeMetricName(name) {
  const s = String(name || '').replace(/[^a-zA-Z0-9_:]/g, '_');
  return /^[a-zA-Z_:]/.test(s) ? s : `_${s}`;
}

function _sanitizeLabelName(name) {
  const s = String(name || '').replace(/[^a-zA-Z0-9_]/g, '_');
  return /^[a-zA-Z_]/.test(s) ? s : `_${s}`;
}

function _escapeLabelValue(value) {
  return String(value).replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/"/g, '\\"');
}

function _key(name, labels) {
  return `${_sanitizeMetricName(name)}${_labelString(labels)}`;
}

function inc(name, labels, value = 1) {
  const key = _key(name, labels);
  counters.set(key, (counters.get(key) || 0) + value);
}

function setGauge(name, value, labels) {
  const key = _key(name, labels);
  gauges.set(key, Number(value) || 0);
}

function snapshot() {
  return {
    counters: Object.fromEntries(counters),
    gauges: Object.fromEntries(gauges)
  };
}

function renderPrometheus(extraLines = []) {
  const lines = [];
  for (const [key, value] of counters) lines.push(`${key} ${value}`);
  for (const [key, value] of gauges) lines.push(`${key} ${value}`);
  if (Array.isArray(extraLines)) {
    for (const line of extraLines) {
      if (line) lines.push(String(line));
    }
  }
  return lines.join('\n') + '\n';
}

function resetMetrics() {
  counters.clear();
  gauges.clear();
}

module.exports = {
  inc,
  setGauge,
  snapshot,
  renderPrometheus,
  resetMetrics
};
