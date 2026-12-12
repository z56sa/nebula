const { createCanvas } = require('@napi-rs/canvas');
const fs = require('fs');
const path = require('path');

const OUT = path.join(__dirname, '..', 'src', 'dashboard', 'public', 'badges');
fs.mkdirSync(OUT, { recursive: true });

const SIZE = 256;
const K = SIZE / 100;

function star(g, cx, cy, r) {
  g.beginPath();
  for (let i = 0; i < 5; i++) {
    const a = (i * 4 * Math.PI) / 5 - Math.PI / 2;
    const px = cx + Math.cos(a) * r;
    const py = cy + Math.sin(a) * r;
    if (i === 0) g.moveTo(px, py); else g.lineTo(px, py);
  }
  g.closePath();
  g.fill();
}

const BADGES = {
  flame: { c1: '#fb923c', c2: '#dc2626', draw(g) {
    g.beginPath();
    g.moveTo(50, 16);
    g.bezierCurveTo(58, 30, 74, 38, 74, 58);
    g.bezierCurveTo(74, 72, 63, 84, 50, 84);
    g.bezierCurveTo(37, 84, 26, 72, 26, 58);
    g.bezierCurveTo(26, 47, 32, 41, 37, 34);
    g.bezierCurveTo(39, 43, 43, 46, 46, 46);
    g.bezierCurveTo(43, 36, 45, 25, 50, 16);
    g.closePath();
    g.fill();
    g.globalCompositeOperation = 'destination-out';
    g.globalAlpha = 0.45;
    g.beginPath();
    g.moveTo(50, 50);
    g.bezierCurveTo(57, 58, 62, 62, 62, 70);
    g.bezierCurveTo(62, 77, 56, 80, 50, 80);
    g.bezierCurveTo(44, 80, 38, 77, 38, 70);
    g.bezierCurveTo(38, 63, 46, 60, 50, 50);
    g.closePath();
    g.fill();
    g.globalAlpha = 1;
    g.globalCompositeOperation = 'source-over';
  }},
  moon: { c1: '#818cf8', c2: '#4338ca', draw(g) {
    g.beginPath(); g.arc(46, 52, 27, 0, Math.PI * 2); g.fill();
    g.globalCompositeOperation = 'destination-out';
    g.beginPath(); g.arc(59, 43, 23, 0, Math.PI * 2); g.fill();
    g.globalCompositeOperation = 'source-over';
    star(g, 70, 30, 8);
    star(g, 74, 56, 4);
  }},
  heart: { c1: '#fb7185', c2: '#be123c', draw(g) {
    g.beginPath();
    g.moveTo(50, 78);
    g.bezierCurveTo(18, 56, 22, 26, 40, 27);
    g.bezierCurveTo(46, 27, 50, 31, 50, 36);
    g.bezierCurveTo(50, 31, 54, 27, 60, 27);
    g.bezierCurveTo(78, 26, 82, 56, 50, 78);
    g.closePath();
    g.fill();
  }},
  clover: { c1: '#4ade80', c2: '#15803d', draw(g) {
    [[40, 38], [60, 38], [40, 56], [60, 56]].forEach(([x, y]) => {
      g.beginPath(); g.arc(x, y, 13, 0, Math.PI * 2); g.fill();
    });
    g.lineWidth = 5;
    g.lineCap = 'round';
    g.beginPath();
    g.moveTo(50, 58);
    g.quadraticCurveTo(52, 72, 60, 82);
    g.stroke();
  }},
  eye: { c1: '#c084fc', c2: '#7e22ce', draw(g, b) {
    g.beginPath();
    g.moveTo(14, 50);
    g.quadraticCurveTo(50, 16, 86, 50);
    g.quadraticCurveTo(50, 84, 14, 50);
    g.closePath();
    g.fill();
    g.fillStyle = b.c2;
    g.beginPath(); g.arc(50, 50, 15, 0, Math.PI * 2); g.fill();
    g.fillStyle = '#0b0614';
    g.beginPath(); g.arc(50, 50, 7, 0, Math.PI * 2); g.fill();
    g.fillStyle = '#ffffff';
    g.beginPath(); g.arc(55, 45, 3, 0, Math.PI * 2); g.fill();
  }},
  sword: { c1: '#94a3b8', c2: '#475569', draw(g) {
    g.save();
    g.translate(50, 50);
    g.rotate(Math.PI / 4);
    g.beginPath();
    g.moveTo(-5, -34); g.lineTo(0, -42); g.lineTo(5, -34);
    g.lineTo(5, 10); g.lineTo(-5, 10);
    g.closePath(); g.fill();
    g.beginPath(); g.roundRect(-16, 10, 32, 7, 3.5); g.fill();
    g.beginPath(); g.roundRect(-3.5, 17, 7, 13, 2); g.fill();
    g.beginPath(); g.arc(0, 34, 4.5, 0, Math.PI * 2); g.fill();
    g.restore();
  }},
  gem: { c1: '#22d3ee', c2: '#2563eb', draw(g) {
    g.beginPath();
    g.moveTo(34, 30); g.lineTo(66, 30); g.lineTo(84, 48); g.lineTo(50, 82); g.lineTo(16, 48);
    g.closePath(); g.fill();
    g.strokeStyle = 'rgba(0,0,0,0.28)';
    g.lineWidth = 2;
    g.lineJoin = 'round';
    g.beginPath();
    g.moveTo(16, 48); g.lineTo(84, 48);
    g.moveTo(34, 30); g.lineTo(42, 48); g.lineTo(50, 82);
    g.moveTo(66, 30); g.lineTo(58, 48); g.lineTo(50, 82);
    g.stroke();
  }},
  crown: { c1: '#fde047', c2: '#d97706', draw(g) {
    g.beginPath();
    g.moveTo(22, 68); g.lineTo(18, 34); g.lineTo(37, 50); g.lineTo(50, 28);
    g.lineTo(63, 50); g.lineTo(82, 34); g.lineTo(78, 68);
    g.closePath(); g.fill();
    g.beginPath(); g.roundRect(22, 71, 56, 8, 3); g.fill();
    [[18, 32], [50, 26], [82, 32]].forEach(([x, y]) => {
      g.beginPath(); g.arc(x, y, 4, 0, Math.PI * 2); g.fill();
    });
  }}
};

for (const [id, b] of Object.entries(BADGES)) {
  const canvas = createCanvas(SIZE, SIZE);
  const ctx = canvas.getContext('2d');
  ctx.scale(K, K);

  const bg = ctx.createLinearGradient(8, 8, 92, 92);
  bg.addColorStop(0, b.c1);
  bg.addColorStop(1, b.c2);
  ctx.fillStyle = bg;
  ctx.beginPath(); ctx.arc(50, 50, 45, 0, Math.PI * 2); ctx.fill();

  const hl = ctx.createLinearGradient(0, 5, 0, 60);
  hl.addColorStop(0, 'rgba(255,255,255,0.35)');
  hl.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = hl;
  ctx.beginPath(); ctx.arc(50, 50, 45, Math.PI, 0); ctx.fill();

  ctx.strokeStyle = 'rgba(255,255,255,0.55)';
  ctx.lineWidth = 2.5;
  ctx.beginPath(); ctx.arc(50, 50, 43.5, 0, Math.PI * 2); ctx.stroke();

  const layer = createCanvas(SIZE, SIZE);
  const g = layer.getContext('2d');
  g.scale(K, K);
  g.fillStyle = '#ffffff';
  g.strokeStyle = '#ffffff';
  b.draw(g, b);

  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.shadowColor = 'rgba(0,0,0,0.45)';
  ctx.shadowBlur = 8;
  ctx.shadowOffsetY = 3;
  ctx.drawImage(layer, 0, 0);
  ctx.restore();

  fs.writeFileSync(path.join(OUT, `${id}.png`), canvas.toBuffer('image/png'));
  console.log('badge written:', id);
}
