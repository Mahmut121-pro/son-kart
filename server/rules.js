// SON KART - kural motoru. Saf ve deterministik: zamanlayıcı, ağ ya da dosya erişimi yok.
//
//   const { state, events } = createRound({ seats, dealer, rules, rng });
//   const r = apply(state, { t:'play', by:'p1', cardId:12, color:'buz' }, rng);
//   r.ok ? (r.state, r.events) : r.error
//
// apply() verilen durumu DEĞİŞTİRMEZ; yeni durum döndürür. Kart nesneleri değişmezdir, jokerin seçilen
// rengi karta değil state.color'a yazılır; bu yüzden karıştırılan joker kendiliğinden "renksiz" olur.
import { buildDeck, cardPoints, isWild, COLOR_IDS, PARTY } from '../public/js/defs.js';

export const HAND_SIZE = 7;
export const CATCH_PENALTY = 2;
export const BOMB_CARDS = 3;

/*
 state = {
   rules,                         // { stacking, drawUntil, sevenZero, jumpIn, ... }
   seats: [id],                   // oturma sırası; dir=1 iken sıra dizide ileri gider
   hands: { id: [card] },
   called: { id: bool },          // "SON KART!" dedi mi
   dealer, turn,                  // seats içindeki sıra numaraları
   dir: 1 | -1,
   deck: [card], pile: [card],    // son eleman üsttedir
   color,                         // geçerli renk (ilk kart renk jokeriyse seçilene dek null)
   phase: 'color' | 'play' | 'drawn' | 'challenge' | 'stack' | 'over',
   drawnId,                       // phase 'drawn' iken çekilen kart
   pending: null | { kind:'+2'|'+4', amount, from, bluff, final },
   catchable: [id],               // yakalama penceresi açık olanlar
   idle,                          // art arda ne kart oynanan ne çekilen tur sayısı
   moves,                         // sırayı ilgilendiren hamle sayacı
   winner, blocked
 }
*/

const err = (code, msg) => ({ ok: false, code, error: msg });

function clone(s) {
  const hands = {};
  for (const id of s.seats) hands[id] = s.hands[id].slice();
  return {
    ...s, hands, called: { ...s.called }, deck: s.deck.slice(), pile: s.pile.slice(),
    pending: s.pending ? { ...s.pending } : null, catchable: s.catchable.slice(),
  };
}

// --- Sorgular -------------------------------------------------------------------------------------------------

export const topCard = (s) => s.pile[s.pile.length - 1];
export const turnId = (s) => (s.phase === 'over' ? null : s.seats[s.turn]);
export const handPoints = (hand) => hand.reduce((sum, c) => sum + cardPoints(c), 0);

function seatAt(s, steps) {
  const n = s.seats.length;
  return (((s.turn + s.dir * steps) % n) + n) % n;
}

export function matches(card, top, color) {
  return isWild(card) || card.c === color || card.v === top.v;
}

const canStack = (s, id) => s.hands[id].some((c) => c.v === s.pending.kind);

// Sırası gelen oyuncunun şu an oynayabileceği kartlar
export function playableIds(s, id) {
  if (turnId(s) !== id) return [];
  const hand = s.hands[id];
  switch (s.phase) {
    case 'play': return hand.filter((c) => matches(c, topCard(s), s.color)).map((c) => c.id);
    case 'drawn': return [s.drawnId];
    case 'stack': return hand.filter((c) => c.v === s.pending.kind).map((c) => c.id);
    default: return [];
  }
}

// Sıra dışı araya girilebilecek kartlar (birebir aynı renk ve değer, joker hariç)
export function jumpableIds(s, id) {
  if (!s.rules.jumpIn || !s.hands[id] || turnId(s) === id) return [];
  if (s.phase !== 'play' && s.phase !== 'drawn' && s.phase !== 'stack') return [];
  const top = topCard(s);
  if (isWild(top)) return [];
  return s.hands[id].filter((c) => c.c === top.c && c.v === top.v).map((c) => c.id);
}

export function canCall(s, id) {
  if (s.phase === 'over' || !s.hands[id] || s.called[id]) return false;
  const n = s.hands[id].length;
  return n === 1 || (n === 2 && turnId(s) === id);
}

export function needFor(s, id) {
  if (turnId(s) !== id) return null;
  switch (s.phase) {
    case 'color': return { type: 'color' };
    case 'drawn': return { type: 'drawn', cardId: s.drawnId };
    case 'challenge': return { type: 'challenge', from: s.pending.from, amount: s.pending.amount };
    case 'stack': return { type: 'stack', amount: s.pending.amount };
    default: return null;
  }
}

// Kartı oynarken el değişilecek bir oyuncu seçmek gerekiyor mu (son kartsa takas olmaz)
export function needsTarget(rules, card, handLength) {
  return handLength > 1 && (card.v === 'takas' || (!!rules.sevenZero && card.v === '7'));
}

// Bir oyuncunun görebileceği her şey. Başkalarının elleri yalnızca sayı olarak geçer.
export function viewOf(s, id) {
  return {
    hand: (s.hands[id] || []).slice(),
    playable: playableIds(s, id),
    top: topCard(s) || null,
    color: s.color,
    dir: s.dir,
    turn: turnId(s),
    drawPile: s.deck.length,
    pendingDraw: s.pending ? s.pending.amount : 0,
    need: needFor(s, id),
    catchable: s.catchable.slice(),
    canCall: canCall(s, id),
    jumpable: jumpableIds(s, id),
  };
}

// El bittiğinde puan dökümü
export function scoreRound(s) {
  const losers = s.seats.filter((id) => id !== s.winner)
    .map((id) => ({ id, points: handPoints(s.hands[id]), hand: s.hands[id].slice() }));
  return { winnerId: s.winner, losers, points: losers.reduce((a, l) => a + l.points, 0), blocked: s.blocked };
}

// Süresi dolan oyuncu adına yapılacak en sade hamle
export function autoAction(s) {
  const by = turnId(s);
  switch (s.phase) {
    case 'color': return { t: 'color', by, color: favouriteColor(s.hands[by]) };
    case 'play': case 'stack': return { t: 'draw', by };
    case 'drawn': return { t: 'pass', by };
    case 'challenge': return { t: 'challenge', by, accept: false };
    default: return null;
  }
}

export function favouriteColor(hand) {
  let best = COLOR_IDS[0], bestN = -1;
  for (const c of COLOR_IDS) {
    const n = hand.filter((k) => k.c === c).length;
    if (n > bestN) { best = c; bestN = n; }
  }
  return best;
}

// --- İç işlemler (klon üzerinde çalışır) ----------------------------------------------------------------------

// Tek kart çeker. Deste bittiyse ortadaki üst kart hariç atılanları karıştırır. İkisi de boşsa null.
function takeCard(s, rng, events) {
  if (s.deck.length === 0) {
    if (s.pile.length <= 1) return null;
    const top = s.pile.pop();
    s.deck = rng.shuffle(s.pile);
    s.pile = [top];
    events.push({ t: 'shuffle' });
  }
  return s.deck.pop();
}

function afterGain(s, id) {
  s.called[id] = false;
  s.catchable = s.catchable.filter((x) => x !== id);
}

function giveCards(s, id, count, reason, rng, events) {
  let got = 0;
  while (got < count) {
    const card = takeCard(s, rng, events);
    if (!card) break;
    s.hands[id].push(card);
    got++;
  }
  if (got > 0) {
    afterGain(s, id);
    events.push({ t: 'draw', by: id, count: got, reason });
  }
  return got;
}

function toNext(s, steps = 1) {
  s.turn = seatAt(s, steps);
  s.phase = 'play';
  s.drawnId = null;
}

function finish(s, winner) {
  s.winner = winner;
  s.phase = 'over';
  s.drawnId = null;
  s.pending = null;
  s.catchable = [];
}

// Hiç kimse kart oynayamıyor ve çekecek kart da yoksa el, elindeki puanı en az olana yazılır.
function finishBlocked(s) {
  const order = s.seats.map((_, k) => s.seats[seatAt(s, k)]);
  order.sort((a, b) => handPoints(s.hands[a]) - handPoints(s.hands[b]) || s.hands[a].length - s.hands[b].length);
  s.blocked = true;
  finish(s, order[0]);
}

// Oynanan kartın etkisi çözüldükten sonra tek kartla kalıp henüz seslenmemiş olanlar yakalanabilir.
function openCatchWindow(s, ids) {
  for (const id of ids) {
    if (s.hands[id].length !== 1) s.called[id] = false;
    else if (!s.called[id] && !s.catchable.includes(id)) s.catchable.push(id);
  }
}

function layCard(s, id, card, { color, target, jump }, rng, events) {
  const hand = s.hands[id];
  const prevColor = s.color;
  const n = s.seats.length;
  if (jump) s.turn = s.seats.indexOf(id);
  hand.splice(hand.indexOf(card), 1);
  s.pile.push(card);
  s.color = isWild(card) ? color : card.c;
  s.phase = 'play';
  s.drawnId = null;
  s.idle = 0;
  // Temizlik: aynı renkten kalan kartlar oynanan kartın ALTINA gider, üstte yine oynanan kart durur.
  let dumped = [];
  if (card.v === 'temizlik') {
    dumped = hand.filter((c) => c.c === card.c);
    s.hands[id] = hand.filter((c) => c.c !== card.c);
    s.pile.splice(s.pile.length - 1, 0, ...dumped);
  }
  const out = s.hands[id].length === 0;
  const swaps = s.rules.sevenZero && !out;

  const e = { t: 'play', by: id, card, color: s.color };
  if ((swaps && card.v === '7') || (card.v === 'takas' && !out)) e.target = target;
  if (jump) e.jump = true;
  events.push(e);
  if (dumped.length) events.push({ t: 'dump', by: id, color: card.c, cards: dumped });

  let touched = [id];
  switch (card.v) {
    case 'skip':
      if (!out) events.push({ t: 'skip', who: s.seats[seatAt(s, 1)] });
      toNext(s, 2);
      break;
    case 'rev':
      s.dir = -s.dir;
      if (!out) events.push({ t: 'reverse', dir: s.dir });
      if (n === 2) {
        if (!out) events.push({ t: 'skip', who: s.seats[seatAt(s, 1)] });
        toNext(s, 2);
      } else toNext(s, 1);
      break;
    case '+2':
    case '+4': {
      const add = card.v === '+2' ? 2 : 4;
      if (card.v === '+4' && !s.rules.stacking) {
        // Blöf: +4 oynandığı anda elde, o sıradaki geçerli renkten kart bulunması
        s.pending = { kind: '+4', amount: 4, from: id, bluff: hand.some((c) => c.c === prevColor), final: out };
        toNext(s, 1);
        s.phase = 'challenge';
        break;
      }
      s.pending = { kind: card.v, amount: (s.pending ? s.pending.amount : 0) + add, from: id, bluff: false, final: out };
      toNext(s, 1);
      if (s.rules.stacking && !out && canStack(s, s.seats[s.turn])) s.phase = 'stack';
      else takePending(s, rng, events);
      break;
    }
    case 'herkes':
      for (let k = 1; k < n; k++) giveCards(s, s.seats[seatAt(s, k)], 1, 'herkes', rng, events);
      toNext(s, 1);
      break;
    case 'bomba': {
      const who = rng.pick(s.seats.filter((x) => x !== id));
      events.push({ t: 'bomb', by: id, who });
      giveCards(s, who, BOMB_CARDS, 'bomba', rng, events);
      toNext(s, 1);
      break;
    }
    case '7':
    case 'takas':
      if (swaps || (card.v === 'takas' && !out)) {
        [s.hands[id], s.hands[target]] = [s.hands[target], s.hands[id]];
        events.push({ t: 'swap', a: id, b: target });
        touched = [id, target];
      }
      toNext(s, 1);
      break;
    case '0':
      if (swaps) {
        const old = s.seats.map((x) => s.hands[x]);
        for (let i = 0; i < n; i++) s.hands[s.seats[(i + s.dir + n) % n]] = old[i];
        events.push({ t: 'rotate', dir: s.dir });
        touched = s.seats;
      }
      toNext(s, 1);
      break;
    default:
      toNext(s, 1);
  }
  if (out && s.phase !== 'challenge') finish(s, id);
  else openCatchWindow(s, touched);
}

// Sıradaki oyuncu biriken cezayı çeker ve sırasını kaybeder.
function takePending(s, rng, events) {
  const { kind, amount } = s.pending;
  giveCards(s, s.seats[s.turn], amount, kind, rng, events);
  s.pending = null;
  toNext(s, 1);
}

// --- El başlatma ----------------------------------------------------------------------------------------------

// deck verilirse (testler) karıştırılmaz; son eleman destenin üstüdür.
export function createRound({ seats, dealer = 0, rules, rng, deck }) {
  if (seats.length < 2 || seats.length > 6) throw new RangeError('2-6 oyuncu gerekli');
  const s = {
    rules: { ...rules }, seats: seats.slice(), hands: {}, called: {}, dealer, turn: dealer, dir: 1,
    deck: deck ? deck.slice() : rng.shuffle(buildDeck({ party: !!rules.party })), pile: [], color: null, phase: 'play', drawnId: null,
    pending: null, catchable: [], idle: 0, moves: 0, winner: null, blocked: false,
  };
  const events = [];
  for (const id of seats) { s.hands[id] = []; s.called[id] = false; }
  const size = rules.handSize || HAND_SIZE;
  for (let k = 0; k < size; k++) for (let i = 1; i <= seats.length; i++) s.hands[seats[(dealer + i) % seats.length]].push(s.deck.pop());

  let first = s.deck.pop();
  while (first.v === '+4' || PARTY.includes(first.v)) {
    s.deck.push(first);
    s.deck = rng.shuffle(s.deck);
    first = s.deck.pop();
  }
  s.pile.push(first);
  s.color = first.c;
  s.turn = (dealer + 1) % seats.length;
  events.push({ t: 'deal', first, dealer: seats[dealer], size });

  const starter = seats[s.turn];
  if (first.v === 'wild') s.phase = 'color';
  else if (first.v === '+2') { giveCards(s, starter, 2, '+2', rng, events); toNext(s, 1); }
  else if (first.v === 'skip') { events.push({ t: 'skip', who: starter }); toNext(s, 1); }
  else if (first.v === 'rev') { s.dir = -1; s.turn = dealer; events.push({ t: 'reverse', dir: -1 }); }
  return { state: s, events };
}

// --- Hamleler -------------------------------------------------------------------------------------------------

const HANDLERS = {
  play(s, a, rng, events) {
    const id = a.by, hand = s.hands[id];
    const card = hand.find((c) => c.id === a.cardId);
    if (!card) return err('not-in-hand', 'Bu kart elinde yok.');
    let jump = false;
    if (turnId(s) === id) {
      if (s.phase === 'color') return err('need-color', 'Önce başlangıç rengini seç.');
      if (s.phase === 'challenge') return err('need-challenge', 'Önce +4 için karar ver: kabul mü, itiraz mı?');
      if (!playableIds(s, id).includes(card.id)) {
        if (s.phase === 'drawn') return err('drawn-only', 'Yalnızca çektiğin kartı oynayabilir ya da pas geçebilirsin.');
        if (s.phase === 'stack') return err('stack-only', `Yalnızca ${s.pending.kind} bindirebilir ya da cezayı çekebilirsin.`);
        return err('no-match', 'Bu kart ortadakiyle eşleşmiyor.');
      }
    } else {
      if (!jumpableIds(s, id).includes(card.id)) return err('not-your-turn', 'Sıra sende değil.');
      jump = true;
    }
    if (isWild(card) && !COLOR_IDS.includes(a.color)) return err('bad-color', 'Bir renk seçmelisin.');
    let target = a.target;
    if (needsTarget(s.rules, card, hand.length)) {
      if (target === undefined && s.seats.length === 2) target = s.seats.find((x) => x !== id);
      if (typeof target !== 'string' || target === id || !s.seats.includes(target)) return err('bad-target', 'Elini kiminle değişeceğini seç.');
    }
    s.catchable = [];
    s.moves++;
    layCard(s, id, card, { color: a.color, target, jump }, rng, events);
  },

  draw(s, a, rng, events) {
    const id = a.by;
    if (turnId(s) !== id) return err('not-your-turn', 'Sıra sende değil.');
    if (s.phase === 'color') return err('need-color', 'Önce başlangıç rengini seç.');
    if (s.phase === 'challenge') return err('need-challenge', 'Önce +4 için karar ver: kabul mü, itiraz mı?');
    if (s.phase === 'drawn') return err('already-drew', 'Zaten kart çektin; çektiğini oyna ya da pas geç.');
    s.catchable = [];
    s.moves++;
    if (s.phase === 'stack') { takePending(s, rng, events); return; }

    let got = 0, last = null;
    do {
      const card = takeCard(s, rng, events);
      if (!card) break;
      s.hands[id].push(card);
      last = card;
      got++;
    } while (s.rules.drawUntil && !matches(last, topCard(s), s.color));
    if (got === 0) {
      s.idle++;
      if (s.idle >= s.seats.length) finishBlocked(s);
      else toNext(s, 1);
      return;
    }
    s.idle = 0;
    afterGain(s, id);
    events.push({ t: 'draw', by: id, count: got, reason: 'turn' });
    if (matches(last, topCard(s), s.color)) { s.phase = 'drawn'; s.drawnId = last.id; }
    else toNext(s, 1);
  },

  pass(s, a) {
    if (turnId(s) !== a.by) return err('not-your-turn', 'Sıra sende değil.');
    if (s.phase !== 'drawn') return err('cannot-pass', 'Pas geçmeden önce kart çekmelisin.');
    s.catchable = [];
    s.moves++;
    toNext(s, 1);
  },

  color(s, a, rng, events) {
    if (turnId(s) !== a.by) return err('not-your-turn', 'Sıra sende değil.');
    if (s.phase !== 'color') return err('no-color-needed', 'Şu an renk seçilmiyor.');
    if (!COLOR_IDS.includes(a.color)) return err('bad-color', 'Bir renk seçmelisin.');
    s.moves++;
    s.color = a.color;
    s.phase = 'play';
    events.push({ t: 'color', by: a.by, color: a.color });
  },

  challenge(s, a, rng, events) {
    if (turnId(s) !== a.by) return err('not-your-turn', 'Sıra sende değil.');
    if (s.phase !== 'challenge') return err('no-challenge', 'Şu an itiraz edilecek bir şey yok.');
    if (typeof a.accept !== 'boolean') return err('bad-answer', 'İtiraz mı, kabul mü?');
    const { from, bluff, final, amount } = s.pending;
    s.catchable = [];
    s.moves++;
    s.pending = null;
    if (a.accept && bluff) {
      events.push({ t: 'challenge', by: a.by, against: from, success: true });
      giveCards(s, from, amount, 'challenge', rng, events);
      s.phase = 'play'; // itiraz eden normal sırasını oynar
      if (final && s.hands[from].length === 0) finish(s, from); // çekecek kart kalmamışsa eli yine bitmiştir
      return;
    }
    if (a.accept) events.push({ t: 'challenge', by: a.by, against: from, success: false });
    giveCards(s, a.by, a.accept ? amount + 2 : amount, a.accept ? 'challenge' : '+4', rng, events);
    if (final) finish(s, from);
    else toNext(s, 1);
  },

  call(s, a, rng, events) {
    if (!canCall(s, a.by)) return err('cannot-call', 'Şu an SON KART diyemezsin.');
    s.called[a.by] = true;
    s.catchable = s.catchable.filter((x) => x !== a.by);
    events.push({ t: 'call', by: a.by });
  },

  catch(s, a, rng, events) {
    if (a.target === a.by) return err('bad-target', 'Kendini yakalayamazsın.');
    if (typeof a.target !== 'string' || !s.catchable.includes(a.target)) return err('not-catchable', 'Yakalanacak kimse yok, geç kaldın.');
    s.catchable = s.catchable.filter((x) => x !== a.target);
    events.push({ t: 'caught', who: a.target, by: a.by });
    giveCards(s, a.target, CATCH_PENALTY, 'penalty', rng, events);
  },
};

export function apply(state, action, rng) {
  if (!action || typeof action !== 'object' || !Object.hasOwn(HANDLERS, action.t)) return err('unknown', 'Bilinmeyen hamle.');
  if (typeof action.by !== 'string' || !Object.hasOwn(state.hands, action.by)) return err('no-seat', 'Bu elde oturmuyorsun.');
  if (state.phase === 'over') return err('over', 'El bitti.');
  const s = clone(state);
  const events = [];
  const fail = HANDLERS[action.t](s, action, rng, events);
  return fail || { ok: true, state: s, events };
}
