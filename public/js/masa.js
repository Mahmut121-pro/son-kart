// SON KART - adresli sürüm: sunucu yok. Masayı açan kişinin sayfası odayı ve kuralları (server/room.js) kendi içinde çalıştırır;
// diğerleri ona doğrudan (WebRTC veri kanalı) bağlanır. Tarayıcıları yalnızca buluşturmak için PeerJS'in ücretsiz sunucusu kullanılır,
// oyun iletileri oradan geçmez. net.js burada dönen "soket"leri WebSocket gibi kullanır.
// Kartlar: her oyuncuya yalnızca kendi görünümü gönderilir (room.view). Masanın tamamını yalnızca masayı açan cihaz bilir.
import { store } from './net.js';
import { cleanCode, makeBucket, newCode, randomToken } from '../../server/rastgele.js';

const SIGNAL = 'wss://0.peerjs.com/peerjs', PREFIX = 'son-kart-masa-';
const ICE = [
  { urls: ['stun:stun.l.google.com:19302', 'stun:stun.cloudflare.com:3478'] },
  // PeerJS'in herkese açık aktarma sunucuları: doğrudan bağlanamayan ağlarda denenir, çalışacağının sözü yok
  { urls: ['turn:eu-0.turn.peerjs.com:3478', 'turn:us-0.turn.peerjs.com:3478'], username: 'peerjs', credential: 'peerjsp' },
];
const RATE = { burst: 30, perSecond: 15, drops: 300 };
const MAX_MESSAGE = 4096, MAX_GUESTS = 20, SILENT = 16000, MAX_BUFFER = 1 << 20;
const TEXT = {
  none: 'Bu kodla açık masa yok. Masayı açan kişinin sayfası açık mı? Link eskiyse yenisini iste.',
  meet: 'Buluşma sunucusuna ulaşılamıyor. İnternetini kontrol et, yeniden deneniyor.',
  link: 'Masa bulundu ama bağlantı kurulamadı. Mobil internetteysen Wi‑Fi’ye geçip dene.',
  full: 'Masada çok fazla bağlantı var. Biraz sonra yeniden dene.',
  old: 'Bu tarayıcı bağlantı kuramıyor. Güncel Chrome ya da Safari ile aç.',
};
const options = () => globalThis.SONKART_TEST || {}; // testler yerel buluşma sunucusu verir
const signalUrl = (id, token) => `${options().signal || SIGNAL}?key=peerjs&id=${encodeURIComponent(id)}&token=${token}&version=1.5.4`;
const peer = () => new RTCPeerConnection({ iceServers: options().ice || ICE, ...options().rtc });

// --- buluşma sunucusu ---
// Masayı açanda hep açık kalır ve koparsa kendini onarır; katılanda bağlantı kurulunca kapanır.
function meet(id, token, { onMessage, onFail = () => {}, onOpen = () => {}, keep = false }) {
  let ws = null, beat = 0, retry = 0, tries = 0, closed = false;
  const open = () => {
    if (closed) return;
    try { ws = new WebSocket(signalUrl(id, token)); } catch { return onFail('meet'); }
    const mine = ws, limit = setTimeout(() => mine.close(), 9000);
    let ready = false;
    ws.onmessage = (ev) => {
      let m; try { m = JSON.parse(ev.data); } catch { return; }
      if (m.type === 'OPEN') { ready = true; tries = 0; clearTimeout(limit); clearInterval(beat); beat = setInterval(() => send({ type: 'HEARTBEAT' }), 5000); onOpen(); } else if (m.type === 'ID-TAKEN') { closed = true; clearTimeout(limit); mine.close(); onFail('taken'); } else onMessage(m);
    };
    ws.onclose = () => {
      clearTimeout(limit); clearInterval(beat);
      if (closed || ws !== mine) return;
      if (keep) { onFail('meet'); retry = setTimeout(open, Math.min(15000, 1000 * 1.7 ** tries++)); } else if (!ready) onFail('meet');
    };
  };
  const send = (m) => { if (ws?.readyState !== 1) return false; ws.send(JSON.stringify(m)); return true; };
  open();
  return { send, get ready() { return ws?.readyState === 1; }, wake() { if (!closed && ws?.readyState > 1) { clearTimeout(retry); tries = 0; open(); } }, close() { closed = true; clearTimeout(retry); clearInterval(beat); ws?.close(); } };
}

// Uzak açıklama gelmeden varan adayları bekletir
function candidates(pc) {
  let wait = [];
  const put = (c) => pc.addIceCandidate(c).catch(() => {});
  return { add(c) { if (pc.remoteDescription) put(c); else if (wait.length < 60) wait.push(c); }, flush() { for (const c of wait) put(c); wait = []; } };
}

const asSocket = () => ({ readyState: 0, onopen: null, onmessage: null, onclose: null, onerror: null, reason: '' });

// ==== masayı açan ========================================================================================================
let table = null;
const where = new URL('.', document.baseURI).href.replace(/#.*$/, '');

async function makeTable() {
  const [{ Room, loadPlans }, { ScoreBook }] = await Promise.all([import('../../server/room.js'), import('../../server/skor.js')]);
  // Sayfa yenilenirse aynı kod sürer; arkadaşların linki geçersiz kalmaz.
  let kept = null; try { kept = JSON.parse(store.get('sonkart.masa', 'sessionStorage')); } catch { /* yeni masa */ }
  let code = cleanCode(kept?.code) || newCode(), token = typeof kept?.token === 'string' ? kept.token : randomToken(16);
  let signal = 'start', line = null;
  const save = () => store.set('sonkart.masa', JSON.stringify({ code, token }), 'sessionStorage');
  const room = new Room({
    plans: await loadPlans(),
    book: new ScoreBook({ read: () => JSON.parse(store.get('sonkart.skorlar') || 'null'), write: (d) => store.set('sonkart.skorlar', JSON.stringify(d)) }),
    invite: (conn) => ({ where: conn?.kind, remote: { state: signal === 'lost' ? 'lost' : 'ready', url: `${where}#${code}`, code, can: false, supported: true, msg: signal === 'lost' ? 'Yeni gelenler şu an giremiyor, buluşma sunucusu bekleniyor. Masadakiler oynamaya devam edebilir.' : '' } }),
  });
  const guests = new Map(); // arayan kimliği -> misafir

  function guest(src, offer) {
    guests.get(src)?.end();
    if (guests.size >= MAX_GUESTS) { line.send({ type: 'ANSWER', dst: src, payload: { no: 'full' } }); return; }
    const pc = peer(), ice = candidates(pc), allow = makeBucket(RATE);
    let ch = null, over = false, heard = Date.now();
    const conn = {
      seat: null, kind: 'remote',
      send(data) { if (ch?.readyState !== 'open') return; if (ch.bufferedAmount > MAX_BUFFER) return end(); try { ch.send(typeof data === 'string' ? data : JSON.stringify(data)); } catch { end(); } },
      close() { setTimeout(end, 250); }, // son ileti yola çıksın
    };
    const end = () => { if (over) return; over = true; clearInterval(watch); if (guests.get(src) === me) guests.delete(src); try { pc.close(); } catch { /* kapalı */ } room.disconnect(conn); };
    const me = { end, ice };
    const born = Date.now(), watch = setInterval(() => { if (Date.now() - heard > SILENT || (!ch && Date.now() - born > 30000)) end(); }, 2000);
    guests.set(src, me);
    pc.onicecandidate = (e) => { if (e.candidate) line.send({ type: 'CANDIDATE', dst: src, payload: { candidate: e.candidate.toJSON() } }); };
    pc.onconnectionstatechange = () => { if (pc.connectionState === 'failed' || pc.connectionState === 'closed') end(); };
    pc.ondatachannel = (e) => {
      if (ch) return e.channel.close();
      ch = e.channel;
      ch.onclose = end;
      ch.onmessage = (ev) => {
        heard = Date.now();
        const verdict = allow();
        if (verdict === 'close') return end();
        if (verdict === 'warn') conn.send({ t: 'error', msg: 'Çok hızlısın, biraz yavaşla.' });
        if (verdict !== 'ok' || typeof ev.data !== 'string' || ev.data.length > MAX_MESSAGE) return;
        let m = null; try { m = JSON.parse(ev.data); } catch { /* oda hata olarak yanıtlar */ }
        try { room.receive(conn, m); } catch (x) { console.error('Mesaj işlenemedi:', x); conn.send({ t: 'error', msg: 'Masada bir sorun oldu, tekrar dene.' }); }
      };
    };
    (async () => {
      await pc.setRemoteDescription({ type: 'offer', sdp: offer.sdp }); ice.flush();
      await pc.setLocalDescription(await pc.createAnswer());
      line.send({ type: 'ANSWER', dst: src, payload: { sdp: pc.localDescription.sdp } });
    })().catch((x) => { console.warn('Katılma isteği kabul edilemedi:', x.message); end(); });
  }
  function openLine() {
    save();
    line = meet(PREFIX + code, token, {
      keep: true,
      onOpen() { signal = 'ready'; room.announce(); },
      onFail(why) {
        if (why === 'taken') { code = newCode(); openLine(); room.announce(); return; } // çok küçük olasılık: kod başka masada
        if (signal !== 'lost') { signal = 'lost'; room.announce(); }
      },
      onMessage(m) {
        const src = typeof m.src === 'string' ? m.src.slice(0, 80) : '';
        if (!src) return;
        if (m.type === 'OFFER' && typeof m.payload?.sdp === 'string' && m.payload.sdp.length < 20000) guest(src, m.payload);
        else if (m.type === 'CANDIDATE' && m.payload?.candidate) guests.get(src)?.ice.add(m.payload.candidate);
      },
    });
  }
  openLine();
  const wake = () => { if (!document.hidden) line.wake(); };
  document.addEventListener('visibilitychange', wake); window.addEventListener('online', wake);
  const warn = (e) => { if (guests.size) { e.preventDefault(); e.returnValue = ''; } }; // yanlışlıkla kapatınca herkesin oyunu biter
  window.addEventListener('beforeunload', warn);
  return {
    room, get code() { return code; }, get guests() { return guests.size; },
    close() { window.removeEventListener('beforeunload', warn); document.removeEventListener('visibilitychange', wake); window.removeEventListener('online', wake); for (const g of [...guests.values()]) g.end(); line.close(); room.close(); store.del('sonkart.masa', 'sessionStorage'); table = null; },
  };
}

// Masayı açan kişinin kendi bağlantısı: aynı sayfanın içinde, ileti kopyalanarak geçer.
export function hostSocket() {
  const s = asSocket();
  let conn = null;
  s.send = (text) => queueMicrotask(() => { if (s.readyState === 1) table.room.receive(conn, JSON.parse(text)); });
  s.close = () => { if (s.readyState > 1) return; s.readyState = 3; if (conn) table?.room.disconnect(conn); };
  (async () => {
    table ||= makeTable();
    table = await table;
    if (s.readyState !== 0) return;
    conn = { seat: null, kind: 'local', send: (d) => { const data = typeof d === 'string' ? d : JSON.stringify(d); queueMicrotask(() => { if (s.readyState === 1) s.onmessage?.({ data }); }); }, close() { s.close(); setTimeout(() => s.onclose?.(), 0); } };
    s.readyState = 1; s.onopen?.();
  })().catch((e) => { console.error('Masa açılamadı:', e); table = null; s.readyState = 3; s.reason = 'Masa açılamadı. Sayfayı yenileyip dene.'; s.onclose?.(); });
  return s;
}
export async function closeTable() { const t = await table; t?.close(); }
export const tableInfo = () => (table && !table.then ? table : null);

// ==== masaya katılan ======================================================================================================
export function guestSocket(code) {
  const s = asSocket(), dst = PREFIX + cleanCode(code);
  if (typeof RTCPeerConnection === 'undefined') { s.send = s.close = () => {}; s.reason = TEXT.old; setTimeout(() => { s.readyState = 3; s.onclose?.(); }, 0); return s; }
  const pc = peer(), ice = candidates(pc), ch = pc.createDataChannel('son-kart');
  let answered = false, line = null;
  const end = (why) => {
    if (s.readyState > 1) return;
    if (s.readyState === 0) { s.reason = TEXT[why] || TEXT.link; s.unknown = why === 'none'; }
    s.readyState = 3; clearTimeout(limit); line?.close(); try { pc.close(); } catch { /* kapalı */ }
    s.onclose?.();
  };
  const limit = setTimeout(() => end(answered ? 'link' : line?.ready ? 'none' : 'meet'), 20000);
  ch.onopen = () => { if (s.readyState) return; clearTimeout(limit); s.readyState = 1; s.reason = ''; setTimeout(() => line?.close(), 1500); s.onopen?.(); };
  ch.onmessage = (ev) => s.onmessage?.(ev);
  ch.onclose = () => end('link');
  pc.onconnectionstatechange = () => { if (pc.connectionState === 'failed') end('link'); };
  const early = [];
  let offered = false;
  pc.onicecandidate = (e) => { if (!e.candidate) return; const c = e.candidate.toJSON(); if (offered) line.send({ type: 'CANDIDATE', dst, payload: { candidate: c } }); else early.push(c); };
  s.send = (text) => { if (ch.readyState === 'open') ch.send(text); };
  s.close = () => { const f = s.onclose; s.onclose = null; end('link'); s.onclose = f; };
  line = meet(`son-kart-${randomToken(14).replace(/[-_]/g, 'x')}`, randomToken(12), {
    onFail: () => end('meet'),
    async onOpen() {
      try {
        await pc.setLocalDescription(await pc.createOffer());
        line.send({ type: 'OFFER', dst, payload: { sdp: pc.localDescription.sdp } });
        offered = true; for (const c of early) line.send({ type: 'CANDIDATE', dst, payload: { candidate: c } });
      } catch { end('link'); }
    },
    onMessage(m) {
      if (m.src !== dst && m.type !== 'EXPIRE') return;
      if (m.type === 'ANSWER') { if (m.payload?.no) return end(m.payload.no); answered = true; pc.setRemoteDescription({ type: 'answer', sdp: String(m.payload?.sdp) }).then(() => ice.flush(), () => end('link')); }
      else if (m.type === 'CANDIDATE' && m.payload?.candidate) ice.add(m.payload.candidate);
      else if (m.type === 'EXPIRE' && !answered) end('none');
    },
  });
  return s;
}
