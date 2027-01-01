// SON KART - dans üreticisi. Saf modül (DOM yok): hareketler vuruş (beat) fazının düzgün işlevleridir.
// Akış: hareket -> KARE (açı uzayı) -> yansıtma/geçiş karışımı -> tek çözücü (iki kemikli ters kinematik, sınırlar, zemin).
// Açılar 'XYZ' sıralı Euler'dir (SKELETON sınırlarıyla aynı yorum): x öne/arkaya, y burulma, z yana.
//
// Sözleşmeye ek dışa aktarımlar: newFrame, blendFrames, reach, solveFrame (sahne oturma/bekleme pozlarını da bunlarla kurar),
// MOVES (hareket listesi) ve createDance(...).moveAt(t).
import { Euler, Quaternion, Vector3 } from 'three';
import { makeRng } from './defs.js';
import { PART_NAMES, SKELETON, makeTransforms, restPose, solvePose } from './skeleton.js';

const TAU = Math.PI * 2, { sin, cos, abs, min, max, floor, sqrt, PI } = Math;
const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
const ease = (x) => { x = clamp(x, 0, 1); return x * x * x * (x * (x * 6 - 15) + 10); };
const lerp = (a, b, w) => a + (b - a) * w;
const wrap = (a) => a - TAU * floor((a + PI) / TAU);
const seg = (b, a, c) => ease((b - a) / (c - a));         // a..c arasında 0->1
const hump = (b, a, c) => { const x = clamp((b - a) / (c - a), 0, 1); return sin(PI * x) ** 2; }; // a..c arasında 0->1->0
const dip = (b) => 0.5 + 0.5 * cos(TAU * b);              // vuruşta 1
const frac = (b) => b - floor(b);
const snap = (b, hold = 0.35) => floor(b) + ease(frac(b) / hold); // basamak: hızlı geç, bekle
const S2 = ['L', 'R'], sg = { L: 1, R: -1 };

// ---------------------------------------------------------------------------------------------
// KARE: x,y,z kalça merkezi; turn + (px,pz) tüm dans düzlemini çevirir/taşır; foot.* ayak hedefleri (lift: tabanın yerden yüksekliği).
export function newFrame() {
  const F = { arm: { L: [0, 0, 0], R: [0, 0, 0] }, hand: { L: [0, 0, 0], R: [0, 0, 0] }, bend: { L: 0, R: 0 }, chest: [0, 0, 0], head: [0, 0, 0],
    foot: { L: {}, R: {} }, x: 0, y: 0, z: 0, px: 0, pz: 0, turn: 0, yaw: 0, pitch: 0, roll: 0 };
  return resetFrame(F);
}
export function resetFrame(F) {
  F.x = 0; F.y = 0.91; F.z = 0; F.px = F.pz = F.turn = F.yaw = F.pitch = F.roll = 0;
  F.chest.fill(0); F.head.fill(0);
  for (const s of S2) {
    const k = sg[s]; F.arm[s][0] = -0.12; F.arm[s][1] = 0; F.arm[s][2] = 0.24 * k; F.bend[s] = 0.45; F.hand[s].fill(0);
    const f = F.foot[s]; f.x = 0.13 * k; f.z = 0; f.lift = 0; f.yaw = 0.22 * k; f.pitch = 0; f.free = 0;
  }
  return F;
}
const SCALARS = ['x', 'y', 'z', 'px', 'pz', 'yaw', 'pitch', 'roll'], FOOT = ['x', 'z', 'lift', 'yaw', 'pitch', 'free'];
// A -> B karışımı. steps: ayaklar sırayla ve hafif kalkarak yer değiştirir (kaymaz, adım atar).
export function blendFrames(A, B, w, out, steps = true) {
  for (const k of SCALARS) out[k] = lerp(A[k], B[k], w);
  out.turn = A.turn + wrap(B.turn - A.turn) * w;
  for (let i = 0; i < 3; i++) {
    out.chest[i] = lerp(A.chest[i], B.chest[i], w); out.head[i] = lerp(A.head[i], B.head[i], w);
    for (const s of S2) { out.arm[s][i] = lerp(A.arm[s][i], B.arm[s][i], w); out.hand[s][i] = lerp(A.hand[s][i], B.hand[s][i], w); }
  }
  for (const s of S2) {
    out.bend[s] = lerp(A.bend[s], B.bend[s], w);
    const a = A.foot[s], b = B.foot[s], o = out.foot[s], wf = steps ? ease(s === 'L' ? w * 1.7 : w * 1.7 - 0.7) : w;
    const far = min(1, (abs(a.x - b.x) + abs(a.z - b.z)) / 0.12 + abs(wrap(A.turn - B.turn)));
    for (const k of FOOT) o[k] = lerp(a[k], b[k], wf);
    if (steps) o.lift += 0.055 * far * sin(PI * wf) ** 2;
  }
  return out;
}
function mirrorFrame(F) {
  F.x = -F.x; F.px = -F.px; F.turn = -F.turn; F.yaw = -F.yaw; F.roll = -F.roll;
  for (const a of [F.chest, F.head]) { a[1] = -a[1]; a[2] = -a[2]; }
  for (const g of [F.arm, F.hand]) { const t = g.L; g.L = g.R; g.R = t; for (const s of S2) { g[s][1] = -g[s][1]; g[s][2] = -g[s][2]; } }
  let t = F.bend.L; F.bend.L = F.bend.R; F.bend.R = t;
  t = F.foot.L; F.foot.L = F.foot.R; F.foot.R = t;
  for (const s of S2) { F.foot[s].x = -F.foot[s].x; F.foot[s].yaw = -F.foot[s].yaw; }
  return F;
}

// ---------------------------------------------------------------------------------------------
// İki kemikli ters kinematik, kapalı biçim. q = Rx(a)·Ry(b)·Rz(c); b (burulma) seçilir, a ve c bulunur.
const _ik = { a: 0, b: 0, c: 0, k: 0 };
function twoBone(dx, dy, dz, L1, L2, dir, twist, center, kMin, kMax, cMin, cMax) {
  const d2 = dx * dx + dy * dy + dz * dz;
  const k = clamp(Math.acos(clamp((d2 - L1 * L1 - L2 * L2) / (2 * L1 * L2), -1, 1)), kMin, kMax);
  const wy = -(L1 + L2 * cos(k)), wz = -dir * L2 * sin(k);
  const cb = cos(twist), sb = sin(twist);
  const c = clamp(Math.asin(clamp((wz * sb - dx) / (wy * cb), -0.995, 0.995)), cMin, cMax); // sınır burada: a, gerçek c'ye göre bulunsun
  const y1 = wy * cos(c), x1 = -wy * sin(c), z1 = -sb * x1 + cb * wz;
  let a = Math.atan2(dz, dy) - Math.atan2(z1, y1);
  a = center + wrap(a - center);
  _ik.a = a; _ik.b = twist; _ik.c = c; _ik.k = k;
  return _ik;
}
const A1 = 0.28, A2 = 0.26, T1 = 0.40, T2 = 0.38;

// Eli (bileği) gövde uzayında bir noktaya götürür: x sola, y yukarı, z öne; gövde merkezine göre metre.
// flare: dirseğin yana açıklığı (rad). Burulma buna göre çözülür, sonra omuz açısı kesin olarak hesaplanır.
export function reach(F, s, x, y, z, flare = 0.25) {
  const m = sg[s], dx = (x - 0.28 * m) * m, dy = y - 0.16, d2 = dx * dx + dy * dy + z * z;
  const k = clamp(Math.acos(clamp((d2 - A1 * A1 - A2 * A2) / (2 * A1 * A2), -1, 1)), 0.05, 2.35);
  const X1 = (A1 + A2 * cos(k)) * sin(flare), wz = A2 * sin(k), R = sqrt(X1 * X1 + wz * wz);
  // yumuşak doyum: menzil sınırında türev patlamasın (kesinliği aşağıdaki omuz çözümü sağlar)
  const twist = clamp(Math.atan2(wz, X1) - Math.acos(0.9 * Math.tanh(dx / R / 0.9)), -1.15, 1.15);
  const r = twoBone(dx * m, dy, z, A1, A2, -1, twist * m, -1, 0.05, 2.35, m > 0 ? -0.39 : -1.5, m > 0 ? 1.5 : 0.39);
  F.arm[s][0] = r.a; F.arm[s][1] = r.b; F.arm[s][2] = r.c; F.bend[s] = r.k;
}

const _e = new Euler(), _q = new Quaternion(), _q2 = new Quaternion(), _q3 = new Quaternion(), _v = new Vector3(), _h = new Vector3(), _t = new Vector3();
const X = new Vector3(1, 0, 0), Y = new Vector3(0, 1, 0);
const tf = makeTransforms(), lim = {};
for (const n of PART_NAMES) if (SKELETON[n].joint) lim[n] = SKELETON[n].joint;
const EPS = 1e-4;
function setJoint(out, n, x, y, z) {
  const j = lim[n];
  if (j.type === 'hinge') out.joints[n].setFromAxisAngle(X, clamp(x, j.min.x + EPS, j.max.x - EPS));
  else out.joints[n].setFromEuler(_e.set(clamp(x, j.min.x + EPS, j.max.x - EPS), clamp(y, j.min.y + EPS, j.max.y - EPS), clamp(z, j.min.z + EPS, j.max.z - EPS), 'XYZ'));
}
const hipLocal = { L: SKELETON.thighL.pivot.clone().sub(SKELETON.pelvis.center), R: SKELETON.thighR.pivot.clone().sub(SKELETON.pelvis.center) };
const smin = (a, b, k) => { const h = clamp(0.5 + 0.5 * (b - a) / k, 0, 1); return lerp(b, a, h) - k * h * (1 - h); };

function ankleTarget(F, s, out) {
  const f = F.foot[s], p = f.pitch, yaw = F.turn + f.yaw, sp = sin(p), cp = cos(p);
  // topuk ya da parmak ucu yerde kalacak biçimde bilek yüksekliği ve ileri kayması
  const up = p > 0 ? 0.10 * cp + 0.18 * sp : 0.10 * cp - 0.08 * sp, fwd = p > 0 ? 0.18 - (0.18 * cp - 0.10 * sp) : -0.08 + (0.10 * sp + 0.08 * cp);
  const ct = cos(F.turn), st = sin(F.turn);
  return out.set(f.x * ct + f.z * st + F.px + sin(yaw) * fwd, f.lift + up, -f.x * st + f.z * ct + F.pz + cos(yaw) * fwd);
}
export function lowestPoint(t) {
  let lo = Infinity;
  for (const n of PART_NAMES) {
    const h = SKELETON[n].half, q = t[n].quat;
    // döndürülmüş kutunun en alçak köşesi: |R satır 2| · yarı ölçü
    const ry = 2 * (q.x * q.y + q.w * q.z), rx = 1 - 2 * (q.x * q.x + q.z * q.z), rz = 2 * (q.y * q.z - q.w * q.x);
    lo = min(lo, t[n].pos.y - abs(ry) * h.x - abs(rx) * h.y - abs(rz) * h.z);
  }
  return lo;
}

// KARE -> poz. Ayaklar hedefte kalır, sınırlar kesindir, hiçbir parça zeminin altına inmez.
export function solveFrame(F, out = restPose(), { floor: ground = 0.002, reachLimit = true } = {}) {
  const yaw = F.turn + F.yaw, ct = cos(F.turn), st = sin(F.turn), pos = out.root.pos, quat = out.root.quat;
  quat.setFromAxisAngle(Y, yaw).multiply(_q.setFromAxisAngle(X, F.pitch)).multiply(_q.setFromEuler(_e.set(0, 0, F.roll)));
  pos.set(F.x * ct + F.z * st + F.px, F.y, -F.x * st + F.z * ct + F.pz);
  setJoint(out, 'chest', ...F.chest); setJoint(out, 'head', ...F.head);
  for (const s of S2) { setJoint(out, 'upperArm' + s, ...F.arm[s]); setJoint(out, 'foreArm' + s, -F.bend[s], 0, 0); setJoint(out, 'hand' + s, ...F.hand[s]); }
  if (reachLimit) for (const s of S2) { // basan ayak yere yetişsin: kalça gerekiyorsa alçalır
    ankleTarget(F, s, _t); _h.copy(hipLocal[s]).applyQuaternion(quat);
    const hx = pos.x + _h.x - _t.x, hz = pos.z + _h.z - _t.z, R = 0.768;
    const top = _t.y + sqrt(max(0.02, R * R - hx * hx - hz * hz)) - _h.y + 1.2 * clamp(F.foot[s].lift / 0.22, 0, 1);
    pos.y = smin(pos.y, top, 0.02);
  }
  for (let pass = 0; pass < 3; pass++) {
    for (const s of S2) {
      const f = F.foot[s]; ankleTarget(F, s, _t);
      _h.copy(hipLocal[s]).applyQuaternion(quat).add(pos);
      _t.sub(_h).applyQuaternion(_q.copy(quat).conjugate());
      const r = twoBone(_t.x, _t.y, _t.z, T1, T2, 1, clamp(wrap(f.yaw - F.yaw), -0.48, 0.48), -0.8, 0.03, 2.38, s === 'L' ? -0.29 : -0.89, s === 'L' ? 0.89 : 0.29);
      setJoint(out, 'thigh' + s, r.a, r.b, r.c); setJoint(out, 'shin' + s, r.k, 0, 0);
      // ayak yönü: istenen dünya yönelimi, serbestse baldıra uyar
      _q.copy(quat).multiply(out.joints['thigh' + s]).multiply(out.joints['shin' + s]).conjugate();
      _q2.setFromAxisAngle(Y, F.turn + f.yaw).multiply(_q3.setFromAxisAngle(X, f.pitch)); _q.multiply(_q2);
      if (f.free > 0) _q.slerp(_q2.setFromAxisAngle(X, clamp(f.pitch, -0.5, 0.7)), clamp(f.free, 0, 1));
      _e.setFromQuaternion(_q, 'XYZ'); setJoint(out, 'foot' + s, _e.x, _e.y, _e.z);
    }
    if (ground === null) break;
    const lo = lowestPoint(solvePose(out, tf));
    if (lo >= ground) break;
    pos.y += ground - lo + 1e-5;
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// HAREKETLER. b: hareketin başından beri vuruş (len'i aşabilir: geçişte bir vuruş daha sürer), A: genlik, v: 3 tohumlu sayı.
// Hepsi ayakta başlar ve ayakta biter. Adlar bu oyuna özgüdür.
const both = (fn) => { for (const s of S2) fn(s, sg[s]); };

export const MOVES = [
  { id: 'omuz', label: 'Omuz Motoru', len: 8, make(F, b, A, v) {
    const w = sin(PI * b), w2 = sin(PI * b + 0.8);
    F.x = 0.055 * A * w; F.y = 0.885 - 0.045 * A * dip(b); F.roll = 0.05 * A * w;
    F.chest[1] = 0.34 * A * w2; F.chest[2] = -0.20 * A * w; F.chest[0] = 0.08 + 0.07 * dip(b);
    F.head[2] = 0.18 * A * w; F.head[1] = -0.30 * A * w2; F.head[0] = 0.14 * dip(b);
    both((s, k) => { F.arm[s][0] = -0.62 - 0.42 * A * sin(PI * b + (k > 0 ? 0 : PI)); F.arm[s][2] = (0.36 + 0.10 * v[0]) * k; F.bend[s] = 1.75 + 0.30 * sin(TAU * b + k); });
  } },
  { id: 'kazan', label: 'Kazan Kaynatan', len: 8, make(F, b, A, v) {
    const p = PI * b * (v[0] > 0.5 ? 1 : -1), r = 0.085 * A;
    F.x = 0.065 * A * cos(p); F.z = 0.045 * A * sin(p); F.y = 0.86 - 0.03 * dip(b); F.pitch = 0.10 - 0.07 * sin(p); F.roll = -0.08 * A * cos(p);
    F.chest[0] = 0.16; F.chest[1] = 0.18 * A * cos(p); F.chest[2] = 0.10 * cos(p); F.head[0] = 0.10 + 0.08 * sin(p); F.head[1] = 0.25 * cos(p);
    both((s, k) => { F.foot[s].x = 0.19 * k; F.foot[s].yaw = 0.34 * k; reach(F, s, 0.115 * k + r * cos(p), -0.02 + (k > 0 ? 0.045 : -0.045), 0.33 + 0.07 * A * sin(p), 0.30); });
  } },
  { id: 'dev', label: 'Dev Adımı', len: 8, make(F, b, A) {
    const L = hump(frac(b / 2) * 2, 0, 1.02), R = hump(frac(b / 2) * 2, 1, 2.02), hit = dip(b) ** 3;
    F.x = -0.075 * (L - R); F.y = 0.90 - 0.075 * A * hit + 0.02 * (L + R); F.roll = 0.05 * (L - R); F.chest[0] = 0.10 + 0.14 * hit; F.chest[2] = 0.13 * A * (L - R); F.head[0] = 0.20 * hit;
    const up = { L, R };
    both((s, k) => {
      const f = F.foot[s], o = up[s === 'L' ? 'R' : 'L']; f.x = 0.17 * k; f.lift = 0.33 * A * up[s]; f.z = 0.10 * up[s]; f.pitch = 0.25 * up[s]; f.yaw = 0.32 * k;
      F.arm[s][0] = -1.45 - 0.55 * A * o; F.arm[s][2] = (1.05 + 0.35 * o) * k; F.bend[s] = 1.75 - 0.95 * o;
    });
  } },
  { id: 'topac', label: 'Topaç', len: 4, spin: true, make(F, b, A, v) {
    const wind = hump(b, 0, 1.25), go = seg(b, 0.55, 3.35), turns = 2, up = hump(b, 0.7, 3.3), land = hump(b, 3.05, 4.4);
    F.turn = TAU * turns * go; F.y = 0.90 - 0.10 * wind - 0.05 * land + 0.02 * up; F.yaw = -0.35 * wind; F.chest[1] = -0.50 * wind + 0.22 * up; F.head[1] = 0.45 * wind;
    F.x = 0.115 * up; F.foot.L.x = 0.13 - 0.01 * up; F.foot.L.pitch = 0.30 * up;
    F.foot.R.lift = 0.33 * up; F.foot.R.x = -0.13 + 0.15 * up; F.foot.R.z = 0.04 * up; F.foot.R.pitch = 0.35 * up; F.foot.R.yaw = -0.22 - 0.2 * up;
    both((s, k) => { const o = v[0] > 0.5 ? 1 : 0; F.arm[s][0] = lerp(-0.45, o ? -2.75 : -1.25, up) - 0.4 * wind; F.arm[s][2] = lerp(0.55, o ? 0.30 : 0.10, up) * k + 0.5 * k * land * A; F.bend[s] = lerp(0.9, o ? 0.5 : 1.95, up); });
  } },
  { id: 'dalga', label: 'Kablo Dalgası', len: 8, make(F, b, A, v) {
    const f = (v[1] > 0.5 ? 1 : -1) * PI * b;
    F.y = 0.885 - 0.025 * dip(b); F.x = 0.05 * sin(f - 1.2); F.chest[2] = -0.16 * A * sin(f - 1.2); F.chest[0] = 0.05 * sin(f - 1.6); F.head[2] = 0.20 * A * sin(f - 1.5); F.head[1] = 0.45 * sin(f - 1.2);
    both((s, k) => {
      const q = k > 0 ? f : f - 2.4, o = k > 0 ? 1 : -1; // dalga soldan girer, sağdan çıkar
      F.arm[s][0] = -1.50; F.arm[s][2] = (1.42 + 0.30 * A * sin(q - o * 0.9)) * k; F.bend[s] = 0.55 + 0.50 * A * sin(q); F.hand[s][0] = -0.55 * A * sin(q + o * 0.9);
      F.foot[s].x = 0.16 * k;
    });
  } },
  { id: 'kaydirak', label: 'Buz Kaydırağı', len: 8, make(F, b, A) {
    const half = seg(b, 3.5, 4.6);
    F.turn = PI / 2 + PI * half; F.px = 0.30 * cos(TAU * clamp(b, 0, 8) / 8); F.y = 0.875 - 0.02 * dip(b); F.pitch = 0.14; F.chest[0] = 0.12 + 0.06 * sin(TAU * b); F.head[0] = -0.12 + 0.16 * dip(b); F.head[1] = -0.35 * cos(PI * half);
    both((s, k) => {
      const q = PI * b + (k > 0 ? 0 : PI), toe = max(0, -sin(q)); // düz ayak geriye kayar, öteki parmak ucunda
      F.foot[s].x = 0.095 * k; F.foot[s].yaw = 0.06 * k; F.foot[s].z = 0.155 * A * cos(q); F.foot[s].pitch = 0.62 * toe ** 1.2; F.foot[s].lift = 0.004 * toe;
      F.arm[s][0] = -0.25 + 0.60 * A * cos(q); F.arm[s][2] = 0.20 * k; F.bend[s] = 1.15 + 0.25 * cos(q);
    });
  } },
  { id: 'ziplaac', label: 'Yay Patlaması', len: 8, make(F, b, A, v) {
    const c = clamp(b, 0, 8), q = c % 4, front = floor(c / 4) % 2 === (v[0] > 0.5 ? 1 : 0);
    const crouch = hump(q, 0, 1.3), air = clamp((q - 0.92) / 1.06, 0, 1), h = 4 * air * (1 - air), land = hump(q, 1.82, 3.0), groove = seg(q, 2.6, 3.0) * (1 - seg(q, 3.6, 4));
    F.y = 0.905 - 0.24 * crouch * (1 - h) + 0.36 * A * h - 0.15 * land - 0.03 * groove * dip(q * 2); F.pitch = 0.14 * crouch * (1 - h); F.chest[0] = 0.35 * crouch * (1 - h) + 0.2 * land - 0.10 * h; F.head[0] = -0.15 * h + 0.1 * land;
    const o = ease(h * 1.25), up = hump(q, 0.45, 2.45); // kollar bacaklardan önce kalkar, sonra iner
    both((s, k) => {
      const f = F.foot[s]; f.x = (0.14 + (front ? 0.02 : 0.40) * o * A) * k; f.z = front ? 0.40 * o * k * A : 0; f.lift = h * 0.40 * A; f.pitch = 0.5 * h; f.yaw = 0.25 * k;
      F.arm[s][0] = lerp(-0.15, front ? -1.3 : -0.35, up) + 0.5 * crouch * (1 - up); F.arm[s][2] = lerp(0.3, 2.05, up) * k; F.bend[s] = lerp(0.7, 0.12, up);
      F.arm[s][0] -= 0.5 * groove * (0.5 + 0.5 * sin(TAU * q + k));
    });
  } },
  { id: 'robot', label: 'Paslı Robot', len: 8, make(F, b, A, v) {
    const ring = (x) => exp3(frac(x)) * sin(frac(x) * 26) * 0.05, p = snap(b, 0.26), q = snap(b / 2 + 0.25, 0.14), tri = (x) => { const m = ((x % 4) + 4) % 4; return m < 1 ? m : m < 3 ? 2 - m : m - 4; };
    const a = tri(p), c = tri(q * 1.0 + 1);
    F.y = 0.90 - 0.03 * abs(a); F.x = 0.045 * a; F.chest[1] = 0.42 * A * c + ring(b); F.head[1] = -0.75 * A * a + ring(b); F.head[2] = 0.12 * c; F.chest[2] = -0.08 * a;
    both((s, k) => {
      const up = clamp(0.5 + 0.5 * a * k, 0, 1); // bir kol yukarı, öteki aşağı menteşe
      F.arm[s][0] = lerp(0.70, -1.50, up) + ring(b); F.arm[s][2] = 1.38 * k; F.bend[s] = 1.55; F.hand[s][2] = 0.25 * c * k;
      F.foot[s].x = 0.14 * k; F.foot[s].pitch = 0.42 * clamp(-a * k, 0, 1); F.foot[s].yaw = 0.05 * k;
      if (v[2] > 0.6) F.arm[s][2] = (0.95 + 0.4 * up) * k;
    });
  } },
  { id: 'tavuk', label: 'Şaşkın Tavuk', len: 8, make(F, b, A) {
    const flap = 0.5 + 0.5 * sin(TAU * b * 2 - 1), peck = hump(frac(b / 4) * 4, 2.9, 3.9), L = hump(frac(b), 0, 0.5), R = hump(frac(b), 0.5, 1);
    F.y = 0.80 - 0.05 * dip(b * 2) - 0.10 * peck; F.pitch = 0.22 + 0.38 * peck; F.chest[0] = 0.12 + 0.35 * peck; F.head[0] = -0.38 + 0.30 * sin(TAU * b * 2) * (1 - peck) + 0.45 * peck; F.head[1] = 0.55 * sin(PI * b / 2) * (1 - peck);
    F.x = 0.03 * sin(TAU * b); F.roll = 0.05 * sin(TAU * b);
    both((s, k) => { F.arm[s][0] = 0.30; F.arm[s][2] = (0.55 + 0.75 * A * flap * (1 - 0.5 * peck)) * k; F.bend[s] = 2.25; const u = s === 'L' ? L : R; F.foot[s].lift = 0.09 * u; F.foot[s].z = -0.04 + 0.07 * u; F.foot[s].x = 0.15 * k; F.foot[s].yaw = 0.40 * k; });
  } },
  { id: 'gitar', label: 'Hayali Gitar', len: 8, make(F, b, A, v) {
    const st = sin(TAU * b * (v[0] > 0.5 ? 2 : 1)), big = hump(frac(b / 4) * 4, 2.6, 3.7), lean = 0.18 + 0.12 * sin(PI * b / 2);
    F.y = 0.84 - 0.04 * dip(b); F.pitch = -lean * A; F.chest[0] = -0.10; F.chest[1] = -0.22 - 0.10 * sin(PI * b); F.head[0] = 0.10 + 0.34 * dip(b); F.head[2] = 0.15 * sin(PI * b); F.z = 0.03;
    F.foot.L.x = 0.22; F.foot.L.z = 0.13; F.foot.L.yaw = 0.35; F.foot.R.x = -0.20; F.foot.R.z = -0.12; F.foot.R.yaw = -0.45; F.foot.L.pitch = 0.34 * max(0, sin(TAU * b)) ** 2;
    const slide = 0.05 * sin(PI * b * 0.5 + v[1] * 6);
    reach(F, 'L', 0.40 + slide, 0.05 + slide * 0.4, 0.30, 0.25); F.hand.L[0] = -0.5; F.hand.L[2] = -0.2;
    reach(F, 'R', -0.12, -0.13 + 0.07 * st, 0.235, 0.45);
    F.arm.R[0] = lerp(F.arm.R[0], -2.75, big); F.arm.R[1] *= 1 - big; F.arm.R[2] = lerp(F.arm.R[2], -0.45, big); F.bend.R = lerp(F.bend.R, 0.25, big);
  } },
  { id: 'pervane', label: 'Yerde Pervane', len: 8, floor: true, spin: true, make(F, b, A, v) {
    const down = seg(b, 0.1, 1.7) * (1 - seg(b, 6.1, 7.8)), turns = 3, tuck = v[0] > 0.5;
    F.turn = TAU * turns * seg(b, 0.9, 6.9); F.y = lerp(0.90, 0.205, down); F.pitch = -1.12 * down + 0.25 * (hump(b, 0, 1.2) + hump(b, 6.6, 8)); F.z = -0.10 * down;
    F.chest[0] = 0.62 * down; F.head[0] = 0.55 * down;
    const kick = sin(PI * b);
    both((s, k) => {
      const f = F.foot[s], w = ease(down * 1.4 - 0.4); f.free = w;
      f.lift = w * ((tuck ? 0.42 : 0.62) + 0.10 * A * kick * k); f.z = w * (tuck ? 0.30 : 0.40); f.x = lerp(0.14, tuck ? 0.11 : 0.27, w) * k; f.pitch = 0.4 * w;
      F.arm[s][0] = lerp(-0.2, tuck ? -0.9 : -0.25, down); F.arm[s][2] = lerp(0.3, tuck ? 0.35 : 1.25, down) * k; F.bend[s] = lerp(0.5, tuck ? 1.9 : 0.35, down);
    });
  } },
  { id: 'lastik', label: 'Lastik Diz', len: 8, make(F, b, A) {
    const o = 0.5 + 0.5 * sin(PI * b - PI / 2), sway = sin(PI * b / 2);
    F.y = 0.77 - 0.045 * dip(b); F.pitch = 0.30; F.chest[0] = 0.24; F.x = 0.05 * sway; F.head[0] = -0.34; F.head[1] = 0.3 * sway;
    both((s, k) => { const f = F.foot[s]; f.x = 0.225 * k; f.yaw = lerp(-0.42, 0.62, o) * A * k; f.pitch = 0.12 * (1 - o); reach(F, s, lerp(0.045, 0.235, o) * k, -0.235, 0.25 + 0.02 * k * (1 - o), 0.35); });
  } },
  { id: 'tavan', label: 'Tavan Boyacısı', len: 8, make(F, b, A) {
    const w = sin(PI * b), q = 0.5 + 0.5 * w;
    F.x = -0.095 * A * w; F.y = 0.885 - 0.035 * dip(b); F.roll = 0.10 * A * w; F.chest[2] = -0.24 * A * w; F.chest[1] = 0.16 * w; F.head[0] = -0.28; F.head[2] = 0.18 * w; F.head[1] = 0.35 * w;
    both((s, k) => { const u = k > 0 ? q : 1 - q; F.arm[s][0] = lerp(-1.35, -2.72, u); F.arm[s][2] = lerp(0.62, 0.22, u) * k; F.bend[s] = lerp(2.0, 0.22, u); F.hand[s][0] = 0.5 * cos(TAU * b) * u; F.foot[s].x = 0.21 * k; F.foot[s].pitch = 0.42 * u * A; F.foot[s].yaw = 0.24 * k; });
  } },
  { id: 'topuk', label: 'Topuk Çekiç', len: 8, make(F, b, A, v) {
    const L = hump(frac(b / 2) * 2, 0.05, 0.98), R = hump(frac(b / 2) * 2, 1.05, 1.98), hop = L + R;
    F.y = 0.895 - 0.05 * dip(b) + 0.02 * hop; F.x = 0.05 * (R - L); F.pitch = -0.06 * hop; F.chest[1] = 0.22 * A * (R - L); F.head[0] = 0.10 * dip(b); F.head[2] = 0.14 * (L - R);
    const u = { L, R }, hips = v[1] > 0.5;
    both((s, k) => {
      const f = F.foot[s]; f.z = 0.29 * A * u[s]; f.lift = 0.10 * sin(PI * u[s]) ** 2; f.pitch = -0.42 * u[s]; f.yaw = lerp(0.2, 0.45, u[s]) * k; f.x = 0.13 * k;
      if (hips) reach(F, s, 0.235 * k, -0.20, 0.085, 0.95); else { const c = dip(b) ** 2; reach(F, s, lerp(0.30, 0.055, c) * k, 0.03 + 0.1 * (1 - c), 0.34, 0.2); }
    });
  } },
  { id: 'kukla', label: 'İpleri Dolaşık', len: 8, make(F, b, A) {
    const p = frac(b / 4) * 4, pull = (a) => { const x = p - a; return x < 0 ? 0 : seg(x, 0, 0.32) * (1 - seg(x, 0.95, 1.5)); };
    const l = pull(0), r = pull(1.2), all = pull(2.4), L = max(l, all), R = max(r, all);
    F.y = 0.875 + 0.035 * all - 0.05 * (1 - max(L, R)); F.x = 0.05 * (r - l); F.roll = 0.10 * (l - r); F.chest[2] = 0.18 * (l - r); F.chest[0] = 0.24 * (1 - max(L, R)); F.head[0] = 0.42 * (1 - max(L, R)) - 0.15 * all; F.head[2] = 0.40 * A * (r - l) + 0.08 * sin(TAU * b);
    both((s, k) => { const u = k > 0 ? L : R, one = k > 0 ? l : r; F.arm[s][0] = lerp(0.1, 0.88, u) - 0.2 * sin(TAU * b) * u; F.arm[s][2] = lerp(0.16, 1.55, u) * k; F.bend[s] = lerp(0.12, 1.48, u); F.hand[s][0] = 0.4 * sin(TAU * b + k) * u; const f = F.foot[s]; f.lift = 0.27 * A * one; f.z = 0.12 * one; f.pitch = 0.45 * one; f.x = (0.13 + 0.05 * one) * k; });
  } },
  { id: 'havuz', label: 'Kuru Havuz', len: 8, make(F, b, A) {
    F.y = 0.83 - 0.035 * dip(b); F.pitch = 0.28; F.chest[0] = 0.30; F.chest[1] = 0.36 * A * sin(PI * b); F.head[0] = -0.45; F.head[1] = -0.5 * sin(PI * b); F.x = 0.03 * sin(PI * b);
    F.foot.L.z = 0.13; F.foot.R.z = -0.13; F.foot.R.pitch = 0.35 * max(0, sin(PI * b)); F.foot.L.pitch = 0.2 * max(0, -sin(PI * b));
    both((s, k) => { const q = PI * b + (k > 0 ? 0 : PI), back = max(0, -sin(q)); F.arm[s][0] = -1.12 - 1.52 * A * cos(q); F.arm[s][2] = (0.18 + 0.75 * back) * k; F.bend[s] = 0.25 + 1.15 * back; F.foot[s].x = 0.15 * k; });
  } },
  { id: 'davul', label: 'Hayalet Davul', len: 8, make(F, b, A) {
    const p = frac(b / 4) * 4, crash = hump(p, 2.75, 4.0), tom = seg(p, 0.5, 2.5) * (1 - seg(p, 2.8, 3.95));
    F.y = 0.82 - 0.05 * dip(b) + 0.05 * crash; F.pitch = 0.08 - 0.14 * crash; F.chest[0] = 0.20 - 0.30 * crash; F.chest[1] = lerp(0.30, -0.30, tom); F.head[0] = 0.30 * dip(b) - 0.25 * crash; F.head[2] = 0.12 * sin(TAU * b);
    both((s, k) => { const h = 0.5 + 0.5 * sin(TAU * b * 2 + (k > 0 ? 0 : PI)); reach(F, s, (0.16 + 0.05 * h) * k, -0.10 + 0.22 * h * A, 0.36 - 0.05 * h, 0.4); F.arm[s][0] = lerp(F.arm[s][0], -2.65, crash); F.arm[s][1] *= 1 - crash; F.arm[s][2] = lerp(F.arm[s][2], 0.62 * k, crash); F.bend[s] = lerp(F.bend[s], 0.2, crash); F.hand[s][0] = 0.5 * (h - 0.5); F.foot[s].x = 0.24 * k; F.foot[s].yaw = 0.42 * k; F.foot[s].pitch = (k < 0 ? -0.22 : -0.12) * (0.5 - 0.5 * cos(TAU * b)); });
  } },
  { id: 'yengec', label: 'Kabuklu Kaçış', len: 8, make(F, b, A) {
    const q = clamp(b, 0, 8) * PI / 4, mv = sin(q * 2), L = hump(frac(b), 0, 0.52), R = hump(frac(b), 0.48, 1), pin = 0.5 + 0.5 * sin(TAU * b * 2);
    F.px = 0.24 * sin(q) * A; F.y = 0.70 - 0.035 * dip(b * 2); F.pitch = 0.16; F.chest[0] = 0.08; F.roll = 0.07 * mv; F.head[1] = 0.55 * cos(q); F.head[2] = 0.15 * sin(TAU * b); F.head[0] = -0.12;
    both((s, k) => { const u = k > 0 ? L : R; const f = F.foot[s]; f.x = 0.29 * k + 0.02 * cos(q); f.lift = 0.08 * u; f.yaw = 0.60 * k; F.arm[s][0] = -1.38; F.arm[s][2] = (1.18 + 0.12 * sin(TAU * b)) * k; F.bend[s] = 1.45 + 0.55 * pin * A; F.hand[s][2] = -0.45 * pin * k; });
  } },
  { id: 'sarkac', label: 'Bozuk Sarkaç', len: 8, make(F, b, A) {
    const w = sin(PI * b - PI / 2), L = ease(clamp(w * 1.5, 0, 1)), R = ease(clamp(-w * 1.5, 0, 1));
    F.x = -0.085 * w; F.y = 0.905 - 0.05 * dip(b + 0.5) + 0.03 * (L + R); F.roll = 0.16 * A * w; F.chest[2] = 0.10 * A * w; F.head[2] = -0.28 * w; F.head[0] = 0.08;
    const u = { L, R };
    both((s, k) => { const f = F.foot[s]; f.x = (0.06 + 0.42 * A * u[s]) * k; f.lift = 0.17 * A * u[s]; f.yaw = 0.18 * k; f.pitch = 0.3 * u[s]; F.arm[s][0] = -0.30; F.arm[s][2] = (0.55 + 0.95 * (k > 0 ? R : L) + 0.25 * u[s]) * k; F.bend[s] = 0.45; F.hand[s][2] = -0.3 * k * w; });
  } },
  { id: 'jole', label: 'Titrek Jöle', len: 4, make(F, b, A) {
    const f = sin(TAU * b * 2), g = cos(TAU * b * 2), up = 0.5 + 0.5 * sin(PI * b / 2 - 0.6);
    F.y = lerp(0.76, 0.89, up); F.yaw = 0.20 * A * f; F.x = 0.028 * g; F.roll = 0.05 * f; F.chest[1] = -0.34 * A * f; F.chest[0] = lerp(0.25, 0.02, up); F.head[1] = 0.22 * f; F.head[0] = -0.1; F.head[2] = 0.12 * g;
    both((s, k) => { F.foot[s].x = 0.19 * k; F.foot[s].yaw = 0.30 * k; F.arm[s][0] = lerp(-0.7, -2.45, up) + 0.10 * f * k; F.arm[s][2] = (0.55 + 0.10 * g) * k; F.bend[s] = 0.85 + 0.22 * f * k; F.hand[s][2] = 0.4 * g; });
  } },
  { id: 'selam', label: 'Taçlı Reverans', len: 8, make(F, b, A) {
    const bow = seg(b, 0.2, 1.2) * (1 - seg(b, 2.3, 3.2)), air = clamp((b - 3.35) / 1.0, 0, 1), h = 4 * air * (1 - air), pose = seg(b, 3.4, 4.1) * (1 - seg(b, 7.3, 8)), land = hump(b, 4.2, 5.2), c = dip(b) * pose;
    F.y = 0.90 - 0.07 * bow - 0.06 * hump(b, 2.8, 3.6) + 0.27 * A * h - 0.09 * land - 0.03 * c; F.pitch = 0.48 * bow - 0.05 * pose; F.chest[0] = 0.62 * bow - 0.16 * pose; F.head[0] = 0.30 * bow - 0.25 * pose + 0.16 * c; F.head[2] = 0.2 * sin(PI * b) * pose;
    F.foot.R.z = -0.17 * bow; F.foot.L.z = 0.08 * bow; F.foot.R.pitch = 0.36 * bow; F.chest[1] = 0.18 * sin(PI * b) * pose;
    both((s, k) => { const f = F.foot[s]; f.lift = 0.25 * h * A; f.x = (0.13 + 0.08 * pose) * k; f.pitch += 0.4 * h; F.arm[s][0] = -0.2 + 0.85 * bow * (k > 0 ? 1 : 0) - 1.1 * bow * (k < 0 ? 1 : 0) - 2.25 * pose; F.arm[s][2] = lerp(0.3, 0.62, pose) * k + 0.25 * bow * k; F.bend[s] = lerp(0.4, 0.18, pose) + (k < 0 ? 1.35 * bow : 0) + 0.35 * c; });
  } },
];
function exp3(x) { return Math.exp(-5.5 * x); }
const byId = Object.fromEntries(MOVES.map((m) => [m.id, m]));

// ---------------------------------------------------------------------------------------------
const ADJ = ['Çılgın', 'Altın', 'Kudretli', 'Kaygan', 'Elektrikli', 'Utanmaz', 'Şımarık', 'Yenilmez', 'Kozmik', 'Tehlikeli', 'Tatlı', 'Zıpır', 'Gıcık', 'Efsane'];
const NOUN = ['Fırtına', 'Şenlik', 'Sarsıntı', 'Panayır', 'Gösteri', 'Kutlama', 'Volkan', 'Karnaval', 'Deprem', 'Zafer', 'Parıltı', 'Tufan'];

// favorite: oyuncunun seçtiği ana hareket; dansı o açar ve araya bir kez daha girer.
export function createDance(seed, favorite = null) {
  const rng = makeRng((seed >>> 0) ^ 0x51ed270b);
  const bpm = rng.int(112, 130);
  // Dizi: gösterişli hareketler (dönüş, yer, sıçrama) serpiştirilir, aynı hareket art arda gelmez, sonunda reverans.
  const flashy = rng.shuffle(['topac', 'pervane', 'ziplaac']), calm = rng.shuffle(MOVES.map((m) => m.id).filter((id) => !flashy.includes(id) && id !== 'selam'));
  const order = [];
  for (let i = 0, f = 0; i < 9; i++) { order.push(calm[i]); if (i % 3 === 2) order.push(flashy[f++]); }
  const main = byId[favorite];
  if (main) { const k = order.indexOf(favorite); if (k >= 0) order.splice(k, 1); order.unshift(favorite); order.splice(4, 0, favorite); }
  order.push('selam');
  const list = []; let at = 0;
  for (const id of order) {
    const m = byId[id], twice = m.len === 4 && !m.spin;
    const len = twice ? 8 : m.len;
    list.push({ m, at, len, mirror: rng.chance(0.5), amp: rng.range(0.84, 1.08), v: [rng.next(), rng.next(), rng.next()] });
    at += len;
  }
  const total = at, style = { bob: rng.range(0.02, 0.10), tilt: rng.range(-0.05, 0.05), lag: rng.range(0, 0.5) };
  const A = newFrame(), B = newFrame(), C = newFrame(), idle = newFrame();
  const run = (s, b, F) => { resetFrame(F); s.m.make(F, b, s.amp, s.v); F.head[0] += style.bob * dip(b + style.lag); F.chest[2] += style.tilt * sin(PI * b); return s.mirror ? mirrorFrame(F) : F; };
  const locate = (beat) => { const loop = floor(beat / total), x = beat - loop * total; let i = list.length - 1; while (i > 0 && list[i].at > x) i--; return { i, b: x - list[i].at, first: loop === 0 && i === 0 }; };
  const beatAt = (t) => max(0, Number.isFinite(t) ? t : 0) * bpm / 60;
  const last = (main || byId[order[order.length - 3]]).label;
  return {
    name: `${rng.pick(ADJ)} ${last.split(' ').pop()} ${rng.pick(NOUN)}`.replace(/\s+/g, ' '),
    bpm, beats: total,
    moveAt(t) { return list[locate(beatAt(t)).i].m.label; },
    poseAt(t, outPose = restPose()) {
      const { i, b, first } = locate(beatAt(t)), cur = run(list[i], b, B);
      if (b < 1) {
        const p = list[(i + list.length - 1) % list.length];
        return solveFrame(blendFrames(first ? resetFrame(idle) : run(p, p.len + b, A), cur, ease(b), C), outPose);
      }
      return solveFrame(cur, outPose);
    },
  };
}
