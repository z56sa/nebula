const { createCanvas, loadImage, GlobalFonts } = require('@napi-rs/canvas');
const fs = require('fs');
const path = require('path');
const { isSafeExternalUrl } = require('./safeUrl');

// تسجيل الخطوط لضمان وضوح النصوص في ديسكورد وCanvas
try {
  const bundledFont = path.join(__dirname, '../assets/fonts/Cairo.ttf');
  if (fs.existsSync(bundledFont)) {
    GlobalFonts.registerFromPath(bundledFont, 'sans-serif');
    GlobalFonts.registerFromPath(bundledFont, 'MainFont');
  }
  const fontsDir = process.env.WINDIR ? path.join(process.env.WINDIR, 'Fonts') : 'C:\\Windows\\Fonts';
  if (fs.existsSync(path.join(fontsDir, 'arial.ttf'))) {
    GlobalFonts.registerFromPath(path.join(fontsDir, 'arial.ttf'), 'MainFont');
  }
  if (fs.existsSync(path.join(fontsDir, 'arialbd.ttf'))) {
    GlobalFonts.registerFromPath(path.join(fontsDir, 'arialbd.ttf'), 'MainFontBold');
  }
  if (fs.existsSync(path.join(fontsDir, 'segoeuib.ttf'))) {
    GlobalFonts.registerFromPath(path.join(fontsDir, 'segoeuib.ttf'), 'SegoeUIBold');
  }
} catch (e) {}

const numFmt = new Intl.NumberFormat('en-US');

// رسم شارة فيكتور دائرية احترافية ذات إطار نيون
function drawEmblemBadge(ctx, x, y, size, type, active = true) {
  ctx.save();
  ctx.translate(x, y);

  if (!active) {
    ctx.globalAlpha = 0.22;
  }

  // إطار الكبسولة الزجاجية للشارة
  ctx.fillStyle = active ? 'rgba(255, 255, 255, 0.08)' : 'rgba(255, 255, 255, 0.03)';
  ctx.strokeStyle = active ? 'rgba(255, 255, 255, 0.28)' : 'rgba(255, 255, 255, 0.08)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.arc(0, 0, size, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  if (active) {
    ctx.shadowBlur = 8;
  }

  if (type === 'diamond') {
    if (active) ctx.shadowColor = '#00f2fe';
    const grad = ctx.createLinearGradient(-size/2, -size/2, size/2, size/2);
    grad.addColorStop(0, '#00f2fe');
    grad.addColorStop(1, '#4facfe');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.moveTo(0, -size * 0.55);
    ctx.lineTo(size * 0.55, 0);
    ctx.lineTo(0, size * 0.55);
    ctx.lineTo(-size * 0.55, 0);
    ctx.closePath();
    ctx.fill();
  } else if (type === 'crown') {
    if (active) ctx.shadowColor = '#FFE600';
    const grad = ctx.createLinearGradient(0, -size/2, 0, size/2);
    grad.addColorStop(0, '#FFE600');
    grad.addColorStop(1, '#FF8A00');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.moveTo(-size * 0.5, size * 0.3);
    ctx.lineTo(-size * 0.5, -size * 0.2);
    ctx.lineTo(-size * 0.2, 0);
    ctx.lineTo(0, -size * 0.4);
    ctx.lineTo(size * 0.2, 0);
    ctx.lineTo(size * 0.5, -size * 0.2);
    ctx.lineTo(size * 0.5, size * 0.3);
    ctx.closePath();
    ctx.fill();
  } else if (type === 'bolt') {
    if (active) ctx.shadowColor = '#ff007f';
    const grad = ctx.createLinearGradient(0, -size/2, 0, size/2);
    grad.addColorStop(0, '#ff007f');
    grad.addColorStop(1, '#7928ca');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.moveTo(size * 0.1, -size * 0.5);
    ctx.lineTo(-size * 0.35, size * 0.05);
    ctx.lineTo(-size * 0.05, size * 0.05);
    ctx.lineTo(-size * 0.15, size * 0.5);
    ctx.lineTo(size * 0.4, -size * 0.05);
    ctx.lineTo(size * 0.1, -size * 0.05);
    ctx.closePath();
    ctx.fill();
  } else if (type === 'shield') {
    if (active) ctx.shadowColor = '#2ed573';
    const grad = ctx.createLinearGradient(0, -size/2, 0, size/2);
    grad.addColorStop(0, '#2ed573');
    grad.addColorStop(1, '#10ac84');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.moveTo(0, -size * 0.45);
    ctx.lineTo(size * 0.4, -size * 0.25);
    ctx.lineTo(size * 0.4, size * 0.1);
    ctx.quadraticCurveTo(size * 0.35, size * 0.4, 0, size * 0.5);
    ctx.quadraticCurveTo(-size * 0.35, size * 0.4, -size * 0.4, size * 0.1);
    ctx.lineTo(-size * 0.4, -size * 0.25);
    ctx.closePath();
    ctx.fill();
  } else if (type === 'star') {
    if (active) ctx.shadowColor = '#a55eea';
    const grad = ctx.createLinearGradient(0, -size/2, 0, size/2);
    grad.addColorStop(0, '#a55eea');
    grad.addColorStop(1, '#8854d0');
    ctx.fillStyle = grad;
    ctx.beginPath();
    for (let i = 0; i < 5; i++) {
      const angle = (i * 4 * Math.PI) / 5 - Math.PI / 2;
      const r = (size * 0.5);
      const px = Math.cos(angle) * r;
      const py = Math.sin(angle) * r;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.fill();
  }

  ctx.restore();
}

// تحميل صورة البانر: بايتات مباشرة، أو ملفات uploads المحلية من القرص، أو رابط — مع سجل تشخيصي
async function loadBannerImage(bannerUrl) {
  try {
    if (bannerUrl && Buffer.isBuffer(bannerUrl) && bannerUrl.length > 0) {
      try { return await loadImage(bannerUrl); } catch (e) { console.log('[welcome-card] banner buffer failed:', e.message); return null; }
    }
  } catch {}
  const raw = (typeof bannerUrl === 'string' ? bannerUrl.trim() : '');
  if (!raw || raw.toLowerCase() === 'null') { console.log('[welcome-card] no banner configured, using gradient'); return null; }
  try {
    const m = raw.match(/\/uploads\/([^?#\/]+)$/);
    if (m) {
      const fp = path.join(__dirname, '..', 'dashboard', 'public', 'uploads', path.basename(m[1]));
      if (fs.existsSync(fp)) {
        try { const img = await loadImage(fp); console.log('[welcome-card] banner loaded from disk:', path.basename(m[1])); return img; }
        catch (e) { console.log('[welcome-card] disk banner failed:', e.message); }
      } else {
        console.log('[welcome-card] disk file missing:', path.basename(m[1]));
      }
      if (!/^https?:\/\//i.test(raw)) return null;
    }
  } catch (e) { console.log('[welcome-card] disk check error:', e.message); }
  // 🔒 SSRF: روابط خارجية https آمنة فقط — أي قيمة غريبة (file:// / private host) تسقط على التدرج الافتراضي
  if (typeof raw !== 'string' || !isSafeExternalUrl(raw)) return null;
  try { const img = await loadImage(raw); console.log('[welcome-card] banner loaded from URL'); return img; }
  catch (e) { console.log('[welcome-card] URL banner failed:', e.message); return null; }
}

const canvasUtil = {
  /**
   * إنشاء بطاقة ترحيب عصرية
   */
  async createWelcomeCard(member, bannerUrl = null) {
    const width = 600;
    const height = 300;
    const canvas = createCanvas(width, height);
    const ctx = canvas.getContext('2d');

    let theme = 'nebula';
    try {
      const _dbMod = require('../database');
      const _db = _dbMod.db || _dbMod;
      const row = _db.prepare('SELECT welcome_card_theme FROM guild_settings WHERE guild_id = ?').get(member.guild.id);
      if (row && row.welcome_card_theme) theme = row.welcome_card_theme;
    } catch {}

    // أشكال وتصاميم مختلفة لكل ثيم
    const isGold = theme === 'gold';
    const isSilver = theme === 'silver';
    const cardX = isGold ? 40 : (isSilver ? 50 : 60);
    const cardY = isGold ? 40 : (isSilver ? 60 : 95);
    const cardW = width - cardX * 2;
    const cardH = isGold ? 220 : (isSilver ? 180 : 175);
    const cardR = isGold ? 18 : (isSilver ? 24 : 65);

    ctx.save();
    ctx.beginPath();
    ctx.roundRect(cardX, cardY, cardW, cardH, cardR);
    ctx.closePath();
    ctx.clip();

    // خلفية البانر المخصص أو تدرج سدمي داكن
    let bannerDrawn = false;
    const bg = await loadBannerImage(bannerUrl);
    if (bg) {
      try {
        const scale = Math.max(cardW / bg.width, cardH / bg.height);
        const dw = bg.width * scale, dh = bg.height * scale;
        ctx.drawImage(bg, cardX + (cardW - dw) / 2, cardY + (cardH - dh) / 2, dw, dh);
        ctx.fillStyle = 'rgba(12, 11, 20, 0.65)';
        ctx.fillRect(cardX, cardY, cardW, cardH);
        bannerDrawn = true;
      } catch {}
    }
    const themes = {
      nebula: { c1: '#090812', c2: '#131122', c3: '#2e1065', glow: 'rgba(139, 92, 246, 0.45)', stroke: 'rgba(167, 139, 250, 0.35)', ring: '#c4b5fd' },
      gold:   { c1: '#0c0a06', c2: '#1c1608', c3: '#78350f', glow: 'rgba(251, 191, 36, 0.45)', stroke: 'rgba(251, 191, 36, 0.5)',  ring: '#fde68a' },
      silver: { c1: '#070709', c2: '#141419', c3: '#334155', glow: 'rgba(226, 232, 240, 0.35)', stroke: 'rgba(226, 232, 240, 0.45)', ring: '#f8fafc' }
    };
    const t = themes[theme] || themes.nebula;

    if (!bannerDrawn) {
      const cardGrad = ctx.createLinearGradient(cardX, cardY, cardX + cardW, cardY + cardH);
      cardGrad.addColorStop(0, t.c1);
      cardGrad.addColorStop(0.55, t.c2);
      cardGrad.addColorStop(1, t.c3);
      ctx.fillStyle = cardGrad;
      ctx.fillRect(cardX, cardY, cardW, cardH);
    }
    ctx.restore();

    // توهج خفيف حول البطاقة بدون إطار حاد
    ctx.save();
    ctx.shadowColor = t.glow;
    ctx.shadowBlur = 24;
    ctx.strokeStyle = t.stroke;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.roundRect(cardX, cardY, cardW, cardH, cardR);
    ctx.stroke();
    ctx.restore();

    // نجوم سدمية خفيفة داخل البطاقة
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(cardX, cardY, cardW, cardH, cardR);
    ctx.clip();
    const stars = [[110,130,1.5],[160,220,1],[210,145,1.2],[420,135,1.5],[470,210,1.2],[500,150,1],[380,235,1.3],[140,185,1]];
    for (const [sx, sy, sr] of stars) {
      ctx.fillStyle = 'rgba(226, 232, 240, 0.45)';
      ctx.beginPath();
      ctx.arc(sx, sy, sr, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();

    const centerX = width / 2;
    const avatarX = isGold ? 135 : (isSilver ? width - 135 : centerX);
    const avatarY = isGold ? height / 2 : (isSilver ? height / 2 : 100);
    const avatarRadius = isGold ? 58 : (isSilver ? 54 : 68);

    try {
      const avatarURL = member.user.displayAvatarURL({ extension: 'png', size: 256 });
      const avatar = await loadImage(avatarURL);

      ctx.save();
      ctx.beginPath();
      ctx.arc(avatarX, avatarY, avatarRadius, 0, Math.PI * 2, true);
      ctx.closePath();
      ctx.clip();
      ctx.drawImage(avatar, avatarX - avatarRadius, avatarY - avatarRadius, avatarRadius * 2, avatarRadius * 2);
      ctx.restore();

      ctx.strokeStyle = t.ring;
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.arc(avatarX, avatarY, avatarRadius, 0, Math.PI * 2);
      ctx.stroke();
    } catch {}

    const tag = member.user.username;
    const displayTag = tag.length > 20 ? tag.substring(0, 18) + '...' : tag;

    if (isGold) {
      ctx.textAlign = 'left';
      ctx.fillStyle = '#fbbf24';
      ctx.font = 'bold 15px sans-serif';
      ctx.fillText('WELCOME TO THE SERVER', 225, 118);
      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold 30px sans-serif';
      ctx.fillText(displayTag, 225, 158);
      ctx.fillStyle = '#fde68a';
      ctx.font = 'bold 16px sans-serif';
      ctx.fillText(`Member #${member.guild.memberCount}`, 225, 192);
    } else if (isSilver) {
      ctx.textAlign = 'left';
      ctx.fillStyle = '#e2e8f0';
      ctx.fillRect(90, 108, 4, 84);
      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold 28px sans-serif';
      ctx.fillText(displayTag, 110, 145);
      ctx.fillStyle = '#94a3b8';
      ctx.font = 'bold 16px sans-serif';
      ctx.fillText(`Member #${member.guild.memberCount}`, 110, 178);
    } else {
      ctx.textAlign = 'center';
      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold 28px sans-serif';
      ctx.fillText(displayTag, centerX, 210);
      ctx.fillStyle = '#c4b5fd';
      ctx.font = 'bold 16px sans-serif';
      ctx.fillText(`Member #${member.guild.memberCount}`, centerX, 242);
    }

    return canvas.toBuffer('image/png');
  },

  /**
   * إنشاء بطاقة المستوى (Rank Card)
   */
  async createRankCard(member, xpData) {
    const width = 800;
    const height = 240;
    const canvas = createCanvas(width, height);
    const ctx = canvas.getContext('2d');

    ctx.fillStyle = '#0b0f19';
    ctx.fillRect(0, 0, width, height);

    ctx.fillStyle = '#111827';
    ctx.roundRect(20, 20, width - 40, height - 40, 20);
    ctx.fill();

    const avatarX = 60;
    const avatarY = 60;
    const avatarRadius = 60;

    try {
      const avatarURL = member.user.displayAvatarURL({ extension: 'png', size: 256 });
      const avatar = await loadImage(avatarURL);

      ctx.save();
      ctx.beginPath();
      ctx.arc(avatarX + avatarRadius, avatarY + avatarRadius, avatarRadius, 0, Math.PI * 2, true);
      ctx.closePath();
      ctx.clip();
      ctx.drawImage(avatar, avatarX, avatarY, avatarRadius * 2, avatarRadius * 2);
      ctx.restore();

      ctx.strokeStyle = '#6366f1';
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.arc(avatarX + avatarRadius, avatarY + avatarRadius, avatarRadius, 0, Math.PI * 2);
      ctx.stroke();
    } catch {}

    const textStartX = 210;

    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 28px sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText(member.user.username, textStartX, 80);

    ctx.font = 'bold 20px sans-serif';
    ctx.fillStyle = '#6366f1';
    ctx.textAlign = 'right';
    ctx.fillText(`RANK #${numFmt.format(xpData.rank || 1)}`, width - 60, 80);
    ctx.fillText(`LEVEL ${numFmt.format(xpData.level || 0)}`, width - 200, 80);

    // الخبرة المخزنة هي التقدم داخل اللفل الحالي، والمطلوب = لفل * 150 + 100 (نفس معادلة addXp)
    const currentLevel = xpData.level || 1;
    const neededXp = Math.max(1, Math.floor(currentLevel * 150 + 100));
    const progressXp = Math.max(0, xpData.xp || 0);
    const progressPercent = Math.min(1, progressXp / neededXp);

    const barX = textStartX;
    const barY = 135;
    const barWidth = width - textStartX - 60;
    const barHeight = 24;

    ctx.fillStyle = '#1f2937';
    ctx.beginPath();
    ctx.roundRect(barX, barY, barWidth, barHeight, 12);
    ctx.fill();

    const fillGradient = ctx.createLinearGradient(barX, barY, barX + barWidth, barY);
    fillGradient.addColorStop(0, '#4f46e5');
    fillGradient.addColorStop(1, '#06b6d4');
    ctx.fillStyle = fillGradient;
    ctx.beginPath();
    ctx.roundRect(barX, barY, barWidth * progressPercent, barHeight, 12);
    ctx.fill();

    ctx.fillStyle = '#9ca3af';
    ctx.font = '16px sans-serif';
    ctx.textAlign = 'right';
    ctx.fillText(`${numFmt.format(xpData.xp || 0)} / ${numFmt.format(neededXp)} XP`, width - 60, 125);

    return canvas.toBuffer('image/png');
  },

/**
   * بطاقة البروفايل - تصميم جديد (لوحة زجاجية فوق الخلفية)
   */
  async createProfileCard(member, userData = {}, rankData = {}) {
    const W = 920;
    const H = 380;
    const S = 2; // دقة الرسم: 2 = حواف أنعم (لو صار بطيء خلها 1.5)
    const canvas = createCanvas(W * S, H * S);
    const ctx = canvas.getContext('2d');
    ctx.scale(S, S);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';

    // ───────── 1) تحميل الخلفية (نفس منطقك السابق بدون تغيير) ─────────
    let rawWallpaper = userData.wallpaper_url || '';
    if (!rawWallpaper) {
      try {
        const _dbMod = require('../database');
        const _db = _dbMod.db || _dbMod;
        const pRow = _db.prepare('SELECT wallpaper_url FROM user_profiles WHERE user_id = ?').get(member.id)
          || _db.prepare('SELECT wallpaper_url FROM users WHERE user_id = ?').get(member.id);
        if (pRow && pRow.wallpaper_url) rawWallpaper = pRow.wallpaper_url;
      } catch {}
    }
    const wallpaperUrl = (rawWallpaper.startsWith('https://images.unsplash.com/') || isSafeExternalUrl(rawWallpaper))
      ? rawWallpaper
      : '';

    let localBgBuffer = null;
    try {
      const _wpPath = rawWallpaper.startsWith('/') ? rawWallpaper : new URL(rawWallpaper).pathname;
      if (_wpPath.startsWith('/backgrounds/')) {
        const _base = path.basename(decodeURIComponent(_wpPath));
        if (/^[A-Za-z0-9._-]+$/.test(_base) && !_base.includes('..')) {
          localBgBuffer = fs.readFileSync(path.join(__dirname, '..', 'dashboard', 'public', 'backgrounds', _base));
        }
      }
    } catch {}

    // ───────── 2) أدوات مساعدة ─────────
    const truncate = (text, maxW) => {
      if (ctx.measureText(text).width <= maxW) return text;
      const chars = Array.from(text);
      while (chars.length > 1 && ctx.measureText(chars.join('') + '…').width > maxW) chars.pop();
      return chars.join('') + '…';
    };
    const fitFont = (text, maxW, size, min) => {
      let s = size;
      ctx.font = `bold ${s}px sans-serif`;
      while (s > min && ctx.measureText(text).width > maxW) {
        s -= 1;
        ctx.font = `bold ${s}px sans-serif`;
      }
      return s;
    };
    const drawCoin = (cx, cy, r) => {
      ctx.save();
      const g = ctx.createRadialGradient(cx - r * 0.3, cy - r * 0.3, 1, cx, cy, r);
      g.addColorStop(0, '#FFE259');
      g.addColorStop(1, '#F59E0B');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#B45309';
      ctx.lineWidth = 1.2;
      ctx.stroke();
      ctx.strokeStyle = 'rgba(255,255,255,0.55)';
      ctx.lineWidth = 0.9;
      ctx.beginPath();
      ctx.arc(cx, cy, r * 0.68, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillStyle = '#78350F';
      ctx.font = `bold ${Math.round(r * 1.1)}px sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('G', cx, cy + 0.5);
      ctx.restore();
    };

    // ───────── 3) الخلفية ─────────
    const R = 28;
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(0, 0, W, H, R);
    ctx.clip();

    ctx.fillStyle = '#07070f';
    ctx.fillRect(0, 0, W, H);

    let bgDrawn = false;
    try {
      let bgImg = null;
      if (localBgBuffer) {
        bgImg = await loadImage(localBgBuffer);
      } else if (wallpaperUrl) {
        const fetchUrl = (wallpaperUrl.includes('images.unsplash.com') && !wallpaperUrl.includes('fm='))
          ? `${wallpaperUrl}${wallpaperUrl.includes('?') ? '&' : '?'}fm=jpg`
          : wallpaperUrl;
        const res = await fetch(fetchUrl, { headers: { 'User-Agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(8000) });
        if (!res.ok) throw new Error('HTTP ' + res.status);
        bgImg = await loadImage(Buffer.from(await res.arrayBuffer()));
      }
      if (bgImg) {
        const sc = Math.max(W / bgImg.width, H / bgImg.height);
        const dw = bgImg.width * sc;
        const dh = bgImg.height * sc;
        ctx.drawImage(bgImg, (W - dw) / 2, (H - dh) / 2, dw, dh);
        bgDrawn = true;
      }
    } catch (e) {
      if (wallpaperUrl || localBgBuffer) console.error('[PROFILE-CARD] Wallpaper load failed:', wallpaperUrl || rawWallpaper, e.message);
    }

    if (!bgDrawn) {
      const g = ctx.createLinearGradient(0, 0, W, H);
      g.addColorStop(0, '#0b0a1a');
      g.addColorStop(0.55, '#241552');
      g.addColorStop(1, '#1e1b4b');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, W, H);
      const rg = ctx.createRadialGradient(W * 0.82, H * 0.1, 10, W * 0.82, H * 0.1, 380);
      rg.addColorStop(0, 'rgba(139, 92, 246, 0.35)');
      rg.addColorStop(1, 'rgba(139, 92, 246, 0)');
      ctx.fillStyle = rg;
      ctx.fillRect(0, 0, W, H);
    }

    // طبقات تغميق: أفقية (اليسار أغمق حيث النص) + عمودية خفيفة
    const shade = ctx.createLinearGradient(0, 0, W, 0);
    shade.addColorStop(0, 'rgba(5, 5, 12, 0.80)');
    shade.addColorStop(1, 'rgba(5, 5, 12, 0.50)');
    ctx.fillStyle = shade;
    ctx.fillRect(0, 0, W, H);
    const vShade = ctx.createLinearGradient(0, 0, 0, H);
    vShade.addColorStop(0, 'rgba(5, 5, 12, 0)');
    vShade.addColorStop(1, 'rgba(5, 5, 12, 0.55)');
    ctx.fillStyle = vShade;
    ctx.fillRect(0, 0, W, H);

    // ───────── 4) اللوحة الزجاجية ─────────
    const PX = 20, PY = 20, PW = W - 40, PH = H - 40;
    ctx.fillStyle = 'rgba(10, 10, 22, 0.58)';
    ctx.beginPath();
    ctx.roundRect(PX, PY, PW, PH, 22);
    ctx.fill();
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.12)';
    ctx.lineWidth = 1.2;
    ctx.stroke();

    // ───────── 5) الأفاتار ─────────
    const aR = 64, aCx = 122, aCy = 128;

    const glow = ctx.createRadialGradient(aCx, aCy, aR * 0.6, aCx, aCy, aR + 42);
    glow.addColorStop(0, 'rgba(139, 92, 246, 0.50)');
    glow.addColorStop(1, 'rgba(139, 92, 246, 0)');
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(aCx, aCy, aR + 42, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#0b0b16';
    ctx.beginPath();
    ctx.arc(aCx, aCy, aR + 6, 0, Math.PI * 2);
    ctx.fill();

    ctx.save();
    try {
      const avatar = await loadImage(member.user.displayAvatarURL({ extension: 'png', size: 256 }));
      ctx.beginPath();
      ctx.arc(aCx, aCy, aR, 0, Math.PI * 2);
      ctx.closePath();
      ctx.clip();
      ctx.drawImage(avatar, aCx - aR, aCy - aR, aR * 2, aR * 2);
    } catch {
      ctx.fillStyle = '#1f2937';
      ctx.beginPath();
      ctx.arc(aCx, aCy, aR, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();

    const ring = ctx.createLinearGradient(aCx - aR, aCy - aR, aCx + aR, aCy + aR);
    ring.addColorStop(0, '#c4b5fd');
    ring.addColorStop(0.5, '#8b5cf6');
    ring.addColorStop(1, '#38bdf8');
    ctx.strokeStyle = ring;
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.arc(aCx, aCy, aR + 3, 0, Math.PI * 2);
    ctx.stroke();

    // كبسولة المستوى
    const pillY = aCy + aR + 28;
    const lvlGrad = ctx.createLinearGradient(aCx - 46, 0, aCx + 46, 0);
    lvlGrad.addColorStop(0, '#7c3aed');
    lvlGrad.addColorStop(1, '#4f46e5');
    ctx.fillStyle = lvlGrad;
    ctx.beginPath();
    ctx.roundRect(aCx - 46, pillY - 14, 92, 28, 14);
    ctx.fill();
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.35)';
    ctx.lineWidth = 1.2;
    ctx.stroke();
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 14px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    ctx.fillText(`LVL ${numFmt.format(rankData.level || 1)}`, aCx, pillY + 5);

    // ───────── 6) الاسم والشارات ─────────
    const x0 = 220;
    const username = member.user.username;

    const mb = userData.badges || {};
    const badgeList = [
      { type: 'crown',   on: Boolean(mb.owner   ?? (member.guild?.ownerId === member.id)) },
      { type: 'shield',  on: Boolean(mb.admin   ?? (member.permissions?.has('Administrator') || member.permissions?.has('ManageGuild'))) },
      { type: 'bolt',    on: Boolean(mb.booster ?? Boolean(member.premiumSince)) },
      { type: 'star',    on: Boolean(mb.active  ?? ((rankData.level || 1) >= 5 || (userData.streak || 0) >= 3)) },
      { type: 'diamond', on: Boolean(mb.vip     ?? ((userData.coins || 0) >= 10000 || (rankData.level || 1) >= 15)) }
    ].filter(b => b.on);

    // نعرض الشارات اللي يملكها العضو فقط، من اليمين لليسار
    badgeList.forEach((b, i) => {
      drawEmblemBadge(ctx, W - 52 - 17 - i * 40, 84, 16, b.type, true);
    });

    const nameMaxW = W - 52 - x0 - badgeList.length * 40 - 16;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 40px sans-serif';
    ctx.fillText(truncate(username, nameMaxW), x0, 100);

    ctx.fillStyle = '#9aa3b8';
    ctx.font = 'bold 15px sans-serif';
    ctx.fillText(`@${username} • Nebula MEMBER`, x0, 128);

    // ───────── 7) صناديق الإحصائيات ─────────
    const coinsAmount = Number(userData.coins ?? userData.credits ?? 0);
    const coinText = userData.hideBalance
      ? 'مخفي'
      : (coinsAmount >= 999999999999999 ? 'UNLIMITED' : numFmt.format(coinsAmount));
    const repAmount = Number(userData.reputation ?? userData.rep ?? 0);

    const stats = [
      { label: 'GOLD COINS', val: coinText, color: '#fbbf24', coin: !userData.hideBalance },
      { label: 'RANK', val: `#${numFmt.format(rankData.rank || 1)}`, color: '#34d399' },
      { label: 'REPUTATION', val: `+${numFmt.format(repAmount)}`, color: '#c084fc' }
    ];

    const sY = 160, sH = 88, gap = 14;
    const sW = (W - 52 - x0 - gap * 2) / 3;

    stats.forEach((s, i) => {
      const bx = x0 + i * (sW + gap);

      ctx.fillStyle = 'rgba(255, 255, 255, 0.06)';
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.10)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.roundRect(bx, sY, sW, sH, 16);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = s.color;
      ctx.beginPath();
      ctx.roundRect(bx + 9, sY + 16, 4, sH - 32, 2);
      ctx.fill();

      ctx.textAlign = 'left';
      ctx.textBaseline = 'alphabetic';
      ctx.fillStyle = '#94a3b8';
      ctx.font = 'bold 12px sans-serif';
      ctx.fillText(s.label, bx + 24, sY + 30);

      const maxValW = sW - 24 - 14 - (s.coin ? 30 : 0);
      fitFont(s.val, maxValW, 30, 16);
      ctx.fillStyle = s.color;
      ctx.fillText(s.val, bx + 24, sY + 68);

      if (s.coin) {
        const tw = ctx.measureText(s.val).width;
        drawCoin(bx + 24 + tw + 18, sY + 58, 11);
      }
    });

    // ───────── 8) شريط الـ XP ─────────
    const level = rankData.level || 1;
    const neededXp = Math.max(1, Math.floor(level * 150 + 100));
    const progressXp = Math.max(0, rankData.xp || 0);
    const pct = Math.min(1, progressXp / neededXp);

    const bX = 52, bW = W - 104, bH = 24, bY = 304;

    ctx.textBaseline = 'alphabetic';
    ctx.textAlign = 'left';
    ctx.fillStyle = '#e5e7eb';
    ctx.font = 'bold 15px sans-serif';
    ctx.fillText(`XP  ${numFmt.format(progressXp)} / ${numFmt.format(neededXp)}`, bX, 292);
    ctx.textAlign = 'right';
    ctx.fillStyle = '#c4b5fd';
    ctx.fillText(`${Math.round(pct * 100)}%`, bX + bW, 292);

    ctx.fillStyle = 'rgba(255, 255, 255, 0.08)';
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.10)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.roundRect(bX, bY, bW, bH, bH / 2);
    ctx.fill();
    ctx.stroke();

    if (pct > 0) {
      const fillW = Math.max(bH, bW * pct);
      const fg = ctx.createLinearGradient(bX, 0, bX + bW, 0);
      fg.addColorStop(0, '#8b5cf6');
      fg.addColorStop(0.6, '#6366f1');
      fg.addColorStop(1, '#38bdf8');
      ctx.save();
      ctx.shadowColor = 'rgba(99, 102, 241, 0.7)';
      ctx.shadowBlur = 14 * S; // الظل لا يتأثر بالـ scale
      ctx.fillStyle = fg;
      ctx.beginPath();
      ctx.roundRect(bX, bY, fillW, bH, bH / 2);
      ctx.fill();
      ctx.restore();

      ctx.fillStyle = 'rgba(255, 255, 255, 0.22)';
      ctx.beginPath();
      ctx.roundRect(bX + 3, bY + 3, Math.max(0, fillW - 6), bH / 2 - 3, 6);
      ctx.fill();
    }

    // ───────── 9) الإطار الخارجي ─────────
    ctx.restore();
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.16)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.roundRect(0, 0, W, H, R);
    ctx.stroke();

    return canvas.toBuffer('image/png');
  },

  /**
   * إنشاء بطاقة لعبة أسرع كتابة (Fast Type Card)
   */
  async createFastTypeCard(word, seconds = 20) {
    const width = 800;
    const height = 260;
    const canvas = createCanvas(width, height);
    const ctx = canvas.getContext('2d');

    // 1. خلفية زجاجية متدرجة فخمة
    const bgGrad = ctx.createLinearGradient(0, 0, width, height);
    bgGrad.addColorStop(0, '#0a0a14');
    bgGrad.addColorStop(0.5, '#18122B');
    bgGrad.addColorStop(1, '#0a0a14');
    ctx.fillStyle = bgGrad;
    ctx.beginPath();
    ctx.roundRect(0, 0, width, height, 20);
    ctx.fill();

    // 2. إطار نيون أرجواني متوهج
    ctx.strokeStyle = '#9333ea';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.roundRect(0, 0, width, height, 20);
    ctx.stroke();

    // 3. توهج خلف الكلمة
    const glowGrad = ctx.createRadialGradient(width / 2, height / 2 + 10, 10, width / 2, height / 2 + 10, 260);
    glowGrad.addColorStop(0, 'rgba(147, 51, 234, 0.35)');
    glowGrad.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = glowGrad;
    ctx.fillRect(0, 0, width, height);

    // 4. العنوان العلوي
    ctx.textAlign = 'center';
    ctx.fillStyle = '#c084fc';
    ctx.font = 'bold 20px sans-serif';
    ctx.fillText('⚡ تحدي أسرع كتابة | FAST TYPE ⚡', width / 2, 45);

    // 5. صندوق الكلمة النيون
    const boxW = 600;
    const boxH = 90;
    const boxX = (width - boxW) / 2;
    const boxY = 70;

    ctx.fillStyle = 'rgba(255, 255, 255, 0.04)';
    ctx.strokeStyle = 'rgba(192, 132, 252, 0.4)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.roundRect(boxX, boxY, boxW, boxH, 16);
    ctx.fill();
    ctx.stroke();

    // 6. نص الكلمة داخل الصندوق
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 36px sans-serif';
    ctx.fillText(word, width / 2, boxY + 58);

    // 7. التذييل
    ctx.fillStyle = '#34d399';
    ctx.font = 'bold 15px sans-serif';
    ctx.fillText(`⏱️ لديك ${seconds} ثانية — اكتب الكلمة في الشات الآن لتفوز بالجوائز!`, width / 2, 205);

    return canvas.toBuffer('image/png');
  },

  /**
   * إنشاء بطاقة سؤال وجواب (Trivia Card)
   */
  async createTriviaCard(question, seconds = 20) {
    const width = 800;
    const height = 280;
    const canvas = createCanvas(width, height);
    const ctx = canvas.getContext('2d');

    // خلفية
    const bgGrad = ctx.createLinearGradient(0, 0, width, height);
    bgGrad.addColorStop(0, '#0c0e17');
    bgGrad.addColorStop(0.5, '#1e1633');
    bgGrad.addColorStop(1, '#0c0e17');
    ctx.fillStyle = bgGrad;
    ctx.roundRect(0, 0, width, height, 24);
    ctx.fill();

    // إطار نيون
    ctx.strokeStyle = 'rgba(99, 102, 241, 0.4)';
    ctx.lineWidth = 3;
    ctx.roundRect(0, 0, width, height, 24);
    ctx.stroke();

    // عنوان
    ctx.textAlign = 'center';
    ctx.fillStyle = '#818cf8';
    ctx.font = 'bold 22px MainFontBold, sans-serif';
    ctx.fillText('❓ سؤال وجواب | TRIVIA QUIZ', width / 2, 55);

    // صندوق السؤال
    const boxW = 680;
    const boxH = 90;
    const boxX = (width - boxW) / 2;
    const boxY = 85;

    ctx.fillStyle = 'rgba(255, 255, 255, 0.05)';
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.15)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.roundRect(boxX, boxY, boxW, boxH, 20);
    ctx.fill();
    ctx.stroke();

    // نص السؤال
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 26px MainFontBold, sans-serif';
    ctx.fillText(question, width / 2, boxY + 54);

    // الإرشادات
    ctx.fillStyle = '#34d399';
    ctx.font = 'bold 15px MainFont, sans-serif';
    ctx.fillText(`⏱️ اضغط على زر الإجابة الصحيحة بالأسفل خلال ${seconds} ثانية`, width / 2, 225);

    return canvas.toBuffer('image/png');
  }
};

module.exports = canvasUtil;
