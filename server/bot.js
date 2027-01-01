// SON KART - bot oyuncular. Bir botun bildiği her şey, aynı koltuktaki bir insanın ekranında gördüğüdür:
// kendi görünümü (state mesajı) ve herkese giden olaylar. Başka ele ya da desteye asla bakmaz.
import { COLOR_IDS, cardPoints, isWild, makeRng } from '../public/js/defs.js';
import { needsTarget } from './rules.js';

export const BOT_NAMES = [
  'Köfte', 'Tornavida', 'Kolonya', 'Hıçkırık', 'Pancar', 'Zımba', 'Gıcırtı', 'Şalgam', 'Paspas', 'Fırıldak', 'Çorap', 'Düdük',
];

export const BOT_TIMING = {
  think: [900, 2100],       // sıradan hamle
  drawn: [650, 1300],       // çektiği kartı oynamak
  answer: [1100, 2300],     // +4'e karar vermek
  window: 2500,             // yakalama penceresi açıkken en az bekleme (insanlara fırsat)
  windowExtra: [100, 900],
  callEarly: [250, 900],
  callLate: [1700, 3100],
  catch: [1700, 3600],
  jump: [450, 1250],
};

export function randomPersona(rng) {
  return {
    speed: rng.range(0.8, 1.25),
    forget: rng.range(0.1, 0.26),     // SON KART demeyi unutma
    late: rng.range(0.3, 0.6),        // unutunca sonradan hatırlama
    alert: rng.range(0.4, 0.75),      // başkasının unuttuğunu fark etme
    doubt: rng.range(0.6, 1.4),       // +4'e itiraz etme eğilimi
    bluff: rng.range(0.03, 0.14),     // +4 blöfü
    jumpy: rng.range(0.4, 0.8),       // araya girme
    mood: rng.range(0.25, 0.6),       // ifade gösterme
  };
}
// Bağlantısı kopan insanın yerine oynayan sakin otomatik pilot: blöf ve itiraz yok, sesini unutmaz.
export const AUTOPILOT = { speed: 1, forget: 0, late: 0, alert: 0, doubt: 0, bluff: 0, jumpy: 0, mood: 0 };

export class Bot {
  constructor(id, seed, persona = null) {
    this.id = id;
    this.rng = makeRng(seed);
    this.persona = persona || randomPersona(this.rng);
    this.reset();
  }

  reset() {
    this.color = null;
    this.lacks = new Map();     // oyuncu -> büyük olasılıkla elinde bulunmayan renkler
  }

  // Herkese açık olaylardan çıkarım
  observe(e) {
    switch (e.t) {
      case 'deal': this.reset(); this.color = e.first.c; break;
      case 'color': this.color = e.color; break;
      case 'play': this.color = e.color; break;
      case 'draw':
        if (e.reason === 'turn') this.#lackSet(e.by).add(this.color);
        else this.lacks.delete(e.by);
        break;
      case 'dump': this.#lackSet(e.by).add(e.color); break;
      case 'swap': this.lacks.delete(e.a); this.lacks.delete(e.b); break;
      case 'rotate': this.lacks.clear(); break;
    }
  }

  #lackSet(id) {
    if (!this.lacks.has(id)) this.lacks.set(id, new Set());
    return this.lacks.get(id);
  }

  #delay([lo, hi]) { return this.rng.range(lo, hi) * this.persona.speed; }

  #neighbour(v, steps) {
    const n = v.players.length, i = v.players.findIndex((p) => p.id === this.id);
    return v.players[(((i + v.dir * steps) % n) + n) % n];
  }

  // Sırası geldiğinde: { delay, actions:[...] }. actions sırayla uygulanır.
  turn(v) {
    const need = v.need && v.need.type;
    let action, range = BOT_TIMING.think;
    if (need === 'color') action = { t: 'color', color: this.pickColor(v.hand, v) };
    else if (need === 'challenge') { action = { t: 'challenge', accept: this.#wantsChallenge(v) }; range = BOT_TIMING.answer; }
    else if (need === 'drawn') { action = this.#drawn(v); range = BOT_TIMING.drawn; }
    else {
      const card = this.#bestCard(v, v.playable);
      action = card ? this.#playAction(card, v) : { t: 'draw' };
    }
    let delay = this.#delay(range);
    if (v.catchable.length) delay = Math.max(delay, BOT_TIMING.window + this.#delay(BOT_TIMING.windowExtra));
    const actions = [action];
    // İki kartla oynarken çoğu zaman önceden seslenir; bazen kart düştükten sonra (bkz. window()).
    if (action.t === 'play' && v.hand.length === 2 && v.canCall && !this.rng.chance(this.persona.forget) && this.rng.chance(this.persona.mood === 0 ? 1 : 0.6)) {
      actions.unshift({ t: 'call' });
    }
    return { delay, actions };
  }

  // Tek kartla kalıp seslenmemişken: ne kadar sonra seslenecek? null = unuttu.
  callDelay() {
    if (!this.rng.chance(this.persona.forget)) return this.#delay(BOT_TIMING.callEarly);
    return this.rng.chance(this.persona.late) ? this.#delay(BOT_TIMING.callLate) : null;
  }
  catchDelay() { return this.rng.chance(this.persona.alert) ? this.#delay(BOT_TIMING.catch) : null; }
  jumpDelay() { return this.rng.chance(this.persona.jumpy) ? this.#delay(BOT_TIMING.jump) : null; }

  jumpAction(v) {
    const card = this.#bestCard(v, v.jumpable);
    return card ? this.#playAction(card, v) : null;
  }

  // Olaylara küçük tepkiler: { e, delay } ya da null
  mood(e) {
    const { rng, persona } = this;
    const say = (p, faces) => (rng.chance(p * persona.mood) ? { e: rng.pick(faces), delay: rng.range(500, 1600) } : null);
    if (e.t === 'draw' && e.by === this.id && (e.count >= 4)) return say(0.9, ['angry', 'cry', 'shock']);
    if (e.t === 'draw' && e.by !== this.id && e.count >= 4 && e.reason !== 'turn') return say(0.35, ['laugh', 'taunt', 'clap']);
    if (e.t === 'caught' && e.who === this.id) return say(0.8, ['cry', 'shock', 'angry']);
    if (e.t === 'caught' && e.by === this.id) return say(0.9, ['laugh', 'taunt']);
    if (e.t === 'call' && e.by !== this.id) return say(0.2, ['shock', 'angry']);
    if (e.t === 'skip' && e.who === this.id) return say(0.25, ['angry', 'shock']);
    return null;
  }

  pickColor(hand, v) {
    const next = this.#neighbour(v, 1);
    const lacks = (next && this.lacks.get(next.id)) || new Set();
    let best = null, bestScore = -Infinity;
    for (const c of COLOR_IDS) {
      const mine = hand.filter((k) => k.c === c);
      const score = mine.length * 2 + mine.reduce((a, k) => a + cardPoints(k), 0) * 0.04
        + (lacks.has(c) && next.id !== this.id ? 1.2 : 0) + this.rng.next() * 0.6;
      if (score > bestScore) { best = c; bestScore = score; }
    }
    return best;
  }

  #playAction(card, v) {
    const action = { t: 'play', cardId: card.id };
    const rest = v.hand.filter((c) => c.id !== card.id);
    if (isWild(card)) action.color = this.pickColor(rest, v);
    if (needsTarget(v.rules, card, v.hand.length)) {
      const others = v.players.filter((p) => p.id !== this.id);
      const min = Math.min(...others.map((p) => p.count));
      action.target = this.rng.pick(others.filter((p) => p.count === min)).id;
    }
    return action;
  }

  #drawn(v) {
    const card = v.hand.find((c) => c.id === v.need.cardId);
    const others = v.players.filter((p) => p.id !== this.id);
    const calm = Math.min(...others.map((p) => p.count)) > 3;
    // Gereksiz +4 blöfü yapmaz; ortam sakinse jokeri bazen saklar.
    if (card.v === '+4' && this.#hasColor(v, card) && !this.rng.chance(this.persona.bluff)) return { t: 'pass' };
    if (isWild(card) && calm && v.hand.length > 4 && this.rng.chance(0.35)) return { t: 'pass' };
    if (this.#swapValue(card, v) < -3) return { t: 'pass' };
    return this.#playAction(card, v);
  }

  #hasColor(v, except) { return v.hand.some((c) => c !== except && c.c === v.color); }

  // 7, 0 ve el takasında bu kartı oynamanın el sayısına getirisi (artı iyi)
  #swapValue(card, v) {
    const rest = v.hand.length - 1;
    if (rest === 0 || (card.v !== 'takas' && !v.rules.sevenZero)) return 0;
    if (card.v === '7' || card.v === 'takas') return rest - Math.min(...v.players.filter((p) => p.id !== this.id).map((p) => p.count));
    if (card.v === '0') return rest - this.#neighbour(v, -1).count;
    return 0;
  }

  #bestCard(v, ids) {
    const cards = v.hand.filter((c) => ids.includes(c.id));
    if (!cards.length) return null;
    const others = v.players.filter((p) => p.id !== this.id);
    const danger = Math.min(...others.map((p) => p.count));
    const next = this.#neighbour(v, 1), prev = this.#neighbour(v, -1);
    const nextThreat = next.count <= 2;
    const bluff = this.rng.chance(this.persona.bluff * (nextThreat ? 2 : 1));
    let best = null, bestScore = -Infinity;
    for (const card of cards) {
      const rest = v.hand.filter((c) => c !== card);
      let s = this.rng.next() * 1.5;
      if (!rest.length) s += 1000;
      s += cardPoints(card) * (danger <= 3 ? 0.12 : 0.05);
      if (isWild(card)) {
        s -= danger <= 2 || v.hand.length <= 3 ? 2 : 7;
        if (card.v === '+4') {
          if (this.#hasColor(v, card) && !v.rules.stacking && !bluff) s -= 60;
          if (nextThreat) s += 7;
        }
      } else {
        s += rest.filter((c) => c.c === card.c).length * 1.1;
        if (this.lacks.get(next.id)?.has(card.c)) s += 0.8;
        if (card.v === '+2' || card.v === 'skip') s += nextThreat ? 6 : 1;
        if (card.v === 'rev' && others.length > 1) s += (nextThreat ? 5 : 0.5) - (prev.count <= 2 ? 5 : 0);
        if (card.v === 'rev' && others.length === 1) s += nextThreat ? 6 : 1;
        if (card.v === 'temizlik') s += rest.filter((c) => c.c === card.c).length * 4;
        if (card.v === 'herkes') s += danger <= 2 ? 6 : 1.5;
        if (card.v === 'bomba') s += danger <= 2 ? 4 : 1.5;
        const swap = this.#swapValue(card, v);
        s += swap * 1.6;
      }
      if (s > bestScore) { best = card; bestScore = s; }
    }
    // Eli kötüleştirecek tek seçenek bir takas kartıysa çekmeyi yeğler
    if (bestScore < 1000 && v.need === null && cards.every((c) => this.#swapValue(c, v) < -3)) return null;
    return best;
  }

  #wantsChallenge(v) {
    const from = v.players.find((p) => p.id === v.need.from);
    if (!from || from.count === 0 || this.persona.doubt === 0) return false;
    let p = 0.05 + 0.028 * Math.min(from.count, 10);
    if (this.prevColorLacked(from.id)) p *= 0.25;
    return this.rng.chance(Math.min(0.6, p * this.persona.doubt));
  }

  // +4'ü atan, önceki renkten az önce çekmek zorunda kalmışsa blöf olasılığı düşüktür
  prevColorLacked(id) { return (this.lacks.get(id)?.size || 0) > 0; }
}
