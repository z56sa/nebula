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
const _shopBadgeImgCache = new Map();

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
   * بطاقة البروفايل - تصميم داكن بحلقة XP حول الأفاتار وصف إحصائيات عربي
   */
  async createProfileCard(member, userData = {}, rankData = {}) {
    const W = 1000;
    const H = 410;
    const S = 2; // دقة الرسم: 2 = حواف أنعم (لو صار بطيء خلها 1.5)
    const CURRENCY = 'GOLD'; // اسم العملة الظاهر بجانب الرصيد
    const canvas = createCanvas(W * S, H * S);
    const ctx = canvas.getContext('2d');
    ctx.scale(S, S);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';

    // ───────── 1) تحميل الخلفية (نفس منطقك السابق) ─────────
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

    // ───────── 3) الخلفية ─────────
    const R = 34;
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(0, 0, W, H, R);
    ctx.clip();

    ctx.fillStyle = '#0b0710';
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
      // خلفية افتراضية: عنابي داكن مع موجات نحاسية خفيفة
      const g = ctx.createLinearGradient(0, 0, W, H);
      g.addColorStop(0, '#0d0710');
      g.addColorStop(1, '#1a0a14');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, W, H);
      const rg = ctx.createRadialGradient(W * 0.8, H * 0.45, 10, W * 0.8, H * 0.45, 460);
      rg.addColorStop(0, 'rgba(130, 40, 65, 0.38)');
      rg.addColorStop(1, 'rgba(130, 40, 65, 0)');
      ctx.fillStyle = rg;
      ctx.fillRect(0, 0, W, H);
      const wave = (y0, amp, alpha, lw) => {
        ctx.strokeStyle = `rgba(214, 120, 110, ${alpha})`;
        ctx.lineWidth = lw;
        ctx.beginPath();
        ctx.moveTo(-20, y0);
        ctx.bezierCurveTo(W * 0.3, y0 - amp, W * 0.55, y0 + amp, W + 20, y0 - amp * 0.6);
        ctx.stroke();
      };
      wave(250, 90, 0.14, 1.4);
      wave(270, 80, 0.10, 1);
      wave(290, 70, 0.07, 1);
      wave(230, 100, 0.08, 1);
    }

    // تغميق: اليسار أغمق (حيث النص) + طبقة سفلية خفيفة
    const shade = ctx.createLinearGradient(0, 0, W, 0);
    shade.addColorStop(0, 'rgba(7, 3, 11, 0.86)');
    shade.addColorStop(1, 'rgba(7, 3, 11, 0.58)');
    ctx.fillStyle = shade;
    ctx.fillRect(0, 0, W, H);
    const vShade = ctx.createLinearGradient(0, 0, 0, H);
    vShade.addColorStop(0, 'rgba(7, 3, 11, 0)');
    vShade.addColorStop(1, 'rgba(7, 3, 11, 0.40)');
    ctx.fillStyle = vShade;
    ctx.fillRect(0, 0, W, H);
    ctx.restore();

    // ───────── 4) الأفاتار وحلقة التقدم ─────────
    const lvl = Math.max(1, Number(rankData.level) || 1);
    const neededXp = lvl * 150 + 100; // نفس معادلة addXp
    const progressXp = Math.max(0, Number(rankData.xp) || 0);
    const pct = Math.min(1, progressXp / neededXp);

    const cx = 144, cy = 177, avR = 90, ringR = 106;

    const halo = ctx.createRadialGradient(cx, cy, ringR, cx, cy, ringR + 40);
    halo.addColorStop(0, 'rgba(240, 168, 106, 0.16)');
    halo.addColorStop(1, 'rgba(240, 168, 106, 0)');
    ctx.fillStyle = halo;
    ctx.beginPath();
    ctx.arc(cx, cy, ringR + 40, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = 'rgba(8, 4, 12, 0.80)';
    ctx.beginPath();
    ctx.arc(cx, cy, ringR + 5, 0, Math.PI * 2);
    ctx.fill();

    ctx.save();
    try {
      const avatar = await loadImage(member.user.displayAvatarURL({ extension: 'png', size: 256 }));
      ctx.beginPath();
      ctx.arc(cx, cy, avR, 0, Math.PI * 2);
      ctx.closePath();
      ctx.clip();
      ctx.drawImage(avatar, cx - avR, cy - avR, avR * 2, avR * 2);
    } catch {
      ctx.fillStyle = '#1f1424';
      ctx.beginPath();
      ctx.arc(cx, cy, avR, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();

    // مسار الحلقة ثم التقدم (يبدأ من الأعلى باتجاه عقارب الساعة)
    ctx.lineWidth = 11;
    ctx.lineCap = 'round';
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)';
    ctx.beginPath();
    ctx.arc(cx, cy, ringR, 0, Math.PI * 2);
    ctx.stroke();
    if (pct > 0) {
      const rg2 = ctx.createLinearGradient(cx - ringR, cy - ringR, cx + ringR, cy + ringR);
      rg2.addColorStop(0, '#f3b27a');
      rg2.addColorStop(1, '#d9854e');
      ctx.strokeStyle = rg2;
      ctx.beginPath();
      ctx.arc(cx, cy, ringR, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * pct);
      ctx.stroke();
    }
    ctx.lineCap = 'butt';

    // المستوى تحت الأفاتار
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = '#c2b5cc';
    ctx.font = 'bold 22px sans-serif';
    ctx.fillText('المستوى', cx, 334);
    fitFont(numFmt.format(lvl), 150, 56, 28);
    ctx.fillStyle = '#eba066';
    ctx.fillText(numFmt.format(lvl), cx, 382);

    // ───────── 5) الاسم والشارات ─────────
    const tx = 283;
    const rightEdge = W - 56;

    const mb = userData.badges || {};
    const badgeList = [
      { type: 'crown',   on: Boolean(mb.owner   ?? (member.guild?.ownerId === member.id)) },
      { type: 'shield',  on: Boolean(mb.admin   ?? (member.permissions?.has('Administrator') || member.permissions?.has('ManageGuild'))) },
      { type: 'bolt',    on: Boolean(mb.booster ?? Boolean(member.premiumSince)) },
      { type: 'star',    on: Boolean(mb.active  ?? ((rankData.level || 1) >= 5 || (userData.streak || 0) >= 3)) },
      { type: 'diamond', on: Boolean(mb.vip     ?? ((userData.coins || 0) >= 10000 || (rankData.level || 1) >= 15)) }
    ].filter(b => b.on);
    badgeList.forEach((b, i) => {
      drawEmblemBadge(ctx, rightEdge - 16 - i * 40, 72, 15, b.type, true);
    });

    const shopBadges = (Array.isArray(userData.shopBadges) ? userData.shopBadges : [])
      .map(v => String(v || ''))
      .filter(id => /^[a-z0-9_-]+$/.test(id))
      .slice(0, 3);
    for (let i = 0; i < shopBadges.length; i++) {
      const bid = shopBadges[i];
      let img = _shopBadgeImgCache.get(bid);
      if (img === undefined) {
        try { img = await loadImage(fs.readFileSync(path.join(__dirname, '..', 'dashboard', 'public', 'badges', bid + '.png'))); } catch { img = null; }
        _shopBadgeImgCache.set(bid, img);
      }
      if (!img) continue;
      const bx = rightEdge - 16 - (badgeList.length + i) * 40;
      ctx.save();
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(img, bx - 17, 72 - 17, 34, 34);
      ctx.restore();
    }

    const displayName = member.displayName || member.user.globalName || member.user.username;
    const nameMaxW = Math.max(60, rightEdge - tx - badgeList.length * 40 - shopBadges.length * 40 - 10);
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 46px sans-serif';
    ctx.fillText(truncate(displayName, nameMaxW), tx, 125);

    ctx.fillStyle = '#8f839b';
    ctx.font = '22px sans-serif';
    ctx.fillText(truncate(`@${member.user.username}`, 500), tx, 160);

    // ───────── 6) صف الإحصائيات ─────────
    const coinsAmount = Number(userData.coins ?? userData.credits ?? 0);
    const coinText = userData.hideBalance
      ? 'مخفي'
      : (coinsAmount >= 999999999999999 ? 'UNLIMITED' : `${numFmt.format(coinsAmount)} ${CURRENCY}`);
    const repAmount = Number(userData.reputation ?? userData.rep ?? 0);
    const rankText = rankData.rank ? `#${numFmt.format(rankData.rank)}` : '—';

    const cols = [
      { x: tx,       label: 'الترتيب', val: rankText,                    color: '#f4eefa', maxW: 160 },
      { x: tx + 180, label: 'السمعة',  val: numFmt.format(repAmount),    color: '#f4eefa', maxW: 160 },
      { x: tx + 360, label: 'الرصيد',  val: coinText,                    color: '#eba066', maxW: rightEdge - (tx + 360) }
    ];
    cols.forEach(c => {
      ctx.textAlign = 'left';
      ctx.textBaseline = 'alphabetic';
      ctx.fillStyle = '#a99bb5';
      ctx.font = '20px sans-serif';
      ctx.fillText(c.label, c.x, 246);
      fitFont(c.val, c.maxW, 40, 20);
      ctx.fillStyle = c.color;
      ctx.fillText(c.val, c.x, 290);
    });

    // ───────── 7) شريط الـ XP ─────────
    const bX = tx, bW = rightEdge - tx, bH = 14, bY = 326;

    ctx.textAlign = 'right';
    ctx.fillStyle = '#9a8fa6';
    ctx.font = '22px sans-serif';
    ctx.fillText(`${numFmt.format(progressXp)} / ${numFmt.format(neededXp)} XP`, bX + bW, 314);

    ctx.fillStyle = 'rgba(255, 255, 255, 0.12)';
    ctx.beginPath();
    ctx.roundRect(bX, bY, bW, bH, bH / 2);
    ctx.fill();

    if (pct > 0) {
      const fillW = Math.max(bH, bW * pct);
      const fg = ctx.createLinearGradient(bX, 0, bX + bW * Math.max(pct, 0.2), 0);
      fg.addColorStop(0, '#f3b27a');
      fg.addColorStop(1, '#d9854e');
      ctx.save();
      ctx.shadowColor = 'rgba(235, 160, 102, 0.55)';
      ctx.shadowBlur = 10 * S; // الظل لا يتأثر بالـ scale
      ctx.fillStyle = fg;
      ctx.beginPath();
      ctx.roundRect(bX, bY, fillW, bH, bH / 2);
      ctx.fill();
      ctx.restore();
    }

    // ───────── 8) الإطار الخارجي ─────────
    ctx.strokeStyle = 'rgba(150, 110, 190, 0.38)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.roundRect(1, 1, W - 2, H - 2, R);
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
