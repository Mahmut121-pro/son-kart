// SON KART - aktif ragdoll. 15 parça, Rapier eklemleri, kas motorları ve basit bir "beyin".
// Her şey simülasyonun YEREL uzayında çalışır (zemin y=0, karakter +Z'ye bakar, solu +X).
//
// Kaslar: bilye eklemin 1. çerçevesi her adımda hedef yerel dönüşe çevrilir, motor hedefi hep 0 kalır.
// Motorlar çözücünün içinde örtük (implicit) çözülür; bu yüzden 0,6 kg'lık el bile titremez, momentum korunur.
// Yumuşak eklem sınırı: açı (Euler XYZ) sınırı aşınca hedef, sınıra kırpılmış dönüş olur ve sertlik artar.
import { Vector3, Quaternion, Euler } from 'three';
import { SKELETON, PART_NAMES, descendants } from './skeleton.js';

export const DT = 1 / 60;
export const G_BODY = 1, G_PROP = 2, G_FLOOR = 4, G_GHOST = 8;
export const groups = (member, filter) => ((member << 16) | filter) >>> 0;
export const TOTAL_MASS = PART_NAMES.reduce((a, n) => a + SKELETON[n].mass, 0);

const UP = new Vector3(0, 1, 0);
const ARM1 = 0.28, ARM2 = 0.32; // omuz-dirsek, dirsek-el merkezi
const TAU = Math.PI * 2;

// Kas (k: Nm/rad, c: Nms/rad), sınır sertliği ve gevşek haldeki sürtünme
const GAINS = {
  chest: { k: 520, c: 42, lk: 900, lc: 55, fr: 5.0 },
  head: { k: 90, c: 7, lk: 170, lc: 9, fr: 1.0 },
  upperArm: { k: 95, c: 8, lk: 170, lc: 11, fr: 0.9 },
  foreArm: { k: 55, c: 4.5, lk: 0, lc: 0, fr: 0.45 },
  hand: { k: 9, c: 0.7, lk: 16, lc: 1.0, fr: 0.12 },
  thigh: { k: 380, c: 30, lk: 520, lc: 32, fr: 2.6 },
  shin: { k: 260, c: 20, lk: 0, lc: 0, fr: 1.6 },
  foot: { k: 60, c: 5, lk: 90, lc: 6, fr: 0.5 },
};
const gainOf = (n) => GAINS[n.replace(/[LR]$/, '')];
const LIMBS = PART_NAMES.filter((n) => n !== 'pelvis');

const _q1 = new Quaternion(), _q2 = new Quaternion(), _q3 = new Quaternion();
const _v1 = new Vector3(), _v2 = new Vector3(), _v3 = new Vector3(), _v4 = new Vector3(), _v5 = new Vector3();
const _e = new Euler();
const ZERO = { x: 0, y: 0, z: 0 };
const STANDING = new Set(['stand', 'stagger', 'scared']), PROPPED = new Set(['stiff', 'shock', 'dangle']); // ikinciler ancak dengesi varsa ayakta tutulur

const wrap = (a) => { while (a > Math.PI) a -= TAU; while (a < -Math.PI) a += TAU; return a; };
// Açıyı [lo,hi] aralığına, çember üzerinde en yakın uca kırpar
function clampAngle(a, lo, hi) {
  if (a >= lo && a <= hi) return a;
  return Math.abs(wrap(a - lo)) < Math.abs(wrap(a - hi)) ? lo : hi;
}
export function clampJoint(name, q, out) {
  const j = SKELETON[name].joint;
  _e.setFromQuaternion(q, 'XYZ');
  const x = clampAngle(_e.x, j.min.x, j.max.x), y = clampAngle(_e.y, j.min.y, j.max.y), z = clampAngle(_e.z, j.min.z, j.max.z);
  const inside = x === _e.x && y === _e.y && z === _e.z;
  out.setFromEuler(_e.set(x, y, z, 'XYZ'));
  return inside;
}

export class Ragdoll {
  constructor(R, world, { rng, strength = 1 }) {
    this.R = R; this.world = world; this.rng = rng;
    this.strength = strength; // oyuncunun kas gücü (plan)
    this.life = 1;            // 1 canlı .. 0 gevşek
    this.balance = 1;         // 1 ayakta .. 0 düşer
    this.time = 0;
    this.body = {}; this.collider = {}; this.joint = {};
    this.pos = {}; this.quat = {}; this.prevPos = {}; this.prevQuat = {}; this.vel = {};
    this.severed = new Set(); this.removed = new Set(); this.wounds = [];
    this.want = {}; this.goal = {}; this.gain = {}; this.hinge = {};
    this.lastTouch = 0; this.lastFloor = 0; this.ownerOf = new Map();
    this.force = null;        // betiklerin zorladığı davranış
    this.look = null;         // Vector3 | () => Vector3
    this.walk = null;         // kaçarken istenen yatay hız (Vector3)
    this.reach = { L: null, R: null };
    this.torn = [];           // bu adımda gerilmeden kopan parçalar
    this.tough = 1;           // eklem kopma direnci
    this.shapeScale = {};
    this._stretch = {}; this._state = {}; this._over = {};
    this._build();
    this._initBrain();
  }

  _build() {
    const { R, world } = this;
    // 0.21'de spherical() çalışma anında Generic sarmalayıcı döndürür; eksen başına motor yöntemlerini sınıfından ödünç alıyoruz.
    const ballMotor = this._ballMotor = R.SphericalImpulseJoint.prototype;
    const grp = groups(G_BODY, G_BODY | G_PROP | G_FLOOR);
    for (const n of PART_NAMES) {
      const s = SKELETON[n], h = s.half;
      const big = n === 'chest' || n === 'pelvis' || n === 'head';
      const b = world.createRigidBody(R.RigidBodyDesc.dynamic().setTranslation(s.center.x, s.center.y, s.center.z)
          .setLinearDamping(0.02).setAngularDamping(0.15).setCcdEnabled(big));
      const c = world.createCollider(this._shapeDesc(n, h.x, h.y, h.z).setMass(s.mass).setFriction(0.85)
          .setRestitution(n === 'head' ? 0.18 : 0.04).setCollisionGroups(grp)
          .setActiveEvents(R.ActiveEvents.CONTACT_FORCE_EVENTS).setContactForceEventThreshold(60), b);
      this.body[n] = b; this.collider[n] = c; this.ownerOf.set(c.handle, n);
      this.pos[n] = s.center.clone(); this.quat[n] = new Quaternion();
      this.prevPos[n] = s.center.clone(); this.prevQuat[n] = new Quaternion(); this.vel[n] = new Vector3();
      if (!s.parent) continue;
      const p = SKELETON[s.parent];
      const a1 = s.pivot.clone().sub(p.center), a2 = s.pivot.clone().sub(s.center);
      const hinge = s.joint.type === 'hinge';
      const jd = hinge ? R.JointData.revolute(a1, a2, { x: 1, y: 0, z: 0 }) : R.JointData.spherical(a1, a2);
      const j = world.createImpulseJoint(jd, this.body[s.parent], b, true);
      j.setContactsEnabled(false);
      if (hinge) { j.setLimits(s.joint.min.x, s.joint.max.x); j.configureMotorModel(R.MotorModel.ForceBased); }
      else for (const ax of [3, 4, 5]) ballMotor.configureMotorModel.call(j, ax, R.MotorModel.ForceBased);
      this.joint[n] = { j, hinge, a1, a2, anchor1: a1 };
      this.want[n] = new Quaternion(); this.goal[n] = new Quaternion(); this.gain[n] = 1; this.hinge[n] = 0;
      this._stretch[n] = 0;
    }
  }

  _shapeDesc(n, hx, hy, hz) {
    const CD = this.R.ColliderDesc;
    if (n === 'head') { const r = Math.min(0.09, hx * 0.6, hy * 0.6, hz * 0.6); return CD.roundCuboid(hx - r, hy - r, hz - r, r); }
    if (n === 'chest' || n === 'pelvis') { const r = Math.min(0.05, hx * 0.5, hy * 0.5, hz * 0.5); return CD.roundCuboid(hx - r, hy - r, hz - r, r); }
    if (n.startsWith('foot')) { const r = Math.min(0.03, hx * 0.5, hy * 0.5, hz * 0.5); return CD.roundCuboid(hx - r, hy - r, hz - r, r); }
    const r = Math.min(hx, hz);
    if (hy - r < 0.004 || Math.abs(hx - hz) > 0.004) { const q = Math.min(hx, hy, hz) * 0.5; return CD.roundCuboid(hx - q, hy - q, hz - q, q); }
    return CD.capsule(hy - r, r);
  }

  // Parçayı yerel eksenlerinde ezer (çizgi film pestili): hem çarpışma şekli hem görünüm
  squash(n, sx, sy, sz) {
    if (this.removed.has(n)) return;
    const h = SKELETON[n].half, sc = this.shapeScale[n] || (this.shapeScale[n] = new Vector3(1, 1, 1));
    sc.set(sx, sy, sz);
    this.collider[n].setShape(this._shapeDesc(n, Math.max(h.x * sx, 0.012), Math.max(h.y * sy, 0.012), Math.max(h.z * sz, 0.012)).shape);
  }
  // Dünya ekseni boyunca ezme: parçanın o eksene en yakın yerel ekseni inceltilir, diğerleri yayılır
  flatten(n, axis, thin, spread, again = false) {
    _v1.copy(axis).applyQuaternion(_q1.copy(this.quat[n]).invert());
    const ax = Math.abs(_v1.x), ay = Math.abs(_v1.y), az = Math.abs(_v1.z);
    const s = this.shapeScale[n]; if (!again && s && Math.min(s.x, s.y, s.z) < 0.95) return; // bir kez ezilen parça bir daha incelmez
    if (ax >= ay && ax >= az) this.squash(n, thin, spread, spread);
    else if (ay >= az) this.squash(n, spread, thin, spread);
    else this.squash(n, spread, spread, thin);
  }

  shift(x, y, z) { // bütün gövdeyi kaydırır (sahne kurulumu)
    for (const n of PART_NAMES) {
      const p = this.pos[n];
      p.x += x;
      p.y += y;
      p.z += z;
      this.prevPos[n].copy(p);
      this.body[n].setTranslation(p, true);
    }
  }
  place(n, p) { this.pos[n].copy(p); this.prevPos[n].copy(p); this.body[n].setTranslation(p, true); } // ışınla
  // Şu anki duruşu hedef yap: 'stiff' kipiyle birlikte heykel gibi kaskatı kalır
  hold() {
    for (const n of LIMBS) {
      _q1.copy(this.quat[SKELETON[n].parent]).invert().multiply(this.quat[n]);
      if (this.joint[n].hinge) { this.hinge[n] = this.want[n].x = 2 * Math.atan2(_q1.x, _q1.w); } else { clampJoint(n, _q1, this.goal[n]); this.want[n].copy(this.goal[n]); }
      this.gain[n] = 1;
    }
  }

  _initBrain() {
    const r = this.rng;
    this.ph = Array.from({ length: 12 }, () => r.range(0, TAU));
    this.fq = Array.from({ length: 12 }, () => r.range(0.8, 1.25));
    this.stepPhase = r.range(0, TAU);
    this.act = 'kick'; this.actUntil = 0; this.actSide = r.chance(0.5) ? 'L' : 'R';
    this.side = r.chance(0.5) ? 1 : -1;
    this.panic = 0.3; this.sway = r.range(0.6, 1.4);
    this.mode = 'stand'; this.limpAt = null;
  }

  attached(n) { // gövdeye (pelvis) hâlâ bağlı mı
    for (let k = n; k; k = SKELETON[k].parent) { if (this.removed.has(k)) return false; if (this.severed.has(k)) return false; }
    return true;
  }
  // Kası çalıştıran sinir hattı: göğse bağlı olan her şey; bel kopunca bacaklar kısa süre daha kasılır
  nerve(n) {
    let k = n; while (SKELETON[k].parent && !this.severed.has(k)) k = SKELETON[k].parent;
    if (this.severed.has('chest')) return k === 'chest' ? 1 : k === 'pelvis' ? (this.time < (this.legsUntil || 0) ? 0.9 : 0) : 0;
    return k === 'pelvis' ? 1 : 0;
  }
  // aynı bağlı parça kümesi
  cluster(n) {
    let root = n;
    while (SKELETON[root].parent && !this.severed.has(root)) root = SKELETON[root].parent;
    const out = [root];
    for (const k of descendants(root)) if (k !== root && !this.severed.has(k) && out.includes(SKELETON[k].parent)) out.push(k);
    return out;
  }
  pivotWorld(n, out) { // eklemin ebeveyn tarafındaki noktası
    const p = SKELETON[n].parent;
    return out.copy(this.joint[n].a1).applyQuaternion(this.quat[p]).add(this.pos[p]);
  }
  toLocal(n, p, out) { return out.copy(p).sub(this.pos[n]).applyQuaternion(_q3.copy(this.quat[n]).invert()); }
  toWorld(n, p, out) { return out.copy(p).applyQuaternion(this.quat[n]).add(this.pos[n]); }

  cut(n) {
    if (n === 'pelvis' || this.severed.has(n) || this.removed.has(n) || !this.joint[n]) return false;
    this.world.removeImpulseJoint(this.joint[n].j, true);
    this.severed.add(n);
    if (n === 'chest') { this.balance = 0; this.legsUntil = this.time + this.rng.range(0.3, 1.3); } // bacaklar bir an kendi başına ayakta kalır
    if (n === 'head') this.balance = Math.min(this.balance, this.rng.chance(0.55) ? 0.62 : 0); // başsız tavuk gibi yürüyebilir
    if (/^(thigh|shin|foot)/.test(n)) this.balance = Math.min(this.balance, n.startsWith('foot') ? 0.55 : 0.3);
    return true;
  }
  remove(n) { // parça sahneden bilerek çıkar (yutuldu, kara deliğe gitti)
    if (this.removed.has(n)) return;
    this.removed.add(n);
    this.body[n].setEnabled(false);
  }

  impulse(n, v, at) {
    if (this.removed.has(n)) return;
    if (at) this.body[n].applyImpulseAtPoint(v, at, true); else this.body[n].applyImpulse(v, true);
  }
  // Bağlı kümeye hız ekler (tek parçaya devasa itki verip eklemi esnetmemek için)
  push(n, dv, spread = 1) {
    const list = spread >= 1 ? this.cluster(n) : [n];
    for (const k of list) {
      if (this.removed.has(k)) continue;
      const v = this.body[k].linvel();
      this.body[k].setLinvel({ x: v.x + dv.x, y: v.y + dv.y, z: v.z + dv.z }, true);
    }
  }
  setVelocity(n, v) { for (const k of this.cluster(n)) if (!this.removed.has(k)) this.body[k].setLinvel(v, true); }
  spin(n, w, amount = 1) { // kümeyi kütle merkezi etrafında katı cisim gibi döndürür
    const list = this.cluster(n), c = _v4.set(0, 0, 0); let m = 0;
    for (const k of list) { c.addScaledVector(this.pos[k], SKELETON[k].mass); m += SKELETON[k].mass; }
    c.multiplyScalar(1 / m);
    for (const k of list) {
      const b = this.body[k], v = b.linvel(), a = b.angvel();
      _v5.copy(this.pos[k]).sub(c); _v3.copy(w).cross(_v5).multiplyScalar(amount);
      b.setLinvel({ x: v.x + _v3.x, y: v.y + _v3.y, z: v.z + _v3.z }, true);
      b.setAngvel({ x: a.x + w.x * amount, y: a.y + w.y * amount, z: a.z + w.z * amount }, true);
    }
  }
  com(out) {
    let m = 0; out.set(0, 0, 0);
    for (const n of PART_NAMES) {
      if (this.removed.has(n) || !this.attached(n)) continue;
      const w = SKELETON[n].mass; out.addScaledVector(this.pos[n], w); m += w;
    }
    return m ? out.multiplyScalar(1 / m) : out.copy(this.pos.pelvis);
  }
  tilt(n = 'chest') { return Math.acos(Math.min(1, Math.max(-1, _v1.copy(UP).applyQuaternion(this.quat[n]).y))); }

  // ---- hedef poz ---------------------------------------------------------
  _set(n, x, y, z, gain = 1) {
    this.goal[n].setFromEuler(_e.set(x, y, z, 'XYZ')); this.gain[n] = gain;
    if (this.joint[n].hinge) this.hinge[n] = x;
  }
  _arm(s, x, y, z, elbow, gain = 1) {
    const k = s === 'L' ? 1 : -1;
    this._set('upperArm' + s, x, y * k, z * k, gain); this._set('foreArm' + s, -Math.max(0, elbow), 0, 0, gain); this._set('hand' + s, 0, 0, 0, gain);
  }
  _leg(s, x, z, knee, gain = 1, foot = null) {
    const k = s === 'L' ? 1 : -1;
    this._set('thigh' + s, x, 0, z * k, gain); this._set('shin' + s, Math.max(0, knee), 0, 0, gain);
    this._set('foot' + s, foot ?? Math.max(-0.5, Math.min(0.6, -(x + knee) * 0.8)), 0, 0, gain);
  }
  _ik(s, target, gain) {
    const sh = _v2.copy(SKELETON['upperArm' + s].pivot).sub(SKELETON.chest.center).applyQuaternion(this.quat.chest).add(this.pos.chest);
    const t = _v3.copy(target).sub(sh).applyQuaternion(_q1.copy(this.quat.chest).invert());
    const d = Math.min(ARM1 + ARM2 - 0.01, Math.max(0.16, t.length()));
    const ce = Math.max(-1, Math.min(1, (d * d - ARM1 * ARM1 - ARM2 * ARM2) / (2 * ARM1 * ARM2))), e = Math.acos(ce);
    _v1.set(0, -ARM1 - ARM2 * ce, ARM2 * Math.sin(e)).normalize();
    this.goal['upperArm' + s].setFromUnitVectors(_v1, t.normalize()); this.gain['upperArm' + s] = gain;
    this._set('foreArm' + s, -Math.min(2.35, e), 0, 0, gain); this._set('hand' + s, 0, 0, 0, gain);
  }
  _lookAt(gain) {
    const tgt = typeof this.look === 'function' ? this.look() : this.look;
    if (!tgt) return false;
    const d = _v1.copy(tgt).sub(this.pos.head).applyQuaternion(_q1.copy(this.quat.chest).invert());
    if (d.lengthSq() < 0.04) return false;
    d.normalize();
    const yaw = Math.max(-1.1, Math.min(1.1, Math.atan2(d.x, d.z)));
    const pitch = Math.max(-0.75, Math.min(0.6, -Math.asin(Math.max(-1, Math.min(1, d.y)))));
    this._set('head', pitch, yaw, 0, gain);
    return true;
  }

  _nextAct() {
    const r = this.rng, hurt = this.wounds.length > 0;
    const pool = ['kick', 'kick', 'pushup', 'pushup', 'curl', 'crawl', 'roll', 'reachUp', 'thrash'];
    if (hurt) pool.push('clutch', 'clutch', 'clutch');
    let a; do a = r.pick(pool); while (a === this.act);
    this.act = a; this.actSide = r.chance(0.5) ? 'L' : 'R'; this.actUntil = this.time + r.range(0.55, 1.35);
    this.side = r.chance(0.5) ? 1 : -1;
  }

  _pickMode() {
    if (this.force) return this.force;
    if (this.life < 0.03) return 'limp';
    const cutWaist = this.severed.has('chest'), p = this.pos[cutWaist ? 'chest' : 'pelvis'], air = this.time - this.lastTouch;
    const upright = this.tilt('pelvis') < 0.95 && p.y > 0.55 && !this.severed.has('chest');
    if (this.balance > 0.22 && upright && air < 0.25) {
      const v = Math.hypot(this.vel.pelvis.x, this.vel.pelvis.z);
      return v > 0.45 || this.balance < 0.75 ? 'stagger' : (this.panic > 0.55 ? 'scared' : 'stand');
    }
    if (air > 0.18) return 'air';
    if (p.y > 0.42 && this.vel.pelvis.y < -0.3) return 'brace';
    return 'writhe';
  }

  _think(dt) {
    const t = this.time, ph = this.ph, fq = this.fq, S = Math.sin, C = Math.cos;
    const mode = this.mode = this._pickMode();
    const tr = this.panic * 0.09; // titreme
    const n1 = S(t * 31 * fq[0] + ph[0]) * tr, n2 = S(t * 37 * fq[1] + ph[1]) * tr;
    let tone = 1;
    if (mode === 'stand') {
      const b = S(t * 2.1 * fq[2] + ph[2]) * 0.03 * this.sway;
      this._set('chest', 0.03 + b, S(t * 0.9 + ph[3]) * 0.06, b * 0.6);
      this._set('head', 0.02 - b, S(t * 0.7 * fq[3] + ph[4]) * 0.35, 0);
      this._arm('L', 0.06 + b, 0, 0.16, 0.35); this._arm('R', 0.06 - b, 0, 0.16, 0.35);
      this._leg('L', -0.1, 0.05, 0.2); this._leg('R', -0.1, 0.05, 0.2);
    } else if (mode === 'scared') {
      const b = S(t * 6 * fq[2] + ph[2]) * 0.04;
      this._set('chest', -0.1 + n1, n2 + this.side * 0.15, b);
      this._set('head', -0.15 + n2, n1, 0);
      if (this.sway > 1) { this._arm('L', -1.9 + n1, 0.3, 0.5, 1.9 + n2); this._arm('R', -1.9 + n2, 0.3, 0.5, 1.9 + n1); } // yüzünü koru
      else { this._arm('L', -2.5 + n1, 0, 0.7 + b, 0.7); this._arm('R', -2.5 + n2, 0, 0.7 - b, 0.7); } // eller havaya
      this._leg('L', -0.35 + n1, 0.12, 0.6 + n2); this._leg('R', -0.35 + n2, 0.12, 0.6 + n1);
    } else if (mode === 'stagger') {
      // hıza göre adımlar: gövde yerel uzayında hareket yönü
      const v = _v2.copy(this.vel.pelvis).setY(0), sp = v.length();
      _q2.copy(this.quat.pelvis).invert(); v.applyQuaternion(_q2);
      this.stepPhase += (1.4 + Math.min(sp, 4) * 0.95) * TAU * dt;
      const fx = sp > 0.05 ? v.z / sp : 0, sx = sp > 0.05 ? v.x / sp : 0, amp = Math.min(0.85, 0.18 + sp * 0.28);
      for (const s of ['L', 'R']) {
        const a = this.stepPhase + (s === 'L' ? 0 : Math.PI), k = s === 'L' ? 1 : -1;
        this._leg(s, -0.12 - fx * amp * S(a), k * sx * amp * 0.8 * S(a) + 0.06, 0.2 + (0.35 + amp) * Math.max(0, C(a)) * 1.1);
      }
      const drunk = (1 - this.balance) * 0.45;
      this._set('chest', 0.08 - fx * 0.22 + S(t * 3.1 * fq[4] + ph[5]) * drunk, S(t * 2.2 + ph[6]) * 0.25, -sx * 0.2 + S(t * 2.6 * fq[5] + ph[7]) * drunk);
      this._set('head', S(t * 2.7 + ph[8]) * 0.35, S(t * 2.1 + ph[9]) * 0.4, S(t * 3.3 + ph[10]) * 0.35, 0.6);
      // kollarla değirmen çevirme
      const w = t * (7 + sp * 2.2) * fq[6];
      this._arm('L', -1.25 + 1.35 * C(w + ph[1]), 0, 0.95 + 0.6 * S(w + ph[1]), 0.45);
      this._arm('R', -1.25 + 1.35 * C(w * fq[7] + ph[2]), 0, 0.95 + 0.6 * S(w * fq[7] + ph[2]), 0.45);
    } else if (mode === 'air') {
      const w = t * 10.5;
      this._set('chest', -0.15 + 0.35 * S(t * 4.1 + ph[3]), 0.4 * S(t * 3.7 + ph[4]), 0.25 * S(t * 4.4 + ph[5]), 0.7);
      this._set('head', -0.2 + 0.4 * S(t * 5 + ph[6]), 0.5 * S(t * 4 + ph[7]), 0, 0.7);
      for (const s of ['L', 'R']) {
        const i = s === 'L' ? 0 : 5, a = w * fq[i] + ph[i], l = t * 9 * fq[i + 1] + ph[i + 1];
        this._arm(s, -1.4 + 1.4 * C(a), 0, 1.2 + 0.75 * S(a), 0.35 + 0.3 * S(a * 1.3), 1.15);
        this._leg(s, -0.75 + 0.85 * S(l), 0.25 + 0.2 * S(l * 0.7), 0.95 + 0.75 * C(l), 0.9);
      }
    } else if (mode === 'brace') {
      this._set('chest', 0.25, 0, 0); this._set('head', -0.5, 0, 0);
      const v = _v5.copy(this.vel.chest); v.y = 0; if (v.lengthSq() > 9) v.setLength(3);
      for (const s of ['L', 'R']) {
        const k = s === 'L' ? 0.25 : -0.25;
        _v4.set(k, 0, 0).applyQuaternion(this.quat.chest).add(this.pos.chest).addScaledVector(v, 0.18); _v4.y = 0.02;
        this._ik(s, _v4, 1.2);
        this._leg(s, -0.5, 0.15, 0.8, 0.8);
      }
    } else if (mode === 'writhe') {
      if (t > this.actUntil) this._nextAct();
      const a = this.act, sd = this.actSide, od = sd === 'L' ? 'R' : 'L', w = S(t * 8.5 * fq[8] + ph[8]), w2 = S(t * 6.3 * fq[9] + ph[9]);
      tone = 0.85;
      this._set('chest', 0.1 + 0.2 * w2, 0.25 * this.side * w, 0.2 * w, 0.8);
      this._set('head', 0.25 * w, 0.5 * w2, 0, 0.8);
      this._arm('L', -0.5 + 0.4 * w, 0, 0.6, 0.9, 0.6); this._arm('R', -0.5 - 0.4 * w, 0, 0.6, 0.9, 0.6);
      this._leg('L', -0.5 + 0.35 * w, 0.2, 0.8 + 0.4 * w2, 0.6); this._leg('R', -0.5 - 0.35 * w, 0.2, 0.8 - 0.4 * w2, 0.6);
      if (a === 'kick') {
        const l = t * 13 * fq[1];
        this._leg('L', -0.9 + 0.8 * S(l), 0.25, 1.0 + 0.9 * C(l), 0.9); this._leg('R', -0.9 - 0.8 * S(l), 0.25, 1.0 - 0.9 * C(l), 0.9);
      } else if (a === 'pushup') {
        const up = Math.min(1, (this.actUntil - t) * 2.5);
        for (const s of ['L', 'R']) {
          _v4.set(s === 'L' ? 0.3 : -0.3, 0, 0.08).applyQuaternion(this.quat.chest).add(this.pos.chest); _v4.y -= 0.2 + 0.4 * up;
          this._ik(s, _v4, 1.5);
        }
        this._set('chest', -0.45, 0, 0.15 * w); this._set('head', -0.6, 0.3 * w2, 0);
        this._leg(sd, -1.6, 0.1, 1.9, 1.1);
      } else if (a === 'curl') {
        this._set('chest', 0.95, 0, 0); this._set('head', 0.7, 0, 0);
        this._leg('L', -1.9, 0.1, 2.1); this._leg('R', -1.9, 0.1, 2.1);
        this._arm('L', -1.3, -0.4, 0.2, 1.9); this._arm('R', -1.3, -0.4, 0.2, 1.9);
      } else if (a === 'crawl') {
        const l = t * 5.5;
        this._arm('L', -2.3 + 0.7 * S(l), 0, 0.5, 0.7 + 0.7 * C(l), 1.2); this._arm('R', -2.3 - 0.7 * S(l), 0, 0.5, 0.7 - 0.7 * C(l), 1.2);
        this._leg('L', -0.6 - 0.6 * S(l), 0.4, 1.1 + 0.5 * C(l), 0.9); this._leg('R', -0.6 + 0.6 * S(l), 0.4, 1.1 - 0.5 * C(l), 0.9);
        this._set('head', -0.6, 0.2 * w, 0);
      } else if (a === 'roll') {
        const k = this.side;
        this._set('chest', 0.2, 0.6 * k, 0.4 * k, 1.1);
        this._arm(k > 0 ? 'R' : 'L', -1.4, -0.9, 0.1, 0.5, 1.1); this._leg(k > 0 ? 'R' : 'L', -1.4, -0.3, 1.2, 1.1);
      } else if (a === 'reachUp') {
        _v4.copy(this.pos.chest); _v4.y += 0.9; _v4.x += 0.12 * w; _v4.z += 0.12 * w2;
        this._ik(sd, _v4, 1.1); this._set('head', -0.4, 0.2 * w2, 0);
      } else if (a === 'thrash') {
        this._set('chest', -0.4 + 0.5 * w, 0.4 * w2, 0.4 * w, 1.1); this._set('head', 0.7 * w, 0.9 * w2, 0, 1.2);
        this._arm('L', -1.2 + 1.1 * w2, 0, 1.4 + 0.6 * w, 0.4); this._arm('R', -1.2 - 1.1 * w2, 0, 1.4 - 0.6 * w, 0.4);
      }
    } else if (mode === 'shock') { // elektrik: kaskatı ve titrek
      const z = S(t * 88 + ph[0]), z2 = S(t * 71 + ph[1]), z3 = S(t * 97 + ph[2]);
      tone = 1.7;
      this._set('chest', -0.3 + 0.16 * z, 0.12 * z2, 0.12 * z3); this._set('head', -0.5 + 0.35 * z2, 0.25 * z, 0.2 * z3);
      this._arm('L', -0.3 + 0.35 * z, 0, 1.5 + 0.3 * z2, 0.25 + 0.25 * z3); this._arm('R', -0.3 + 0.35 * z2, 0, 1.5 + 0.3 * z, 0.25 + 0.25 * z);
      this._leg('L', 0.1 * z3, 0.35 + 0.1 * z, 0.12 + 0.1 * z2); this._leg('R', 0.1 * z, 0.35 + 0.1 * z2, 0.12 + 0.1 * z3);
    } else if (mode === 'stiff') { // donmuş / kaskatı: betik goal'leri dondurur
      tone = this.stiffTone ?? 2.2;
      for (const n of LIMBS) this.gain[n] = 1;
    } else if (mode === 'star') {
      this._set('chest', -0.15, 0, 0); this._set('head', -0.3, 0, 0);
      this._arm('L', -0.2, 0, 1.75, 0.05); this._arm('R', -0.2, 0, 1.75, 0.05); this._leg('L', 0, 0.55, 0.05); this._leg('R', 0, 0.55, 0.05);
    } else if (mode === 'tuck') {
      this._set('chest', 0.3, 0, 0); this._set('head', 0.2, 0, 0);
      this._arm('L', 0, 0, 0.0, 0.2); this._arm('R', 0, 0, 0.0, 0.2); this._leg('L', 0, 0, 0.05); this._leg('R', 0, 0, 0.05);
    } else if (mode === 'sit') { // tahtında oturur
      const b = S(t * 2 + ph[2]) * 0.03;
      this._set('chest', 0.18 + b + n1, 0, 0);
      this._set('head', 0.05 - b, S(t * 0.9 + ph[4]) * 0.4, n2);
      this._arm('L', -0.75 + n1, 0, 0.1, 0.8);
      this._arm('R', -0.75 + n2, 0, 0.1, 0.8);
      this._leg('L', -1.5, 0.14, 1.5, 1, 0);
      this._leg('R', -1.5, 0.14, 1.5, 1, 0);
    } else if (mode === 'run') { // havada koşan çizgi film bacakları
      const l = t * 23;
      this._set('chest', 0.12, 0.2 * S(l), 0); this._set('head', 0.05, 0.25 * S(t * 4), 0);
      this._arm('L', 0.9 * S(l), 0, 0.2, 1.4); this._arm('R', -0.9 * S(l), 0, 0.2, 1.4);
      this._leg('L', -0.55 - 0.95 * S(l), 0.03, 0.95 + 0.8 * C(l), 1.4); this._leg('R', -0.55 + 0.95 * S(l), 0.03, 0.95 - 0.8 * C(l), 1.4);
    } else if (mode === 'dangle') { // ipte kukla: gevşek ama eğlenceli
      tone = 0.32;
      this._set('chest', 0.05, 0.3 * S(t * 3 + ph[1]), 0.12 * S(t * 4), 2);
      this._set('head', 0.1 * S(t * 5), 0.2 * S(t * 2.4), 0.2 * S(t * 6), 2);
      this._arm('L', -0.6, 0, 1.1, 0.5, 0.35);
      this._arm('R', -0.6, 0, 1.1, 0.5, 0.35);
      this._leg('L', -0.25, 0.1, 0.4);
      this._leg('R', -0.25, 0.1, 0.4);
    } else if (mode === 'dive') { // kollar yukarıda, bacaklar bitişik (namlu, çukur)
      this._set('chest', 0, 0, 0);
      this._set('head', -0.25, 0.4 * S(t * 3 + ph[2]), 0);
      this._arm('L', -2.6 + n1, 0, 0.35, 0.5 + 0.3 * S(t * 9));
      this._arm('R', -2.6 + n2, 0, 0.35, 0.5 + 0.3 * C(t * 9));
      this._leg('L', 0, 0, 0.05);
      this._leg('R', 0, 0, 0.05);
    } else if (mode === 'ride') { // direksiyon/kaput üstünde tutunma
      this._set('chest', 0.35, 0, 0.1 * n1);
      this._set('head', -0.35, 0.3 * S(t * 5), 0);
      this._arm('L', -1.5 + n1, 0, 0.35, 0.35);
      this._arm('R', -1.5 + n2, 0, 0.35, 0.35);
      this._leg('L', -1.1 + n1, 0.35, 1.2);
      this._leg('R', -1.1 + n2, 0.35, 1.2);
    } else { // limp
      tone = 0;
    }
    if (mode !== 'limp' && mode !== 'shock' && mode !== 'stiff' && mode !== 'tuck') {
      if (this.look && (mode === 'stand' || mode === 'scared' || mode === 'air')) this._lookAt(1.1);
      if (mode === 'stagger' || mode === 'writhe' && this.act === 'clutch') this._clutch(mode === 'writhe' ? 1.1 : 0.9);
      for (const s of ['L', 'R']) { const r = this.reach[s]; if (r) { const p = typeof r === 'function' ? r() : r; if (p) this._ik(s, p, 1.4); } }
    }
    this.tone = tone;
  }
  // Boştaki ellerle yarayı tutmaya çalış
  _clutch(gain) {
    if (!this.wounds.length) return;
    const list = this.wounds.slice(-2);
    let k = 0;
    for (const s of (this.actSide === 'L' ? ['L', 'R'] : ['R', 'L'])) {
      const w = list[k % list.length]; k++;
      if (!w || !this.nerve('hand' + s) || !this.nerve(w.part)) continue;
      if (w.part.endsWith(s) && /^(upperArm|foreArm|hand)/.test(w.part)) continue; // kendi kolunu tutamaz
      if (list.length === 1 && k === 2 && this.sway < 1) continue;
      this._ik(s, this.toWorld(w.part, w.local, _v4), gain);
    }
  }

  // ---- fizik adımı ---------------------------------------------------------
  step(dt = DT) {
    this.time += dt;
    this._think(dt);
    if (STANDING.has(this.mode) || PROPPED.has(this.mode) && this.balance > 0.3 && this.tilt('pelvis') < 1 && this.time - this.lastTouch < 0.4) this._support(dt);
    const power = this.strength * this.life * this.tone;
    const follow = 1 - Math.exp(-dt * (this.mode === 'shock' ? 60 : 16));
    for (const n of LIMBS) {
      const J = this.joint[n];
      if (this.severed.has(n) || this.removed.has(n) || this.removed.has(SKELETON[n].parent)) continue;
      const g = gainOf(n), alive = this.nerve(n); // kopan uzuvda kas kalmaz
      const p = power * this.gain[n] * alive;
      if (J.hinge) {
        this.want[n].x += (this.hinge[n] - this.want[n].x) * follow; // hinge için x bileşeni skaler hedef
        this._motor1(n, J, this.want[n].x, g.k * p, g.c * p + g.fr);
        continue;
      }
      clampJoint(n, this.goal[n], _q2);
      this.want[n].slerp(_q2, follow);
      _q1.copy(this.quat[SKELETON[n].parent]).invert().multiply(this.quat[n]);
      if (clampJoint(n, _q1, _q2)) this._motor3(n, J, this.want[n], g.k * p, g.c * p + g.fr);
      else this._motor3(n, J, _q2, g.lk + g.k * p, g.lc + g.c * p);
    }
  }
  _motor1(n, J, target, k, c) {
    const st = this._state[n] || (this._state[n] = { k: -1, c: -1, t: 9 });
    if (st.k === k && st.c === c && (k === 0 || st.t === target)) return;
    st.k = k; st.c = c; st.t = target; J.j.configureMotorPosition(k === 0 ? 0 : target, k, c);
  }
  _motor3(n, J, q, k, c) {
    const st = this._state[n] || (this._state[n] = { k: -1, c: -1 });
    if (k > 0) J.j.setFrameX1(q);
    if (st.k === k && st.c === c) return;
    st.k = k; st.c = c;
    for (let ax = 3; ax < 6; ax++) this._ballMotor.configureMotorPosition.call(J.j, ax, 0, k, c);
  }
  // Ayakta kalma refleksi: kukla ipi gibi dikeyde taşır, gövdeyi dikler, yatay hızı frenler
  _support(dt) {
    const legs = (this.attached('footL') ? 0.5 : 0) + (this.attached('footR') ? 0.5 : 0);
    if (!legs) { this.balance = 0; return; }
    const b = Math.min(1, this.balance) * Math.min(1, this.life * 1.5), fy = Math.min(this.pos.footL.y, this.pos.footR.y);
    const base = Math.max(0, Math.min(fy - 0.05, 0.6));
    const h = base + (this.mode === 'scared' ? 0.87 : 0.92) - (1 - this.balance) * 0.1;
    for (const [n, m, off] of [['pelvis', 14, 0], ['chest', 34, 0.3]]) {
      if (!this.attached(n)) continue;
      const v = this.body[n].linvel(), err = h + off - this.pos[n].y;
      const dv = Math.max(-0.12, Math.min(0.35, (err * 9 - v.y) * 0.22)) + 9.81 * dt * 0.85;
      const drag = (this.walk ? 0.1 : 0.035) * b, wx = this.walk ? this.walk.x : 0, wz = this.walk ? this.walk.z : 0;
      this.body[n].applyImpulse({ x: (wx - v.x) * drag * m, y: Math.max(0, dv) * m * b * (legs === 1 ? 1 : 0.75), z: (wz - v.z) * drag * m }, true);
      _v1.copy(UP).applyQuaternion(this.quat[n]).cross(UP); // düzeltme ekseni
      const w = this.body[n].angvel(), al = 0.24 * b;
      this.body[n].setAngvel({ x: w.x + (_v1.x * 7 - w.x) * al, y: w.y * (1 - al * 0.5), z: w.z + (_v1.z * 7 - w.z) * al }, true);
    }
  }

  // world.step sonrası: durumu oku, taşmaları kırp, gerilmeden kopanları bul. false: sayısal bozulma
  after() {
    this.torn.length = 0;
    for (const n of PART_NAMES) {
      if (this.removed.has(n)) continue;
      const b = this.body[n];
      this.prevPos[n].copy(this.pos[n]); this.prevQuat[n].copy(this.quat[n]);
      b.translation(this.pos[n]); b.rotation(_rot); this.quat[n].set(_rot.x, _rot.y, _rot.z, _rot.w); b.linvel(this.vel[n]);
      const p = this.pos[n];
      if (!Number.isFinite(p.x + p.y + p.z + _rot.x + _rot.w)) { p.copy(this.prevPos[n]); this.quat[n].copy(this.prevQuat[n]); return false; }
      const s2 = this.vel[n].lengthSq();
      if (s2 > 1600) { this.vel[n].multiplyScalar(40 / Math.sqrt(s2)); b.setLinvel(this.vel[n], true); }
      const w = b.angvel(_v1), w2 = w.x * w.x + w.y * w.y + w.z * w.z;
      if (w2 > 1600) { const k = 40 / Math.sqrt(w2); b.setAngvel({ x: w.x * k, y: w.y * k, z: w.z * k }, true); }
      if (p.y < 0.15) this.lastFloor = this.time;
    }
    for (const n of LIMBS) {
      const J = this.joint[n], par = SKELETON[n].parent;
      if (this.severed.has(n) || this.removed.has(n) || this.removed.has(par)) continue;
      const gap = _v1.copy(J.a1).applyQuaternion(this.quat[par]).add(this.pos[par])
        .distanceTo(_v2.copy(J.a2).applyQuaternion(this.quat[n]).add(this.pos[n]));
      this._stretch[n] = gap;
      // kısa süreli esneme çarpışma payıdır; ancak ısrarla ya da çok açılırsa kopar
      this._over[n] = gap > 0.1 * this.tough ? (this._over[n] || 0) + 1 : 0;
      if (this._over[n] > 4 || gap > 0.34) this.torn.push(n);
    }
    return true;
  }
  maxStretch() {
    let m = 0;
    for (const n of LIMBS) if (!this.severed.has(n) && !this.removed.has(n) && !this.removed.has(SKELETON[n].parent)) m = Math.max(m, this._stretch[n]);
    return m;
  }
  speed() { let m = 0; for (const n of PART_NAMES) if (!this.removed.has(n)) m = Math.max(m, this.vel[n].length()); return m; }
  rootPart(n) { return this.cluster(n)[0]; }
}
const _rot = { x: 0, y: 0, z: 0, w: 1 };
export { ZERO, LIMBS };
