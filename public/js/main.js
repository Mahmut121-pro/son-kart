// SON KART - giriş noktası: bağlantı, arayüz, sahne ve sesi birbirine bağlar.
// Sahne ve ses isteğe bağlıdır: yüklenemezse oyun 2B masayla ve sessiz olarak aynen oynanır.
import { createNet, store } from './net.js';
import { createUI, FlatStage } from './ui.js';
import { AVATAR_OPTIONS } from './defs.js';

// Adresli sürüm (GitHub Pages): sunucu yoktur, masa onu açan kişinin sayfasında kurulur.
const WEB = globalThis.SONKART_WEB === true;
const web = WEB ? await import('./masa.js') : null;

let canvas = document.getElementById('stage');
const flatRoot = document.getElementById('flat');
const params = new URLSearchParams(location.search);

// --- ses: modül gelene kadar istekleri yutan, gelince devreden vekil ---
let realAudio = null, unlocked = false, wantedMusic = [null], wantedMute = false;
const quiet = (fn) => { try { return fn(); } catch (e) { console.warn('Ses:', e); return undefined; } };
const audio = {
  unlock() { unlocked = true; quiet(() => realAudio?.unlock()); },
  play(name, o) { if (realAudio && unlocked) quiet(() => realAudio.play(name, o)); },
  music(name, o) { wantedMusic = [name, o]; if (realAudio && unlocked) quiet(() => realAudio.music(name, o)); },
  setMuted(b) { wantedMute = b; quiet(() => realAudio?.setMuted(b)); },
  get muted() { return wantedMute; },
  get musicTime() { return realAudio?.musicTime ?? null; }, // dans, çalan müziğin vuruşuna bununla oturur
};
const audioReady = import('./audio.js').then((m) => {
  realAudio = m.audio ?? m.default ?? null;
  if (!realAudio) return;
  audio.setMuted(wantedMute);
  if (unlocked) { audio.unlock(); audio.music(...wantedMusic); }
}).catch((e) => console.warn('Ses modülü yüklenemedi, oyun sessiz sürecek.', e));
function gesture() {
  const first = !unlocked;
  audio.unlock();
  if (first) audio.music(...wantedMusic);
}
// Sayfa yenilenip oyuna doğrudan dönülürse OYNA düğmesi yoktur; ilk dokunuş sesi açar.
for (const type of ['pointerup', 'keydown', 'touchend']) window.addEventListener(type, gesture, { capture: true, passive: true });

// --- görüntü kalitesi ---
const coarse = window.matchMedia('(pointer: coarse)').matches;
const QUALITY = ['auto', 'high', 'low', 'mini', 'flat'];
let quality = store.get('sonkart.quality');
if (!QUALITY.includes(quality)) quality = 'auto';
// Otomatikte kare hızı yetmeyince inilen kademe bir gün hatırlanır: oyun bir dahaki sefere baştan akıcı açılır.
let learned = null;
try { const t = JSON.parse(store.get('sonkart.kademe2')); if (t && Date.now() - t.at < 864e5 && ['low', 'mini', 'flat'].includes(t.tier)) learned = t.tier; } catch { /* kayıt yok */ }
const levelNow = () => (quality !== 'auto' ? quality : learned || (coarse || Math.min(screen.width, screen.height) < 700 ? 'low' : 'high'));
const forceFlat = params.has('duz');
function onTier(tier) {
  learned = tier;
  store.set('sonkart.kademe2', JSON.stringify({ tier, at: Date.now() }));
  if (tier === 'flat') goFlat('kare hızı düşük');
}

// --- sahne ---
let stage = null, flat = false, run = 0;
function goFlat(reason) {
  if (flat) return;
  if (reason) console.warn('3B sahne kullanılamıyor, düz masaya geçildi.', reason);
  flat = true; run++;
  try { stage?.dispose?.(); } catch { /* yarım kalmış sahne */ }
  document.body.classList.add('is-flat');
  stage = new FlatStage(flatRoot, { audio });
  ui.stageChanged();
}
// WebGL bağlamı kaybolur ve geri gelmezse (uzun süre arka planda kalan telefon) düz masaya düş.
let lostTimer = 0;
function watchContext() {
  canvas.addEventListener('webglcontextlost', () => { clearTimeout(lostTimer); const mine = run; lostTimer = setTimeout(() => { if (mine === run) goFlat('WebGL bağlamı geri gelmedi'); }, document.hidden ? 15000 : 5000); });
  canvas.addEventListener('webglcontextrestored', () => clearTimeout(lostTimer));
}
async function loadStage() {
  const level = levelNow(), mine = ++run;
  if (forceFlat || level === 'flat') return goFlat();
  try {
    const { Stage } = await import('./stage.js');
    if (mine !== run) return;
    stage = new Stage(canvas, { audio, quality: level, auto: quality === 'auto', onTier });
    ui.stageChanged();
  } catch (e) { if (mine === run) goFlat(e); }
}
// Görüntü ayarı sayfa yenilenmeden değişir: masayı açan kişinin sayfası yenilenirse herkesin oyunu biterdi.
function rebuildStage() {
  clearTimeout(lostTimer);
  try { stage?.dispose?.(); } catch { /* eski sahne */ }
  stage = null; flat = false; document.body.classList.remove('is-flat');
  const fresh = canvas.cloneNode(false); canvas.replaceWith(fresh); canvas = fresh; watchContext();
  return loadStage();
}
watchContext();

// --- profil ---
function loadProfile() {
  try {
    const p = JSON.parse(store.get('sonkart.profile'));
    if (!p || typeof p.name !== 'string') return null;
    const avatar = {};
    for (const [k, list] of Object.entries(AVATAR_OPTIONS)) avatar[k] = list.includes(p.avatar?.[k]) ? p.avatar[k] : list[0];
    return { name: p.name.slice(0, 14), avatar };
  } catch { return null; }
}
const profile = loadProfile();

// --- arayüz ve bağlantı ---
const net = createNet({
  onWelcome: (m) => { store.set('sonkart.active', '1', 'sessionStorage'); ui.onWelcome(m); keepAwake(); },
  onState: (s) => ui.applyState(s),
  onEvent: (e) => ui.onEvent(e),
  onCode: (m) => { store.del('sonkart.active', 'sessionStorage'); ui.onCode(m); },
  onInvite: (m) => ui.onInvite(m),
  onError: (msg, joined) => ui.onError(msg, joined),
  onStatus: (s) => ui.onStatus(s),
  onReplaced: (m) => { store.del('sonkart.active', 'sessionStorage'); ui.onReplaced(m); },
}, WEB ? { open: (code) => (code ? web.guestSocket(code) : web.hostSocket()), patience: 26000 } : {});
const LABEL = { auto: 'Otomatik', high: 'Yüksek', low: 'Hızlı', mini: 'En hızlı', flat: 'Düz masa' };
const ui = createUI({
  root: document.getElementById('ui'), web: WEB,
  net, audio, profile,
  getStage: () => stage,
  soundsOn: (name) => audio.play(name),
  saveProfile: (p) => store.set('sonkart.profile', JSON.stringify(p)),
  onGesture: gesture,
  onJoin: (p, code) => net.join(p, code),
  onLeave: () => {
    store.del('sonkart.active', 'sessionStorage'); net.leave();
    if (WEB) { if (net.guest) { net.forget(); history.replaceState(null, '', location.pathname + location.search); } else web.closeTable(); }
  },
  graphicsLabel: () => LABEL[quality],
  onCycleGraphics: () => {
    store.del('sonkart.kademe2'); learned = null;
    quality = QUALITY[(QUALITY.indexOf(quality) + 1) % QUALITY.length];
    store.set('sonkart.quality', quality);
    rebuildStage();
  },
});

// Ekran oyun sırasında kapanmasın (yalnızca güvenli bağlamda var, yoksa sessizce geçilir)
let lock = null;
async function keepAwake() {
  try { if (navigator.wakeLock && !lock) { lock = await navigator.wakeLock.request('screen'); lock.addEventListener('release', () => { lock = null; }); } } catch { /* izin yok */ }
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && net.joined) keepAwake(); });

// iOS: iki parmakla yakınlaştırma ve basılı tutma menüsü oyunu bozmasın
for (const type of ['gesturestart', 'gesturechange']) document.addEventListener(type, (e) => e.preventDefault(), { passive: false });
document.addEventListener('contextmenu', (e) => { if (!e.target.closest?.('input, .addr')) e.preventDefault(); });
document.addEventListener('dragstart', (e) => e.preventDefault());

ui.showJoin();
// Aynı sekmede yenilenen sayfa oyuna kendiliğinden döner.
if (profile && store.get('sonkart.active', 'sessionStorage') === '1') net.join(profile);
Promise.race([audioReady, new Promise((r) => setTimeout(r, 1500))]).then(loadStage);
