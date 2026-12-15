const assert = require('assert');
const fs = require('fs');
const path = require('path');

const requiredFiles = [
  'src/dashboard/server.js',
  'src/dashboard/public/index.html',
  'src/services/passkeys.js',
  'src/commands/economy/profile.js',
  'src/utils/canvas.js',
  'src/database/index.js'
];

for (const rel of requiredFiles) {
  const full = path.join(__dirname, '..', rel);
  assert.ok(fs.existsSync(full), `Missing required file: ${rel}`);
}

console.log(`✅ Smoke test passed: all ${requiredFiles.length} core files present.`);
