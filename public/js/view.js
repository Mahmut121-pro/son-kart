// SON KART - ekran: oyunun çizildiği kutu (#app), yan çevirme ve tam ekran.
// Telefonun döndürme kilidi açık olsa da oyun yan oynanabilsin diye kutunun kendisi CSS ile 90 derece döndürülür.
// Bu yüzden arayüzde window.innerWidth ya da clientX doğrudan kullanılmaz: hep view.W/H, view.point() ve view.rect().
import { store } from './net.js';

const app = document.getElementById('app');
export const touch = window.matchMedia('(pointer: coarse)').matches;
const IPHONE = /iPhone|iPod/.test(navigator.userAgent);
const standalone = () => window.matchMedia('(display-mode: standalone), (display-mode: fullscreen)').matches || navigator.standalone === true;
const doc = document, root = doc.documentElement;
const listeners = new Set();
let want = touch && store.get('sonkart.yan') === '1';
let typing = false, locked = false, typeTimer = 0;

export const view = { W: window.innerWidth, H: window.innerHeight, turned: false, onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); } };

function apply() {
  const w = Math.max(1, window.innerWidth), hh = Math.max(1, window.innerHeight);
  const turned = want && !typing && hh > w; // telefon zaten yatıksa ayrıca döndürülmez
  const W = turned ? hh : w, H = turned ? w : hh;
  if (W === view.W && H === view.H && turned === view.turned && app.style.width) return;
  Object.assign(view, { W, H, turned });
  app.style.width = `${W}px`; app.style.height = `${H}px`;
  app.style.transform = turned ? `translateX(${w}px) rotate(90deg)` : '';
  root.classList.toggle('turned', turned);
  for (const fn of listeners) try { fn(view); } catch (e) { console.error('Ekran değişimi:', e); }
}
const later = () => { apply(); setTimeout(apply, 120); setTimeout(apply, 400); };
window.addEventListener('resize', apply);
window.addEventListener('orientationchange', later);
window.visualViewport?.addEventListener('resize', apply);
// Yazı yazılırken klavye dik açılır; oyun da o sırada dik durur.
const writes = (el) => el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement;
doc.addEventListener('focusin', (e) => { if (writes(e.target)) { clearTimeout(typeTimer); typing = true; apply(); } });
doc.addEventListener('focusout', (e) => { if (writes(e.target)) { clearTimeout(typeTimer); typeTimer = setTimeout(() => { typing = false; apply(); }, 320); } });

// Ekran koordinatı -> oyunun kendi koordinatı
view.point = (x, y) => (view.turned ? { x: y, y: window.innerWidth - x } : { x, y });
view.rect = (el) => {
  const r = el.getBoundingClientRect();
  if (!view.turned) return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height };
  const w = window.innerWidth;
  return { left: r.top, top: w - r.right, right: r.bottom, bottom: w - r.left, width: r.height, height: r.width };
};

// --- yan çevirme ---
export const canTurn = () => touch && (want || window.innerHeight > window.innerWidth);
export const isTurned = () => want;
async function lockLandscape() { try { await screen.orientation.lock('landscape'); locked = true; } catch { locked = false; } later(); }
export function toggleTurn() {
  want = !want; store.set('sonkart.yan', want ? '1' : '0');
  if (want) { if (isFull()) lockLandscape(); } else if (locked) { locked = false; try { screen.orientation.unlock(); } catch { /* desteklenmiyor */ } }
  later();
}

// --- tam ekran ---
const canFull = () => !!(doc.fullscreenEnabled || doc.webkitFullscreenEnabled);
export const isFull = () => !!(doc.fullscreenElement || doc.webkitFullscreenElement);
// 'var': düğme çalışır · 'anlat': iPhone sayfaları tam ekran yapamaz, nasıl büyütüleceği anlatılır · null: gerek yok
export const fullMode = () => (canFull() ? 'var' : IPHONE && !standalone() ? 'anlat' : null);
export async function toggleFull() {
  try {
    if (isFull()) { await (doc.exitFullscreen || doc.webkitExitFullscreen).call(doc); return; }
    const p = (root.requestFullscreen || root.webkitRequestFullscreen).call(root, { navigationUI: 'hide' });
    await p;
    if (want) lockLandscape();
  } catch { /* tarayıcı izin vermedi */ }
  later();
}
for (const type of ['fullscreenchange', 'webkitfullscreenchange']) doc.addEventListener(type, () => { later(); for (const fn of listeners) fn(view); });

apply();
