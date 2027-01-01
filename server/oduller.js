// SON KART - maç boyunca olayları sayar, maç bitince gecenin ödüllerini dağıtır. Yalnızca herkese açık olaylara bakar.
const ZERO = () => ({ drawn: 0, plus4: 0, caught: 0, catches: 0, busted: 0, liar: 0, brakes: 0, skipped: 0, hurt: 0, bombs: 0, moves: 0, time: 0, threw: 0 });

// Küçükten büyüğe öncelik değil, ilginçlik sırası: ilk uygun olan, henüz ödül almamış birine verilir.
const AWARDS = [
  { id: 'kartal', label: 'Kartal göz', min: 1, score: (s) => s.catches, text: (n) => `SON KART demeyi unutan ${n} kişiyi yakaladı.` },
  { id: 'yalan', label: 'Yalan makinesi', min: 1, score: (s) => s.liar, text: (n) => `${n} blöfü yakaladı.` },
  { id: 'blof', label: 'Kötü blöfçü', min: 1, score: (s) => s.busted, text: (n) => `${n} kez blöf yaptı, yakalandı.` },
  { id: 'dortlu', label: 'Dörtlü canavarı', min: 2, score: (s) => s.plus4, text: (n) => `${n} kez +4 attı, acımadı.` },
  { id: 'bulut', label: 'Kara bulut', min: 3, score: (s) => s.hurt + s.skipped, text: (n) => `Başına ${n} bela geldi.` },
  { id: 'unutkan', label: 'Unutkan', min: 1, score: (s) => s.caught, text: (n) => `${n} kez SON KART demeyi unuttu.` },
  { id: 'deste', label: 'Kart koleksiyoncusu', min: 8, score: (s) => s.drawn, text: (n) => `Toplam ${n} kart çekti.` },
  { id: 'polis', label: 'Trafik polisi', min: 3, score: (s) => s.brakes, text: (n) => `${n} kez yolu kesti ya da ters çevirdi.` },
  { id: 'nisanci', label: 'Keskin nişancı', min: 3, score: (s) => s.threw, text: (n) => `Arkadaşlarına ${n} şey fırlattı.` },
  { id: 'hizli', label: 'Şimşek el', min: 1, human: true, score: (s) => (s.moves >= 8 ? 1000 / Math.max(0.2, s.time / s.moves) : 0), text: (_, s) => `Hamle başına ${(s.time / s.moves).toFixed(1).replace('.', ',')} saniye.` },
];

export class MatchLog {
  constructor() { this.reset(); }
  reset() { this.by = new Map(); }
  of(id) { if (!this.by.has(id)) this.by.set(id, ZERO()); return this.by.get(id); }
  move(id, seconds) { const s = this.of(id); s.moves++; s.time += Math.min(60, Math.max(0, seconds)); }
  see(e) {
    switch (e.t) {
      case 'play': if (e.card.v === '+4') this.of(e.by).plus4++; else if (e.card.v === 'skip' || e.card.v === 'rev') this.of(e.by).brakes++; break;
      case 'draw': this.of(e.by).drawn += e.count; if (e.reason === '+2' || e.reason === '+4' || e.reason === 'bomba') this.of(e.by).hurt++; break;
      case 'skip': this.of(e.who).skipped++; break;
      case 'caught': this.of(e.who).caught++; this.of(e.by).catches++; break;
      case 'challenge': if (e.success) { this.of(e.by).liar++; this.of(e.against).busted++; } break;
      case 'throw': this.of(e.by).threw++; break;
    }
  }
  // seats: [{ id, bot }]. En çok 4 ödül, her ödül ayrı kişiye.
  awards(seats, limit = 4) {
    const out = [], taken = new Set();
    for (const a of AWARDS) {
      if (out.length >= limit) break;
      let best = null, top = a.min - 1e-9;
      for (const s of seats) {
        if (taken.has(s.id) || (a.human && s.bot)) continue;
        const v = a.score(this.of(s.id));
        if (v > top) { top = v; best = s.id; }
      }
      if (best === null) continue;
      taken.add(best);
      out.push({ id: best, kind: a.id, label: a.label, text: a.text(top, this.of(best)) });
    }
    return out;
  }
}
