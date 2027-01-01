// SON KART - sunucu bağlantısı. Tek WebSocket, kendi kendini onaran: kopunca artan aralıkla,
// ekran açılınca / ağ gelince hemen yeniden bağlanır; ölü soketi ping ile fark eder.
const TOKEN_KEY = 'sonkart.token';
const CODE_KEY = 'sonkart.code';
const PING_EVERY = 5000;
const DEAD_AFTER = 13000;
const CONNECT_TIMEOUT = 7000;

// Gizli sekmede veya kısıtlı tarayıcıda depolama hata verebilir; oyun yine de çalışmalı.
export const store = {
  get(key, area = 'localStorage') { try { return window[area].getItem(key); } catch { return null; } },
  set(key, value, area = 'localStorage') { try { window[area].setItem(key, value); } catch { /* depolama yok */ } },
  del(key, area = 'localStorage') { try { window[area].removeItem(key); } catch { /* depolama yok */ } },
};

export function socketUrl(loc = window.location) {
  return `${loc.protocol === 'https:' ? 'wss' : 'ws'}://${loc.host}/ws`;
}

/**
 * handlers: onWelcome(msg), onState(s), onEvent(e), onError(metin, joined), onReplaced(msg), onStatus(durum)
 *           onCode(msg): uzaktan girişte oda kodu eksik ya da yanlış · onInvite(msg): davet bilgisi değişti
 * open(code): WebSocket gibi davranan bir bağlantı döndürür (adresli sürüm, masa.js). Verilmezse sunucuya WebSocket açılır.
 * durum: 'connecting' | 'online' | 'offline' | 'closed' | 'waiting' (bağlı ama masaya henüz oturtulmadı)
 */
export function createNet(handlers, { open = () => new WebSocket(socketUrl()), patience = CONNECT_TIMEOUT } = {}) {
  let ws = null;
  let profile = null;       // { name, avatar }: katılma isteği hazır mı
  let wanted = false;       // bağlantı isteniyor mu (ayrılınca / devralınınca false)
  let joined = false;
  let attempts = 0;
  let retryTimer = 0, beatTimer = 0, connectTimer = 0;
  let lastHeard = 0, pingN = 0;
  let token = store.get(TOKEN_KEY);
  // Uzaktan oynama linki oda kodunu # işaretinden sonra taşır; böylece kod sunucu kayıtlarına düşmez.
  let code = /^#([A-Za-z0-9]{4,12})$/.exec(window.location.hash)?.[1] || store.get(CODE_KEY, 'sessionStorage') || '';
  let status = 'closed', reason = '', seated = false;

  function setStatus(s) {
    if (s === status) return;
    status = s;
    handlers.onStatus?.(s);
  }
  function rawSend(msg) {
    if (!ws || ws.readyState !== 1) return false;
    try { ws.send(JSON.stringify(msg)); return true; } catch { return false; }
  }
  function drop() {
    clearInterval(beatTimer); clearTimeout(connectTimer);
    joined = false;
    const old = ws;
    ws = null;
    if (!old) return;
    old.onopen = old.onmessage = old.onclose = old.onerror = null;
    try { old.close(); } catch { /* zaten kapalı */ }
  }
  function scheduleRetry() {
    clearTimeout(retryTimer);
    if (!wanted) return setStatus('closed');
    setStatus('offline');
    const wait = Math.min(6000, 350 * 1.8 ** attempts) * (0.8 + Math.random() * 0.4);
    attempts++;
    retryTimer = setTimeout(connect, wait);
  }
  function lost() { drop(); scheduleRetry(); }

  function connect() {
    clearTimeout(retryTimer);
    if (!wanted) return;
    drop();
    setStatus('connecting');
    let sock;
    try { sock = open(code); } catch { return scheduleRetry(); }
    ws = sock;
    connectTimer = setTimeout(() => { if (ws === sock && !joined) lost(); }, patience);
    sock.onopen = () => {
      reason = '';
      lastHeard = Date.now();
      rawSend({ t: 'join', name: profile.name, avatar: profile.avatar, ...(token ? { token } : {}), ...(code ? { code } : {}) });
      beatTimer = setInterval(beat, PING_EVERY);
    };
    sock.onmessage = (ev) => {
      lastHeard = Date.now();
      let m;
      try { m = JSON.parse(ev.data); } catch { return; }
      if (ws === sock) receive(m);
    };
    sock.onclose = sock.onerror = () => { if (ws !== sock) return;
      reason = sock.reason || '';
      // Hiç oturmadan "böyle masa yok" denirse kod yeniden sorulur; daha önce oturmuşsa masa geri gelene dek denenir.
      if (sock.unknown && !seated) { const tried = code; receive({ t: 'code', wrong: true, msg: reason, code: tried }); } else lost();
    };
  }
  function beat() {
    if (Date.now() - lastHeard > DEAD_AFTER) return lost();
    rawSend({ t: 'ping', n: ++pingN });
  }

  function receive(m) {
    switch (m.t) {
      case 'welcome':
        joined = seated = true; attempts = 0;
        clearTimeout(connectTimer);
        if (m.token) { token = m.token; store.set(TOKEN_KEY, token); }
        if (code) store.set(CODE_KEY, code, 'sessionStorage');
        setStatus('online');
        handlers.onWelcome?.(m);
        break;
      case 'code': // kod girilene kadar yeniden bağlanmayı deneme
        wanted = false; code = '';
        store.del(CODE_KEY, 'sessionStorage');
        drop(); clearTimeout(retryTimer);
        setStatus('closed');
        handlers.onCode?.(m);
        break;
      case 'invite': handlers.onInvite?.(m); break;
      case 'state': handlers.onState?.(m.s); break;
      case 'ev': handlers.onEvent?.(m.e); break;
      case 'error':
        if (!joined) {
          // Masa dolu ya da maç sürüyor: soket açık kalır, sunucu yer açılınca 'welcome' gönderir.
          clearTimeout(connectTimer); attempts = 0;
          setStatus('waiting');
        }
        handlers.onError?.(String(m.msg || 'Bir şeyler ters gitti.'), joined);
        break;
      case 'replaced':
        wanted = false;
        drop(); clearTimeout(retryTimer);
        setStatus('closed');
        handlers.onReplaced?.(m);
        break;
      default: break; // pong ve tanınmayan iletiler: lastHeard yeterli
    }
  }

  // Telefon kilidi açıldı, ağ geri geldi, sayfa önbellekten döndü: beklemeden kontrol et.
  function wake() {
    if (!wanted) return;
    if (!ws || ws.readyState > 1) { attempts = 0; return connect(); }
    if (ws.readyState !== 1) return;
    const sock = ws, before = lastHeard;
    rawSend({ t: 'ping', n: ++pingN });
    setTimeout(() => { if (ws === sock && lastHeard === before) { attempts = 0; connect(); } }, 2500);
  }
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') wake(); });
  window.addEventListener('online', wake);
  window.addEventListener('pageshow', (e) => { if (e.persisted) wake(); });

  return {
    get status() { return status; },
    get joined() { return joined; },
    get reason() { return reason; },          // bağlanamama nedeni (adresli sürümde)
    get guest() { return !!code; },           // kodla mı giriliyor
    join(p, newCode = null) {
      if (newCode) code = newCode;
      profile = p; wanted = true; attempts = 0;
      connect();
    },
    // Açık bağlantıda görünüş/isim değişikliği
    updateProfile(p) { profile = p; return joined && rawSend({ t: 'avatar', name: p.name, avatar: p.avatar }); },
    send(msg) { return joined && rawSend(msg); },
    leave() { wanted = false; clearTimeout(retryTimer); drop(); setStatus('closed'); },
    forget() { code = ''; store.del(CODE_KEY, 'sessionStorage'); },
  };
}
