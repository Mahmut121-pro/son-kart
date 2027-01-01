// SON KART - kart çizimleri. Yalnızca canvas 2D; yazı tipi, görsel ya da ağ gerektirmez.
// Rakamlar ve logo, bu dosyadaki köşeli "neon tabela" harfleriyle çizilir; böylece her cihazda aynı görünür.
import { COLORS, COLOR_IDS, PARTY, isWild } from './defs.js';

export const CARD_RATIO = 1.5; // yükseklik / genişlik
const INK = '#0c0c11';
const BONE = '#f5ecd7';

// ---------------------------------------------------------------------------------------------
// Element sembolleri: 100x100 kutuda SVG yolu (evenodd). Arayüz aynı yolları inline SVG olarak kullanır.
const polar = (r, a) => `${(50 + Math.cos(a) * r).toFixed(1)} ${(50 + Math.sin(a) * r).toFixed(1)}`;
const SUN = 'M79 50A29 29 0 1 0 21 50A29 29 0 1 0 79 50Z' + Array.from({ length: 8 }, (_, i) => { const a = (i * Math.PI) / 4; return `M${polar(33, a - 0.33)}L${polar(51, a)}L${polar(33, a + 0.33)}Z`; }).join('');
// Her rengin akılda kalan bir işareti var: kırmızı ateş, sarı güneş, yeşil yaprak, mavi damla.
export const SYMBOL_PATHS = {
  alev: 'M50 2C57 20 81 33 84 60C86 82 70 98 50 98C30 98 14 82 16 60C18 46 27 39 29 25C38 30 42 37 43 44C49 34 53 19 50 2Z'
    + 'M52 52C55 62 65 66 65 77C65 86 59 91 50 91C41 91 35 86 35 77C35 69 41 66 42 59C45 61 48 64 49 67C52 62 53 57 52 52Z',
  gunes: SUN,
  yaprak: 'M92 7C95 58 72 90 36 89C30 89 25 87 21 84L10 96L4 90L15 78C3 42 34 7 92 7Z M25 81L73 32L68 27L20 76Z',
  damla: 'M50 2C61 26 85 43 85 66C85 85 69 98 50 98C31 98 15 85 15 66C15 43 39 26 50 2Z',
};
const symCache = {};
function symPath(sym) {
  return symCache[sym] || (symCache[sym] = new Path2D(SYMBOL_PATHS[sym]));
}
// Sembolü (cx, cy) merkezine, r yarıçaplı kutuya çizer.
export function drawSymbol(ctx, sym, cx, cy, r, fill, { outline = null, outlineWidth = 0, angle = 0 } = {}) {
  ctx.save();
  ctx.translate(cx, cy);
  if (angle) ctx.rotate(angle);
  ctx.scale(r / 50, r / 50);
  ctx.translate(-50, -50);
  const p = symPath(sym);
  if (outline) {
    ctx.lineJoin = 'round';
    ctx.lineWidth = outlineWidth * (50 / r);
    ctx.strokeStyle = outline;
    ctx.stroke(p);
  }
  ctx.fillStyle = fill;
  ctx.fill(p, 'evenodd');
  ctx.restore();
}

// ---------------------------------------------------------------------------------------------
// Köşeli harf seti: 7x10 ızgarada orta çizgiler, 2 birim kalınlık. s: çizgiler, c: kapalı çizgiler, k: sembol yuvası [x,y,r]
const GLYPHS = {
  0: { c: [[2.2, 1, 4.8, 1, 6, 2.2, 6, 7.8, 4.8, 9, 2.2, 9, 1, 7.8, 1, 2.2]], k: [3.5, 5, 1.42] },
  1: { s: [[1.1, 3.1, 3.9, 1, 3.9, 8.6], [1.2, 9, 6.6, 9]], k: [1.55, 6, 1.35] },
  2: { s: [[1, 3.5, 1, 2.2, 2.2, 1, 4.8, 1, 6, 2.2, 6, 4.1, 1.2, 8.5], [0.2, 9, 6.7, 9]], k: [2.95, 3.95, 1.05] },
  3: { s: [[0.7, 1, 4.8, 1, 6, 2.2, 6, 3.7, 4.8, 5, 6, 6.3, 6, 7.8, 4.8, 9, 0.7, 9], [3.2, 5, 5.2, 5]], k: [1.65, 5, 1.25] },
  4: { s: [[1, 0, 1, 6.2, 6.9, 6.2], [5, 3.5, 5, 10]], k: [5, 1.45, 1.55] },
  5: { s: [[6.4, 1, 1, 1, 1, 4.5, 4.8, 4.5, 6, 5.7, 6, 7.8, 4.8, 9, 0.6, 9]], k: [2.75, 6.8, 1.12] },
  6: { s: [[6, 1, 2.4, 1, 1, 2.4, 1, 7.8, 2.2, 9, 4.8, 9, 6, 7.8, 6, 5.6, 4.8, 4.4, 1.6, 4.4]], k: [3.5, 6.72, 1.15] },
  7: { s: [[0.4, 1, 6, 1, 6, 2.7, 3, 10]], k: [1.9, 4.6, 1.4] },
  8: { c: [[2.3, 1, 4.7, 1, 5.7, 2, 5.7, 3.6, 4.7, 4.7, 2.3, 4.7, 1.3, 3.6, 1.3, 2], [2.2, 4.7, 4.8, 4.7, 6, 5.9, 6, 7.8, 4.8, 9, 2.2, 9, 1, 7.8, 1, 5.9]], k: [3.5, 6.85, 1.12] },
  9: { s: [[5.4, 5.6, 2.2, 5.6, 1, 4.4, 1, 2.2, 2.2, 1, 4.8, 1, 6, 2.2, 6, 5.4, 3, 10]], k: [3.5, 3.3, 1.15] },
  '+': { s: [[3.5, 2.2, 3.5, 7.8], [0.7, 5, 6.3, 5]] },
  '!': { s: [[3.5, 0, 3.5, 6.5], [3.5, 8, 3.5, 10]], w: 3 },
  S: { s: [[6.3, 1, 2.2, 1, 1, 2.2, 1, 3.8, 2.2, 5, 4.8, 5, 6, 6.2, 6, 7.8, 4.8, 9, 0.7, 9]] },
  O: { c: [[2.2, 1, 4.8, 1, 6, 2.2, 6, 7.8, 4.8, 9, 2.2, 9, 1, 7.8, 1, 2.2]] },
  N: { s: [[1, 10, 1, 0], [1.2, 1.2, 5.8, 8.8], [6, 10, 6, 0]] },
  K: { s: [[1, 0, 1, 10], [6.2, 0.4, 2.2, 5, 6.2, 9.6]] },
  A: { s: [[1, 10, 1, 2.4, 2.4, 1, 4.6, 1, 6, 2.4, 6, 10], [1.5, 6.2, 5.5, 6.2]] },
  R: { s: [[1, 10, 1, 1, 4.8, 1, 6, 2.2, 6, 4.2, 4.8, 5.4, 1.5, 5.4], [3.5, 5.4, 6, 10]] },
  T: { s: [[0, 1, 7, 1], [3.5, 1, 3.5, 10]] },
};
function traceGlyph(ctx, g) {
  ctx.beginPath();
  for (const [list, closed] of [[g.s, false], [g.c, true]]) {
    for (const pts of list || []) {
      ctx.moveTo(pts[0], pts[1]);
      for (let i = 2; i < pts.length; i += 2) ctx.lineTo(pts[i], pts[i + 1]);
      if (closed) ctx.closePath();
    }
  }
}
// Tek harf: önce koyu kontur, sonra yana kayık derinlik, en üstte parlak yüz.
function drawGlyph(ctx, ch, cx, cy, height, { face, depth = null, outline = INK, outlineWidth = 1.1, shift = 0.55, slant = 0 }) {
  const g = GLYPHS[ch];
  const s = height / 10;
  ctx.save();
  ctx.translate(cx, cy);
  if (slant) ctx.transform(1, 0, -slant, 1, 0, 0);
  ctx.scale(s, s);
  ctx.translate(-3.5, -5);
  ctx.lineJoin = 'miter';
  ctx.miterLimit = 2.2;
  ctx.lineCap = 'butt';
  const stroke = (w, style, dx = 0, dy = 0) => {
    ctx.save();
    ctx.translate(dx, dy);
    traceGlyph(ctx, g);
    ctx.lineWidth = w;
    ctx.strokeStyle = style;
    ctx.stroke();
    ctx.restore();
  };
  if (outline) {
    ctx.save();
    ctx.lineCap = 'square';
    if (depth) stroke(2 + outlineWidth * 2, outline, shift, shift);
    stroke(2 + outlineWidth * 2, outline);
    ctx.restore();
  }
  if (depth) {
    stroke(2, depth, shift, shift);
    stroke(2, depth, shift / 2, shift / 2);
  }
  stroke(2, face);
  ctx.restore();
}
const advance = (ch) => (GLYPHS[ch]?.w ?? 7) + 1.6;
export function letteringWidth(text, height) {
  let w = -1.6;
  for (const ch of text) w += ch === ' ' ? 4 : advance(ch);
  return w * (height / 10);
}
// "SON KART!" gibi logo yazıları. Desteklenen harfler: S O N K A R T ! + ve rakamlar.
export function drawLettering(ctx, text, cx, cy, height, opts = {}) {
  const s = height / 10;
  let x = cx - letteringWidth(text, height) / 2;
  for (const ch of text) {
    if (ch === ' ') { x += 4 * s; continue; }
    const w = GLYPHS[ch]?.w ?? 7;
    drawGlyph(ctx, ch, x + (w / 2) * s, cy, height, { face: BONE, ...opts });
    x += (w + 1.6) * s;
  }
}

// ---------------------------------------------------------------------------------------------
const hex2 = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
function mix(a, b, t) {
  const A = hex2(a), B = hex2(b);
  return `rgb(${A.map((v, i) => Math.round(v + (B[i] - v) * t)).join(',')})`;
}
function alpha(h, a) { return `rgba(${hex2(h).join(',')},${a})`; }

// Kart silueti: dört köşesi de yuvarlak.
export const CARD_ROUND = 0.105;      // köşe yarıçapı / genişlik
export function traceCardShape(ctx, w, h, inset = 0) {
  rr(ctx, inset, inset, w - inset * 2, h - inset * 2, Math.max(w * CARD_ROUND - inset * 0.8, w * 0.02));
}

// --- Kart yazısı: kalın, yuvarlak uçlu, uzaktan okunan rakamlar. 60x100 kutuda orta çizgi, 21 birim kalınlık.
const DIGITS = {
  0: 'M30 11C47 11 49.500 31 49.500 50C49.500 69 47 89 30 89C13 89 10.500 69 10.500 50C10.500 31 13 11 30 11Z',
  1: 'M13 29L33 12L33 89M15 89L51 89',
  2: 'M11 31C12 4 49 4 49 31C49 50 25 64 11 89L51 89',
  3: 'M11 23C19 4 48 6 48 29C48 43 38 48 26 48C40 48 50 55 50 69C50 94 17 96 10 76',
  4: 'M38 90L38 12L10 65L54 65',
  5: 'M48 11L17 11L14 46C26 36 50 41 50 65C50 94 18 96 10 77',
  6: 'M43 12C25 16 10.500 40 10.500 64C10.500 97 50 97 50 66C50 39 18 38 11.500 62',
  7: 'M10 11L50 11C39 35 29 60 26 90',
  8: 'M30 10.500C51 10.500 51 46 30 48C9 46 9 10.500 30 10.500ZM30 48C55 50 55 89.500 30 89.500C5 89.500 5 50 30 48Z',
  9: 'M17 88C35 84 49.500 60 49.500 36C49.500 3 10 3 10 34C10 61 42 62 48.500 38',
  '+': 'M30 27L30 73M7 50L53 50',
};
const digitPath = {};
// text: rakam ve + işareti. height: rakam boyu. Önce koyu kalın kontur, sonra beyaz yüz.
function bigText(ctx, text, cx, cy, height, { face = '#fff', edge = '#14141a', edgeWidth = 7, drop = 4 } = {}) {
  const s = height / 100, adv = (ch) => (ch === '+' ? 58 : 62);
  let total = 0;
  for (const ch of text) total += adv(ch);
  ctx.save();
  ctx.translate(cx - (total * s) / 2, cy - height / 2);
  ctx.scale(s, s);
  ctx.lineJoin = 'round'; ctx.lineCap = 'round';
  for (const [style, width, dy] of [[edge, 21 + edgeWidth * 2, drop], [edge, 21 + edgeWidth * 2, 0], [face, 21, 0]]) {
    let x = 0;
    ctx.strokeStyle = style; ctx.lineWidth = width;
    for (const ch of text) {
      ctx.save(); ctx.translate(x + (adv(ch) - 60) / 2, dy);
      ctx.stroke(digitPath[ch] || (digitPath[ch] = new Path2D(DIGITS[ch])));
      ctx.restore();
      x += adv(ch);
    }
  }
  ctx.restore();
}
// Çizgi ikonlar: aynı kontur mantığı. draw(grow) 100x100 kutuda çizer, grow kontur payıdır.
function icon(ctx, cx, cy, size, { face = '#fff', edge = '#14141a', edgeWidth = 6, drop = 3 } = {}, draw) {
  const s = size / 100;
  ctx.save();
  ctx.translate(cx - size / 2, cy - size / 2); ctx.scale(s, s);
  ctx.lineJoin = 'round'; ctx.lineCap = 'round';
  for (const [style, grow, dy] of [[edge, edgeWidth, drop], [edge, edgeWidth, 0], [face, 0, 0]]) {
    ctx.save(); ctx.translate(0, dy); ctx.strokeStyle = style; ctx.fillStyle = style; draw(grow, style); ctx.restore();
  }
  ctx.restore();
}
const line = (ctx, w, grow, build) => { ctx.beginPath(); build(); ctx.lineWidth = w + grow * 2; ctx.stroke(); };
function head(ctx, x, y, a, s, grow) { // dolu ok ucu
  ctx.save(); ctx.translate(x, y); ctx.rotate(a);
  ctx.beginPath(); ctx.moveTo(s, 0); ctx.lineTo(-s * 0.55, -s * 0.95); ctx.lineTo(-s * 0.55, s * 0.95); ctx.closePath();
  ctx.fill(); if (grow) { ctx.lineWidth = grow * 2; ctx.stroke(); }
  ctx.restore();
}
const ICON = {
  // Atla: yasak işareti
  skip: (ctx) => (g) => {
    line(ctx, 15, g, () => ctx.arc(50, 50, 39, 0, Math.PI * 2));
    line(ctx, 15, g, () => { ctx.moveTo(23, 23); ctx.lineTo(77, 77); });
  },
  // Yön: birbirini kovalayan iki ok
  rev: (ctx) => (g) => {
    for (const k of [0, 1]) {
      ctx.save(); ctx.translate(50, 50); ctx.rotate(k * Math.PI); 
      line(ctx, 15, g, () => ctx.arc(0, 0, 35, Math.PI * 1.02, Math.PI * 1.72));
      head(ctx, Math.cos(Math.PI * 1.80) * 35, Math.sin(Math.PI * 1.80) * 35, Math.PI * 0.30, 22, g);
      ctx.restore();
    }
  },
  // El takası: iki kart, üstte sağa altta sola ok
  takas: (ctx) => (g, style) => {
    line(ctx, 11, g, () => { ctx.moveTo(16, 15); ctx.lineTo(66, 15); }); head(ctx, 76, 15, 0, 17, g);
    line(ctx, 11, g, () => { ctx.moveTo(84, 85); ctx.lineTo(34, 85); }); head(ctx, 24, 85, Math.PI, 17, g);
    for (const x of [18, 54]) { rr(ctx, x, 32, 28, 36, 5); ctx.fill(); if (g) { ctx.lineWidth = g * 2; ctx.stroke(); } }
  },
  // Temizlik: süpürge
  temizlik: (ctx) => (g) => {
    line(ctx, 10, g, () => { ctx.moveTo(88, 8); ctx.lineTo(56, 46); });
    ctx.beginPath(); ctx.moveTo(42, 38); ctx.lineTo(68, 60); ctx.bezierCurveTo(60, 78, 44, 92, 22, 96); ctx.lineTo(4, 78); ctx.bezierCurveTo(20, 70, 32, 56, 42, 38); ctx.closePath();
    ctx.fill(); if (g) { ctx.lineWidth = g * 2; ctx.stroke(); }
  },
  // Bomba gövdesi (kıvılcımı ayrıca çizilir)
  bomba: (ctx) => (g) => {
    ctx.beginPath(); ctx.arc(44, 60, 35, 0, 7); ctx.fill(); if (g) { ctx.lineWidth = g * 2; ctx.stroke(); }
    ctx.save(); ctx.translate(66, 34); ctx.rotate(0.75); rr(ctx, -12, -11, 24, 16, 3); ctx.fill(); if (g) { ctx.lineWidth = g * 2; ctx.stroke(); } ctx.restore();
  },
};
function person(ctx, x, y, s, fill) { // herkes: küçük insan
  ctx.fillStyle = fill;
  ctx.beginPath(); ctx.arc(x, y - s * 0.55, s * 0.36, 0, 7); ctx.fill();
  ctx.beginPath(); ctx.moveTo(x - s * 0.62, y + s * 0.5); ctx.bezierCurveTo(x - s * 0.62, y - s * 0.35, x + s * 0.62, y - s * 0.35, x + s * 0.62, y + s * 0.5); ctx.closePath(); ctx.fill();
}
const LABEL_FONT = '"Segoe UI", "Roboto", "Avenir Next", system-ui, sans-serif';
// Kartın ne yaptığını söyleyen şerit
function caption(ctx, text, w, y, { fill = '#14141a', ink = '#fff' } = {}) {
  const H = w * 0.19, max = w * 0.74;
  let size = w * 0.15;
  ctx.save();
  ctx.font = `900 ${size}px ${LABEL_FONT}`;
  const tw = ctx.measureText(text).width;
  if (tw > max) { size *= max / tw; ctx.font = `900 ${size}px ${LABEL_FONT}`; }
  const bw = Math.max(w * 0.46, Math.min(tw, max) + w * 0.12);
  rr(ctx, w / 2 - bw / 2, y - H / 2, bw, H, H * 0.32);
  ctx.fillStyle = fill; ctx.fill();
  ctx.fillStyle = ink; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText(text, w / 2, y + size * 0.05);
  ctx.restore();
}
const CARD_TEXT = { skip: 'ATLA', rev: 'YÖN', '+2': '2 ÇEK', wild: 'RENK SEÇ', '+4': '4 ÇEK', herkes: 'HERKES ÇEK', bomba: 'BOMBA', takas: 'EL TAKASI', temizlik: 'TEMİZLİK' };

// Beyaz kenarlı kart, içinde tek renk dolu alan
function drawBase(ctx, w, h, top, bottom) {
  traceCardShape(ctx, w, h, 0);
  ctx.fillStyle = '#1b1b22'; ctx.fill();
  traceCardShape(ctx, w, h, w * 0.012);
  ctx.fillStyle = '#fbf8f1'; ctx.fill();
  traceCardShape(ctx, w, h, w * 0.062);
  const g = ctx.createLinearGradient(0, 0, 0, h);
  g.addColorStop(0, top); g.addColorStop(1, bottom);
  ctx.fillStyle = g; ctx.fill();
}

// ---------------------------------------------------------------------------------------------
// Maskot: sırıtan kemik kafa. Bir gözü yuvarlak, diğeri çentikli küçük bir kart. s: yarı genişlik.
export function drawMascot(ctx, cx, cy, s, { bone = BONE, ink = INK, glow = '#ff5a36', glow2 = '#b45cff', tooth = '#ffd23c' } = {}) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.scale(s / 80, s / 80);
  ctx.lineJoin = 'round';
  const head = () => {
    ctx.beginPath();
    ctx.moveTo(-74, -14);
    ctx.bezierCurveTo(-78, -62, -44, -88, 0, -88);
    ctx.bezierCurveTo(44, -88, 78, -62, 74, -14);
    ctx.lineTo(76, 12); ctx.lineTo(60, 32); ctx.lineTo(56, 62); ctx.lineTo(38, 80);
    ctx.lineTo(-38, 80); ctx.lineTo(-56, 62); ctx.lineTo(-60, 32); ctx.lineTo(-76, 12);
    ctx.closePath();
  };
  head();
  ctx.lineWidth = 16; ctx.strokeStyle = ink; ctx.stroke();
  const g = ctx.createLinearGradient(-30, -88, 30, 84);
  g.addColorStop(0, '#fffaf0'); g.addColorStop(0.55, bone); g.addColorStop(1, '#c9b793');
  ctx.fillStyle = g;
  ctx.fill();
  // çatlak
  ctx.beginPath();
  ctx.moveTo(24, -86); ctx.lineTo(16, -70); ctx.lineTo(30, -62); ctx.lineTo(20, -46);
  ctx.lineWidth = 4.5; ctx.strokeStyle = ink; ctx.lineJoin = 'miter'; ctx.stroke();
  // sol göz
  ctx.beginPath(); ctx.ellipse(-33, -14, 25, 27, 0.12, 0, Math.PI * 2);
  ctx.fillStyle = ink; ctx.fill();
  ctx.beginPath(); ctx.arc(-29, -11, 10.5, 0, Math.PI * 2);
  ctx.fillStyle = glow; ctx.fill();
  ctx.beginPath(); ctx.arc(-25.5, -15, 3.6, 0, Math.PI * 2);
  ctx.fillStyle = '#fff'; ctx.fill();
  // sağ göz: eğik mini kart
  ctx.save();
  ctx.translate(34, -13); ctx.rotate(0.24);
  ctx.translate(-20, -29);
  traceCardShape(ctx, 40, 58, 0); ctx.fillStyle = ink; ctx.fill();
  traceCardShape(ctx, 40, 58, 7); ctx.lineWidth = 3.6; ctx.strokeStyle = glow2; ctx.stroke();
  drawSymbol(ctx, 'damla', 20, 29, 10, glow2);
  ctx.restore();
  // burun
  ctx.beginPath(); ctx.moveTo(-1, 8); ctx.lineTo(8, 24); ctx.lineTo(1, 21); ctx.lineTo(-9, 25);
  ctx.closePath(); ctx.fillStyle = ink; ctx.fill();
  // sırıtış
  ctx.beginPath();
  ctx.moveTo(-58, 27); ctx.quadraticCurveTo(0, 50, 58, 24);
  ctx.quadraticCurveTo(48, 72, 2, 73); ctx.quadraticCurveTo(-46, 72, -58, 27);
  ctx.closePath();
  ctx.fillStyle = ink; ctx.fill();
  ctx.save(); ctx.clip();
  const teeth = [-47, -31, -15, 1, 17, 33, 47];
  teeth.forEach((x, i) => {
    if (i === 4) return; // eksik diş
    ctx.fillStyle = i === 2 ? tooth : '#fffaf0';
    ctx.fillRect(x - 7, 27, 13.5, 27 - Math.abs(x) * 0.16);
    if (i !== 5) { ctx.fillStyle = '#ece0c4'; ctx.fillRect(x - 6 + (i % 2), 61, 12, 20); }
  });
  ctx.restore();
  ctx.restore();
}

// ---------------------------------------------------------------------------------------------
function colorTiles(ctx, cx, cy, size, gap, symbols = true) { // jokerlerin dört renkli karesi
  const a = (size - gap) / 2;
  COLOR_IDS.forEach((c, i) => {
    const x = cx + (i % 2 ? gap / 2 : -gap / 2 - a), y = cy + (i > 1 ? gap / 2 : -gap / 2 - a), C = COLORS[c];
    rr(ctx, x, y, a, a, a * 0.2);
    ctx.fillStyle = C.hex; ctx.fill();
    if (symbols) drawSymbol(ctx, C.sym, x + a / 2, y + a / 2, a * 0.27, '#fff', { outline: C.dark, outlineWidth: a * 0.09 });
  });
}
function face(ctx, card, w, h, chosen) {
  const wild = isWild(card), cid = wild ? chosen : card.c, col = cid ? COLORS[cid] : null;
  const party = PARTY.includes(card.v), digit = /^\d$/.test(card.v), edge = col ? mix(col.dark, '#000000', 0.35) : '#0c0c11';
  const cx = w / 2, ink = { edge };
  drawBase(ctx, w, h, col ? mix(col.hex, '#ffffff', 0.10) : '#33333f', col ? mix(col.hex, col.dark, 0.22) : '#15151b');

  if (col) { // zemindeki dev işaret: renk körü bir oyuncu da rengi buradan tanır
    ctx.save();
    traceCardShape(ctx, w, h, w * 0.062); ctx.clip();
    if (party) { // parti kartları çapraz şeritlerinden belli olur
      ctx.fillStyle = mix(col.hex, '#ffffff', 0.24);
      for (let i = -3; i < 9; i++) { ctx.beginPath(); const x = i * w * 0.26; ctx.moveTo(x, h); ctx.lineTo(x + w * 0.11, h); ctx.lineTo(x + w * 0.11 + h * 0.5, 0); ctx.lineTo(x + h * 0.5, 0); ctx.fill(); }
    } else drawSymbol(ctx, col.sym, cx, h * 0.5, w * 0.47, mix(col.hex, col.dark, 0.36));
    ctx.restore();
  }

  if (digit) {
    bigText(ctx, card.v, w * 0.545, h * 0.525, w * 0.84, { ...ink, edgeWidth: 6, drop: 4 });
    if (card.v === '6' || card.v === '9') { // alt çizgi: ters dururken de karışmaz
      rr(ctx, w * 0.545 - w * 0.17, h * 0.525 + w * 0.487, w * 0.34, w * 0.07, w * 0.03); ctx.fillStyle = '#fff'; ctx.fill();
      ctx.lineWidth = w * 0.022; ctx.strokeStyle = edge; ctx.stroke();
    }
  } else {
    const cy = h * 0.5, label = wild && col ? col.label.toLocaleUpperCase('tr') : CARD_TEXT[card.v];
    if (card.v === 'skip' || card.v === 'rev') icon(ctx, cx, cy, w * 0.66, ink, ICON[card.v](ctx));
    else if (card.v === '+2') bigText(ctx, '+2', cx, cy, w * 0.62, { ...ink, edgeWidth: 7 });
    else if (card.v === '+4') { if (!col) colorTiles(ctx, cx, cy, w * 0.82, w * 0.03, false); bigText(ctx, '+4', cx, cy, w * 0.58, { ...ink, edgeWidth: 8 }); }
    else if (card.v === 'wild') {
      if (col) drawSymbol(ctx, col.sym, cx, cy, w * 0.3, '#fff', { outline: edge, outlineWidth: w * 0.07 });
      else colorTiles(ctx, cx, cy, w * 0.72, w * 0.035);
    } else if (card.v === 'herkes') {
      bigText(ctx, '+1', cx, cy - w * 0.07, w * 0.5, { ...ink, edgeWidth: 7 });
      for (const k of [-1, 0, 1]) { person(ctx, cx + k * w * 0.2, cy + w * 0.325, w * 0.13, edge); person(ctx, cx + k * w * 0.2, cy + w * 0.325, w * 0.1, '#fff'); }
    } else if (card.v === 'bomba') {
      icon(ctx, cx - w * 0.01, cy, w * 0.66, { face: '#26262f', edge: '#fff', edgeWidth: 6, drop: 0 }, ICON.bomba(ctx));
      const k = w * 0.66 / 100, X = (v) => cx - w * 0.34 + v * k, Y = (v) => cy - w * 0.33 + v * k;
      ctx.lineCap = 'round'; ctx.beginPath(); ctx.moveTo(X(72), Y(28)); ctx.quadraticCurveTo(X(80), Y(12), X(90), Y(16)); ctx.lineWidth = w * 0.035; ctx.strokeStyle = '#fff'; ctx.stroke();
      drawSymbol(ctx, 'gunes', X(93), Y(14), w * 0.095, '#ffe14d', { outline: edge, outlineWidth: w * 0.025 });
      bigText(ctx, '+3', X(43), Y(61), w * 0.25, { edgeWidth: 0, drop: 0 });
    } else icon(ctx, cx, cy, w * 0.68, ink, ICON[card.v](ctx));
    caption(ctx, label, w, h * 0.865, { fill: edge });
  }

  // Sol üstte değer ve renk işareti: yelpazede kartın yalnızca bu şeridi görünür. Rakamlarda sağ altta bir daha.
  corner(ctx, card, w, col, edge, digit);
  if (digit) {
    ctx.save();
    ctx.translate(w, h); ctx.rotate(Math.PI);
    bigText(ctx, card.v, w * 0.17, w * 0.19, w * 0.2, { edge, edgeWidth: 8, drop: 0 });
    if (card.v === '6' || card.v === '9') { ctx.fillStyle = '#fff'; ctx.fillRect(w * 0.115, w * 0.315, w * 0.11, w * 0.022); }
    ctx.restore();
  }
}

function corner(ctx, card, w, col, edge, digit) {
  const x = w * 0.195, y = w * 0.225, st = { edge, edgeWidth: 8, drop: 0 }, plus = { '+2': '+2', '+4': '+4', herkes: '+1' }[card.v];
  if (digit) {
    bigText(ctx, card.v, x - w * 0.01, y, w * 0.25, st);
    if (card.v === '6' || card.v === '9') { ctx.fillStyle = '#fff'; ctx.fillRect(x - w * 0.08, y + w * 0.152, w * 0.14, w * 0.026); }
  } else if (plus) bigText(ctx, plus, x + w * 0.02, y - w * 0.02, w * 0.2, st);
  else if (card.v === 'bomba') icon(ctx, x, y, w * 0.24, { face: '#26262f', edge: '#fff', edgeWidth: 9, drop: 0 }, ICON.bomba(ctx));
  else if (card.v === 'wild') { rr(ctx, x - w * 0.115, y - w * 0.115, w * 0.23, w * 0.23, w * 0.04); ctx.fillStyle = '#fff'; ctx.fill(); colorTiles(ctx, x, y, w * 0.19, w * 0.014, false); }
  else icon(ctx, x, y, w * 0.24, st, ICON[card.v](ctx));
  if (col) drawSymbol(ctx, col.sym, x - w * 0.01, y + w * (digit ? 0.265 : 0.215), w * 0.07, '#fff', { outline: edge, outlineWidth: w * 0.03 });
}

/** Kart yüzü. `color`: oynanmış jokerin seçilen rengi (jokerin kendi `c` alanı doluysa o da kabul edilir). */
export function drawCardFace(ctx, card, w, h, { color = null } = {}) {
  const chosen = COLORS[color] ? color : (isWild(card) && COLORS[card.c] ? card.c : null);
  ctx.save();
  if (Math.abs(h / w - CARD_RATIO) > 0.001) ctx.scale(1, h / (w * CARD_RATIO));
  face(ctx, card, w, w * CARD_RATIO, chosen);
  ctx.restore();
}

export function drawCardBack(ctx, w, h) {
  ctx.save();
  if (Math.abs(h / w - CARD_RATIO) > 0.001) ctx.scale(1, h / (w * CARD_RATIO));
  h = w * CARD_RATIO;
  drawBase(ctx, w, h, '#4b2a86', '#23123f');
  ctx.save();
  traceCardShape(ctx, w, h, w * 0.062);
  ctx.clip();
  // sivri ışınlar
  const cx = w / 2, cy = h / 2;
  for (let i = 0; i < 18; i++) {
    const a = (i / 18) * Math.PI * 2 + 0.09;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(a) * w * 0.2, cy + Math.sin(a) * w * 0.2);
    ctx.lineTo(cx + Math.cos(a - 0.07) * w, cy + Math.sin(a - 0.07) * w);
    ctx.lineTo(cx + Math.cos(a + 0.07) * w, cy + Math.sin(a + 0.07) * w);
    ctx.closePath();
    ctx.fillStyle = alpha(COLORS[COLOR_IDS[i % 4]].hex, 0.34);
    ctx.fill();
  }
  // kenar boyunca küçük semboller
  const rows = 9;
  for (let i = 0; i < rows; i++) {
    const y = h * 0.09 + (h * 0.82 * i) / (rows - 1);
    for (const [k, x] of [w * 0.135, w * 0.865].entries()) {
      if ((k === 1 && i === 0) || (k === 0 && i === rows - 1)) continue;
      const C = COLORS[COLOR_IDS[(i + k * 2) % 4]];
      drawSymbol(ctx, C.sym, x, y, w * 0.032, alpha(C.hex, 0.75));
    }
  }
  ctx.restore();
  ctx.save();
  ctx.shadowColor = 'rgba(180,92,255,0.8)';
  ctx.shadowBlur = w * 0.12;
  drawMascot(ctx, cx, cy, w * 0.285);
  ctx.restore();
  drawLettering(ctx, 'SON', cx, h * 0.2, w * 0.2, { depth: '#ff5a36', outlineWidth: 1 });
  drawLettering(ctx, 'KART', cx, h * 0.8, w * 0.2, { depth: '#b45cff', outlineWidth: 1 });
  ctx.restore();
}

// ---------------------------------------------------------------------------------------------
// Önbellek: anahtar kart görünümü + piksel genişliği. Kimlik (id) kullanılmaz, aynı görünüm tek tuvaldir.
const cache = new Map();
const CACHE_LIMIT = 260;
/**
 * @param {object|null} card  null ise kart arkası
 * @param {number} w  AYGIT pikseli cinsinden genişlik (CSS genişliği x devicePixelRatio)
 * @param {{color?:string|null}} [opts]
 * Dönen tuval paylaşımlıdır: üzerine çizme, DOM'a birden çok kez eklemek için `drawImage` ile kopyala.
 */
export function cardCanvas(card, w, { color = null } = {}) {
  const px = Math.max(24, Math.min(1024, Math.round(w / 2) * 2));
  const tint = card && isWild(card) ? (COLORS[color] ? color : COLORS[card.c] ? card.c : '') : '';
  const key = card ? `${isWild(card) ? '' : card.c}|${card.v}|${tint}|${px}` : `back|${px}`;
  let cv = cache.get(key);
  if (cv) { cache.delete(key); cache.set(key, cv); return cv; }
  cv = document.createElement('canvas');
  cv.width = px; cv.height = px * CARD_RATIO;
  const ctx = cv.getContext('2d');
  if (card) drawCardFace(ctx, card, cv.width, cv.height, { color: tint || null });
  else drawCardBack(ctx, cv.width, cv.height);
  cache.set(key, cv);
  if (cache.size > CACHE_LIMIT) cache.delete(cache.keys().next().value);
  return cv;
}

// ---------------------------------------------------------------------------------------------
// 2B kukla: karakter oluşturucu, isim etiketleri, tepki çarkı, puan tablosu ve WebGL'siz masa için.
// expr: null (kendi yüzü) | 'happy' | 'dead' | EMOTES içindeki tepkiler. pose: 'idle' | 'dance' | 'clap' | 'wave'
function rr(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}
function paint(ctx, fill, line = 3.2) {
  ctx.fillStyle = fill; ctx.fill();
  if (line) { ctx.lineWidth = line; ctx.strokeStyle = INK; ctx.stroke(); }
}
function limb(ctx, x1, y1, x2, y2, width, fill) {
  ctx.lineCap = 'round';
  ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2);
  ctx.lineWidth = width + 6; ctx.strokeStyle = INK; ctx.stroke();
  ctx.lineWidth = width; ctx.strokeStyle = fill; ctx.stroke();
}

function drawHat(ctx, kind, shirt, t) {
  // kafa: x 14..86, y 14..82 (tepe çizgisi y=14)
  ctx.lineJoin = 'round';
  if (kind === 'beanie') {
    ctx.beginPath(); ctx.moveTo(12, 31); ctx.bezierCurveTo(10, 4, 32, -4, 50, -4); ctx.bezierCurveTo(68, -4, 90, 4, 88, 31); ctx.closePath();
    paint(ctx, shirt === '#ff5a36' ? '#3cc8ff' : '#ff5a36');
    rr(ctx, 8, 23, 84, 13, 6); paint(ctx, BONE);
    ctx.beginPath(); ctx.arc(50, -8, 8.5, 0, 7); paint(ctx, BONE);
  } else if (kind === 'crown') {
    ctx.beginPath(); ctx.moveTo(18, 22); ctx.lineTo(13, -9); ctx.lineTo(32, 6); ctx.lineTo(50, -15); ctx.lineTo(68, 6); ctx.lineTo(87, -9); ctx.lineTo(82, 22); ctx.closePath();
    paint(ctx, '#ffd23c');
    [['#ff5a36', 32], ['#b45cff', 50], ['#3cc8ff', 68]].forEach(([c, x]) => { ctx.beginPath(); ctx.arc(x, 13, 3.8, 0, 7); paint(ctx, c, 2); });
  } else if (kind === 'cone') {
    ctx.beginPath(); ctx.moveTo(25, 21); ctx.lineTo(45, -26); ctx.lineTo(55, -26); ctx.lineTo(75, 21); ctx.closePath(); paint(ctx, '#ff7a2b');
    ctx.save(); ctx.clip(); ctx.fillStyle = '#fff7e8'; ctx.fillRect(10, -11, 80, 8); ctx.fillRect(10, 6, 80, 9); ctx.restore();
    ctx.lineWidth = 3.2; ctx.strokeStyle = INK; ctx.stroke();
    rr(ctx, 13, 17, 74, 8, 3); paint(ctx, '#ff7a2b');
  } else if (kind === 'horns') {
    for (const m of [1, -1]) {
      ctx.save(); ctx.translate(50, 0); ctx.scale(m, 1);
      ctx.beginPath(); ctx.moveTo(19, 19); ctx.quadraticCurveTo(28, 2, 24, -17); ctx.quadraticCurveTo(48, -6, 38, 24); ctx.closePath(); paint(ctx, '#d13a2c');
      ctx.restore();
    }
  } else if (kind === 'chef') {
    ctx.beginPath(); ctx.moveTo(24, 20); ctx.lineTo(21, -2); ctx.bezierCurveTo(4, -6, 9, -26, 27, -22); ctx.bezierCurveTo(35, -36, 65, -36, 73, -22); ctx.bezierCurveTo(91, -26, 96, -6, 79, -2); ctx.lineTo(76, 20); ctx.closePath();
    paint(ctx, '#fbf8f0');
    ctx.beginPath(); ctx.moveTo(40, 2); ctx.lineTo(41, -10); ctx.moveTo(59, 2); ctx.lineTo(58, -10); ctx.lineWidth = 2.4; ctx.strokeStyle = '#c9c1ae'; ctx.stroke();
    rr(ctx, 21, 9, 58, 12, 4); paint(ctx, '#fbf8f0');
  } else if (kind === 'propeller') {
    ctx.beginPath(); ctx.moveTo(16, 23); ctx.bezierCurveTo(17, 0, 34, -5, 50, -5); ctx.bezierCurveTo(66, -5, 83, 0, 84, 23); ctx.closePath(); paint(ctx, '#3cc8ff');
    ctx.save(); ctx.clip(); ctx.fillStyle = '#ffd23c'; ctx.beginPath(); ctx.moveTo(38, 24); ctx.quadraticCurveTo(40, 4, 50, -5); ctx.quadraticCurveTo(60, 4, 62, 24); ctx.fill(); ctx.restore();
    rr(ctx, 14, 18, 72, 8, 4); paint(ctx, '#b45cff');
    limb(ctx, 50, -6, 50, -13, 2.5, BONE);
    const s = Math.cos(t * 13);
    ctx.save(); ctx.translate(50, -15); ctx.scale(Math.abs(s) < 0.15 ? 0.15 : s, 1);
    ctx.beginPath(); ctx.ellipse(-14, 0, 14, 5, 0.12, 0, 7); paint(ctx, '#ff5a36', 2.6); ctx.beginPath(); ctx.ellipse(14, 0, 14, 5, -0.12, 0, 7); paint(ctx, '#ff5a36', 2.6);
    ctx.restore();
  } else if (kind === 'kedi') {
    for (const m of [1, -1]) {
      ctx.save(); ctx.translate(50, 0); ctx.scale(m, 1);
      ctx.beginPath(); ctx.moveTo(10, 15); ctx.lineTo(31, -21); ctx.lineTo(39, 26); ctx.closePath(); paint(ctx, '#3a3346');
      ctx.beginPath(); ctx.moveTo(18, 12); ctx.lineTo(29, -9); ctx.lineTo(34, 17); ctx.closePath(); paint(ctx, '#ff9fb0', 0);
      ctx.restore();
    }
    ctx.beginPath(); ctx.moveTo(12, 34); ctx.quadraticCurveTo(50, -2, 88, 34); ctx.lineWidth = 10; ctx.strokeStyle = INK; ctx.stroke(); ctx.lineWidth = 5; ctx.strokeStyle = '#3a3346'; ctx.stroke();
  } else if (kind === 'sihirbaz') {
    ctx.beginPath(); ctx.moveTo(23, 20); ctx.quadraticCurveTo(38, -4, 50, -22); ctx.quadraticCurveTo(62, -29, 75, -21); ctx.quadraticCurveTo(64, -18, 66, -6); ctx.lineTo(78, 20); ctx.closePath(); paint(ctx, '#5b35b8');
    ctx.save(); ctx.clip(); ctx.fillStyle = '#ffd23c'; ctx.fillRect(10, 7, 80, 9); ctx.restore();
    drawSymbol(ctx, 'gunes', 53, -7, 6.5, '#ffd23c');
    ctx.beginPath(); ctx.ellipse(50, 21, 49, 8, -0.05, 0, 7); paint(ctx, '#5b35b8');
  } else if (kind === 'korsan') {
    rr(ctx, 13, 18, 74, 13, 6); paint(ctx, '#e3342c');
    ctx.beginPath(); ctx.moveTo(-2, 20); ctx.quadraticCurveTo(14, -6, 30, -14); ctx.quadraticCurveTo(50, -32, 70, -14); ctx.quadraticCurveTo(86, -6, 102, 20); ctx.quadraticCurveTo(50, 6, -2, 20); ctx.closePath(); paint(ctx, '#24222c');
    ctx.beginPath(); ctx.moveTo(6, 13); ctx.quadraticCurveTo(50, -1, 94, 13); ctx.lineWidth = 2.6; ctx.strokeStyle = '#ffc81f'; ctx.stroke();
    ctx.beginPath(); ctx.arc(50, -9, 7.5, 0, 7); paint(ctx, '#fbf8f0', 0); ctx.fillRect(46, -4, 8, 6);
    ctx.fillStyle = '#24222c'; for (const x of [47, 53]) { ctx.beginPath(); ctx.arc(x, -9, 2, 0, 7); ctx.fill(); }
  } else if (kind === 'hale') {
    const y = -12 + Math.sin(t * 2.4) * 1.6;
    ctx.beginPath(); ctx.ellipse(50, y, 27, 7.5, 0, 0, 7); ctx.lineWidth = 11; ctx.strokeStyle = INK; ctx.stroke(); ctx.lineWidth = 5.5; ctx.strokeStyle = '#ffd23c'; ctx.stroke();
  } else if (kind === 'uzayli') {
    for (const m of [1, -1]) {
      ctx.save(); ctx.translate(50, 0); ctx.scale(m, 1);
      const sway = Math.sin(t * 3 + m) * 1.5;
      limb(ctx, 14, 14, 25 + sway, -14, 3, '#aab2c4');
      ctx.beginPath(); ctx.arc(26 + sway, -18, 7.5, 0, 7); paint(ctx, '#35e0c0');
      ctx.restore();
    }
    rr(ctx, 12, 16, 76, 11, 5); paint(ctx, '#aab2c4');
    ctx.beginPath(); ctx.arc(50, 21, 5, 0, 7); paint(ctx, '#ffc81f', 2.4);
  } else if (kind === 'mohawk') {
    ctx.beginPath(); ctx.moveTo(34, 20);
    [[29, -6], [38, 0], [40, -20], [49, -6], [57, -24], [61, -4], [72, -12], [67, 20]].forEach(([x, y]) => ctx.lineTo(x, y));
    ctx.closePath(); paint(ctx, '#9be22d');
  }
}

function eyeAt(ctx, x, y, r, px, py, pr) {
  ctx.beginPath(); ctx.ellipse(x, y, r, r * 1.12, 0, 0, 7); paint(ctx, '#fff', 2.6);
  ctx.beginPath(); ctx.arc(x + px, y + py, pr, 0, 7); ctx.fillStyle = INK; ctx.fill();
  ctx.beginPath(); ctx.arc(x + px - pr * 0.3, y + py - pr * 0.4, pr * 0.32, 0, 7); ctx.fillStyle = '#fff'; ctx.fill();
}
function ink(ctx, w, pts, curve = false) {
  ctx.beginPath(); ctx.moveTo(pts[0], pts[1]);
  if (curve) ctx.quadraticCurveTo(pts[2], pts[3], pts[4], pts[5]);
  else for (let i = 2; i < pts.length; i += 2) ctx.lineTo(pts[i], pts[i + 1]);
  ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.lineWidth = w; ctx.strokeStyle = INK; ctx.stroke();
}
function mouthOpen(ctx, x, y, w, h, { teeth = true, tongue = true } = {}) {
  ctx.beginPath(); ctx.moveTo(x - w, y); ctx.quadraticCurveTo(x, y + h * 0.18, x + w, y);
  ctx.quadraticCurveTo(x + w * 0.85, y + h, x, y + h); ctx.quadraticCurveTo(x - w * 0.85, y + h, x - w, y); ctx.closePath();
  paint(ctx, '#5d1220', 2.8);
  ctx.save(); ctx.clip();
  if (tongue) { ctx.beginPath(); ctx.ellipse(x, y + h, w * 0.6, h * 0.42, 0, 0, 7); ctx.fillStyle = '#ff7d8a'; ctx.fill(); }
  if (teeth) { ctx.fillStyle = '#fff'; ctx.fillRect(x - w, y - 2, w * 2, h * 0.32); }
  ctx.restore();
}
function drawFace(ctx, kind, t) {
  const L = 34, R = 66, Y = 44, blink = (t % 3.4) > 3.25;
  switch (kind) {
    case 'smug':
      eyeAt(ctx, L, Y, 9.5, 2.5, 1.5, 4.4); eyeAt(ctx, R, Y, 9.5, 2.5, 1.5, 4.4);
      ink(ctx, 5.4, [23, 39, 45, 40]); ink(ctx, 5.4, [55, 40, 77, 39]);
      ink(ctx, 4, [23, 30, 34, 26, 45, 30], true); ink(ctx, 4, [55, 25, 67, 17, 78, 24], true);
      ink(ctx, 4.2, [38, 65, 56, 71, 68, 59], true); break;
    case 'dopey':
      eyeAt(ctx, L, Y, 12.5, -3, 3, 4.2); eyeAt(ctx, R, Y, 12.5, 4, -2, 4.2);
      ctx.beginPath(); ctx.moveTo(46, 66); ctx.lineTo(48, 77); ctx.quadraticCurveTo(54, 83, 60, 76); ctx.lineTo(60, 66); paint(ctx, '#ff7d8a', 2.6);
      ink(ctx, 4.2, [32, 65, 50, 71, 68, 64], true); break;
    case 'angry':
      eyeAt(ctx, L, Y + 1, 9.5, 2, 0, 4); eyeAt(ctx, R, Y + 1, 9.5, -2, 0, 4);
      ink(ctx, 6, [21, 29, 45, 39]); ink(ctx, 6, [79, 29, 55, 39]);
      rr(ctx, 34, 60, 32, 12, 4); paint(ctx, '#fff', 3); ink(ctx, 2.2, [42, 61, 42, 71]); ink(ctx, 2.2, [50, 61, 50, 71]); ink(ctx, 2.2, [58, 61, 58, 71]); break;
    case 'sleepy':
      ink(ctx, 4.4, [24, 45, 34, 51, 44, 45], true); ink(ctx, 4.4, [56, 45, 66, 51, 76, 45], true);
      ink(ctx, 3.4, [25, 33, 34, 31, 43, 34], true); ink(ctx, 3.4, [57, 34, 66, 31, 75, 33], true);
      ctx.beginPath(); ctx.ellipse(50, 66, 5.5, 6 + Math.sin(t * 2) * 1.6, 0, 0, 7); paint(ctx, '#5d1220', 2.6);
      ctx.beginPath(); ctx.moveTo(57, 68); ctx.quadraticCurveTo(62, 78, 57.5, 79); ctx.quadraticCurveTo(53, 78, 57, 68); paint(ctx, '#a9e4ff', 1.6); break;
    case 'crazy':
      eyeAt(ctx, L, Y, 14, Math.sin(t * 5) * 3, Math.cos(t * 4) * 3, 3.2); eyeAt(ctx, R, Y + 1, 8.5, Math.cos(t * 6) * 2, 0, 2.6);
      ink(ctx, 4, [20, 26, 30, 23, 43, 28]); ink(ctx, 4, [58, 32, 70, 25, 78, 32]);
      ctx.beginPath(); ctx.moveTo(24, 60); ctx.quadraticCurveTo(50, 68, 77, 58); ctx.quadraticCurveTo(68, 79, 50, 79); ctx.quadraticCurveTo(32, 79, 24, 60); ctx.closePath(); paint(ctx, '#fff', 3);
      ink(ctx, 2.2, [37, 64, 38, 76]); ink(ctx, 2.2, [50, 65, 50, 79]); ink(ctx, 2.2, [63, 64, 62, 76]); break;
    case 'happy': case 'clap':
      ink(ctx, 5, [23, 47, 34, 33, 45, 47], true); ink(ctx, 5, [55, 47, 66, 33, 77, 47], true);
      mouthOpen(ctx, 50, 58, 17, 18); break;
    case 'laugh':
      ink(ctx, 5, [24, 37, 42, 44, 25, 51]); ink(ctx, 5, [76, 37, 58, 44, 75, 51]);
      mouthOpen(ctx, 50, 55, 22, 23 + Math.sin(t * 14) * 2);
      ctx.fillStyle = '#7fd6ff'; ctx.beginPath(); ctx.ellipse(16, 53, 4.5, 7, 0.5, 0, 7); ctx.fill(); ctx.beginPath(); ctx.ellipse(84, 53, 4.5, 7, -0.5, 0, 7); ctx.fill(); break;
    case 'cry': {
      ctx.fillStyle = '#7fd6ff';
      ctx.fillRect(28, 48, 11, 34); ctx.fillRect(61, 48, 11, 34);
      ink(ctx, 4.8, [23, 44, 34, 52, 45, 44], true); ink(ctx, 4.8, [55, 44, 66, 52, 77, 44], true);
      ink(ctx, 4, [25, 33, 43, 27]); ink(ctx, 4, [75, 33, 57, 27]);
      ctx.beginPath(); ctx.moveTo(38, 74); ctx.quadraticCurveTo(50, 54 + Math.sin(t * 12) * 2, 62, 74); ctx.closePath(); paint(ctx, '#5d1220', 3); break;
    }
    case 'taunt':
      eyeAt(ctx, L, Y, 11, 2, 0, 4.6); ink(ctx, 5, [56, 42, 66, 49, 78, 41], true); ink(ctx, 4.4, [22, 27, 34, 21, 46, 28], true);
      ctx.beginPath(); ctx.moveTo(43, 64); ctx.lineTo(44, 78); ctx.quadraticCurveTo(52, 88, 61, 78); ctx.lineTo(62, 63); paint(ctx, '#ff7d8a', 2.8); ink(ctx, 2, [52.5, 67, 52.5, 78]);
      ink(ctx, 4.4, [30, 60, 52, 70, 74, 57], true); break;
    case 'shock':
      eyeAt(ctx, L, Y, 14, 0, 0, 2.8); eyeAt(ctx, R, Y, 14, 0, 0, 2.8);
      ink(ctx, 4, [22, 24, 32, 18, 43, 22], true); ink(ctx, 4, [57, 22, 68, 18, 78, 24], true);
      ctx.beginPath(); ctx.ellipse(50, 70, 8, 10.5, 0, 0, 7); paint(ctx, '#5d1220', 3); break;
    case 'dead':
      for (const x of [L, R]) { ink(ctx, 5.4, [x - 8, 36, x + 8, 52]); ink(ctx, 5.4, [x + 8, 36, x - 8, 52]); }
      ctx.beginPath(); ctx.moveTo(52, 67); ctx.lineTo(54, 81); ctx.quadraticCurveTo(61, 86, 67, 78); ctx.lineTo(65, 66); paint(ctx, '#ff7d8a', 2.6);
      ink(ctx, 4.2, [34, 67, 44, 63, 54, 68, 64, 64, 70, 68]); break;
    default:
      eyeAt(ctx, L, Y, 10, 0, 1, 4.6); eyeAt(ctx, R, Y, 10, 0, 1, 4.6); ink(ctx, 4, [38, 65, 50, 72, 62, 65], true);
  }
  if (blink && ['smug', 'dopey', 'crazy'].includes(kind)) {
    ctx.fillStyle = 'rgba(12,12,17,.9)'; ctx.fillRect(L - 13, Y - 2, 26, 4); ctx.fillRect(R - 13, Y - 2, 26, 4);
  }
}
export function drawAvatarHead(ctx, avatar, expr = null, t = 1) {
  rr(ctx, 6, 42, 12, 18, 6); paint(ctx, avatar.skin); rr(ctx, 82, 42, 12, 18, 6); paint(ctx, avatar.skin);
  rr(ctx, 13, 14, 74, 70, 24); paint(ctx, avatar.skin, 3.6);
  ctx.save(); rr(ctx, 15, 16, 70, 66, 22); ctx.clip();
  ctx.fillStyle = 'rgba(0,0,0,.13)'; ctx.beginPath(); ctx.ellipse(50, 96, 60, 24, 0, 0, 7); ctx.fill();
  ctx.fillStyle = 'rgba(255,255,255,.2)'; ctx.beginPath(); ctx.ellipse(34, 20, 22, 8, -0.2, 0, 7); ctx.fill();
  ctx.fillStyle = 'rgba(255,90,54,.22)'; ctx.beginPath(); ctx.arc(22, 60, 8, 0, 7); ctx.arc(78, 60, 8, 0, 7); ctx.fill();
  ctx.restore();
  drawFace(ctx, expr || avatar.face, t);
  drawHat(ctx, avatar.hat, avatar.shirt, t);
}
/** Kuklayı w x h alana ortalayarak çizer. head:true yalnızca kafa (kare alan), aksi halde tam boy (2:3). */
export function drawAvatar(ctx, avatar, w, h, { head = false, expr = null, pose = 'idle', t = 1 } = {}) {
  ctx.save();
  if (head) {
    const [size, mid] = avatar.hat === 'none' ? [100, 49] : ['chef', 'cone', 'mohawk'].includes(avatar.hat) ? [128, 25] : [116, 34];
    const s = Math.min(w, h) / size;
    ctx.translate(w / 2 - 50 * s, h / 2 - mid * s); ctx.scale(s, s);
    drawAvatarHead(ctx, avatar, expr, t);
    ctx.restore();
    return;
  }
  const s = Math.min(w / 128, h / 192);
  ctx.translate(w / 2 - 50 * s, h - 156 * s); ctx.scale(s, s);
  const dance = pose === 'dance', beat = t * 7;
  const bob = dance ? Math.abs(Math.sin(beat)) * 6 : Math.sin(t * 2.2) * 1.4;
  const lean = dance ? Math.sin(beat / 2) * 0.12 : Math.sin(t * 1.1) * 0.015;
  ctx.beginPath(); ctx.ellipse(50, 151, 34, 5, 0, 0, 7); ctx.fillStyle = 'rgba(0,0,0,.4)'; ctx.fill();
  const kick = dance ? Math.sin(beat) * 5 : 0;
  limb(ctx, 40, 122 - bob, 38 - Math.max(0, kick), 143 - Math.max(0, kick) * 1.4, 12, avatar.pants);
  limb(ctx, 60, 122 - bob, 62 + Math.max(0, -kick), 143 - Math.max(0, -kick) * 1.4, 12, avatar.pants);
  for (const [x, k] of [[35, Math.max(0, kick)], [65, Math.max(0, -kick)]]) {
    rr(ctx, x - 10 + (x < 50 ? -k : k), 141 - k * 1.4, 20, 10, 5); paint(ctx, '#2a2a33');
  }
  ctx.translate(50, 125 - bob); ctx.rotate(lean); ctx.translate(-50, -125);
  let L = [26, 92, 17, 116], R = [74, 92, 83, 116];
  if (dance) { const u = Math.sin(beat); L = [26, 92, 6, 84 - u * 26]; R = [74, 92, 94, 84 + u * 26]; }
  else if (pose === 'wave') R = [74, 92, 103 + Math.sin(t * 9) * 5, 62];
  else if (pose === 'clap') { const c = Math.abs(Math.sin(t * 10)) * 14; L = [26, 92, 46 - c, 106]; R = [74, 92, 54 + c, 106]; }
  const front = pose === 'clap';
  const arms = () => { for (const a of [L, R]) { limb(ctx, a[0], a[1], a[2], a[3], 10, avatar.shirt); ctx.beginPath(); ctx.arc(a[2], a[3], 6.8, 0, 7); paint(ctx, avatar.skin); } };
  if (!front) arms();
  rr(ctx, 24, 82, 52, 44, 13); paint(ctx, avatar.shirt, 3.6);
  ctx.save(); rr(ctx, 26, 84, 48, 40, 11); ctx.clip();
  ctx.fillStyle = 'rgba(0,0,0,.2)'; ctx.fillRect(20, 113, 60, 14);
  ctx.restore();
  drawSymbol(ctx, 'gunes', 50, 104, 7.5, 'rgba(12,12,17,.55)');
  if (front) arms();
  drawAvatarHead(ctx, avatar, expr, t);
  ctx.restore();
}
