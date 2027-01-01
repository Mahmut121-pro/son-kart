// SON KART - arayüz: giriş, lobi, oyun HUD'u, el, pencereler, el sonu.
// Kurallar burada YOK: neyin oynanabileceğini, kimin yakalanabileceğini, neye karar verileceğini sunucunun
// gönderdiği durum söyler. Pencereler olaylardan değil durumdan açılır; sayfa yenilense de aynı yere dönülür.
import qrcode from 'qrcode-generator';
import {
  AVATAR_OPTIONS, CARD_INFO, COLORS, COLOR_IDS, DEFAULT_RULES, EMOTES, MODES, NUMBERS, ACTIONS, PARTY, PHRASES, THROWS, TITLES, TWISTS, UNLOCKS, VERSION, WILDS, VALUE_LABEL, isWild, unlocked,
} from './defs.js';
import { cardCanvas, drawAvatar, drawLettering, letteringWidth, drawMascot, SYMBOL_PATHS } from './cards.js';
import { store } from './net.js';
import { canTurn, fullMode, isFull, isTurned, toggleFull, toggleTurn, touch, view } from './view.js';

const REDUCED = window.matchMedia('(prefers-reduced-motion: reduce)');
const dpr = () => Math.min(3, window.devicePixelRatio || 1);
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const pick = (a) => a[Math.floor(Math.random() * a.length)];
const buzz = (p) => { try { if (navigator.userActivation?.hasBeenActive !== false) navigator.vibrate?.(p); } catch { /* desteklenmiyor */ } };

// --- DOM yardımcıları: metinler her zaman metin düğümü olur, oyuncu adı asla HTML sayılmaz ---------------------
export function h(tag, props = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'style') for (const [p, x] of Object.entries(v)) el.style.setProperty(p, x);
    else if (k in el && typeof v !== 'string') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...kids.flat().filter((c) => c != null && c !== false));
  return el;
}
const SVG = 'http://www.w3.org/2000/svg';
function svg(viewBox, cls, ...shapes) {
  const el = document.createElementNS(SVG, 'svg');
  el.setAttribute('viewBox', viewBox); el.setAttribute('class', cls); el.setAttribute('aria-hidden', 'true');
  for (const [tag, attrs] of shapes) {
    const s = document.createElementNS(SVG, tag);
    for (const [k, v] of Object.entries(attrs)) s.setAttribute(k, v);
    el.append(s);
  }
  return el;
}
const ICONS = {
  menu: 'M4 6h16M4 12h11M4 18h16', close: 'M5 5l14 14M19 5L5 19', check: 'M4 13l5 5L20 6',
  sound: 'M4 9h4l5-4v14l-5-4H4zM16.5 9q2 3 0 6M19 6.5q4 5.500 0 11', mute: 'M4 9h4l5-4v14l-5-4H4zM17 9l5 6M22 9l-5 6',
  full: 'M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5', dice: 'M4 4h13l3 3v13H7l-3-3zM9 9h.01M15 15h.01M15 9h.01M9 15h.01',
  face: 'M4 6l3-3h13v15l-3 3H4zM9 9.500v1M15 9.500v1M8 14.500q4 3.500 8 0', edit: 'M4 20l1-5L16 4l4 4L9 19z',
  add: 'M12 5v14M5 12h14', help: 'M8.500 9q0-4 3.700-4t3.700 3.500q0 2-3.700 4v2M12.200 18.500v.500', door: 'M13 4H5v16h8M10 12h10M16.500 8l4 4-4 4',
  replay: 'M5 12a7 7 0 1 0 3-5.700M8 2v5h5', skip: 'M5 5l8 7-8 7zM18 5v14', dir: 'M5 12a7 7 0 1 1 7 7M15.500 15.500L12 19l3.500 3.500', users: 'M9 11a3 3 0 1 0 0-.01M3 20q0-6 6-6t6 6M16 5q4 1 3 6M17 14q4 1 4 6',
  gfx: 'M3 5h18v11H3zM8 20h8M12 16v4', turn: 'M3 12h13v8H3zM8 9V3h7v6M19 15q3-5-2-9M17 3v3.500h3.500', small: 'M9 4v5H4M15 4v5h5M20 15h-5v5M4 15h5v5',
  copy: 'M9 9h11v12H9zM5 15H4V3h11v2', send: 'M3 11L21 3l-7 18-3-7zM11 14L21 3', lock: 'M5 11h14v10H5zM8 11V7.500a4 4 0 0 1 8 0V11', home: 'M3 11l9-8 9 8M6 9.500V20h12V9.500', globe: 'M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18M3 12h18M12 3q5 4.500 5 9t-5 9M12 3q-5 4.500-5 9t5 9', cup: 'M7 4h10v6a5 5 0 0 1-10 0zM7 6H4v1a3 3 0 0 0 3 3M17 6h3v1a3 3 0 0 1-3 3M12 15v4M8 20h8', star: 'M12 3l2.700 5.800 6.300.700-4.700 4.300 1.300 6.200-5.600-3.200-5.600 3.200 1.300-6.200L3 9.500l6.300-.700z', gift: 'M4 9h16v4H4zM6 13h12v8H6zM12 9v12M12 9q-5-1-4-4t4 4q0-5 3-5t1 5',
};
const icon = (name) => svg('0 0 24 24', 'icon', ['path', { d: ICONS[name] }]);
const symbol = (color) => svg('0 0 100 100', 'sym', ['path', { d: SYMBOL_PATHS[COLORS[color].sym], 'fill-rule': 'evenodd' }]);

function makeCanvas(w, hh, cls = '') {
  const c = h('canvas', { class: cls });
  const r = dpr();
  c.width = Math.round(w * r); c.height = Math.round(hh * r);
  return c;
}
// Önbellekteki kart tuvalini bu kullanım için kopyalar (aynı düğüm iki yere konamaz).
function cardView(card, w, { color = null, target = null } = {}) {
  const src = cardCanvas(card, w * dpr(), { color });
  const c = target || h('canvas');
  if (c.width !== src.width || c.height !== src.height) { c.width = src.width; c.height = src.height; }
  else c.getContext('2d').clearRect(0, 0, c.width, c.height);
  c.getContext('2d').drawImage(src, 0, 0);
  return c;
}
function headView(avatar, size, { expr = null, cls = 'head', target = null } = {}) {
  const c = target || makeCanvas(size, size, cls);
  const ctx = c.getContext('2d');
  ctx.clearRect(0, 0, c.width, c.height);
  drawAvatar(ctx, avatar, c.width, c.height, { head: true, expr });
  return c;
}
function logoView(height = 84) {
  const text = 'SON KART', w = letteringWidth(text, height) + height * 0.5;
  const c = makeCanvas(w, height * 1.5, 'logo');
  const ctx = c.getContext('2d');
  ctx.scale(dpr(), dpr());
  const g = ctx.createLinearGradient(0, height * 0.2, 0, height * 1.2);
  g.addColorStop(0, '#fffaf0'); g.addColorStop(1, '#d9c9a2');
  drawLettering(ctx, text, w / 2, height * 0.74, height, { face: g, depth: '#ff5a36', outlineWidth: 0.9, slant: 0.06, shift: 0.7 });
  c.setAttribute('role', 'img'); c.setAttribute('aria-label', 'SON KART');
  return c;
}

// --- Türkçe ekler: "Ali’yi", "Umut’a", "Zeynep’in" ----------------------------------------------------------------
const DIGIT_WORD = ['sıfır', 'bir', 'iki', 'üç', 'dört', 'beş', 'altı', 'yedi', 'sekiz', 'dokuz'];
export function ek(name, kind) {
  const word = name.toLocaleLowerCase('tr').replace(/\d$/, (d) => DIGIT_WORD[d]).replace(/[^\p{L}]/gu, '');
  const vowels = word.match(/[aeıioöuüâîû]/g) || ['e'];
  const last = { â: 'a', î: 'i', û: 'u' }[vowels.at(-1)] || vowels.at(-1);
  const open = /[aeıioöuüâîû]$/.test(word);
  const back = 'aıou'.includes(last);
  const narrow = { a: 'ı', ı: 'ı', e: 'i', i: 'i', o: 'u', u: 'u', ö: 'ü', ü: 'ü' }[last];
  const wide = back ? 'a' : 'e';
  const suffix = { i: (open ? 'y' : '') + narrow, e: (open ? 'y' : '') + wide, in: (open ? 'n' : '') + narrow + 'n' }[kind];
  return `${name}’${suffix}`;
}
const cardName = (c) => (isWild(c) ? (c.v === 'wild' ? 'Renk seçme jokeri' : 'Artı dört jokeri') : `${COLORS[c.c].label} ${VALUE_LABEL[c.v] || c.v}`);

// --- El sıralaması ----------------------------------------------------------------------------------------------------
const VALUE_ORDER = [...NUMBERS, ...ACTIONS, ...PARTY, ...WILDS];
const sortHand = (hand) => [...hand].sort((a, b) =>
  (a.c ? COLOR_IDS.indexOf(a.c) : 9) - (b.c ? COLOR_IDS.indexOf(b.c) : 9) || VALUE_ORDER.indexOf(a.v) - VALUE_ORDER.indexOf(b.v) || a.id - b.id);

// ========================================================================================================================
// El: yelpaze, parmakla tarama, yukarı fırlatma, fareyle ve klavyeyle seçim.
class Hand {
  constructor(el, { onPlay, onNope, onFocus }) {
    this.el = el;
    this.cb = { onPlay, onNope, onFocus };
    this.cards = [];              // sıralı kartlar
    this.nodes = new Map();       // id -> { el, canvas, x, y, row }
    this.focusId = null;
    this.info = { playable: new Set(), jumpable: new Set(), myTurn: false, drawn: null };
    this.cw = 80;
    this.press = null;
    el.addEventListener('pointerdown', (e) => this.down(e));
    el.addEventListener('pointermove', (e) => this.move(e));
    el.addEventListener('pointerup', (e) => this.up(e));
    el.addEventListener('pointercancel', () => this.cancel());
    el.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse' && !this.press) this.focus(null); });
    el.addEventListener('contextmenu', (e) => e.preventDefault());
    // Ekran okuyucu / klavyeyle etkinleştirme: gerçek işaretçi olmadan gelen tıklama
    el.addEventListener('click', (e) => {
      const card = e.target.closest?.('.card');
      if (card && e.detail === 0) this.play(Number(card.dataset.id));
    });
    document.addEventListener('pointerdown', (e) => { if (this.focusId != null && !el.contains(e.target) && e.pointerType !== 'mouse') this.focus(null); });
  }

  update(hand, info) {
    this.info = info;
    this.cards = sortHand(hand);
    const ids = new Set(this.cards.map((c) => c.id));
    for (const [id, n] of this.nodes) if (!ids.has(id)) { this.retire(n); this.nodes.delete(id); }
    let fresh = 0;
    for (const c of this.cards) {
      let n = this.nodes.get(c.id);
      if (!n) {
        const canvas = cardView(c, this.cw * 1.3);
        const el = h('button', { class: 'card', type: 'button', tabindex: '-1', 'data-id': String(c.id) }, canvas);
        n = { el, canvas, card: c, x: 0, y: 0, row: 0, fresh: fresh++ };
        this.nodes.set(c.id, n);
      }
      n.el.classList.remove('flown', 'dragging');
    }
    if (this.focusId != null && !ids.has(this.focusId)) { this.focusId = null; this.cb.onFocus(null); }
    if (info.drawn != null && ids.has(info.drawn) && this.lastDrawn !== info.drawn) this.focusId = info.drawn;
    this.lastDrawn = info.drawn;
    if (this.press && !ids.has(this.press.id)) this.press = null;
    // DOM sırası = görsel sıra (ekran okuyucu ve z-sırası için)
    let prev = null;
    for (const c of this.cards) {
      const el = this.nodes.get(c.id).el;
      if (el.previousElementSibling !== prev || el.parentNode !== this.el) this.el.insertBefore(el, prev ? prev.nextSibling : this.el.firstChild);
      prev = el;
    }
    this.layout();
  }
  retire(n) {
    n.el.style.pointerEvents = 'none';
    n.el.classList.remove('focus', 'dim', 'jump');
    if (!n.el.classList.contains('flown')) n.el.classList.add('flown');
    setTimeout(() => n.el.remove(), 320);
  }

  resize(cw) {
    if (cw === this.cw) return;
    this.cw = cw;
    for (const n of this.nodes.values()) cardView(n.card, cw * 1.3, { target: n.canvas });
  }

  // Temel (odaksız) yerleşim; tarama eşlemesi buna göre yapılır, böylece odak titremez.
  measure() {
    const n = this.cards.length, W = this.el.clientWidth, cw = this.cw, pad = cw * 0.08 + 6;
    const fit = (k) => (k > 1 ? Math.min(cw * 0.6, (W - 2 * pad - cw) / (k - 1)) : 0);
    const twoRows = this.allowRows && n > 11 && fit(n) < 23;
    const rows = twoRows ? [Math.floor(n / 2), n - Math.floor(n / 2)] : [n];
    return { W, cw, pad, rows: rows.map((k) => ({ k, step: fit(k), x0: W / 2 - (fit(k) * (k - 1)) / 2 })) };
  }

  layout() {
    const { info, cards } = this;
    if (!cards.length) return;
    const m = this.measure(), { cw } = m, ch = cw * 1.5;
    this.base = m;
    const twoRows = m.rows.length === 2;
    const H = this.el.clientHeight;
    const active = info.myTurn || info.jumpable.size > 0;
    let i = 0;
    m.rows.forEach((row, r) => {
      const list = cards.slice(i, i + row.k);
      const f = list.findIndex((c) => c.id === this.focusId);
      const xs = list.map((_, k) => row.x0 + row.step * k);
      if (f >= 0 && !this.press?.drag) this.spread(xs, f, row, m);
      const drop = Math.min(cw * 0.2, row.k * 1.7), tilt = Math.min(2.8, 22 / row.k);
      list.forEach((c, k) => {
        const n = this.nodes.get(c.id), t = row.k > 1 ? k - (row.k - 1) / 2 : 0, u = row.k > 1 ? t / ((row.k - 1) / 2) : 0;
        const can = info.playable.has(c.id), jump = info.jumpable.has(c.id), focus = c.id === this.focusId;
        let x = xs[k], y = H - ch / 2 - cw * 0.04 + u * u * drop - (twoRows && r === 0 ? cw * 0.62 : 0), rot = t * tilt, scale = 1;
        if (can || jump) y -= cw * 0.17;
        n.row = r; n.vx = x; n.vy = y;
        if (focus) {
          scale = this.touchy ? 1.32 : 1.2; rot = 0;
          y -= ch * (this.touchy ? 0.42 : 0.26);
          const half = (cw * scale) / 2;
          x = clamp(x, half + 4, m.W - half - 4);
        }
        n.fx = x; n.fy = y; n.fs = scale;
        if (this.press?.drag && focus) { x += this.press.dx; y += this.press.dy; }
        const el = n.el;
        el.classList.toggle('focus', focus);
        el.classList.toggle('dim', active && !can && !jump);
        el.classList.toggle('jump', jump);
        el.style.zIndex = focus ? 200 : r * 60 + k;
        const flag = jump ? 'ARAYA GİR' : c.id === info.drawn ? 'ÇEKTİĞİN' : '';
        if ((n.flag || '') !== flag) { n.flagEl?.remove(); n.flagEl = flag ? h('span', { class: 'flag' }, flag) : null; if (n.flagEl) el.append(n.flagEl); n.flag = flag; }
        el.setAttribute('aria-label', cardName(c) + (can || jump ? ', oynanabilir' : ''));
        const tf = `translate(${(x - cw / 2).toFixed(1)}px, ${(y - ch / 2).toFixed(1)}px) rotate(${rot.toFixed(2)}deg) scale(${scale})`;
        if (n.fresh != null) {
          // yeni kart: ortadan süzülerek gelir
          el.style.transition = 'none'; el.style.opacity = '0';
          el.style.transform = `translate(${(m.W / 2 - cw / 2).toFixed(1)}px, ${(-ch * 1.6).toFixed(1)}px) rotate(${(Math.random() * 40 - 20).toFixed(1)}deg) scale(.6)`;
          el.getBoundingClientRect();
          const wait = Math.min(n.fresh, 12) * 55; n.fresh = null;
          el.style.transition = `transform .42s ${wait}ms cubic-bezier(.2, 1, .3, 1), opacity .2s ${wait}ms`;
          el.style.opacity = '';
          setTimeout(() => { el.style.transition = ''; }, 460 + wait);
        }
        el.style.transform = tf;
      });
      i += row.k;
    });
  }
  // Odaktaki kartın komşularını açar, uzaktakileri sıkıştırır.
  spread(xs, f, row, m) {
    const half = m.cw / 2, lo = m.pad + half, hi = m.W - m.pad - half, gapR = Math.max(row.step, m.cw * (this.touchy ? 0.98 : 0.78)), gapL = Math.max(row.step, m.cw * 0.34);
    const xf = xs[f], right = row.k - 1 - f, left = f;
    if (right) {
      const first = Math.min(xf + gapR, Math.max(xf + row.step, hi - (right - 1) * Math.min(row.step, 9)));
      const s = right > 1 ? Math.min(row.step, (Math.max(hi, xs.at(-1)) - first) / (right - 1)) : 0;
      for (let k = 0; k < right; k++) xs[f + 1 + k] = first + s * k;
    }
    if (left) {
      const first = Math.max(xf - gapL, Math.min(xf - row.step, lo + (left - 1) * Math.min(row.step, 9)));
      const s = left > 1 ? Math.min(row.step, (first - Math.min(lo, xs[0])) / (left - 1)) : 0;
      for (let k = 0; k < left; k++) xs[f - 1 - k] = first - s * k;
    }
  }

  rowAt(y) {
    if (this.base.rows.length < 2) return 0;
    return y < this.el.clientHeight - this.cw * 1.5 + this.cw * 0.1 ? 0 : 1;
  }
  list(r) { const k = this.base.rows[0].k; return r === 0 ? this.cards.slice(0, this.base.rows.length > 1 ? k : undefined) : this.cards.slice(k); }
  // Tarama: temel yerleşimdeki şeritlere göre kart
  scan(x, r) {
    const row = this.base.rows[r], list = this.list(r);
    const left = row.x0 - this.cw / 2;
    if (x < left - 24 || x > left + row.step * (row.k - 1) + this.cw + 24) return null;
    return list[clamp(Math.floor((x - left) / (row.step || this.cw)), 0, row.k - 1)]?.id ?? null;
  }
  // Dokunma başlangıcı: ekranda görünen en üstteki kart
  hit(x, y) {
    const cw = this.cw, ch = cw * 1.5, f = this.nodes.get(this.focusId);
    if (f && Math.abs(x - f.fx) <= (cw * f.fs) / 2 && Math.abs(y - f.fy) <= (ch * f.fs) / 2) return this.focusId;
    for (let k = this.cards.length - 1; k >= 0; k--) {
      const n = this.nodes.get(this.cards[k].id);
      if (n !== f && Math.abs(x - n.vx) <= cw / 2 && y >= n.vy - ch / 2) return this.cards[k].id;
    }
    return this.scan(x, this.rowAt(y));
  }

  focus(id) {
    if (id === this.focusId) return;
    this.focusId = id;
    this.cb.onFocus(id);
    this.layout();
  }
  point(e) { const r = view.rect(this.el), p = view.point(e.clientX, e.clientY); return { x: p.x - r.left, y: p.y - r.top }; }

  down(e) {
    if (e.button || this.press) return;
    const p = this.point(e), id = this.hit(p.x, p.y);
    this.touchy = e.pointerType !== 'mouse';
    if (id == null) return this.focus(null);
    try { this.el.setPointerCapture(e.pointerId); } catch { /* işaretçi bitmiş */ }
    const strip = this.nodes.get(id), row = strip.row, baseX = this.base.rows[row].x0 + this.base.rows[row].step * this.list(row).findIndex((c) => c.id === id) - this.cw / 2 + Math.min(this.base.rows[row].step || this.cw, this.cw) / 2;
    this.press = { id, pid: e.pointerId, x: p.x, y: p.y, dx: 0, dy: 0, was: this.focusId === id, mode: null, row, corr: baseX - p.x, t: performance.now(), trail: [] };
    this.focus(id);
    if (e.pointerType !== 'mouse') e.preventDefault();
  }
  move(e) {
    const p = this.point(e), s = this.press;
    if (!s) {
      if (e.pointerType !== 'mouse') return;
      this.touchy = false;
      const f = this.nodes.get(this.focusId);
      if (f && p.y < f.vy - this.cw * 0.75 && Math.abs(p.x - f.fx) < this.cw * 0.6) return; // kalkmış kartın üstünde
      this.focus(this.scan(p.x, this.rowAt(p.y)));
      return;
    }
    if (e.pointerId !== s.pid) return;
    const dx = p.x - s.x, dy = p.y - s.y;
    s.trail.push([performance.now(), p.y]); if (s.trail.length > 6) s.trail.shift();
    if (!s.mode) {
      if (Math.hypot(dx, dy) < 9) return;
      s.mode = dy < 0 && -dy > Math.abs(dx) ? 'drag' : 'scan';
    }
    if (s.mode === 'scan') {
      const id = this.scan(p.x + s.corr * Math.max(0, 1 - Math.abs(dx) / 70), s.row);
      if (id != null && id !== this.focusId) { s.id = id; s.was = false; this.focus(id); }
      if (p.y < -this.cw * 0.55 && this.focusId != null) { s.mode = 'drag'; s.x = p.x; s.y = p.y + this.cw * 0.5; }
    }
    if (s.mode === 'drag') {
      const first = !s.drag;
      s.drag = true; s.id = this.focusId; s.dx = p.x - s.x; s.dy = Math.min(24, p.y - s.y);
      s.armed = s.dy < -Math.max(46, this.cw * 0.7);
      const n = this.nodes.get(s.id);
      if (!n) return this.cancel();
      n.el.classList.add('dragging');
      if (first) this.layout();
      else n.el.style.transform = `translate(${(n.fx + s.dx - this.cw / 2).toFixed(1)}px, ${(n.fy + s.dy - this.cw * 0.75).toFixed(1)}px) rotate(${clamp(s.dx * 0.12, -16, 16).toFixed(1)}deg) scale(${s.armed ? n.fs * 1.08 : n.fs})`;
    }
  }
  up(e) {
    const s = this.press;
    if (!s || e.pointerId !== s.pid) return;
    this.press = null;
    this.nodes.get(s.id)?.el.classList.remove('dragging');
    if (s.mode === 'drag') {
      const a = s.trail[0], b = s.trail.at(-1);
      const speed = a && b && b[0] > a[0] ? (a[1] - b[1]) / (b[0] - a[0]) : 0;
      if (s.armed || (speed > 0.55 && s.dy < -18)) return this.play(s.id);
      return this.layout();
    }
    if (s.mode === 'scan') return;
    if (e.pointerType === 'mouse' || s.was) this.play(s.id);
  }
  cancel() {
    const s = this.press; this.press = null;
    if (s) this.nodes.get(s.id)?.el.classList.remove('dragging');
    this.layout();
  }

  play(id) {
    const n = this.nodes.get(id);
    if (!n) return;
    if (this.cb.onPlay(n.card)) return;
    this.layout();
  }
  // Oynanan kart ortaya uçar; sunucu reddederse sonraki durumla yerine döner.
  fly(id) {
    const n = this.nodes.get(id);
    if (!n) return;
    n.el.classList.add('flown');
    n.el.style.transform = `translate(${this.el.clientWidth / 2 - this.cw / 2}px, ${-Math.max(190, view.H * 0.36)}px) rotate(${Math.random() * 24 - 12}deg) scale(.62)`;
    if (this.focusId === id) { this.focusId = null; this.cb.onFocus(null); }
  }
  shake(id) {
    const el = this.nodes.get(id)?.el;
    if (!el) return;
    el.classList.remove('nope'); el.getBoundingClientRect(); el.classList.add('nope');
    setTimeout(() => el.classList.remove('nope'), 340);
  }
  step(d) {
    if (!this.cards.length) return;
    this.touchy = false;
    const i = this.cards.findIndex((c) => c.id === this.focusId);
    if (i < 0) {
      const first = this.cards.findIndex((c) => this.info.playable.has(c.id));
      return this.focus(this.cards[first >= 0 ? first : d > 0 ? 0 : this.cards.length - 1].id);
    }
    this.focus(this.cards[(i + d + this.cards.length) % this.cards.length].id);
  }
}

// ========================================================================================================================
// WebGL yoksa Stage'in yerine geçen 2B masa. Aynı arayüz: main.js hangisi olduğunu bilmez.
export class FlatStage {
  constructor(root, { audio } = {}) {
    this.root = root; this.audio = audio;
    this.seats = new Map(); this.players = []; this.bottom = 200; this.token = 0; this.top = null;
    this.felt = h('div', { class: 'felt notch' });
    this.pile = h('div', { class: 'flat-card' }); this.deck = h('div', { class: 'flat-card' });
    root.replaceChildren(this.felt, this.deck, this.pile);
    this.fw = 0;
    this.loop = this.loop.bind(this);
    this.timer = setInterval(this.loop, 50);
    this.resize();
  }
  setPlayers(players, youId) {
    this.players = players; this.you = youId;
    const ids = new Set(players.map((p) => p.id));
    for (const [id, s] of this.seats) if (!ids.has(id)) { s.el.remove(); this.seats.delete(id); }
    for (const p of players) {
      let s = this.seats.get(p.id);
      if (!s) {
        const canvas = makeCanvas(96, 144);
        s = { canvas, el: h('div', { class: 'flat-seat' }, canvas), expr: null, pose: 'idle', phase: Math.random() * 9 };
        this.seats.set(p.id, s); this.root.append(s.el);
      }
      s.avatar = p.avatar;
    }
    this.place();
  }
  place() {
    const W = view.W, H = view.H - this.bottom, n = this.players.length;
    const me = Math.max(0, this.players.findIndex((p) => p.id === this.you));
    const wide = W > H * 1.2, low = wide && view.H < 500, cy = low ? H * 0.66 : wide ? H * 0.62 : H * 0.64;
    this.center = { x: W / 2, y: cy };
    this.root.style.setProperty('--ty', `${cy}px`);
    this.players.forEach((p, i) => {
      const s = this.seats.get(p.id), k = (i - me + n) % n; // 0: sen, sonra saat yönünde (sol, üst, sağ)
      if (this.show) { s.x = this.show.get(p.id)?.x ?? -200; s.y = this.show.get(p.id)?.y ?? -300; }
      else if (k === 0) { s.x = W / 2; s.y = H + 60; s.el.style.opacity = '0'; }
      else {
        const u = n === 2 ? 0.5 : (k - 1) / (n - 2);
        const a = Math.PI * (0.94 - 0.88 * u) * -1;
        s.x = W / 2 + Math.cos(a) * Math.min(W * (wide ? 0.33 : 0.37), 480);
        s.y = cy + Math.sin(a) * H * (wide ? 0.27 : 0.26) - (wide ? 6 : 10);
        if (low) { // yatay telefon: yükseklik az, rakipler destenin iki yanında tek sırada
          const left = Math.floor((n - 1) / 2), j = k - 1, onLeft = j < left;
          const gap = W * 0.5 - 150 - this.fw * 1.5;
          s.x = onLeft ? 150 + gap * ((j + 0.5) / left) : W / 2 + this.fw * 1.5 + (W / 2 - this.fw * 1.5 - 20) * ((j - left + 0.5) / (n - 1 - left));
          s.y = H * 0.68;
        }
        s.el.style.opacity = '1';
      }
      s.scale = this.show ? this.show.get(p.id)?.scale ?? 1 : clamp(Math.min(W / 420, H / 520), 0.56, 1.15);
      s.el.style.transform = `translate(${s.x}px, ${s.y}px) scale(${s.scale})`;
    });
    this.deck.style.transform = `translate(${this.center.x - this.fw * 0.62}px, ${cy}px) rotate(-4deg)`;
    this.pile.style.transform = `translate(${this.center.x + this.fw * 0.62}px, ${cy}px) rotate(5deg)`;
  }
  resize() {
    const fw = Math.round(clamp(Math.min(view.W * 0.17, (view.H - this.bottom) * 0.2), 46, 110));
    if (fw !== this.fw) {
      this.fw = fw;
      this.root.style.setProperty('--fw', `${fw}px`);
      this.deck.replaceChildren(cardView(null, fw));
      if (this.top) this.setTop(this.top, this.color);
    }
    this.place();
  }
  loop() {
    if (document.hidden) return;
    const t = performance.now() / 1000;
    for (const s of this.seats.values()) {
      if (s.el.style.opacity === '0') continue;
      const ctx = s.canvas.getContext('2d');
      ctx.clearRect(0, 0, s.canvas.width, s.canvas.height);
      drawAvatar(ctx, s.avatar, s.canvas.width, s.canvas.height, { expr: s.expr, pose: s.pose, t: REDUCED.matches ? 1 : t + s.phase });
    }
  }
  setTurn(id) { for (const [k, s] of this.seats) s.el.classList.toggle('turn', k === id); }
  setTop(card, color) { this.top = card; this.color = color; this.pile.replaceChildren(...(card ? [cardView(card, this.fw, { color })] : [])); }
  setCounts() {}
  spot(id) { const s = this.seats.get(id); return id === this.you || !s ? { x: view.W / 2, y: view.H - 90 } : s; }
  fling(card, from, to, wait = 0) {
    const el = h('div', { class: 'flat-card' }, cardView(card, this.fw));
    this.root.append(el);
    const a = el.animate([{ transform: `translate(${from.x}px,${from.y}px) scale(.55) rotate(-60deg)` }, { transform: `translate(${to.x}px,${to.y}px) scale(1) rotate(5deg)` }],
      { duration: REDUCED.matches ? 1 : 330, delay: wait, fill: 'both', easing: 'cubic-bezier(.3,0,.3,1)' });
    a.onfinish = a.oncancel = () => el.remove();
  }
  playCard(byId, card) { this.fling(card, this.spot(byId), { x: this.center.x + this.fw * 0.62, y: this.center.y }); }
  drawCards(toId, count) { for (let i = 0; i < Math.min(count, 8); i++) this.fling(null, { x: this.center.x - this.fw * 0.62, y: this.center.y }, this.spot(toId), i * 90); }
  emote(id, e) {
    const s = this.seats.get(id);
    if (!s) return;
    s.expr = e; s.pose = e === 'clap' ? 'clap' : e === 'taunt' ? 'wave' : 'idle';
    clearTimeout(s.t); s.t = setTimeout(() => { s.expr = null; s.pose = 'idle'; }, 2400);
  }
  shout() {}
  dumpCards(byId, cards) { cards.slice(0, 6).forEach((c, i) => this.fling(c, this.spot(byId), { x: this.center.x + this.fw * 0.62, y: this.center.y }, i * 50)); }
  bomb(id) {
    const s = this.seats.get(id);
    if (!s) return;
    s.canvas.animate?.([{ transform: 'none' }, { transform: 'translateY(-14px) rotate(-9deg)' }, { transform: 'translateY(4px) rotate(7deg)' }, { transform: 'none' }], { duration: 480 });
    this.emote(id, 'shock');
  }
  seatScreenPos(id) { const s = this.seats.get(id); return s ? { x: s.x, y: s.y - 78 * s.scale } : { x: view.W / 2, y: 0 }; }
  setSafeArea({ bottom }) { if (bottom !== this.bottom) { this.bottom = bottom; this.resize(); } }

  async roundEnd(result, players, { onCaption = () => {}, onPhase = () => {} } = {}) {
    const mine = ++this.token;
    const live = () => mine === this.token;
    const wait = (ms) => new Promise((r) => { this.wake = r; setTimeout(r, ms); });
    const W = view.W, H = view.H, scale = clamp(Math.min(W / 300, H / 420), 0.8, 2);
    const cast = [result.winnerId, ...result.losers.map((l) => l.id)];
    const solo = (id) => {
      this.show = new Map(cast.map((c) => [c, { x: -260, y: H * 0.5, scale }]));
      this.show.set(id, { x: W / 2, y: H * 0.48, scale });
      for (const c of cast) { const s = this.seats.get(c); if (s) s.el.style.opacity = c === id ? '1' : '0'; }
      this.place();
    };
    const name = (id) => players.find((p) => p.id === id)?.name ?? '?';
    this.deck.hidden = this.pile.hidden = this.felt.hidden = true;
    const w = this.seats.get(result.winnerId);
    if (w) { w.expr = 'happy'; w.pose = 'dance'; }
    solo(result.winnerId); onPhase('dance', { id: result.winnerId });
    onCaption(`${name(result.winnerId)} kazandı! Pist onun.`);
    this.audio?.play('fanfare');
    await wait(4200);
    for (const l of result.losers) {
      if (!live()) return;
      const s = this.seats.get(l.id);
      if (!s) continue;
      s.expr = 'shock'; solo(l.id); onPhase('death', { id: l.id });
      this.audio?.play('gasp');
      await wait(500);
      if (!live()) return;
      s.expr = 'dead';
      s.el.append(this.splat());
      const kind = pick(['d-fall', 'd-launch', 'd-squash', 'd-spin']);
      s.canvas.className = kind;
      onCaption(l.plan?.caption || `${name(l.id)} bu eli kaldıramadı.`);
      this.audio?.play('splat');
      await wait(3000);
    }
    if (live() && w) { solo(result.winnerId); onCaption(''); }
  }
  splat() {
    const c = makeCanvas(190, 150, 'splat'), ctx = c.getContext('2d'), r = dpr();
    ctx.scale(r, r); ctx.fillStyle = '#c4122b';
    for (let i = 0; i < 34; i++) {
      const a = Math.random() * 7, d = Math.random() ** 0.6 * 82, s = Math.max(1.5, (1 - d / 90) * 17 * Math.random() + 2);
      ctx.beginPath(); ctx.ellipse(95 + Math.cos(a) * d, 88 + Math.sin(a) * d * 0.68, s, s * 0.8, a, 0, 7); ctx.fill();
    }
    return c;
  }
  skipRoundEnd() { this.token++; this.wake?.(); }
  toTable() {
    this.token++; this.show = null;
    this.deck.hidden = this.pile.hidden = this.felt.hidden = false;
    for (const s of this.seats.values()) { s.expr = null; s.pose = 'idle'; s.canvas.className = ''; s.el.querySelectorAll('.splat').forEach((x) => x.remove()); }
    this.place();
  }
  dispose() { clearInterval(this.timer); this.token++; this.root.replaceChildren(); }
}

// ========================================================================================================================
const EMOTE_LABEL = { laugh: 'Kahkaha', cry: 'Ağla', angry: 'Kız', clap: 'Alkışla', taunt: 'Dalga geç', shock: 'Yok artık' };
const NAME_A = ['Çılgın', 'Uykucu', 'Gizemli', 'Turbo', 'Paslı', 'Kaçak', 'Fırlama', 'Yamuk', 'Şanslı', 'Huysuz'];
const NAME_B = ['Kaşık', 'Terlik', 'Turşu', 'Pide', 'Çorap', 'Zürafa', 'Mandal', 'Tost', 'Ayran', 'Tırtıl'];
const randomName = () => { for (;;) { const n = `${pick(NAME_A)} ${pick(NAME_B)}`; if (n.length <= 14) return n; } };
const openAvatar = (rounds) => Object.fromEntries(Object.entries(AVATAR_OPTIONS).map(([k, v]) => [k, pick(v.filter((x) => unlocked(k, x, rounds)))]));
const randomAvatar = () => openAvatar(0);
const RULE_INFO = [
  ['stacking', 'Üst üste bindirme', '+2’ye +2, +4’e +4 koy. Bindiremeyen hepsini çeker, +4’e itiraz kapanır.'],
  ['drawUntil', 'Çıkana kadar çek', 'Oynanabilir kart gelene kadar çekmeye devam edersin.'],
  ['sevenZero', '7 ve 0 takası', '7 atan seçtiği kişiyle el değişir. 0 atınca bütün eller oyun yönünde döner.'],
  ['jumpIn', 'Araya girme', 'Ortadaki kartın birebir aynısı sende varsa sıra beklemeden at.'],
  ['party', 'Parti kartları', 'Herkes çeksin, Bomba, El takası ve Temizlik desteye karışır.'],
  ['twists', 'Sürpriz eller', 'İkinci elden sonra her elde başka bir sürpriz kural çıkar.'],
];
const HAT = { none: 'Şapkasız', beanie: 'Bere', crown: 'Taç', cone: 'Trafik konisi', horns: 'Boynuz', chef: 'Aşçı şapkası', propeller: 'Pervaneli kep', mohawk: 'Dikenli saç', kedi: 'Kedi kulağı', sihirbaz: 'Sihirbaz şapkası', korsan: 'Korsan şapkası', hale: 'Altın hale', uzayli: 'Uzaylı anteni' };
const DANCE = { karisik: 'Karışık', robot: 'Paslı robot', tavuk: 'Şaşkın tavuk', gitar: 'Hayali gitar', davul: 'Hayalet davul', yengec: 'Yengeç', jole: 'Titrek jöle', pervane: 'Yerde pervane' };
// Oynadıkça açılan her şey, sırayla: [kaç el, açıklama]
const REWARDS = [...Object.entries(UNLOCKS.hat).map(([k, n]) => [n, HAT[k]]), ...Object.entries(UNLOCKS.dance).map(([k, n]) => [n, `${DANCE[k]} dansı`])].sort((a, b) => a[0] - b[0]);
const TOASTS = {
  '+2': ['{a} 2 kart yedi. Afiyet olsun.', '+2 geldi, {a} yutkundu.', '{a}: "Ben bunu hak etmedim."'],
  '+4': ['{a} 4 kart çekti. Eli kitap oldu.', '{a} dörtlüyü kabul etti, içi yandı.', '4 kart birden. {a} kart koleksiyoncusu.'],
  stack: ['Birikmiş ceza patladı: {a} tam {n} kart çekti!', '{a} kaçamadı, {n} kart kucağında!'],
  penalty: ['{a} unuttu, 2 kart ceza.', '2 kart ceza. {a} bir dahakine bağırır.'],
  skip: ['{a} atlandı. Kimse üstüne alınmasın.', '{a} sırasını rüyasında gördü.', 'Atla! {a} şimdilik dekor.'],
  herkes: ['{a}, {b} sayesinde 1 kart çekti.'],
  bomb: ['BOM! {a} 3 kart çekiyor.', 'Bomba {A} patladı, 3 kart!', '{b} bombayı yaktı, {a} tuttu.'],
  dump: ['{a} temizlik yaptı: {n} kart birden gitti!', '{a} elini süpürdü, {n} kart masada.'],
  reverse: ['Yön değişti, başı dönen tutunsun.', 'Geri vites! Oyun ters dönüyor.', 'Ters yön. Az önce gülen düşünsün.'],
  call: ['{a}: SON KART!', '{a} bağırdı: SON KART! Durdurun şunu.'],
  caught: ['{b} yakaladı: {a} SON KART demeyi unuttu!', '{a} sessizce geçecekti, {b} yemedi.'],
  challengeWin: ['Blöf yakalandı! 4 kart {A} yazdı.', '{b} blöfü gördü, {a} rezil oldu.'],
  challengeLose: ['Blöf değilmiş. {b} 6 kart çekiyor.', '{b} itiraz etti, kaybetti: 6 kart.'],
  swap: ['{a} ile {b} ellerini değişti. Hayırlı olsun.', 'Takas! {a} ve {b} birbirinin derdini aldı.'],
  rotate: ['Eller döndü. Herkesin planı çöp.', '0 geldi, kartlar komşuya kaydı.'],
  shuffle: ['Deste bitti, atılanlar karıştırılıyor.'],
  jump: ['{a} araya daldı!', 'Sıra mıra dinlemedi: {a} araya girdi!'],
  timeout: ['{a} düşünürken süre bitti.', 'Süre doldu, {a} donup kaldı.'],
  drawMany: ['{a} aradığını {n} kartta buldu.', '{a} çekti de çekti: {n} kart.'],
  left: ['{a} koptu. Dönene kadar yerine otomatik oynanacak.'],
  back: ['{a} geri döndü.'],
  joined: ['{a} masaya oturdu.'],
};
const URL_TEXT = (u) => u.replace(/^https?:\/\//, '').replace(/\/$/, '');

/**
 * createUI({ root, net, audio, getStage, isFlat, profile, saveProfile, onJoin, onLeave, onRestartGraphics })
 */
export function createUI(opts) {
  const { root, net, audio } = opts;
  const stage = () => opts.getStage();
  let state = null, me = null, urls = [], urlIndex = 0;
  let invite = { where: null, remote: null };   // uzaktan oynama durumu (sunucudan)
  let inviteTab = null, needCode = false, moreRules = false, target = null;
  let profile = opts.profile || { name: '', avatar: randomAvatar() };
  let screen = null;             // 'join' | 'lobby' | 'game'
  let joinInfo = '';             // giriş ekranındaki durum metni
  let status = 'closed';
  let deadline = null, turnTotal = 0;
  let moveLock = null, nextSent = false, emoteAt = 0;
  let muted = store.get('sonkart.muted') === '1';
  let show = { key: null, mode: null }; // el sonu: mode 'cinema' | 'score'
  let playersSig = '', wasMine = false, lastTick = 0;
  const names = new Map();       // ayrılanların adı bildirimde lazım
  const exprs = new Map();       // id -> { expr, until }

  const player = (id) => state?.players.find((p) => p.id === id);
  const nameOf = (id) => player(id)?.name ?? names.get(id) ?? 'Biri';
  const isHost = () => state && state.hostId === state.you;
  const click = () => audio.play('click', { gain: 0.7 });

  // --- kalıcı düğümler ---------------------------------------------------------------------------------------------------
  const live = h('div', { 'aria-live': 'polite', style: { position: 'absolute', width: '1px', height: '1px', overflow: 'hidden', 'clip-path': 'inset(50%)' } });
  const linkBar = h('div', { class: 'link-bar notch', hidden: true, role: 'status' }, h('i'), h('span', {}, 'Bağlantı koptu, yeniden bağlanıyor…'));
  const screenBox = h('div');
  const hud = h('div', { class: 'hud gone' });
  const endBox = h('div');
  const modalBox = h('div');
  root.replaceChildren(screenBox, hud, endBox, modalBox, linkBar, live);

  // --- pencereler ---------------------------------------------------------------------------------------------------------
  const setScreen = (name) => { screen = name; document.body.classList.toggle('in-game', name === 'game'); };
  let modal = null; // { key, onClose, dismiss, el, back }
  function openModal(key, sheet, { dismiss = true, soft = false, onClose = null } = {}) {
    closeModal();
    const el = h('div', { class: `layer${soft ? ' soft' : ''}`, onpointerdown: (e) => { if (dismiss && e.target === el) { e.preventDefault(); closeModal(); } } }, sheet);
    sheet.setAttribute('role', 'dialog'); sheet.setAttribute('aria-modal', soft ? 'false' : 'true');
    const back = document.activeElement;
    modal = { key, onClose, dismiss, el, back, soft };
    modalBox.replaceChildren(el);
    if (!soft) for (const x of [screenBox, hud, endBox]) x.inert = true;
    (sheet.querySelector('[data-first]') || sheet.querySelector('button, input'))?.focus({ preventScroll: true, focusVisible: false });
    return el;
  }
  function closeModal(key) {
    if (!modal || (key && modal.key !== key)) return;
    const m = modal; modal = null;
    modalBox.replaceChildren();
    for (const x of [screenBox, hud, endBox]) x.inert = false;
    if (m.back?.isConnected) m.back.focus?.({ preventScroll: true, focusVisible: false });
    m.onClose?.();
    // Menü ya da tepki çarkı bekleyen bir kararın (+4, renk) üstüne açıldıysa karar penceresi geri gelir.
    queueMicrotask(() => { if (!modal && !moveLock && state?.phase === 'playing' && screen === 'game') syncDialogs(state, true, state.turn === state.you); });
  }
  // Yan çevir ve tam ekran düğmeleri: girişte, lobide ve oyunda aynı
  const screenTools = new Set();
  function toolButtons() {
    const turn = h('button', { class: 'icon-btn notch', type: 'button', onclick: () => { click(); toggleTurn(); } });
    const full = h('button', { class: 'icon-btn notch', type: 'button', onclick: () => { click(); doFull(); } });
    for (const t of screenTools) if (!t.keep && !t.turn.isConnected) screenTools.delete(t);
    screenTools.add({ turn, full, keep: screenTools.size === 0 }); paintTools(); // ilki oyun ekranınındır, hep durur
    return [turn, full];
  }
  function paintTools() {
    for (const t of screenTools) {
      const mode = fullMode(), on = isFull(), turned = isTurned();
      t.turn.hidden = !canTurn(); t.full.hidden = !mode;
      const sig = `${turned}|${on}`; if (t.sig === sig) continue; t.sig = sig;
      for (const [b, name, text] of [[t.turn, 'turn', turned ? 'Dik çevir' : 'Yan çevir'], [t.full, on ? 'small' : 'full', on ? 'Tam ekrandan çık' : 'Tam ekran']]) { b.replaceChildren(icon(name)); b.setAttribute('aria-label', text); b.title = text; }
    }
  }
  function doFull() {
    if (fullMode() === 'var') return toggleFull();
    openModal('fullhelp', h('div', { class: 'sheet notch' }, closeBtn(), h('h2', {}, 'iPhone’da tam ekran'),
      h('p', {}, 'iPhone sayfaların kendi kendine tam ekran olmasına izin vermiyor. Çubuklar kalksın istersen oyunu ana ekrana ekle:'),
      h('ol', { class: 'steps' }, h('li', {}, 'Safari’de ', h('b', {}, 'Paylaş'), ' düğmesine dokun.'), h('li', {}, h('b', {}, 'Ana Ekrana Ekle'), ' seç.'), h('li', {}, 'Oyunu ana ekrandaki simgesinden aç.'))));
  }
  const closeBtn = () => h('button', { class: 'icon-btn notch close', 'aria-label': 'Kapat', onclick: () => { click(); closeModal(); } }, icon('close'));

  // --- gönderme kilidi: aynı hamle iki kez gitmez ----------------------------------------------------------------------------
  const moveSig = (s) => [s.phase, s.round, s.turn, s.need?.type, s.need?.amount, s.hand.length, s.top?.id, s.color, s.dir].join('|');
  function sendMove(msg) {
    if (moveLock && performance.now() < moveLock.until) return false;
    if (!net.send(msg)) { toast('Bağlantı yok, hamle gitmedi. Yeniden bağlanıyor…', '#ff5a36'); return false; }
    moveLock = { sig: moveSig(state), until: performance.now() + 2500 };
    refreshControls();
    setTimeout(() => { if (moveLock && performance.now() >= moveLock.until) { moveLock = null; if (state) applyGame(state); } }, 2550);
    return true;
  }
  const unlock = () => { moveLock = null; };

  // ==== giriş ekranı =====================================================================================================
  let previewRaf = 0;
  // rounds: oynanan el sayısı. Verilmezse (giriş ekranı) kilitli parçalar hiç gösterilmez.
  function maker({ onChange, rounds = null }) {
    const canvas = makeCanvas(260, 390);
    const hats = [], faces = [];
    let cheer = 0;
    const box = h('div', { class: 'puppet notch' }, canvas,
      h('button', { class: 'btn small', type: 'button', 'aria-label': 'Rastgele karakter', onclick: () => { click(); profile.avatar = openAvatar(rounds ?? 0); sync(); } }, icon('dice'), 'Rastgele'));
    const groups = [];
    const group = (key, label, make) => {
      const row = h('div', { class: 'opt-row', role: 'radiogroup', 'aria-label': label });
      const list = AVATAR_OPTIONS[key].filter((v) => rounds !== null || unlocked(key, v, 0) || profile.avatar[key] === v);
      const items = list.map((v, i) => {
        const b = make(v, i);
        b.setAttribute('role', 'radio'); b.type = 'button';
        if (rounds !== null && !unlocked(key, v, rounds)) {
          const n = UNLOCKS[key][v];
          b.classList.add('locked'); b.append(h('span', { class: 'lock' }, icon('lock'), `${n} el`));
          b.setAttribute('aria-label', `${(key === 'hat' ? HAT : DANCE)[v]}, kilitli: ${n} el oynayınca açılır`);
          b.addEventListener('click', () => { audio.play('error', { gain: 0.5 }); toast(`${(key === 'hat' ? HAT : DANCE)[v]} ${n} el oynayınca açılır. Şu ana kadar ${rounds} el oynadın.`, null, 'lock'); });
          return [v, b];
        }
        b.addEventListener('click', () => { click(); profile.avatar = { ...profile.avatar, [key]: v }; cheer = performance.now(); sync(); });
        return [v, b];
      });
      row.append(...items.map((x) => x[1]));
      groups.push([key, items]);
      return h('div', { class: 'opt' }, h('span', {}, label), row);
    };
    const swatch = (what) => (v, i) => h('button', { class: 'swatch', 'aria-label': `${what} ${i + 1}`, style: { '--c': v } }, h('i'));
    const FACE = { smug: 'Ukala', dopey: 'Şapşal', angry: 'Sinirli', sleepy: 'Uykulu', crazy: 'Çılgın' };
    const thumb = (list, map) => (v) => { const c = makeCanvas(50, 50); list.push([v, c]); return h('button', { class: 'thumb notch', 'aria-label': map[v], title: map[v] }, c); };
    const options = [
      group('face', 'Surat', thumb(faces, FACE)), group('hat', 'Kafa', thumb(hats, HAT)),
      group('skin', 'Ten', swatch('Ten')), group('shirt', 'Tişört', swatch('Tişört')), group('pants', 'Pantolon', swatch('Pantolon')),
      group('dance', 'Kazanınca dansın', (v) => h('button', { class: 'chip notch' }, DANCE[v])),
    ];
    function sync() {
      for (const [key, items] of groups) for (const [v, b] of items) b.setAttribute('aria-checked', String(profile.avatar[key] === v));
      for (const [v, c] of hats) headView({ ...profile.avatar, hat: v }, 50, { target: c });
      for (const [v, c] of faces) headView({ ...profile.avatar, face: v, hat: 'none' }, 50, { target: c });
      onChange?.();
    }
    const paint = () => {
      if (!canvas.isConnected) { previewRaf = 0; return; }
      previewRaf = requestAnimationFrame(paint);
      const now = performance.now(), ctx = canvas.getContext('2d');
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      drawAvatar(ctx, profile.avatar, canvas.width, canvas.height, { pose: now - cheer < 900 ? 'wave' : 'idle', t: REDUCED.matches ? 1 : now / 1000 });
    };
    sync();
    cancelAnimationFrame(previewRaf);
    previewRaf = requestAnimationFrame(paint);
    return { box, options };
  }
  function nameField() {
    const input = h('input', {
      type: 'text', maxlength: '14', autocomplete: 'off', autocapitalize: 'words', spellcheck: 'false', enterkeyhint: 'go', value: profile.name, placeholder: 'Adını yaz', 'aria-label': 'Adın',
    });
    input.value = profile.name;
    input.addEventListener('input', () => { profile.name = input.value; });
    return { input, el: h('label', { class: 'field' }, h('span', {}, 'Adın'), input) };
  }
  const finalName = (input) => {
    const n = input.value.replace(/\s+/g, ' ').trim().slice(0, 14) || randomName();
    profile.name = n; input.value = n;
    return n;
  };

  function showJoin(message = '') {
    joinInfo = message;
    if (screen === 'join') { paintJoin(); return; }
    setScreen('join');
    hud.classList.add('gone'); endBox.replaceChildren(); show = { key: null, mode: null }; closeModal();
    const field = nameField();
    if (!profile.name) { profile.name = randomName(); field.input.value = profile.name; }
    const m = maker({});
    const info = h('p', { class: 'join-error', role: 'status' });
    const codeIn = h('input', { type: 'text', maxlength: '8', autocomplete: 'off', autocapitalize: 'characters', spellcheck: 'false', placeholder: 'ör. K7M4R2', 'aria-label': 'Oda kodu' });
    const codeBox = h('label', { class: 'field code-field', hidden: true }, h('span'), codeIn);
    codeIn.addEventListener('input', () => paintJoin());
    const go = h('button', { class: 'btn hot big', type: 'submit' }, 'OYNA');
    const form = h('form', {
      class: 'screen join', novalidate: true,
      onsubmit: (e) => {
        e.preventDefault();
        opts.onGesture(); // ses bu dokunuşla açılır
        click();
        finalName(field.input); field.input.blur();
        opts.saveProfile(profile);
        const code = codeIn.value.replace(/[^A-Za-z0-9]/g, '');
        if ((needCode || code) && code.length < 4) { joinInfo = 'Oda kodunu yaz.'; paintJoin(); codeIn.focus(); return; }
        joinInfo = ''; opts.onJoin(profile, code || null); paintJoin();
      },
    },
    h('div', { class: 'join-tools' }, ...toolButtons()),
    h('div', { class: 'join-box' }, logoView(),
      h('p', { class: 'lead' }, 'Elini ilk bitiren dans eder. Kalanlar ölür, hem de her seferinde başka türlü.'),
      h('div', { class: 'join-grid' }, m.box, h('div', { class: 'maker' }, field.el, ...m.options)),
      h('div', { class: 'join-go' }, codeBox, info, go)));
    screenBox.replaceChildren(form);
    screenBox.join = { info, go, codeBox, codeIn };
    paintJoin();
    audio.music('lobby');
  }
  function paintJoin() {
    const j = screenBox.join;
    if (!j) return;
    const queued = status === 'waiting' && /sürüyor/.test(joinInfo); // maç bitince sunucu kendiliğinden oturtur
    const busy = queued || (status === 'connecting' && !joinInfo);
    // Adresli sürümde linksiz gelen ya kendi masasını açar ya da kodu yazıp arkadaşınınkine girer.
    const choose = opts.web && !net.guest, typed = j.codeIn.value.trim().length > 0;
    j.go.textContent = queued ? 'Sıra bekleniyor…' : busy ? 'Bağlanıyor…' : status === 'waiting' ? 'Yeniden dene' : opts.web ? (choose && !typed ? 'MASA AÇ' : 'MASAYA GİR') : 'OYNA';
    j.go.disabled = busy;
    j.codeBox.hidden = !needCode && !choose;
    j.codeBox.firstChild.textContent = choose && !needCode ? 'Oda kodu (arkadaşının masasına gireceksen)' : 'Oda kodu (linki atan kişinin ekranında yazar)';
    j.info.textContent = joinInfo || (status === 'connecting' && net.reason) || (status === 'offline' ? net.reason || 'Oyuna ulaşılamıyor, deneniyor. Oyunun açık olduğu bilgisayar açık mı? Link eskiyse yenisini iste.' : '');
  }

  // ==== lobi ===============================================================================================================
  let lobbyUi = null;
  function showLobby() {
    if (screen !== 'lobby') {
      setScreen('lobby');
      hud.classList.add('gone'); endBox.replaceChildren(); show = { key: null, mode: null };
      if (modal && !['profile', 'help', 'menu'].includes(modal.key)) closeModal();
      const people = h('ul', { class: 'people' }), act = h('div', { class: 'people-act' }), title = h('h2');
      const old = h('p', { class: 'warn old', hidden: true }, 'Eski Son Kart penceresi hâlâ açık. Karışmasın diye o siyah pencereyi kapat.');
      const inviteBox = h('div', { class: 'invite-box' }), tabs = h('div', { class: 'tabs', role: 'tablist' });
      const inviteEl = h('section', { class: 'panel notch invite' }, h('h2', {}, 'Arkadaşlarını çağır'), old, tabs, inviteBox);
      const boardBox = h('div');
      const rulesBox = h('div');
      const start = h('button', { class: 'btn go big', type: 'button', onclick: () => { audio.play('click'); net.send({ t: 'start' }); } }, 'Başlat');
      const foot = h('p');
      const soundBtn = h('button', { class: 'icon-btn notch', type: 'button', onclick: toggleMute });
      screenBox.replaceChildren(h('div', { class: 'screen lobby' },
        h('header', { class: 'lobby-top' }, h('div', { class: 'brand' }, logoView(60), h('small', {}, `Sürüm ${VERSION}`)), h('div', { class: 'tools' }, ...toolButtons(),
          h('button', { class: 'icon-btn notch', type: 'button', 'aria-label': 'Nasıl oynanır', onclick: () => { click(); openHelp(); } }, icon('help')), soundBtn,
          h('button', { class: 'icon-btn notch', type: 'button', 'aria-label': 'Masadan ayrıl', onclick: () => { click(); confirmLeave(); } }, icon('door')))),
        h('div', { class: 'lobby-grid' }, h('div', { class: 'lobby-col' }, inviteEl, h('section', { class: 'panel notch board-panel' }, h('h2', {}, 'Şampiyonlar', h('small', {}, '')), boardBox)), h('div', { class: 'lobby-col' },
          h('section', { class: 'panel notch people-panel' }, title, people, act),
          h('section', { class: 'panel notch rules-panel' }, h('h2', {}, 'Oyun modu', h('small', {}, '')), rulesBox))),
        h('footer', { class: 'lobby-foot' }, start, foot)));
      lobbyUi = { people, act, title, tabs, old, inviteBox, boardBox, rulesBox, start, foot, soundBtn, sig: {} };
      delete screenBox.join;
      paintMute();
      audio.music('lobby');
    }
    paintLobby();
  }
  // Yalnızca değişen bölümü yeniler ki odak ve kaydırma bozulmasın.
  function part(name, sig, draw) {
    const s = JSON.stringify(sig);
    if (lobbyUi.sig[name] === s) return;
    lobbyUi.sig[name] = s;
    draw();
  }
  function paintLobby() {
    const s = state, L = lobbyUi, host = isHost();
    part('people', [s.players, s.hostId, s.you], () => {
      L.title.replaceChildren('Masadakiler', h('small', {}, `${s.players.length} / 6`));
      const rows = s.players.map((p) => {
        const tags = [p.id === s.you && 'Sen', p.id === s.hostId && 'Oda sahibi', p.bot && 'Bot', !p.connected && 'Bağlantısı koptu', p.connected && p.far && 'Uzaktan', p.title, p.streak > 1 && `${p.streak} el üst üste kazandı`].filter(Boolean).join(' · ');
        return h('li', { class: `person notch${p.id === s.you ? ' me' : ''}${p.connected ? '' : ' off'}` }, headView(p.avatar, 52),
          h('div', { style: { 'min-width': '0' } }, h('b', {}, p.name), h('small', {}, tags || 'Hazır')),
          p.id === s.you
            ? h('button', { class: 'icon-btn notch', type: 'button', 'aria-label': 'Karakterini düzenle', onclick: () => { click(); openProfile(); } }, icon('edit'))
            : host && h('button', { class: 'icon-btn notch', type: 'button', 'aria-label': `${ek(p.name, 'i')} çıkar`, onclick: () => { click(); net.send({ t: 'kick', id: p.id }); } }, icon('close')));
      });
      if (s.players.length < 3) rows.push(h('li', { class: 'seat-empty' }, s.players.length < 2 ? 'Arkadaşlarını bekliyoruz. Beklemeyi sevmiyorsan bot ekle.' : 'Bir kişilik yer daha var.'));
      L.people.replaceChildren(...rows);
      L.act.replaceChildren(...(host && s.players.length < 6 ? [h('button', { class: 'btn small', type: 'button', onclick: () => { click(); net.send({ t: 'addBot' }); } }, icon('add'), 'Bot ekle')] : []));
    });
    paintInvite();
    part('board', [s.board, s.progress, host && invite.where === 'local'], paintBoard);
    part('rules', [s.rules, host, moreRules], () => {
      const r = { ...DEFAULT_RULES, ...s.rules };
      const set = (patch) => { click(); net.send({ t: 'rules', rules: { ...r, ...patch } }); };
      const seg = (key, label, opts) => h('div', { class: 'rule', role: 'radiogroup', 'aria-label': label }, h('b', {}, label), h('div', { class: 'seg' },
        ...(opts.some(([v]) => v === r[key]) ? opts : [...opts, [r[key], String(r[key])]]).map(([v, text]) => h('button', { class: 'chip notch', type: 'button', role: 'radio', disabled: !host, 'aria-checked': String(r[key] === v), onclick: () => set({ [key]: v }) }, text))));
      const focus = document.activeElement?.dataset?.rule;
      const same = (m) => Object.entries(m.rules).every(([k, v]) => r[k] === v);
      const mode = MODES.find(same);
      const more = h('button', { class: 'btn small more', type: 'button', 'aria-expanded': String(moreRules), onclick: () => { click(); moreRules = !moreRules; paintLobby(); } }, moreRules ? 'Ayrıntıları gizle' : 'Kuralları tek tek ayarla');
      L.rulesBox.replaceChildren(
        h('div', { class: 'modes', role: 'radiogroup', 'aria-label': 'Oyun modu' }, ...MODES.map((m) => h('button', { class: 'mode notch', type: 'button', role: 'radio', disabled: !host, 'aria-checked': String(m === mode), onclick: () => { click(); net.send({ t: 'rules', rules: m.rules }); } }, h('b', {}, m.label), h('small', {}, m.text)))),
        ...(mode ? [] : [h('p', { class: 'mode-note' }, 'Özel ayar: kurallar tek tek değiştirildi.')]), more,
        ...(!moreRules ? [] : [...RULE_INFO.map(([key, label, text]) => h('button', { class: 'rule', type: 'button', role: 'switch', 'data-rule': key, disabled: !host, 'aria-checked': String(!!r[key]), onclick: () => set({ [key]: !r[key] }) },
          h('span', {}, h('b', {}, label), h('small', {}, text)), h('i', { class: 'switch' }))),
        seg('handSize', 'Dağıtılan kart', [[5, '5 kart'], [7, '7 kart']]),
        seg('turnSeconds', 'Hamle süresi', [[15, '15 sn'], [30, '30 sn'], [60, '60 sn'], [0, 'Sınırsız']]),
        seg('targetScore', 'Maçı bitiren puan', [[150, '150'], [300, '300'], [500, '500']])]));
      if (focus) L.rulesBox.querySelector(`[data-rule="${focus}"]`)?.focus({ preventScroll: true });
      L.rulesBox.previousElementSibling.lastChild.textContent = host ? '' : 'Oda sahibi değiştirebilir';
    });
    const enough = s.players.length >= 2;
    L.start.hidden = !host;
    L.start.disabled = !enough;
    L.foot.textContent = host ? (enough ? '' : 'Başlamak için en az 2 oyuncu gerekli.') : `${ek(nameOf(s.hostId), 'in')} başlatması bekleniyor…`;
    L.foot.hidden = !L.foot.textContent;
  }
  // ---- davet: aynı evde (Wi-Fi adresi) ve başka evde (internet linki) ----
  function qrView(text) {
    const q = qrcode(0, 'M'); q.addData(text); q.make();
    const n = q.getModuleCount(), quiet = 3, scale = 8, c = h('canvas', { role: 'img', 'aria-label': 'Katılma karekodu' });
    c.width = c.height = (n + quiet * 2) * scale;
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height); ctx.fillStyle = '#0c0c11';
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (q.isDark(y, x)) ctx.fillRect((x + quiet) * scale, (y + quiet) * scale, scale, scale);
    return h('div', { class: 'qr' }, c);
  }
  async function copyText(text) {
    let ok = false;
    try { await navigator.clipboard.writeText(text); ok = true; } catch { // düz http'de pano yok: seçip kopyala
      try { const t = h('textarea', { class: 'copy-box', readonly: true }); t.value = text; root.append(t); t.select(); t.setSelectionRange(0, text.length); ok = document.execCommand('copy'); t.remove(); } catch { /* elle kopyalanır */ }
    }
    toast(ok ? 'Link kopyalandı. Arkadaşına yapıştır.' : 'Kopyalanamadı. Linki basılı tutup kopyala.', ok ? '#6fdb82' : null, 'copy');
  }
  const inviteText = (url) => `SON KART oynuyoruz, gel! Linke dokun, adını yaz, ${opts.web ? 'MASAYA GİR' : 'OYNA'}'${opts.web ? 'e' : 'ya'} bas: ${url}`;
  function linkBlock(url, full, code = null) {
    return [qrView(url),
      h('div', { class: 'share' },
        h('button', { class: 'btn small bone', type: 'button', onclick: () => { click(); copyText(url); } }, icon('copy'), 'Kopyala'),
        h('a', { class: 'btn small', href: `https://wa.me/?text=${encodeURIComponent(inviteText(url))}`, target: '_blank', rel: 'noopener noreferrer', onclick: () => click() }, icon('send'), 'WhatsApp’tan at')),
      h('div', { class: `addr${code ? ' long' : ''}` }, full), code && h('p', { class: 'code' }, 'Oda kodu: ', h('b', {}, code))];
  }
  function paintInvite() {
    const L = lobbyUi, r = invite.remote, far = invite.where === 'remote';
    if (!L) return;
    const canFar = !!r && r.supported && (r.can && isHost() || !!r.url);
    const tab = far || (!urls.length) ? 'far' : !canFar ? 'home' : inviteTab ?? 'far';
    part('invite', [urls, urlIndex, r, tab, far, canFar, invite.oldPort], () => {
      L.old.hidden = !invite.oldPort;
      const show = (t) => () => { click(); inviteTab = t; paintInvite(); };
      L.tabs.hidden = far || !canFar;
      L.tabs.replaceChildren(
        h('button', { class: 'tab notch', type: 'button', role: 'tab', 'aria-selected': String(tab === 'far'), onclick: show('far') }, icon('globe'), h('span', {}, h('b', {}, 'Başka evde'), h('small', {}, r?.url ? 'Link açık' : 'Arkadaşların'))),
        h('button', { class: 'tab notch', type: 'button', role: 'tab', 'aria-selected': String(tab === 'home'), onclick: show('home') }, icon('home'), h('span', {}, h('b', {}, 'Aynı evde'), h('small', {}, 'Annen, kardeşin'))));
      if (tab === 'home') {
        const url = urls[urlIndex] || location.origin;
        L.inviteBox.replaceChildren(...linkBlock(url, URL_TEXT(url)).filter(Boolean),
          ...(urls.length > 1 ? [h('div', { class: 'addr-pick', role: 'radiogroup', 'aria-label': 'Adres seç' }, ...urls.map((u, i) => h('button', { class: 'chip notch', type: 'button', role: 'radio', 'aria-checked': String(i === urlIndex), onclick: () => { click(); urlIndex = i; paintInvite(); } }, URL_TEXT(u))))] : []),
          h('p', {}, `Bu bilgisayarla aynı Wi‑Fi’deki telefon ya da tablet karekodu okutsun.${urls.length > 1 ? ' Açılmazsa diğer adresi dene.' : ''}`));
        return;
      }
      const act = (text, fn, cls = 'hot') => h('button', { class: `btn ${cls}`, type: 'button', onclick: () => { click(); fn(); } }, text);
      const open = () => (r.needsDownload ? askDownload() : net.send({ t: 'remote', open: true }));
      const box = [];
      if (r?.url) {
        box.push(...linkBlock(r.url, URL_TEXT(r.url).replace(/\/?#.*$/, ''), r.code).filter(Boolean));
        box.push(h('p', { class: r.unsure || r.state === 'lost' ? 'warn' : '' }, r.state === 'lost' ? r.msg : r.unsure ? 'Link açıldı ama henüz cevap vermiyor. Birkaç dakika sürebilir, sonra dene.' : opts.web ? `Bu link herkes için: başka evdeki arkadaşın da evdeki annen de bununla girer.${isHost() ? ' Masa senin sayfanda kurulu, oyun boyunca bu sayfa açık kalsın.' : ''}` : 'Bu link herkeste çalışır: başka evdeki arkadaşın da evdeki annen de bununla girebilir. Oyunu her açışında link değişir.'));
        if (r.can && isHost()) box.push(h('button', { class: 'btn small quiet', type: 'button', onclick: () => confirmBox('Link kapansın mı?', 'Uzaktan girenlerin bağlantısı kesilir. İstediğin zaman yeni link açabilirsin.', 'Linki kapat', () => net.send({ t: 'remote', open: false })) }, 'Linki kapat'));
      } else if (!r?.can || !isHost()) box.push(h('p', {}, 'Davet linki şu an hazır değil.'));
      else if (r.state === 'download') {
        const k = Math.round((r.progress || 0) * 100);
        box.push(h('p', { class: 'big' }, `Araç indiriliyor: %${k}`), h('div', { class: 'progress' }, h('i', { style: { width: `${k}%` } })), h('p', {}, 'Bu yalnızca ilk seferde olur.'), act('Vazgeç', () => net.send({ t: 'remote', open: false }), 'small'));
      } else if (r.state === 'start' || r.state === 'check') {
        box.push(h('p', { class: 'big' }, h('i', { class: 'spin' }), r.state === 'check' ? 'Link alındı, çalıştığı deneniyor…' : 'Link hazırlanıyor…'), h('p', {}, r.msg || 'Hazır olunca burada çıkacak.'), act('Vazgeç', () => net.send({ t: 'remote', open: false }), 'small'));
      } else if (r.state === 'error') box.push(h('p', { class: 'warn' }, r.msg), act('Yeniden dene', open));
      else box.push(h('p', { class: 'big' }, 'Arkadaşın kendi evinden, telefonuyla girsin.'), h('p', {}, 'Bir link çıkar, WhatsApp’tan atarsın. Arkadaşın hesap açmaz, bir şey kurmaz.'), act('Link oluştur', open));
      L.inviteBox.replaceChildren(...box);
    });
  }
  function askDownload() {
    openModal('download', h('div', { class: 'sheet notch' }, closeBtn(), h('h2', {}, 'Küçük bir araç indirilecek'),
      h('p', {}, 'Başka evden girilebilmesi için bilgisayarına Cloudflare’in ücretsiz aracı “cloudflared” indirilir (yaklaşık 55 MB, bir kez). Cloudflare’in kendi GitHub sayfasından gelir, bozulmadığı kontrol edilir ve yalnızca oyun açıkken çalışır.'),
      h('p', {}, 'Link açıkken, linki bilen biri oda koduyla masaya girebilir. Bilgisayarındaki başka hiçbir şeyi göremez.'),
      h('p', {}, 'İndirip açarsan ', h('a', { href: 'https://www.cloudflare.com/website-terms/', target: '_blank', rel: 'noopener noreferrer' }, 'Cloudflare’in kullanım şartları'), ' geçerli olur.'),
      h('div', { class: 'choices' },
        h('button', { class: 'btn', type: 'button', 'data-first': '', onclick: () => { click(); closeModal(); } }, 'Vazgeç'),
        h('button', { class: 'btn hot', type: 'button', onclick: () => { click(); closeModal(); net.send({ t: 'remote', open: true, consent: true }); } }, 'İndir ve aç'))));
  }

  // ---- kalıcı skorlar ve sıradaki ödül ----
  function paintBoard() {
    const L = lobbyUi, { board = [], progress: p } = state;
    const next = p && REWARDS.find(([n]) => n > p.rounds), prev = next ? REWARDS.findLast(([n]) => n <= p.rounds)?.[0] ?? 0 : 0;
    const rank = p && TITLES.find(([n]) => n > p.wins);
    L.boardBox.replaceChildren(
      ...(next ? [h('div', { class: 'next-gift' }, icon('gift'), h('div', {}, h('b', {}, `${next[1]}: ${next[0] - p.rounds} el kaldı`), h('div', { class: 'progress' }, h('i', { style: { width: `${Math.round(((p.rounds - prev) / (next[0] - prev)) * 100)}%` } })), h('small', {}, rank ? `Kazansan da kaybetsen de sayılır. ${rank[1]} unvanına ${rank[0] - p.wins} galibiyet.` : 'Kazansan da kaybetsen de sayılır.')))] : []),
      board.length ? h('ol', { class: 'board' }, ...board.map((x, i) => h('li', {}, h('i', {}, String(i + 1)), h('span', {}, h('b', {}, x.name), h('small', {}, x.title)), h('em', {}, `${x.wins} galibiyet`, h('small', {}, x.best > 1 ? `en uzun seri ${x.best}` : `${x.rounds} el`))))) : h('p', { class: 'mode-note' }, 'İlk el bitince burada galibiyetler birikmeye başlar. Oyunu kapatsan da silinmez.'),
      ...(board.length && isHost() && invite.where === 'local' ? [h('button', { class: 'btn small quiet', type: 'button', onclick: () => confirmBox('Skorlar silinsin mi?', 'Bütün galibiyetler, seriler ve açılan şapkalar silinir. Geri alınamaz.', 'Hepsini sil', () => net.send({ t: 'clearBoard' })) }, 'Skorları sıfırla')] : []));
  }
  function openProfile() {
    const before = JSON.stringify(profile);
    const field = nameField(), m = maker({ rounds: state?.progress?.rounds ?? 0 });
    const save = () => {
      finalName(field.input); opts.saveProfile(profile);
      if (JSON.stringify(profile) !== before) net.updateProfile(profile);
    };
    openModal('profile', h('div', { class: 'sheet notch help' }, closeBtn(), h('h2', {}, 'Karakterin'),
      h('div', { class: 'join-grid', style: { 'margin-top': '12px' } }, m.box, h('div', { class: 'maker' }, field.el, ...m.options)),
      h('div', { style: { 'margin-top': '16px', display: 'grid' } }, h('button', { class: 'btn hot', type: 'button', onclick: () => { click(); closeModal(); } }, 'Kaydet'))), { onClose: save });
  }

  // ==== menü, yardım ========================================================================================================
  function toggleMute() {
    muted = !muted;
    store.set('sonkart.muted', muted ? '1' : '0');
    audio.setMuted(muted); opts.onGesture();
    if (!muted) click();
    paintMute();
  }
  function paintMute() {
    if (!lobbyUi?.soundBtn) return;
    lobbyUi.soundBtn.replaceChildren(icon(muted ? 'mute' : 'sound'));
    lobbyUi.soundBtn.setAttribute('aria-label', muted ? 'Sesi aç' : 'Sesi kapat');
  }
  function openMenu() {
    const item = (ic, text, fn, extra) => h('button', { class: 'btn', type: 'button', onclick: () => { click(); fn(); } }, icon(ic), text, extra && h('small', {}, extra));
    const again = (fn) => () => { fn(); openMenu(); };
    openModal('menu', h('div', { class: 'sheet notch' }, closeBtn(), h('h2', {}, 'Menü'), h('div', { class: 'menu' },
      item(muted ? 'mute' : 'sound', 'Ses', again(toggleMute), muted ? 'Kapalı' : 'Açık'),
      canTurn() && item('turn', isTurned() ? 'Dik çevir' : 'Yan çevir', () => { closeModal(); toggleTurn(); }),
      fullMode() && item('full', 'Tam ekran', () => { closeModal(); doFull(); }, fullMode() === 'var' ? (isFull() ? 'Açık' : 'Kapalı') : null),
      item('gfx', 'Görüntü', again(() => opts.onCycleGraphics()), opts.graphicsLabel()),
      item('help', 'Nasıl oynanır', openHelp),
      isHost() && screen === 'game' && item('users', 'Herkesi lobiye götür', () => confirmBox('Maç bitsin mi?', 'Puanlar silinir, herkes lobiye döner.', 'Lobiye dön', () => net.send({ t: 'lobby' }))),
      item('door', 'Masadan ayrıl', confirmLeave))));
  }
  function confirmBox(title, text, yes, fn) {
    openModal('confirm', h('div', { class: 'sheet notch' }, h('h2', {}, title), h('p', {}, text), h('div', { class: 'choices' },
      h('button', { class: 'btn', type: 'button', 'data-first': '', onclick: () => { click(); closeModal(); } }, 'Vazgeç'),
      h('button', { class: 'btn hot', type: 'button', onclick: () => { click(); closeModal(); fn(); } }, yes))));
  }
  const confirmLeave = () => confirmBox('Masadan ayrılıyor musun?', opts.web && invite.where === 'local' ? 'Masa senin sayfanda kurulu. Sen ayrılırsan herkesin oyunu biter.' : screen === 'game' ? 'Yerine otomatik oynanır. Aynı cihazdan dönersen koltuğun seni bekler.' : 'İstediğin zaman geri gelebilirsin.', 'Ayrıl', () => {
    closeModal(); opts.onLeave(); state = null; me = null; playersSig = ''; showJoin();
  });
  function openHelp() {
    const pics = (...list) => h('div', { class: 'pics' }, ...list.map(([c, color]) => cardView(c, 46, { color })));
    const row = (p, b, text) => h('div', { class: 'help-item' }, p, h('div', {}, h('b', {}, b), h('p', {}, text)));
    openModal('help', h('div', { class: 'sheet notch help' }, closeBtn(), h('h2', {}, 'Nasıl oynanır'),
      h('p', {}, 'Elindeki kartları ilk bitiren kazanır.'),
      h('div', { class: 'help-list' },
        row(pics([{ c: 'buz', v: '5' }], [{ c: 'kor', v: '5' }]), 'Eşleştir', 'Ortadaki kartla aynı renkten ya da aynı işaretten bir kart at. Atamıyorsan (ya da istemiyorsan) bir kart çek; çektiğin uyuyorsa hemen atabilirsin.'),
        row(pics([{ c: 'lanet', v: 'skip' }], [{ c: 'zehir', v: 'rev' }]), 'Atla ve yön', 'Atla kartı sıradakini oynatmaz. Yön kartı oyunu ters çevirir; iki kişiyken atla gibi çalışır.'),
        row(pics([{ c: 'kor', v: '+2' }]), 'Artı iki', 'Sıradaki 2 kart çeker ve sırasını kaybeder.'),
        row(pics([{ c: null, v: 'wild' }, null]), 'Renk seç', 'Her zaman atılır. Yeni rengi sen seçersin.'),
        row(pics([{ c: null, v: '+4' }, null]), 'Artı dört', 'Rengi seçersin, sıradaki 4 çeker. Kural olarak elinde ortadaki renkten kart yokken atılır; blöf yapabilirsin. Rakibin itiraz ederse ve blöfsen 4 kartı sen çekersin. Değilsen itiraz eden 6 çeker.'),
        row(pics([{ c: 'kor', v: 'herkes' }], [{ c: 'buz', v: 'bomba' }]), 'Herkes çeksin ve Bomba', 'Parti kartları açıksa çıkar. Biri senden başka herkese 1 kart çektirir, öbürü rastgele bir rakipte patlayıp 3 kart çektirir.'),
        row(pics([{ c: 'zehir', v: 'takas' }], [{ c: 'lanet', v: 'temizlik' }]), 'El takası ve Temizlik', 'El takasında seçtiğin kişiyle ellerinizi değişirsiniz. Temizlik, elindeki o renkten bütün kartları masaya yollar.'),
        row(h('canvas', { width: 1, height: 1, class: 'mascot' }), 'SON KART!', 'Tek kartın kalırken düğmeye bas. Unutursan, sıradaki hamle yapmadan seni yakalayan sana 2 kart çektirir.')),
      h('p', { style: { 'margin-top': '16px' }, class: 'keys' }, 'Bir kartın ne yaptığını unuttuysan üstüne gel ya da basılı tut. Klavye: ok tuşları kart seçer, Enter atar, D çeker, P pas geçer, Boşluk SON KART! der, E tepki açar.')));
    const c = modal.el.querySelector('.mascot');
    c.width = 60 * dpr(); c.height = 60 * dpr(); c.style.width = c.style.height = '60px';
    drawMascot(c.getContext('2d'), c.width / 2, c.height / 2, c.width * 0.42);
    if (window.matchMedia('(hover: none)').matches) modal.el.querySelector('.keys').remove();
  }

  // ==== oyun HUD'u =========================================================================================================
  const G = {};
  (function buildHud() {
    G.banner = h('div', { class: 'banner notch' });
    G.bannerText = h('span', { class: 't' }); G.bannerSub = h('small'); G.bar = h('i', { class: 'bar' });
    G.banner.append(h('div', { style: { 'max-width': '100%', 'min-width': '0', display: 'grid' } }, G.bannerText, G.bannerSub), G.bar);
    const top = h('header', { class: 'topbar' },
      h('div', { class: 'group' }, h('button', { class: 'icon-btn notch', type: 'button', 'aria-label': 'Menü', onclick: () => { click(); openMenu(); } }, icon('menu'))),
      G.banner,
      G.side = h('div', { class: 'group tools' }, h('button', { class: 'icon-btn notch', type: 'button', 'aria-label': 'Tepki gönder', onclick: () => { click(); openWheel(); } }, icon('face')), ...toolButtons()));
    G.topCard = h('canvas'); G.now = h('div', { class: 'now notch' }); G.dir = h('div', { class: 'dir' }, icon('dir'), h('span')); G.owed = h('div', { class: 'owed', hidden: true });
    G.twist = h('div', { class: 'twist', hidden: true });
    G.info = h('div', { class: 'info' }, G.topCard, h('div', { class: 'color-chip' }, G.now, G.dir, G.owed, G.twist));
    G.tip = h('div', { class: 'tip notch', hidden: true }); G.fx = h('div', { class: 'fx' });
    G.plates = h('div', { class: 'plates' });
    G.toasts = h('div', { class: 'toasts' });
    G.tray = h('div', { class: 'tray' });
    G.hint = h('div', { class: 'hint' });
    G.meBox = h('div', { class: 'side left' });
    G.drawLbl = h('span'); G.drawSub = h('small'); G.drawPic = h('canvas');
    G.draw = h('button', { class: 'btn draw-btn', type: 'button', onclick: doDraw }, G.drawPic, h('span', { class: 'lbl' }, G.drawLbl, G.drawSub));
    G.pass = h('button', { class: 'btn pass-btn', type: 'button', onclick: doPass }, 'Pas geç');
    G.row = h('div', { class: 'row' }, G.meBox, h('div', { class: 'side right' }, G.pass, G.draw));
    G.hand = h('div', { class: 'hand', role: 'group', 'aria-label': 'Elin' });
    G.dock = h('div', { class: 'dock' }, G.tip, G.tray, G.hint, G.row, G.hand);
    hud.append(top, G.info, G.plates, G.toasts, G.dock, G.fx);
  }());
  // Özel kart seçiliyken ne yaptığını söyler (üstüne gelince, dokununca ya da basılı tutunca)
  function paintTip() {
    const card = state && screen === 'game' && hand.focusId != null && state.hand.find((c) => c.id === hand.focusId), text = card && CARD_INFO[card.v];
    G.tip.hidden = !text;
    hud.classList.toggle('tipped', !!text);
    if (text) G.tip.replaceChildren(h('b', {}, VALUE_LABEL[card.v]), ` ${text}`);
  }
  const plates = new Map();
  const hand = new Hand(G.hand, { onPlay: tryPlay, onFocus: () => { paintHint(); paintTip(); } });

  function makePlate(p) {
    const face = headView(p.avatar, 49);
    const ring = svg('0 0 48 48', 'ring', ['circle', { cx: 24, cy: 24, r: 21.5 }], ['circle', { cx: 24, cy: 24, r: 21.5, class: 'left', pathLength: 100 }]);
    const nm = h('b'), num = h('span'), score = h('span', { class: 'sc' }), tag = h('div', { class: 'tag', hidden: true });
    const el = h('div', { class: 'plate notch', 'data-id': p.id, onclick: () => { if (p.id !== me && state?.phase === 'playing') { click(); openWheel(p.id); } } }, tag, h('div', { class: 'faceplate' }, face, ring),
      h('div', { class: 'who' }, nm, h('div', { class: 'meta' }, h('span', { class: 'count' }, h('i'), num), score)));
    return { el, face, ring: ring.lastChild, nm, num, score, tag, avatar: null, expr: null };
  }
  function paintPlates() {
    const s = state, ids = new Set(s.players.map((p) => p.id));
    G.plates.classList.toggle('snug', s.players.length === 4 && view.W < 480);
    G.plates.classList.toggle('tight', s.players.length > 4 && Math.min(view.W, view.H * 1.7) < 760);
    for (const [id, pl] of plates) if (!ids.has(id)) { pl.el.remove(); plates.delete(id); }
    for (const p of s.players) {
      const mine = p.id === s.you;
      let pl = plates.get(p.id);
      if (!pl) { pl = makePlate(p); plates.set(p.id, pl); }
      const parent = mine ? G.meBox : G.plates;
      if (pl.el.parentNode !== parent) { parent.append(pl.el); pl.el.style.transform = ''; }
      pl.el.classList.toggle('me', mine);
      pl.el.classList.toggle('turn', s.turn === p.id);
      pl.el.classList.toggle('one', p.count === 1);
      pl.el.classList.toggle('off', !p.connected);
      pl.nm.textContent = mine ? 'Sen' : p.name;
      pl.num.textContent = String(p.count);
      pl.score.textContent = `${p.score} puan`;
      const tag = !p.connected ? 'Koptu' : p.called && p.count === 1 ? 'SON KART!' : '';
      pl.tag.textContent = tag; pl.tag.hidden = !tag; pl.tag.classList.toggle('quiet', !p.connected);
      pl.el.setAttribute('aria-label', `${p.name}, ${p.count} kart, ${p.score} puan`);
      paintFace(p, pl);
    }
  }
  function paintFace(p, pl) {
    const x = exprs.get(p.id), expr = x && x.until > performance.now() ? x.expr : null;
    const sig = JSON.stringify([p.avatar, expr]);
    if (pl.sig === sig) return;
    pl.sig = sig;
    headView(p.avatar, 49, { expr, target: pl.face });
  }
  function react(id, expr, ms = 2300) {
    exprs.set(id, { expr, until: performance.now() + ms });
    const p = player(id), pl = plates.get(id);
    if (!p || !pl) return;
    paintFace(p, pl);
    pl.el.classList.remove('pop'); pl.el.getBoundingClientRect(); pl.el.classList.add('pop');
    setTimeout(() => { const q = player(id); if (q && plates.get(id) === pl) paintFace(q, pl); }, ms + 30);
  }

  // İsim etiketleri sahnedeki kuklaları izler; üst çubuk, bilgi kutusu ve elin üstüne binmez, birbirini iter.
  let boxes = null;
  function placePlates() {
    if (screen !== 'game' || !state || show.mode) return;
    const st = stage(), W = view.W;
    if (!boxes) {
      boxes = { top: view.rect(G.banner).bottom + 6, bottom: view.rect(G.dock).top - 6, info: view.rect(G.info), side: view.rect(G.side), size: new Map() };
      for (const [id, pl] of plates) boxes.size.set(id, [pl.el.offsetWidth, pl.el.offsetHeight]);
    }
    const list = [];
    for (const [id, pl] of plates) {
      if (id === state.you) continue;
      let p; try { p = st?.seatScreenPos(id); } catch { p = null; }
      const [w, hh] = boxes.size.get(id) || [pl.el.offsetWidth, pl.el.offsetHeight];
      const x = Number.isFinite(p?.x) ? p.x : W / 2, y = Number.isFinite(p?.y) ? p.y : boxes.top + 40;
      list.push({ pl, w, h: hh, x: x - w / 2, y: y - hh - 6 });
    }
    list.sort((a, b) => a.x - b.x);
    const pad = 6;
    for (const a of list) {
      a.x = clamp(a.x, pad, W - a.w - pad);
      a.y = clamp(a.y, boxes.top + (a.pl.tag.hidden ? 0 : 20), Math.max(boxes.top, boxes.bottom - a.h));
      const b = boxes.info;
      if (a.x < b.right + 6 && a.y < b.bottom + 6 && a.y + a.h > b.top) {
        a.y = Math.min(b.bottom + (a.pl.tag.hidden ? 6 : 26), boxes.bottom - a.h);
      }
      const d = boxes.side; // sağdaki düğmeler
      if (a.x + a.w > d.left - 6 && a.y < d.bottom + 6) a.x = Math.max(pad, d.left - 6 - a.w);
    }
    // önce yana aç, sığmayan kalırsa son turda alt satıra indir
    for (let turn = 0; turn < 4; turn++) for (let i = 1; i < list.length; i++) {
      for (let j = 0; j < i; j++) {
        const a = list[j], c = list[i];
        if (Math.abs(a.y - c.y) >= a.h + 4) continue;
        const over = a.x + a.w + 5 - c.x;
        if (over <= 0 || c.x + c.w <= a.x) continue;
        if (turn === 3) { if (over > 6) c.y = Math.min(a.y + a.h + (c.pl.tag.hidden ? 5 : 24), boxes.bottom - c.h); continue; }
        const room = Math.max(0, W - pad - c.w - c.x);
        const push = Math.min(room, over); c.x += push;
        const rest = over - push;
        if (rest > 0) a.x = Math.max(pad, a.x - rest);
      }
    }
    for (const a of list) a.pl.el.style.transform = `translate(${a.x.toFixed(1)}px, ${a.y.toFixed(1)}px)`;
  }
  (function follow() { requestAnimationFrame(follow); if (!document.hidden) placePlates(); }());

  function measure() {
    const W = view.W, H = view.H, wide = W > H * 1.05, short = H < 500;
    root.classList.toggle('wide', wide);
    const cw = Math.round(short ? clamp(H * 0.172, 52, 72) : wide ? clamp(Math.min(W * 0.085, H * 0.15), 84, 126) : clamp(Math.min(W * 0.2, H * 0.135), 62, 92));
    const n = state?.hand.length ?? 7;
    hand.allowRows = !wide && H > 560;
    G.hand.style.setProperty('--cw', `${cw}px`);
    root.style.setProperty('--side-w', `${short ? 158 : W < 1100 ? 200 : 226}px`);
    hand.resize(cw);
    root.style.setProperty('--hand-h', `${Math.round(cw * 1.5 + cw * 0.2)}px`);
    const two = hand.allowRows && hand.cards.length > 11 && hand.measure().rows.length === 2;
    root.style.setProperty('--hand-h', `${Math.round(cw * 1.5 + cw * (two ? 0.82 : 0.2))}px`);
    const dockH = G.dock.offsetHeight;
    root.style.setProperty('--dock-h', `${dockH}px`);
    boxes = null;
    hand.layout();
    return { dockH, n };
  }
  let lastDock = -1;
  function reflow(force = false) {
    if (screen !== 'game') return;
    const { dockH } = measure();
    if (force || dockH !== lastDock) { lastDock = dockH; safe(() => stage()?.setSafeArea({ bottom: show.mode ? 0 : dockH })); }
  }
  const safe = (fn) => { try { return fn(); } catch (e) { console.error('Sahne hatası:', e); return undefined; } };

  // --- durum -> HUD ---
  function applyGame(s) {
    if (screen !== 'game') {
      setScreen('game');
      screenBox.replaceChildren(); lobbyUi = null; delete screenBox.join;
      if (modal && modal.key !== 'help') closeModal();
      audio.music('game');
      lastDock = -1;
    }
    const playing = s.phase === 'playing';
    if (playing && show.mode) endShow();
    hud.classList.toggle('gone', !playing || !!show.mode);
    const mine = playing && s.turn === s.you;
    for (const [k, v] of [['--cur', s.color && COLORS[s.color].soft], ['--cur-fill', s.color && COLORS[s.color].hex], ['--cur-ink', s.color && (s.color === 'lanet' ? '#2a1c00' : '#fff')]]) if (v) root.style.setProperty(k, v); else root.style.removeProperty(k);
    const tw = TWISTS.find((t) => t.id === s.twist);
    G.twist.hidden = !tw; G.twist.textContent = tw ? tw.label : '';

    paintPlates();
    if (s.top) cardView(s.top, 58, { color: s.color, target: G.topCard });
    G.topCard.hidden = !s.top;
    G.now.replaceChildren(...(s.color ? [symbol(s.color), COLORS[s.color].label] : ['Renk seçiliyor']));
    G.dir.classList.toggle('back', s.dir === -1);
    G.dir.lastChild.textContent = s.dir === 1 ? 'Saat yönü' : 'Ters yön';
    G.now.classList.toggle('on', !!s.color);
    G.owed.hidden = !(s.pendingDraw > 0); G.owed.textContent = `+${s.pendingDraw} birikti`;

    hand.update(s.hand, { playable: new Set(s.playable), jumpable: new Set(s.jumpable), myTurn: mine, drawn: mine && s.need?.type === 'drawn' ? s.need.cardId : null });
    paintTip();
    paintBanner(s, mine);
    refreshControls();
    syncDialogs(s, playing, mine);
    reflow();

    if (mine && !wasMine && document.visibilityState === 'visible') { audio.play('yourTurn'); buzz([40, 50, 40]); }
    wasMine = mine;
  }
  function paintBanner(s, mine) {
    const need = s.need?.type;
    let text, sub = '';
    if (s.phase !== 'playing') text = 'El bitti';
    else if (mine) {
      text = need === 'color' ? 'Rengi sen seç' : need === 'drawn' ? 'At ya da pas geç' : need === 'challenge' ? '+4 geldi!' : need === 'stack' ? `+${s.need.amount} geliyor!` : 'Sıra sende!';
      sub = need === 'stack' ? 'Bindir ya da hepsini çek' : need === 'drawn' ? 'Çektiğin kart uyuyor' : need ? '' : s.playable.length ? 'Bir kart at ya da çek' : 'Uyan kartın yok, bir kart çek';
    } else {
      const p = player(s.turn);
      text = p ? `Sıra: ${p.name}` : 'Bekleniyor…';
      sub = p && !p.connected ? 'Bağlantısı koptu, birazdan otomatik oynanacak' : s.jumpable.length ? 'Aynı kart sende var, araya gir!' : '';
    }
    if (G.bannerText.textContent !== text) { G.bannerText.textContent = text; live.textContent = text; }
    G.bannerSub.textContent = sub; G.bannerSub.hidden = !sub;
    G.banner.classList.toggle('mine', mine);
  }
  function refreshControls() {
    const s = state;
    if (!s || screen !== 'game') return;
    const mine = s.phase === 'playing' && s.turn === s.you, need = s.need?.type, locked = !!moveLock;
    const canDraw = mine && (!need || need === 'stack');
    G.draw.disabled = !canDraw || locked;
    G.draw.classList.toggle('owes', mine && need === 'stack');
    G.draw.classList.toggle('call-me', canDraw && need !== 'stack' && !s.playable.length);
    G.drawLbl.textContent = mine && need === 'stack' ? `${s.need.amount} kart çek` : s.rules.drawUntil ? 'Çek' : 'Kart çek';
    G.drawSub.textContent = s.drawPile ? `Destede ${s.drawPile}` : 'Deste boş';
    cardView(null, 42, { target: G.drawPic });
    const passing = mine && need === 'drawn';
    if (passing && G.pass.hidden) passFrom = performance.now() + 450; // "Çek"e çift dokunan yanlışlıkla pas geçmesin
    G.pass.hidden = !passing; G.pass.disabled = locked;
    G.pass.parentNode.classList.toggle('passing', passing);

    const tray = [];
    if (s.phase === 'playing' && s.canCall) tray.push(['call', () => h('button', { class: 'btn shout', type: 'button', onclick: doCall }, 'SON KART!')]);
    if (s.phase === 'playing') for (const id of s.catchable) if (id !== s.you) tray.push([`c:${id}`, () => h('button', { class: 'btn grab', type: 'button', 'aria-label': `${ek(nameOf(id), 'i')} yakala`, onclick: () => doCatch(id) }, h('span', {}, `Yakala: ${nameOf(id)}`))]);
    const key = tray.map((t) => t[0]).join();
    if (G.tray.dataset.key !== key) { G.tray.dataset.key = key; G.tray.replaceChildren(...tray.map((t) => t[1]())); boxes = null; reflow(); }
    paintHint();
  }
  let hintUses = Number(store.get('sonkart.hint') || 0);
  function paintHint() {
    const s = state;
    if (!s || screen !== 'game') return;
    let text = '';
    const id = hand.focusId, card = id != null && s.hand.find((c) => c.id === id);
    if (card && hand.touchy && (s.playable.includes(id) || s.jumpable.includes(id)) && hintUses < 5) text = 'Atmak için karta tekrar dokun ya da yukarı fırlat';
    else if (s.need?.type === 'stack') text = `Üstüne koyarsan +${s.need.amount} sıradakine gider`;
    if (G.hint.textContent !== text) { G.hint.textContent = text; G.hint.hidden = !text; boxes = null; reflow(); }
  }

  // --- hamleler ---
  function legal(card) { return state.playable.includes(card.id) || state.jumpable.includes(card.id); }
  function tryPlay(card) {
    const s = state;
    if (!s || s.phase !== 'playing' || moveLock) return false;
    if (!legal(card)) {
      hand.shake(card.id); audio.play('error', { gain: 0.7 });
      const mine = s.turn === s.you, need = s.need?.type;
      toast(!mine ? 'Sıra sende değil.' : need === 'drawn' ? 'Yalnızca çektiğin kartı atabilirsin.' : need === 'stack' ? 'Yalnızca aynı ceza kartını bindirebilirsin.' : need === 'challenge' ? 'Önce +4 için karar ver.' : need === 'color' ? 'Önce rengi seç.' : 'Bu kart ortadakine uymuyor.', null, 'nope');
      return false;
    }
    if (hand.touchy && hintUses < 5) store.set('sonkart.hint', String(++hintUses));
    if (isWild(card)) { openColors(card); return true; }
    if ((card.v === 'takas' || (s.rules.sevenZero && card.v === '7')) && s.hand.length > 1) {
      const others = s.players.filter((p) => p.id !== s.you);
      if (others.length > 1) { openTargets(card, others); return true; }
      return commit(card, { target: others[0].id });
    }
    return commit(card);
  }
  function commit(card, extra = {}) {
    if (!sendMove({ t: 'play', cardId: card.id, ...extra })) return false;
    hand.fly(card.id);
    return true;
  }
  function doDraw() { if (!G.draw.disabled && sendMove({ t: 'draw' })) click(); }
  let passFrom = 0;
  function doPass() { if (!G.pass.hidden && !G.pass.disabled && performance.now() >= passFrom && sendMove({ t: 'pass' })) click(); }
  let callAt = 0;
  function doCall() {
    if (!state?.canCall || performance.now() - callAt < 700) return;
    callAt = performance.now();
    if (net.send({ t: 'call' })) buzz(60);
  }
  let catchAt = 0;
  function doCatch(id) {
    if (performance.now() - catchAt < 500 || !state?.catchable.includes(id)) return;
    catchAt = performance.now();
    net.send({ t: 'catch', target: id });
  }
  function doNext() {
    if (nextSent || !net.send({ t: 'next' })) return;
    nextSent = true; click(); paintScoreActions();
  }

  // --- pencereler: renk, hedef, itiraz ---
  function colorGrid(onPick) {
    const count = (c) => state.hand.filter((k) => k.c === c).length;
    return h('div', { class: 'colors' }, ...COLOR_IDS.map((c, i) => h('button', {
      class: 'btn color-btn', type: 'button', style: { '--c': COLORS[c].hex, '--k': COLORS[c].dark, '--ink': c === 'lanet' ? '#2a1c00' : '#fff' }, 'aria-label': `${COLORS[c].label}, elinde ${count(c)} kart`,
      onclick: (e) => { e.currentTarget.closest('.colors').querySelectorAll('button').forEach((b) => { b.disabled = true; }); audio.play('click'); onPick(c); },
    }, h('kbd', {}, String(i + 1)), symbol(c), COLORS[c].label, h('em', {}, count(c) ? `Elinde ${count(c)}` : 'Elinde yok'))));
  }
  function openColors(card) {
    openModal('card-color', h('div', { class: 'sheet notch color-sheet' }, closeBtn(), h('h2', {}, card.v === '+4' ? '+4 için renk seç' : 'Hangi renk?'),
      colorGrid((color) => { const ok = commit(card, { color }); modal.cardId = null; closeModal(); if (!ok) hand.layout(); })), { onClose: () => hand.layout() });
    modal.cardId = card.id;
  }
  function openTargets(card, others) {
    openModal('card-target', h('div', { class: 'sheet notch' }, closeBtn(), h('h2', {}, 'Elini kiminle değişeceksin?'), h('p', {}, 'Onun kartları sana, seninkiler ona.'),
      h('div', { class: 'targets' }, ...others.map((p) => h('button', { class: 'target notch', type: 'button', onclick: () => { audio.play('click'); const ok = commit(card, { target: p.id }); modal.cardId = null; closeModal(); if (!ok) hand.layout(); } },
        headView(p.avatar, 54), h('b', {}, p.name), h('small', {}, `${p.count} kart`))))), { onClose: () => hand.layout() });
    modal.cardId = card.id;
  }
  function openChallenge(s) {
    const from = player(s.need.from), n = s.need.amount, col = s.color && COLORS[s.color];
    const answer = (accept) => (e) => {
      const box = e.currentTarget.closest('.choices');
      if (sendMove({ t: 'challenge', accept })) { click(); box.querySelectorAll('button').forEach((b) => { b.disabled = true; }); }
    };
    const who = from?.name ?? 'Rakibin';
    openModal(challengeKey(s), h('div', { class: 'sheet notch dare-sheet' },
      h('div', { class: 'dare' }, from && headView(from.avatar, 60, { expr: 'taunt' }), h('div', {}, h('h2', {}, `${who} sana +${n} attı!`),
        h('p', {}, col ? h('span', { class: 'inline-color', style: { '--c': col.soft } }, symbol(s.color), ` ${col.label}`) : '', col ? ' dedi. ' : '', from?.count === 0 ? 'Bu onun son kartıydı: itiraz etmezsen el biter.' : 'Elinde uygun renk varken attıysa blöftür.'))),
      h('div', { class: 'choices' },
        h('button', { class: 'btn choice bone', type: 'button', 'data-first': '', onclick: answer(false) }, h('kbd', {}, 'K'), 'Kabul et', h('small', {}, `${n} kart çekersin, sıran geçer.`)),
        h('button', { class: 'btn choice hot', type: 'button', onclick: answer(true) }, h('kbd', {}, 'İ'), 'Blöf! İtiraz et', h('small', {}, `Blöfse ${n} kartı o çeker, sıra sende kalır. Değilse sen ${n + 2} çekersin.`)))),
    { dismiss: false, soft: true });
  }
  const challengeKey = (s) => `challenge:${s.need.from}:${s.top?.id}`;
  function syncDialogs(s, playing, mine) {
    const need = playing && mine ? s.need?.type : null;
    if (need === 'challenge') {
      if (modal?.key !== challengeKey(s)) openChallenge(s);
      else if (!moveLock) modal.el.querySelectorAll('.choices button').forEach((b) => { b.disabled = false; });
    } else if (modal?.key.startsWith('challenge:')) closeModal();
    if (need === 'color') {
      if (modal?.key !== 'need-color') openModal('need-color', h('div', { class: 'sheet notch color-sheet' }, h('h2', {}, 'İlk rengi sen seç'), h('p', {}, 'Joker açıldı. Rengi seç, sonra oyna.'), colorGrid((color) => { if (!sendMove({ t: 'color', color })) enableModal(); })), { dismiss: false, soft: true });
      else if (!moveLock) enableModal();
    } else closeModal('need-color');
    if (modal?.cardId != null && !(playing && (s.playable.includes(modal.cardId) || s.jumpable.includes(modal.cardId)))) {
      closeModal(); toast('Fırsat kaçtı, o kart artık uymuyor.');
    }
    if (!playing && ['wheel', 'card-color', 'card-target'].includes(modal?.key)) closeModal();
  }
  const enableModal = () => modal?.el.querySelectorAll('button:disabled').forEach((b) => { b.disabled = false; });

  function openWheel(aim = null) {
    const p = me && player(me);
    if (!p) return;
    const others = state.players.filter((x) => x.id !== me);
    if (aim) target = aim;
    if (!others.some((x) => x.id === target)) target = others[0]?.id ?? null;
    const faces = h('div', { class: 'faces' }, ...EMOTES.map((e) => h('button', { class: 'notch', type: 'button', onclick: () => sendEmote(e) }, headView(p.avatar, 54, { expr: e }), h('small', {}, EMOTE_LABEL[e]))));
    const words = h('div', { class: 'words' }, ...PHRASES.map((text, i) => h('button', { class: 'chip notch', type: 'button', onclick: () => { closeModal('wheel'); if (emoteReady()) net.send({ t: 'say', p: i }); } }, text)));
    const aims = h('div', { class: 'aims', role: 'radiogroup', 'aria-label': 'Kime' });
    const paintAims = () => aims.replaceChildren(...others.map((x) => h('button', { class: 'chip notch', type: 'button', role: 'radio', 'aria-checked': String(x.id === target), onclick: () => { click(); target = x.id; paintAims(); } }, x.name)));
    paintAims();
    const things = h('div', { class: 'things' }, ...Object.entries(THROWS).map(([item, label]) => h('button', { class: 'notch', type: 'button', onclick: () => { closeModal('wheel'); throwAt(item); } }, thingView(item, 46), h('small', {}, label))));
    const fling = h('div', { class: 'fling' }, h('h3', {}, 'Birine fırlat'), others.length > 1 && aims, things);
    openModal('wheel', h('div', { class: 'sheet notch react' }, closeBtn(), h('h2', {}, 'Tepki gönder'), ...(aim ? [fling, faces, words] : [faces, words, fling])));
  }
  function emoteReady() { if (performance.now() - emoteAt < 700) return false; emoteAt = performance.now(); return true; }
  function sendEmote(e) { closeModal('wheel'); if (emoteReady()) net.send({ t: 'emote', e }); }
  let throwAtTime = 0;
  function throwAt(item) {
    if (!target || performance.now() - throwAtTime < 1250) return toast('Biraz nefes al, kolun yoruldu.', null, 'arm');
    throwAtTime = performance.now();
    net.send({ t: 'throw', item, target });
  }

  // --- fırlatılanlar: domates, kartopu, gül. Elde çizilir, resim dosyası yok. ---
  function thingView(item, size) {
    const c = makeCanvas(size, size, 'thing'), x = c.getContext('2d'), k = c.width / 100;
    x.scale(k, k); x.lineWidth = 5; x.lineJoin = 'round'; x.strokeStyle = '#14141a';
    const blob = (path, fill) => { const p = new Path2D(path); x.fillStyle = fill; x.fill(p); x.stroke(p); };
    if (item === 'domates') {
      blob('M50 24C80 14 95 36 92 58C89 82 70 94 50 93C30 94 11 82 8 58C5 36 20 14 50 24Z', '#e3342c');
      x.fillStyle = 'rgba(255,255,255,.45)'; x.beginPath(); x.ellipse(28, 44, 7, 12, 0.5, 0, 7); x.fill();
      blob('M50 27L34 33L36 20L24 14L41 13L50 3L58 13L76 13L64 21L67 33Z', '#3f9d3a');
    } else if (item === 'kartopu') {
      blob('M50 9C78 8 92 30 91 52C90 76 72 92 49 91C26 91 9 74 9 50C9 28 26 9 50 9Z', '#f4f9ff');
      x.fillStyle = '#c9dcf2'; x.beginPath(); x.ellipse(58, 68, 24, 14, -0.5, 0, 7); x.fill(); x.fillStyle = '#fff'; x.beginPath(); x.arc(36, 34, 10, 0, 7); x.fill();
    } else {
      x.lineWidth = 7; x.strokeStyle = '#2c7a35'; x.beginPath(); x.moveTo(52, 46); x.quadraticCurveTo(46, 72, 54, 97); x.stroke(); x.lineWidth = 5; x.strokeStyle = '#14141a';
      blob('M50 74C66 58 80 62 84 66C78 80 62 84 51 80Z', '#3f9d3a');
      blob('M50 6C70 4 80 20 78 34C76 50 62 56 50 55C38 56 24 50 22 34C20 20 30 4 50 6Z', '#e8335a');
      x.lineWidth = 4; x.beginPath(); x.moveTo(36, 22); x.quadraticCurveTo(50, 12, 62, 24); x.quadraticCurveTo(60, 38, 48, 36); x.quadraticCurveTo(42, 30, 50, 26); x.stroke();
    }
    return c;
  }
  function stainView(item, size) { // çarpınca kalan leke
    const c = makeCanvas(size, size, 'stain'), x = c.getContext('2d'), k = c.width / 100;
    x.scale(k, k);
    if (item === 'gul') { x.fillStyle = '#e8335a'; for (let i = 0; i < 9; i++) { const a = Math.random() * 7, d = 14 + Math.random() * 30; x.beginPath(); x.ellipse(50 + Math.cos(a) * d, 50 + Math.sin(a) * d, 8, 5, a, 0, 7); x.fill(); } return c; }
    const [main, light] = item === 'domates' ? ['#ef5a35', '#ffd28a'] : ['#f4f9ff', '#cfe0f5'];
    x.fillStyle = main; x.beginPath();
    for (let i = 0; i <= 40; i++) { const a = (i / 40) * Math.PI * 2, d = 24 + (i % 4 === 0 ? 16 : 0) * Math.random() + Math.random() * 6; x.lineTo(50 + Math.cos(a) * d, 50 + Math.sin(a) * d); }
    x.fill();
    for (let i = 0; i < 9; i++) { const a = Math.random() * 7, d = 34 + Math.random() * 13; x.beginPath(); x.arc(50 + Math.cos(a) * d, 50 + Math.sin(a) * d, 1.5 + Math.random() * 3.5, 0, 7); x.fill(); }
    x.fillStyle = light; for (let i = 0; i < 8; i++) { x.beginPath(); x.ellipse(36 + Math.random() * 28, 36 + Math.random() * 28, 2.6, 1.6, Math.random() * 3, 0, 7); x.fill(); }
    return c;
  }
  function spotOf(id) { // kuklanın yüzü, kendimiz için elimizin üstü
    const W = view.W, H = view.H;
    if (id === me) return { x: W / 2, y: H - Math.max(120, G.dock.offsetHeight) - 20 };
    let p; try { p = stage()?.seatScreenPos(id); } catch { p = null; }
    return { x: clamp(p?.x ?? W / 2, 30, W - 30), y: clamp((p?.y ?? H * 0.25) + clamp(H * 0.06, 30, 64), 60, H - 60) };
  }
  function playThrow(e) {
    const hit = () => {
      const size = e.target === me ? 170 : 92, at = spotOf(e.target), st = stage();
      const mark = h('div', { class: 'stain-box', style: { left: `${at.x - size / 2}px`, top: `${at.y - size / 2}px` } }, stainView(e.item, size));
      G.fx.append(mark); setTimeout(() => mark.remove(), 1900);
      audio.play(e.item === 'gul' ? 'bell' : e.item === 'domates' ? 'splat' : 'thud', { gain: 0.8 });
      const mood = e.item === 'gul' ? 'clap' : 'shock';
      safe(() => st?.emote(e.target, mood)); react(e.target, e.item === 'gul' ? 'happy' : 'shock', 1800);
      if (e.target === me) { buzz(60); toast(e.item === 'gul' ? `${nameOf(e.by)} sana gül attı.` : `${nameOf(e.by)} sana ${THROWS[e.item].toLocaleLowerCase('tr')} fırlattı!`); }
    };
    if (screen !== 'game' || show.mode) return;
    const a = spotOf(e.by), b = spotOf(e.target), el = h('div', { class: 'flying' }, thingView(e.item, 54)), up = Math.min(a.y, b.y) - 90, flip = e.item === 'gul' ? 200 : 620;
    G.fx.append(el); audio.play('whoosh', { gain: 0.7 });
    const frames = Array.from({ length: 13 }, (_, i) => { const u = i / 12, v = 1 - u, x = v * v * a.x + 2 * u * v * ((a.x + b.x) / 2) + u * u * b.x, y = v * v * a.y + 2 * u * v * up + u * u * b.y; return { transform: `translate(${x - 27}px, ${y - 27}px) rotate(${u * flip}deg) scale(${1 + Math.sin(u * Math.PI) * 0.35})` }; });
    const anim = el.animate(frames, { duration: REDUCED.matches ? 1 : 560, easing: 'linear', fill: 'both' });
    anim.onfinish = anim.oncancel = () => { el.remove(); hit(); };
  }
  function playSay(e) {
    const text = PHRASES[e.p], pl = plates.get(e.by);
    if (!text || !pl) return;
    pl.el.querySelector('.bubble')?.remove();
    const b = h('div', { class: 'bubble' }, text);
    pl.el.append(b); setTimeout(() => b.remove(), 2900);
    audio.play('spring', { gain: 0.5 }); react(e.by, 'taunt', 1500);
  }
  function playTwist(id) {
    const t = TWISTS.find((x) => x.id === id);
    if (!t) return;
    const el = h('div', { class: 'twist-card notch' }, h('small', {}, 'Sürpriz el'), h('b', {}, t.label), h('span', {}, t.text));
    root.append(el); audio.play('drumroll', { gain: 0.5 });
    setTimeout(() => { el.classList.add('out'); setTimeout(() => el.remove(), 350); }, 3000);
  }

  // --- bildirimler ---
  function toast(text, tone = null, key = null) {
    if (key) G.toasts.querySelector(`[data-key="${key}"]`)?.remove();
    const el = h('div', { class: 'toast notch', role: 'status' }, text);
    if (key) el.dataset.key = key;
    if (tone) el.style.setProperty('--tone', tone);
    const host = screen === 'game' && !show.mode ? G.toasts : floatToasts();
    host.prepend(el);
    while (host.children.length > (view.H < 500 ? 1 : 2)) host.lastChild.remove();
    setTimeout(() => { el.classList.add('out'); setTimeout(() => el.remove(), 260); }, 2300 + text.length * 22);
  }
  let floatBox = null;
  function floatToasts() {
    if (!floatBox) { floatBox = h('div', { class: 'toasts', style: { 'z-index': '25' } }); root.append(floatBox); }
    return floatBox;
  }
  function say(kind, a, b, n, tone) {
    const an = a != null ? nameOf(a) : '', bn = b != null ? nameOf(b) : '';
    toast(pick(TOASTS[kind]).replaceAll('{a}', an).replaceAll('{b}', bn).replaceAll('{A}', a != null ? ek(an, 'e') : '').replaceAll('{n}', n), tone);
  }

  // ==== olaylar (yalnızca canlandırma; gerçek her zaman ardından gelen state'tir) ============================================
  function onEvent(e) {
    const st = stage();
    const S = opts.soundsOn; // düz masada sesleri arayüz çalar, 3B sahne kendi sesini çalıyorsa yinelenmez
    switch (e.t) {
      case 'deal':
        if (show.mode) endShow(); // yeni el dağıtılıyor: sahne önce masaya dönsün ki dağıtım görünsün
        S('shuffle');
        if (screen === 'game' || state) state?.players.forEach((p) => safe(() => st?.drawCards(p.id, e.size ?? 7, true)));
        break;
      case 'play':
        safe(() => st?.playCard(e.by, e.card));
        S('card');
        if (e.jump) say('jump', e.by, null, 0, '#ffd23c');
        if (isWild(e.card)) S('wild'); else if (e.card.v === '+2' || e.card.v === 'herkes') S('plus'); else if (e.card.v === 'takas') S('whoosh');
        if (e.card.v === '+4') react(e.by, 'taunt');
        break;
      case 'draw': {
        safe(() => st?.drawCards(e.by, e.count));
        S('draw');
        if (e.reason === 'turn') { if (e.count > 1) say('drawMany', e.by, null, e.count); break; }
        if (e.reason === 'bomba') { react(e.by, 'cry'); if (e.by === me) buzz([120, 50, 120]); break; }
        if (e.reason === 'herkes') { react(e.by, 'angry'); if (e.by === me) toast('Herkes 1 kart çekti, sen de.'); break; }
        const big = (e.reason === '+2' && e.count > 2) || (e.reason === '+4' && e.count > 4);
        react(e.by, e.count > 3 ? 'cry' : 'angry');
        if (big) say('stack', e.by, null, e.count, '#ff5a36');
        else if (TOASTS[e.reason] && e.reason !== 'penalty') say(e.reason, e.by, null, e.count, '#ff5a36');
        if (e.by === me && e.count >= 2) buzz(90);
        break;
      }
      case 'twist': playTwist(e.id); break;
      case 'dump': safe(() => st?.dumpCards?.(e.by, e.cards)); S('shuffle'); say('dump', e.by, null, e.cards.length + 1, COLORS[e.color].soft); react(e.by, 'laugh'); break;
      case 'bomb': safe(() => st?.bomb?.(e.who)); S('explosion'); say('bomb', e.who, e.by, 0, '#ffb02e'); react(e.by, 'laugh'); break;
      case 'say': playSay(e); break;
      case 'throw': playThrow(e); break;
      case 'skip': say('skip', e.who); S('skip'); react(e.who, 'shock'); break;
      case 'reverse': say('reverse'); S('reverse'); break;
      case 'color': toast(`${nameOf(e.by)} ${COLORS[e.color]?.label ?? ''} dedi.`, COLORS[e.color]?.soft); S('wild'); break;
      case 'call': say('call', e.by, null, 0, '#ff5a36'); S('call'); safe(() => st?.shout(e.by, 'SON KART!')); react(e.by, 'taunt'); break;
      case 'caught': say('caught', e.who, e.by, 0, '#ffd23c'); S('caught'); react(e.who, 'shock'); react(e.by, 'laugh'); if (e.who === me) buzz([80, 60, 160]); break;
      case 'challenge':
        if (e.success) { say('challengeWin', e.against, e.by, 0, '#9be22d'); react(e.against, 'cry'); react(e.by, 'laugh'); } else { say('challengeLose', e.against, e.by, 0, '#ff5a36'); react(e.by, 'cry'); react(e.against, 'laugh'); }
        S(e.success ? 'bell' : 'crack');
        break;
      case 'swap': say('swap', e.a, e.b, 0, '#b45cff'); S('whoosh'); react(e.a, 'laugh'); react(e.b, 'shock'); break;
      case 'rotate': say('rotate', null, null, 0, '#b45cff'); S('whoosh'); break;
      case 'shuffle': say('shuffle'); S('shuffle'); break;
      case 'emote': safe(() => st?.emote(e.by, e.e)); react(e.by, e.e, 2600); S({ laugh: 'laugh', cry: 'cry', angry: 'error', clap: 'clap', taunt: 'spring', shock: 'gasp' }[e.e]); break;
      case 'joined': if (e.id !== me && state) { if (names.has(e.id) && state.phase !== 'lobby') say('back', e.id); else pendingJoin.add(e.id); } break;
      case 'left': if (e.id !== me && state && state.phase !== 'lobby') say('left', e.id); break;
      case 'timeout': say('timeout', e.who); react(e.who, 'dopey'); break;
      default: break;
    }
  }
  const pendingJoin = new Set(); // yeni gelenin adı ancak sonraki durumda belli olur

  // ==== el sonu =============================================================================================================
  let cineTimer = 0, cineRun = 0;
  function applyResult(s, prev) {
    const key = `${s.round}:${s.result?.seed}`;
    const mePlayer = player(s.you);
    if (!mePlayer?.ready) { if (show.key !== key) nextSent = false; } else nextSent = true;
    if (!s.result) return;
    if (show.key === key) { if (show.mode === 'score') paintScoreActions(); return; }
    const watched = prev && prev.phase === 'playing' && prev.round === s.round;
    show = { key, mode: null, result: s.result, players: s.players };
    closeModal();
    if (watched && document.visibilityState === 'visible') playCinema(950);
    else showScore();
  }
  function playCinema(wait = 0) {
    const run = ++cineRun, { result, players } = show;
    show.mode = 'cinema';
    hud.classList.add('gone');
    const cap = h('div', { class: 'caption', 'aria-live': 'polite' });
    const skip = h('button', { class: 'btn small skip', type: 'button', onclick: () => { click(); safe(() => stage()?.skipRoundEnd()); finish(); } }, icon('skip'), 'Atla');
    endBox.replaceChildren(h('div', { class: 'cinema' }, cap, skip));
    let capTimer = 0;
    const onCaption = (text) => {
      if (run !== cineRun) return;
      clearTimeout(capTimer);
      const win = show.phase === 'win';
      cap.replaceChildren(...(text ? [h('p', { class: win ? 'win' : '' }, String(text))] : []));
      capTimer = setTimeout(() => { if (run === cineRun) cap.replaceChildren(); }, 5200);
    };
    const onPhase = (name) => { if (run === cineRun) show.phase = /dans|dance|win|victory|kazan/i.test(String(name)) ? 'win' : 'lose'; };
    const finish = () => { if (run !== cineRun) return; cineRun++; clearTimeout(cineTimer); clearTimeout(capTimer); showScore(); };
    show.phase = 'win';
    lastDock = -1; safe(() => stage()?.setSafeArea({ bottom: 0 }));
    clearTimeout(cineTimer);
    cineTimer = setTimeout(() => { safe(() => stage()?.skipRoundEnd()); finish(); }, wait + 26000 + result.losers.length * 19000); // sahne takılırsa oyun takılmasın
    setTimeout(() => {
      if (run !== cineRun) return;
      const st = stage();
      if (!st) return finish();
      Promise.resolve().then(() => st.roundEnd(result, players, { onCaption, onPhase })).then(finish, (e) => { console.error('El sonu gösterisi:', e); finish(); });
    }, wait);
  }
  function endShow() {
    cineRun++; clearTimeout(cineTimer);
    show = { key: show.key, mode: null };
    nextSent = false;
    stopConfetti();
    endBox.replaceChildren();
    safe(() => stage()?.skipRoundEnd()); safe(() => stage()?.toTable());
    lastDock = -1;
    audio.music('game');
  }
  let scoreUi = null;
  function showScore() {
    const s = state, r = show.result;
    if (!r) return;
    show.mode = 'score';
    hud.classList.add('gone');
    const match = !!r.matchWinnerId, target = s.rules.targetScore || 500, champ = player(r.winnerId);
    const rows = [...s.players].sort((a, b) => b.score - a.score || (a.id === r.winnerId ? -1 : 1)).map((p) => {
      const l = r.losers.find((x) => x.id === p.id), win = p.id === r.winnerId;
      return h('li', { class: `s-row notch${win ? ' win' : ''}`, 'data-id': p.id }, headView(p.avatar, 52, { expr: win ? 'happy' : l ? 'dead' : null }),
        h('div', { style: { 'min-width': '0' } }, h('div', { class: 'nm' }, h('span', {}, p.id === s.you ? `${p.name} (sen)` : p.name), h('i', { class: 'ok', hidden: true, title: 'Hazır' }, icon('check'))),
          h('div', { class: 'cause' }, win ? 'Elini bitirdi, dans hakkı kazandı' : l?.plan?.caption || (l ? 'Eli elinde kaldı' : 'Yeni geldi'))),
        h('div', { class: 'pts' }, String(p.score), h('small', {}, win ? `+${r.points}` : l ? `${l.points} verdi` : '')),
        l && l.hand.length > 0 && h('div', { class: 'left-cards', 'aria-label': `Elinde kalan ${l.hand.length} kart` }, ...sortHand(l.hand).map((c) => cardView(c, 32))),
        h('div', { class: 'track' }, h('i', { style: { width: `${clamp((p.score / target) * 100, 0, 100)}%` } })));
    });
    const actions = h('div', { class: 'score-act' });
    const title = match ? (champ?.id === s.you ? 'Maçı sen kazandın!' : `${champ?.name ?? '?'} maçı kazandı!`) : champ?.id === s.you ? 'Bu eli sen aldın!' : `${champ?.name ?? '?'} bu eli aldı`;
    const box = h('section', { class: `score notch${match ? ' match' : ''}`, 'aria-label': 'Puan tablosu' });
    let dancer = null;
    if (match && champ) { dancer = makeCanvas(118, 177); box.append(h('div', { class: 'champ' }, dancer)); }
    const extras = [];
    for (const n of r.news || []) {
      const who = player(n.id)?.name ?? names.get(n.id) ?? '?', mine = n.id === s.you;
      if (n.title) extras.push(h('li', {}, icon('star'), `${mine ? 'Artık' : `${who} artık`} ${n.title}!`));
      if (n.streak) extras.push(h('li', {}, icon('cup'), `${mine ? 'Üst üste' : `${who} üst üste`} ${n.streak} el kazandı.`));
      if (mine && n.hat) extras.push(h('li', { class: 'gift' }, icon('gift'), `Yeni şapka açıldı: ${HAT[n.hat]}. Lobide takabilirsin.`));
      if (mine && n.dance) extras.push(h('li', { class: 'gift' }, icon('gift'), `Yeni dans açıldı: ${DANCE[n.dance]}.`));
    }
    const awards = (r.awards || []).filter((a) => player(a.id));
    box.append(h('h2', {}, title),
      h('p', { class: 'sub' }, r.blocked ? 'Çekecek kart kalmadı: eli en hafif olan kazandı.' : match ? `${target} puanı geçti. Diğerlerinin başı sağ olsun.` : `${s.round}. el bitti. ${r.mult ? 'Çift puan eliydi. ' : ''}Maç ${target} puanda biter.`),
      ...(awards.length ? [h('div', { class: 'awards' }, h('h3', {}, 'Maçın ödülleri'), h('div', {}, ...awards.map((a) => h('div', { class: 'award notch' }, headView(player(a.id).avatar, 44, { expr: 'happy' }), h('span', {}, h('b', {}, a.label), h('i', {}, player(a.id).name), h('small', {}, a.text))))))] : []),
      ...(extras.length ? [h('ul', { class: 'news' }, ...extras)] : []),
      h('ol', {}, ...rows), actions);
    endBox.replaceChildren(h('div', { class: 'score-layer' }, box));
    scoreUi = { actions, box, match };
    if (dancer) {
      const spin = () => {
        if (!dancer.isConnected) return;
        const ctx = dancer.getContext('2d');
        ctx.clearRect(0, 0, dancer.width, dancer.height);
        drawAvatar(ctx, champ.avatar, dancer.width, dancer.height, { expr: 'happy', pose: 'dance', t: REDUCED.matches ? 1 : performance.now() / 1000 });
        requestAnimationFrame(spin);
      };
      spin();
    }
    if (match || champ?.id === s.you) startConfetti(match ? 9000 : 3500);
    paintScoreActions();
  }
  function paintScoreActions() {
    if (!scoreUi || !state) return;
    const humans = state.players.filter((p) => !p.bot && p.connected), ready = humans.filter((p) => p.ready).length;
    const done = nextSent || player(state.you)?.ready;
    for (const li of scoreUi.box.querySelectorAll('.s-row')) li.querySelector('.ok').hidden = !player(li.dataset.id)?.ready;
    const label = done ? `Diğerleri bekleniyor (${ready}/${humans.length})` : scoreUi.match ? 'Yeni maç' : 'Sonraki el';
    scoreUi.actions.replaceChildren(
      h('button', { class: 'btn go big', type: 'button', disabled: done, onclick: doNext }, label),
      h('button', { class: 'btn small', type: 'button', onclick: () => { click(); stopConfetti(); safe(() => stage()?.skipRoundEnd()); playCinema(150); } }, icon('replay'), 'Ölümleri tekrar izle'),
      ...(!isHost() || scoreUi.match ? [] : [h('button', { class: 'btn small', type: 'button', onclick: () => confirmBox('Lobiye dönülsün mü?', 'Puanlar silinir, herkes lobiye döner.', 'Lobiye dön', () => net.send({ t: 'lobby' })) }, icon('users'), 'Lobiye dön')]));
  }
  let confettiRaf = 0;
  function stopConfetti() { cancelAnimationFrame(confettiRaf); endBox.querySelector('.confetti')?.remove(); }
  function startConfetti(ms) {
    stopConfetti();
    if (REDUCED.matches) return;
    const c = h('canvas', { class: 'confetti' }), r = Math.min(2, dpr()), W = view.W, H = view.H;
    c.width = W * r; c.height = H * r; endBox.querySelector('.score-layer')?.prepend(c);
    const ctx = c.getContext('2d'), paths = COLOR_IDS.map((k) => [new Path2D(SYMBOL_PATHS[COLORS[k].sym]), COLORS[k].hex]);
    const bits = Array.from({ length: Math.round(clamp(W / 9, 40, 120)) }, () => ({ x: Math.random() * W, y: -Math.random() * H * 1.1 - 20, s: 0.12 + Math.random() * 0.16, v: 90 + Math.random() * 130, a: Math.random() * 7, w: Math.random() * 5 - 2.5, p: pick(paths) }));
    const t0 = performance.now(); let last = t0;
    const tick = (now) => {
      const dt = Math.min(0.05, (now - last) / 1000); last = now;
      ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, c.width, c.height);
      let alive = false;
      for (const b of bits) {
        b.y += b.v * dt; b.a += b.w * dt; b.x += Math.sin(now / 600 + b.v) * 22 * dt;
        if (b.y > H + 30) { if (now - t0 < ms) b.y = -30; else continue; }
        alive = true;
        const cs = Math.cos(b.a) * b.s * r, sn = Math.sin(b.a) * b.s * r;
        ctx.setTransform(cs, sn, -sn, cs, b.x * r, b.y * r); ctx.translate(-50, -50);
        ctx.fillStyle = b.p[1]; ctx.fill(b.p[0], 'evenodd');
      }
      if (alive) confettiRaf = requestAnimationFrame(tick); else stopConfetti();
    };
    confettiRaf = requestAnimationFrame(tick);
  }

  // ==== durum ===============================================================================================================
  function applyState(s) {
    const prev = state;
    state = s; me = s.you;
    if (!moveLock || moveSig(s) !== moveLock.sig) unlock();
    for (const p of s.players) names.set(p.id, p.name);
    for (const id of pendingJoin) if (id !== me && player(id) && prev) { if (s.phase === 'lobby') opts.soundsOn('bell'); else say('joined', id); }
    pendingJoin.clear();
    const shown = s.turnMsLeft != null && s.phase === 'playing';
    deadline = shown ? performance.now() + s.turnMsLeft : null;
    turnTotal = shown ? Math.max(s.turnMsLeft, (s.rules.turnSeconds || 0) * 1000, 1) : 0;
    syncStage(s);
    if (s.phase === 'lobby') { if (show.mode) endShow(); wasMine = false; showLobby(); return; }
    if (s.phase !== 'playing') {
      const first = screen !== 'game';
      applyGame(s);
      applyResult(s, first ? null : prev);
      return;
    }
    applyGame(s);
  }
  function syncStage(s = state) {
    const st = stage();
    if (!st || !s) return;
    const sig = JSON.stringify([s.you, s.players.map((p) => [p.id, p.name, p.avatar])]);
    // El sonu gösterisi sırasında koltuklar oynatılmaz
    if (sig !== playersSig && !show.mode) { playersSig = sig; safe(() => st.setPlayers(s.players, s.you)); boxes = null; }
    if (s.phase === 'playing') {
      if (s.top) safe(() => st.setTop(s.top, s.color));
      safe(() => st.setTurn(s.turn, s.dir));
      safe(() => st.setCounts(Object.fromEntries(s.players.map((p) => [p.id, p.count]))));
      safe(() => st.setDrawPile?.(s.drawPile));
    }
  }

  // Geri sayım: halka, afiş çubuğu, son saniyeler
  setInterval(() => {
    if (screen !== 'game' || !state || state.phase !== 'playing') return;
    const left = deadline == null ? null : Math.max(0, deadline - performance.now());
    const u = left == null ? 1 : clamp(left / turnTotal, 0, 1);
    G.bar.style.transform = `scaleX(${left == null ? 0 : u})`;
    const pl = plates.get(state.turn);
    if (pl) { pl.ring.style.strokeDashoffset = String(100 - u * 100); pl.el.classList.toggle('low', left != null && left < 5500); }
    for (const [id, x] of plates) if (id !== state.turn) x.el.classList.remove('low');
    if (left != null && state.turn === state.you && left < 5200 && left > 0) {
      const sec = Math.ceil(left / 1000);
      if (sec !== lastTick) { lastTick = sec; audio.play('click', { rate: 1.5, gain: 0.9 }); if (sec <= 3) buzz(25); }
    } else lastTick = 0;
  }, 100);

  // ==== klavye ===============================================================================================================
  window.addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey || e.target.closest?.('input')) return;
    const k = e.key.toLocaleLowerCase('tr');
    if (modal) {
      if (k === 'escape' && modal.dismiss) { e.preventDefault(); return closeModal(); }
      const list = modal.el.querySelectorAll(modal.key === 'wheel' ? '.faces button' : '.color-btn, .target');
      if (/^[1-6]$/.test(k) && list[k - 1]) { e.preventDefault(); return list[k - 1].click(); }
      if (modal.key.startsWith('challenge:')) {
        const [yes, no] = modal.el.querySelectorAll('.choice');
        if (k === 'k') return yes.click();
        if (k === 'i' || k === 'ı') return no.click();
      }
      if (!modal.soft) {
        if (k === 'tab') {
          const f = [...modal.el.querySelectorAll('button:not(:disabled), input')], a = f[0], z = f.at(-1);
          if (e.shiftKey && document.activeElement === a) { e.preventDefault(); z.focus(); } else if (!e.shiftKey && document.activeElement === z) { e.preventDefault(); a.focus(); }
        }
        return;
      }
    }
    if (screen !== 'game' || !state) return;
    if (show.mode === 'cinema') { if (k === 'escape' || k === 'enter' || k === ' ') { e.preventDefault(); endBox.querySelector('.skip')?.click(); } return; }
    if (show.mode === 'score') { if (k === 'enter' && document.activeElement?.tagName !== 'BUTTON') doNext(); return; }
    if (state.phase !== 'playing') return;
    if (k === ' ') { e.preventDefault(); if (!e.repeat) doCall(); return; }
    if (e.repeat && !k.startsWith('arrow')) return;
    if (k === 'arrowleft' || k === 'arrowright') { e.preventDefault(); return hand.step(k === 'arrowleft' ? -1 : 1); }
    if (k === 'enter' || k === 'arrowup') {
      if (k === 'enter' && document.activeElement?.tagName === 'BUTTON' && !document.activeElement.classList.contains('card')) return;
      e.preventDefault(); if (hand.focusId != null) hand.play(hand.focusId);
    } else if (k === 'd') doDraw();
    else if (k === 'p') doPass();
    else if (k === 'e') openWheel();
    else if (k === 'y') { const c = state.catchable.find((id) => id !== me); if (c) doCatch(c); } else if (k === 'm') toggleMute();
  });
  const onResize = () => { boxes = null; safe(() => stage()?.resize()); lastDock = -1; reflow(true); };
  view.onChange(() => { paintTools(); onResize(); });
  audio.setMuted(muted);

  let linkTimer = 0, lostAt = 0;
  return {
    showJoin,
    onEvent, applyState,
    onWelcome(m) {
      me = m.id; needCode = false;
      invite = { where: m.where ?? null, remote: m.remote ?? null, oldPort: m.oldPort ?? null };
      urls = Array.isArray(m.urls) && m.urls.length ? m.urls : invite.where === 'remote' ? [] : [location.origin];
      // Bu sayfa zaten çalışan bir ağ adresinden açıldıysa en güvenilir adres odur.
      const own = urls.findIndex((u) => URL_TEXT(u) === location.host);
      urlIndex = own >= 0 ? own : Math.max(0, Math.min(urlIndex, urls.length - 1));
    },
    onInvite(m) {
      const before = invite.remote;
      invite = { ...invite, where: m.where ?? invite.where, remote: m.remote ?? null };
      const r = invite.remote;
      if (r?.url && before?.url !== r.url && r.can) { inviteTab = 'far'; audio.play('bell'); if (screen === 'game') toast(before?.url ? 'Uzaktan oynama linki değişti. Yenisi lobide.' : 'Uzaktan oynama linki hazır.'); }
      if (screen === 'lobby' && state) paintInvite();
    },
    onCode(m) { needCode = true; state = null; me = null; playersSig = ''; showJoin(m.msg || ''); const j = screenBox.join; if (j) { if (m.code && !j.codeIn.value) j.codeIn.value = m.code; if (!touch) j.codeIn.focus(); paintJoin(); } },
    onError(msg, joined) {
      if (!joined) { showJoin(msg); return; }
      const wasLocked = !!moveLock; unlock();
      audio.play('error', { gain: 0.7 });
      toast(msg, '#ff5a36', 'err');
      if (wasLocked && state && screen === 'game') applyGame(state);
      else if (state && screen === 'game') refreshControls();
    },
    onStatus(s) {
      status = s;
      const fine = s === 'online' || s === 'closed' || s === 'waiting';
      if (fine) { clearTimeout(linkTimer); linkTimer = 0; linkBar.hidden = true; lostAt = 0; }
      else if (!lostAt) lostAt = performance.now();
      linkBar.lastChild.textContent = lostAt && performance.now() - lostAt > 25000 ? (opts.web ? 'Masaya ulaşılamıyor. Masayı açan kişinin sayfası açık mı?' : 'Oyuna ulaşılamıyor. Oyun kapandıysa yeni link iste.') : 'Bağlantı koptu, yeniden bağlanıyor…';
      if (fine) { /* bağlı */ }
      else if (screen !== 'join') linkTimer = linkTimer || setTimeout(() => { linkBar.hidden = false; }, 900);
      if (s !== 'online') unlock();
      if (screen === 'join') paintJoin();
    },
    onReplaced(m) {
      const kicked = m?.reason === 'kicked';
      state = null; playersSig = '';
      const back = () => { closeModal(); opts.onGesture(); opts.onJoin(profile); };
      showJoin(kicked ? 'Oda sahibi seni masadan kaldırdı.' : '');
      if (kicked) return;
      openModal('replaced', h('div', { class: 'sheet notch' }, h('h2', {}, 'Oyun başka bir sekmede açıldı'), h('p', {}, 'Aynı anda tek yerden oynayabilirsin.'),
        h('div', { class: 'menu' }, h('button', { class: 'btn hot', type: 'button', onclick: back }, 'Burada devam et'))), { dismiss: false });
    },
    // Sahne sonradan yüklenir ya da düz masaya geçilirse var olan durum yeniden uygulanır.
    stageChanged() {
      playersSig = ''; lastDock = -1; boxes = null;
      if (!state) return;
      syncStage();
      reflow(true);
      if (show.mode === 'cinema') { cineRun++; showScore(); }
    },
    toast,
    get screen() { return screen; },
  };
}
