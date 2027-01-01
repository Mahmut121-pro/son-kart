// SON KART - kalıcı skor defteri. Oyuncular ada göre tutulur: uzaktan oynama adresi her açılışta değiştiği için
// telefondaki kayıt kalmaz, ad ise kalır. Kayıt yoksa ya da bozuksa boş defterle başlanır; oyun asla bundan durmaz.
// store: { read() -> nesne|null, write(nesne) }. Sunucuda dosya (dosya.js), adresli sürümde tarayıcı deposu.
import { titleOf } from '../public/js/defs.js';

const LIMIT = 200;
const EMPTY = { rounds: 0, wins: 0, streak: 0, best: 0, matches: 0 };
const FIELDS = Object.keys(EMPTY);
const keyOf = (name) => name.toLocaleLowerCase('tr');
const count = (n) => (Number.isSafeInteger(n) && n > 0 ? n : 0);

export class ScoreBook {
  constructor(store = null) {
    this.store = store;
    this.people = new Map();
    let raw = null;
    try { raw = store?.read() ?? null; } catch (e) { console.error('Skorlar okunamadı:', e.message); }
    for (const p of Array.isArray(raw?.oyuncular) ? raw.oyuncular : []) {
      if (typeof p?.name !== 'string' || !p.name || p.name.length > 20) continue;
      this.people.set(keyOf(p.name), { name: p.name, ...Object.fromEntries(FIELDS.map((f) => [f, count(p[f])])), seen: count(p.seen) });
    }
  }
  get(name) { return this.people.get(keyOf(name)) || { name, ...EMPTY, seen: 0 }; }

  // Biten el: oynayan her insan için { name, won }
  round(list) {
    for (const { name, won } of list) {
      const p = { ...this.get(name), name };
      p.rounds++;
      if (won) { p.wins++; p.streak++; p.best = Math.max(p.best, p.streak); } else p.streak = 0;
      p.seen = Date.now();
      this.people.set(keyOf(name), p);
    }
    this.#save();
  }
  match(name) {
    const p = { ...this.get(name), name };
    p.matches++;
    this.people.set(keyOf(name), p);
    this.#save();
  }
  top(n = 8) {
    return [...this.people.values()].filter((p) => p.rounds > 0)
      .sort((a, b) => b.wins - a.wins || b.matches - a.matches || b.best - a.best || a.rounds - b.rounds).slice(0, n)
      .map((p) => ({ name: p.name, rounds: p.rounds, wins: p.wins, best: p.best, matches: p.matches, title: titleOf(p.wins) }));
  }
  clear() { this.people.clear(); this.#save(); }

  #save() {
    if (this.people.size > LIMIT) {
      const old = [...this.people.entries()].sort((a, b) => a[1].seen - b[1].seen).slice(0, this.people.size - LIMIT);
      for (const [k] of old) this.people.delete(k);
    }
    if (!this.store) return;
    try { this.store.write({ surum: 1, oyuncular: [...this.people.values()] }); } catch (e) { console.error('Skorlar kaydedilemedi:', e.message); }
  }
}
