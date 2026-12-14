const { AttachmentBuilder } = require('discord.js');
const path = require('path');
const fs = require('fs');

// صورة عملة Orbit الأصلية (نفس الملف المستخدم في الداشبورد والبروفايل)
const COIN_PATH = path.join(__dirname, '../dashboard/public/assets/orbit-coin.png');

function orbitCoinAttachment() {
  try {
    if (fs.existsSync(COIN_PATH)) return new AttachmentBuilder(COIN_PATH, { name: 'orbit-coin.png' });
  } catch (e) { /* ignore */ }
  return null;
}

module.exports = { orbitCoinAttachment, ORBIT_COIN_NAME: 'orbit-coin.png', ORBIT_COIN_URL: 'attachment://orbit-coin.png' };
