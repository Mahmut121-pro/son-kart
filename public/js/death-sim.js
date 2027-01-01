// SON KART - ölüm simülasyonu. Bir DeathSim = bir Rapier dünyası + aktif ragdoll + eşyalar + kan.
// Dünya YEREL uzaydadır (karakter merkezde, +Z'ye bakar, zemin y=0); origin/yaw yalnızca çizimde uygulanır.
// Bu yüzden aynı plan her yerde aynı sonucu verir ve aynı sahnede birden çok DeathSim birbirini etkilemez.
import RAPIER from '@dimforge/rapier3d-deterministic-compat';
import { Color, Euler, Group, Mesh, Quaternion, Vector3 } from 'three';
import { makeRng } from './defs.js';
import { PART_NAMES, SKELETON, descendants } from './skeleton.js';
import { Ragdoll, DT, G_BODY, G_PROP, G_FLOOR, G_GHOST, groups } from './ragdoll.js';
import { Gore } from './gore.js';
import { planDeath } from './death-plan.js';
import { colliderDescs, makeProp, material, unitGeo } from './props.js';

let ready = null;
export async function initPhysics() { return ready || (ready = RAPIER.init()); }

export const ARENA_RADIUS = 6;     // gövde ve eşyalar bu yarıçapta tutulur (m)
const HARD_LIMIT = 13.6;           // saniye: her durumda biter
const LIMIT = 10.6;                // bu andan sonra ölüm kesinleşir
const MAX_STEPS = 6;               // bir update() çağrısında en çok fizik adımı
const UP = new Vector3(0, 1, 0);
const _v = new Vector3(), _v2 = new Vector3(), _v3 = new Vector3(), _v4 = new Vector3(), _q = new Quaternion(), _q2 = new Quaternion(), _e = new Euler();
const _c = new Color();

// Kopma eşikleri (N·s) ve kan basıncı
const TEAR = { hand: 95, foot: 130, foreArm: 150, shin: 230, upperArm: 230, head: 280, thigh: 380, chest: 640 };
const PRESSURE = { hand: 0.55, foot: 0.55, foreArm: 0.75, shin: 0.8, upperArm: 1.0, head: 1.3, thigh: 1.15, chest: 1.3 };
const base = (n) => n.replace(/[LR]$/, '');

// Sahnedeki eşya. Fizikli (dynamic/kinematic/fixed) veya yalnızca görsel (visual).
class Prop {
  constructor(sim, kind, o) {
    this.sim = sim;
    this.kind = kind;
    this.type = o.type || 'dynamic';
    const made = makeProp(kind, { variant: o.variant ?? 0, size: o.size ?? 1 });
    this.object = made.object;
    this.nodes = made.nodes;
    this.spec = made.spec;
    this.size = made.size;
    this.pos = new Vector3().copy(o.pos || _v.set(0, 0, 0));
    this.quat = new Quaternion();
    if (o.quat) this.quat.copy(o.quat); else if (o.rot) this.quat.setFromEuler(_e.set(o.rot[0], o.rot[1], o.rot[2], 'YXZ'));
    this.prevPos = this.pos.clone();
    this.prevQuat = this.quat.clone();
    this.vel = new Vector3();
    this.rPos = this.pos.clone();
    this.rQuat = this.quat.clone();
    const s = this.size, h = this.spec.half;
    this.box = new Vector3(h[0] * s, h[1] * s, h[2] * s);
    this.ball = this.spec.col.length === 1 && this.spec.col[0].t === 'ball' ? this.spec.col[0].r * s : 0;
    this.rad = this.box.length() + 0.05;
    this.scale = new Vector3(1, 1, 1);
    this.gone = false;
    this.age = 0;
    this.pop = o.pop ?? 0.18;
    this.lethal = o.lethal ?? 1;
    this.tear = o.tear ?? 1;
    this.snd = o.snd || this.spec.snd || 'thud';
    this.onHit = null;
    this.hits = 0;
    this.lastSound = -9;
    this.keep = o.keep || false;
    this.ref = { pos: this.rPos, quat: this.rQuat, vel: this.vel, box: this.box, ball: this.ball, rad: this.rad, scale: null, gone: false }; // kan sistemi için canlı görünüm
    if (this.type !== 'visual') this._body(o);
    if (o.solid !== false && this.spec.col.length) sim.gore.solids.push(this.ref);
    this.object.position.copy(this.pos);
    this.object.quaternion.copy(this.quat);
    if (this.pop > 0) this.object.scale.setScalar(0.001);
    sim.root.add(this.object);
  }
  _body(o) {
    const { sim } = this, R = RAPIER, D = R.RigidBodyDesc;
    const d = this.type === 'kinematic' ? D.kinematicPositionBased() : this.type === 'fixed' ? D.fixed() : D.dynamic();
    d.setTranslation(this.pos.x, this.pos.y, this.pos.z).setRotation(this.quat);
    if (this.type === 'dynamic') {
      d.setCcdEnabled(o.ccd ?? false).setLinearDamping(o.damp ?? 0.05).setAngularDamping(o.adamp ?? 0.25).setGravityScale(o.gravity ?? 1);
      if (o.vel) d.setLinvel(o.vel.x, o.vel.y, o.vel.z); if (o.spin) d.setAngvel(o.spin);
    }
    const b = this.body = sim.world.createRigidBody(d), mass = o.mass ?? this.spec.mass * this.size ** 2; this.mass = mass;
    const filter = o.ghost ? G_FLOOR : (G_BODY | G_FLOOR | (o.noProps ? 0 : G_PROP)), member = o.ghost ? G_GHOST : G_PROP;
    this.colliders = colliderDescs(R, this.spec, this.size).map(({ desc, share }) => {
      desc.setFriction(o.friction ?? 0.6).setRestitution(o.bounce ?? 0.1).setCollisionGroups(groups(member, filter)).setSensor(!!o.sensor);
      if (this.type === 'dynamic') desc.setMass(Math.max(0.05, mass * share));
      if (this.type !== 'fixed') desc.setActiveEvents(R.ActiveEvents.CONTACT_FORCE_EVENTS).setContactForceEventThreshold(Math.max(80, mass * 25));
      const c = sim.world.createCollider(desc, b); sim.owner.set(c.handle, this); return c;
    });
    if (o.bounce > 0.4) for (const c of this.colliders) c.setRestitutionCombineRule(R.CoefficientCombineRule.Max);
  }
  setFilter(member, filter) { for (const c of this.colliders || []) c.setCollisionGroups(groups(member, filter)); }
  ghost() { this.setFilter(G_GHOST, G_FLOOR); }
  move(pos, quat) { // kinematik veya görsel hareket
    if (this.gone) return;
    if (this.body && this.type === 'kinematic') {
      if (pos) this.body.setNextKinematicTranslation(pos);
      if (quat) this.body.setNextKinematicRotation(quat);
    }
    else if (this.type === 'visual') {
      if (pos) { this.vel.copy(pos).sub(this.pos).multiplyScalar(60); this.pos.copy(pos); }
      if (quat) this.quat.copy(quat);
    }
  }
  speed() { return this.vel.length(); }
  sync() { // fizik adımından sonra
    if (this.gone || !this.body) return;
    this.body.translation(this.pos); const r = this.body.rotation(); this.quat.set(r.x, r.y, r.z, r.w);
    if (this.type === 'dynamic') this.body.linvel(this.vel); else this.vel.copy(this.pos).sub(this.prevPos).multiplyScalar(60);
  }
  remove() {
    if (this.gone) return; this.gone = this.ref.gone = true;
    if (this.body) { for (const c of this.colliders) this.sim.owner.delete(c.handle); this.sim.world.removeRigidBody(this.body); this.body = null; }
    this.object.removeFromParent();
  }
}

export class DeathSim {
  constructor({ scene, character, origin, yaw = 0, plan, quality = 'high', audio = null, onEvent = null }) {
    if (!ready) throw new Error('Önce initPhysics() beklenmeli');
    if (!CAUSE_FX[plan?.cause] || !Array.isArray(plan.k)) plan = { ...planDeath({ seed: plan?.seed }), caption: plan?.caption }; // eksik ya da tanınmayan plan
    this.scene = scene;
    this.character = character;
    this.plan = plan;
    this.p = plan;
    this.audio = audio;
    this.onEvent = onEvent;
    this.R = RAPIER;
    this.origin = new Vector3().copy(origin || _v.set(0, 0, 0));
    this.yaw = yaw;
    this.rootQ = new Quaternion().setFromAxisAngle(UP, yaw);
    this.root = new Group();
    this.root.name = 'olum-' + plan.cause;
    this.root.position.copy(this.origin);
    this.root.quaternion.copy(this.rootQ);
    scene.add(this.root);
    this.rng = makeRng((plan.seed ^ 0x9e3779b9) >>> 0);
    this.fxRng = makeRng((plan.seed ^ 0x1234567) >>> 0);
    this.quality = quality;
    this.t = 0;
    this.acc = 0;
    this.wall = 0;
    this._done = false;
    this.failed = false;
    this.disposed = false;
    this.calm = 0;
    this._focus = new Vector3(0, 1.1, 0).applyQuaternion(this.rootQ).add(this.origin);
    this._f = new Vector3(0, 1.1, 0);
    this.focusPoint = null;
    this.focusMix = 0.5;
    this._shake = 0;
    this._slow = null;
    this._ts = 1;
    this._slowBudget = 2.4;
    this.owner = new Map();
    this.props = [];
    this.links = [];
    this.tasks = [];
    this.hooks = [];
    this.snd = new Map();
    this.hitAt = {};
    this.dying = null;
    this.dead = false;
    this.finished = false;
    this.cuts = 0;
    this.maxCuts = plan.limbs;
    this.torn = 0;
    this.wounded = {};
    this.faceNow = null;
    this.contacts = [];
    this.ownCaps = Object.values(character.parts).some((o) => o.children?.some((c) => c.name === 'kapak')); // karakterin kendi kopma kapakları var mı
    this._world();
    this._grab();
    this.gore = new Gore({ parent: this.root, quality, rng: this.fxRng });
    for (const n of PART_NAMES) this.gore.solids.push(this.view[n]);
    this.face(plan.notice ? 'idle' : 'happy');
    this.run(this._main());
  }

  // ---- kurulum ----
  _world() {
    const R = RAPIER, w = this.world = new R.World({ x: 0, y: -9.81, z: 0 }); w.timestep = DT; w.numSolverIterations = 6; w.maxCcdSubsteps = 2;
    this.events = new R.EventQueue(true);
    const f = w.createRigidBody(R.RigidBodyDesc.fixed());
    this.floor = w.createCollider(R.ColliderDesc.cuboid(40, 5, 40).setTranslation(0, -5, 0).setFriction(0.8).setRestitution(0.05).setCollisionGroups(groups(G_FLOOR, G_BODY | G_PROP | G_GHOST)), f);
    this.owner.set(this.floor.handle, 'floor');
    this.rag = new Ragdoll(R, w, { rng: makeRng((this.plan.seed ^ 0x55aa55) >>> 0), strength: this.plan.muscle }); this.rag.tough = this.plan.tough;
    for (const [h, n] of this.rag.ownerOf) this.owner.set(h, n);
  }
  _grab() { // karakterin mevcut hâlini sakla, grubu birime al
    const c = this.character, g = c.group;
    this.saved = { pos: g.position.clone(), quat: g.quaternion.clone(), scale: g.scale.clone(), parts: {} };
    this.view = {};
    this.from = {};
    g.updateMatrixWorld?.(true);
    let near = true;
    for (const n of PART_NAMES) {
      const o = c.parts[n], h = SKELETON[n].half;
      this.saved.parts[n] = { scale: o.scale.clone(), visible: o.visible };
      this.view[n] = { pos: SKELETON[n].center.clone(), quat: new Quaternion(), vel: this.rag.vel[n], box: h, ball: 0, rad: h.length() + 0.02, scale: new Vector3(1, 1, 1), gone: false };
      const p = new Vector3(), q = new Quaternion(), s = new Vector3(); o.matrixWorld.decompose(p, q, s); this.from[n] = { p, q };
      this.toWorld(SKELETON[n].center, _v); if (p.distanceTo(_v) > 0.7) near = false;
    }
    this.blend = near ? 0.28 : 0; // yakınsa mevcut duruştan yumuşak geçiş, değilse doğrudan
    g.position.set(0, 0, 0);
    g.quaternion.identity();
    g.scale.set(1, 1, 1);
  }
  toWorld(p, out) { return out.copy(p).applyQuaternion(this.rootQ).add(this.origin); }

  // ---- görev ve kanca sistemi ----
  // Betikler üreteçtir: `yield sayı` saniye bekler, `yield fn` / `yield [fn, azami]` koşulu bekler, `yield* alt()`.
  run(gen) { this.tasks.push({ gen, wait: 0, until: null, left: 0 }); }
  _runTasks() {
    for (let i = 0; i < this.tasks.length; i++) {
      const k = this.tasks[i];
      if (k.wait > 0) { k.wait -= DT; if (k.wait > 1e-9) continue; }
      if (k.until) { k.left -= DT; if (!k.until() && k.left > 0) continue; k.until = null; }
      const r = k.gen.next();
      if (r.done) { this.tasks.splice(i--, 1); continue; }
      const y = r.value;
      if (typeof y === 'number') k.wait = y; else if (typeof y === 'function') { k.until = y; k.left = 4; } else if (Array.isArray(y)) { k.until = y[0]; k.left = y[1]; }
    }
  }
  each(fn) { const h = { fn, t: 0 }; this.hooks.push(h); return h; } // her adım; fn(t) false dönerse biter
  stop(h) { const i = this.hooks.indexOf(h); if (i >= 0) this.hooks.splice(i, 1); }
  // [0,1] arası ilerleyen canlandırma: yield* s.tween(0.4, k => ...)
  *tween(dur, fn) { const n = Math.max(1, Math.round(dur / DT)); for (let i = 1; i <= n; i++) { fn(i / n); yield DT * 0.5; } }

  *_main() {
    const p = this.plan;
    yield* CAUSE_FX[p.cause](this, p);
    this.release();
    for (const ev of p.chain) { if (this.t > LIMIT - 1.6) break; yield ev.wait; if (CHAIN_FX[ev.type]) yield* CHAIN_FX[ev.type](this, ev); }
    this.mortal(p.bleed * 0.6); yield p.tail; this.finished = true;
  }
  release() {
    this.rag.force = this.rag.force === 'stiff' ? 'stiff' : null;
    this.rag.walk = null;
    this.rag.reach.L = this.rag.reach.R = null;
    this.focusPoint = null;
  }

  // ---- betiklerin kullandığı araçlar ----
  prop(kind, o = {}) { const p = new Prop(this, kind, o); this.props.push(p); return p; }
  rnd(lo, hi) { return this.rng.range(lo, hi); }
  k(i, lo, hi) { return lo + (hi - lo) * this.plan.k[i % 8]; } // plandaki serbest parametre
  dirVec(a, out = new Vector3()) { return out.set(Math.sin(a), 0, Math.cos(a)); }
  at(n = 'chest') { return this.rag.pos[n]; }
  center(out = new Vector3()) { return this.rag.com(out); }
  face(e) { if (this.faceNow === e) return; if (this.faceNow === 'dead' && e !== 'dead') return; this.faceNow = e; this.character.setFace?.(e); }
  emit(type, info = {}) {
    if (this.onEvent) {
      try { this.onEvent({ type, cause: this.plan.cause, t: this.t, ...info }); } catch (err) { console.error(err); }
    }
  }
  sound(name, gain = 1, rate = 1, gap = 0.07) {
    if (!this.audio || gain < 0.03) return;
    const last = this.snd.get(name) ?? -9;
    if (this.t - last < gap) return;
    this.snd.set(name, this.t);
    this.audio.play(name, { gain: Math.min(1.3, gain), rate: rate * (0.94 + this.fxRng.next() * 0.12), pan: Math.max(-0.7, Math.min(0.7, this._f.x * 0.15)) });
  }
  bump(a) { this._shake = Math.min(1, Math.max(this._shake, a)); }
  slowmo(scale = 0.3, dur = 0.7) { // dur: duvar saati saniyesi
    dur = Math.min(dur, this._slowBudget);
    if (dur < 0.12 || (this._slow && this._slow.scale <= scale)) return;
    this._slowBudget -= dur;
    this._slow = { scale, left: dur, dur };
  }
  notice(target, late = 0.25) { // tehdidi fark etme tepkisi
    const s = this, n = this.plan.notice; if (!n) return;
    this.run((function* () {
      yield late;
      if (s.dying !== null) return;
      s.rag.look = target;
      s.rag.panic = 0.6 + 0.4 * s.plan.k[7];
      s.face('scared');
      s.sound('gasp', 0.7);
    })());
  }
  flee(dirAngle, speed = 1.7, late = 0.45) { // tehditten kaç (notice 2)
    const s = this; if (this.plan.notice !== 2) return;
    this.run((function* () {
      yield late;
      if (s.dying !== null) return;
      const a = dirAngle + Math.PI + s.rnd(-0.5, 0.5);
      s.rag.walk = s.dirVec(a).multiplyScalar(speed * s.rnd(0.7, 1.15));
      s.sound('scream', 0.7);
    })());
  }
  trip(b = 0) { this.rag.walk = null; this.rag.balance = Math.min(this.rag.balance, b); }
  link(a, b, { color = '#e8e4da', width = 0.012, mat = 'matte' } = {}) { // iki nokta arasında ip/zincir/ışın. a,b: ()=>Vector3 (yerel)
    const m = new Mesh(unitGeo('cyl'), material(mat)); m.castShadow = false;
    const l = { a, b, m, width, on: true }; m.material = this._tint(mat, color); this.root.add(m); this.links.push(l); return l;
  }
  _tint(mat, color) {
    const k = mat + color;
    this.tints ||= new Map();
    let t = this.tints.get(k);
    if (!t) {
      t = material(mat).clone();
      t.vertexColors = false;
      t.color.set(color);
      this.tints.set(k, t);
    }
    return t;
  }
  unlink(l) { l.on = false; l.m.removeFromParent(); }
  joint(partOrProp, prop, anchorWorld, kind = 'spherical') { // parçayı/eşyayı eşyaya bağla
    const A = typeof partOrProp === 'string' ? { body: this.rag.body[partOrProp], pos: this.rag.pos[partOrProp], quat: this.rag.quat[partOrProp] } : partOrProp;
    const a1 = new Vector3().copy(anchorWorld).sub(A.pos).applyQuaternion(_q.copy(A.quat).invert()), a2 = new Vector3().copy(anchorWorld).sub(prop.pos).applyQuaternion(_q2.copy(prop.quat).invert());
    const J = this.R.JointData;
    const d = kind === 'fixed' ? J.fixed(a1, new Quaternion().copy(A.quat).invert(), a2, new Quaternion().copy(prop.quat).invert()) : J.spherical(a1, a2);
    return this.world.createImpulseJoint(d, A.body, prop.body, true);
  }
  // Eşyayı gövde parçasına saplar: fizikten çıkar, parçayla birlikte çizilir (hafif parçaya çoklu katı eklem takmak kararsızdır)
  embed(prop, n, at) {
    const q = new Quaternion().copy(this.rag.quat[n]).invert();
    prop.host = { n, local: new Vector3().copy(at).sub(this.rag.pos[n]).applyQuaternion(q), quat: q.multiply(prop.quat).clone() };
    for (const c of prop.colliders) this.owner.delete(c.handle);
    this.world.removeRigidBody(prop.body); prop.body = null; prop.colliders = []; prop.type = 'visual';
  }
  unjoint(j) { if (j && j.isValid()) this.world.removeImpulseJoint(j, true); }

  // Parçayı kinematik olarak bir yola bağlar. fn(t) -> { pos, quat? }
  pin(n, fn) {
    const b = this.rag.body[n], B = this.R.RigidBodyType; b.setBodyType(B.KinematicPositionBased, true);
    const h = this.each((t) => { const o = fn(t); if (o.pos) b.setNextKinematicTranslation(o.pos); if (o.quat) b.setNextKinematicRotation(o.quat); });
    return { release: (v = null) => {
      this.stop(h);
      if (this.rag.removed.has(n)) return;
      b.setBodyType(B.Dynamic, true);
      if (v) this.rag.setVelocity(n, v);
    } };
  }
  // Ölümcül yara: kaslar `fade` saniyede söner
  mortal(fade = this.plan.bleed) {
    const end = this.t + fade;
    if (this.dying === null) { this.dying = { from: this.t, end }; } else if (end < this.dying.end) this.dying.end = end;
  }
  hurt(J) { // darbenin gövdeye etkisi
    const r = this.rag;
    r.balance -= J / 150;
    r.panic = 1;
    if (r.balance < 0.25) r.walk = null;
    if (this.dying === null || this.t < this.dying.end) this.face('pain');
  }
  wound(n, { local = null, dir = null, p = 0.6, tau = 2.2 } = {}) {
    const h = SKELETON[n].half, r = this.rng;
    if (this.rag.removed.has(n)) return;
    const l = local ? local.clone() : new Vector3(r.range(-0.5, 0.5) * h.x, r.range(-0.6, 0.6) * h.y, (r.chance(0.65) ? 1 : -1) * h.z), d = dir ? dir.clone() : l.clone().divide(h).normalize();
    this.gore.jet(this.view[n], l, d, p, tau);
    this.gore.stick(this.view[n], l, d, 0.05 + 0.03 * p);
    this.rag.wounds.push({ part: n, local: l });
    this.wounded[n] = (this.wounded[n] || 0) + 1;
  }
  bleedAt(n, amount = 30, speed = 3.5, dir = null) { this.gore.burst(this.rag.pos[n], dir, amount, speed); }
  freeze(dur) { // olduğu duruşta kaskatı kesilir
    const r = this.rag, id = this.frozen = {};
    r.hold(); r.force = 'stiff'; r.walk = null;
    this.run((function* (s) { yield dur; if (s.frozen === id && r.force === 'stiff') r.force = null; })(this));
  }
  // Gövde rengini `color` ile karıştırır (is, don). Bütün karakter malzemeleri dispose()'ta eski rengine döner.
  tint(color, amount, dur = 0.3) {
    if (!this.mats) {
      const set = new Set(); for (const n of PART_NAMES) this.character.parts[n].traverse?.((o) => { if (o.material?.color) set.add(o.material); });
      this.mats = [...set].map((m) => ({ m, was: m.color.clone(), from: new Color(), to: new Color() }));
    }
    for (const q of this.mats) { q.from.copy(q.m.color); q.to.copy(q.was).lerp(_c.set(color), amount); }
    this.run(this.tween(dur, (k) => { for (const q of this.mats) q.m.color.lerpColors(q.from, q.to, k); }));
  }
  // Parça bilerek yok olur (yutuldu, kara deliğe düştü): komşu eklemleri de çözülür
  vanish(n) {
    const r = this.rag; if (r.removed.has(n)) return;
    for (const k of PART_NAMES) if (SKELETON[k].parent === n && !r.removed.has(k)) r.cut(k);
    r.cut(n); r.remove(n); r.wounds = r.wounds.filter((w) => w.part !== n);
    if (n === 'chest' || n === 'pelvis' || n === 'head') this.mortal(0.4);
  }
  severDry(n) { // kansız kopma (donmuş gövde)
    const r = this.rag, J = r.joint[n]; if (!r.cut(n)) return false; this.cuts++;
    if (!this.ownCaps) for (const [ref, a] of [[this.view[SKELETON[n].parent], J.a1], [this.view[n], J.a2]]) this.gore.stump(ref, new Vector3().copy(a), new Vector3().copy(a).normalize(), SKELETON[n].half.x * 0.8);
    this.emit('sever', { part: n }); return true;
  }
  // Uzuv kopar. v: kopan parçaya eklenen hız; clean: bıçak kesiği
  sever(n, { v = null, clean = false, quiet = false, both = true } = {}) {
    const r = this.rag;
    if (n === 'pelvis' || r.severed.has(n) || r.removed.has(n) || r.removed.has(SKELETON[n].parent)) return false;
    const J = r.joint[n], par = SKELETON[n].parent, at = r.pivotWorld(n, new Vector3());
    if (!r.cut(n)) return false;
    this.cuts++;
    const pr = PRESSURE[base(n)], out = new Vector3().copy(J.a1).normalize();
    if (n.startsWith('upperArm')) out.set(Math.sign(J.a1.x), 0.15, 0).normalize();
    const back = new Vector3().copy(J.a2).normalize(), rad = SKELETON[n].half.x * (n === 'chest' ? 0.8 : n === 'head' ? 0.5 : 0.95);
    if (both) {
      this.gore.jet(this.view[par], new Vector3().copy(J.a1), out, pr, 2.6);
      this.gore.jet(this.view[n], new Vector3().copy(J.a2), back, pr * 0.5, 1.1);
    }
    if (!this.ownCaps) {
      this.gore.stump(this.view[par], new Vector3().copy(J.a1), out, rad);
      this.gore.stump(this.view[n], new Vector3().copy(J.a2), back, rad);
    }
    r.wounds.push({ part: par, local: new Vector3().copy(J.a1) });
    this.gore.burst(at, v ? _v.copy(v).normalize() : UP, 26 + 26 * pr, 2.6 + 1.6 * pr, 0.6);
    this.gore.gibs(at, v, clean ? 2 : 5, 2.2);
    if (!clean && this.fxRng.chance(0.5)) this.gore.boneBits(at, v, 1.5, 2.4);
    if (v) r.push(n, v);
    if (!quiet) { this.sound(clean ? 'slice' : 'crunch', 0.9); this.sound('squish', 0.6, 1, 0.12); }
    this.mortal(n === 'head' ? Math.min(this.plan.bleed, 2) : this.plan.bleed);
    this.face('pain');
    this.emit('sever', { part: n });
    return true;
  }
  // Patlama: kütle kümelerine radyal hız, rastgele kopma
  explode(at, { speed = 9, radius = 3, cut = 0.35, up = 0.55, fire = true, big = 1, max = 99 } = {}) {
    const r = this.rag, c = new Vector3().copy(at);
    let cuts = 0;
    for (const n of this.rng.shuffle(PART_NAMES)) {
      if (n === 'pelvis' || r.severed.has(n) || cuts >= max) continue;
      const d = r.pos[n].distanceTo(c);
      if (d < radius && this.rng.chance(cut * (1 - d / radius) * 1.4 / Math.sqrt(this.plan.tough))) { if (this.sever(n, { quiet: cuts > 1 })) cuts++; }
    }
    const done = new Set();
    for (const n of PART_NAMES) {
      if (r.removed.has(n)) continue;
      const root = r.rootPart(n);
      if (done.has(root)) continue;
      done.add(root);
      const cl = r.cluster(root);
      let m = 0;
      const cc = _v3.set(0, 0, 0);
      for (const k of cl) { cc.addScaledVector(r.pos[k], SKELETON[k].mass); m += SKELETON[k].mass; }
      cc.multiplyScalar(1 / m);
      const d = cc.distanceTo(c);
      if (d > radius) continue;
      const f = speed * Math.pow(1 - d / radius, 0.6) * (m < 12 ? 1.15 : 0.85);
      const dv = _v2.copy(cc).sub(c);
      if (dv.lengthSq() < 1e-4) dv.set(this.rnd(-1, 1), 1, this.rnd(-1, 1));
      dv.normalize();
      dv.y = Math.max(dv.y, 0) + up;
      dv.normalize().multiplyScalar(f);
      dv.x += this.rnd(-1, 1);
      dv.z += this.rnd(-1, 1);
      r.push(root, dv);
      r.spin(root, _v4.set(this.rnd(-1, 1), this.rnd(-0.6, 0.6), this.rnd(-1, 1)).multiplyScalar(f * (m < 12 ? 1.6 : 0.7)));
    }
    for (const q of this.props) {
      if (q.gone || q.type !== 'dynamic') continue;
      const d = q.pos.distanceTo(c);
      if (d < radius && q.mass < 60) {
        _v2.copy(q.pos).sub(c);
        _v2.y += 0.4;
        _v2.normalize().multiplyScalar(speed * 0.7 * (1 - d / radius));
        q.body.setLinvel({ x: q.vel.x + _v2.x, y: q.vel.y + _v2.y, z: q.vel.z + _v2.z }, true);
      }
    }
    const g = this.gore;
    g.flash(c, 2.1 * big);
    g.flash(c, 1.1 * big, 0xffffff, 0.1);
    if (fire) g.fire(c, 12 * big, 0.6 * big, 2.6);
    g.sparks(c, 26 * big, 7 * big, 0xffb347);
    g.smoke(c, 9 * big, 0.75 * big, 0x3a3336, 1.8, 1.2, 1.6);
    g.dust(c, 12 * big, 0.5 * big);
    if (c.distanceTo(r.pos.chest) < radius) { g.burst(r.pos.chest, UP, 60 * big, 6, 0.9); g.gibs(r.pos.chest, null, 8 * big, 5); }
    r.balance = 0;
    r.panic = 1;
    this.face('pain');
    this.sound('explosion', 1.1);
    this.bump(Math.min(1, 0.65 * big + 0.2));
    this.emit('explode');
  }

  // ---- temas ----
  _contacts() {
    const list = this.contacts; list.length = 0;
    this.events.drainContactForceEvents((e) => { list.push(e.collider1(), e.collider2(), e.totalForceMagnitude()); });
    for (let i = 0; i < list.length; i += 3) {
      const A = this.owner.get(list[i]), B = this.owner.get(list[i + 1]), J = list[i + 2] * DT; if (!A || !B) continue;
      const pa = typeof A === 'string' && A !== 'floor', pb = typeof B === 'string' && B !== 'floor';
      if (pa && pb) continue;
      if (pa) this._hit(A, B, J); else if (pb) this._hit(B, A, J); else this._clack(A, B, J);
    }
  }
  _hit(n, other, J) { // n: gövde parçası, other: Prop | 'floor'
    const r = this.rag, fl = other === 'floor'; r.lastTouch = r.time;
    if (!fl) { other.hits++; other.touchT = this.t; if (other.onHit && J > 6) other.onHit(n, J); }
    if (J < 18 || !Number.isFinite(J)) return;
    const last = this.hitAt[n]; if (last && this.t - last.t < 0.12 && J < last.J * 1.5) return; this.hitAt[n] = { t: this.t, J };
    const pow = Math.min(900, J * (fl ? 0.55 : other.lethal)); if (pow < 12) return;
    if (!fl) this.hurt(pow); else if (pow > 30) { r.panic = 1; r.balance = Math.min(r.balance, 0.2); }
    this.sound(fl ? 'thud' : other.snd, Math.min(1.1, pow / 150), fl ? 1.15 - Math.min(0.3, pow / 800) : 1, 0.09);
    if (pow > 45) { this.sound(pow > 150 ? 'crunch' : 'splat', Math.min(1, pow / 220), 1, 0.14); this.bump(Math.min(0.85, pow / 380)); }
    if (pow > 38) this.gore.burst(r.pos[n], fl ? _v.set(r.vel[n].x * 0.1, 0.7, r.vel[n].z * 0.1) : _v.copy(r.vel[n]).normalize().add(UP).multiplyScalar(0.6), Math.min(70, pow * 0.26), Math.min(6.5, 1.6 + pow / 70));
    if (pow > 70 && !(this.wounded[n] > 0) && Object.keys(this.wounded).length < 6 && this.rng.chance(0.55)) this.wound(n, { p: Math.min(0.85, 0.3 + pow / 500) });
    if (pow > 160) { this.gore.gibs(r.pos[n], r.vel[n], Math.min(8, pow / 60), 3); this.emit('impact', { part: n, power: pow }); }
    if (pow > 120) this.mortal(this.plan.bleed);
    if (this.cuts < this.maxCuts && this.t - (this.lastTear ?? -9) > 0.22) { // kuvvet eşiği: parçanın kendisi ya da ucundaki parça kopar
      const m = fl ? 0.7 : other.tear, c = this.rng.pick(descendants(n).slice(0, 2));
      if (c !== 'pelvis' && pow * m > TEAR[base(c)] * this.plan.tough && this.rng.chance(0.4)) {
        this.lastTear = this.t;
        this.sever(c, { v: _v2.copy(r.vel[n]).multiplyScalar(0.25).add(_v3.set(this.rnd(-1.5, 1.5), this.rnd(1, 3), this.rnd(-1.5, 1.5))) });
      }
    }
  }
  _clack(A, B, J) { // eşya-zemin / eşya-eşya
    const p = A === 'floor' ? B : A;
    if (p === 'floor' || p.muteFloor) return;
    if (p.onFloor && (A === 'floor' || B === 'floor') && J > 4) p.onFloor(J);
    const v = J / (p.mass || 10);
    if (v < 0.8 || this.t - p.lastSound < 0.12) return;
    p.lastSound = this.t;
    const g = Math.min(1, v * 0.13) * Math.min(1, 0.25 + p.mass / 70);
    this.sound(p.snd === 'crunch' || p.snd === 'splat' ? 'thud' : p.snd, g, 1, 0.08);
    if (p.mass > 40 && v > 2.5) {
      this.gore.dust(p.pos, Math.min(14, v * 2), 0.45);
      this.bump(Math.min(0.6, v * p.mass / 2600));
    }
  }

  // ---- adım ----
  _step() {
    this.t += DT; const r = this.rag;
    for (const p of this.props) { p.prevPos.copy(p.pos); p.prevQuat.copy(p.quat); p.age += DT; }
    this._runTasks();
    for (let i = 0; i < this.hooks.length; i++) {
      const h = this.hooks[i];
      h.t += DT;
      if (h.fn(h.t) === false) {
        const k = this.hooks.indexOf(h);
        if (k >= 0) { this.hooks.splice(k, 1); if (k <= i) i--; }
      }
    }
    // yaşam eğrisi
    if (this.t > LIMIT) this.mortal(0.4);
    if (this.dying) {
      const d = this.dying, x = Math.max(0, Math.min(1, (d.end - this.t) / Math.max(0.01, d.end - d.from)));
      r.life = Math.min(r.life, x > 0.5 ? 1 : x * 2);
      if (this.t > d.end - 0.15 && r.balance > 0) r.balance = 0;
      if (r.life <= 0.02 && !this.dead) {
        this.dead = true;
        this.deadAt = this.t;
        r.life = 0;
        this.face('dead');
        this.emit('dead');
        this.twitch = this.rng.int(0, 4);
        this.twitchAt = this.t + this.rnd(0.2, 0.6);
      }
    }
    if (this.dead && this.twitch > 0 && this.t > this.twitchAt) {
      this.twitch--;
      this.twitchAt = this.t + this.rnd(0.18, 0.6);
      const n = this.rng.pick(['handL', 'handR', 'footL', 'footR', 'shinL', 'foreArmR']);
      if (!r.removed.has(n)) r.push(n, _v.set(this.rnd(-0.6, 0.6), this.rnd(0.5, 1.4), this.rnd(-0.6, 0.6)), 0);
    }
    this._contain(); r.step(DT); this.world.step(this.events);
    if (!r.after()) return this._fail(new Error('ragdoll sayısal olarak bozuldu'));
    for (const p of this.props) p.sync();
    this._contacts();
    for (const n of r.torn) { if (this.cuts < this.maxCuts + 3) this.sever(n); }
    // bitiş: ölü, betik bitti, her şey duruldu
    if (this.dead && this.finished) {
      const ls = this.t - this.deadAt > 1.2 ? 0.92 : 0.985;
      this._calmDown(ls);
      if (r.speed() < 0.14 + 0.12 * (this.endWait = (this.endWait || 0) + DT)) this.calm += DT; else this.calm = Math.max(0, this.calm - DT * 2);
    }
    if (this.t >= 6 && this.calm > 0.45) this._finish();
  }
  _calmDown(k) {
    for (const n of PART_NAMES) {
      if (this.rag.removed.has(n)) continue;
      const b = this.rag.body[n];
      if (b.isSleeping()) continue;
      const v = this.rag.vel[n];
      if (Math.abs(v.y) > 1.2) continue;
      const w = b.angvel();
      b.setLinvel({ x: v.x * k, y: v.y, z: v.z * k }, false);
      b.setAngvel({ x: w.x * k, y: w.y * k, z: w.z * k }, false);
    }
  }
  // Arena dışına ve tavana kaçışı yumuşakça engeller
  _contain() {
    const r = this.rag, R0 = ARENA_RADIUS - 1.1;
    for (const n of PART_NAMES) {
      if (r.removed.has(n)) continue; const p = r.pos[n], v = r.vel[n], d = Math.hypot(p.x, p.z); let ch = false, vx = v.x, vy = v.y, vz = v.z;
      if (d > R0) {
        const nx = p.x / d, nz = p.z / d, o = vx * nx + vz * nz, k = Math.min(1, (d - R0) / 1.1);
        if (o > -0.5) {
          const c = d > 7 ? Math.max(0, o) + 1 : Math.max(0, o) * 0.35 * k + k * 0.25;
          vx -= nx * c;
          vz -= nz * c;
          ch = true;
        }
      }
      if (p.y > 3.9 && vy > 2) { vy *= p.y > 5.5 ? 0.86 : 0.95; ch = true; } // kamera kadrajında kalsın
      if (p.y < 0.012 && r.collider[n].collisionGroups() & G_FLOOR) { // ağır eşya zemine gömmesin
        p.y = 0.025;
        r.body[n].setTranslation(p, true);
        vy = Math.max(0, vy);
        ch = true;
      }
      if (ch) r.body[n].setLinvel({ x: vx, y: vy, z: vz }, true);
    }
    for (const q of this.props) {
      if (q.type !== 'dynamic' || q.gone || q.keep) continue;
      const d = Math.hypot(q.pos.x, q.pos.z);
      if (d > R0 + 0.4) {
        const nx = q.pos.x / d, nz = q.pos.z / d, o = q.vel.x * nx + q.vel.z * nz;
        if (o > 0) q.body.setLinvel({ x: q.vel.x - nx * o * 0.3, y: q.vel.y, z: q.vel.z - nz * o * 0.3 }, true);
      }
    }
  }
  _fail(err) {
    if (!this.failed) {
      this.failed = true;
      this.error = err;
      console.error('[DeathSim]', this.plan.cause, this.plan.seed, err);
    }
    this.face('dead');
    this._finish();
  }
  _finish() { if (this._done) return; this._done = true; this.dead = true; this.face('dead'); this.emit('done'); }

  update(dt) {
    if (this.disposed) return;
    dt = Number.isFinite(dt) ? Math.max(0, Math.min(dt, 0.1)) : 0;
    this.wall += dt / Math.max(0.1, this._ts);
    if (this._slow) {
      this._slow.left -= dt / Math.max(0.1, this._ts);
      const s = this._slow;
      if (s.left <= 0) { this._slow = null; this._ts = 1; } else {
        const u = 1 - s.left / s.dur, e = u < 0.1 ? u / 0.1 : u > 0.75 ? (1 - u) / 0.25 : 1;
        this._ts = 1 + (s.scale - 1) * e;
      }
    }
    this._shake = Math.max(0, this._shake - dt * (1.6 + this._shake * 1.5));
    if (!this._done || !this.failed) {
      this.acc = Math.min(this.acc + dt, DT * MAX_STEPS);
      try {
        while (this.acc >= DT - 1e-9) {
          this.acc -= DT;
          if (!this.failed && !(this._done && this.rag.speed() < 0.05)) this._step();
          if (this.failed) { this.acc = 0; break; }
        }
      } catch (err) { this._fail(err); this.acc = 0; }
    }
    if (!this._done && (this.wall >= HARD_LIMIT || this.t >= HARD_LIMIT)) this._finish();
    this._draw(dt, Math.max(0, Math.min(1, this.acc / DT)));
  }
  // Çizimde eklem boşluğunu kapatır: sert darbede çözücü eklemi bir iki kare açar, gözle görülmesin (fiziğe dokunmaz)
  _close(n, w) {
    const r = this.rag, par = SKELETON[n].parent; if (!par || this.stretch || r.severed.has(n) || r.removed.has(par)) return;
    const J = r.joint[n], P = this.view[par];
    _v.copy(J.a1).applyQuaternion(P.quat).add(P.pos).sub(_v2.copy(J.a2).applyQuaternion(w.quat)).sub(w.pos);
    const g = _v.length(); if (g > 0.012) w.pos.addScaledVector(_v, 1 - 0.012 / g);
  }
  _draw(dt, a) {
    const r = this.rag, parts = this.character.parts;
    for (const n of PART_NAMES) {
      const w = this.view[n], o = parts[n], sc = r.shapeScale[n], s0 = this.saved.parts[n].scale;
      if (r.removed.has(n)) { if (!w.gone) { w.gone = true; o.visible = false; } continue; }
      o.visible = !r.hidden;
      w.pos.copy(r.prevPos[n]).lerp(r.pos[n], a); w.quat.copy(r.prevQuat[n]).slerp(r.quat[n], a); if (sc) w.scale.lerp(sc, Math.min(1, dt * 22));
      this._close(n, w);
      if (w.pos.y < 0.02 && this.plan.cause !== 'cukur') w.pos.y = 0.02; // yalnızca çukur gövdeyi zeminin altına alır
      o.position.copy(w.pos).applyQuaternion(this.rootQ).add(this.origin); o.quaternion.copy(this.rootQ).multiply(w.quat);
      if (this.t < this.blend) {
        const k = this.t / this.blend, e = 1 - k * k * (3 - 2 * k);
        o.position.lerp(this.from[n].p, e);
        o.quaternion.slerp(this.from[n].q, e);
      }
      const x = this.stretch; o.scale.set(s0.x * w.scale.x, s0.y * w.scale.y * (x?.[n] || 1), s0.z * w.scale.z);
    }
    for (const p of this.props) {
      if (p.gone) continue;
      if (p.host) {
        const w = this.view[p.host.n]; if (w.gone) { p.remove(); continue; }
        p.rPos.copy(p.host.local).multiply(w.scale).applyQuaternion(w.quat).add(w.pos); p.rQuat.copy(w.quat).multiply(p.host.quat); p.pos.copy(p.rPos); p.quat.copy(p.rQuat);
      } else { p.rPos.copy(p.prevPos).lerp(p.pos, a); p.rQuat.copy(p.prevQuat).slerp(p.quat, a); }
      p.object.position.copy(p.rPos);
      p.object.quaternion.copy(p.rQuat); if (p.wobble) p.object.quaternion.multiply(_q.setFromAxisAngle(_v.set(0, 0, 1), p.wobble));
      const k = p.pop > 0 ? Math.min(1, (p.age + 0.001) / p.pop) : 1, e = k < 1 ? 1 - (1 - k) * (1 - k) + Math.sin(k * Math.PI) * 0.12 : 1;
      p.object.scale.set(p.size * p.scale.x * e, p.size * p.scale.y * e, p.size * p.scale.z * e);
    }
    for (const l of this.links) if (l.on) {
      const A = l.a(), B = l.b(), L = _v.copy(B).sub(A).length();
      l.m.position.copy(A).addScaledVector(_v, 0.5);
      if (L > 1e-4) l.m.quaternion.setFromUnitVectors(UP, _v.divideScalar(L));
      l.m.scale.set(l.width, Math.max(0.001, L), l.width);
    }
    this.gore.update(dt);
    this.character.update?.(dt);
    // kamera odağı: en büyük kalan parça + varsa tehdidin kendisi
    const n = !r.removed.has('chest') ? 'chest' : !r.removed.has('pelvis') ? 'pelvis' : null;
    if (n) _v.copy(this.view[n].pos); else _v.copy(this._f);
    if (n && !r.severed.has('head') && !r.removed.has('head')) _v.lerp(this.view.head.pos, 0.25);
    const fp = typeof this.focusPoint === 'function' ? this.focusPoint() : this.focusPoint;
    if (fp) _v.lerp(fp, this.focusMix);
    _v.y = Math.max(0.45, Math.min(5.5, _v.y));
    const d = Math.hypot(_v.x, _v.z);
    if (d > ARENA_RADIUS) { _v.x *= ARENA_RADIUS / d; _v.z *= ARENA_RADIUS / d; }
    this._f.lerp(_v, 1 - Math.exp(-dt * 7));
    this._focus.copy(this._f).applyQuaternion(this.rootQ).add(this.origin);
  }

  get focus() { return this._focus; }
  get shake() { return this._shake; }
  get timeScale() { return this._done ? 1 : Math.max(0.2, Math.min(1, this._ts)); }
  get done() { return this._done; }

  // Sıradaki ölümün kamerasını kapatmasın diye büyük eşyaları kaldırır; ceset, kan ve küçük parçalar kalır.
  clearBigProps(minRadius = 0.7) {
    if (this.disposed || !this._done) return 0;
    let n = 0;
    for (const p of this.props) if (!p.gone && p.rad > minRadius) { p.remove(); n++; }
    return n;
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    for (const p of this.props) p.object.removeFromParent();
    for (const l of this.links) l.m.removeFromParent();
    for (const t of this.tints?.values() || []) t.dispose();
    for (const q of this.mats || []) q.m.color.copy(q.was);
    this.gore.dispose();
    this.root.removeFromParent();
    const c = this.character, g = c.group, S = this.saved;
    g.position.copy(S.pos);
    g.quaternion.copy(S.quat);
    g.scale.copy(S.scale);
    for (const n of PART_NAMES) {
      const o = c.parts[n];
      o.scale.copy(S.parts[n].scale);
      o.visible = S.parts[n].visible;
      o.position.copy(SKELETON[n].center);
      o.quaternion.identity();
    }
    this.tasks.length = this.hooks.length = this.props.length = this.links.length = 0;
    this.owner.clear();
    this.events.free();
    this.world.free();
    this.world = null;
    this.rag = null;
  }
}

// ====================================================================================================
// SEBEPLER. Her biri bir üreteç: (s: DeathSim, p: plan). Rastgelelik p alanlarından ve s.rng'den gelir.
// ====================================================================================================
const V = (x = 0, y = 0, z = 0) => new Vector3(x, y, z);
const yawQ = (a) => new Quaternion().setFromAxisAngle(UP, a);
const eq = (x, y, z) => new Quaternion().setFromEuler(new Euler(x, y, z, 'YXZ'));
const ease = (k) => k * k * (3 - 2 * k);
const back = (k) => 1 + 2.2 * Math.pow(k - 1, 3) + 1.2 * Math.pow(k - 1, 2);
const lerp = (a, b, k) => a + (b - a) * k;
const CAUSE_FX = {}, CHAIN_FX = {};
const LEGS = ['thighL', 'thighR', 'shinL', 'shinR', 'footL', 'footR'];
const WOOD = [0x8a5a35, 0x6f4326, 0xa5693c], ICE = [0xbfeaff, 0xe6f8ff, 0x7fd2f5], CONFETTI = [0xff5a36, 0x9be22d, 0x3cc8ff, 0xb45cff, 0xffc93c];

// Yönü karakterin ön-arka hattından en az `min` radyan uzağa çeker: büyük eşya, karşıdan bakan kameraya gövdeyi göstersin
const aside = (p, min) => {
  const w = Math.atan2(Math.sin(p.dir), Math.cos(p.dir)), a = Math.min(Math.PI - min, Math.max(min, Math.abs(w)));
  return { ...p, dir: w < 0 ? -a : a };
};

// Altında kalanları pestile çevirir
function pancake(s, axis, { thin = 0.3, spread = 1.35, chance = 0.7, near = null, radius = 0.9 } = {}) {
  let n = 0;
  for (const k of PART_NAMES) {
    if (s.rag.removed.has(k) || !s.rng.chance(chance)) continue;
    if (near && s.rag.pos[k].distanceTo(near) > radius) continue;
    s.rag.flatten(k, axis, thin * s.rnd(0.85, 1.4), spread * s.rnd(0.9, 1.1));
    n++;
  }
  return n;
}
// Düşen eşya hedefi kaçırmasın: yatayda hafifçe takip eder
function homing(s, prop, gain = 2.2, part = 'chest') {
  return s.each(() => {
    if (prop.gone || prop.hits || prop.pos.y < 0.8) return false;
    const t = s.at(part), v = prop.vel;
    prop.body.setLinvel({ x: v.x + ((t.x + prop.aimX - prop.pos.x) * gain - v.x) * 0.12, y: v.y, z: v.z + ((t.z + prop.aimZ - prop.pos.z) * gain - v.z) * 0.12 }, true);
  });
}
function dropOn(s, kind, { h, off = 0.15, spin = 1.5, vy = -2, rot = null, homingGain = 2.2, ...o } = {}) {
  const t = s.at('chest'), q = s.prop(kind, { pos: V(t.x + s.rnd(-off, off), h, t.z + s.rnd(-off, off)), rot: rot || [s.rnd(-0.5, 0.5), s.rnd(0, 6.28), s.rnd(-0.5, 0.5)], vel: V(0, vy, 0), spin: V(s.rnd(-spin, spin), s.rnd(-1, 1), s.rnd(-spin, spin)), ccd: true, pop: 0.12, ...o });
  q.aimX = s.rnd(-off, off); q.aimZ = s.rnd(-off, off); if (homingGain) homing(s, q, homingGain); return q;
}
// Eşyayı parçalarına ayırır
function shatterInto(s, q, list, speed = 3) {
  const out = [], v = q.vel.clone().multiplyScalar(0.25), at = q.pos.clone(), rot = q.quat.clone(); q.remove();
  for (const [kind, x, y, z, o = {}] of list) {
    const pos = V(x, y, z).multiplyScalar(q.size).applyQuaternion(rot).add(at);
    pos.y = Math.max(0.15, pos.y);
    const d = pos.clone().sub(at).normalize();
    out.push(s.prop(kind, { size: q.size, pos, quat: rot.clone(), vel: V(v.x + d.x * speed + s.rnd(-1, 1), Math.abs(v.y) * 0.25 + s.rnd(0.5, 2.6), v.z + d.z * speed + s.rnd(-1, 1)), spin: V(s.rnd(-6, 6), s.rnd(-6, 6), s.rnd(-6, 6)), pop: 0, lethal: 0.35, tear: 0.2, ...o }));
  }
  return out;
}

CAUSE_FX.piyano = function* (s, p) {
  const v = p.variant, sh = s.prop('golge', { type: 'visual', pop: 0 });
  sh.scale.set(0.05, 1, 0.05);
  s.sound('whoosh', 0.5, 0.6);
  yield p.delay * 0.35;
  const q = dropOn(s, 'piyano', { h: s.k(0, 7, 9.5), off: s.k(1, 0.05, 0.4), variant: v, size: p.size * 1.05, lethal: 0.75, tear: 1.1, vy: -1.5 * p.power, spin: s.k(2, 0.3, 2.2) });
  s.notice(() => q.pos, 0.1);
  s.flee(p.dir, 1.5, 0.3);
  s.focusPoint = () => q.pos;
  s.focusMix = 0.22;
  s.each(() => {
    if (q.gone || q.hits) { sh.remove(); return false; }
    const k = Math.max(0.1, 1.1 - q.pos.y / 9);
    sh.move(V(q.pos.x, 0.01, q.pos.z));
    sh.scale.set(k * 1.1, 1, k * 1.1);
  });
  yield [() => q.hits > 0 || q.pos.y < 0.7, 3];
  s.slowmo(0.22, 0.75);
  s.mortal();
  s.trip();
  const at = q.pos.clone();
  for (const [r, g] of [[0.55, 1], [0.7, 0.8], [0.93, 0.8], [1.3, 0.6]]) { s.sound('bell', g, r, 0); s.snd.delete('bell'); }
  s.sound('crunch', 1.1);
  s.bump(0.9);
  yield 0.05;
  const w = v;
  shatterInto(s, q, [['piyano_govde', 0.15, 0, 0.2, { variant: w, lethal: 0.6 }], ['piyano_kapak', 0, 0.3, -0.3, { variant: w }], ['piyano_klavye', 0.4, 0.1, 0.75], ['piyano_klavye', -0.4, 0.1, 0.75], ['piyano_ayak', 0.6, -0.3, 0.4, { variant: w }], ['piyano_ayak', -0.6, -0.3, 0.4, { variant: w }], ['piyano_ayak', -0.2, -0.3, -0.7, { variant: w }]], 2.4 * p.power);
  s.gore.chips(at, 46, { speed: 4.5, size: 0.09, flat: 0.3, long: 2, colors: [0xf7f7f4, 0x23242b, 0xf7f7f4] });
  s.gore.chips(at, 26, { speed: 4, size: 0.12, colors: WOOD, long: 2.4 });
  s.gore.dust(at, 16, 0.6);
  yield s.k(3, 0.12, 0.3);
  pancake(s, UP, { thin: 0.32, chance: s.k(4, 0.45, 0.95), near: V(at.x, 0.2, at.z), radius: 1.2 });
  s.gore.splat(s.at().x, s.at().z, 0.35);
  s.sound('squish', 0.8);
  yield 0.5;
  if (s.cuts < s.maxCuts && s.rng.chance(0.6)) s.sever(p.part, { v: V(s.rnd(-2, 2), 3.5, s.rnd(-2, 2)) });
};

CAUSE_FX.arac = function* (s, p) {
  p = aside(p, 0.6); // tam kameranın önünden gelirse her şeyi örter
  const d = s.dirVec(p.dir), sp = lerp(8.5, 12.5, p.k[0]) * p.power, size = p.size * 0.98, y = 0.83 * size, mode = p.k[1] < 0.4 ? 'fren' : p.k[1] < 0.72 ? 'geri' : 'gec';
  const far = 10.5, pos = d.clone().multiplyScalar(far).setY(y), face = yawQ(p.dir + Math.PI), side = V(d.z, 0, -d.x).multiplyScalar(s.k(2, -0.35, 0.35));
  s.sound('horn', 0.7, s.k(3, 0.9, 1.3));
  s.sound('engine', 0.8);
  const c = s.prop('arac', { type: 'kinematic', pos: pos.add(side), quat: face, size, variant: p.variant, lethal: 0.8, tear: 0.9, friction: 0.35, pop: 0.25, snd: 'crunch' });
  s.notice(() => c.pos, 0.15);
  s.flee(p.dir, 1.6, 0.3);
  s.focusPoint = () => c.pos;
  s.focusMix = 0.18;
  let v = sp * 0.55, along = far, target = sp, tilt = 0, steer = 0, away = false;
  const cur = V(), lat = V(d.z, 0, -d.x);
  const drive = s.each(() => {
    v += Math.max(-34 * DT, Math.min(14 * DT, target - v));
    along -= v * DT;
    tilt += ((target < v - 1 ? 0.07 : target > v + 1 ? -0.05 : 0) - tilt) * 0.15;
    if (!c.hits && along > 1) { const e = lat.dot(s.at()) - lat.dot(side); steer += (Math.max(-1.2, Math.min(1.2, e)) - steer) * 0.06; }
    cur.copy(d).multiplyScalar(along).add(side).addScaledVector(lat, steer);
    cur.y = y + Math.abs(Math.sin(along * 3)) * 0.02;
    c.move(cur, _q.copy(face).multiply(_q2.setFromAxisAngle(_v.set(1, 0, 0), tilt)).clone());
    if (away !== (c.hits > 0 && Math.abs(along) > 4.4)) { away = !away; c.setFilter(G_PROP, away ? G_PROP : G_PROP | G_BODY); } // giderken gövdeyi arena dışına sürüklemesin
    for (const w of c.nodes.teker) w.rotation.x += v * DT / (0.31 * size);
    if (s.fxRng.chance(0.3)) s.gore.smoke(_v.copy(cur).addScaledVector(d, 1.6).setY(0.3), 1, 0.3, 0x55525a, 0.8, 0.4);
  });
  yield [() => c.hits > 0 || along < 0.4, 4];
  s.slowmo(0.28, 0.65);
  s.mortal();
  s.trip();
  s.bump(0.8);
  s.sound('thud', 1.1);
  s.sound('glass', 0.6);
  s.gore.chips(s.at(), 16, { colors: [0xd9f6ff, 0xffffff], size: 0.05, speed: 4 });
  s.rag.push('pelvis', d.clone().multiplyScalar(-sp * 0.35).setY(s.k(4, 1.6, 3.8)));
  s.rag.spin('pelvis', V(lat.x, 0, lat.z).multiplyScalar(-s.k(5, 1.5, 5)));
  s.focusPoint = null;
  yield s.k(6, 0.25, 0.7);
  if (mode === 'gec') { target = sp * 1.1; yield [() => along < -12, 4]; s.stop(drive); c.remove(); return; }
  target = 0;
  s.sound('spring', 0.5, 0.5);
  s.sound('horn', 0.8, 1.1);
  yield 0.9;
  if (mode === 'geri') { // geri gelip bir daha ezer
    yield 0.25;
    for (let i = 0; i < 2; i++) { s.sound('bell', 0.5, 1.6); yield 0.22; }
    const t = s.at('pelvis'), e0 = lat.dot(t) - lat.dot(side);
    target = -5.5 * p.power;
    const h = s.each(() => {
      steer += (e0 - steer) * 0.05;
      const q = s.at('pelvis');
      if (Math.abs(d.dot(q) - along) < 1.1) {
        pancake(s, UP, { thin: 0.35, chance: 0.75, near: q, radius: 0.8 });
        s.gore.burst(q, UP, 60, 4);
        s.sound('crunch', 1);
        s.sound('squish', 1);
        s.bump(0.5);
        return false;
      }
    });
    yield [() => along > 9.5, 3.2];
    s.stop(h);
  } else { yield 0.7; target = -7; yield [() => along > 9.8, 3]; }
  s.stop(drive);
  c.remove();
};

CAUSE_FX.testere = function* (s, p) {
  const flat = p.k[0] < 0.55, d = s.dirVec(p.dir), lat = V(d.z, 0, -d.x), size = p.size * 1.05, R = 0.74 * size, passes = p.k[1] < 0.35 ? 1 : p.k[1] < 0.8 ? 2 : 3;
  const heights = s.rng.shuffle([0.13, 0.47, 0.9, 1.06, 1.24, 1.46]);
  let qRail = null;
  const c = s.prop('testere', { type: 'visual', size, pos: d.clone().multiplyScalar(4.6).setY(flat ? heights[0] : -0.9), quat: flat ? eq(Math.PI / 2, 0, 0) : yawQ(p.dir + Math.PI / 2), pop: 0.2 });
  if (!flat) qRail = s.prop('testere_ray', { type: 'visual', quat: yawQ(p.dir + Math.PI / 2), pop: 0.3 });
  s.notice(() => c.pos, 0.1);
  s.flee(p.dir, 1.5, 0.35);
  s.sound('saw', 0.8);
  let spin = 0, along = 4.6, dir = -1, h = heights[0], off = 0, first = true, v = 0;
  const base0 = c.quat.clone(), n = flat ? UP.clone() : lat.clone();
  s.each(() => { // dönüş + kesme
    if (c.gone) return false; spin += 34 * DT; c.quat.copy(base0).multiply(_q.setFromAxisAngle(_v.set(0, 0, 1), spin));
    for (const k of PART_NAMES) {
      const j = s.rag.joint[k];
      if (!j || s.rag.severed.has(k) || s.rag.removed.has(k) || s.rag.removed.has(SKELETON[k].parent)) continue;
      const w = s.rag.pivotWorld(k, _v2), q = _v3.copy(w).sub(c.pos), dist = q.dot(n);
      if (Math.abs(dist) < 0.09 && q.addScaledVector(n, -dist).length() < R) {
        s.sever(k, { clean: true, v: V(d.x * dir * 1.4 + s.rnd(-0.6, 0.6), flat ? s.rnd(0.8, 2) : s.rnd(1, 3), d.z * dir * 1.4 + s.rnd(-0.6, 0.6)) });
        s.bump(0.45);
        s.slowmo(0.25, 0.5);
        s.gore.sparks(w, 16, 5);
      }
    }
    for (const k of PART_NAMES) {
      if (s.rag.removed.has(k)) continue;
      const q = _v3.copy(s.at(k)).sub(c.pos), dist = q.dot(n);
      if (Math.abs(dist) < 0.12 && q.length() < R * 0.96 && s.rng.chance(0.5)) {
        s.gore.burst(_v2.copy(s.at(k)), _v4.copy(d).multiplyScalar(-dir).setY(1.1), 9, 4.5, 0.4);
        s.sound('saw', 0.9, 0.8, 0.35);
        s.trip(0.15);
        s.mortal();
        s.face('pain');
        s.rag.push(k, _v4.copy(d).multiplyScalar(dir * 0.14).setY(0.05), 0);
      }
    }
    if (!flat && s.fxRng.chance(0.6)) s.gore.sparks(_v2.set(c.pos.x, 0.03, c.pos.z), 2, 3.5);
  });
  const go = s.each(() => {
    v += (lerp(4.2, 7, p.k[2]) * p.power - v) * 0.05;
    along += dir * v * DT;
    const t = s.at('chest'), want = flat ? lat.dot(t) : lat.dot(t) + s.k(3, -0.26, 0.26);
    off += (want - off) * (first ? 0.1 : 0.05);
    c.move(_v4.copy(d).multiplyScalar(along).addScaledVector(lat, off).setY(h).clone());
    if (qRail) qRail.move(_v4.copy(lat).multiplyScalar(off).setY(0).clone());
  });
  if (!flat) { h = -0.7; yield* s.tween(0.35, (k) => { h = lerp(-0.8, s.k(4, 0.1, 0.45) * size, ease(k)); }); }
  for (let i = 0; i < passes; i++) {
    yield [() => along * dir > 3.6, 2.6];
    first = false;
    if (i === passes - 1) break;
    dir *= -1;
    v = 0;
    s.sound('whoosh', 0.7);
    if (flat) {
      const h0 = h, low = s.at('chest').y < 0.6, h1 = low ? Math.max(0.12, s.at('chest').y + s.rnd(-0.06, 0.06)) : heights[i + 1];
      yield* s.tween(0.3, (k) => { h = lerp(h0, h1, ease(k)); });
    }
  }
  s.mortal();
  s.trip(0.1);
  s.stop(go);
  const y0 = c.pos.clone();
  yield* s.tween(0.35, (k) => c.move(V(y0.x, y0.y - ease(k) * (flat ? -0.4 : 1.5), y0.z)));
  s.gore.smoke(c.pos, 4, 0.4);
  c.remove();
  if (qRail) qRail.remove();
};

CAUSE_FX.top = function* (s, p) {
  const d = s.dirVec(p.dir), size = 1.22, L = s.k(0, 3.6, 4.5), el = s.k(1, 0.14, 0.42), hide = [];
  s.gore.dust(V(), 14, 0.5);
  s.sound('thud', 0.8);
  s.rag.look = d.clone().multiplyScalar(4).setY(1.5);
  s.rag.panic = 1;
  s.face('scared');
  const cart = s.prop('top_araba', { type: 'visual', size, quat: yawQ(p.dir) }), pivot = V(0, 0.72, 0), bar = s.prop('top', { type: 'visual', size: size * 1.02, pos: V(0, 0.5, 0) });
  const wall = s.prop('duvar', { type: 'fixed', pos: d.clone().multiplyScalar(L).setY(1.55), quat: yawQ(p.dir + Math.PI), variant: p.variant, lethal: 0.55, tear: 0.75, pop: 0.3, friction: 0.9, snd: 'crack' });
  let ang = 0;
  const axis = V(d.z, 0, -d.x), Q = new Quaternion(), P = V();
  s.rag.force = 'dive';
  for (const k of PART_NAMES) { s.rag.collider[k].setCollisionGroups(groups(G_BODY, G_BODY | G_FLOOR)); hide.push(k); }
  const aim = () => { Q.setFromAxisAngle(axis, ang); P.set(0, 0.42 * size, 0).applyQuaternion(Q).add(pivot); bar.move(P, Q); };
  const pin = s.pin('pelvis', () => {
    aim();
    return { pos: V(0, 0.62 * size, 0).applyQuaternion(Q).add(pivot), quat: Q.clone().multiply(yawQ(p.k[2] * 6.28)) };
  });
  yield 0.35;
  s.sound('drumroll', 0.6);
  const target = Math.PI / 2 - el;
  yield* s.tween(0.75, (k) => { ang = back(k) * target; });
  const fuse = V(0, -0.35 * size, 0).applyQuaternion(Q).add(pivot);
  s.gore.sparks(fuse, 6, 2);
  s.sound('fire', 0.6);
  yield p.delay * 0.7;
  s.gore.sparks(fuse, 8, 2.4);
  yield 0.15;
  const dir = UP.clone().applyQuaternion(Q), sp = lerp(13, 19, p.k[3]) * Math.sqrt(p.power), mouth = V(0, 1.3 * size, 0).applyQuaternion(Q).add(pivot);
  pin.release(dir.clone().multiplyScalar(sp));
  s.rag.spin('pelvis', dir.clone().multiplyScalar(s.k(4, -6, 6)));
  s.sound('explosion', 1.1);
  s.bump(0.8);
  s.slowmo(0.35, 0.4);
  s.gore.flash(mouth, 1.6);
  s.gore.fire(mouth, 10, 0.5, 1, dir.clone().multiplyScalar(4));
  s.gore.smoke(mouth, 10, 0.7, 0x8c8890, 1.6, 0.5, 1.4);
  let rec = 0.35;
  s.each((t) => {
    rec = 0.35 * Math.exp(-t * 6);
    bar.move(P.clone().addScaledVector(dir, -rec), Q);
    cart.move(d.clone().multiplyScalar(-rec * 0.6));
    return t < 1;
  });
  s.rag.force = 'air';
  yield 0.05;
  for (const k of hide) s.rag.collider[k].setCollisionGroups(groups(G_BODY, G_BODY | G_PROP | G_FLOOR));
  yield [() => wall.hits > 0, 1.6];
  s.slowmo(0.2, 0.7);
  s.mortal();
  s.trip();
  s.bump(1);
  s.sound('splat', 1.2);
  s.sound('crack', 0.9);
  s.rag.force = null;
  const nrm = d.clone().negate(), hitAt = s.at('chest').clone(), loc = (w) => V().copy(w).sub(wall.pos).applyQuaternion(wall.quat.clone().invert()).setZ(0.23), nl = V(0, 0, 1);
  for (let i = 0; i < 9; i++) s.gore.stick(wall.ref, loc(hitAt).add(V(s.rnd(-0.5, 0.5), s.rnd(-0.45, 0.45), 0)), nl, s.rnd(0.08, 0.26));
  s.gore.burst(hitAt, nrm, 90, 4.5, 0.9);
  s.gore.gibs(hitAt, nrm.clone().multiplyScalar(3), 7, 3);
  s.gore.chips(hitAt, 18, { colors: [0xb9503a, 0xd8cbb6], size: 0.08, speed: 3 });
  pancake(s, d, { thin: 0.5, spread: 1.18, chance: s.k(5, 0.3, 0.8) });
  const glue = s.k(6, 0.45, 1.0);
  s.each((t) => {
    if (t > glue + 1.1) { return false; }
    const g = t < glue ? 0.96 : 0.55 * (1 - (t - glue) / 1.1);
    for (const k of PART_NAMES) {
      if (s.rag.removed.has(k) || s.rag.severed.has(k)) continue;
      const v = s.rag.vel[k], b = s.rag.body[k];
      b.setLinvel({ x: v.x * (1 - 0.3 * g) + d.x * 0.35 * g, y: v.y * (1 - 0.5 * g) + 9.81 * DT * g - (t > glue ? 0.03 : 0.004), z: v.z * (1 - 0.3 * g) + d.z * 0.35 * g }, true);
    }
    if (s.fxRng.chance(0.35)) {
      const c = s.at(s.fxRng.pick(['chest', 'pelvis', 'head'])), dd = Math.abs(d.dot(c) - L);
      if (dd < 0.7) s.gore.stick(wall.ref, loc(c).add(V(s.fxRng.range(-0.15, 0.15), 0, 0)), nl, s.fxRng.range(0.04, 0.11));
    }
  });
  yield glue + 0.5;
  if (p.k[7] < 0.5) { // duvar da üstüne devrilir
    s.sound('crack', 1);
      const q = wall.quat.clone();
    yield* s.tween(0.3, (k) => { wall.wobble = Math.sin(k * 40) * 0.025 * k; });
    wall.remove();
    const bricks = [];
    for (let r = 0; r < 5; r++) for (let i = 0; i < 4; i++) bricks.push(s.prop('tugla', { size: 1.5, variant: p.variant, pos: V((i - 1.5) * 0.62 + (r % 2) * 0.2, 0.25 + r * 0.6, 0).applyQuaternion(q).addScaledVector(d, L), quat: q, vel: nrm.clone().multiplyScalar(0.6 + r * 0.75).add(V(s.rnd(-0.3, 0.3), 0, s.rnd(-0.3, 0.3))), spin: V(s.rnd(-3, 3), s.rnd(-3, 3), s.rnd(-3, 3)), pop: 0, lethal: 1.6, tear: 0.6 }));
    s.gore.dust(d.clone().multiplyScalar(L), 14, 0.7, 0xc9b9a5);
    s.sound('explosion', 0.4, 0.6);
    yield 1.0;
  } else yield 0.8;
  s.gore.smoke(cart.pos, 6, 0.6, 0x8c8890);
  cart.remove();
  bar.remove();
};

CAUSE_FX.yay = function* (s, p) {
  const size = p.size * 1.15;
  s.prop('taban', { type: 'visual', size, variant: p.variant });
  const plate = s.prop('yay_tabla', { type: 'kinematic', size, variant: p.variant, pos: V(0, -0.09, 0), pop: 0, lethal: 0.12, tear: 0, friction: 0.9 });
  const coil = s.prop('yay_tel', { type: 'visual', size, pop: 0 }), lid = p.k[0] < 0.45 ? s.prop('duvar', { type: 'fixed', pos: V(0, s.k(1, 4.3, 5.2), 0), rot: [Math.PI / 2, s.k(2, 0, 3), 0], variant: p.variant, lethal: 0.7, tear: 0.7, pop: 0.3 }) : null;
  let y = -0.09;
  const setY = () => { coil.scale.y = Math.max(0.02, (y + 0.02) / size); plate.move(V(0, y, 0)); };
  s.each(setY);
  yield p.delay;
  s.rag.panic = 1;
  s.face('scared');
  s.sound('crack', 0.5, 1.5);
  for (let i = 0; i < 10; i++) { y = -0.06 + (i % 2) * 0.03; yield 0.03; }
  const n = 2 + Math.floor(p.k[3] * 2.99);
  let done = false;
  s.focusPoint = () => V(0, 1.6, 0);
  s.focusMix = 0.25;
  for (let i = 0; i < n; i++) {
    const last = i === n - 1, up = (lid ? 10.5 : 8.2) * Math.sqrt(p.power) + i * 0.5, side = last ? s.rnd(1.6, 2.6) : s.rnd(0, 0.35), a = s.rnd(0, 6.28);
    s.sound('spring', 1, 0.8 + i * 0.12);
    s.bump(0.35);
    s.rag.push('pelvis', V(Math.sin(a) * side - s.at('pelvis').x * 0.6, up - Math.max(-4, s.rag.vel.pelvis.y) * 0.8, Math.cos(a) * side - s.at('pelvis').z * 0.6));
    s.rag.spin('pelvis', V(s.rnd(-1, 1), s.rnd(-0.4, 0.4), s.rnd(-1, 1)).multiplyScalar(2 + i * 1.6));
    s.trip();
    s.run((function* () {
      yield* s.tween(0.07, (k) => { y = lerp(-0.06, 0.75, k); });
      yield* s.tween(0.7, (k) => { y = 0.32 + 0.43 * Math.exp(-k * 5) * Math.cos(k * 22); });
    })());
    yield 0.35;
    if (last) break;
    yield [() => {
      const q = s.at('pelvis'), c = s.at('chest');
      if (Math.hypot(q.x, q.z) > 0.95) done = true;
      return done || (Math.min(q.y, c.y) < 0.95 && s.rag.vel.pelvis.y < 1);
    }, 2.6];
    s.gore.burst(s.at('pelvis'), UP, 14, 3);
    if (done) break;
  }
  s.mortal(p.bleed + 1);
  yield [() => s.at('chest').y < 0.7 && s.rag.vel.chest.y < 0.5, 2.6];
  s.slowmo(0.25, 0.5);
  s.mortal();
  s.sound('crunch', 1);
  s.gore.burst(s.at(), UP, 70, 5);
  s.gore.gibs(s.at(), null, 5, 3);
  pancake(s, UP, { thin: 0.55, spread: 1.15, chance: 0.4 });
  s.focusPoint = null;
  yield 0.5;
  if (lid) {
    s.gore.dust(V(0, 0, 0), 4);
    lid.remove();
    s.gore.chips(lid.pos, 20, { colors: [0xb9503a, 0xd8cbb6], size: 0.16, speed: 2, up: -0.3, spread: 0.9 });
  }
};

CAUSE_FX.gulle = function* (s, p) {
  const d = s.dirVec(p.dir), L = 6.3, size = p.size * 1.1, low = s.k(0, 0.75, 1.35), ang = s.k(1, 1.15, 1.45), top = V(0, low + L, 0).addScaledVector(V(d.z, 0, -d.x), s.k(2, -0.25, 0.25));
  const dirA = d.clone().multiplyScalar(Math.sin(ang)).setY(-Math.cos(ang)), q0 = new Quaternion().setFromUnitVectors(V(0, -1, 0), dirA).multiply(yawQ(p.dir + Math.PI));
  const b = s.prop('gulle', { size, variant: p.variant, pos: top.clone().addScaledVector(dirA, L), quat: q0, vel: d.clone().multiplyScalar(-s.k(3, 1, 4) * p.power).setY(-1), damp: 0, adamp: 0.4, ccd: true, lethal: 0.7, tear: 1, mass: 230 });
  const anchor = s.prop('kukla_carpi', { type: 'fixed', size: 0.01, pos: top, solid: false, pop: 0 });
  anchor.object.visible = false;
  const j = s.joint(b, anchor, top), chain = s.link(() => V(0, 0.62 * size, 0).applyQuaternion(b.rQuat).add(b.rPos), () => top, { color: '#6d7686', width: 0.035, mat: 'metal' });
  s.notice(() => b.pos, 0.1);
  s.flee(p.dir, 1.4, 0.2);
  s.sound('whoosh', 0.7, 0.6);
  s.focusPoint = () => b.pos;
  s.focusMix = 0.15;
  yield [() => b.hits > 0, 3];
  s.slowmo(0.25, 0.7);
  s.mortal(p.bleed + 0.8);
  s.trip();
  s.bump(0.9);
  s.sound('crunch', 1.1);
  s.rag.push('pelvis', d.clone().multiplyScalar(-s.k(4, 3, 6)).setY(s.k(5, 1.5, 4)));
  s.rag.spin('pelvis', V(s.rnd(-5, 5), s.rnd(-3, 3), s.rnd(-5, 5)));
  s.focusPoint = null;
  yield 1.0;
  if (p.k[6] < 0.65) { // dönüşte zincir kopar, gülle üstüne iner
    const h = s.each(() => {
      const t = s.at(), v = b.vel;
      b.body.setLinvel({ x: v.x + (t.x - b.pos.x) * 0.06, y: v.y, z: v.z + (t.z - b.pos.z) * 0.06 }, true);
    });
    yield [() => Math.hypot(b.pos.x - s.at().x, b.pos.z - s.at().z) < 0.8 && b.pos.y > 0.9, 2.2];
    s.unjoint(j);
    s.stop(h);
    s.unlink(chain);
    s.sound('crack', 1);
    b.hits = 0;
    b.body.setLinvel({ x: b.vel.x * 0.2, y: -7, z: b.vel.z * 0.2 }, true);
    yield [() => b.hits > 0 || b.pos.y < 0.7 * size, 1.2];
    s.bump(1);
    s.sound('crunch', 1.1);
    s.sound('squish', 1);
    pancake(s, UP, { thin: 0.28, chance: 0.95, near: V(b.pos.x, 0.2, b.pos.z), radius: 0.75 });
    s.gore.burst(V(b.pos.x, 0.15, b.pos.z), UP, 90, 5, 1);
    s.gore.splat(b.pos.x, b.pos.z, 0.5);
    s.slowmo(0.3, 0.4);
    yield 0.6;
  } else { yield 1.6; }
};

CAUSE_FX.yildirim = function* (s, p) {
  const c = s.prop('bulut', { type: 'visual', size: p.size, pos: V(s.k(0, -2, 2), 5.2, s.k(1, -2, 2)), pop: 0.4 }), n = 2 + Math.floor(p.k[2] * 2.99), tip = V();
  s.notice(() => c.pos, 0.2);
  s.sound('wind', 0.5);
  s.each((t) => {
    if (c.gone) return false;
    const h = s.at('head');
    c.move(V(lerp(c.pos.x, h.x, 0.05), 4.3 + Math.sin(t * 2) * 0.08, lerp(c.pos.z, h.z - 0.1, 0.05)), yawQ(Math.sin(t) * 0.3));
  });
  yield p.delay;
  s.focusPoint = () => c.pos;
  s.focusMix = 0.2;
  for (let i = 0; i < n; i++) {
    const t = s.rag.severed.has('head') ? 'chest' : 'head';
    s.sound('zap', 1.1, s.rnd(0.8, 1.2), 0);
    s.sound('explosion', 0.6, 1.5);
    s.bump(0.7);
    s.slowmo(0.35, 0.3);
    s.rag.force = 'shock';
    s.face('pain');
    s.rag.balance = 1;
    const dur = s.rnd(0.35, 0.95);
    s.each((q) => {
      if (q > dur) return false;
      if (s.fxRng.chance(0.4)) {
        tip.copy(s.at(t));
        tip.y += 0.15;
        s.gore.bolt(c.pos, tip, { width: 0.045, jag: 0.45, life: 0.09 });
      }
      if (s.fxRng.chance(0.5)) {
        const a = s.fxRng.pick(PART_NAMES), b = s.fxRng.pick(PART_NAMES);
        s.gore.bolt(s.at(a), s.at(b), { width: 0.014, jag: 0.2, life: 0.06, color: 0xd9f2ff });
      }
      if (s.fxRng.chance(0.3)) s.gore.sparks(s.at(s.fxRng.pick(PART_NAMES)), 5, 3.5, 0x9fe3ff);
      s.gore.smoke(s.at('chest'), 0.35, 0.35, 0x3a3a42, 1, 1);
      s.sound('zap', 0.4, 1.3, 0.2);
    });
    s.gore.flash(s.at(t), 1.8, 0xbfe6ff, 0.12);
    s.tint(0x14110f, 0.35 + 0.5 * (i + 1) / n, 0.3);
    yield dur;
    s.gore.burst(s.at(t), UP, 26, 4);
    if (i < n - 1) { s.rag.force = null; s.rag.balance = 0.55; s.rag.panic = 1; yield s.rnd(0.3, 0.7); }
  }
  s.mortal(p.bleed);
  const cuts = Math.min(3, p.limbs);
  for (let i = 0; i < cuts; i++) {
    const q = i ? s.rng.pick(['handL', 'handR', 'foreArmL', 'foreArmR', 'head', 'footL', 'shinR']) : p.part;
    s.sever(q, { v: V(s.rnd(-3, 3), s.rnd(3, 6), s.rnd(-3, 3)), quiet: i > 0 });
  }
  if (p.k[3] < 0.5) {
    s.freeze(2.4);
    s.trip();
    s.rag.push('chest', s.dirVec(p.dir).multiplyScalar(0.9));
    yield 1.1;
    s.rag.force = null;
  } else {
    s.rag.force = null;
    s.rag.balance = 0.4;
    yield 0.9;
  }
  s.each((t) => {
    if (t > 3) return false;
    if (s.fxRng.chance(0.25)) s.gore.smoke(s.at(s.fxRng.pick(['head', 'chest', 'pelvis'])), 1, 0.28, 0x4a4a52, 1.4, 1);
  });
  s.focusPoint = null;
  s.gore.smoke(c.pos, 8, 0.7, 0x5a5e70);
  c.remove();
};

CAUSE_FX.meteor = function* (s, p) {
  const d = s.dirVec(p.dir), sp = s.k(0, 12, 17), el = s.k(1, 0.75, 1.15), vd = d.clone().multiplyScalar(-Math.cos(el)).setY(-Math.sin(el)), T = 0.85 + p.delay * 0.45, near = s.k(2, 0.15, 0.7), hitP = V(), start = V();
  const m = s.prop('meteor', { type: 'visual', size: p.size * 0.95, pos: vd.clone().multiplyScalar(-sp * T).setY(12), pop: 0, solid: false });
  s.notice(() => m.pos, 0.1);
  s.flee(p.dir, 2, 0.15);
  s.sound('fire', 0.8, 0.7);
  s.sound('whoosh', 0.9, 0.5);
  hitP.copy(s.at()).setY(0.35).addScaledVector(d, near);
  let t0 = 0;
  const w = V(s.rnd(-5, 5), s.rnd(-5, 5), s.rnd(-5, 5));
  s.focusPoint = () => m.pos;
  s.focusMix = 0.2;
  s.each((t) => {
    if (m.gone) return false;
    t0 = t;
    const c = s.at();
    if (t < T * 0.8) {
      hitP.x = lerp(hitP.x, c.x + d.x * near, 0.08);
      hitP.z = lerp(hitP.z, c.z + d.z * near, 0.08);
    }
    start.copy(hitP).addScaledVector(vd, -sp * Math.max(0, T - t));
    m.move(start.clone(), _q.setFromEuler(_e.set(w.x * t, w.y * t, w.z * t)).clone());
    s.gore.fire(m.pos, 3, 0.75, 0.6, vd.clone().multiplyScalar(-3));
    s.gore.smoke(m.pos, 1.2, 0.8, 0x3a2f2f, 1.4, 0.3);
    if (s.fxRng.chance(0.5)) s.gore.sparks(m.pos, 3, 4, 0xff8a3a, vd.clone().negate());
  });
  yield [() => t0 >= T, 4];
  const at = hitP.clone();
  m.remove();
  s.prop('krater', { type: 'visual', pos: at.clone().setY(0), size: p.size * 1.1, pop: 0.08 });
  s.slowmo(0.2, 0.75);
  s.explode(at.clone().setY(0.15), { speed: s.k(3, 7.5, 11.5) * p.power, radius: 3, cut: 0.35 + 0.3 * p.k[4], big: 1.5, max: p.limbs + 1, up: 0.8 });
  s.mortal();
  s.tint(0x1b1412, 0.55, 0.4);
  s.focusPoint = null;
  s.sound('scream', 0.8);
  for (let i = 0; i < 9; i++) {
    const a = s.rnd(0, 6.28), v = s.rnd(2, 6);
    s.prop('kaya', { size: s.rnd(0.6, 1.4), pos: V(at.x + Math.sin(a) * 0.5, 0.4, at.z + Math.cos(a) * 0.5), vel: V(Math.sin(a) * v, s.rnd(3, 7), Math.cos(a) * v), spin: V(s.rnd(-9, 9), s.rnd(-9, 9), 0), pop: 0, lethal: 0.8, tear: 0.3 });
  }
  s.each((t) => {
    if (t > 3.2) return false;
    if (s.fxRng.chance(0.55 * (1 - t / 3.4))) {
      const a = s.fxRng.range(0, 6.28), r = s.fxRng.range(0, 0.9);
      s.gore.fire(_v.set(at.x + Math.sin(a) * r, 0.08, at.z + Math.cos(a) * r), 2, 0.34, 1.5);
    }
    if (t < 2 && s.fxRng.chance(0.4)) s.gore.fire(s.at('chest'), 1, 0.25, 1.4);
    if (s.fxRng.chance(0.2)) s.gore.smoke(at, 1, 0.6, 0x2a2628, 2, 1.2);
  });
  yield 1.7;
};

CAUSE_FX.yumruk = function* (s, p) {
  const n = 1 + Math.floor(p.k[0] * 2.99), size = p.size;
  yield p.delay * 0.8;
  s.rag.panic = 1;
  s.sound('crack', 0.6, 0.8);
  s.gore.dust(V(), 8, 0.3, 0x8d7a66);
  s.bump(0.25);
  s.rag.look = V(0, 0, 0.3);
  s.face('scared');
  yield s.k(1, 0.25, 0.6);
  for (let i = 0; i < n; i++) {
    const t = s.at(i ? 'chest' : 'pelvis'), a = s.rnd(0, 6.28), tilt = s.rnd(0, 0.3), ax = V(Math.cos(a), 0, -Math.sin(a)), q = new Quaternion().setFromAxisAngle(ax, tilt).multiply(yawQ(p.dir + i)), ud = UP.clone().applyQuaternion(q), at = V(t.x, 0, t.z), reach = i ? 1.25 : 1.0;
    s.prop('toprak', { type: 'visual', pos: at.clone(), size: size * 0.85, pop: 0.06 });
    const f = s.prop('yumruk', { type: 'kinematic', size, variant: p.variant, pos: at.clone().addScaledVector(ud, -0.75 * size), quat: q, pop: 0, lethal: 0.5, tear: 0.7 });
    s.sound('explosion', 0.6, 1.4);
    s.gore.chips(at, 20, { colors: [0x5b4030, 0x48321f, 0x8d7a66], size: 0.1, speed: 4 });
    f.setFilter(G_PROP, G_PROP); // hızı betik verir; çarpışma ancak yumruk durunca açılır
    let h = -0.75 * size;
    const mv = s.each(() => { f.move(at.clone().addScaledVector(ud, h)); return !f.gone; });
    s.run((function* () {
      yield* s.tween(0.1, (k) => { h = lerp(-0.75 * size, reach, k); });
      yield 0.12;
      f.setFilter(G_PROP, G_PROP | G_BODY);
      yield 0.33;
      for (let k = 0; k < 14; k++) { h = reach + Math.sin(k * 0.9) * 0.05; yield 0.03; }
      yield* s.tween(0.5, (k) => { h = lerp(reach, -1.1 * size, ease(k)); });
      s.stop(mv);
      f.remove();
    })());
    yield 0.05;
    s.slowmo(0.25, i ? 0.35 : 0.6);
    s.trip();
    s.rag.push('pelvis', ud.clone().multiplyScalar(s.k(2, 6.2, 7.8) * Math.sqrt(p.power)).add(V(s.rnd(-0.8, 0.8), 0, s.rnd(-0.8, 0.8))));
    s.rag.spin('pelvis', V(s.rnd(-7, 7), s.rnd(-3, 3), s.rnd(-7, 7)));
    s.sound('thud', 1.2);
    s.sound('crunch', 0.8);
    s.bump(0.8);
    s.gore.burst(s.at('head'), UP, 34, 5);
    s.hurt(60);
    s.mortal(p.bleed + 1.4);
    if (i === n - 1 && p.limbs) s.sever(p.part, { v: ud.clone().multiplyScalar(3) });
    yield 0.35;
    yield [() => s.at('chest').y < (i < n - 1 ? 1.35 : 0.6) && s.rag.vel.chest.y < 1, 2.4];
  }
  s.mortal();
  s.bump(0.6);
  s.sound('splat', 1);
  s.gore.burst(s.at(), UP, 50, 4.5);
  yield 0.7;
};

CAUSE_FX.kazik = function* (s, p) {
  yield p.delay;
  const size = p.size * 1.05, top = 0.8 * size;
  s.sound('crack', 0.5, 1.7);
  s.rag.look = V(0, 0, 0.2);
  s.rag.panic = 1;
  s.face('scared');
  yield s.k(0, 0.12, 0.4);
  const k = s.prop('kaziklar', { type: 'kinematic', size, variant: p.variant, pos: V(0, -1.15 * size, 0), quat: yawQ(p.dir), pop: 0 });
  let y = -1.15 * size;
  s.each(() => { k.move(V(0, y, 0)); return !k.gone; });
  s.run(s.tween(0.07, (q) => { y = lerp(-1.15 * size, 0, q); }));
  s.sound('slice', 1.1);
  s.sound('squish', 0.8);
  s.bump(0.7);
  s.slowmo(0.22, 0.6);
  s.trip();
  s.gore.burst(V(0, 0.3, 0), UP, 60, 5, 0.6);
  s.rag.push('pelvis', V(s.rnd(-0.5, 0.5), s.k(1, 4.2, 6.2), s.rnd(-0.5, 0.5)));
  s.rag.spin('pelvis', V(s.rnd(-1, 1), s.rnd(-0.3, 0.3), s.rnd(-1, 1)).normalize().multiplyScalar(s.k(2, 1.5, 3.4)));
  for (const f of ['footL', 'footR']) s.wound(f, { p: 0.5 });
  s.face('pain');
  s.sound('scream', 0.8);
  yield 0.45;
  const js = [];
  const maxJ = 3 + Math.floor(p.k[3] * 3);
  const h = s.each(() => {
    for (const n of s.rng.shuffle(['chest', 'pelvis', 'head', 'thighL', 'thighR', 'upperArmL', 'upperArmR', 'shinL', 'shinR'])) {
      if (js.length >= maxJ || js.some((o) => o.n === n) || s.rag.severed.has(n)) continue;
      const q = s.at(n);
      if (q.y < top * 0.78 && s.rag.vel[n].y < 0 && Math.max(Math.abs(q.x), Math.abs(q.z)) < 0.78 * size) {
        js.push({ n, j: s.joint(n, k, q, js.length ? 'spherical' : 'fixed') });
        s.wound(n, { p: 0.8, dir: V(s.rnd(-0.3, 0.3), 1, s.rnd(-0.3, 0.3)) });
        s.gore.burst(q, UP, 44, 5, 0.5);
        s.gore.gibs(q, null, 3, 3);
        s.sound('squish', 1);
        s.sound('slice', 0.8, 0.8);
        s.bump(0.5);
        s.mortal(p.bleed + 0.6);
      }
    }
  });
  yield [() => js.length > 1, 1.8];
  s.slowmo(0.3, 0.4);
  s.mortal();
  yield s.k(4, 0.9, 1.9);
  s.stop(h);
  if (p.k[5] < 0.4 && p.limbs) s.sever(p.part, { v: V(0, 2, 0) });
  if (p.k[6] < 0.75) {
    s.sound('crack', 0.6, 0.8);
    const y0 = y;
    yield* s.tween(0.5, (q) => { y = lerp(y0, 0.35, Math.sin(q * Math.PI)); });
    for (const o of js) s.unjoint(o.j);
    yield* s.tween(0.25, (q) => { y = lerp(0, -1.2 * size, q); });
    k.remove();
    s.rag.push('pelvis', V(s.rnd(-1, 1), 1.2, s.rnd(-1, 1)));
    yield 0.6;
  } else yield 0.8;
};

CAUSE_FX.roket = function* (s, p) {
  s.gore.smoke(s.at(), 6, 0.4, 0xc9c6d2);
  s.sound('spring', 0.5, 1.4);
  const c = s.at('chest'), r = s.prop('roket', { size: p.size * 1.1, variant: p.variant, pos: V(0, c.y, -0.27).applyQuaternion(s.rag.quat.chest).setY(0).add(V(c.x, c.y, c.z)), quat: s.rag.quat.chest, ghost: true, mass: 2, pop: 0.2 });
  let j = s.joint('chest', r, c, 'fixed');
  for (const y of [0.1, -0.1]) for (const x of [-0.2, 0.2]) s.link(() => V(x * 0.55, y, 0.02).applyQuaternion(r.rQuat).add(r.rPos), () => V(x, y * 0.9, 0.12).applyQuaternion(s.view.chest.quat).add(s.view.chest.pos), { color: '#e8e4da', width: 0.018 });
  const tail = V(), ax = V(), out = () => tail.set(0, -0.5, 0).applyQuaternion(r.quat).add(r.pos);
  s.rag.look = () => s.at('chest');
  s.rag.panic = 0.9;
  yield 0.3;
  s.face('scared');
  s.sound('fire', 0.8, 1.3);
  s.each((t) => { if (r.gone || t > p.delay) return false; s.gore.sparks(out(), 2, 2); });
  yield p.delay;
  s.sound('whoosh', 1.1, 0.8);
  s.sound('scream', 0.9);
  s.bump(0.6);
  s.gore.smoke(V(0, 0.1, 0), 12, 0.7, 0xd8d4dc, 1.6, 0.4, 2);
  s.trip();
  s.rag.force = 'air';
  const T = s.k(0, 1.7, 2.9), w1 = s.k(1, 2, 5), w2 = s.k(2, 2, 5), wob = s.k(3, 5, 12);
  s.mortal(T + p.bleed);
  s.focusMix = 0.3;
  s.focusPoint = () => V(0, 1.2, 0);
  s.each((t) => { // itki: roketin burnu yönünde, arena içinde kalacak şekilde savrulur
    if (r.gone || t > T) return false;
    const pc = s.at('chest'), v = s.rag.vel.chest;
    ax.copy(UP).applyQuaternion(r.quat);
    const want = _v2.set(Math.sin(t * w1 + p.dir) * 0.9 - pc.x * 0.42, lerp(0.7, -0.2, t / T) + (2.6 - pc.y) * 0.45 + Math.sin(t * w2) * 0.6, Math.cos(t * w1 * 0.8 + p.dir) * 0.9 - pc.z * 0.42).normalize();
    const g = 26 * p.power;
    for (const n of s.rag.cluster('chest')) {
      const q = s.rag.vel[n];
      s.rag.body[n].setLinvel({ x: q.x + want.x * g * DT - v.x * 0.012, y: q.y + (want.y * g + 5) * DT - v.y * 0.012, z: q.z + want.z * g * DT - v.z * 0.012 }, true);
    }
    _v3.copy(ax).cross(want).multiplyScalar(wob);
    const a = s.rag.body.chest.angvel();
    s.rag.body.chest.setAngvel({ x: lerp(a.x, _v3.x, 0.2), y: lerp(a.y, _v3.y, 0.2), z: lerp(a.z, _v3.z, 0.2) }, true);
    const o = out(), bk = ax.clone().multiplyScalar(-4);
    s.gore.fire(o, 3, 0.36, 0, bk);
    s.gore.smoke(o, 1.3, 0.4, 0xcfccd6, 1.3, 0.2);
    if (s.fxRng.chance(0.4)) s.gore.sparks(o, 3, 3, 0xffb347, ax.clone().negate());
    s.sound('fire', 0.5, 1.4, 0.3);
  });
  yield T * 0.95;
  if (p.k[4] < 0.55) { yield [() => s.at('chest').y < 1 || s.at('chest').y > 4, 0.5]; }
  const at = r.pos.clone();
  s.unjoint(j);
  for (const l of s.links) if (l.on) s.unlink(l);
  r.remove();
  s.rag.force = null;
  s.slowmo(0.22, 0.65);
  s.explode(at.addScaledVector(V(s.rnd(-1, 1), -0.6, s.rnd(-1, 1)), 0.4), { speed: s.k(5, 5, 9), radius: 2.4, cut: 0.55, max: p.limbs + 1, big: 1.25, up: 0.2 });
  s.gore.sparks(at, 60, 8, [0xff5a36, 0x3cc8ff, 0xb45cff][p.variant % 3]);
  s.gore.sparks(at, 40, 5, 0xffc93c);
  s.tint(0x1b1412, 0.5, 0.3);
  s.focusPoint = null;
  s.mortal();
  yield [() => s.at('chest').y < 0.6, 2];
  yield 0.6;
};

CAUSE_FX.balon = function* (s, p) {
  const where = p.k[0] < 0.35 ? s.rng.pick(['footL', 'footR']) : p.k[0] < 0.7 ? s.rng.pick(['handL', 'handR']) : p.k[0] < 0.85 ? 'head' : 'pelvis', n = 5 + Math.floor(p.k[1] * 3), B = [];
  let on = n;
  const tie = () => s.view[where].pos;
  s.face('happy');
  s.sound('bounce', 0.4, 1.8);
  for (let i = 0; i < n; i++) {
    const a = i / n * 6.28, b = s.prop('balon', { type: 'visual', variant: p.variant + i, size: p.size * s.rnd(0.95, 1.25), pos: V(Math.sin(a) * 0.25, 0.5, Math.cos(a) * 0.25), pop: 0.35, solid: false });
    b.off = V(Math.sin(a) * 0.3 * (0.6 + (i % 2) * 0.5), 1.15 + (i % 3) * 0.24, Math.cos(a) * 0.3 * (0.6 + (i % 2) * 0.5));
    b.rope = s.link(() => V(0, -0.28 * b.size, 0).applyQuaternion(b.rQuat).add(b.rPos), tie, { width: 0.006, color: '#f4f4f4' });
    b.vv = V();
    B.push(b);
  }
  s.each((t) => {
    for (const b of B) {
      if (b.gone) continue;
      const g = _v2.copy(s.at(where)).add(b.off);
      g.x += Math.sin(t * 1.7 + b.off.x * 9) * 0.07;
      b.vv.addScaledVector(_v3.copy(g).sub(b.pos), 0.35).multiplyScalar(0.8);
      const lean = _q.setFromEuler(_e.set((s.at(where).z - b.pos.z) * -0.4, 0, (s.at(where).x - b.pos.x) * 0.4));
      b.move(b.pos.clone().addScaledVector(b.vv, DT * 6), lean.clone());
    }
  });
  yield p.delay * 0.7;
  const H = s.k(2, 4, 5.6), drift = s.dirVec(p.dir).multiplyScalar(s.k(3, 0.1, 0.55));
  let up = 0;
  s.trip();
  s.rag.force = 'air';
  s.face('scared');
  s.rag.panic = 1;
  s.sound('gasp', 0.8);
  const lift = s.each(() => {
    up += 0.02;
    const k = on / n, t = s.at(where), v = s.rag.vel[where], vy = Math.min(1.9, up) * (t.y > H ? 0 : 1) * k - (1 - k) * 2.2;
    s.rag.push(where, V((drift.x - v.x) * 0.08, 0, (drift.z - v.z) * 0.08), 0);
    for (const m of s.rag.cluster(where)) {
      const q = s.rag.vel[m];
      s.rag.body[m].setLinvel({ x: q.x * 0.995, y: q.y + 9.81 * DT * 0.82 * Math.min(1, k + 0.25), z: q.z * 0.995 }, true);
    }
    const b = s.rag.body[where], q = b.linvel();
    b.setLinvel({ x: q.x, y: q.y + (vy + 0.8 - q.y) * 0.5, z: q.z }, true);
  });
  yield [() => s.at(where).y > H - 0.4, 3.4];
  const pop = (b) => {
    const c = [0xff5a36, 0x9be22d, 0x3cc8ff, 0xb45cff, 0xffc93c, 0xff8fb8][(b.spec.key.split(':')[1] | 0) % 6];
    s.gore.chips(b.pos, 9, { colors: [c], size: 0.07, speed: 3, flutter: 0.5 });
    s.sound('crack', 0.9, 1.8, 0);
    s.sound('bounce', 0.7, 2, 0);
    s.unlink(b.rope);
    b.remove();
    on--;
  };
  s.rag.look = () => s.at(where);
  let gap = s.k(4, 0.25, 0.5);
  for (const b of B.slice(0, n - 1)) {
    pop(b);
    yield gap;
    gap *= 0.7;
  }
  yield s.k(5, 0.05, 0.5);
  s.sound('scream', 1);
  pop(B[n - 1]);
  s.stop(lift);
  s.rag.push('pelvis', V(0, -s.k(6, 0.5, 4), 0));
  s.rag.spin('pelvis', V(s.rnd(-3, 3), 0, s.rnd(-3, 3)));
  yield [() => s.at('chest').y < 0.65 || s.at('head').y < 0.4, 2.4];
  s.rag.force = null;
  s.slowmo(0.2, 0.7);
  s.mortal();
  s.bump(0.9);
  s.sound('splat', 1.2);
  s.sound('crunch', 1);
  const c = s.at();
  s.gore.burst(c, UP, 110, 5.5, 1);
  s.gore.gibs(c, null, 9, 4);
  s.gore.boneBits(c, null, 3);
  s.gore.splat(c.x, c.z, 0.45);
  pancake(s, UP, { thin: 0.42, spread: 1.22, chance: 0.6 });
  if (p.limbs) s.sever(p.part, { v: V(s.rnd(-2, 2), 4, s.rnd(-2, 2)) });
  yield 0.6;
};

CAUSE_FX.bowling = function* (s, p) {
  const d = s.dirVec(p.dir), lat = V(d.z, 0, -d.x), size = p.size * 1.05, R = 0.62 * size, sp = lerp(7.5, 11, p.k[0]) * p.power, pins = [];
  for (let r = 1; r < 4; r++) for (let i = 0; i <= r; i++) {
    const q = d.clone().multiplyScalar(-r * 0.72).addScaledVector(lat, (i - r / 2) * 0.72);
    pins.push(s.prop('labut', { size: 1.35, pos: V(q.x, 0.57, q.z), pop: 0.15 + r * 0.05, lethal: 0.8, tear: 0.2 }));
  }
  s.sound('bell', 0.4, 1.4);
  s.face('happy');
  yield p.delay * 0.25;
  const b = s.prop('bowling', { size, variant: p.variant, pos: d.clone().multiplyScalar(6.6).setY(R + 0.02), vel: d.clone().multiplyScalar(-sp), spin: lat.clone().multiplyScalar(-sp / R), ccd: true, damp: 0, adamp: 0, lethal: 0.55, tear: 0.8, mass: 190, pop: 0.2, keep: true });
  s.notice(() => b.pos, 0.05);
  s.flee(p.dir, 1.8, 0.1);
  s.sound('engine', 0.4, 0.5);
  s.focusPoint = () => b.pos;
  s.focusMix = 0.12;
  let roll = true;
  s.each(() => {
    if (b.gone) return false;
    if (roll) {
      const v = b.vel, e = lat.dot(s.at()) - lat.dot(b.pos), k = b.hits ? 0 : 0.05;
      b.body.setLinvel({ x: v.x + lat.x * e * k * 3, y: v.y, z: v.z + lat.z * e * k * 3 }, true);
      if (b.hits && -d.dot(v) < sp * 0.45) b.body.setLinvel({ x: v.x - d.x * 0.5, y: v.y, z: v.z - d.z * 0.5 }, true);
      s.sound('thud', 0.25, 0.7, 0.18);
    }
  });
  yield [() => b.hits > 0, 3];
  s.slowmo(0.25, 0.6);
  s.mortal(p.bleed + 0.4);
  s.trip();
  s.bump(0.9);
  s.sound('crack', 1.1);
  s.sound('crunch', 0.8);
  const over = p.k[1] < 0.6;
  if (over) s.rag.push('pelvis', d.clone().multiplyScalar(-1.5).setY(-3)); else {
    s.rag.push('pelvis', d.clone().multiplyScalar(-4).setY(s.k(2, 3, 6)));
    s.rag.spin('pelvis', V(s.rnd(-6, 6), s.rnd(-4, 4), s.rnd(-6, 6)));
  }
  const h = s.each(() => {
    for (const n of PART_NAMES) {
      const q = s.at(n), dd = Math.hypot(q.x - b.pos.x, q.z - b.pos.z);
      if (dd < R * 0.75 && q.y < 0.5 && !(s.rag.shapeScale[n]?.y < 0.95 || s.rag.shapeScale[n]?.z < 0.95 || s.rag.shapeScale[n]?.x < 0.95)) {
        s.rag.flatten(n, UP, 0.25, 1.35);
        s.gore.burst(q, _v4.copy(d).multiplyScalar(-1).setY(0.6), 16, 4);
        s.gore.splat(q.x, q.z, 0.14);
        s.sound('squish', 0.9, 1, 0.1);
      }
    }
  });
  yield [() => -d.dot(b.pos) > 4.6 || b.vel.length() < 0.8, 2.6];
  s.sound('clap', 0.5);
  s.focusPoint = null;
  roll = false;
  s.stop(h);
  if (p.k[3] < 0.4 && b.pos.length() < 8) {
    b.hits = 0;
    b.body.setLinvel(V().copy(s.at()).sub(b.pos).setY(0).normalize().multiplyScalar(5), true);
    s.sound('laugh', 0.4);
    const g = s.each(() => {
      for (const n of PART_NAMES) {
        const q = s.at(n);
        if (Math.hypot(q.x - b.pos.x, q.z - b.pos.z) < R * 0.7 && q.y < 0.5) s.rag.flatten(n, UP, 0.25, 1.35);
      }
    });
    yield 1.7;
    s.stop(g);
  }
  b.keep = false;
  b.body.setLinearDamping(0.5);
  b.body.setAngularDamping(0.8);
  yield 0.3;
};

CAUSE_FX.pres = function* (s, p) {
  p = aside(p, 1.15);
  const d = s.dirVec(p.dir), size = p.size * 1.02, W = [];
  let gap = 2.1;
  const T = 0.32 * size;
  for (const k of [1, -1]) W.push({ k, w: s.prop('pres', { type: 'kinematic', size, variant: p.variant, pos: d.clone().multiplyScalar(k * (gap / 2 + T / 2 + 1)).setY(1.08 * size), quat: yawQ(p.dir + (k > 0 ? Math.PI : 0)), lethal: 0.06, tear: 0, friction: 0.7, pop: 0.3 }) });
  s.notice(() => V().copy(W[0].w.pos), 0.1);
  s.each(() => {
    for (const o of W) if (!o.w.gone) o.w.move(d.clone().multiplyScalar(o.k * (gap / 2 + T * 0.55)).setY(1.08 * size));
    return !W[0].w.gone;
  });
  s.sound('engine', 0.7, 0.6);
  s.rag.panic = 1;
  const g1 = s.k(0, 0.62, 0.85);
  const push = () => {
    s.rag.reach.L = V().copy(s.at()).addScaledVector(d, gap / 2).add(V(d.z * 0.22, 0.15, -d.x * 0.22));
    s.rag.reach.R = V().copy(s.at()).addScaledVector(d, -gap / 2).add(V(-d.z * 0.22, 0.15, d.x * 0.22));
  };
  const hp = s.each(push);
  yield* s.tween(0.5 + p.delay * 0.55, (k) => { gap = lerp(2.1, g1, ease(k)); });
  s.face('pain');
  s.sound('scream', 0.8);
  for (let i = 0; i < 10; i++) { gap = g1 + Math.sin(i * 2.2) * 0.02; yield 0.045; }
  s.stop(hp);
  s.rag.reach.L = s.rag.reach.R = null;
  s.freeze(1.2);
  const flat = (th, sp) => {
    for (const n of PART_NAMES) if (!s.rag.removed.has(n)) s.rag.flatten(n, d, th * s.rnd(0.9, 1.1), sp, true);
  };
  let st = 0;
  s.mortal(p.bleed + 0.6);
  s.sound('crunch', 1.1);
  yield* s.tween(s.k(1, 0.12, 0.45), (k) => {
    gap = lerp(g1, 0.12, k * k);
    const q = k < 0.35 ? 0 : k < 0.6 ? 1 : k < 0.85 ? 2 : 3;
    if (q > st) {
      st = q;
      flat([1, 0.62, 0.36, 0.17][q], [1, 1.1, 1.22, 1.36][q]);
      s.sound('squish', 0.9, 1.1 - q * 0.1, 0);
      s.bump(0.4 + q * 0.15);
      for (const n of ['head', 'chest', 'pelvis', p.part]) s.gore.burst(s.at(n), V(d.z * (q % 2 ? 1 : -1), 0.5, -d.x * (q % 2 ? 1 : -1)), 30, 5.5, 0.35);
    }
  });
  if (st < 3) flat(0.17, 1.36);
  s.slowmo(0.25, 0.6);
  s.bump(1);
  s.sound('thud', 1.2, 0.7);
  for (const o of W) for (let i = 0; i < 6; i++) s.gore.stick(o.w.ref, V(s.rnd(-0.3, 0.3), s.rnd(-0.8, 0.6), 0.17).multiplyScalar(size), V(0, 0, 1), s.rnd(0.08, 0.22));
  s.gore.gibs(s.at(), null, 7, 3.5);
  for (const n of ['chest', 'pelvis', 'thighL', 'thighR', 'head']) s.gore.splat(s.at(n).x + s.rnd(-0.2, 0.2), s.at(n).z + s.rnd(-0.2, 0.2), 0.16);
  yield s.k(2, 0.3, 0.7);
  s.sound('engine', 0.6, 0.8);
  s.rag.stiffTone = 2.6;
  s.rag.balance = 1;
  s.dying.end = Math.max(s.dying.end, s.t + 1.6);
  const g0 = gap;
  yield* s.tween(0.6, (k) => { gap = lerp(g0, 2.4, ease(k)); });
  s.face('dead');
  yield s.k(3, 0.2, 0.7); // kağıt gibi ayakta kalır, sonra devrilir
  s.trip();
  s.rag.push('chest', d.clone().multiplyScalar((p.side > 0 ? 1 : -1) * 0.7));
  if (p.limbs > 1) s.sever(p.part, { v: V(0, 0.6, 0) });
  s.sound('whoosh', 0.4, 0.7);
  yield 0.35;
  s.rag.force = null;
  s.mortal(0.5);
  yield 0.5;
  yield* s.tween(0.4, (k) => { gap = lerp(2.4, 4.2, k); });
  for (const o of W) { s.gore.smoke(o.w.pos, 4, 0.5, 0x8c8890); o.w.remove(); }
};

CAUSE_FX.hortum = function* (s, p) {
  const d = s.dirVec(p.dir), P = d.clone().multiplyScalar(4.6), F = [];
  for (let i = 0; i < 2; i++) F.push(s.prop('hortum', { type: 'visual', size: p.size * (i ? 0.72 : 1), pos: P.clone(), pop: 0.5, solid: false }));
  s.notice(() => V().copy(P).setY(1.6), 0.1);
  s.flee(p.dir, 1.8, 0.2);
  s.sound('wind', 1);
  const J = [], kinds = s.rng.shuffle(['sandalye', 'fici', 'labut', 'saksi', 'televizyon', 'tugla', 'muz', 'kaktus']).slice(0, 5);
  for (const k of kinds) {
    const a = s.rnd(0, 6.28);
    J.push(s.prop(k, { variant: s.rng.int(0, 4), pos: V(P.x + Math.sin(a), s.rnd(0.5, 2.5), P.z + Math.cos(a)), pop: 0.4, lethal: 0.9, tear: 0.5, damp: 0, ccd: false }));
  }
  const sgn = p.side, G = { on: true, body: false };
  let tt = 0;
  const swirl = (pos, v, r0, h0, spd, out) => {
    const dx = pos.x - P.x, dz = pos.z - P.z, r = Math.max(0.12, Math.hypot(dx, dz)), nx = dx / r, nz = dz / r;
    out.set(nz * sgn * spd - nx * (r - r0) * 3.2, (h0 - pos.y) * 2.1, -nx * sgn * spd - nz * (r - r0) * 3.2);
    return out;
  };
  s.each((t) => {
    tt = t;
    F.forEach((f, i) => { if (!f.gone) f.move(P.clone(), yawQ(t * sgn * (i ? 11 : 7.5))); });
    if (s.fxRng.chance(0.7)) s.gore.dust(P, 2, 0.5, 0x9a8f80, 1.5);
    if (!G.on) return !F[0].gone;
    s.sound('wind', 0.7, 1, 0.9);
    J.forEach((q, i) => {
      if (q.gone) return;
      const o = swirl(q.pos, q.vel, 1.0 + (i % 3) * 0.3, 1.1 + i * 0.5 + Math.sin(t * 2 + i) * 0.4, 6.5, _v2), v = q.vel;
      q.body.setLinvel({ x: v.x + (o.x - v.x) * 0.09, y: v.y + 9.81 * DT + (o.y - v.y) * 0.09, z: v.z + (o.z - v.z) * 0.09 }, true);
    });
    if (G.body) for (const n of PART_NAMES) {
      if (s.rag.removed.has(n)) continue;
      const q = s.at(n), v = s.rag.vel[n], loose = !s.rag.nerve(n), o = swirl(q, v, loose ? 1.25 : 0.55, (loose ? 2.6 : 2.0) + Math.sin(t * 2.6) * 0.7, (loose ? 8 : 6.2) * p.power, _v2);
      s.rag.body[n].setLinvel({ x: v.x + (o.x - v.x) * 0.075, y: v.y + 9.81 * DT + (o.y - v.y) * 0.075, z: v.z + (o.z - v.z) * 0.075 }, true);
    }
  });
  let k0 = 4.6;
  yield [() => {
    const c = s.at();
    k0 -= DT * lerp(3.2, 5, p.k[0]);
    const e = _v3.copy(d).multiplyScalar(k0);
    P.x = lerp(P.x, c.x + e.x * Math.max(0, k0 / 4.6), 0.07);
    P.z = lerp(P.z, c.z + e.z * Math.max(0, k0 / 4.6), 0.07);
    return Math.hypot(P.x - c.x, P.z - c.z) < 0.55;
  }, 3];
  G.body = true;
  s.trip();
  s.rag.force = 'air';
  s.sound('scream', 1);
  s.face('pain');
  s.bump(0.5);
  const T = s.k(1, 1.8, 3), wander = s.dirVec(p.dir + 2).multiplyScalar(s.k(2, 0.3, 0.9));
  s.mortal(T + p.bleed);
  s.focusPoint = () => V().copy(P).setY(1.9);
  s.focusMix = 0.5;
  s.each((t) => { P.addScaledVector(wander, DT * Math.sin(t * 2)); return G.on; });
  const cuts = 1 + p.limbs, list = s.rng.shuffle(['handL', 'foreArmR', 'shinL', 'upperArmR', 'head', 'footR', 'thighL', 'upperArmL']);
  list.unshift(p.part);
  for (let i = 0; i < cuts; i++) {
    yield T / (cuts + 0.5);
    s.sever(list[i], { v: V(s.rnd(-2, 2), 2, s.rnd(-2, 2)) });
    s.slowmo(0.4, 0.3);
    s.gore.burst(s.at(), null, 40, 6, 1.2);
  }
  yield T * 0.2;
  G.on = false;
  s.sound('whoosh', 1);
  s.bump(0.5);
  const a = s.k(3, 0, 6.28);
  s.rag.push('pelvis', V(Math.sin(a) * 2.5, s.k(4, 0.5, 3), Math.cos(a) * 2.5));
  s.rag.force = null;
  s.focusPoint = null;
  yield* s.tween(0.5, (k) => { for (const f of F) f.scale.set(1 - k * 0.95, 1 + k * 0.4, 1 - k * 0.95); });
  for (const f of F) f.remove();
  yield [() => s.at().y < 0.6, 2];
  s.mortal();
  yield 0.6;
};

CAUSE_FX.kartlar = function* (s, p) {
  const d = s.dirVec(p.dir), at = d.clone().multiplyScalar(s.k(0, 2.3, 3)).setY(1.5), deck = s.prop('deste', { type: 'visual', pos: at, quat: eq(0.5, p.dir + Math.PI, 0), size: 1.4, pop: 0.3 });
  s.notice(() => at, 0.1);
  s.sound('shuffle', 1);
  s.each((t) => {
    if (deck.gone) return false;
    deck.move(at.clone().add(V(Math.sin(t * 47) * 0.03 * t, Math.sin(t * 5) * 0.06, Math.cos(t * 53) * 0.03 * t)), eq(0.5 + Math.sin(t * 40) * 0.05 * t, p.dir + Math.PI + t * 0.5, 0));
  });
  yield p.delay * 0.8 + 0.3;
  s.sound('explosion', 0.6, 1.8);
  s.gore.flash(at, 1.2, 0xd9a6ff);
  s.gore.sparks(at, 24, 5, 0xb45cff);
  deck.remove();
  s.bump(0.4);
  const waves = 2 + Math.floor(p.k[1] * 2), per = 6 + Math.floor(p.k[2] * 4);
  let stuck = 0;
  s.flee(p.dir, 1.6, 0.05);
  const fire = (from, tgt, size, sp) => {
    const aim = V().copy(s.at(tgt)).add(V(s.rnd(-0.08, 0.08), s.rnd(-0.08, 0.08), s.rnd(-0.08, 0.08))).sub(from), D = aim.length();
    aim.normalize();
    const side = V(aim.z, 0, -aim.x).normalize(), up = V().copy(aim).cross(side), m = new Quaternion().setFromUnitVectors(V(0, 0, 1), up);
    const c = s.prop('kart', { size, variant: s.rng.int(0, 3), pos: from, quat: m, vel: aim.multiplyScalar(sp).add(V(0, 9.81 * 0.5 * D / sp, 0)), spin: up.clone().multiplyScalar(s.rnd(18, 30) * (s.rng.chance(0.5) ? 1 : -1)), ccd: true, damp: 0, adamp: 0, mass: 0.8, pop: 0.06, lethal: 0.4, tear: 0, snd: 'slice', noProps: true, gravity: 1 });
    c.onHit = (n) => {
      if (c.done) return;
      c.done = true;
      const vel = c.vel.clone();
      s.run((function* () {
        if (c.gone) return;
        const pos = s.at(n);
        s.wound(n, { p: 0.55 });
        s.gore.burst(pos, vel.clone().normalize().add(UP), 22, 4, 0.5);
        s.sound('slice', 0.9);
        s.trip(s.rag.balance > 0.4 ? s.rag.balance - 0.16 : 0);
        s.rag.push('chest', vel.clone().multiplyScalar(0.05));
        s.hurt(20);
        if (s.cuts < p.limbs + 1 && s.rng.chance(0.4)) {
          s.sever(n === 'pelvis' ? 'thighL' : n, { clean: true, v: vel.clone().multiplyScalar(0.12).add(V(0, 2, 0)) });
          s.slowmo(0.35, 0.3);
        } else if (stuck < 9 && !s.rag.removed.has(n)) {
          stuck++;
          s.embed(c, n, V().copy(pos).lerp(c.pos, 0.55));
        }
      })());
    };
    return c;
  };
  const parts = ['chest', 'head', 'pelvis', 'thighL', 'thighR', 'upperArmL', 'upperArmR', 'shinL', 'shinR', 'foreArmL', 'foreArmR'];
  for (let w = 0; w < waves; w++) {
    const from = at.clone().applyQuaternion(yawQ(w * s.k(3, 0.4, 1.6)));
    for (let i = 0; i < per; i++) {
      fire(from.clone().add(V(s.rnd(-0.6, 0.6), s.rnd(-0.5, 0.6), s.rnd(-0.6, 0.6))), s.rng.pick(parts), 1.15, lerp(11, 16, s.rng.next()) * Math.sqrt(p.power));
      s.sound('card', 0.8, s.rnd(0.9, 1.5), 0.03);
      yield 0.055;
    }
    s.mortal(p.bleed + 1.2);
    yield 0.4;
  }
  s.mortal(p.bleed + 0.3);
  if (p.k[4] < 0.7) { // dev son kart
    const t = s.at(p.k[5] < 0.5 ? 'chest' : 'pelvis'), big = s.prop('kart', { size: 4.2, variant: p.variant, type: 'visual', pos: V(t.x, 7, t.z), quat: yawQ(p.k[6] * 6.28), pop: 0.1 });
    s.sound('whoosh', 1, 0.6);
    s.rag.look = () => big.pos;
    let y = 7, hit = false;
    yield [() => {
      y -= 13 * DT;
      const c = s.at();
      if (y > 2) big.move(V(lerp(big.pos.x, c.x, 0.1), y, lerp(big.pos.z, c.z, 0.1))); else big.move(V(big.pos.x, Math.max(0.85, y), big.pos.z));
      if (y < 0.95) hit = true;
      return hit;
    }, 2];
    s.bump(1);
    s.sound('slice', 1.2, 0.6);
    s.sound('thud', 1);
    s.slowmo(0.25, 0.5);
    s.gore.chips(V(big.pos.x, 0.1, big.pos.z), 16, { colors: [0x9ba0b8, 0x6d7686], size: 0.08 });
    const N = V(0, 0, 1).applyQuaternion(big.quat);
    let c = 0;
    for (const n of s.rng.shuffle(Object.keys(s.rag.joint))) {
      if (c > 2) break;
      const w = s.rag.pivotWorld(n, V()).sub(big.pos);
      if (Math.abs(w.dot(N)) < 0.22 && Math.abs(w.y) < 1.3 && s.sever(n, { clean: true, v: N.clone().multiplyScalar(s.rng.chance(0.5) ? 1.6 : -1.6).setY(1) })) c++;
    }
    if (!c) s.sever('chest', { clean: true });
    s.gore.burst(s.at(), UP, 80, 5.5, 0.8);
    s.mortal();
    yield 0.9;
  }
};

CAUSE_FX.sineklik = function* (s, p) {
  const size = p.size * 1.05, len = 3.3 * size, n = 1 + Math.floor(p.k[0] * 2.99), sw = s.prop('sineklik', { type: 'kinematic', size, variant: p.variant, pos: s.dirVec(p.dir).multiplyScalar(4).setY(4), quat: yawQ(p.dir + Math.PI), lethal: 0.3, tear: 0.25, pop: 0.2 });
  sw.setFilter(G_PROP, G_PROP); // gövdeyi betik ezer: kinematik plaka onu zemine sıkıştırıp fırlatmasın
  let a = p.dir, ang = 1.35, piv = V(), tgt = V(), h = 0.24;
  const pose = () => {
    const back0 = s.dirVec(a);
    piv.copy(tgt).addScaledVector(back0, len);
    const q = yawQ(a + Math.PI).multiply(_q.setFromAxisAngle(_v.set(1, 0, 0), -ang));
    const c = V(0, 0, len).applyQuaternion(q).add(piv);
    c.y += h;
    sw.move(c, q);
  };
  s.notice(() => sw.pos, 0.1);
  s.flee(p.dir, 1.7, 0.25);
  s.each(() => { pose(); return !sw.gone; });
  s.focusMix = 0.12;
  s.focusPoint = () => sw.pos;
  const track = () => {
    const c = s.at();
    tgt.x = lerp(tgt.x, c.x, 0.12);
    tgt.z = lerp(tgt.z, c.z, 0.12);
  };
  for (let i = 0; i < n; i++) {
    const wait = i ? s.rnd(0.25, 0.5) : p.delay * 0.8 + 0.2, tr = s.each(track);
    yield* s.tween(wait, (k) => { ang = 1.2 + Math.sin(k * 9) * 0.07 + k * 0.25; });
    s.stop(tr);
    s.sound('whoosh', 1, 1.2);
    const c0 = tgt.clone();
    yield* s.tween(0.09, (k) => { ang = lerp(1.4, 0.32, k); });
    s.bump(0.9);
    s.sound('splat', 1.2, 0.9 + i * 0.1, 0);
    s.sound('clap', 1, 0.6, 0);
    s.slowmo(0.22, i ? 0.35 : 0.65);
    s.trip();
    s.mortal(p.bleed + (n - i) * 0.5);
    s.face('pain');
    for (const k of PART_NAMES) {
      if (s.rag.removed.has(k)) continue;
      const q = s.at(k);
      if (Math.max(Math.abs(q.x - c0.x), Math.abs(q.z - c0.z)) < 1.05 * size) {
        s.rag.push(k, V(s.rnd(-1, 1), -8, s.rnd(-1, 1)), 0);
        if (s.rng.chance(0.55 + i * 0.2)) s.rag.flatten(k, i ? UP : V(0, 1, 0), 0.32, 1.3);
      }
    }
    yield* s.tween(0.05, (k) => { ang = lerp(0.32, 0.02, k); });
    const c = s.at();
    s.gore.burst(V(c.x, 0.2, c.z), UP, 80, 5, 1.1);
    s.gore.gibs(c, null, 5, 3.5);
    s.gore.splat(c.x, c.z, 0.3);
    for (let k = 0; k < 5; k++) s.gore.stick(sw.ref, V(s.rnd(-0.6, 0.6), -0.05, s.rnd(-0.6, 0.6)).multiplyScalar(size), V(0, -1, 0), s.rnd(0.06, 0.16));
    for (const k of PART_NAMES) if (s.at(k).y < 0.6 && s.rng.chance(0.8)) s.rag.flatten(k, UP, 0.32, 1.3);
    if (i === n - 1 && p.limbs) s.sever(p.part, { v: V(s.rnd(-3, 3), 3.5, s.rnd(-3, 3)) });
    yield 0.22;
    for (let k = 0; k < 6; k++) { h = 0.24 + (k % 2) * 0.03; yield 0.05; }
    yield* s.tween(0.35, (k) => { ang = lerp(0.02, 1.3, ease(k)); });
    a += s.rnd(-0.9, 0.9);
  }
  s.mortal();
  yield* s.tween(0.4, (k) => { h = 0.24 + k * 5; });
  sw.remove();
};

CAUSE_FX.tahterevalli = function* (s, p) {
  const size = p.size, d = s.dirVec(p.dir), c = d.clone().multiplyScalar(1.32 * size), th = 0.135, q0 = yawQ(p.dir).multiply(_q.setFromAxisAngle(_v.set(1, 0, 0), -th)).clone();
  s.rag.shift(0, 0.12, 0);
  const base0 = s.prop('destek', { type: 'fixed', size, pos: V(c.x, 0.08, c.z), quat: yawQ(p.dir), pop: 0.1 }), pl = s.prop('tahterevalli', { size, variant: p.variant, pos: V(c.x, 0.29 * size, c.z), quat: q0, pop: 0.1, friction: 0.9, lethal: 0.25, tear: 0.1, mass: 22 });
  for (const k of base0.colliders) k.setCollisionGroups(groups(G_GHOST, G_BODY));
  const J = s.R.JointData, piv = s.world.createImpulseJoint(J.revolute({ x: 0, y: 0, z: 0 }, new Vector3(0, 0.29 * size - 0.08, 0), { x: 1, y: 0, z: 0 }), pl.body, base0.body, true);
  piv.setContactsEnabled(false);
  yield p.delay * 0.8;
  const far = d.clone().multiplyScalar(2.68 * size), w = s.prop('agirlik', { size: p.size * 1.1, variant: p.variant, pos: V(far.x, s.k(0, 5.5, 7.5), far.z), rot: [0, s.rnd(0, 6), 0], vel: V(0, -2, 0), ccd: true, pop: 0.1, lethal: 0.7, mass: 180 });
  s.notice(() => w.pos, 0.05);
  s.sound('whoosh', 0.6, 0.7);
  s.focusPoint = () => w.pos;
  s.focusMix = 0.25;
  yield [() => w.pos.y < 0.95 * size && w.vel.y > -7.5 || w.pos.y < 0.6 * size, 2.5];
  s.sound('thud', 1.2, 0.7);
  s.sound('spring', 0.8);
  s.bump(0.8);
  s.slowmo(0.3, 0.5);
  s.trip();
  const v = s.k(1, 6.6, 8.2) * Math.sqrt(p.power), side = s.k(2, -0.4, 0.4), toW = p.k[3] < 0.45;
  s.rag.push('pelvis', V(d.x * (toW ? 1.55 : -s.k(4, 0.6, 1.8)) + d.z * side, v - Math.max(0, s.rag.vel.pelvis.y) * 0.7, d.z * (toW ? 1.55 : -s.k(4, 0.6, 1.8)) - d.x * side));
  s.rag.spin('pelvis', V(d.z, 0, -d.x).multiplyScalar(s.k(5, -7, 7)).add(V(0, s.rnd(-2, 2), 0)));
  s.sound('scream', 0.9);
  s.focusPoint = null;
  s.rag.force = 'air';
  s.gore.dust(far, 10, 0.4);
  s.mortal(p.bleed + 1.6);
  yield 0.6;
  yield [() => s.at('chest').y < 0.75 && s.rag.vel.chest.y < 0.5 || s.at('head').y < 0.35, 2.8];
  s.rag.force = null;
  s.slowmo(0.25, 0.6);
  s.mortal();
  s.bump(0.8);
  s.sound('splat', 1.1);
  s.sound('crunch', 1);
  const e = s.at();
  s.gore.burst(e, UP, 80, 5);
  s.gore.gibs(e, null, 6, 3.5);
  s.gore.splat(e.x, e.z, 0.35);
  pancake(s, UP, { thin: 0.5, spread: 1.2, chance: 0.45 });
  if (p.limbs) s.sever(p.part, { v: V(s.rnd(-2, 2), 3, s.rnd(-2, 2)) });
  if (p.k[6] < 0.5) {
    yield 0.5;
    const t = s.at('chest');
    w.hits = 0;
    s.sound('spring', 0.8, 0.7);
    w.body.setLinvel({ x: (t.x - w.pos.x) * 1.0, y: 6.2, z: (t.z - w.pos.z) * 1.0 }, true);
    w.body.setAngvel({ x: s.rnd(-4, 4), y: 1, z: s.rnd(-4, 4) }, true);
    s.rag.look = () => w.pos;
    yield [() => w.hits > 0, 1.8];
    s.bump(0.9);
    s.sound('crunch', 1.1);
    pancake(s, UP, { thin: 0.3, chance: 0.9, near: V(w.pos.x, 0.2, w.pos.z), radius: 0.8 });
    s.gore.burst(V(w.pos.x, 0.2, w.pos.z), UP, 60, 4.5, 1);
  }
  yield 0.7;
};

CAUSE_FX.lazer = function* (s, p) {
  const d = s.dirVec(p.dir), lat = V(d.z, 0, -d.x), W = 1.45, col = ['#ff3b1f', '#8dff2e', '#c455ff'][p.variant % 3], posts = [], all = s.rng.shuffle([1.45, 1.4, 1.14, 1.05, 0.88, 0.48, 0.12]);
  const nB = 2 + Math.floor(p.k[0] * 3.99), beams = [];
  let z = 2.7;
  for (const k of [1, -1]) posts.push({ k, w: s.prop('lazer_direk', { type: 'visual', variant: p.variant, pos: d.clone().multiplyScalar(z).addScaledVector(lat, k * W), quat: yawQ(p.dir + Math.PI) }) });
  for (let i = 0; i < nB; i++) {
    const h = all[i], sl = s.rng.chance(0.4) ? s.rnd(-0.5, 0.5) : 0;
    beams.push({ a: Math.max(0.08, h - sl), b: Math.max(0.08, h + sl) });
  }
  s.sound('laser', 0.7, 0.7);
  for (const b of beams) {
    const mk = (k, y) => () => _v3.copy(posts[k].w.rPos).setY(y).clone();
    for (const [w, c] of [[0.011, col], [0.0045, '#ffffff']]) (b.l ||= []).push(s.link(mk(0, b.a), mk(1, b.b), { color: c, width: w, mat: 'glow' }));
  }
  s.notice(() => V().copy(posts[0].w.pos).add(posts[1].w.pos).multiplyScalar(0.5).setY(1.2), 0.1);
  const mv = s.each(() => {
    for (const o of posts) o.w.move(d.clone().multiplyScalar(z).addScaledVector(lat, o.k * W));
    if (s.fxRng.chance(0.3)) s.sound('laser', 0.2, 1.4, 0.3);
    return !posts[0].w.gone;
  });
  yield p.delay * 0.7;
  const pend = [], passes = p.k[1] < 0.3 ? 2 : 1, speed = lerp(2.3, 4, p.k[2]);
  s.face('idle');
  s.freeze(1.8);
  s.rag.panic = 0.3;
  s.sound('laser', 0.9);
  for (let i = 0; i < passes; i++) {
    const dir = i % 2 ? 1 : -1;
    let pz = z;
    yield [() => {
      pz = z;
      z += dir * speed * DT;
      for (const k of PART_NAMES) {
        if (!s.rag.joint[k] || pend.some((o) => o === k)) continue;
        const w = s.rag.pivotWorld(k, _v2), along = d.dot(w), x = lat.dot(w);
        if ((along - pz) * (along - z) > 0) continue;
        for (const b of beams) if (Math.abs(lerp(b.b, b.a, (x / W + 1) / 2) - w.y) < 0.085) {
          pend.push(k);
          s.gore.sparks(w, 8, 2.5, 0xff8a5a);
          s.gore.smoke(w, 1, 0.16, 0x6a6470, 0.7);
          s.sound('zap', 0.5, 1.5, 0.05);
          break;
        }
      }
      return z * dir > 2.6;
    }, 4];
  }
  for (const b of beams) for (const l of b.l) s.unlink(l);
  if (!pend.length) pend.push('chest', 'head');
  yield s.k(3, 0.35, 0.8);
  s.face('happy');
  yield s.k(4, 0.15, 0.5);
  s.face('scared');
  s.sound('gasp', 0.8);
  yield 0.35;
  s.slowmo(0.3, 0.6);
  s.trip();
  const order = p.k[5] < 0.5 ? pend.reverse() : pend;
  for (const k of order) {
    const o = s.dirVec(s.rnd(0, 6.28)).multiplyScalar(s.rnd(0.3, 1));
    s.sever(k, { clean: true, v: o.setY(s.rnd(0.1, 0.9)), quiet: false });
    yield s.k(6, 0.02, 0.16);
  }
  s.rag.force = null;
  s.sound('squish', 1);
  s.gore.burst(s.at(), UP, 60, 4);
  s.mortal();
  yield 0.6;
  s.stop(mv);
  for (const o of posts) { s.gore.smoke(o.w.pos, 2, 0.3); o.w.remove(); }
};

CAUSE_FX.buz = function* (s, p) {
  const d = s.dirVec(p.dir), at = d.clone().multiplyScalar(2.4).setY(1.35), g = s.prop('dondurucu', { type: 'visual', pos: at, quat: yawQ(p.dir + Math.PI), size: p.size });
  s.notice(() => g.pos, 0.1);
  s.flee(p.dir, 1.3, 0.2);
  s.each((t) => {
    if (g.gone) return false;
    g.move(at.clone().setY(1.35 + Math.sin(t * 3) * 0.05), yawQ(p.dir + Math.PI + Math.sin(t * 5) * 0.08));
  });
  yield p.delay * 0.6;
  const T = s.k(0, 0.8, 1.4), blow = d.clone().multiplyScalar(-5.5);
  s.sound('wind', 1, 1.5);
  s.each((t) => {
    if (t > T) return false;
    const m = _v2.copy(at).addScaledVector(d, -0.45);
    for (let i = 0; i < 2; i++) s.gore.soft.add(m.x, m.y, m.z, blow.x + s.fxRng.range(-1, 1), s.fxRng.range(-0.8, 0.8), blow.z + s.fxRng.range(-1, 1), 0.08, s.fxRng.range(0.4, 0.8), 0.7, 0xf2fbff, 0x9fdcf5, 0.5 * s.gore.rate + 0.15, 0, 0.8, 0, s.fxRng.next());
    if (s.fxRng.chance(0.4)) s.gore.chips(m, 1, { colors: ICE, size: 0.03, speed: 1.2, vel: blow });
    s.sound('wind', 0.6, 1.6, 0.4);
  });
  s.tint(0x9fdcff, 0.82, T);
  yield T * 0.45;
  s.rag.walk = null;
  yield T * 0.3;
  s.freeze(4);
  s.rag.balance = 1;
  yield T * 0.35;
  s.sound('glass', 0.5, 1.6);
  s.face('scared');
  const ice = [];
  for (let i = 0; i < 9; i++) {
    const n = s.rng.pick(['head', 'chest', 'pelvis', 'thighL', 'thighR', 'upperArmL', 'upperArmR', 'shinL', 'shinR']);
    ice.push({ n, o: s.prop('buz_parca', { type: 'visual', variant: i, size: s.rnd(1.1, 1.9), solid: false, pop: 0.3, pos: s.at(n) }), l: V(s.rnd(-0.8, 0.8), s.rnd(-0.8, 0.8), s.rnd(0.6, 1.1)).multiply(SKELETON[n].half), q: eq(s.rnd(0, 6), s.rnd(0, 6), 0) });
  }
  s.each(() => {
    for (const o of ice) if (!o.o.gone) o.o.move(V().copy(o.l).applyQuaternion(s.rag.quat[o.n]).add(s.at(o.n)), new Quaternion().copy(s.rag.quat[o.n]).multiply(o.q));
    return ice.some((o) => !o.o.gone);
  });
  s.gore.smoke(g.pos, 3, 0.4, 0xdff4ff);
  g.remove();
  yield s.k(1, 0.4, 0.9);
  const tip = p.k[2] < 0.42;
  if (tip) {
    s.trip();
    s.rag.push('chest', s.dirVec(p.dir + Math.PI + s.rnd(-1, 1)).multiplyScalar(1.1));
    s.sound('crack', 0.6, 1.4);
    yield [() => s.at('chest').y < 0.55 || s.at('head').y < 0.6, 2.4];
  }
  else {
    const a = s.k(3, 0, 6.28), h = s.prop('cekic', { size: 1.1, variant: p.variant, pos: V().copy(s.at('head')).addScaledVector(s.dirVec(a), 2.4).add(V(0, 0.5, 0)), vel: s.dirVec(a).multiplyScalar(-6).setY(1.1), spin: V(s.rnd(-9, 9), 0, 12), lethal: 0, tear: 0, pop: 0.1, ccd: true, damp: 0 });
    s.sound('whoosh', 0.6, 1.4);
    yield [() => h.hits > 0, 1.2];
    s.sound('bell', 0.7, 2);
    yield s.k(4, 0.1, 0.5);
  }
  s.slowmo(0.2, 0.8);
  s.sound('glass', 1.2, 0, 0);
  s.sound('glass', 1.2, 0.8);
  s.sound('crack', 1.1);
  s.bump(0.8);
  const c = V().copy(s.at());
  for (const n of s.rng.shuffle(Object.keys(s.rag.joint))) if (s.rng.chance(0.86)) s.severDry(n);
  for (const o of ice) o.o.remove();
  s.rag.force = null;
  for (const n of PART_NAMES) {
    const q = V().copy(s.at(n)).sub(c).setY(0).normalize().multiplyScalar(s.rnd(0.8, 3.4) * p.power);
    s.rag.push(n, q.setY(s.rnd(0.5, 3.2)), 0);
    s.rag.body[n].setAngvel({ x: s.rnd(-9, 9), y: s.rnd(-9, 9), z: s.rnd(-9, 9) }, true);
    s.gore.chips(s.at(n), 9, { colors: ICE, size: 0.07, speed: 3.2, flat: 0.6 });
    s.gore.chips(s.at(n), 3, { colors: [0xd8344a, 0xa31225], size: 0.06, speed: 2.6, flat: 0.7 });
  }
  for (let i = 0; i < 8; i++) s.prop('buz_parca', { variant: i, size: s.rnd(0.7, 1.4), pos: V(c.x + s.rnd(-0.4, 0.4), Math.max(0.2, c.y + s.rnd(-0.5, 0.5)), c.z + s.rnd(-0.4, 0.4)), vel: V(s.rnd(-3, 3), s.rnd(1, 4), s.rnd(-3, 3)), pop: 0, lethal: 0.1, tear: 0 });
  s.gore.mist(c, 8, 0.4);
  s.gore.gibs(c, null, 8, 3.4);
  s.mortal(0.5);
  yield 1.2;
  s.sound('squish', 0.5);
  s.each((t) => {
    if (t > 2.6) return false;
    if (s.fxRng.chance(0.3)) {
      const n = s.fxRng.pick(PART_NAMES);
      if (s.at(n).y < 0.4) s.gore.splat(s.at(n).x, s.at(n).z, 0.12);
    }
  });
  yield 0.8; // eriyip kanar
};

CAUSE_FX.bitki = function* (s, p) {
  const d = s.dirVec(p.dir), B = d.clone().multiplyScalar(s.k(0, 1.7, 2.2)), size = p.size * 0.98, v = p.variant, mode = p.k[1] < 0.42 ? 'yarim' : p.k[1] < 0.78 ? 'yut' : 'firlat';
  s.bump(0.3);
  s.sound('crack', 0.7, 0.6);
  s.gore.dust(B, 8, 0.4, 0x6b4a34);
  yield p.delay * 0.4;
  s.prop('toprak', { type: 'visual', pos: B, size: 1.05, pop: 0.1 });
  const top = s.prop('bitki_ust', { type: 'visual', variant: v, size, pos: B, pop: 0.35 }), low = s.prop('bitki_alt', { type: 'visual', variant: v, size, pos: B, pop: 0.35 }), seg = [], N = 7;
  for (let i = 0; i < N; i++) seg.push(s.prop('bitki_sap', { type: 'visual', variant: v, size: size * (1 - i * 0.05), pos: B, pop: 0.2, solid: false }));
  for (let i = 0; i < 4; i++) s.prop('bitki_yaprak', { type: 'visual', size: size * s.rnd(0.8, 1.2), pos: B, quat: yawQ(p.dir + i * 1.57 + 0.6), pop: 0.6, solid: false });
  const H = B.clone().setY(0.25), look = d.clone().negate();
  let jaw = 0.15, pitch = 0, yaw = Math.atan2(look.x, look.z), roll = 0, live = true;
  const mouth = V(), curve = (t, o) => {
    const b = 1 - t, c1y = Math.max(0.8, H.y * 0.75), hx = H.x - Math.sin(yaw) * 0.62 * size, hz = H.z - Math.cos(yaw) * 0.62 * size;
    return o.set(b * b * B.x + 2 * b * t * (B.x + d.x * 0.7) + t * t * hx, 2 * b * t * c1y * 1.2 + t * t * (H.y - 0.05), b * b * B.z + 2 * b * t * (B.z + d.z * 0.7) + t * t * hz);
  };
  s.each((t) => {
    if (!live) return false;
    const q = eq(pitch, yaw, roll), hg = V(0, 0, -0.7 * size);
    const put = (o, a) => {
      const qq = q.clone().multiply(_q.setFromAxisAngle(_v.set(1, 0, 0), a));
      o.move(V(0, 0, 0.7 * size).applyQuaternion(qq).add(hg.clone().applyQuaternion(q)).add(H), qq);
    };
    put(top, -jaw * 0.72);
    put(low, jaw * 0.42);
    mouth.set(0, -0.02, 0.2 * size).applyQuaternion(q).add(H);
    for (let i = 0; i < N; i++) {
      const a = curve(i / N, V()), b = curve((i + 1) / N, V()), L = b.sub(a);
      seg[i].scale.y = L.length() * 1.12 / seg[i].size;
      seg[i].move(a, new Quaternion().setFromUnitVectors(UP, L.normalize()));
    }
  });
  const aim = s.each(() => {
    const c = s.at();
    const y1 = Math.atan2(c.x - H.x, c.z - H.z);
    yaw += Math.atan2(Math.sin(y1 - yaw), Math.cos(y1 - yaw)) * 0.12;
  });
  s.notice(() => H, 0.1);
  s.flee(p.dir, 1.2, 0.3);
  s.gore.chips(B, 26, { colors: [0x5b4030, 0x48321f, 0x3f9a3a], size: 0.1, speed: 4 });
  yield* s.tween(0.5, (k) => { H.y = lerp(0.25, 2.05, back(k)); pitch = lerp(-0.9, 0.15, k); });
  s.sound('scream', 0.9, 0.45);
  yield* s.tween(0.45, (k) => {
    jaw = 0.15 + Math.sin(Math.min(1, k * 1.4) * Math.PI / 2) * 0.95 + Math.sin(k * 50) * 0.04;
  });
  yield p.delay * 0.25;
  s.stop(aim);
  const from = H.clone();
  s.sound('whoosh', 1);
  const grab = mode === 'yarim' ? s.at('chest') : s.at('chest');
  yield* s.tween(0.15, (k) => {
    const g = _v4.copy(grab);
    g.y += 0.02;
    g.addScaledVector(_v3.set(Math.sin(yaw), 0, Math.cos(yaw)), -0.2 * size);
    H.lerpVectors(from, g, ease(k));
    pitch = 0.1;
  });
  yield* s.tween(0.06, (k) => { jaw = lerp(1.1, 0.32, k); });
  s.slowmo(0.22, 0.65);
  s.bump(0.8);
  s.sound('crunch', 1.2, 0.8);
  s.sound('squish', 1);
  s.trip();
  s.face('pain');
  s.gore.burst(mouth, V(-d.x, 0.6, -d.z), 90, 5.5, 0.8);
  s.mortal(p.bleed + 2);
  for (const n of ['head', 'chest', 'upperArmL', 'upperArmR']) s.gore.stick(s.view[n], V(0, 0, SKELETON[n].half.z), V(0, 0, 1), 0.1);
  const half = mode === 'yarim';
  if (half) {
    s.sever('chest', { v: V(0, 0.5, 0) });
    s.rag.legsUntil = s.rag.time + s.k(2, 0.6, 1.5);
  }
  const tq = s.rag.quat.chest.clone(), tq2 = eq(-1.35, yaw, 0), pin = s.pin('chest', (t) => ({ pos: V().copy(mouth), quat: tq.clone().slerp(tq2, Math.min(1, t * 3)) }));
  s.rag.force = 'air';
  if (half) {
    const f = H.clone();
    yield* s.tween(0.4, (k) => { H.y = lerp(f.y, 2.1, ease(k)); pitch = lerp(0.1, -0.5, k); });
  }
  else {
    const f = H.clone(), R = V(d.z, 0, -d.x), amp = s.k(3, 0.45, 0.85), T = s.k(4, 1.3, 2.2), cuts = s.rng.shuffle(['handL', 'handR', 'foreArmL', 'footR', 'shinL', 'thighR', 'upperArmR']).slice(0, Math.min(3, p.limbs + (mode === 'yut' ? 1 : 0)));
    let i = 0;
    yield* s.tween(T, (k) => {
      const w = Math.sin(k * T * 13) * amp * Math.min(1, k * 4);
      H.set(lerp(f.x, B.x * 0.65, k) + R.x * w, lerp(f.y, 1.75, Math.min(1, k * 3)) + Math.cos(k * T * 17) * 0.2, lerp(f.z, B.z * 0.65, k) + R.z * w);
      roll = w * 0.7;
      if (i < cuts.length && k > (i + 1) / (cuts.length + 1)) {
        s.sever(cuts[i++], { v: R.clone().multiplyScalar(Math.sign(w) * 3.5).setY(2) });
        s.gore.burst(mouth, UP, 40, 6, 1.2);
      }
      s.sound('squish', 0.6, 1, 0.3);
      if (s.fxRng.chance(0.3)) s.gore.burst(mouth, null, 7, 4, 1.2);
    });
    roll = 0;
  }
  if (mode === 'firlat') {
    const f = H.clone();
    yield* s.tween(0.25, (k) => { H.y = lerp(f.y, 2.6, k); jaw = 0.4; });
    yield* s.tween(0.14, (k) => { H.y = lerp(2.6, 0.75, k); jaw = lerp(0.4, 1, k); });
    pin.release(V(-d.x * 2.5, -9, -d.z * 2.5));
    s.rag.force = null;
    s.bump(1);
    s.sound('crunch', 1.2);
    s.sound('splat', 1);
    s.gore.burst(s.at(), UP, 80, 5, 1);
    yield 0.1;
    pancake(s, UP, { thin: 0.42, spread: 1.2, chance: 0.6 });
  }
  else { // çiğne ve yut
    if (!half) { const f = H.clone(); yield* s.tween(0.25, (k) => { pitch = lerp(0.1, -1.1, k); H.y = lerp(f.y, 2.0, k); }); }
    const eat = s.rag.cluster('chest').filter((n) => n !== 'chest'), keep = half ? s.rng.pick(['handL', 'handR']) : s.rng.pick(['footL', 'footR', 'handL']), bites = 4;
    const eq0 = s.rng.shuffle(eat.filter((n) => n !== keep));
    if (eat.includes(keep)) s.sever(keep, { v: V(-d.x * 2.2, 3, -d.z * 2.2) });
    for (let b = 0; b < bites; b++) {
      yield* s.tween(0.12, (k) => { jaw = lerp(0.35, 0.8, k); });
      yield* s.tween(0.07, (k) => { jaw = lerp(0.8, 0.12, k); });
      s.sound('crunch', 1, 0.8 + b * 0.1, 0);
      s.sound('squish', 0.8, 1, 0);
      s.bump(0.35);
      s.gore.burst(mouth, V(-d.x, 0.7, -d.z), 45, 4.5, 0.9);
      s.gore.gibs(mouth, V(-d.x * 3, 1, -d.z * 3), 3, 2.5);
      for (const n of eq0.splice(0, Math.ceil(eat.length / bites))) s.vanish(n);
    }
    pin.release();
    s.vanish('chest');
    for (const n of eq0) s.vanish(n);
    s.mortal(0.3);
    yield 0.25;
    yield* s.tween(0.7, (k) => {
      jaw = 0.1;
      pitch = lerp(-0.6, 0, k);
      for (let i = 0; i < N; i++) {
        const b = Math.max(0, 1 - Math.abs((1 - k) * N - i) * 0.8);
        seg[i].scale.x = seg[i].scale.z = 1 + b * 0.75;
      }
    });
    s.sound('gasp', 0.6, 0.5);
    yield 0.25;
    s.sound('horn', 0.8, 0.45);
    jaw = 0.8;
    s.gore.smoke(mouth, 5, 0.4, 0x8fb04a, 1, 0.5);
    s.gore.boneBits(mouth, V(-d.x * 5, 3, -d.z * 5), 9, 2.4);
    s.gore.gibs(mouth, V(-d.x * 5, 2, -d.z * 5), 4, 2);
    s.gore.burst(mouth, V(-d.x, 0.5, -d.z), 40, 4);
    s.bump(0.3);
    yield 0.35;
    jaw = 0.12;
  }
  yield 0.4;
  const f = H.clone();
  yield* s.tween(0.5, (k) => {
    H.y = lerp(f.y, -1.1, ease(k));
    H.x = lerp(f.x, B.x, k);
    H.z = lerp(f.z, B.z, k);
    for (const q of [top, low]) q.scale.setScalar(1 - 0.6 * k);
  });
  live = false;
  for (const o of [top, low, ...seg]) o.remove();
  s.gore.dust(B, 6, 0.4, 0x6b4a34);
};

CAUSE_FX.kaktus = function* (s, p) {
  const d = s.dirVec(p.dir), at = d.clone().multiplyScalar(s.k(0, 2.9, 3.8)).setY(0.62), g = s.prop('saksi_top', { type: 'visual', pos: at, size: 1.25, quat: yawQ(p.dir + Math.PI) }), parts = ['chest', 'pelvis', 'head', 'thighL', 'thighR', 'upperArmL', 'upperArmR', 'foreArmL', 'shinR', 'shinL'];
  let kick = 0;
  s.notice(() => g.pos, 0.1);
  s.flee(p.dir, 1.5, 0.3);
  s.each(() => {
    if (g.gone) return false;
    kick *= 0.86;
    const c = s.at();
    g.move(at.clone().addScaledVector(d, kick * 0.25), yawQ(Math.atan2(c.x - at.x, c.z - at.z)).multiply(_q.setFromAxisAngle(_v.set(1, 0, 0), 1.15 - kick * 0.5)));
  });
  yield p.delay * 0.8;
  const n = 10 + Math.floor(p.k[1] * 9);
  let stuck = 0;
  for (let i = 0; i < n; i++) {
    const m = V(0, 0.45, 0).applyQuaternion(g.quat).add(at), tg = s.rng.pick(parts), aim = V().copy(s.at(tg)).sub(m), D = aim.length(), sp = lerp(10, 15, s.rng.next()) * Math.sqrt(p.power);
    aim.normalize();
    kick = 1;
    s.sound('spring', 0.6, 1.4, 0.04);
    s.sound('whoosh', 0.4, 1.8, 0.1);
    s.gore.smoke(m, 1, 0.25, 0xcabfae, 0.6);
    const c = s.prop('kaktus', { variant: s.rng.int(0, 2), size: s.rnd(0.85, 1.25), pos: m, quat: new Quaternion().setFromUnitVectors(UP, aim), vel: aim.clone().multiplyScalar(sp).add(V(0, 4.9 * D / sp, 0)), spin: V(s.rnd(-6, 6), s.rnd(-6, 6), s.rnd(-6, 6)), pop: 0.05, ccd: true, damp: 0, mass: 1.8, noProps: true, lethal: 0.9, tear: 0.3, snd: 'splat' });
    c.onHit = (k) => {
      if (c.done) return;
      c.done = true;
      const vv = c.vel.clone();
      s.run((function* () {
        if (c.gone || s.rag.removed.has(k)) return;
        const q = s.at(k);
        s.wound(k, { p: 0.4, tau: 3 });
        s.gore.burst(q, vv.clone().normalize().negate().add(UP), 18, 3.6, 0.6);
        s.trip(Math.max(0, s.rag.balance - 0.14));
        s.rag.push('chest', vv.clone().multiplyScalar(0.075));
        s.face('pain');
        s.mortal(p.bleed + 1.6);
        if (stuck < 12) {
          stuck++;
          s.embed(c, k, V().copy(q).lerp(c.pos, 0.62));
        }
      })());
    };
    yield s.rnd(0.06, 0.2);
  }
  yield 0.35;
  s.mortal();
  if (p.k[2] < 0.55) {
    s.gore.smoke(at, 4, 0.5);
    const b = dropOn(s, 'kaktus', { h: 7, size: 4.6, variant: p.variant % 3, rot: [Math.PI / 2 * s.rnd(0.7, 1.1), s.rnd(0, 6), 0], off: 0.1, spin: 0.4, mass: 110, lethal: 0.7, tear: 0.8 });
    s.sound('whoosh', 0.8, 0.6);
    s.rag.look = () => b.pos;
    yield [() => b.hits > 0 || b.pos.y < 0.6, 2.4];
    s.slowmo(0.28, 0.5);
    s.bump(0.9);
    s.sound('crunch', 1.1);
    pancake(s, UP, { thin: 0.42, chance: 0.7, near: V(b.pos.x, 0.2, b.pos.z), radius: 1.2 });
    for (const k of ['chest', 'pelvis', p.part, 'thighL']) s.wound(k, { p: 0.75, dir: V(s.rnd(-0.7, 0.7), 1, s.rnd(-0.7, 0.7)) });
    s.gore.burst(s.at(), UP, 70, 5, 1);
    yield 0.8;
  } else yield 0.5;
  s.gore.smoke(at, 4, 0.5);
  g.remove();
};

CAUSE_FX.avize = function* (s, p) {
  const h = s.k(0, 4.3, 5.4), size = p.size * 1.1, c = s.prop('avize', { size, variant: p.variant, pos: V(s.rnd(-0.2, 0.2), h, s.rnd(-0.2, 0.2)), gravity: 0, damp: 2, adamp: 0.6, lethal: 0.75, tear: 1, ccd: true, pop: 0.4 }), root = V(c.pos.x, h + 3.2, c.pos.z), ch = s.link(() => V(0, 0.45 * size, 0).applyQuaternion(c.rQuat).add(c.rPos), () => root, { color: '#c9a24a', width: 0.02, mat: 'metal' });
  let hung = true;
  s.focusPoint = () => c.pos;
  s.focusMix = 0.28;
  const sw = s.k(1, 0.15, 0.45), a = p.dir;
  s.each((t) => {
    if (!hung) return false;
    const k = Math.min(1, t * 0.8) * sw;
    c.body.setTranslation({ x: root.x + Math.sin(a) * Math.sin(t * 2.6) * k * 1.8, y: h + (1 - Math.cos(t * 2.6)) * k * 0.2, z: root.z + Math.cos(a) * Math.sin(t * 2.6) * k * 1.8 }, true);
    c.body.setRotation(eq(Math.cos(a) * Math.sin(t * 2.6) * -k * 0.5, t * 0.3, Math.sin(a) * Math.sin(t * 2.6) * k * 0.5), true);
  });
  s.sound('crack', 0.3, 1.8);
  yield p.delay * 0.7;
  s.notice(() => c.pos, 0.05);
  s.sound('crack', 0.6, 1.4);
  s.gore.sparks(V(c.pos.x, h + 0.5, c.pos.z), 10, 3);
  yield s.k(2, 0.25, 0.7);
  s.sound('crack', 1, 1);
  s.sound('glass', 0.4);
  hung = false;
  s.unlink(ch);
  c.body.setGravityScale(1, true);
  c.body.setLinearDamping(0);
  c.body.setLinvel({ x: 0, y: -2.5, z: 0 }, true);
  c.aimX = s.rnd(-0.12, 0.12);
  c.aimZ = s.rnd(-0.12, 0.12);
  homing(s, c, 2.6);
  yield [() => c.hits > 0 || c.pos.y < 0.6, 2.4];
  s.slowmo(0.2, 0.75);
  s.mortal(p.bleed + 0.8);
  s.trip();
  s.bump(0.9);
  for (const r of [0.8, 1.1, 1.4]) s.sound('glass', 1.1, r, 0);
  s.sound('crunch', 1);
  const at = c.pos.clone();
  s.gore.chips(at, 70, { colors: [0xd9f6ff, 0xffffff, 0xbfeaff, 0xffc93c], size: 0.06, speed: 5, flat: 0.5, long: 1.6, spread: 0.6 });
  s.gore.sparks(at, 30, 5, 0xffe9a0);
  s.rag.push('pelvis', V(s.rnd(-1, 1), -3, s.rnd(-1, 1)));
  for (const n of [p.part, 'chest', s.rng.pick(PART_NAMES)]) if (!s.rag.severed.has(n)) s.wound(n, { p: 0.7 });
  yield 0.45;
  pancake(s, UP, { thin: 0.4, spread: 1.2, chance: 0.5, near: V(at.x, 0.2, at.z), radius: 1 });
  if (p.limbs) s.sever(p.part, { clean: true, v: V(s.rnd(-2, 2), 2.5, s.rnd(-2, 2)) });
  if (p.k[3] < 0.6) {
    yield 0.3;
    const T = s.k(4, 0.7, 1.4);
    s.rag.force = 'shock';
    s.sound('zap', 1);
    s.each((t) => {
      if (t > T || c.gone) return false;
      if (s.fxRng.chance(0.5)) s.gore.bolt(c.pos, s.at(s.fxRng.pick(PART_NAMES)), { width: 0.016, jag: 0.25, life: 0.07, color: 0xffe9a0 });
      if (s.fxRng.chance(0.4)) s.gore.sparks(c.pos, 4, 4, 0xffe9a0);
      s.sound('zap', 0.5, 1.2, 0.18);
    });
    s.tint(0x14110f, 0.45, T);
    yield T;
    s.rag.force = null;
    s.gore.fire(c.pos, 6, 0.4, 1.4);
    s.each((t) => {
      if (t > 2.2) return false;
      if (s.fxRng.chance(0.4)) s.gore.fire(c.pos, 1, 0.3, 1.3);
      if (s.fxRng.chance(0.15)) s.gore.smoke(c.pos, 1, 0.4);
    });
  }
  s.mortal();
  yield 0.6;
};

CAUSE_FX.tuvalet = function* (s, p) {
  const size = p.size * 1.02, y = p.k[0] * 0.8 - 0.4, w = s.prop('tuvalet', { type: 'fixed', size, variant: p.variant, quat: yawQ(y), pos: V(-Math.sin(y) * 0.05, 0, -Math.cos(y) * 0.05), pop: 0.3, lethal: 0.7, tear: 0.5 });
  w.setFilter(G_PROP, G_PROP);
  s.sound('spring', 0.7, 0.8);
  s.gore.dust(V(), 8, 0.35);
  s.rag.force = 'sit';
  s.face('happy');
  const p0 = s.at('pelvis').clone(), q0 = s.rag.quat.pelvis.clone(), hy = 0.42 * size + 0.13, pin = s.pin('pelvis', (t) => {
    const k = ease(Math.min(1, t / 0.3));
    return { pos: V(lerp(p0.x, 0, k), lerp(p0.y, hy, k), lerp(p0.z, 0.02, k)), quat: q0.clone().slerp(yawQ(y), k) };
  });
  yield 0.35 + p.delay * 0.7;
  s.face('scared');
  s.rag.panic = 1;
  s.sound('engine', 0.6, 0.5);
  s.sound('gasp', 0.8);
  s.each((t) => {
    if (t > 0.7) return false;
    w.wobble = Math.sin(t * 60) * 0.03;
    if (s.fxRng.chance(0.4)) s.gore.chips(V(0, 0.45, 0.1), 2, { colors: [0x8fe0ff, 0xdff6ff], size: 0.05, speed: 2.4 });
  });
  s.bump(0.35);
  yield 0.7;
  w.wobble = 0;
  const H = s.k(1, 2.6, 4.2), T = s.k(2, 1.1, 2.4), mouth = V(0, 0.4 * size, 0.06), col = s.prop('su', { type: 'visual', size: 1, pos: mouth, pop: 0, solid: false });
  col.scale.set(1.1, 0.01, 1.1);
  let h = 0.05, on = true;
  pin.release(V(0, 5, 0));
  s.trip();
  s.rag.force = 'air';
  s.face('pain');
  s.sound('splash', 1.2);
  s.sound('scream', 0.9);
  s.sound('explosion', 0.5, 1.3);
  s.bump(0.7);
  s.slowmo(0.35, 0.4);
  s.mortal(T + p.bleed);
  const sp = V(s.rnd(-4, 4), s.rnd(-6, 6), s.rnd(-4, 4)), cl = [0x8fe0ff, 0xdff6ff, 0x5cc6f2];
  s.each((t) => {
    if (!on) { h = Math.max(0.01, h - 9 * DT); } else h = Math.min(H + Math.sin(t * 9) * 0.35, h + 11 * DT);
    col.scale.set(1.1 + Math.sin(t * 31) * 0.12, h, 1.1 + Math.cos(t * 27) * 0.12);
    col.move(mouth, yawQ(t * 6));
    if (h < 0.05 && !on) { col.remove(); return false; }
    const top = _v2.copy(mouth).setY(mouth.y + h);
    s.gore.chips(top, 3, { colors: cl, size: 0.07, speed: 2.6, flat: 0.8 });
    if (s.fxRng.chance(0.4)) s.gore.soft.add(top.x, top.y, top.z, s.fxRng.range(-2, 2), 1, s.fxRng.range(-2, 2), 0.2, 0.7, 0.6, 0xe9fbff, 0x9fdcf5, 0.35, 3, 1, 0, s.fxRng.next());
    s.sound('splash', 0.6, 0.9, 0.35);
    if (on) {
      const c = s.rag.com(_v3), rx = c.x - mouth.x, rz = c.z - mouth.z;
      for (const n of s.rag.cluster('pelvis')) {
        const v = s.rag.vel[n];
        s.rag.body[n].setLinvel({ x: v.x - rx * 0.32 - v.x * 0.05, y: v.y + Math.max(-0.5, Math.min(1.4, (top.y + 0.2 - c.y) * 0.7 - v.y * 0.12 + 0.16)), z: v.z - rz * 0.32 - v.z * 0.05 }, true);
      }
      if (t < 0.25) s.rag.spin('pelvis', sp, 0.07);
      if (s.fxRng.chance(0.25)) s.gore.burst(c, UP, 6, 4, 1);
    }
  });
  yield T * 0.6;
  if (p.limbs) s.sever(p.part, { v: V(s.rnd(-3, 3), 3, s.rnd(-3, 3)) });
  if (p.limbs > 2) s.sever(s.rng.pick(['handL', 'footR', 'shinL', 'foreArmR']), { v: V(s.rnd(-3, 3), 3, s.rnd(-3, 3)) });
  yield T * 0.4;
  on = false;
  w.setFilter(G_PROP, G_PROP | G_BODY);
  s.sound('splash', 0.7, 0.7);
  const o = s.k(3, 0, 6.28), push = p.k[4] < 0.5 ? 0.25 : 1.5;
  s.rag.push('pelvis', V(Math.sin(o) * push, 0, Math.cos(o) * push));
  yield [() => w.hits > 0 || s.at().y < 0.6, 2.2];
  s.slowmo(0.25, 0.55);
  s.mortal();
  s.bump(0.8);
  s.sound('crunch', 1);
  s.sound('splat', 1);
  if (w.hits > 0 && !w.gone) {
    s.sound('glass', 1, 0.6);
    s.gore.chips(V(0, 0.4, 0), 34, { colors: [0xf7f7f4, 0xe6eef2, 0xffffff], size: 0.13, speed: 4, flat: 0.35 });
    s.gore.chips(V(0, 0.4, 0), 24, { colors: cl, size: 0.06, speed: 4 });
    w.remove();
  }
  s.gore.burst(s.at(), UP, 70, 5, 0.9);
  s.gore.gibs(s.at(), null, 5, 3);
  s.rag.force = null;
  yield 0.7;
};

CAUSE_FX.arabalar = function* (s, p) {
  const n = 5 + Math.floor(p.k[0] * 3.99), d0 = p.dir, C = [];
  s.sound('bell', 0.6, 1.2);
  s.focusMix = 0.12;
  let first = null;
  const turn = s.k(1, -0.55, 0.55);
  const spawn = (i) => {
    const a = d0 + turn * i * 0.45, d = s.dirVec(a), c = s.prop('araba', { variant: p.variant + i, size: p.size * 1.12, pos: d.clone().multiplyScalar(5.4).setY(0.52), quat: yawQ(a + Math.PI), vel: d.clone().multiplyScalar(-5), pop: 0.15, friction: 0.08, damp: 0, adamp: 1.5, lethal: 0.95, tear: 0.7, ccd: true, mass: 38 });
    const sp = lerp(7, 10, s.rng.next()) * p.power;
    c.go = true;
    s.each((t) => {
      if (c.gone || !c.go) return false;
      if (c.hits > 0 && c.hitT === undefined) c.hitT = t;
      if (t > 1.6 || (c.hitT !== undefined && t > c.hitT + 0.12)) {
        c.go = false;
        for (const k of c.colliders) k.setFriction(0.45);
        return false;
      }
      const e = V().copy(s.at()).sub(c.pos).setY(0), L = e.length();
      if (L < 0.3) return;
      e.multiplyScalar(sp / L);
      const v = c.vel;
      c.body.setLinvel({ x: v.x + (e.x - v.x) * 0.12, y: v.y, z: v.z + (e.z - v.z) * 0.12 }, true);
      const y = Math.atan2(e.x, e.z), f = V(0, 0, 1).applyQuaternion(c.quat), yc = Math.atan2(f.x, f.z), dy = Math.atan2(Math.sin(y - yc), Math.cos(y - yc));
      c.body.setAngvel({ x: 0, y: dy * 9, z: 0 }, true);
      if (s.fxRng.chance(0.12)) s.gore.sparks(_v2.copy(c.pos).setY(0.05), 3, 2.5);
    });
    C.push(c);
    return c;
  };
  yield p.delay * 0.4;
  first = spawn(0);
  s.notice(() => first.pos, 0.05);
  s.flee(p.dir, 1.8, 0.1);
  s.sound('horn', 0.5, 1.7);
  s.sound('engine', 0.5, 1.6);
  s.focusPoint = () => first.pos;
  yield [() => first.hits > 0, 2];
  s.slowmo(0.3, 0.55);
  s.trip();
  s.bump(0.7);
  s.mortal(p.bleed + n * 0.35);
  s.rag.push('pelvis', s.dirVec(d0).multiplyScalar(-2.2).setY(s.k(2, 1.2, 3.4)));
  s.focusPoint = null;
  for (let i = 1; i < n; i++) {
    spawn(i);
    s.sound('bell', 0.35, 1.3 + i * 0.1);
    yield s.k(3, 0.3, 0.55);
    if (i % 2 && s.at().y < 0.8) s.rag.push('pelvis', V(s.rnd(-1, 1), s.rnd(1.5, 3), s.rnd(-1, 1)));
  }
  yield [() => C.every((c) => !c.go), 1.4];
  s.mortal();
  if (p.k[4] < 0.45) {
    const b = dropOn(s, 'araba', { h: 6, size: 1.7, variant: p.variant + 9, mass: 90, lethal: 0.8 });
    s.rag.look = () => b.pos;
    yield [() => b.hits > 0 || b.pos.y < 0.8, 2];
    s.bump(0.8);
    s.sound('crunch', 1.1);
    pancake(s, UP, { thin: 0.4, chance: 0.6, near: V(b.pos.x, 0.2, b.pos.z), radius: 1 });
    s.gore.burst(s.at(), UP, 60, 4.5, 1);
  }
  yield 0.7;
};

CAUSE_FX.karadelik = function* (s, p) {
  const d = s.dirVec(p.dir), at = d.clone().multiplyScalar(s.k(0, 1.5, 2.1)).setY(s.k(1, 1.35, 1.9)), H = s.prop('karadelik', { type: 'visual', size: 1, pos: at, pop: 0.5, solid: false });
  let r = 0.35, pull = 0;
  const tq = V(s.rnd(-0.6, 0.6), 0, s.rnd(-0.6, 0.6));
  H.scale.setScalar(0.3);
  s.notice(() => at, 0.1);
  s.sound('wind', 0.8, 0.6);
  s.focusPoint = () => at;
  s.focusMix = 0.4;
  const J = s.rng.shuffle(['sandalye', 'labut', 'fici', 'tugla', 'saksi', 'muz']).slice(0, 4).map((k, i) => {
    const a = i * 1.57 + p.k[2] * 6;
    return s.prop(k, { pos: V(at.x + Math.sin(a) * 2.2, 0.4, at.z + Math.cos(a) * 2.2), pop: 0.3, lethal: 0.4, tear: 0.2, variant: i });
  });
  s.stretch = {};
  s.each((t) => {
    if (H.gone) return false;
    H.scale.setScalar(r * (1 + Math.sin(t * 13) * 0.03));
    H.move(at, eq(tq.x + Math.sin(t) * 0.1, t * 3.4, tq.z));
    if (s.fxRng.chance(0.6)) {
      const a = s.fxRng.range(0, 6.28), R = 1.6;
      s.gore.glow.add(at.x + Math.sin(a) * R, at.y + s.fxRng.range(-0.4, 0.4), at.z + Math.cos(a) * R, -Math.sin(a) * 2.8 + Math.cos(a) * 2, 0, -Math.cos(a) * 2.8 - Math.sin(a) * 2, 0.05, 0.01, 0.6, 0xffd9ff, 0xb45cff, 0.9, 0, 0, 0.6, 0.5);
    }
    s.sound('wind', 0.5, 0.5, 0.8);
    for (const q of J) {
      if (q.gone) continue;
      const e = _v2.copy(at).sub(q.pos), D = e.length();
      if (D < 0.4 * r + 0.15) {
        q.remove();
        s.sound('whoosh', 0.6, 1.6);
        continue;
      }
      e.multiplyScalar(pull * 22 / (D * D + 0.6) / D);
      q.body.setLinvel({ x: q.vel.x * 0.985 + e.x * DT * 2, y: q.vel.y * 0.985 + (e.y * 2 + 9.81 * pull) * DT, z: q.vel.z * 0.985 + e.z * DT * 2 }, true);
    }
    if (pull > 0) for (const n of PART_NAMES) {
      if (s.rag.removed.has(n)) continue;
      const e = _v2.copy(at).sub(s.at(n)), D = e.length(), k = pull * 30 / (D * D + 0.5);
      s.stretch[n] = lerp(s.stretch[n] || 1, 1 + Math.max(0, 1.5 - D) * 0.75 * pull, 0.1);
      if (D < 0.34 * r + 0.14 && n !== s.spare) {
        if (n === 'pelvis' || n === 'chest') { s.gore.burst(s.at(n), null, 30, 3); }
        s.sound('squish', 0.8, 1.4, 0.05);
        s.vanish(n);
        continue;
      }
      e.divideScalar(D);
      const v = s.rag.vel[n];
      s.rag.body[n].setLinvel({ x: v.x * 0.98 + (e.x * k + e.z * 3.2 * pull) * DT, y: v.y * 0.98 + (e.y * k + 9.4 * Math.min(1, pull * 1.2 / (D * 0.7 + 0.3))) * DT, z: v.z * 0.98 + (e.z * k - e.x * 3.2 * pull) * DT }, true);
    }
  });
  yield* s.tween(0.5 + p.delay * 0.4, (k) => { r = lerp(0.3, 0.8, k); pull = k * 0.16; });
  s.rag.walk = d.clone().multiplyScalar(-1.7);
  s.sound('scream', 0.9);
  s.face('scared');
  yield* s.tween(s.k(3, 0.7, 1.3), (k) => { pull = lerp(0.16, 0.5, k); });
  s.trip();
  s.rag.force = 'air';
  s.face('pain');
  s.mortal(4);
  s.bump(0.4);
  s.spare = s.rng.pick(['footL', 'footR', 'handL', 'handR']);
  const cuts = s.rng.shuffle(['handL', 'foreArmR', 'shinL', 'upperArmL', 'thighR', 'head', 'chest', 'thighL', 'upperArmR', 'foreArmL', 'shinR']);
  if (!cuts.includes(s.spare)) cuts.splice(2, 0, s.spare);
  yield* s.tween(0.5, (k) => { pull = lerp(0.5, 1, k); r = lerp(0.8, 1, k); });
  let i = 0;
  yield [() => {
    i++;
    if (i % 9 === 0 && cuts.length) {
      const near = cuts.filter((n) => !s.rag.severed.has(n) && !s.rag.removed.has(n)).sort((a, b) => s.at(a).distanceTo(at) - s.at(b).distanceTo(at))[0];
      if (near && s.at(near).distanceTo(at) < 1.5) { cuts.splice(cuts.indexOf(near), 1); s.sever(near, { quiet: i % 18 !== 0 }); }
    }
    pull = Math.min(1.6, pull + DT * 0.35);
    return PART_NAMES.every((n) => s.rag.removed.has(n) || n === s.spare);
  }, 3.6];
  if (!s.rag.severed.has(s.spare)) s.sever(s.spare, { quiet: true });
  for (const n of PART_NAMES) if (n !== s.spare && !s.rag.removed.has(n)) s.vanish(n);
  yield 0.2;
  pull = 0;
  s.mortal(0.2);
  s.sound('gasp', 0.7, 0.5);
  yield* s.tween(0.35, (k) => { r = lerp(1, 0.12, k * k); });
  yield 0.2;
  s.slowmo(0.4, 0.4);
  s.gore.flash(at, 2.6, 0xe6c2ff);
  s.sound('explosion', 0.9, 1.6);
  s.bump(0.7);
  s.gore.sparks(at, 40, 7, 0xb45cff);
  s.gore.burst(at, null, 70, 5.5, 1.1);
  s.gore.boneBits(at, null, 6, 4);
  s.gore.gibs(at, null, 6, 4);
  H.remove();
  const o = s.spare;
  if (!s.rag.removed.has(o)) {
    s.rag.body[o].setTranslation(at, true);
    s.rag.pos[o].copy(at);
    s.rag.prevPos[o].copy(at);
    s.rag.body[o].setLinvel({ x: -d.x * 3 + s.rnd(-1, 1), y: 3.5, z: -d.z * 3 + s.rnd(-1, 1) }, true);
    s.rag.body[o].setAngvel({ x: 9, y: 4, z: -6 }, true);
    s.stretch[o] = 1;
  }
  s.focusPoint = null;
  yield 1.2;
};

CAUSE_FX.kukla = function* (s, p) {
  const B = V(0, 6.5, 0), bar = s.prop('kukla_carpi', { type: 'visual', size: 1.1, pos: B, pop: 0.2 });
  let tiltA = 0, tiltB = 0;
  const S = [['handL', 0.88, 0], ['handR', -0.88, 0], ['head', 0, 0.6], ['footL', 0.4, -0.4], ['footR', -0.4, -0.4]].map(([n, x, z]) => ({ n, tip: V(x, -0.06, z), len: 9, on: false, pull: null, l: null })), tip = (o, out) => (o.pull ? out.copy(o.pull) : out.copy(o.tip).applyQuaternion(bar.quat).add(bar.pos));
  s.face('happy');
  const mv = s.each((t) => { bar.move(B.clone(), eq(tiltA, Math.sin(t * 1.3) * 0.12, tiltB)); });
  yield* s.tween(0.5, (k) => { B.y = lerp(6.5, 3.05, back(k)); });
  s.sound('spring', 0.4, 1.6);
  for (const o of S) {
    o.on = true;
    o.l = s.link(() => tip(o, _v3).clone(), () => s.view[o.n].pos, { width: 0.008, color: '#f6ecd8' });
    o.len = tip(o, V()).distanceTo(s.at(o.n));
    s.sound('card', 0.5, 1.6, 0.02);
    yield 0.05;
  }
  const L0 = S.map((o) => o.len);
  s.notice(() => bar.pos, 0.05);
  s.each(() => {
    for (const o of S) {
      if (!o.on || s.rag.removed.has(o.n)) continue;
      const e = tip(o, _v2).sub(s.at(o.n)), D = e.length();
      if (D <= o.len) continue;
      e.divideScalar(D);
      const v = s.rag.vel[o.n], vr = v.dot(e), want = Math.min(14, (D - o.len) * 16), dv = Math.max(0, want - vr) * 0.6;
      if (dv > 0) s.rag.body[o.n].setLinvel({ x: v.x + e.x * dv, y: v.y + e.y * dv, z: v.z + e.z * dv }, true);
    }
    return S.some((o) => o.on);
  });
  yield p.delay * 0.4;
  const T = s.k(0, 1.7, 3), bpm = s.k(1, 6.5, 10);
  s.sound('fanfare', 0.35, 1.3);
  s.rag.force = 'dangle';
  yield* s.tween(T, (k) => {
    const t = k * T, w = t * bpm;
    tiltB = Math.sin(w) * 0.42;
    tiltA = Math.sin(w * 0.5) * 0.25;
    B.x = Math.sin(w * 0.5) * 0.3;
    B.y = 3.1 + Math.abs(Math.sin(w)) * 0.12;
    S[0].len = L0[0] - 0.5 - 0.35 * Math.sin(w);
    S[1].len = L0[1] - 0.5 + 0.35 * Math.sin(w);
    S[2].len = L0[2] - 0.12;
    S[3].len = L0[3] - 0.35 * Math.max(0, Math.sin(w));
    S[4].len = L0[4] - 0.35 * Math.max(0, -Math.sin(w));
    s.rag.balance = Math.max(s.rag.balance, 0.5);
    if (k > 0.75) s.face('scared');
  });
  s.sound('drumroll', 0.6, 1.4);
  s.trip();
  s.rag.force = 'air';
  s.face('pain');
  s.mortal(p.bleed + 2.2);
  s.sound('scream', 0.8);
  const order = s.rng.shuffle(S), cutOf = { handL: ['handL', 'foreArmL', 'upperArmL'], handR: ['handR', 'foreArmR', 'upperArmR'], head: ['head'], footL: ['footL', 'shinL', 'thighL'], footR: ['footR', 'shinR', 'thighR'] };
  for (const o of S) o.len = Math.min(o.len, tip(o, V()).distanceTo(s.at(o.n)));
  const n = Math.min(5, 2 + p.limbs);
  s.focusPoint = () => V(0, 1.8, 0);
  s.focusMix = 0.4;
  for (let i = 0; i < 5; i++) {
    const o = order[i];
    if (i >= n) {
      o.on = false;
      s.unlink(o.l);
      s.sound('crack', 0.6, 1.8, 0);
      continue;
    }
    const a = i * 1.35 + p.dir, from = tip(o, V()), to = V(Math.sin(a) * 1.7, 3 + s.rnd(0, 0.6), Math.cos(a) * 1.7);
    o.pull = from.clone();
    o.len = Math.min(o.len, from.distanceTo(s.at(o.n)) * 0.75);
    yield* s.tween(s.k(2, 0.16, 0.34), (k) => { o.pull.lerpVectors(from, to, k); o.len = Math.max(0.5, o.len - 0.05); });
    s.sever(s.rng.pick(cutOf[o.n]), { v: V().copy(to).sub(s.at(o.n)).normalize().multiplyScalar(3) });
    s.bump(0.5);
    s.slowmo(0.35, 0.28);
    s.gore.burst(s.at('chest'), UP, 30, 5, 1);
    yield 0.12;
  }
  yield 0.6;
  s.mortal();
  yield* s.tween(0.5, (k) => { B.y = lerp(3.1, 7.2, k); tiltA = k; });
  for (const o of S) if (o.on) {
    o.on = false;
    s.unlink(o.l);
    s.sound('crack', 0.5, 1.9, 0);
    yield 0.15;
  }
  s.stop(mv);
  bar.remove();
  s.focusPoint = null;
  yield 0.6;
};

CAUSE_FX.pasta = function* (s, p) {
  const d = s.dirVec(p.dir * 0.12 - 0.36), end = d.clone().multiplyScalar(0.95), from = d.clone().multiplyScalar(4.4), c = s.prop('pasta', { type: 'visual', size: p.size * 1.25, variant: p.variant, pos: from.clone().setY(0.55), quat: yawQ(Math.atan2(-d.x, -d.z)), pop: 0.25 });
  s.face('happy');
  s.rag.look = () => c.pos;
  s.rag.panic = 0.1;
  s.sound('fanfare', 0.5, 1.2);
  let y = 0.55;
  const wick = () => V(0, 0.64, 0.02).multiplyScalar(c.size).applyQuaternion(c.quat).add(c.pos), base0 = c.quat.clone();
  yield* s.tween(0.55 + p.delay * 0.35, (k) => {
    c.move(V().lerpVectors(from, end, ease(k)).setY(y + Math.abs(Math.sin(k * 16)) * 0.12), base0.clone().multiply(eq(0, 0, Math.sin(k * 16) * 0.12)));
  });
  s.sound('clap', 0.5);
  if (p.k[0] < 0.5) {
    s.rag.reach.L = () => _v4.copy(c.pos).add(V(0.3, 0.15, 0));
    s.rag.reach.R = () => _v4.copy(c.pos).add(V(-0.3, 0.15, 0));
  }
  const T = s.k(1, 0.8, 1.7);
  s.sound('fire', 0.5, 1.8);
  s.each((t) => {
    if (c.gone) return false;
    if (s.fxRng.chance(0.7)) s.gore.sparks(wick(), 2, 1.6, 0xffd36b);
    const k = t / T;
    c.scale.setScalar(1 + Math.sin(t * t * 26) * 0.07 * k);
    c.move(end.clone().setY(y), base0.clone().multiply(eq(0, Math.sin(t * 40) * 0.05 * k, 0)));
    s.sound('fire', 0.3, 1.8, 0.25);
  });
  yield T * 0.6;
  s.face('scared');
  s.rag.panic = 1;
  s.sound('gasp', 0.9);
  s.rag.reach.L = s.rag.reach.R = null;
  if (p.k[2] < 0.5) s.rag.walk = d.clone().multiplyScalar(-1.9);
  yield T * 0.4;
  const at = c.pos.clone(), icing = [[0xff8fb8, 0xf7f7f4], [0x7a4a2b, 0xff8fb8], [0x3cc8ff, 0xf7f7f4]][p.variant % 3];
  c.remove();
  s.slowmo(0.2, 0.8);
  s.explode(at, { speed: s.k(3, 7.5, 11), radius: 3.2, cut: 0.5, max: p.limbs + 1, big: 1.2, up: 0.6 });
  s.mortal();
  s.tint(0x1b1412, 0.4, 0.2);
  s.sound('splat', 1);
  s.gore.chips(at, 90, { colors: [...icing, ...icing, 0xffc93c, 0xe2322f], size: 0.1, speed: 6, flat: 0.55 });
  s.gore.chips(at, 40, { colors: CONFETTI, size: 0.05, speed: 6.5, flat: 0.1, flutter: 0.7 });
  s.each((t) => {
    if (t > 1.8) return false;
    if (s.fxRng.chance(0.4)) s.gore.fire(_v.set(at.x + s.fxRng.range(-0.4, 0.4), 0.06, at.z + s.fxRng.range(-0.4, 0.4)), 1, 0.3, 1.3);
  });
  for (let i = 0; i < 7; i++) s.gore.stick(s.view[s.rng.pick(PART_NAMES)], V(0, 0, 0.12), V(0, 0, 1), 0.08);
  yield 1.5;
};

CAUSE_FX.ordek = function* (s, p) {
  const size = p.size * s.k(0, 1.05, 1.45), n = 2 + Math.floor(p.k[1] * 2.99);
  yield p.delay * 0.3;
  const q = dropOn(s, 'ordek', { h: s.k(2, 6.5, 8.5), size, variant: p.variant, rot: [s.rnd(-0.3, 0.3), s.rnd(0, 6.28), 0], spin: 0.8, off: 0.12, bounce: 0.78, lethal: 0.42, tear: 0.5, mass: 105, adamp: 1.2, snd: 'bounce' });
  s.notice(() => q.pos, 0.05);
  s.flee(p.dir, 1.7, 0.15);
  s.focusPoint = () => q.pos;
  s.focusMix = 0.2;
  s.sound('whoosh', 0.6, 0.6);
  let b = 0, sq = 0;
  q.muteFloor = true;
  s.each(() => { if (q.gone) return false; sq *= 0.86; q.scale.set(1 + sq * 0.28, 1 - sq * 0.38, 1 + sq * 0.28); });
  while (b < n) {
    yield [() => q.vel.y < -2, 1.6];
    const v0 = V();
    yield [() => { if (q.vel.y < -2) v0.copy(q.vel); return q.vel.y > -1.2 || q.pos.y < 0.45 * size; }, 1.8];
    b++;
    const last = b === n;
    sq = 1;
    const near = Math.hypot(q.pos.x - s.at().x, q.pos.z - s.at().z) < 1.1 * size;
    s.sound('bounce', 1.1, 1.7 - b * 0.12, 0);
    s.sound('horn', 0.4, 2.2, 0);
    s.bump(0.75);
    s.gore.dust(q.pos, 12, 0.45);
    s.trip();
    if (near) {
      s.sound('squish', 1.1);
      s.sound('crunch', 0.8);
      s.mortal(p.bleed + (n - b) * 0.9);
      s.face('pain');
      s.slowmo(0.25, b === 1 ? 0.6 : 0.3);
      pancake(s, UP, { thin: 0.42 - b * 0.05, spread: 1.24, chance: 0.4 + b * 0.18, near: V(q.pos.x, 0.2, q.pos.z), radius: 0.95 * size });
      s.gore.burst(V(q.pos.x, 0.15, q.pos.z), UP, 70, 5.5, 1.3);
      s.gore.splat(s.at().x, s.at().z, 0.3);
      if (p.limbs >= b) s.sever(b === 1 ? p.part : s.rng.pick(['handL', 'footR', 'shinL', 'foreArmR', 'head']), { v: V(s.rnd(-3, 3), 3.5, s.rnd(-3, 3)) });
    }
    const t = s.at(), up = last ? 1.6 : lerp(5, 6.4, s.rng.next()), T = 2 * up / 9.81;
    q.body.setLinvel({ x: (t.x - q.pos.x) / T + s.rnd(-0.2, 0.2), y: up, z: (t.z - q.pos.z) / T + s.rnd(-0.2, 0.2) }, true);
    q.body.setAngvel({ x: 0, y: s.rnd(-2, 2), z: 0 }, true);
    if (!last) {
      const f = new Vector3(0, 1, 0).applyQuaternion(q.quat);
      q.body.setAngvel({ x: f.z * -3, y: s.rnd(-2, 2), z: f.x * 3 }, true);
    }
  }
  for (const c of q.colliders) {
    c.setRestitution(0.1);
    c.setRestitutionCombineRule(s.R.CoefficientCombineRule.Average);
  }
  s.focusPoint = null;
  s.mortal();
  yield 0.8;
  s.sound('horn', 0.6, 2);
  sq = 0.5;
  yield 0.4;
};

CAUSE_FX.cukur = function* (s, p) {
  const c = s.at('pelvis'), at = V(c.x, 0, c.z), size = p.size * 1.12, h = s.prop('cukur', { type: 'visual', size, pos: at, pop: 0.35, solid: false });
  s.sound('whoosh', 0.7, 1.4);
  s.focusPoint = () => V(at.x, 0.9, at.z);
  s.focusMix = 0.5;
  const y0 = c.y;
  s.rag.balance = 1;
  for (const n of PART_NAMES) s.rag.collider[n].setCollisionGroups(groups(G_BODY, G_BODY));
  const pin = s.pin('pelvis', (t) => ({ pos: V(at.x + Math.sin(t * 3) * 0.03, y0 + 0.06 + Math.sin(t * 9) * 0.03, at.z), quat: s.rag.quat.pelvis.clone().slerp(new Quaternion(), 0.2) }));
  s.rag.force = 'run';
  yield 0.2 + p.delay * 0.45;
  s.rag.look = V(at.x, -1, at.z + 0.3);
  s.face('scared');
  s.sound('gasp', 0.9);
  yield s.k(0, 0.25, 0.6);
  s.rag.force = 'dive';
  s.sound('scream', 1);
  pin.release(V(0, -2.5, 0));
  yield [() => s.at('head').y < -0.35, 1.6];
  const from = s.at('pelvis').clone(), pin2 = s.pin('pelvis', (t) => ({ pos: V(at.x, lerp(from.y, -2.6, Math.min(1, t * 3)), at.z) }));
  s.rag.hidden = true;
  const m = V(at.x, 0.06, at.z), T = s.k(1, 1, 1.9);
  s.mortal(T + p.bleed);
  const snd = s.rng.shuffle(['saw', 'crunch', 'squish', 'crack', 'bell', 'zap', 'glass', 'crunch', 'horn']);
  let i = 0;
  for (let t = 0; t < T; t += 0.2) {
    s.sound(snd[i++ % snd.length], 0.9, s.rnd(0.7, 1.3), 0);
    s.bump(0.4);
    s.gore.burst(m, UP, 26, s.rnd(5, 8), 0.28);
    s.gore.gibs(m, V(0, 6, 0), 2, 2.4);
    if (s.rng.chance(0.5)) s.gore.boneBits(m, V(0, 7, 0), 1, 2);
    if (s.rng.chance(0.4)) s.gore.sparks(m, 8, 5);
    h.scale.setScalar(1 + s.rnd(-0.06, 0.08));
    yield 0.2;
  }
  const cuts = s.rng.shuffle(['handL', 'handR', 'foreArmL', 'upperArmR', 'shinR', 'thighL', 'head', 'footR', 'chest']).slice(0, 2 + p.limbs);
  s.rag.hidden = false;
  pin2.release();
  s.rag.force = 'air';
  for (const n of cuts) s.sever(n, { quiet: true });
  s.sound('explosion', 0.7, 0.7);
  s.sound('splat', 1.1);
  s.bump(0.8);
  s.slowmo(0.35, 0.5);
  s.face('pain');
  const done = new Set();
  for (const n of PART_NAMES) {
    const r = s.rag.rootPart(n);
    if (done.has(r)) continue;
    done.add(r);
    const big = s.rag.cluster(r).length > 3, vy = big ? s.k(2, 7, 8.2) : s.rnd(7.5, 9), a = s.rnd(0, 6.28), v = big ? 0.9 : s.rnd(0.8, 2);
    const rootAt = s.at(r).clone();
    for (const q of s.rag.cluster(r)) {
      s.rag.place(q, V().copy(s.at(q)).sub(rootAt).add(V(at.x, -0.9, at.z)));
      s.rag.body[q].setLinvel({ x: Math.sin(a) * v, y: vy, z: Math.cos(a) * v }, true);
    }
    s.rag.spin(r, V(s.rnd(-5, 5), s.rnd(-3, 3), s.rnd(-5, 5)));
  }
  s.gore.burst(m, UP, 120, 8, 0.35);
  const up = new Set();
  const g = s.each(() => {
    for (const n of PART_NAMES) if (!up.has(n) && s.at(n).y > 0.35) {
      up.add(n);
      s.rag.collider[n].setCollisionGroups(groups(G_BODY, G_BODY | G_PROP | G_FLOOR));
    } else if (!up.has(n) && s.rag.vel[n].y < 6) s.rag.push(n, V((at.x - s.at(n).x) * 0.4, 1, (at.z - s.at(n).z) * 0.4), 0);
    return up.size < PART_NAMES.length;
  });
  yield [() => up.size === PART_NAMES.length, 1.2];
  s.stop(g);
  for (const n of PART_NAMES) if (!up.has(n)) {
    s.rag.body[n].setTranslation({ x: at.x + s.rnd(-0.3, 0.3), y: 0.6, z: at.z + s.rnd(-0.3, 0.3) }, true);
    s.rag.collider[n].setCollisionGroups(groups(G_BODY, G_BODY | G_PROP | G_FLOOR));
  }
  yield* s.tween(0.3, (q) => h.scale.setScalar(Math.max(0.02, 1 - q)));
  h.remove();
  s.sound('bounce', 0.6, 1.6);
  s.rag.force = null;
  s.focusPoint = null;
  yield [() => s.at('pelvis').y < 0.7, 2.4];
  s.mortal();
  s.sound('squish', 1);
  yield 0.6;
};

CAUSE_FX.esya = function* (s, p) {
  const kinds = s.rng.shuffle(['buzdolabi', 'kanepe', 'camasir', 'televizyon', 'kuvet', 'tuvalet', 'fici', 'sandalye']).slice(0, 3 + Math.floor(p.k[0] * 2.99));
  yield p.delay * 0.4;
  let i = 0;
  s.focusMix = 0.18;
  s.sound('whoosh', 0.6, 0.7);
  for (const k of kinds) {
    const big = i === kinds.length - 1, q = dropOn(s, k, { h: s.rnd(6.5, 8.5), variant: p.variant + i, size: k === 'sandalye' ? 1.2 : 1, off: i ? 0.3 : 0.12, spin: 2.5, lethal: 0.7, tear: 0.8, vy: -3 * p.power, mass: k === 'tuvalet' ? 45 : undefined });
    if (!i) { s.notice(() => q.pos, 0.02); s.flee(p.dir, 1.8, 0.1); }
    s.focusPoint = () => q.pos;
    i++;
    s.sound('whoosh', 0.5, s.rnd(0.6, 1), 0.1);
    yield [() => q.hits > 0 || q.pos.y < 0.55, 2];
    const c = V(q.pos.x, 0.2, q.pos.z);
    s.bump(0.75);
    s.trip();
    s.mortal(p.bleed + (kinds.length - i) * 0.8);
    s.sound('crunch', 0.9);
    if (i === 1 || big) s.slowmo(0.28, 0.45);
    if (k === 'televizyon') {
      s.sound('glass', 1);
      s.gore.sparks(q.pos, 26, 5, 0x9fe3ff);
      s.gore.chips(q.pos, 14, { colors: [0x3cc8ff, 0x27435a], size: 0.07 });
      s.rag.force = 'shock';
      s.run((function* () { yield 0.45; if (s.rag.force === 'shock') s.rag.force = null; })());
    } else if (k === 'buzdolabi') s.gore.chips(q.pos, 26, { colors: [0xe2322f, 0x9be22d, 0xffc93c, 0xf7f7f4], size: 0.09, flat: 0.9 }); else if (k === 'kuvet' || k === 'camasir' || k === 'tuvalet') {
      s.sound('splash', 1);
      s.gore.chips(q.pos, 34, { colors: [0x8fe0ff, 0xdff6ff], size: 0.07, flat: 0.8, speed: 4 });
    } else s.gore.chips(q.pos, 14, { colors: [0xf6ecd8, 0xa5693c], size: 0.1 });
    s.gore.dust(c, 8, 0.45);
    pancake(s, UP, { thin: 0.42, spread: 1.22, chance: 0.3 + i * 0.08, near: c, radius: 0.9 });
    if (s.cuts < p.limbs && s.rng.chance(0.5)) s.sever(i === 1 ? p.part : s.rng.pick(['handL', 'foreArmR', 'shinL', 'footR', 'upperArmL']), { v: V(s.rnd(-3, 3), 3, s.rnd(-3, 3)) });
    yield s.rnd(0.05, 0.3);
  }
  s.focusPoint = null;
  s.mortal();
  yield 0.8;
};

// ====================================================================================================
// ZİNCİRLEME KAZALAR: ana sebepten sonra, gövdenin o anki yerine ve hâline göre
// ====================================================================================================
const target = (s) => {
  const r = s.rag;
  for (const n of ['head', 'chest', 'pelvis', 'thighL', 'footL', 'footR', 'handL', 'handR']) if (!r.removed.has(n) && s.at(n).y > -0.2) return n;
  return 'pelvis';
};

CHAIN_FX.saksi = function* (s, e) {
  const n = target(s), q = dropOn(s, 'saksi', { h: 5.5, variant: e.variant, size: 1.35 * e.power, off: 0.05, vy: -3, spin: 3, lethal: 1.3, tear: 0.7 });
  s.rag.look = () => q.pos;
  s.sound('whoosh', 0.5, 1.4);
  yield [() => q.hits > 0 || q.pos.y < 0.35, 1.6];
  const at = q.pos.clone();
  q.remove();
  s.sound('crack', 1, 1.2);
  s.sound('glass', 0.6, 0.7);
  s.bump(0.4);
  s.gore.chips(at, 26, { colors: [0xc8693f, 0xdd7f52], size: 0.1, speed: 3.4, flat: 0.25 });
  s.gore.chips(at, 20, { colors: [0x3a2417, 0x5b4030], size: 0.05, speed: 2.4 });
  s.gore.chips(at, 8, { colors: CONFETTI, size: 0.07, speed: 2.5, flutter: 0.6, flat: 0.15 });
  s.gore.burst(s.at(n), UP, 34, 4);
  yield 0.35;
};
CHAIN_FX.ors = function* (s, e) {
  const n = target(s), q = dropOn(s, 'ors', { h: 7, size: 1.15 * e.power, off: 0.08, vy: -2.5, spin: 1.2, lethal: 0.8, tear: 0.9 });
  s.sound('whoosh', 0.6, 0.6);
  yield [() => q.hits > 0 || q.pos.y < 0.45, 1.8];
  s.slowmo(0.3, 0.35);
  s.sound('bell', 1, 0.7);
  s.sound('crunch', 1);
  s.bump(0.8);
  s.gore.burst(s.at(n), UP, 60, 5, 1);
  s.gore.gibs(s.at(n), null, 4, 3);
  pancake(s, UP, { thin: 0.32, spread: 1.3, chance: 0.85, near: V(q.pos.x, 0.15, q.pos.z), radius: 0.55 });
  s.gore.dust(q.pos, 8, 0.4);
  yield 0.4;
};
CHAIN_FX.tava = function* (s, e) {
  const n = target(s), size = 1.7 * e.power, len = 0.85 * size, q = s.prop('tava', { type: 'kinematic', size, pos: V(0, 3, 0), lethal: 0.7, tear: 0.7, pop: 0.15 });
  let a = -1.9, h = 0;
  const at = V().copy(s.at(n)), pose = () => {
    const piv = V(at.x + Math.sin(e.dir) * len, Math.max(0.18, at.y) + h, at.z + Math.cos(e.dir) * len), o = s.dirVec(e.dir + Math.PI + a).multiplyScalar(len);
    q.move(piv.add(o), yawQ(e.dir + Math.PI + a).multiply(_q.setFromAxisAngle(_v.set(0, 0, 1), Math.PI / 2)));
  };
  s.each(() => { pose(); return !q.gone; });
  yield* s.tween(0.35, (k) => { a = lerp(-1.6, -2.1, k); at.copy(s.at(n)); });
  s.sound('whoosh', 0.9, 1.3);
  yield* s.tween(0.13, (k) => { a = lerp(-2.1, 0.1, k); });
  s.sound('bell', 1.2, 0.9);
  s.sound('thud', 0.8);
  s.bump(0.6);
  s.slowmo(0.3, 0.3);
  const v = s.dirVec(e.dir + Math.PI / 2).multiplyScalar(4.5 * e.power).setY(2.6);
  s.rag.push(n, v, 1);
  s.rag.spin(n, V(s.rnd(-6, 6), s.rnd(-6, 6), s.rnd(-6, 6)));
  s.gore.burst(at, v.clone().normalize(), 40, 5);
  s.rag.balance = 0;
  yield* s.tween(0.2, (k) => { a = lerp(0.1, 0.9, k); });
  yield* s.tween(0.25, (k) => { h = k * 3; });
  q.remove();
  yield 0.35;
};
CHAIN_FX.bomba = function* (s, e) {
  const n = target(s), d = s.dirVec(e.dir), t = s.at(n), q = s.prop('bomba', { size: 1.1 * e.power, pos: V(t.x + d.x * 3, 1, t.z + d.z * 3), vel: d.clone().multiplyScalar(-4).setY(2), spin: V(-d.z * 9, 0, d.x * 9), pop: 0.1, lethal: 0.2, tear: 0 });
  s.rag.look = () => q.pos;
  s.sound('fire', 0.5, 1.6);
  s.each(() => {
    if (q.gone) return false;
    if (s.fxRng.chance(0.7)) s.gore.sparks(V(0.09, 0.38, 0).multiplyScalar(q.size).applyQuaternion(q.quat).add(q.pos), 2, 1.5);
    const c = s.at(n);
    q.body.setLinvel({ x: q.vel.x * 0.98 + (c.x - q.pos.x) * 0.08, y: q.vel.y, z: q.vel.z * 0.98 + (c.z - q.pos.z) * 0.08 }, true);
  });
  yield 0.95;
  s.face('scared');
  q.scale.setScalar(1.2);
  yield 0.12;
  const at = q.pos.clone();
  q.remove();
  s.slowmo(0.3, 0.4);
  s.explode(at.setY(Math.max(0.1, at.y - 0.1)), { speed: 6 * e.power, radius: 2.3, cut: 0.3, max: 2, up: 0.7 });
  s.tint(0x1b1412, 0.4, 0.2);
  yield 0.8;
};
CHAIN_FX.simsek = function* (s, e) {
  const n = target(s), top = V(s.at(n).x + s.rnd(-1, 1), 8, s.at(n).z + s.rnd(-1, 1));
  for (let i = 0; i < 2; i++) {
    s.gore.flash(s.at(n), 1.8, 0xbfe6ff);
    s.gore.bolt(top, V().copy(s.at(n)), { width: 0.05, jag: 0.6, life: 0.14 });
    s.sound('zap', 1.1, 1, 0);
    s.sound('explosion', 0.6, 1.4, 0);
    s.bump(0.6);
    if (!s.dead) { s.rag.force = 'shock'; } else for (const k of ['chest', 'pelvis', 'thighL', 'thighR', 'head']) if (!s.rag.removed.has(k)) s.rag.push(k, V(s.rnd(-1, 1), s.rnd(1, 2.4), s.rnd(-1, 1)), 0);
    s.gore.sparks(s.at(n), 18, 5, 0x9fe3ff);
    yield 0.28;
    s.rag.force = null;
    yield 0.14;
  }
  s.tint(0x14110f, 0.55 * e.power, 0.3);
  s.each((t) => {
    if (t > 2) return false;
    if (s.fxRng.chance(0.25)) s.gore.smoke(s.at(n), 1, 0.3, 0x4a4a52, 1.3, 1);
  });
  yield 0.4;
};
CHAIN_FX.oyuncak = function* (s, e) {
  const n = target(s), d = s.dirVec(e.dir), t = s.at(n), q = s.prop('oyuncak', { size: 1.7 * e.power, variant: e.variant, pos: V(t.x + d.x * 3.4, 0.36, t.z + d.z * 3.4), quat: yawQ(e.dir + Math.PI), vel: d.clone().multiplyScalar(-6), friction: 0.12, damp: 0, lethal: 0.8, tear: 0.6, mass: 30, pop: 0.12, ccd: true });
  s.sound('engine', 0.6, 2);
  s.sound('horn', 0.5, 2);
  s.each((k) => {
    if (k > 1.1 || q.gone) return false;
    const v = q.vel;
    q.body.setLinvel({ x: v.x + (-d.x * 7 - v.x) * 0.15, y: v.y, z: v.z + (-d.z * 7 - v.z) * 0.15 }, true);
    s.sound('engine', 0.35, 2.1, 0.3);
  });
  yield [() => q.hits > 0, 1];
  s.bump(0.5);
  s.sound('crunch', 0.9);
  s.rag.push(n, d.clone().multiplyScalar(-2.4).setY(2.2));
  s.gore.burst(s.at(n), UP, 40, 4.5);
  yield 0.75;
};
CHAIN_FX.ates = function* (s, e) {
  const T = 1.9 * e.power, list = PART_NAMES.filter((n) => !s.rag.removed.has(n));
  s.sound('fire', 1);
  s.gore.flash(s.at(target(s)), 1.2, 0xffa040);
  s.tint(0x14110f, 0.75, T);
  s.rag.panic = 1;
  const b = s.rag.balance;
  if (!s.dead && s.rag.pos.pelvis.y > 0.7) s.rag.balance = Math.max(b, 0.45);
  s.each((t) => {
    if (t > T + 1) return false;
    const k = t < T ? 1 : 1 - (t - T);
    for (let i = 0; i < 2; i++) if (s.fxRng.chance(0.75 * k)) s.gore.fire(s.at(s.fxRng.pick(list)), 1, 0.3, 1.7);
    if (s.fxRng.chance(0.25)) s.gore.smoke(s.at(s.fxRng.pick(list)), 1, 0.4, 0x2a2628, 1.4, 1.5);
    s.sound('fire', 0.4 * k, 1, 0.4);
  });
  if (!s.dead) s.sound('scream', 0.8);
  yield T;
  s.rag.balance = 0;
  yield 0.2;
};
CHAIN_FX.kopus = function* (s, e) {
  const c = s.rng.shuffle(['handL', 'handR', 'footL', 'footR', 'head', 'foreArmL', 'foreArmR', 'shinL', 'shinR', 'upperArmL']).filter((n) => !s.rag.severed.has(n) && !s.rag.removed.has(n) && !s.rag.removed.has(SKELETON[n].parent)), n = c[0];
  if (!n) return;
  s.sound('crack', 0.4, 1.8);
  yield 0.25;
  s.sound('crack', 0.5, 1.5);
  yield 0.2;
  s.slowmo(0.4, 0.3);
  s.sound('spring', 0.9, 1.3);
  s.sever(n, { v: V(s.rnd(-2.5, 2.5), 4.2 * e.power, s.rnd(-2.5, 2.5)) });
  s.rag.spin(n, V(s.rnd(-14, 14), s.rnd(-8, 8), s.rnd(-14, 14)));
  yield 0.7;
};
CHAIN_FX.sandalye = function* (s, e) {
  for (let i = 0; i < 2; i++) {
    const n = target(s), t = s.at(n), a = e.dir + i * 1.4, d = s.dirVec(a), sp = 8.5 * e.power, D = 3.6, q = s.prop('sandalye', { variant: e.variant + i, size: 1.15, pos: V(t.x + d.x * D, 1.6, t.z + d.z * D), vel: V(-d.x * sp, Math.max(-1.5, (t.y - 1.6) / (D / sp) + 4.9 * D / sp), -d.z * sp), spin: V(s.rnd(-7, 7), s.rnd(-7, 7), s.rnd(-7, 7)), lethal: 1.5, tear: 0.8, mass: 9, pop: 0.08, ccd: true });
    s.sound('whoosh', 0.7, 1.1, 0);
    yield [() => q.hits > 0, 0.8];
    if (q.hits) {
      s.sound('crack', 0.9);
      s.bump(0.4);
      s.gore.chips(q.pos, 12, { colors: WOOD, size: 0.08, long: 2 });
      s.gore.burst(s.at(n), UP, 26, 4);
      s.rag.push(n, V(-d.x * 1.8, 1.2, -d.z * 1.8));
    }
    yield 0.25;
  }
};
CHAIN_FX.tukuruk = function* (s, e) { // tansiyon patlaması: yaradan roket gibi fışkırır, gövdeyi iter
  const r = s.rag, body = ['chest', 'pelvis'].find((n) => !r.removed.has(n));
  if (!body) return;
  const from = r.wounds.length ? r.wounds[r.wounds.length - 1] : { part: body, local: V(0, 0.1, 0.13) }, n = r.removed.has(from.part) ? body : from.part, l = V().copy(from.local), dir = l.clone().normalize(), T = 1.1 * e.power;
  s.sound('splash', 0.7, 0.7);
  s.sound('squish', 1);
  s.gore.jet(s.view[n], l, dir, 2.3, 0.75);
  s.each((t) => {
    if (t > T) return false;
    const w = _v2.copy(dir).applyQuaternion(r.quat[n]), k = 1 - t / T;
    r.push(n, _v3.set(-w.x, Math.max(0, -w.y) * 0.6 + 0.1, -w.z).multiplyScalar(0.34 * k * e.power));
    if (s.fxRng.chance(0.5)) s.sound('squish', 0.4, 1.4, 0.15);
  });
  yield T;
  yield 0.2;
};
