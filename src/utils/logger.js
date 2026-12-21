// ANSI Color codes
const colors = {
  reset: '\x1b[0m',
  bright: '\x1b[1m',
  dim: '\x1b[2m',
  red: '\x1b[31m',
  green: '\x1b[32m',
  yellow: '\x1b[33m',
  blue: '\x1b[34m',
  magenta: '\x1b[35m',
  cyan: '\x1b[36m',
  white: '\x1b[37m'
};

const LEVELS = { debug: 10, info: 20, success: 20, warn: 30, error: 40, silent: 99 };
const LEVEL_LABEL = { debug: 'DEBUG', info: 'INFO', success: 'SUCCESS', warn: 'WARN', error: 'ERROR' };
const LEVEL_COLOR = {
  debug: colors.dim,
  info: colors.cyan,
  success: colors.green,
  warn: colors.yellow,
  error: colors.red
};

const SENSITIVE_KEY_RE = /(token|secret|password|passwd|authorization|cookie|api[-_]?key|dsn|session)/i;

function _configuredLevel() {
  const raw = String(process.env.LOG_LEVEL || 'info').trim().toLowerCase();
  return Object.prototype.hasOwnProperty.call(LEVELS, raw) ? LEVELS[raw] : LEVELS.info;
}

function _isJsonMode() {
  return String(process.env.LOG_FORMAT || '').trim().toLowerCase() === 'json';
}

function _isColorEnabled() {
  if (process.env.NO_COLOR) return false;
  if (process.env.FORCE_COLOR) return true;
  return !!process.stdout.isTTY;
}

function _sanitize(value, depth = 0, seen = new WeakSet()) {
  if (value === null || value === undefined) return value;
  if (typeof value === 'string') return value.length > 4000 ? `${value.slice(0, 4000)}…` : value;
  if (typeof value === 'number' || typeof value === 'boolean') return value;
  if (typeof value === 'bigint') return value.toString();
  if (typeof value === 'function') return `[Function ${value.name || 'anonymous'}]`;
  if (value instanceof Error) {
    return {
      name: value.name,
      message: value.message,
      code: value.code,
      ...(value.stack ? { stack: String(value.stack).split('\n').slice(0, 12).join('\n') } : {})
    };
  }
  if (depth > 4) return '[MaxDepth]';
  if (typeof value === 'object') {
    if (seen.has(value)) return '[Circular]';
    seen.add(value);
    if (Array.isArray(value)) {
      return value.slice(0, 50).map(v => _sanitize(v, depth + 1, seen));
    }
    const out = {};
    let count = 0;
    for (const [k, v] of Object.entries(value)) {
      if (count++ >= 50) { out['…'] = '[Truncated]'; break; }
      out[k] = SENSITIVE_KEY_RE.test(k) ? '[REDACTED]' : _sanitize(v, depth + 1, seen);
    }
    return out;
  }
  return String(value);
}

function _write(level, text, meta) {
  if (LEVELS[level] < _configuredLevel()) return;
  const timestamp = new Date().toISOString();
  const args = Array.isArray(meta) ? meta : (meta === undefined ? [] : [meta]);
  if (_isJsonMode()) {
    const entry = {
      timestamp,
      level: level.toUpperCase(),
      message: _sanitize(String(text ?? ''))
    };
    if (args.length) entry.meta = _sanitize(args.length === 1 ? args[0] : args);
    const line = JSON.stringify(entry);
    if (level === 'error' || level === 'warn') console.error(line);
    else console.log(line);
    return;
  }
  const time = new Date().toLocaleTimeString();
  const color = _isColorEnabled() ? (LEVEL_COLOR[level] || '') : '';
  const reset = _isColorEnabled() ? colors.reset : '';
  const prefix = `${color}[${LEVEL_LABEL[level] || level.toUpperCase()}] [${time}]${reset}`;
  const safeArgs = args.map(a => _sanitize(a));
  if (level === 'error') console.error(prefix, text, ...safeArgs);
  else console.log(prefix, text, ...safeArgs);
}

const logger = {
  debug(text, ...meta) {
    _write('debug', text, meta.length ? meta : undefined);
  },
  info(text, ...meta) {
    _write('info', text, meta.length ? meta : undefined);
  },
  success(text, ...meta) {
    _write('success', text, meta.length ? meta : undefined);
  },
  warn(text, ...meta) {
    _write('warn', text, meta.length ? meta : undefined);
  },
  error(text, err = '') {
    if (err === '' || err === undefined) _write('error', text);
    else _write('error', text, [err]);
  }
};

logger.levels = LEVELS;
module.exports = logger;
