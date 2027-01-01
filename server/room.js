// SON KART - oda: lobi, koltuklar, süreler, botlar, el sonu ve maç akışı.
// Ağdan bağımsızdır; bağlantı nesnesi { send(nesne ya da JSON metni), close(code, reason) } arayüzünü sağlar.
import { AVATAR_OPTIONS, DEFAULT_RULES, EMOTES, PHRASES, THROWS, TWISTS, makeRng, titleOf, unlocked } from '../public/js/defs.js';
import { apply, autoAction, createRound, scoreRound, turnId, viewOf } from './rules.js';
import { AUTOPILOT, Bot, BOT_NAMES } from './bot.js';
import { MatchLog } from './oduller.js';
import { randomInt, randomToken } from './rastgele.js';
import { ScoreBook } from './skor.js';

export const MIN_SEATS = 2;
export const MAX_SEATS = 6;
export const NAME_MAX = 14;

// Milisaniye. Testler küçük değerlerle çalıştırır.
export const TIMING = {
  second: 1000,        // turnSeconds'ın bir saniyesi
  away: 8000,          // kopan oyuncunun sırasında bekleme
  awayNext: 700,       // aynı turun devam hamlesi (çektiğini oynama gibi)
  dealing: 2200,       // dağıtma canlandırması için ilk hamleye eklenen pay
  bots: 1,             // bot gecikmelerinin çarpanı
  roundEnd: 90000,     // el sonu ekranının en uzun süresi
  hostGrace: 8000,     // kopan oda sahibinin yetkisini koruduğu süre
  seatGrace: 30000,    // lobide kopan oyuncunun koltuğunun saklandığı süre
  abandon: 600000,     // kimse kalmayınca odanın sıfırlanması
  waitGrace: 15000,    // sıra bekleyen kopup dönerse yerinin saklandığı süre
  emoteGap: 600,
  throwGap: 1200,      // iki fırlatma arası
};

const EMPTY_VIEW = {
  hand: [], playable: [], top: null, color: null, dir: 1, turn: null, drawPile: 0, pendingDraw: 0,
  need: null, catchable: [], canCall: false, jumpable: [],
};

// --- Girdi temizleme -------------------------------------------------------------------------------------------

const segmenter = new Intl.Segmenter('tr', { granularity: 'grapheme' });

export function cleanName(raw) {
  if (typeof raw !== 'string') return '';
  const text = raw.slice(0, 200).normalize('NFC')
    .replace(/[\p{Z}\s]+/gu, ' ')
    .replace(/[\p{C}<>&"`\\]/gu, '')     // denetim, görünmez, yön değiştirici ve HTML karakterleri
    .replace(/'/g, '’')
    .replace(/(\p{M}{2})\p{M}+/gu, '$1')  // üst üste yığılmış işaretler
    .trim();
  let out = '';
  for (const { segment } of segmenter.segment(text)) {
    if (out.length + segment.length > NAME_MAX) break;
    out += segment;
  }
  return out.trim();
}

export function cleanAvatar(raw, fallback) {
  const out = {};
  for (const key of Object.keys(AVATAR_OPTIONS)) {
    const value = raw && typeof raw === 'object' ? raw[key] : undefined;
    out[key] = AVATAR_OPTIONS[key].includes(value) ? value : fallback[key];
  }
  return out;
}

export function randomAvatar(rng) {
  const out = {};
  for (const key of Object.keys(AVATAR_OPTIONS)) out[key] = rng.pick(AVATAR_OPTIONS[key]);
  return out;
}

export function cleanRules(raw, current) {
  const next = { ...current };
  if (!raw || typeof raw !== 'object') return next;
  for (const key of ['stacking', 'drawUntil', 'sevenZero', 'jumpIn', 'party', 'twists']) if (typeof raw[key] === 'boolean') next[key] = raw[key];
  const seconds = raw.turnSeconds, target = raw.targetScore;
  if (Number.isFinite(raw.handSize)) next.handSize = Math.min(9, Math.max(3, Math.round(raw.handSize)));
  if (Number.isFinite(seconds)) next.turnSeconds = seconds <= 0 ? 0 : Math.min(300, Math.max(5, Math.round(seconds)));
  if (Number.isFinite(target)) next.targetScore = Math.min(5000, Math.max(1, Math.round(target)));
  return next;
}

// Henüz açılmamış şapka ya da dans seçilmişse ilk seçeneğe döner.
export function lockAvatar(avatar, rounds) {
  const out = { ...avatar };
  for (const key of ['hat', 'dance']) if (!unlocked(key, out[key], rounds)) out[key] = AVATAR_OPTIONS[key][0];
  return out;
}

const sameName = (a, b) => a.toLocaleLowerCase('tr') === b.toLocaleLowerCase('tr');

// --- Ölüm planları ---------------------------------------------------------------------------------------------

const FALLBACK_PLANS = {
  CAUSES: [{ id: 'patlama', label: 'Patlama' }],
  pickCauses: (rng, count) => Array(count).fill('patlama'),
  planDeath: ({ seed, cause }) => ({ seed, cause, caption: 'Bu el ona ağır geldi.' }),
};

export async function loadPlans() {
  try {
    const m = await import('../public/js/death-plan.js');
    if (typeof m.pickCauses === 'function' && typeof m.planDeath === 'function' && Array.isArray(m.CAUSES)) return m;
    console.error('death-plan.js beklenen işlevleri sunmuyor, yedek plan kullanılıyor.');
  } catch (e) {
    console.error('death-plan.js yüklenemedi, yedek plan kullanılıyor:', e.message);
  }
  return FALLBACK_PLANS;
}

// --- Oda ---------------------------------------------------------------------------------------------------------

export class Room {
  constructor({ urls = () => [], timing = {}, plans = FALLBACK_PLANS, book = new ScoreBook(), invite = () => ({}) } = {}) {
    this.book = book;               // kalıcı skorlar
    this.invite = invite;           // karşılama iletisine eklenen davet bilgisi (bağlantıya göre)
    this.log = new MatchLog();
    this.twist = null;              // bu elin sürprizi
    this.active = null;             // bu elde geçerli kurallar (sürpriz dahil)
    this.formerHost = null;         // yetkisi kopunca devredilen oda sahibi
    this.urls = urls;
    this.timing = { ...TIMING, ...timing };
    this.plans = plans;
    this.seats = [];
    this.waiting = [];              // maç sürerken ya da masa doluyken gelenler: { conn|null, name, avatar, token, lostAt }
    this.retired = new Map();       // koltuğu düşen belirteç -> { wins }
    this.hostId = null;
    this.rules = { ...DEFAULT_RULES };
    this.phase = 'lobby';
    this.round = 0;
    this.game = null;
    this.gameRng = null;
    this.dealerId = null;
    this.result = null;
    this.recentCauses = [];
    this.nextId = 1;
    this.timers = new Map();
    this.turnKey = null;
    this.deadline = null;
    this.rng = makeRng(randomInt(2 ** 32));
  }

  // ---- yardımcılar ----

  #timer(name, ms, fn) {
    this.#clear(name);
    this.timers.set(name, setTimeout(() => {
      this.timers.delete(name);
      try { fn(); } catch (e) { console.error('Oda zamanlayıcı hatası:', name, e); this.#recover(); }
    }, Math.max(0, ms)));
  }
  #clear(name) { clearTimeout(this.timers.get(name)); this.timers.delete(name); }
  #clearWhere(test) { for (const name of [...this.timers.keys()]) if (test(name)) this.#clear(name); }

  // Beklenmeyen bir hata oyunu dondurmasın: sıra zamanlayıcısını yeniden kur.
  #recover() { this.turnKey = null; try { this.#schedule(); } catch (e) { console.error(e); } }

  seat(id) { return this.seats.find((s) => s.id === id) || null; }
  get humans() { return this.seats.filter((s) => !s.bot); }
  get online() { return this.seats.filter((s) => !s.bot && s.conn); }

  stats() { return { phase: this.phase, round: this.round, players: this.seats.length, online: this.online.length }; }

  #uniqueName(wanted, self = null) {
    const taken = (n) => this.seats.some((s) => s !== self && sameName(s.name, n));
    let base = wanted, name = wanted, k = 2;
    if (!base) { base = 'Oyuncu'; name = `Oyuncu ${this.nextId}`; }
    while (taken(name)) {
      const tail = ` ${k++}`;
      name = base.slice(0, NAME_MAX - tail.length).trimEnd() + tail;
    }
    return name;
  }

  // ---- bağlantı olayları ----

  receive(conn, msg) {
    if (!msg || typeof msg !== 'object' || Array.isArray(msg) || typeof msg.t !== 'string') return this.#error(conn, 'Anlaşılmayan mesaj.');
    if (msg.t === 'ping') return conn.send({ t: 'pong', n: Number.isFinite(msg.n) ? msg.n : 0 });
    if (msg.t === 'join') return this.#join(conn, msg);
    const seat = conn.seat;
    if (!seat) return this.#error(conn, this.waiting.some((w) => w.conn === conn) ? this.#waitText() : 'Önce oyuna katılmalısın.');

    switch (msg.t) {
      case 'play': return this.#move(conn, { t: 'play', cardId: msg.cardId, color: msg.color, target: msg.target ?? undefined });
      case 'draw': case 'pass': case 'call': return this.#move(conn, { t: msg.t });
      case 'color': return this.#move(conn, { t: 'color', color: msg.color });
      case 'challenge': return this.#move(conn, { t: 'challenge', accept: msg.accept });
      case 'catch': return this.#move(conn, { t: 'catch', target: msg.target });
      case 'emote': return this.#emote(seat, msg.e);
      case 'say': return this.#say(seat, msg.p);
      case 'throw': return this.#throw(seat, msg);
      case 'next': return this.#ready(seat);
      case 'avatar': {
        if (this.phase !== 'lobby') return this.#error(conn, 'Görünüm yalnızca lobide değiştirilebilir.');
        this.#profile(seat, msg);
        return this.#sync();
      }
      case 'rules': case 'addBot': case 'kick': case 'start': case 'lobby': case 'clearBoard':
        if (seat.id !== this.hostId) return this.#error(conn, 'Bunu yalnızca oda sahibi yapabilir.');
        return this.#hostAction(conn, msg);
      default: return this.#error(conn, 'Anlaşılmayan mesaj.');
    }
  }

  disconnect(conn) {
    for (const w of this.waiting) if (w.conn === conn) { w.conn = null; w.lostAt = Date.now(); }
    const seat = conn.seat;
    conn.seat = null;
    if (!seat || seat.conn !== conn) return;
    seat.conn = null;
    seat.awaySince = Date.now();
    this.#emit([{ t: 'left', id: seat.id }]);
    this.#timer('host', this.timing.hostGrace, () => { if (this.#checkHost()) this.#sync(); });
    if (this.phase === 'lobby') this.#seatTimer(seat);
    this.#turnPlayerChanged(seat);
    if (this.#allReady()) return this.#proceed();
    this.#sync();
  }

  close() {
    this.#clearWhere(() => true);
    this.closed = true;
  }

  #error(conn, msg) { conn.send({ t: 'error', msg }); }

  #join(conn, msg) {
    const token = typeof msg.token === 'string' && /^[\w-]{10,64}$/.test(msg.token) ? msg.token : null;
    if (conn.seat) {
      if (this.phase === 'lobby') this.#profile(conn.seat, msg);
      this.#welcome(conn.seat);
      return this.#sync();
    }

    let seat = token ? this.seats.find((s) => !s.bot && s.token === token) : null;
    // Belirteci kaybolan (ör. gizli sekme) ama aynı adla dönen kopuk oyuncu koltuğunu geri alır.
    const name = cleanName(msg.name);
    if (!seat && this.phase !== 'lobby' && name) seat = this.humans.find((s) => !s.conn && sameName(s.name, name)) || null;
    if (seat) return this.#resume(conn, seat, msg);

    if (this.phase === 'lobby' && this.seats.length < MAX_SEATS) {
      this.#sit(conn, { name: msg.name, avatar: msg.avatar, token });
      return this.#sync();
    }
    this.waiting = this.waiting.filter((w) => w.conn !== conn && !(w.conn === null && sameName(w.name, name)));
    this.waiting.push({ conn, name, avatar: msg.avatar, token, lostAt: 0 });
    this.#error(conn, this.#waitText());
    this.#schedule();
  }

  #waitText() {
    return this.seats.length >= MAX_SEATS ? `Masa dolu (en çok ${MAX_SEATS} kişi). Yer açılınca oturacaksın.` : 'Maç sürüyor. Sıradaki elde masaya oturacaksın.';
  }

  #resume(conn, seat, msg) {
    const old = seat.conn;
    if (old && old !== conn) {
      old.seat = null;
      old.send({ t: 'replaced' });
      old.close(4001, 'replaced');
    }
    seat.conn = conn;
    conn.seat = seat;
    seat.awaySince = null;
    this.#clear('seat:' + seat.id);
    if (this.phase === 'lobby') this.#profile(seat, msg);
    this.#checkHost();
    // Oyunu açan bilgisayar kısa bir kopmadan sonra dönünce oda yine onundur.
    if (this.formerHost === seat.id && conn.kind === 'local') { this.hostId = seat.id; this.formerHost = null; }
    this.#welcome(seat);
    if (!old) this.#emit([{ t: 'joined', id: seat.id }]);
    this.#turnPlayerChanged(seat);
    this.#sync();
  }

  #sit(conn, { name, avatar, token }) {
    const past = token && this.retired.get(token);
    const seatName = this.#uniqueName(cleanName(name));
    const seat = {
      id: 'p' + this.nextId, token: token && past ? token : randomToken(),
      name: seatName, avatar: lockAvatar(cleanAvatar(avatar, randomAvatar(this.rng)), this.book.get(seatName).rounds),
      bot: false, brain: null, conn, score: 0, wins: past ? past.wins : 0, ready: false, awaySince: null, lastEmote: 0,
    };
    seat.pilot = new Bot(seat.id, randomInt(2 ** 32), AUTOPILOT);
    this.nextId++;
    if (past) this.retired.delete(token);
    this.seats.push(seat);
    if (conn) conn.seat = seat;
    this.#checkHost();
    if (conn) this.#welcome(seat);
    this.#emit([{ t: 'joined', id: seat.id }]);
    return seat;
  }

  // Sıra bekleyenleri oturtur. O anda kopuk olan da oturur; aynı adla dönünce koltuğunu bulur.
  #seatWaiting() {
    this.waiting = this.waiting.filter((w) => w.conn || Date.now() - w.lostAt < this.timing.waitGrace);
    while (this.waiting.length && this.seats.length < MAX_SEATS) {
      const w = this.waiting.shift();
      const seat = this.#sit(w.conn, w);
      if (!w.conn) { seat.awaySince = w.lostAt; if (this.phase === 'lobby') this.#seatTimer(seat); }
    }
  }

  #welcome(seat) {
    seat.conn.send({ t: 'welcome', id: seat.id, token: seat.token, isHost: seat.id === this.hostId, urls: seat.conn.kind === 'remote' ? [] : this.urls(), ...this.invite(seat.conn) });
  }

  #profile(seat, msg) {
    const name = cleanName(msg.name);
    if (name && name !== seat.name) seat.name = this.#uniqueName(name, seat);
    seat.avatar = lockAvatar(cleanAvatar(msg.avatar, seat.avatar), this.book.get(seat.name).rounds);
  }

  // Oda sahibi yoksa ya da uzun süredir kopuksa yetkiyi bağlı bir insana devreder. Değiştiyse true.
  #checkHost() {
    const host = this.seat(this.hostId);
    if (host && !host.bot && (host.conn || Date.now() - host.awaySince < this.timing.hostGrace - 5)) return false;
    const heir = this.online[0] || (host && !host.bot ? host : this.humans[0]) || null;
    const id = heir ? heir.id : null;
    if (id === this.hostId) return false;
    if (host && !host.bot) this.formerHost = host.id;
    this.hostId = id;
    return true;
  }

  #seatTimer(seat) {
    this.#timer('seat:' + seat.id, this.timing.seatGrace, () => {
      if (this.phase !== 'lobby' || seat.conn || !this.seats.includes(seat)) return;
      this.#removeSeat(seat);
      this.#sync();
    });
  }

  #removeSeat(seat) {
    this.seats = this.seats.filter((s) => s !== seat);
    this.#clearWhere((n) => n.endsWith(':' + seat.id));
    if (!seat.bot) {
      this.retired.set(seat.token, { wins: seat.wins });
      if (this.retired.size > 40) this.retired.delete(this.retired.keys().next().value);
    }
    if (!this.humans.length) { this.seats = []; this.hostId = null; }
    this.#checkHost();
    if (this.phase === 'lobby') this.#seatWaiting();
  }

  // ---- oda sahibi komutları ----

  #hostAction(conn, msg) {
    if (msg.t === 'lobby') {
      if (this.phase === 'lobby') return;
      return this.#toLobby();
    }
    if (msg.t === 'kick') return this.#kick(conn, msg.id);
    if (msg.t === 'clearBoard' && this.phase === 'lobby') { this.book.clear(); return this.#sync(); }
    if (this.phase !== 'lobby') return this.#error(conn, 'Bu yalnızca lobide yapılabilir.');
    if (msg.t === 'rules') { this.rules = cleanRules(msg.rules, this.rules); return this.#sync(); }
    if (msg.t === 'addBot') {
      if (this.seats.length >= MAX_SEATS) return this.#error(conn, `Masa dolu. En çok ${MAX_SEATS} kişi oynayabilir.`);
      this.#addBot();
      return this.#sync();
    }
    if (this.seats.length < MIN_SEATS) return this.#error(conn, 'En az 2 oyuncu gerekli. İstersen bot ekle.');
    this.round = 0;
    this.twist = null;
    this.log.reset();
    for (const s of this.seats) s.score = 0;
    this.#startRound();
  }

  #addBot() {
    const free = BOT_NAMES.filter((n) => !this.seats.some((s) => sameName(s.name, n)));
    const id = 'p' + this.nextId++;
    this.seats.push({
      id, token: null, name: this.#uniqueName(this.rng.pick(free.length ? free : BOT_NAMES)), avatar: randomAvatar(this.rng), bot: true,
      brain: new Bot(id, randomInt(2 ** 32)), conn: null, score: 0, wins: 0, ready: false, awaySince: null, lastEmote: 0,
    });
    this.#emit([{ t: 'joined', id }]);
  }

  #kick(conn, id) {
    const seat = this.seat(id);
    if (!seat) return this.#error(conn, 'Böyle bir oyuncu yok.');
    if (seat.conn === conn) return this.#error(conn, 'Kendini çıkaramazsın.');
    if (seat.bot && this.phase !== 'lobby') return this.#error(conn, 'Botlar maç sürerken çıkarılamaz.');
    const old = seat.conn;
    if (old || seat.bot) this.#emit([{ t: 'left', id: seat.id }]);
    if (old) {
      old.seat = null;
      old.send({ t: 'error', msg: 'Oda sahibi seni oyundan çıkardı.' });
      old.send({ t: 'replaced', reason: 'kicked' }); // istemci kendiliğinden yeniden bağlanmasın
      old.close(4002, 'kicked');
    }
    seat.conn = null;
    if (this.phase === 'lobby') this.#removeSeat(seat);
    else {
      // Maç ortasında koltuk boşalmaz: elini bir bot devralır.
      seat.bot = true;
      seat.token = null;
      seat.brain = new Bot(seat.id, randomInt(2 ** 32));
      seat.ready = true;
      this.#turnPlayerChanged(seat);
      if (this.#allReady()) return this.#proceed();
    }
    this.#sync();
  }

  #emote(seat, e) {
    if (!EMOTES.includes(e)) return;
    const now = Date.now();
    if (now - seat.lastEmote < this.timing.emoteGap) return;
    seat.lastEmote = now;
    this.#emit([{ t: 'emote', by: seat.id, e }]);
  }

  #say(seat, p) {
    if (!Number.isInteger(p) || p < 0 || p >= PHRASES.length) return;
    const now = Date.now();
    if (now - seat.lastEmote < this.timing.emoteGap) return;
    seat.lastEmote = now;
    this.#emit([{ t: 'say', by: seat.id, p }]);
  }
  #throw(seat, { item, target }) {
    if (typeof item !== 'string' || !Object.hasOwn(THROWS, item) || target === seat.id || !this.seat(target)) return;
    const now = Date.now();
    if (now - (seat.lastThrow || 0) < this.timing.throwGap) return;
    seat.lastThrow = now;
    this.#emit([{ t: 'throw', by: seat.id, target, item }]);
    // Botlar da altta kalmaz: bazen aynısını geri atar.
    const bot = this.seat(target);
    if (bot.bot && item !== 'gul' && this.rng.chance(0.55)) {
      this.#timer('mood:' + bot.id, 900 * this.timing.bots, () => { if (this.seat(bot.id) && this.seat(seat.id)) this.#emit([{ t: 'throw', by: bot.id, target: seat.id, item }]); });
    }
  }

  // ---- el akışı ----

  // İkinci elden başlayarak bir sürpriz: gerçekten bir şey değiştiren ve az önce çıkmamış olan
  #pickTwist() {
    if (!this.rules.twists || this.round < 2) return null;
    const last = this.twist?.id;
    const fits = TWISTS.filter((t) => t.id !== last && (t.mult || Object.entries(t.rules).some(([k, v]) => (k === 'handSize' ? this.rules[k] > v : k === 'turnSeconds' ? !this.rules[k] || this.rules[k] > v : this.rules[k] !== v))));
    return fits.length ? this.rng.pick(fits) : null;
  }

  #startRound() {
    this.#clearGameTimers();
    this.#seatWaiting();
    const n = this.seats.length;
    const last = this.seats.findIndex((s) => s.id === this.dealerId);
    const dealer = this.round === 0 || last < 0 ? this.rng.int(0, n - 1) : (last + 1) % n;
    this.dealerId = this.seats[dealer].id;
    this.gameRng = makeRng(randomInt(2 ** 32));
    this.round++;
    this.twist = this.#pickTwist();
    this.active = { ...this.rules, ...this.twist?.rules };
    this.phase = 'playing';
    this.result = null;
    for (const s of this.seats) { s.ready = false; s.reacted = {}; }
    const { state, events } = createRound({ seats: this.seats.map((s) => s.id), dealer, rules: this.active, rng: this.gameRng });
    this.game = state;
    this.moveFrom = Date.now() + this.timing.dealing;
    if (this.twist) events.unshift({ t: 'twist', id: this.twist.id });
    this.#emit(events);
    this.#sync();
  }

  // İnsandan gelen oyun hamlesi
  #move(conn, action) {
    if (this.phase !== 'playing') return this.#error(conn, 'Şu an oyun oynanmıyor.');
    const error = this.#act(conn.seat.id, action);
    if (error) {
      this.#error(conn, error);
      conn.send({ t: 'state', s: this.view(conn.seat) }); // ekran sunucuyla yeniden eşitlensin
    }
  }

  #act(id, action) {
    const r = apply(this.game, { ...action, by: id }, this.gameRng);
    if (!r.ok) return r.error;
    if (r.state.moves !== this.game.moves) { // hız ödülü yalnızca kendi oynayan insana sayılır
      if (this.seat(id)?.conn && turnId(this.game) === id) this.log.move(id, (Date.now() - this.moveFrom) / 1000);
      this.moveFrom = Date.now();
    }
    this.game = r.state;
    this.#emit(r.events);
    if (this.game.phase === 'over') this.#endRound();
    this.#sync();
    return null;
  }

  #endRound() {
    this.#clearGameTimers();
    const score = scoreRound(this.game);
    const winner = this.seat(score.winnerId);
    const mult = this.twist?.mult || 1, points = score.points * mult;
    winner.wins++;
    winner.score += points;
    const before = new Map(this.humans.map((s) => [s.id, this.book.get(s.name)]));
    this.book.round(this.humans.map((s) => ({ name: s.name, won: s === winner })));
    const seed = randomInt(2 ** 32);
    const losers = score.losers.sort((a, b) => a.points - b.points); // en ağır kaybeden en sona, finale
    const plans = this.#planDeaths(seed, losers.length);
    losers.forEach((l, i) => { l.plan = plans[i]; });
    const matchWinnerId = winner.score >= this.rules.targetScore ? winner.id : null;
    this.result = { winnerId: winner.id, losers, points, seed, matchWinnerId };
    if (mult > 1) this.result.mult = mult;
    const news = this.#news(before);
    if (news.length) this.result.news = news;
    if (matchWinnerId) {
      if (!winner.bot) this.book.match(winner.name);
      this.result.awards = this.log.awards(this.seats);
    }
    if (score.blocked) this.result.blocked = true;
    this.phase = matchWinnerId ? 'matchEnd' : 'roundEnd';
    for (const s of this.seats) s.ready = s.bot;
  }

  // Bu elde kazanılan unvanlar ve açılan şapka/danslar: [{ id, title?, hat?, dance? }]
  #news(before) {
    const out = [];
    for (const s of this.humans) {
      const a = before.get(s.id), b = this.book.get(s.name), n = { id: s.id };
      if (titleOf(a.wins) !== titleOf(b.wins)) n.title = titleOf(b.wins);
      for (const key of ['hat', 'dance']) {
        const fresh = AVATAR_OPTIONS[key].find((v) => unlocked(key, v, b.rounds) && !unlocked(key, v, a.rounds));
        if (fresh) n[key] = fresh;
      }
      if (b.streak >= 3) n.streak = b.streak;
      if (Object.keys(n).length > 1) out.push(n);
    }
    return out;
  }

  #planDeaths(seed, count) {
    const rng = makeRng(seed);
    // Seçilebilecek yeterli yeni sebep kalsın diye geçmişin yalnızca sığan kısmı verilir.
    const keep = Math.max(0, this.plans.CAUSES.length - count - 1);
    const recent = keep ? this.recentCauses.slice(-keep) : [];
    try {
      const causes = this.plans.pickCauses(rng, count, recent);
      const plans = causes.slice(0, count).map((cause) => JSON.parse(JSON.stringify(this.plans.planDeath({ seed: rng.int(1, 2 ** 31 - 1), cause }))));
      if (plans.length !== count) throw new Error('eksik ölüm planı');
      this.recentCauses = [...this.recentCauses, ...causes].slice(-60);
      return plans;
    } catch (e) {
      console.error('Ölüm planı üretilemedi, yedek kullanılıyor:', e.message);
      return Array.from({ length: count }, (_, i) => FALLBACK_PLANS.planDeath({ seed: (seed + i) >>> 0, cause: 'patlama' }));
    }
  }

  #ready(seat) {
    if (this.phase !== 'roundEnd' && this.phase !== 'matchEnd') return;
    if (seat.ready) return;
    seat.ready = true;
    if (this.#allReady()) this.#proceed();
    else this.#sync();
  }

  #allReady() {
    const online = this.online;
    return (this.phase === 'roundEnd' || this.phase === 'matchEnd') && online.length > 0 && online.every((s) => s.ready);
  }

  #proceed() {
    if (this.phase === 'matchEnd') this.#toLobby();
    else this.#startRound();
  }

  #toLobby() {
    this.#clearGameTimers();
    this.phase = 'lobby';
    this.round = 0;
    this.twist = null;
    this.active = null;
    this.game = null;
    this.result = null;
    this.dealerId = null;
    for (const s of this.seats) {
      s.score = 0;
      s.ready = false;
      if (!s.bot && !s.conn) this.#seatTimer(s);
    }
    this.#seatWaiting();
    this.#sync();
  }

  #abandon() {
    this.#clearGameTimers();
    this.phase = 'lobby';
    this.game = null;
    this.result = null;
    this.round = 0;
    for (const s of this.humans) this.#removeSeat(s);
  }

  // ---- süreler ve botlar ----

  #clearGameTimers() {
    this.#clearWhere((n) => n === 'turn' || n === 'next' || /^(call|catch|jump|mood):/.test(n));
    this.turnKey = null;
    this.deadline = null;
  }

  // Sırası gelen oyuncunun bağlantısı/yönetimi değiştiyse süresi yeniden hesaplanır.
  #turnPlayerChanged(seat) {
    if (this.phase !== 'playing' || turnId(this.game) !== seat.id) return;
    this.carry = !seat.conn && !seat.bot && this.deadline ? this.deadline - Date.now() : null;
    this.turnKey = null;
  }

  #schedule() {
    if (this.closed) return;
    if (!this.online.length) {
      // Kimse izlemiyorsa oyun durur; biri dönünce kaldığı yerden sürer.
      this.#clearGameTimers();
      // Masadakilerin hepsi gitmiş, kapıda yeni biri bekliyorsa lobiye dönülüp masa ona açılır.
      if (this.waiting.length && !this.timers.has('takeover')) {
        this.#timer('takeover', this.timing.hostGrace, () => { if (!this.online.length && this.waiting.length) this.#toLobby(); });
      }
      if (this.seats.length && !this.timers.has('abandon')) this.#timer('abandon', this.timing.abandon, () => this.#abandon());
      return;
    }
    this.#clear('abandon');
    this.#clear('takeover');
    if (this.phase === 'roundEnd' || this.phase === 'matchEnd') {
      if (!this.timers.has('next')) this.#timer('next', this.timing.roundEnd, () => this.#proceed());
      return;
    }
    if (this.phase !== 'playing') return;
    this.#scheduleTurn();
    this.#scheduleReactions();
  }

  #scheduleTurn() {
    const g = this.game, id = turnId(g);
    const key = `${id}|${g.phase}|${g.moves}`;
    if (key === this.turnKey) return;
    const sameTurn = this.autoTurn === id && this.autoMoves === g.moves - 1 && g.phase === 'drawn';
    this.turnKey = key;
    const seat = this.seat(id);
    const dealing = g.moves === 0 ? this.timing.dealing : 0;
    this.deadline = null;

    if (seat.bot) {
      const { delay, actions } = seat.brain.turn(this.view(seat));
      this.#timer('turn', delay * this.timing.bots + dealing, () => this.#autoPlay(seat, seat.brain, actions));
      return;
    }
    const limit = this.active.turnSeconds > 0 ? this.active.turnSeconds * this.timing.second + dealing : null;
    if (!seat.conn) {
      const carry = this.carry ?? Infinity;
      this.carry = null;
      const wait = sameTurn ? this.timing.awayNext : Math.max(0, Math.min(limit ?? Infinity, carry, this.timing.away));
      this.deadline = Date.now() + wait;
      this.#timer('turn', wait, () => this.#autoPlay(seat, seat.pilot));
      return;
    }
    this.carry = null;
    if (limit === null) { this.#clear('turn'); return; }
    this.deadline = Date.now() + limit;
    this.#timer('turn', limit, () => this.#timeout(seat));
  }

  // Süresi dolan ama bağlı oyuncu: en sade hamle (çek, sonra pas)
  #timeout(seat) {
    this.#emit([{ t: 'timeout', who: seat.id }]);
    const wasDrawn = this.game.phase === 'drawn';
    this.#act(seat.id, autoAction(this.game));
    if (!wasDrawn && this.phase === 'playing' && this.game.phase === 'drawn' && turnId(this.game) === seat.id) this.#act(seat.id, autoAction(this.game));
  }

  // Bot ya da otomatik pilot hamlesi. Karar geçersiz kaldıysa bir kez yeniden düşünür, olmazsa en sade hamle.
  #autoPlay(seat, brain, planned) {
    this.autoTurn = seat.id;
    this.autoMoves = this.game.moves;
    const moves = this.game.moves;
    for (const attempt of [planned, null]) {
      const actions = attempt || brain.turn(this.view(seat)).actions;
      for (const a of actions) if (this.game.moves === moves) this.#act(seat.id, a);
      if (this.phase !== 'playing' || this.game.moves !== moves) return;
    }
    this.#act(seat.id, autoAction(this.game));
  }

  // Sıra dışı bot tepkileri: seslenme, yakalama, araya girme. Her pencere için bir kez karar verilir.
  #scheduleReactions() {
    const g = this.game, moves = g.moves, scale = this.timing.bots;
    for (const seat of this.seats) {
      if (!seat.bot) {
        if (!seat.conn && g.catchable.includes(seat.id) && seat.reacted.call !== moves) {
          seat.reacted.call = moves;
          this.#timer('call:' + seat.id, this.timing.awayNext, () => { if (this.game.catchable.includes(seat.id)) this.#act(seat.id, { t: 'call' }); });
        }
        continue;
      }
      if (g.catchable.includes(seat.id) && seat.reacted.call !== moves) {
        seat.reacted.call = moves;
        const d = seat.brain.callDelay();
        if (d !== null) this.#timer('call:' + seat.id, d * scale, () => { if (this.game.catchable.includes(seat.id)) this.#act(seat.id, { t: 'call' }); });
      }
      const target = g.catchable.find((id) => id !== seat.id);
      if (target && seat.reacted.catch !== moves) {
        seat.reacted.catch = moves;
        const d = seat.brain.catchDelay();
        if (d !== null) this.#timer('catch:' + seat.id, d * scale, () => { if (this.game.catchable.includes(target)) this.#act(seat.id, { t: 'catch', target }); });
      }
      if (g.rules.jumpIn && seat.reacted.jump !== moves) {
        const v = this.view(seat);
        if (v.jumpable.length) {
          seat.reacted.jump = moves;
          const d = seat.brain.jumpDelay();
          if (d !== null) {
            this.#timer('jump:' + seat.id, d * scale + (moves === 0 ? this.timing.dealing : 0), () => {
              if (this.game.moves !== moves) return;
              const action = seat.brain.jumpAction(this.view(seat));
              if (action) this.#act(seat.id, action);
            });
          }
        }
      }
    }
  }

  // ---- yayın ----

  #emit(events) {
    for (const e of events) {
      if (this.phase !== 'lobby') this.log.see(e);
      const text = JSON.stringify({ t: 'ev', e });
      for (const s of this.seats) {
        if (s.conn) s.conn.send(text);
        (s.brain || s.pilot).observe(e);
      }
      if (this.phase === 'playing') {
        for (const s of this.seats) {
          const m = s.bot ? s.brain.mood(e) : null;
          if (m) this.#timer('mood:' + s.id, m.delay * this.timing.bots, () => this.#emote(s, m.e));
        }
      }
    }
  }

  // Ağ katmanı davet bilgisi değişince herkese duyurur.
  announce() { for (const s of this.seats) if (s.conn) s.conn.send({ t: 'invite', ...this.invite(s.conn) }); }
  isHost(conn) { return !!conn.seat && conn.seat.id === this.hostId; }

  #sync() {
    this.#schedule(); // önce süre kurulur ki görünümdeki kalan süre doğru olsun
    for (const s of this.seats) if (s.conn) s.conn.send({ t: 'state', s: this.view(s) });
  }

  // Koltuğa özel görünüm. Başka oyuncuların elinden yalnızca kart SAYISI çıkar; el sonu dökümü hariç.
  view(seat) {
    const g = this.game;
    const rules = this.phase !== 'lobby' && this.active ? this.active : this.rules;
    const own = this.book.get(seat.name);
    const left = this.deadline === null || this.phase !== 'playing' ? null : Math.max(0, this.deadline - Date.now());
    return {
      phase: this.phase,
      round: this.round,
      rules,
      twist: this.twist?.id ?? null,
      progress: { rounds: own.rounds, wins: own.wins, streak: own.streak, best: own.best },
      ...(this.phase === 'lobby' ? { board: this.book.top() } : {}),
      hostId: this.hostId,
      you: seat.id,
      players: this.seats.map((s) => ({
        id: s.id, name: s.name, avatar: s.avatar, bot: s.bot, connected: s.bot || !!s.conn, far: s.conn?.kind === 'remote',
        title: s.bot ? null : titleOf(this.book.get(s.name).wins), streak: s.bot ? 0 : this.book.get(s.name).streak,
        count: g?.hands[s.id]?.length ?? 0, score: s.score, wins: s.wins, called: !!g?.called[s.id], ready: s.ready,
      })),
      ...(g ? viewOf(g, seat.id) : EMPTY_VIEW),
      turnMsLeft: left === null || !rules.turnSeconds ? left : Math.min(left, rules.turnSeconds * this.timing.second),
      result: this.result,
    };
  }
}
