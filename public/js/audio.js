// SON KART - ses motoru. Bütün efektler ve müzik WebAudio ile anında sentezlenir; hiçbir ses dosyası yoktur.
// Ezgiler tohumlu rastgele yürüyüşle üretilir, bilinen bir parçadan alınmamıştır.
//
// Sözleşmeye ek üyeler: audio.musicTime (çalan müziğin başından beri saniye ya da null; dans bununla eşlenir),
// audio.names (tüm ses adları), createSynth(ctx, dest) (çevrimdışı ölçüm için).
import { makeRng } from './defs.js';

const rnd = (a, b) => a + (b - a) * Math.random();
const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
const midi = (n) => 440 * 2 ** ((n - 69) / 12);

// ---------------------------------------------------------------------------------------------
// Bağlam başına ortak kaynaklar: gürültü tamponları ve küçük bir yankı odası
const shared = new WeakMap();
function resources(ctx) {
  let r = shared.get(ctx);
  if (r) return r;
  const sr = ctx.sampleRate, white = ctx.createBuffer(1, sr * 2, sr), pink = ctx.createBuffer(1, sr * 2, sr);
  const w = white.getChannelData(0), p = pink.getChannelData(0);
  let b0 = 0, b1 = 0, b2 = 0;
  for (let i = 0; i < w.length; i++) {
    const x = w[i] = Math.random() * 2 - 1;
    b0 = 0.99765 * b0 + x * 0.0990460; b1 = 0.96300 * b1 + x * 0.2965164; b2 = 0.57000 * b2 + x * 1.0526913;
    p[i] = (b0 + b1 + b2 + x * 0.1848) * 0.22;
  }
  const len = Math.floor(sr * 1.1), ir = ctx.createBuffer(2, len, sr);
  for (let c = 0; c < 2; c++) {
    const d = ir.getChannelData(c); let lp = 0;
    for (let i = 0; i < len; i++) { const k = i / len; lp += (Math.random() * 2 - 1 - lp) * (0.75 - 0.6 * k); d[i] = lp * (1 - k) ** 3.2 * 0.55; }
  }
  const curve = new Float32Array(257);
  for (let i = 0; i < 257; i++) { const x = i / 128 - 1; curve[i] = Math.tanh(x * 3.2); }
  shared.set(ctx, r = { white, pink, ir, curve });
  return r;
}

// Bir "ses" kurucusu: tone / noise / voice yapı taşları. rate hem perdeyi hem süreyi etkiler.
function kit(ctx, out, t0, rate) {
  const res = resources(ctx); let end = t0;
  const T = (t) => t0 + t / rate;
  const mark = (t) => { if (t > end) end = t; };
  const env = (g, t, a, d, peak) => {
    const p = Math.max(0.0002, peak);
    g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(p, t + a); g.gain.exponentialRampToValueAtTime(0.0001, t + Math.max(a + 0.01, d));
  };
  const chain = (nodes) => { for (let i = 0; i < nodes.length - 1; i++) nodes[i].connect(nodes[i + 1]); };
  const filter = (type, f, q = 0.8) => { const b = ctx.createBiquadFilter(); b.type = type; b.frequency.value = Math.min(ctx.sampleRate * 0.45, Math.max(20, f)); b.Q.value = q; return b; };
  const sweep = (param, t, d, list) => { // list: [değer, ...] eşit aralıklı üstel rampa
    param.setValueAtTime(Math.max(1, list[0]), t);
    for (let i = 1; i < list.length; i++) param.exponentialRampToValueAtTime(Math.max(1, list[i]), t + d * i / (list.length - 1));
  };
  const api = {
    ctx, out, T, filter, res,
    get end() { return end; },
    tone({ type = 'sine', f, t = 0, d = 0.2, g = 0.3, a = 0.004, lp = 0, lq = 0.8, vib = 0, vibF = 6, det = 0, drive = false, to = out }) {
      const F = (Array.isArray(f) ? f : [f]).map((x) => x * rate), s = T(t), D = d / rate;
      const o = ctx.createOscillator(), e = ctx.createGain(); o.type = type; o.detune.value = det;
      sweep(o.frequency, s, D, F.length > 1 ? F : [F[0], F[0]]); env(e, s, a / rate, D, g);
      if (vib) { const l = ctx.createOscillator(), lg = ctx.createGain(); l.frequency.value = vibF * rate; lg.gain.value = vib * F[0]; l.connect(lg).connect(o.frequency); l.start(s); l.stop(s + D + 0.05); }
      const nodes = [o]; if (drive) { const w = ctx.createWaveShaper(); w.curve = res.curve; nodes.push(w); }
      if (lp) { const b = filter('lowpass', 1000, lq); sweep(b.frequency, s, D, (Array.isArray(lp) ? lp : [lp, lp]).map((x) => x * rate)); nodes.push(b); }
      nodes.push(e, to); chain(nodes);
      o.start(s); o.stop(s + D + 0.03); mark(s + D + 0.03);
      return e;
    },
    noise({ t = 0, d = 0.2, g = 0.3, a = 0.003, type = 'bandpass', f = 1200, q = 0.8, src = 'white', hp = 0, drive = false, to = out }) {
      const F = (Array.isArray(f) ? f : [f, f]).map((x) => Math.min(18000, x * rate)), s = T(t), D = d / rate;
      const n = ctx.createBufferSource(), e = ctx.createGain(), b = filter(type, F[0], q);
      n.buffer = res[src]; n.loop = true; sweep(b.frequency, s, D, F); env(e, s, a / rate, D, g);
      const nodes = [n, b]; if (hp) nodes.push(filter('highpass', hp)); if (drive) { const w = ctx.createWaveShaper(); w.curve = res.curve; nodes.push(w); }
      nodes.push(e, to); chain(nodes);
      n.start(s, Math.random() * 1.5); n.stop(s + D + 0.03); mark(s + D + 0.03);
      return e;
    },
    // Ünlü biçimlendiricili "kukla sesi": f perde listesi, v [F1,F2] ya da [[başlangıç],[bitiş]]
    voice({ t = 0, d = 0.3, f, v = [750, 1200], g = 0.4, a = 0.02, vib = 0.02, vibF = 6, breath = 0.05, rough = 0 }) {
      const s = T(t), D = d / rate, F = f.map((x) => x * rate);
      const o = ctx.createOscillator(), o2 = ctx.createOscillator(), mix = ctx.createGain(), e = ctx.createGain();
      o.type = 'sawtooth'; o2.type = 'square'; o2.detune.value = -9; const g2 = ctx.createGain(); g2.gain.value = 0.35;
      sweep(o.frequency, s, D, F); sweep(o2.frequency, s, D, F);
      const l = ctx.createOscillator(), lg = ctx.createGain(); l.frequency.value = vibF; lg.gain.value = vib * F[0]; l.connect(lg); lg.connect(o.frequency); lg.connect(o2.frequency); l.start(s); l.stop(s + D + 0.05);
      if (rough) { const r = ctx.createOscillator(), rg = ctx.createGain(); r.type = 'square'; r.frequency.value = 38; rg.gain.value = rough * F[0]; r.connect(rg).connect(o.frequency); r.start(s); r.stop(s + D + 0.05); }
      o.connect(mix); o2.connect(g2).connect(mix);
      const A = Array.isArray(v[0]) ? v : [v, v];
      [[0, 7, 1], [1, 9, 0.75]].forEach(([i, q, k]) => { const b = filter('bandpass', A[0][i], q), bg = ctx.createGain(); bg.gain.value = k * 2.4; sweep(b.frequency, s, D, [A[0][i], A[A.length - 1][i]]); mix.connect(b).connect(bg).connect(e); });
      const low = filter('lowpass', 420), lgn = ctx.createGain(); lgn.gain.value = 0.25; mix.connect(low).connect(lgn).connect(e);
      env(e, s, a, D, g); e.connect(out);
      if (breath) api.noise({ t, d, g: breath, f: A[0][1] * 1.6, q: 1.2, a });
      o.start(s); o2.start(s); o.stop(s + D + 0.03); o2.stop(s + D + 0.03); mark(s + D + 0.03);
    },
  };
  return api;
}

// ---------------------------------------------------------------------------------------------
// Efektler. Her çağrıda küçük rastgele farklar olur; aynı kart sesi iki kez birebir aynı çıkmaz.
// prio: çok sesli sınırda önce düşük öncelikliler kesilir. lvl: seviye dengesi. wet: yankı gönderimi. duck: müziği kısma miktarı.
const SFX = {
  card: { prio: 1, wet: 0.10, make(k) { const v = rnd(0.9, 1.15); k.noise({ d: 0.07, g: 0.55, f: [3400 * v, 900 * v], q: 0.9 }); k.tone({ f: [230 * v, 95], d: 0.09, g: 0.42 }); k.noise({ t: 0.012, d: 0.03, g: 0.22, type: 'highpass', f: 5200 }); } },
  draw: { prio: 1, lvl: 1.5, wet: 0.08, make(k) { const v = rnd(0.9, 1.2); k.noise({ d: 0.13, g: 0.34, a: 0.03, f: [1500 * v, 4600 * v], q: 1.3 }); k.noise({ t: 0.10, d: 0.035, g: 0.34, f: 2600 * v, q: 1.5 }); k.tone({ t: 0.10, f: [320 * v, 180], d: 0.05, g: 0.14 }); } },
  shuffle: { prio: 1, lvl: 1.25, wet: 0.10, make(k) { let t = 0; const n = 15 + Math.floor(rnd(0, 5)); for (let i = 0; i < n; i++) { k.noise({ t, d: 0.045, g: 0.16 + 0.22 * (i / n), f: rnd(1700, 3300), q: 1.3 }); t += 0.055 - 0.028 * (i / n) + rnd(-0.006, 0.006); } k.noise({ t: t + 0.03, d: 0.09, g: 0.5, f: [2200, 700], q: 0.8 }); k.tone({ t: t + 0.03, f: [180, 80], d: 0.1, g: 0.4 }); } },
  yourTurn: { prio: 3, wet: 0.25, make(k) { const r = pick([76, 74, 77]); for (const [i, n] of [r, r + 7].entries()) { k.tone({ t: i * 0.11, f: midi(n), d: 0.55, g: 0.30 }); k.tone({ t: i * 0.11, f: midi(n) * 3.98, d: 0.10, g: 0.10 }); k.tone({ t: i * 0.11, type: 'triangle', f: midi(n - 12), d: 0.3, g: 0.14 }); } } },
  call: { prio: 4, wet: 0.30, duck: 0.5, make(k) {
    const r = pick([55, 57, 58]);
    for (const n of [0, 7, 12, 16]) for (const det of [-8, 9]) { k.tone({ type: 'sawtooth', f: [midi(r + n) * 0.94, midi(r + n), midi(r + n)], d: 0.20, g: 0.075, a: 0.015, det, lp: [900, 3400] }); k.tone({ t: 0.20, type: 'sawtooth', f: midi(r + n + 5), d: 0.75, g: 0.085, a: 0.012, det, lp: [4200, 1100] }); }
    for (const t of [0, 0.20]) k.tone({ t, f: [150, 58], d: 0.32, g: 0.5 }); k.noise({ t: 0.20, d: 0.7, g: 0.13, type: 'highpass', f: 6500 }); } },
  caught: { prio: 4, lvl: 1.3, wet: 0.20, make(k) { let n = pick([62, 60, 63]); for (let i = 0; i < 4; i++) { const last = i === 3, t = i * 0.19; k.tone({ t, type: 'sawtooth', f: last ? [midi(n), midi(n - 3)] : [midi(n) * 1.03, midi(n)], d: last ? 0.65 : 0.17, g: 0.26, a: 0.02, lp: [500, 1700, 500], lq: 5, vib: last ? 0.02 : 0, vibF: 5.5 }); n -= 1; } k.tone({ t: 0.57, f: [120, 45], d: 0.3, g: 0.35 }); } },
  skip: { prio: 2, lvl: 1.25, wet: 0.18, make(k) { const v = rnd(0.92, 1.1); k.tone({ type: 'triangle', f: [1250 * v, 240 * v], d: 0.17, g: 0.34 }); k.noise({ d: 0.16, g: 0.2, f: [5200, 1100], q: 1.6 }); k.tone({ t: 0.17, type: 'square', f: 165 * v, d: 0.08, g: 0.15, lp: 900 }); k.tone({ t: 0.17, f: [250, 110], d: 0.13, g: 0.42 }); } },
  reverse: { prio: 2, lvl: 1.35, wet: 0.25, make(k) { const v = rnd(0.94, 1.08); k.noise({ d: 0.5, g: 0.36, a: 0.2, f: [500, 3600, 480], q: 2.2 }); k.tone({ type: 'triangle', f: [230 * v, 880 * v, 210 * v], d: 0.5, g: 0.27, a: 0.05 }); k.tone({ type: 'sine', f: [460 * v, 1760 * v, 420 * v], d: 0.5, g: 0.1, a: 0.08 }); } },
  plus: { prio: 3, wet: 0.22, duck: 0.35, make(k) { const r = pick([40, 41, 43]); for (let i = 0; i < 2; i++) { const t = i * 0.15; k.tone({ t, type: 'sawtooth', f: [midi(r + 12 - i * 5), midi(r - i * 5)], d: 0.30, g: 0.34, lp: [2600, 280], drive: true }); k.tone({ t, f: [190, 46], d: 0.26, g: 0.55 }); k.noise({ t, d: 0.07, g: 0.32, f: 1900, q: 0.7 }); } } },
  wild: { prio: 3, lvl: 1.4, wet: 0.40, make(k) { const r = pick([64, 66, 67]), s = [0, 3, 7, 10, 12, 15, 19, 24]; s.forEach((n, i) => { k.tone({ t: i * 0.042, type: 'triangle', f: midi(r + n), d: 0.42, g: 0.15 }); k.tone({ t: i * 0.042, f: midi(r + n) * 2.01, d: 0.22, g: 0.07 }); }); k.noise({ d: 0.65, g: 0.13, a: 0.28, f: [900, 8500], q: 1.4 }); k.tone({ t: 0.34, type: 'sawtooth', f: midi(r), d: 0.6, g: 0.1, lp: [2400, 300], det: 7 }); } },
  click: { prio: 0, lvl: 0.8, wet: 0, make(k) { const v = rnd(0.94, 1.08); k.tone({ f: [1150 * v, 620 * v], d: 0.045, g: 0.3 }); k.noise({ d: 0.016, g: 0.2, type: 'highpass', f: 4200 }); } },
  error: { prio: 2, wet: 0.05, make(k) { for (const t of [0, 0.12]) { k.tone({ t, type: 'square', f: 150, d: 0.1, g: 0.18, lp: 1100 }); k.tone({ t, type: 'square', f: 159, d: 0.1, g: 0.15, lp: 1100 }); } } },
  laugh: { prio: 2, lvl: 1.45, wet: 0.18, make(k) { const b = rnd(215, 330), n = 5 + Math.floor(rnd(0, 3)); let t = 0; for (let i = 0; i < n; i++) { const p = b * (1.18 - 0.07 * i) * rnd(0.97, 1.03); k.noise({ t, d: 0.045, g: 0.12, f: 1900, q: 0.8 }); k.voice({ t: t + 0.02, d: 0.13, f: [p * 1.12, p * 0.86], v: [820, 1350], g: 0.42 - i * 0.03, a: 0.012, breath: 0.03 }); t += 0.142 + i * 0.007; } } },
  cry: { prio: 2, lvl: 1.5, wet: 0.22, make(k) { const b = rnd(340, 430); for (let i = 0; i < 2; i++) k.voice({ t: i * 0.62, d: 0.58, f: [b * 0.9, b * (1.2 - i * 0.1), b * 0.72], v: [[640, 1050], [430, 880]], g: 0.4, a: 0.06, vib: 0.05, vibF: 7.5, breath: 0.05 }); k.noise({ t: 1.22, d: 0.18, g: 0.16, a: 0.08, f: [900, 2400], q: 1.5 }); } },
  clap: { prio: 1, lvl: 2.1, wet: 0.25, make(k) { const n = 9; for (let i = 0; i < n; i++) { const t = i * 0.105 + rnd(-0.018, 0.018), f = rnd(950, 1700); for (const o of [0, 0.009, 0.018]) k.noise({ t: Math.max(0, t + o), d: o ? 0.07 : 0.022, g: 0.27, f, q: 1.5 }); } } },
  whoosh: { prio: 1, lvl: 1.5, wet: 0.15, make(k) { const v = rnd(0.85, 1.2); k.noise({ d: 0.42, g: 0.60, a: 0.15, f: [330 * v, 1900 * v, 420 * v], q: 1.5 }); k.noise({ d: 0.34, g: 0.16, a: 0.14, src: 'pink', f: [1800, 5200, 1700], q: 0.7 }); } },
  thud: { prio: 2, wet: 0.12, make(k) { const v = rnd(0.88, 1.14); k.tone({ f: [135 * v, 42], d: 0.26, g: 0.80 }); k.noise({ d: 0.09, g: 0.40, type: 'lowpass', f: [900, 170] }); k.tone({ type: 'triangle', f: [300 * v, 90], d: 0.05, g: 0.24 }); } },
  crunch: { prio: 2, wet: 0.08, make(k) { let t = 0; for (let i = 0; i < 9; i++) { k.noise({ t, d: rnd(0.02, 0.055), g: rnd(0.3, 0.62), f: rnd(600, 2900), q: 2.2, drive: true }); t += rnd(0.012, 0.038); } k.tone({ f: [210, 65], d: 0.13, g: 0.40 }); k.noise({ d: 0.2, g: 0.2, src: 'pink', type: 'lowpass', f: [1400, 300] }); } },
  splat: { prio: 2, wet: 0.10, make(k) { const v = rnd(0.85, 1.2); k.noise({ d: 0.20, g: 0.65, type: 'lowpass', f: [2600 * v, 240], q: 3 }); k.tone({ f: [170 * v, 55], d: 0.13, g: 0.50 }); for (let i = 0; i < 5; i++) { const f = rnd(230, 620); k.tone({ t: 0.05 + i * rnd(0.028, 0.055), f: [f, f * 1.9], d: 0.05, g: 0.17 }); } } },
  squish: { prio: 2, lvl: 1.4, wet: 0.08, make(k) { const v = rnd(0.85, 1.2); k.tone({ f: [150 * v, 420 * v, 190 * v, 520 * v], d: 0.26, g: 0.30, vib: 0.25, vibF: 31 }); k.noise({ d: 0.25, g: 0.42, f: [500, 1500, 420], q: 4, a: 0.03 }); k.noise({ t: 0.15, d: 0.12, g: 0.28, type: 'lowpass', f: [1700, 260], q: 4 }); } },
  slice: { prio: 2, lvl: 1.5, wet: 0.22, make(k) { const v = rnd(0.92, 1.1); k.noise({ d: 0.17, g: 0.50, a: 0.03, f: [2600, 9500, 4200], q: 1.6 }); for (const f of [2870, 4310, 6150]) k.tone({ t: 0.04, f: f * v, d: 0.45, g: 0.075 }); k.noise({ t: 0.09, d: 0.13, g: 0.34, type: 'lowpass', f: [1900, 280], q: 2 }); } },
  explosion: { prio: 5, lvl: 0.7, wet: 0.35, duck: 0.75, make(k) { k.noise({ d: 0.06, g: 0.80, type: 'highpass', f: 900, drive: true }); k.noise({ d: 1.7, g: 0.95, src: 'pink', type: 'lowpass', f: [3800, 520, 75], q: 0.7, drive: true }); k.tone({ f: [118, 27], d: 1.1, g: 0.90 }); for (let i = 0; i < 14; i++) k.noise({ t: 0.2 + rnd(0, 1.2), d: rnd(0.02, 0.07), g: rnd(0.05, 0.2), f: rnd(700, 3600), q: 1.6 }); } },
  zap: { prio: 3, wet: 0.15, make(k) { let t = 0; for (let i = 0; i < 10; i++) { const d = rnd(0.022, 0.065); k.tone({ t, type: 'sawtooth', f: [rnd(150, 1700), rnd(90, 2600)], d, g: 0.24, drive: true, lp: 5200 }); k.noise({ t, d: d * 0.8, g: 0.28, type: 'highpass', f: rnd(2600, 6000) }); t += d * 0.9; } k.tone({ type: 'sawtooth', f: 100, d: 0.55, g: 0.18, lp: 1500, vib: 0.02, vibF: 50 }); } },
  saw: { prio: 3, wet: 0.10, make(k) { const v = rnd(0.92, 1.1); for (const [f, g] of [[96, 0.26], [193, 0.17], [391, 0.10]]) k.tone({ type: 'sawtooth', f: [f * v * 0.7, f * v * 1.25, f * v * 1.15, f * v * 0.8], d: 1.25, g, a: 0.08, lp: 3600, vib: 0.03, vibF: 27, drive: true }); k.noise({ d: 1.2, g: 0.26, a: 0.1, f: [2300, 4300, 3100], q: 1.4 }); } },
  engine: { prio: 3, wet: 0.10, make(k) { const v = rnd(0.9, 1.12); for (const det of [-14, 11]) k.tone({ type: 'sawtooth', f: [48 * v, 112 * v, 84 * v, 128 * v], d: 1.45, g: 0.30, a: 0.08, det, lp: [420, 1500, 900], vib: 0.05, vibF: 23, drive: true }); k.noise({ d: 1.4, g: 0.17, a: 0.1, src: 'pink', type: 'lowpass', f: [300, 900, 500] }); } },
  horn: { prio: 3, wet: 0.22, make(k) { const v = rnd(0.95, 1.05); for (const [t, d] of [[0, 0.16], [0.21, 0.62]]) for (const f of [349, 440]) { k.tone({ t, type: 'sawtooth', f: f * v, d: d, g: 0.19, a: 0.012, lp: 2300 }); k.tone({ t, type: 'square', f: f * v * 1.004, d, g: 0.10, a: 0.012, lp: 1700 }); } } },
  glass: { prio: 2, wet: 0.28, make(k) { k.noise({ d: 0.10, g: 0.55, type: 'highpass', f: 3200 }); for (let i = 0; i < 17; i++) { const f = rnd(2100, 8200), t = i < 5 ? rnd(0, 0.03) : rnd(0.03, 0.6); k.tone({ t, f, d: rnd(0.06, 0.32), g: rnd(0.03, 0.095) }); if (i % 3 === 0) k.noise({ t, d: 0.03, g: 0.12, type: 'highpass', f: 5200 }); } } },
  fire: { prio: 2, lvl: 1.35, wet: 0.10, make(k) { k.noise({ d: 1.5, g: 0.46, a: 0.2, src: 'pink', type: 'lowpass', f: [500, 1500, 420] }); k.noise({ d: 0.4, g: 0.24, a: 0.12, f: [380, 1300], q: 0.8 }); for (let i = 0; i < 18; i++) k.noise({ t: rnd(0.05, 1.3), d: rnd(0.008, 0.028), g: rnd(0.12, 0.40), f: rnd(1300, 4800), q: 2 }); } },
  splash: { prio: 2, lvl: 1.3, wet: 0.20, make(k) { k.noise({ d: 0.6, g: 0.55, a: 0.02, f: [1000, 2500, 750], q: 0.6 }); k.tone({ f: [130, 60], d: 0.18, g: 0.40 }); for (let i = 0; i < 10; i++) { const f = rnd(320, 1000); k.tone({ t: rnd(0.12, 0.7), f: [f, f * 1.7], d: 0.055, g: 0.10 }); } } },
  scream: { prio: 4, lvl: 1.6, wet: 0.28, duck: 0.25, make(k) { const b = rnd(410, 620), d = rnd(0.85, 1.25), shape = pick([[0.8, 1.35, 1.25, 1.0], [1.3, 1.45, 1.2, 0.7], [0.9, 1.5, 1.1, 1.5]]); k.voice({ d, f: shape.map((x) => x * b), v: [[880, 1500], [760, 1250]], g: 0.55, a: 0.03, vib: 0.035, vibF: rnd(6.5, 11), breath: 0.10, rough: 0.05 }); } },
  gasp: { prio: 2, lvl: 1.6, wet: 0.15, make(k) { const v = rnd(0.9, 1.15); k.noise({ d: 0.38, g: 0.50, a: 0.24, f: [850 * v, 2700 * v], q: 2 }); k.noise({ d: 0.38, g: 0.26, a: 0.24, f: [1900, 4200], q: 2 }); k.voice({ t: 0.24, d: 0.14, f: [300 * v, 480 * v], v: [700, 1300], g: 0.16, breath: 0.02 }); } },
  bell: { prio: 3, wet: 0.40, make(k) { const f = pick([392, 415, 440]); for (const [m, g, d] of [[0.5, 0.20, 2.2], [1, 0.26, 1.9], [1.19, 0.15, 1.5], [1.5, 0.11, 1.2], [2, 0.14, 1.0], [2.74, 0.08, 0.7], [4.07, 0.05, 0.35]]) k.tone({ f: f * m, d, g, a: 0.002 }); k.noise({ d: 0.03, g: 0.22, f: 3200, q: 1 }); } },
  drumroll: { prio: 3, lvl: 0.8, wet: 0.15, duck: 0.3, make(k) { const D = 1.7; let t = 0; while (t < D) { const g = 0.10 + 0.30 * (t / D) ** 1.4; k.noise({ t, d: 0.06, g, f: rnd(1500, 2100), q: 0.7 }); if (Math.random() < 0.6) k.tone({ t, type: 'triangle', f: [210, 165], d: 0.06, g: g * 0.55 }); t += 0.040 + rnd(-0.004, 0.004); } k.noise({ t: D, d: 0.5, g: 0.42, type: 'highpass', f: 4500 }); k.tone({ t: D, f: [150, 50], d: 0.35, g: 0.62 }); } },
  fanfare: { prio: 4, wet: 0.32, duck: 0.4, make(k) {
    const r = pick([60, 62, 63]), figure = pick([[[0, 0], [0.13, 4], [0.26, 7], [0.42, 12]], [[0, 7], [0.13, 7], [0.26, 9], [0.42, 12]], [[0, 0], [0.16, 7], [0.30, 5], [0.44, 11]]]);
    figure.forEach(([t, n], i) => { const last = i === figure.length - 1; for (const h of last ? [0, -5, -8, -12] : [0, -12]) for (const det of [-7, 8]) k.tone({ t, type: 'sawtooth', f: [midi(r + n + h) * 0.985, midi(r + n + h), midi(r + n + h)], d: last ? 1.15 : 0.15, g: last ? 0.065 : 0.085, a: 0.018, det, lp: last ? [1200, 3800, 1400] : [900, 3200], vib: last ? 0.006 : 0 }); });
    k.tone({ t: 0.42, f: [130, 60], d: 0.5, g: 0.45 }); k.noise({ t: 0.42, d: 1.0, g: 0.16, type: 'highpass', f: 5600 }); } },
  bounce: { prio: 1, wet: 0.10, make(k) { const v = rnd(0.8, 1.3); k.tone({ f: [150 * v, 480 * v, 260 * v], d: 0.20, g: 0.48 }); k.tone({ type: 'triangle', f: [300 * v, 960 * v, 520 * v], d: 0.13, g: 0.12 }); } },
  spring: { prio: 2, wet: 0.18, make(k) { const v = rnd(0.85, 1.2); k.tone({ type: 'triangle', f: [170 * v, 520 * v, 340 * v, 300 * v], d: 0.85, g: 0.36, vib: 0.5, vibF: rnd(15, 21), a: 0.004, lp: 2600 }); k.tone({ f: [340 * v, 1040 * v, 600 * v], d: 0.55, g: 0.12, vib: 0.4, vibF: 18 }); } },
  crack: { prio: 2, wet: 0.14, make(k) { const v = rnd(0.88, 1.2); k.noise({ d: 0.03, g: 0.80, f: 2700 * v, q: 0.8, drive: true }); k.noise({ t: 0.026, d: 0.05, g: 0.45, f: 1400 * v, q: 1.7 }); k.tone({ type: 'square', f: [620 * v, 170], d: 0.045, g: 0.18, lp: 2500 }); k.tone({ f: [190, 80], d: 0.08, g: 0.30 }); } },
  laser: { prio: 3, lvl: 1.2, wet: 0.20, make(k) { const v = rnd(0.88, 1.15); for (const det of [0, 13]) k.tone({ type: 'sawtooth', f: [2700 * v, 420 * v, 170 * v], d: 0.42, g: 0.18, det, lp: [7000, 1500] }); k.tone({ f: [3800 * v, 300 * v], d: 0.26, g: 0.22 }); k.noise({ d: 0.35, g: 0.10, type: 'highpass', f: [7000, 2500] }); } },
  wind: { prio: 1, lvl: 2.0, wet: 0.15, make(k) { k.noise({ d: 2.1, g: 0.62, a: 0.7, src: 'pink', f: [320, 950, 480, 820, 300], q: 2.6 }); k.noise({ d: 2.0, g: 0.20, a: 0.8, f: [900, 1900, 1100, 1600], q: 6 }); } },
};
export const SOUND_NAMES = Object.keys(SFX);

// Tek bir efekti verilen bağlama kurar; bitiş zamanını döndürür.
export function createSynth(ctx, dest) {
  return (name, t = 0, rate = 1) => { const s = SFX[name]; if (!s) return 0; const g = ctx.createGain(); g.gain.value = s.lvl || 1; g.connect(dest); const k = kit(ctx, g, t, rate); s.make(k); return k.end; };
}

// ---------------------------------------------------------------------------------------------
// Müzik: 16'lık adım sıralayıcı. Her parça tohumdan akor dizisi, bas ve motif üretir.
const MINOR = [0, 2, 3, 5, 7, 8, 10], DORIAN = [0, 2, 3, 5, 7, 9, 10], PHRYG = [0, 1, 3, 5, 7, 8, 10];
const deg = (scale, root, d) => root + scale[((d % 7) + 7) % 7] + 12 * Math.floor(d / 7);

// Ritmi ve yönü tohumlu motif: 2 ölçü (32 adım) içinde [adım, derece, uzunluk]
function motif(rng, density, span) {
  const out = []; let d = rng.int(0, 4), s = 0;
  while (s < 32) {
    if (rng.chance(density)) { const len = rng.pick([1, 2, 2, 3, 4]); out.push([s, d, len]); s += len; } else s += rng.pick([1, 2, 2]);
    d += rng.pick([-2, -1, -1, 1, 1, 2, 3, -3]); if (d > span) d -= 4; if (d < -2) d += 4;
  }
  return out;
}

const TRACKS = {
  lobby(rng) {
    const root = rng.int(45, 50), prog = rng.pick([[0, 3, 5, 4], [0, 5, 3, 6], [0, 2, 3, 4], [0, 6, 3, 4]]);
    const A = motif(rng, 0.32, 7), B = motif(rng, 0.42, 9), bassR = rng.pick([[0, 6, 10], [0, 3, 10], [0, 7, 11]]);
    return { bpm: 88 + rng.int(0, 8), swing: 0.18, gain: 1.35, step(m, s, bar, t, sd) {
      const c = prog[bar % 4], sec = Math.floor(bar / 4) % 4;
      if (s === 0 || (s === 10 && bar % 2)) m.kick(t, 0.5);
      if (s === 4 || s === 12) m.rim(t, 0.30);
      if (s % 2 === 0 || rng.chance(0.2)) m.hat(t, s % 4 === 2 ? 0.10 : 0.05, 0.03);
      if (bassR.includes(s)) m.bass(t, deg(DORIAN, root - 12, c + (s === bassR[2] ? 4 : 0)), sd * 3, 0.34, 520);
      if (s === 0 || s === 7) for (const d of [0, 2, 4, 6]) m.keys(t + d * 0.006, deg(DORIAN, root + 12, c + d), sd * (s ? 7 : 6), 0.070);
      if (sec > 0) for (const [st, d, len] of sec === 2 ? B : A) if (st === (bar % 2) * 16 + s) m.pluck(t, deg(DORIAN, root + 24, c + d), sd * len + 0.2, 0.13);
    } };
  },
  game(rng) {
    const root = rng.int(38, 42), prog = rng.pick([[0, 0, 1, 0], [0, 5, 1, 0], [0, 0, 3, 1], [0, 1, 0, 6]]);
    const A = motif(rng, 0.22, 6), pulse = rng.pick([[0, 3, 6, 8, 11, 14], [0, 2, 6, 8, 10, 14], [0, 4, 6, 8, 12, 14]]);
    return { bpm: 100 + rng.int(0, 8), swing: 0.04, gain: 0.95, step(m, s, bar, t, sd) {
      const c = prog[Math.floor(bar / 2) % 4], sec = Math.floor(bar / 8) % 4, light = sec === 3;
      if (pulse.includes(s) && !(light && s > 8)) m.bass(t, deg(PHRYG, root, c), sd * 0.9, s === 0 ? 0.32 : 0.22, 300 + 260 * Math.sin(bar * 0.7 + s * 0.2) ** 2);
      if (s % 4 === 0) m.tick(t, s === 0 ? 0.10 : 0.055, s % 8 === 0 ? 2300 : 1800);
      if (!light && (s === 0 || s === 9)) m.kick(t, 0.34);
      if (sec === 2 && s === 12) m.rim(t, 0.2);
      if (sec > 0 && s % 2 === 1 && rng.chance(0.28)) m.hat(t, 0.045, 0.02);
      if (s === 0 && bar % 2 === 0) for (const d of [0, 4, 8]) m.pad(t, deg(PHRYG, root + 12, c + d), sd * 32, 0.035);
      if (sec > 0) for (const [st, d, len] of A) if (st === (bar % 2) * 16 + s && bar % 4 < 2) m.bellish(t, deg(PHRYG, root + 36, c + d), sd * len + 0.5, 0.060);
    } };
  },
  victory(rng) {
    const root = rng.int(43, 48), prog = rng.pick([[0, 5, 2, 6], [0, 3, 5, 6], [0, 6, 5, 6], [5, 6, 0, 0], [0, 2, 5, 4]]);
    const A = motif(rng, 0.62, 8), B = motif(rng, 0.75, 10), arp = rng.shuffle([0, 2, 4, 7]), offbeat = rng.chance(0.5), stab = rng.pick([[0, 3, 6, 10], [0, 3, 8, 11], [2, 6, 10, 14], [0, 6, 12]]);
    const perc = rng.pick([[3, 6, 11, 14], [2, 5, 10, 13], [3, 7, 10, 15]]);
    return { bpm: 122, swing: rng.pick([0, 0.06, 0.12]), gain: 1.0, step(m, s, bar, t, sd) {
      const c = prog[bar % 4], sec = Math.floor(bar / 4) % 6, brk = sec === 4, full = sec === 1 || sec === 3 || sec === 5, fill = bar % 4 === 3 && s >= 12;
      if (s % 4 === 0 && !(brk && bar % 4 < 2)) m.kick(t, 0.80);
      if (s === 4 || s === 12) m.clap(t, 0.36);
      if (fill) m.snare(t, 0.14 + (s - 12) * 0.05);
      if (s % 4 === 2) m.hat(t, 0.17, 0.07); else if (s % 2 === 1) m.hat(t, 0.06, 0.025);
      if (perc.includes(s)) m.conga(t, 0.20, s % 3 ? 1 : 1.35);
      if (offbeat ? s % 4 === 2 || s % 8 === 7 : [0, 3, 6, 10, 14].includes(s)) m.bass(t, deg(MINOR, root - 12, c) + (s % 8 >= 6 ? 12 : 0), sd * 1.7, 0.42, 950);
      if (stab.includes(s) && !brk) for (const d of [0, 2, 4, 7]) m.brass(t, deg(MINOR, root + 12, c + d), sd * 1.5, 0.050);
      if (brk && s === 0) for (const d of [0, 2, 4]) m.pad(t, deg(MINOR, root + 12, c + d), sd * 16, 0.075);
      if (brk || sec === 2) m.pluck(t, deg(MINOR, root + 24, c + arp[(s + bar) % 4]), sd * 1.6, s % 4 === 0 ? 0.10 : 0.065);
      if (full || sec === 0) for (const [st, d, len] of sec === 3 || sec === 5 ? B : A) if (st === (bar % 2) * 16 + s) m.lead(t, deg(MINOR, root + 24, c + d), sd * len * 0.92, sec === 0 ? 0.07 : 0.11);
      if (s === 0 && bar % 8 === 0) m.crash(t, 0.22);
    } };
  },
};

class MusicPlayer {
  constructor(ctx, dest, name, seed, bpm) {
    this.ctx = ctx; this.name = name;
    this.out = ctx.createGain(); this.out.gain.value = 0; this.out.connect(dest);
    this.track = TRACKS[name](makeRng(seed));
    this.bpm = bpm || this.track.bpm;
    this.sd = 60 / this.bpm / 4; this.next = 0;
    this.start = ctx.currentTime + 0.08;
    this.out.gain.setValueAtTime(0, ctx.currentTime); this.out.gain.linearRampToValueAtTime(this.track.gain, ctx.currentTime + (name === 'victory' ? 0.05 : 1.1));
    const out = this.out;
    const at = (t, fn) => fn(kit(ctx, out, t, 1));
    this.inst = {
      kick: (t, g) => at(t, (k) => { k.tone({ f: [165, 52, 44], d: 0.24, g, a: 0.002 }); k.noise({ d: 0.012, g: g * 0.25, type: 'highpass', f: 2500 }); }),
      hat: (t, g, d) => at(t, (k) => k.noise({ d, g, type: 'highpass', f: 8200, a: 0.001 })),
      crash: (t, g) => at(t, (k) => k.noise({ d: 1.4, g, type: 'highpass', f: 5200, a: 0.002 })),
      clap: (t, g) => at(t, (k) => { for (const o of [0, 0.011, 0.022]) k.noise({ t: o, d: o === 0.022 ? 0.14 : 0.02, g, f: 1500, q: 1.1 }); }),
      snare: (t, g) => at(t, (k) => { k.noise({ d: 0.11, g, type: 'highpass', f: 1700 }); k.tone({ type: 'triangle', f: [240, 170], d: 0.09, g: g * 0.8 }); }),
      rim: (t, g) => at(t, (k) => { k.tone({ type: 'triangle', f: [820, 520], d: 0.045, g }); k.noise({ d: 0.03, g: g * 0.6, f: 2400, q: 1.4 }); }),
      tick: (t, g, f) => at(t, (k) => k.tone({ type: 'triangle', f: [f, f * 0.7], d: 0.03, g, a: 0.001 })),
      conga: (t, g, p) => at(t, (k) => k.tone({ f: [310 * p, 205 * p], d: 0.13, g, a: 0.002 })),
      bass: (t, n, d, g, cut) => at(t, (k) => { k.tone({ type: 'sawtooth', f: midi(n), d: d + 0.05, g: g * 0.62, a: 0.006, lp: [cut * 2.2, cut * 0.6], lq: 4 }); k.tone({ f: midi(n), d: d + 0.06, g: g * 0.75, a: 0.006 }); }),
      keys: (t, n, d, g) => at(t, (k) => { k.tone({ f: midi(n), d: d + 0.3, g, a: 0.008 }); k.tone({ type: 'triangle', f: midi(n) * 2.003, d: 0.35, g: g * 0.35, a: 0.004 }); }),
      pluck: (t, n, d, g) => at(t, (k) => { k.tone({ type: 'triangle', f: midi(n), d, g, a: 0.003 }); k.tone({ f: midi(n) * 3, d: 0.07, g: g * 0.35, a: 0.002 }); }),
      bellish: (t, n, d, g) => at(t, (k) => { k.tone({ f: midi(n), d: d + 0.6, g, a: 0.003 }); k.tone({ f: midi(n) * 2.76, d: 0.25, g: g * 0.4, a: 0.002 }); }),
      pad: (t, n, d, g) => at(t, (k) => { for (const det of [-9, 8]) k.tone({ type: 'sawtooth', f: midi(n), d, g, a: Math.min(0.9, d * 0.3), det, lp: [350, 900, 350] }); }),
      brass: (t, n, d, g) => at(t, (k) => { for (const det of [-10, 10]) k.tone({ type: 'sawtooth', f: midi(n), d: d + 0.08, g, a: 0.010, det, lp: [3600, 900] }); }),
      lead: (t, n, d, g) => at(t, (k) => { k.tone({ type: 'square', f: [midi(n) * 0.985, midi(n), midi(n)], d: d + 0.09, g: g * 0.8, a: 0.008, lp: [3800, 1500], vib: 0.006, vibF: 5.6 }); k.tone({ type: 'sawtooth', f: midi(n), d: d + 0.07, g: g * 0.45, a: 0.008, det: 11, lp: 2600 }); }),
    };
  }
  get time() { return this.ctx.currentTime - this.start; }
  // Bir sonraki ~0,25 sn'yi planlar. Sekme gizlenip dönülünce birikmiş notaları çalmaz, ızgarada atlar.
  pump(ahead) {
    const now = this.ctx.currentTime, late = now - 0.02;
    if (this.start + this.next * this.sd < late) this.next = Math.ceil((now - this.start) / this.sd);
    while (this.start + this.next * this.sd < now + ahead) {
      const i = this.next++, s = i % 16, bar = Math.floor(i / 16);
      const t = this.start + i * this.sd + (s % 2 ? this.track.swing * this.sd : 0);
      this.track.step(this.inst, s, bar, Math.max(t, now), this.sd);
    }
  }
  stop(fade = 0.5) {
    const g = this.out.gain, now = this.ctx.currentTime;
    try { g.cancelScheduledValues(now); g.setValueAtTime(g.value, now); g.linearRampToValueAtTime(0, now + fade); } catch { /* bağlam kapanmış olabilir */ }
    setTimeout(() => { try { this.out.disconnect(); } catch { /* zaten ayrık */ } }, fade * 1000 + 500);
  }
}

// ---------------------------------------------------------------------------------------------
const MAX_VOICES = 18;

class AudioEngine {
  constructor() {
    this.ctx = null; this.muted = false; this.names = SOUND_NAMES;
    this.voices = []; this.last = new Map(); this.want = null; this.player = null; this.timer = null; this.failed = false;
    if (typeof window !== 'undefined' && typeof document !== 'undefined') {
      // Dokunuş dinleyicileri kalıcıdır: iOS çağrı/Siri sonrası "interrupted" durumundan yalnızca dokunuşla dönülür.
      const wake = () => { if (!this.ctx) this.unlock(); else this._resume(); };
      for (const ev of ['pointerup', 'touchend', 'keydown', 'click']) window.addEventListener(ev, wake, { passive: true, capture: true });
      const back = () => { if (!document.hidden && this.ctx) { this._resume(); this._pump(); } };
      document.addEventListener('visibilitychange', back); window.addEventListener('pageshow', back); window.addEventListener('focus', back);
    }
  }

  unlock() {
    if (this.failed) return;
    if (!this.ctx) {
      const AC = globalThis.AudioContext || globalThis.webkitAudioContext;
      if (!AC) { this.failed = true; return; }
      try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch { /* desteklenmiyor */ }
      try { this.ctx = new AC({ latencyHint: 'interactive' }); } catch { this.failed = true; return; }
      this._graph();
      this.ctx.onstatechange = () => { if (this.ctx.state === 'running' && this.want && !this.player) this._startMusic(); };
      try { const s = this.ctx.createBufferSource(); s.buffer = this.ctx.createBuffer(1, 1, 22050); s.connect(this.ctx.destination); s.start(0); } catch { /* önemsiz */ }
      if (this.want) this._startMusic();
    }
    this._resume();
  }

  _resume() {
    const c = this.ctx;
    if (c && c.state !== 'running' && c.state !== 'closed') { const p = c.resume(); if (p && p.catch) p.catch(() => {}); }
  }

  _graph() {
    const c = this.ctx, r = resources(c);
    this.master = c.createGain(); this.master.gain.value = this.muted ? 0 : 0.9;
    const lim = c.createDynamicsCompressor(); lim.threshold.value = -9; lim.knee.value = 6; lim.ratio.value = 18; lim.attack.value = 0.002; lim.release.value = 0.16;
    // sınırlayıcının kaçırdığı ilk milisaniyeler sert kırpılmasın: yumuşak doyum
    const soft = c.createWaveShaper(), sc = new Float32Array(1025); for (let i = 0; i < 1025; i++) { const x = (i / 512 - 1) * 2; sc[i] = Math.tanh(x) * 0.95; } soft.curve = sc;
    const trim = c.createGain(); trim.gain.value = 0.5; // eğri [-2, 2] aralığını kapsar
    this.master.connect(lim); lim.connect(trim); trim.connect(soft); soft.connect(c.destination); this.outNode = soft;
    this.sfx = c.createGain(); this.sfx.connect(this.master);
    this.musicBus = c.createGain(); this.musicBus.gain.value = 0.8; this.musicBus.connect(this.master);
    this.verb = c.createConvolver(); this.verb.buffer = r.ir; this.verbIn = c.createGain(); this.verbIn.connect(this.verb); this.verb.connect(this.sfx);
  }

  play(name, { gain = 1, rate = 1, pan = 0 } = {}) {
    const def = Object.hasOwn(SFX, name) ? SFX[name] : null, c = this.ctx;
    if (!def || !c || this.muted || c.state !== 'running' || !(gain > 0.001)) return;
    const now = c.currentTime;
    // aynı ses üst üste yığılmasın
    const prev = this.last.get(name) || 0; if (now - prev < 0.028) return; this.last.set(name, now);
    this.voices = this.voices.filter((v) => { if (v.end > now) return true; this._free(v); return false; });
    if (this.voices.length >= MAX_VOICES) {
      let k = 0; for (let i = 1; i < this.voices.length; i++) { const a = this.voices[i], b = this.voices[k]; if (a.prio < b.prio || (a.prio === b.prio && a.end < b.end)) k = i; }
      if (this.voices[k].prio > def.prio) return;
      const v = this.voices.splice(k, 1)[0];
      v.out.gain.setTargetAtTime(0, now, 0.012); setTimeout(() => this._free(v), 90);
    }
    try {
      const out = c.createGain(); out.gain.value = Math.min(2, gain) * 0.9 * (def.lvl || 1);
      let tail = out;
      if (pan && c.createStereoPanner) { tail = c.createStereoPanner(); tail.pan.value = Math.max(-1, Math.min(1, pan)); out.connect(tail); }
      tail.connect(this.sfx);
      let send = null; if (def.wet) { send = c.createGain(); send.gain.value = def.wet; tail.connect(send); send.connect(this.verbIn); }
      const k = kit(c, out, now + 0.004, Math.max(0.25, Math.min(4, rate * rnd(0.97, 1.03)))); def.make(k);
      this.voices.push({ out, tail, send, end: k.end + 0.05, prio: def.prio });
      if (def.duck && this.player) { const g = this.musicBus.gain; g.cancelScheduledValues(now); g.setTargetAtTime(0.8 * (1 - def.duck * Math.min(1, gain)), now, 0.03); g.setTargetAtTime(0.8, now + 0.35, 0.45); }
    } catch { /* ses hiçbir zaman oyunu düşürmesin */ }
  }

  _free(v) { for (const n of [v.out, v.tail, v.send]) if (n) try { n.disconnect(); } catch { /* ayrık */ } }

  music(name, { seed = 1, bpm = 0 } = {}) {
    if (name && !Object.hasOwn(TRACKS, name)) return;
    const want = name ? { name, seed: seed >>> 0, bpm: bpm > 40 && bpm < 240 ? bpm : 0 } : null;
    if (want && this.want && want.name === this.want.name && want.seed === this.want.seed && want.bpm === this.want.bpm) return;
    this.want = want;
    if (this.ctx) this._startMusic();
  }

  _startMusic() {
    if (this.player) { this.player.stop(this.want ? 0.45 : 0.8); this.player = null; }
    const w = this.want, c = this.ctx;
    if (!w || !c || c.state === 'closed') { clearInterval(this.timer); this.timer = null; return; }
    if (c.state !== 'running') return; // onstatechange başlatır
    try { this.player = new MusicPlayer(c, this.musicBus, w.name, w.seed, w.bpm); } catch { return; }
    if (!this.timer) this.timer = setInterval(() => this._pump(), 60);
    this._pump();
  }

  _pump() {
    const c = this.ctx;
    if (!this.player || !c || c.state !== 'running' || this.muted) return;
    if (document.hidden) return; // gizliyken zamanlayıcı seyrekleşir; dönünce ızgaraya oturur
    try { this.player.pump(0.26); } catch { /* bir nota düşerse müzik sürsün */ }
  }

  get musicTime() { return this.player && this.ctx.state === 'running' ? Math.max(0, this.player.time - (this.ctx.baseLatency || 0)) : null; }
  get musicBpm() { return this.player ? this.player.bpm : null; }

  setMuted(b) {
    this.muted = !!b;
    if (this.master) this.master.gain.setTargetAtTime(this.muted ? 0 : 0.9, this.ctx.currentTime, 0.02);
    if (!this.muted) { this._resume(); this._pump(); }
  }
}

export const audio = new AudioEngine();
