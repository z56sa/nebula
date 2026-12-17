#!/usr/bin/env node
/**
 * Automated Discord slash-command limits checker.
 *
 * Mirrors the command loader in src/handlers/commandHandler.js:
 * loads every src/commands/<category>/*.js file, validates the SlashCommandBuilder
 * payload against Discord's builder limits, and checks global command uniqueness/count.
 *
 * Usage: node scripts/check-command-limits.js
 */

const fs = require('fs');
const path = require('path');
const Module = require('module');

const ROOT = path.join(__dirname, '..');
const COMMANDS_DIR = path.join(ROOT, 'src', 'commands');

const LIMITS = {
  commandNameLength: 32,
  commandDescriptionLength: 100,
  optionNameLength: 32,
  optionDescriptionLength: 100,
  choicesPerOption: 25,
  choiceNameLength: 100,
  choiceValueLength: 100,
  optionsPerLevel: 25,
  globalCommands: 100
};

const NAME_RE = /^[a-z0-9_-]{1,32}$/;
const errors = [];
const warnings = [];

function addError(file, where, message) {
  errors.push(`${file}${where ? ` [${where}]` : ''}: ${message}`);
}

function addWarning(file, where, message) {
  warnings.push(`${file}${where ? ` [${where}]` : ''}: ${message}`);
}

function addLimitError(file, where, kind, actual, max, label) {
  addError(file, where, `${label || kind} exceeds Discord limit: ${actual} > ${max}`);
}

// ---------------------------------------------------------------------------
// Load command modules safely. The database module is stubbed so the checker
// can run without touching SQLite/Turso or native bindings.
// ---------------------------------------------------------------------------
const originalLoad = Module._load;
const databaseStub = new Proxy(function () {}, {
  get(_target, prop) {
    if (prop === Symbol.toPrimitive) return () => '';
    if (prop === 'then') return undefined;
    if (prop === Symbol.iterator) return function* () {};
    if (prop === 'length') return 0;
    return databaseStub;
  },
  apply() { return databaseStub; },
  construct() { return databaseStub; }
});

function resolveFilename(request, parent) {
  try {
    return Module._resolveFilename(request, parent);
  } catch (_) {
    return null;
  }
}

function isDatabasePath(filename) {
  if (!filename) return false;
  const normalized = path.normalize(filename);
  return /[\\/]src[\\/]database([\\/]|$)/i.test(normalized) || /[\\/]better-sqlite3[\\/]/i.test(normalized);
}

Module._load = function (request, parent, isMain) {
  if (request === 'better-sqlite3') return databaseStub;
  const resolved = resolveFilename(request, parent);
  if (isDatabasePath(resolved)) return databaseStub;
  try {
    return originalLoad.apply(this, arguments);
  } catch (err) {
    // Some optional native dependencies inside node_modules are loaded lazily and
    // wrapped by their own try/catch (e.g. bufferutil, zlib-sync). Never let those
    // optional failures abort command-builder scanning.
    if (err && err.code === 'MODULE_NOT_FOUND' && parent && /[\\/]node_modules[\\/]/.test(parent.filename || '')) {
      return databaseStub;
    }
    throw err;
  }
};

// ---------------------------------------------------------------------------
// Validators
// ---------------------------------------------------------------------------
const OPTION_TYPE = {
  SUB_COMMAND: 1,
  SUB_COMMAND_GROUP: 2,
  STRING: 3,
  INTEGER: 4,
  BOOLEAN: 5,
  USER: 6,
  CHANNEL: 7,
  ROLE: 8,
  MENTIONABLE: 9,
  NUMBER: 10,
  ATTACHMENT: 11
};

function validateNameAndDescription(file, where, item, isCommand = false) {
  const name = item.name;
  const description = item.description;
  if (typeof name !== 'string' || !NAME_RE.test(name)) {
    addError(file, where, `invalid name "${String(name)}" (must match ${NAME_RE})`);
  }
  if (typeof description !== 'string' || description.trim().length === 0) {
    addError(file, where, 'description is required and cannot be empty');
  } else if (description.length > LIMITS.commandDescriptionLength) {
    addLimitError(file, where, 'descriptionLength', description.length, LIMITS.itemDescriptionLength || LIMITS.commandDescriptionLength, 'description length');
  }
  if (isCommand && typeof item.description === 'string' && item.description.length > LIMITS.commandDescriptionLength) {
    // already handled above with same limit
  }
}

function validateChoices(file, where, opt) {
  if (!Array.isArray(opt.choices)) return;
  if (opt.autocomplete) {
    addError(file, where, 'option cannot define both choices and autocomplete');
  }
  if (opt.choices.length > LIMITS.choicesPerOption) {
    addLimitError(file, where, 'choices', opt.choices.length, LIMITS.choicesPerOption, 'choices count');
  }
  const names = new Set();
  const values = new Set();
  for (let i = 0; i < opt.choices.length; i++) {
    const choice = opt.choices[i] || {};
    const cWhere = `${where} choice[${i}]`;
    if (typeof choice.name !== 'string' || choice.name.trim().length === 0) {
      addError(file, cWhere, 'choice name is required');
    } else if (choice.name.length > LIMITS.choiceNameLength) {
      addLimitError(file, cWhere, 'choiceNameLength', choice.name.length, LIMITS.choiceNameLength, 'choice name length');
    }
    if (names.has(choice.name)) addError(file, cWhere, `duplicate choice name "${choice.name}"`);
    names.add(choice.name);

    const val = choice.value;
    if (typeof val === 'string') {
      if (val.length === 0) addError(file, cWhere, 'choice value cannot be empty');
      if (val.length > LIMITS.choiceValueLength) {
        addLimitError(file, cWhere, 'choiceValueLength', val.length, LIMITS.choiceValueLength, 'choice value length');
      }
    } else if (typeof val !== 'number') {
      addError(file, cWhere, 'choice value must be a string or number');
    }
    if (values.has(String(val))) addError(file, cWhere, `duplicate choice value "${String(val)}"`);
    values.add(String(val));
  }
}

function validateOptionList(file, where, options, depth = 0, parentType = null) {
  if (!Array.isArray(options) || options.length === 0) return;
  if (options.length > LIMITS.optionsPerLevel) {
    addLimitError(file, where, 'optionsPerLevel', options.length, LIMITS.optionsPerLevel, 'options/subcommands count');
  }

  const names = new Set();
  const hasSubcommands = options.some(o => o && (o.type === OPTION_TYPE.SUB_COMMAND || o.type === OPTION_TYPE.SUB_COMMAND_GROUP));
  const hasPlainOptions = options.some(o => o && o.type !== OPTION_TYPE.SUB_COMMAND && o.type !== OPTION_TYPE.SUB_COMMAND_GROUP);

  if (hasSubcommands && hasPlainOptions) {
    addError(file, where, 'cannot mix subcommands/subcommand groups with regular options at the same level');
  }
  if (parentType === OPTION_TYPE.SUB_COMMAND && hasSubcommands) {
    addError(file, where, 'subcommand cannot contain nested subcommands/groups');
  }
  if (parentType === OPTION_TYPE.SUB_COMMAND_GROUP) {
    const invalidChild = options.find(o => o && o.type !== OPTION_TYPE.SUB_COMMAND);
    if (invalidChild) addError(file, where, 'subcommand group may only contain subcommands');
  }

  let seenOptional = false;
  for (let i = 0; i < options.length; i++) {
    const opt = options[i] || {};
    const optName = String(opt.name || '');
    const optWhere = `${where}.${optName || i}`;
    const isSub = opt.type === OPTION_TYPE.SUB_COMMAND || opt.type === OPTION_TYPE.SUB_COMMAND_GROUP;

    if (typeof opt.name !== 'string' || !NAME_RE.test(opt.name)) {
      addError(file, optWhere, `invalid option name "${optName}" (must match ${NAME_RE})`);
    }
    if (names.has(optName)) addError(file, optWhere, `duplicate option/subcommand name "${optName}"`);
    names.add(optName);

    if (typeof opt.description !== 'string' || opt.description.trim().length === 0) {
      addError(file, optWhere, 'description is required and cannot be empty');
    } else if (opt.description.length > LIMITS.optionDescriptionLength) {
      addLimitError(file, optWhere, 'optionDescriptionLength', opt.description.length, LIMITS.optionDescriptionLength, 'option description length');
    }

    if (isSub) {
      if (opt.type === OPTION_TYPE.SUB_COMMAND_GROUP && parentType === OPTION_TYPE.SUB_COMMAND_GROUP) {
        addError(file, optWhere, 'subcommand groups cannot be nested');
      }
      validateOptionList(file, optWhere, opt.options, depth + 1, opt.type);
      continue;
    }

    if (opt.required) {
      if (seenOptional) addError(file, optWhere, 'required option must appear before optional options');
    } else {
      seenOptional = true;
    }
    validateChoices(file, optWhere, opt);
  }
}

function validateCommandPayload(file, payload) {
  validateNameAndDescription(file, '', payload, true);
  if (Array.isArray(payload.options)) {
    validateOptionList(file, '', payload.options, 0, null);
  }
}

// ---------------------------------------------------------------------------
// Scan command files
// ---------------------------------------------------------------------------
function collectCommandFiles() {
  const files = [];
  if (!fs.existsSync(COMMANDS_DIR)) return files;
  const categories = fs.readdirSync(COMMANDS_DIR).sort();
  for (const category of categories) {
    const categoryPath = path.join(COMMANDS_DIR, category);
    let stat;
    try { stat = fs.statSync(categoryPath); } catch (_) { continue; }
    if (!stat.isDirectory()) continue;
    const commandFiles = fs.readdirSync(categoryPath).filter(f => f.endsWith('.js')).sort();
    for (const file of commandFiles) files.push(path.join(categoryPath, file));
  }
  return files;
}

const files = collectCommandFiles();
const slashCommands = [];
let loadedModules = 0;
let skippedNonCommand = 0;

for (const filePath of files) {
  const relative = path.relative(ROOT, filePath).replace(/\\/g, '/');
  let command;
  try {
    delete require.cache[require.resolve(filePath)];
    command = require(filePath);
  } catch (err) {
    addError(relative, '', `failed to load command module: ${err && err.message ? err.message : err}`);
    continue;
  }
  loadedModules++;

  if (!command || !command.data || typeof command.data.toJSON !== 'function') {
    skippedNonCommand++;
    addWarning(relative, '', 'loaded but has no SlashCommandBuilder (skipped non-slash module)');
    continue;
  }

  let payload;
  try {
    payload = command.data.toJSON();
  } catch (err) {
    addError(relative, '', `builder.toJSON() failed: ${err && err.message ? err.message : err}`);
    continue;
  }

  const beforeErrors = errors.length;
  validateCommandPayload(relative, payload);
  slashCommands.push({ relativePrefix: relative, name: payload.name || '(missing)', payload, hasErrors: errors.length > beforeErrors });
}

// Global slash-command checks (mirrors global registration in commandHandler.js)
const byName = new Map();
for (const item of slashCommands) {
  if (byName.has(item.name)) {
    addError(item.relativePrefix, '', `duplicate slash command name "${item.name}" (also defined by ${byName.get(item.name)})`);
  } else {
    byName.set(item.name, item.relativePrefix);
  }
}

if (byName.size > LIMITS.globalCommands) {
  errors.push(`[global] slash command count exceeds Discord limit: ${byName.size} > ${LIMITS.globalCommands}`);
}

// ---------------------------------------------------------------------------
// Report
// ---------------------------------------------------------------------------
const validCommands = slashCommands.filter(c => !c.hasErrors).length;
console.log('Discord command limits checker');
console.log(`Scanned files: ${files.length} | Loaded modules: ${loadedModules} | Slash commands: ${slashCommands.length} | Unique slash names: ${byName.size} | Non-slash skipped: ${skippedNonCommand}`);
console.log(`Valid commands: ${validCommands}/${slashCommands.length} | Errors: ${errors.length} | Warnings: ${warnings.length}`);

if (errors.length > 0) {
  console.log('\nERRORS:');
  for (const err of errors) console.log(`- ${err}`);
}
if (warnings.length > 0) {
  console.log('\nWARNINGS:');
  for (const warn of warnings) console.log(`- ${warn}`);
}
if (errors.length === 0) {
  console.log('\nOK: all slash commands are within Discord command-builder limits.');
}

process.exit(errors.length > 0 ? 1 : 0);
