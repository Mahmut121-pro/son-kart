// SON KART - kan ve efekt sistemi. Hepsi havuzlu: kare başına bellek ayırmaz, kalite düzeyine göre sert üst sınırları vardır.
// Simülasyonun yerel uzayında çalışır (zemin y=0). Fiziği asla etkilemez; bu yüzden kalite farkı ölümü değiştirmez.
import {
  AdditiveBlending, BufferAttribute, BufferGeometry, Color, DoubleSide, DynamicDrawUsage, Euler, IcosahedronGeometry, InstancedBufferAttribute,
  InstancedBufferGeometry, InstancedMesh, Matrix4, Mesh, MeshBasicMaterial, MeshLambertMaterial, MeshStandardMaterial, NormalBlending, Quaternion, ShaderMaterial,
  SphereGeometry, Vector3, BoxGeometry, CylinderGeometry,
} from 'three';

export const CAPS = {
  high: { drops: 460, splats: 260, sticky: 80, chunks: 56, bones: 14, debris: 260, soft: 150, glow: 150, bolts: 6, rate: 1 },
  low: { drops: 190, splats: 110, sticky: 34, chunks: 26, bones: 8, debris: 120, soft: 56, glow: 60, bolts: 4, rate: 0.45 },
};

const _m = new Matrix4(), _q = new Quaternion(), _q2 = new Quaternion(), _p = new Vector3(), _s = new Vector3(), _v = new Vector3(), _n = new Vector3(), _c = new Color(), _e = new Euler();
const UP = new Vector3(0, 1, 0), HIDE = new Matrix4().makeScale(0, 0, 0);
const G = 9.81;
const BLOOD = [0xc30b18, 0xa80613, 0xd8141f, 0x8f0410], POOL = [0x9a0510, 0x86040c, 0xa80814, 0x72030a];

// ---- paylaşılan geometri ve malzeme ------------------------------------------------
let shared = null;
// Kenarı loblu, uydu damlacıklı düz leke: doku ve saydamlık yok, telefonda da keskin ve ucuz
function blotGeometry(seed) {
  let a = seed * 9301 + 49297; const rnd = () => ((a = (a * 9301 + 49297) % 233280) / 233280);
  const pos = [], idx = [];
  const blob = (cx, cz, r, seg, rough) => {
    const base = pos.length / 3, l1 = 2 + Math.floor(rnd() * 3), l2 = 5 + Math.floor(rnd() * 4), p1 = rnd() * 6.28, p2 = rnd() * 6.28;
    pos.push(cx, 0, cz);
    for (let i = 0; i < seg; i++) {
      const t = i / seg * Math.PI * 2, rr = r * (1 + rough * (0.5 * Math.sin(t * l1 + p1) + 0.5 * Math.sin(t * l2 + p2)) + rough * 0.3 * (rnd() - 0.5));
      pos.push(cx + Math.sin(t) * rr, 0, cz + Math.cos(t) * rr);
      idx.push(base, base + 1 + i, base + 1 + (i + 1) % seg);
    }
  };
  blob(0, 0, 0.8, 22, 0.32);
  const k = 3 + Math.floor(rnd() * 4);
  for (let i = 0; i < k; i++) {
    const t = rnd() * 6.28, d = 0.98 + rnd() * 0.35;
    blob(Math.sin(t) * d, Math.cos(t) * d, 0.05 + rnd() * 0.1, 7, 0.15);
  }
  const g = new BufferGeometry(), n = new Float32Array(pos.length);
  for (let i = 1; i < n.length; i += 3) n[i] = 1;
  g.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3)); g.setAttribute('normal', new BufferAttribute(n, 3)); g.setIndex(idx);
  return g;
}
function lumpGeometry() {
  const g = new IcosahedronGeometry(1, 1), p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    _v.fromBufferAttribute(p, i); const k = 1 + 0.28 * Math.sin(_v.x * 5.1 + _v.y * 3.7) * Math.cos(_v.z * 4.3 + 1);
    p.setXYZ(i, _v.x * k, _v.y * k * 0.75, _v.z * k);
  }
  g.computeVertexNormals(); return g;
}
function boneGeometry() { // oyuncak kemik: silindir + dört yumru, tek geometri
  const parts = [new CylinderGeometry(0.16, 0.16, 1.5, 7, 1)];
  for (const [x, y] of [[0.17, 0.8], [-0.17, 0.8], [0.17, -0.8], [-0.17, -0.8]]) parts.push(new SphereGeometry(0.25, 8, 6).translate(x, y, 0));
  const pos = [], nor = [], idx = [];
  for (const g of parts) {
    const b = pos.length / 3; pos.push(...g.attributes.position.array); nor.push(...g.attributes.normal.array);
    for (const i of g.index.array) idx.push(i + b); g.dispose();
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
  g.setAttribute('normal', new BufferAttribute(new Float32Array(nor), 3));
  g.setIndex(idx);
  return g;
}
const PUFF_VS = `
attribute vec4 aPos; attribute vec4 aCol; attribute vec2 aRot; varying vec2 vUv; varying vec4 vCol; varying float vHard;
void main(){ vUv = position.xy * 2.0; vCol = aCol; vHard = aRot.y; float c = cos(aRot.x), s = sin(aRot.x);
  vec2 q = mat2(c, s, -s, c) * position.xy * aPos.w * 2.0; vec4 mv = modelViewMatrix * vec4(aPos.xyz, 1.0); mv.xy += q; gl_Position = projectionMatrix * mv; }`;
const PUFF_FS = `
varying vec2 vUv; varying vec4 vCol; varying float vHard;
void main(){ float d = length(vUv); float w = 0.10 * sin(atan(vUv.y, vUv.x) * 5.0 + vHard * 20.0) * (1.0 - vHard);
  float a = smoothstep(1.0, mix(0.15, 0.75, vHard), d + w); if (a * vCol.a < 0.01) discard;
  gl_FragColor = vec4(vCol.rgb, vCol.a * a);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;
function getShared() {
  if (shared) return shared;
  const wet = { roughness: 0.22, metalness: 0, emissive: 0x2a0004 };
  shared = {
    drop: new SphereGeometry(1, 7, 5), blots: [blotGeometry(3), blotGeometry(11), blotGeometry(29), blotGeometry(47)],
    glob: new SphereGeometry(1, 9, 6), lump: lumpGeometry(), bone: boneGeometry(), chip: new BoxGeometry(1, 1, 1),
    dropMat: new MeshStandardMaterial({ ...wet, color: 0xffffff }),
    blotMat: new MeshLambertMaterial({ color: 0xffffff, emissive: 0x240003, // parlama yok: renkli sahne ışığında pembeye dönmez
      polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 }),
    meatMat: new MeshStandardMaterial({ color: 0xffffff, roughness: 0.4, emissive: 0x220004 }),
    boneMat: new MeshStandardMaterial({ color: 0xf6ead2, roughness: 0.55 }),
    chipMat: new MeshStandardMaterial({ color: 0xffffff, roughness: 0.6 }),
    softMat: new ShaderMaterial({ vertexShader: PUFF_VS, fragmentShader: PUFF_FS, transparent: true, depthWrite: false, blending: NormalBlending }),
    glowMat: new ShaderMaterial({ vertexShader: PUFF_VS, fragmentShader: PUFF_FS, transparent: true, depthWrite: false, blending: AdditiveBlending }),
    boltMat: new MeshBasicMaterial({ color: 0xffffff, vertexColors: true, side: DoubleSide, toneMapped: false }),
  };
  return shared;
}
export function disposeSharedGore() {
  if (!shared) return;
  for (const v of Object.values(shared)) (Array.isArray(v) ? v : [v]).forEach((x) => x.dispose());
  shared = null;
}

// Döngüsel yuva havuzu
class Pool {
  constructor(cap, fields) {
    this.cap = cap;
    this.i = 0;
    this.n = 0;
    this.a = {};
    for (const f of fields) this.a[f] = new Float32Array(cap);
    this.life = new Float32Array(cap);
  }
  take() { // önce boş yuva, yoksa sıradaki en eski
    for (let k = 0; k < 8; k++) {
      const j = (this.i + k) % this.cap;
      if (this.life[j] <= 0) {
        this.i = (j + 1) % this.cap;
        if (j >= this.n) this.n = j + 1;
        return j;
      }
    }
    const j = this.i; this.i = (j + 1) % this.cap; if (j >= this.n) this.n = j + 1; return j;
  }
}
// Kameraya dönük yumuşak parçacıklar (duman/toz/buhar veya ateş/parıltı)
class Puffs {
  constructor(cap, mat, parent, order) {
    this.p = new Pool(cap, ['x', 'y', 'z', 'vx', 'vy', 'vz', 's0', 's1', 'r', 'vr', 'a', 'cr', 'cg', 'cb', 'dr', 'dg', 'db', 'max', 'g', 'drag', 'hard']);
    const g = this.g = new InstancedBufferGeometry();
    g.setAttribute('position', new BufferAttribute(new Float32Array([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0]), 3));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    this.pos = new InstancedBufferAttribute(new Float32Array(cap * 4), 4).setUsage(DynamicDrawUsage);
    this.col = new InstancedBufferAttribute(new Float32Array(cap * 4), 4).setUsage(DynamicDrawUsage);
    this.rot = new InstancedBufferAttribute(new Float32Array(cap * 2), 2).setUsage(DynamicDrawUsage);
    g.setAttribute('aPos', this.pos);
    g.setAttribute('aCol', this.col);
    g.setAttribute('aRot', this.rot);
    g.instanceCount = 0;
    this.mesh = new Mesh(g, mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = order;
    parent.add(this.mesh);
  }
  add(x, y, z, vx, vy, vz, s0, s1, life, c0, c1, alpha, grav = 0, drag = 1.5, hard = 0, rnd = 0.5) {
    const p = this.p, i = p.take(), a = p.a;
    a.x[i] = x;
    a.y[i] = y;
    a.z[i] = z;
    a.vx[i] = vx;
    a.vy[i] = vy;
    a.vz[i] = vz;
    a.s0[i] = s0;
    a.s1[i] = s1;
    a.r[i] = rnd * 6.28;
    a.vr[i] = (rnd - 0.5) * 2;
    a.a[i] = alpha;
    _c.set(c0);
    a.cr[i] = _c.r;
    a.cg[i] = _c.g;
    a.cb[i] = _c.b;
    _c.set(c1);
    a.dr[i] = _c.r;
    a.dg[i] = _c.g;
    a.db[i] = _c.b;
    a.max[i] = p.life[i] = life;
    a.g[i] = grav;
    a.drag[i] = drag;
    a.hard[i] = hard;
  }
  update(dt) {
    const p = this.p, a = p.a, P = this.pos.array, C = this.col.array, R = this.rot.array; let k = 0;
    for (let i = 0; i < p.n; i++) {
      if (p.life[i] <= 0) continue;
      p.life[i] -= dt;
      if (p.life[i] <= 0) continue;
      const t = 1 - p.life[i] / a.max[i], d = Math.max(0, 1 - a.drag[i] * dt);
      a.vx[i] *= d;
      a.vz[i] *= d;
      a.vy[i] = a.vy[i] * d - a.g[i] * dt;
      a.x[i] += a.vx[i] * dt;
      a.y[i] = Math.max(0.02, a.y[i] + a.vy[i] * dt);
      a.z[i] += a.vz[i] * dt;
      a.r[i] += a.vr[i] * dt;
      const e = 1 - (1 - t) * (1 - t), s = a.s0[i] + (a.s1[i] - a.s0[i]) * e, al = a.a[i] * (t < 0.12 ? t / 0.12 : 1 - (t - 0.12) / 0.88);
      P[k * 4] = a.x[i];
      P[k * 4 + 1] = a.y[i];
      P[k * 4 + 2] = a.z[i];
      P[k * 4 + 3] = s;
      C[k * 4] = a.cr[i] + (a.dr[i] - a.cr[i]) * t;
      C[k * 4 + 1] = a.cg[i] + (a.dg[i] - a.cg[i]) * t;
      C[k * 4 + 2] = a.cb[i] + (a.db[i] - a.cb[i]) * t;
      C[k * 4 + 3] = al;
      R[k * 2] = a.r[i];
      R[k * 2 + 1] = a.hard[i];
      k++;
    }
    this.g.instanceCount = k; this.mesh.visible = k > 0;
    if (k) this.pos.needsUpdate = this.col.needsUpdate = this.rot.needsUpdate = true;
  }
  dispose() { this.mesh.removeFromParent(); this.g.dispose(); }
}

export class Gore {
  constructor({ parent, quality = 'high', rng }) {
    this.caps = CAPS[quality] || CAPS.high;
    this.rng = rng;
    this.parent = parent;
    this.rate = this.caps.rate;
    const S = getShared(), C = this.caps;
    this.meshes = [];
    const inst = (geo, mat, cap, shadow, color = true) => {
      const m = new InstancedMesh(geo, mat, cap);
      m.instanceMatrix.setUsage(DynamicDrawUsage);
      m.frustumCulled = false;
      m.castShadow = shadow;
      m.receiveShadow = false;
      m.count = 0;
      if (color) { m.setColorAt(0, _c.set(0xffffff)); m.instanceColor.setUsage(DynamicDrawUsage); }
      parent.add(m);
      this.meshes.push(m);
      return m;
    };
    this.drops = new Pool(C.drops, ['x', 'y', 'z', 'vx', 'vy', 'vz', 's', 'c', 'q']);
    this.dropMesh = inst(S.drop, S.dropMat, C.drops, false);
    const per = Math.ceil(C.splats / S.blots.length);
    this.splats = S.blots.map((g) => {
      const m = inst(g, S.blotMat, per, false);
      m.receiveShadow = true;
      m.renderOrder = 1;
      return { m, n: 0, i: 0, x: new Float32Array(per), z: new Float32Array(per), r: new Float32Array(per), tr: new Float32Array(per), rot: new Float32Array(per), st: new Float32Array(per), lay: new Float32Array(per), dry: new Float32Array(per), cap: per };
    });
    this.layer = 0;
    this.spread = true;
    this.sticky = [];
    this.stickMesh = inst(S.glob, S.dropMat, C.sticky, false);
    this.stickI = 0;
    this.chunks = new Pool(C.chunks, ['x', 'y', 'z', 'vx', 'vy', 'vz', 's', 'rx', 'ry', 'rz', 'wx', 'wy', 'wz', 'b']);
    this.chunkMesh = inst(S.lump, S.meatMat, C.chunks, true);
    this.bones = new Pool(C.bones, ['x', 'y', 'z', 'vx', 'vy', 'vz', 's', 'rx', 'ry', 'rz', 'wx', 'wy', 'wz', 'b']);
    this.boneMesh = inst(S.bone, S.boneMat, C.bones, true, false);
    this.debris = new Pool(C.debris, ['x', 'y', 'z', 'vx', 'vy', 'vz', 'sx', 'sy', 'sz', 'rx', 'ry', 'rz', 'wx', 'wy', 'wz', 'f', 'b', 'rest']);
    this.chipMesh = inst(S.chip, S.chipMat, C.debris, true);
    this.soft = new Puffs(C.soft, S.softMat, parent, 5);
    this.glow = new Puffs(C.glow, S.glowMat, parent, 6);
    this._initBolts(C.bolts);
    this.stumps = [];
    this.stumpMesh = inst(S.glob, S.meatMat, 30, false);
    this.nubMesh = inst(S.drop, S.boneMat, 30, false, false);
    this.solids = []; // kanın çarpacağı hareketli cisimler: { box:Vector3 | ball:number, pos, quat, alive:()=>bool }
    this.jets = [];
    this.carry = 0;
    this.time = 0;
    this.poolT = 0;
  }

  _initBolts(n) {
    this.bolts = [];
    const seg = 14, v = n * seg * 8, g = this.boltGeo = new BufferGeometry();
    this.boltPos = new BufferAttribute(new Float32Array(v * 3), 3).setUsage(DynamicDrawUsage);
    this.boltCol = new BufferAttribute(new Float32Array(v * 3), 3).setUsage(DynamicDrawUsage);
    const idx = [];
    for (let i = 0; i < n * seg * 2; i++) { const b = i * 4; idx.push(b, b + 1, b + 2, b, b + 2, b + 3); }
    g.setAttribute('position', this.boltPos);
    g.setAttribute('color', this.boltCol);
    g.setIndex(idx);
    this.boltMesh = new Mesh(g, getShared().boltMat);
    this.boltMesh.frustumCulled = false;
    this.boltMesh.visible = false;
    this.boltMesh.renderOrder = 7;
    this.parent.add(this.boltMesh);
    this.boltMax = n;
    this.boltSeg = seg;
    for (let i = 0; i < n; i++) this.bolts.push({ life: 0, a: new Vector3(), b: new Vector3(), w: 0.02, jag: 0.3, t: 0, col: new Color() });
  }

  _count(n) { const x = n * this.rate; const k = Math.floor(x); return k + (this.rng.next() < x - k ? 1 : 0); }

  // ---- kan -------------------------------------------------------------------------
  drop(x, y, z, vx, vy, vz, s) {
    const p = this.drops, i = p.take(), a = p.a;
    a.x[i] = x;
    a.y[i] = y;
    a.z[i] = z;
    a.vx[i] = vx;
    a.vy[i] = vy;
    a.vz[i] = vz;
    a.s[i] = s;
    a.c[i] = Math.floor(this.rng.next() * BLOOD.length);
    a.q[i] = 0;
    p.life[i] = 3;
  }
  burst(pos, dir, n, speed = 4, spread = 0.7, size = 1) {
    const r = this.rng; n = this._count(n);
    for (let i = 0; i < n; i++) {
      const sp = speed * (0.35 + r.next() * 0.9);
      this.drop(pos.x + r.range(-0.04, 0.04), Math.max(0.03, pos.y + r.range(-0.04, 0.04)), pos.z + r.range(-0.04, 0.04),
        (dir ? dir.x : 0) * sp + r.range(-1, 1) * speed * spread, (dir ? dir.y : 0.5) * sp + r.range(-0.6, 1) * speed * spread, (dir ? dir.z : 0) * sp + r.range(-1, 1) * speed * spread,
        r.range(0.011, 0.036) * size);
    }
    this.mist(pos, Math.ceil(n / 22), 0.16 + 0.05 * size);
  }
  mist(pos, n = 2, size = 0.3) {
    const r = this.rng; n = this._count(n);
    for (let i = 0; i < n; i++) this.soft.add(pos.x + r.range(-0.1, 0.1), pos.y + r.range(-0.1, 0.1), pos.z + r.range(-0.1, 0.1), r.range(-0.8, 0.8), r.range(0, 0.9), r.range(-0.8, 0.8), size * 0.5, size * 1.9, r.range(0.35, 0.75), 0xb0101c, 0x5c060c, 0.42, 0.6, 3, 0, r.next());
  }
  gibs(pos, vel, n = 6, speed = 3, size = 1) {
    const r = this.rng; n = this._count(n);
    for (let i = 0; i < n; i++) this._chunk(this.chunks, pos, vel, speed, r.range(0.022, 0.055) * size);
  }
  boneBits(pos, vel, n = 2, speed = 3) {
    n = this._count(n);
    for (let i = 0; i < n; i++) this._chunk(this.bones, pos, vel, speed, this.rng.range(0.06, 0.1));
  }
  _chunk(p, pos, vel, speed, s) {
    const r = this.rng, i = p.take(), a = p.a;
    a.x[i] = pos.x + r.range(-0.08, 0.08);
    a.y[i] = Math.max(0.06, pos.y + r.range(-0.08, 0.08));
    a.z[i] = pos.z + r.range(-0.08, 0.08);
    a.vx[i] = (vel?.x || 0) * 0.5 + r.range(-1, 1) * speed;
    a.vy[i] = (vel?.y || 0) * 0.4 + r.range(0.2, 1.3) * speed;
    a.vz[i] = (vel?.z || 0) * 0.5 + r.range(-1, 1) * speed;
    a.s[i] = s;
    a.rx[i] = r.range(0, 6);
    a.ry[i] = r.range(0, 6);
    a.rz[i] = r.range(0, 6);
    a.wx[i] = r.range(-12, 12);
    a.wy[i] = r.range(-12, 12);
    a.wz[i] = r.range(-12, 12);
    a.b[i] = 0;
    p.life[i] = 60;
  }
  // Zemindeki leke: yakınında büyük leke varsa onu büyütür (birikinti), yoksa yenisini açar
  splat(x, z, r, dx = 0, dz = 0, stretch = 1) {
    if (r <= 0.004) return;
    for (const L of this.splats) for (let i = 0; i < L.n; i++) {
      const ex = L.x[i] - x, ez = L.z[i] - z, R = L.tr[i];
      if (R > 0.05 && ex * ex + ez * ez < R * R * 0.45) {
        L.tr[i] = Math.min(this.maxPool || 0.8, Math.sqrt(R * R + r * r * 0.5));
        L.x[i] -= ex * 0.03;
        L.z[i] -= ez * 0.03;
        return;
      }
    }
    const L = this.splats[Math.floor(this.rng.next() * this.splats.length)];
    let i;
    if (L.n < L.cap) i = L.n++; else { // en küçük eskilerden birini geri dönüştür
      let best = -1, br = 1e9; for (let k = 0; k < 6; k++) { const j = (L.i + k) % L.cap; if (L.tr[j] < br) { br = L.tr[j]; best = j; } }
      L.i = (L.i + 1) % L.cap; i = best;
    }
    L.x[i] = x; L.z[i] = z; L.r[i] = r * 0.45; L.tr[i] = r; L.st[i] = stretch; L.lay[i] = (this.layer++ % 400) * 0.00002; L.dry[i] = 0;
    L.rot[i] = stretch > 1.15 ? Math.atan2(dx, dz) : this.rng.range(0, 6.28);
    L.m.setColorAt(i, _c.set(POOL[Math.floor(this.rng.next() * 4)])); L.m.instanceColor.needsUpdate = true;
  }
  // Hareketli cisme yapışan kan. ref: { pos, quat, scale? }
  stick(ref, local, normal, size) {
    const cap = this.caps.sticky; let s = this.sticky[this.stickI];
    if (!s) { s = { local: new Vector3(), q: new Quaternion() }; this.sticky[this.stickI] = s; }
    const i = this.stickI; this.stickI = (i + 1) % cap;
    s.ref = ref; s.local.copy(local); s.q.setFromUnitVectors(UP, normal); s.size = size * 0.35; s.goal = size; s.asp = this.rng.range(0.7, 1.4);
    this.stickMesh.setColorAt(i, _c.set(BLOOD[Math.floor(this.rng.next() * 4)])); this.stickMesh.instanceColor.needsUpdate = true;
  }
  // Kopan eklemin iki ucundaki et kapağı ve kemik ucu
  stump(ref, local, normal, radius, bone = true) {
    if (this.stumps.length >= 30) return;
    this.stumps.push({ ref, local: local.clone(), q: new Quaternion().setFromUnitVectors(UP, normal), r: radius, n: normal.clone(), bone });
    this.stumpMesh.setColorAt(this.stumps.length - 1, _c.set(0xa3101c)); this.stumpMesh.instanceColor.needsUpdate = true;
  }
  _stumps() {
    const n = this.stumps.length; if (!n) return;
    for (let i = 0; i < n; i++) {
      const s = this.stumps[i];
      if (s.ref.gone) { this.stumpMesh.setMatrixAt(i, HIDE); this.nubMesh.setMatrixAt(i, HIDE); continue; }
      _v.copy(s.local);
      let k = 1;
      if (s.ref.scale) {
        _v.multiply(s.ref.scale);
        k = Math.min(1, s.ref.scale.x, s.ref.scale.y, s.ref.scale.z) * 0.8 + 0.2;
      }
      _p.copy(_v).applyQuaternion(s.ref.quat).add(s.ref.pos);
      _q.copy(s.ref.quat).multiply(s.q);
      this.stumpMesh.setMatrixAt(i, _m.compose(_p, _q, _s.set(s.r * k, s.r * 0.42 * k, s.r * k)));
      _n.copy(s.n).applyQuaternion(s.ref.quat);
      _p.addScaledVector(_n, s.r * 0.35 * k);
      this.nubMesh.setMatrixAt(i, s.bone ? _m.compose(_p, _q, _s.set(s.r * 0.34 * k, s.r * 0.5 * k, s.r * 0.34 * k)) : HIDE);
    }
    this.stumpMesh.count = this.nubMesh.count = n; this.stumpMesh.instanceMatrix.needsUpdate = this.nubMesh.instanceMatrix.needsUpdate = true;
  }
  // Atardamar fıskiyesi. ref: { pos, quat, vel }
  jet(ref, local, dir, pressure = 1, tau = 2.4) {
    if (this.jets.length > 11) this.jets.shift();
    const j = { ref, local: local.clone(), dir: dir.clone().normalize(), p: pressure, tau: tau * 1.25, age: 0, ph: this.rng.next() * 0.3, hr: this.rng.range(1.7, 2.3), carry: 0, dead: false };
    this.jets.push(j); return j;
  }
  _jets(dt) {
    const r = this.rng;
    for (const j of this.jets) {
      if (j.dead || j.ref.gone) continue;
      j.age += dt; const amp = j.p * Math.exp(-j.age / j.tau); if (amp < 0.012) { j.dead = true; continue; }
      j.ph += dt * j.hr * (0.35 + 0.65 * Math.exp(-j.age / 4));
      const beat = Math.pow(Math.max(0, Math.sin(j.ph * Math.PI * 2)), 1.5), out = amp * (0.22 + beat);
      j.carry += dt * 150 * this.rate * out;
      _p.copy(j.local).applyQuaternion(j.ref.quat).add(j.ref.pos); _n.copy(j.dir).applyQuaternion(j.ref.quat);
      // yerde yatan yaranın altında birikinti büyür
      if (_p.y < 0.4 && j.ref.vel.lengthSq() < 0.5) {
        j.pool = (j.pool || 0) + dt;
        if (j.pool > 0.09) {
          j.pool = 0;
          this.splat(_p.x + _n.x * 0.06, _p.z + _n.z * 0.06, 0.085 * Math.sqrt(j.p) * (0.6 + amp));
        }
      }
      while (j.carry > 1) {
        j.carry--; const sp = (0.5 + 4.4 * out) * r.range(0.8, 1.15), w = 0.35 + out * 0.45;
        this.drop(_p.x, Math.max(0.02, _p.y), _p.z, j.ref.vel.x * 0.8 + _n.x * sp + r.range(-w, w), j.ref.vel.y * 0.8 + _n.y * sp + r.range(-w, w) + 0.5 * out, j.ref.vel.z * 0.8 + _n.z * sp + r.range(-w, w), r.range(0.012, 0.03) * (0.7 + 0.5 * amp));
      }
    }
  }

  // ---- diğer efektler ----------------------------------------------------------------
  sparks(pos, n = 14, speed = 5, color = 0xffd36b, dir = null) {
    const r = this.rng; n = this._count(n);
    for (let i = 0; i < n; i++) this.glow.add(pos.x, pos.y, pos.z, (dir?.x || 0) * speed + r.range(-1, 1) * speed, (dir?.y || 0) * speed + r.range(-0.2, 1.1) * speed, (dir?.z || 0) * speed + r.range(-1, 1) * speed, r.range(0.02, 0.05), 0.006, r.range(0.25, 0.7), 0xffffff, color, 1, 9, 0.6, 1, r.next());
  }
  flash(pos, size = 1, color = 0xffe9b0, life = 0.16) {
    this.glow.add(pos.x, pos.y, pos.z, 0, 0, 0, size * 0.6, size, life, 0xffffff, color, 0.9, 0, 0, 0, this.rng.next());
  }
  fire(pos, n = 2, size = 0.22, up = 1.6, vel = null) {
    const r = this.rng; n = this._count(n);
    for (let i = 0; i < n; i++) this.glow.add(pos.x + r.range(-0.08, 0.08), pos.y + r.range(-0.05, 0.08), pos.z + r.range(-0.08, 0.08), (vel?.x || 0) + r.range(-0.3, 0.3), (vel?.y || 0) + up * r.range(0.6, 1.2), (vel?.z || 0) + r.range(-0.3, 0.3), size * r.range(0.6, 1), size * 0.15, r.range(0.25, 0.5), 0xffc04a, 0xd81e05, 0.75, 0, 1, 0.1, r.next());
  }
  smoke(pos, n = 2, size = 0.4, color = 0x2c2a30, life = 1.4, up = 0.8, speed = 0.4) {
    const r = this.rng; n = this._count(n);
    for (let i = 0; i < n; i++) this.soft.add(pos.x + r.range(-0.12, 0.12), pos.y + r.range(-0.05, 0.1), pos.z + r.range(-0.12, 0.12), r.range(-speed, speed), up * r.range(0.5, 1.2), r.range(-speed, speed), size * 0.4, size * r.range(1.1, 1.7), life * r.range(0.7, 1.2), color, color, 0.5, 0, 1.1, 0, r.next());
  }
  dust(pos, n = 8, size = 0.4, color = 0xb9a58c, speed = 2.2) { // yere yakın halka
    const r = this.rng; n = this._count(n);
    for (let i = 0; i < n; i++) {
      const t = r.range(0, 6.28), s = speed * r.range(0.5, 1.1);
      this.soft.add(pos.x + Math.sin(t) * 0.2, 0.08 + r.next() * 0.12, pos.z + Math.cos(t) * 0.2, Math.sin(t) * s, r.range(0.1, 0.7), Math.cos(t) * s, size * 0.35, size * r.range(1, 1.7), r.range(0.6, 1.2), color, color, 0.42, 0, 2.6, 0, r.next());
    }
  }
  // Renkli kıymıklar. shape: [min,max] boyut çarpanı; flutter: kağıt gibi süzülür
  chips(pos, n, { speed = 4, size = 0.05, flat = 0.3, long = 1, colors = [0x8a5a35], up = 0.6, vel = null, flutter = 0, spread = 0.12 } = {}) {
    const r = this.rng, p = this.debris, a = p.a; n = this._count(n);
    for (let k = 0; k < n; k++) {
      const i = p.take(), s = size * r.range(0.5, 1.4);
      a.x[i] = pos.x + r.range(-spread, spread);
      a.y[i] = Math.max(0.05, pos.y + r.range(-spread, spread));
      a.z[i] = pos.z + r.range(-spread, spread);
      a.vx[i] = (vel?.x || 0) + r.range(-1, 1) * speed;
      a.vy[i] = (vel?.y || 0) + (r.range(-0.4, 1) + up) * speed;
      a.vz[i] = (vel?.z || 0) + r.range(-1, 1) * speed;
      a.sx[i] = s;
      a.sy[i] = s * flat;
      a.sz[i] = s * long * r.range(0.7, 1.4);
      a.rx[i] = r.range(0, 6);
      a.ry[i] = r.range(0, 6);
      a.rz[i] = r.range(0, 6);
      a.wx[i] = r.range(-14, 14);
      a.wy[i] = r.range(-14, 14);
      a.wz[i] = r.range(-14, 14);
      a.f[i] = flutter;
      a.b[i] = 0;
      a.rest[i] = 0;
      p.life[i] = r.range(9, 16);
      this.chipMesh.setColorAt(i, _c.set(colors[Math.floor(r.next() * colors.length)]));
    }
    if (n) this.chipMesh.instanceColor.needsUpdate = true;
  }
  bolt(a, b, { life = 0.12, width = 0.025, jag = 0.25, color = 0x9fd8ff } = {}) {
    let o = this.bolts.find((k) => k.life <= 0); if (!o) o = this.bolts.reduce((m, k) => (k.life < m.life ? k : m));
    o.life = life; o.a.copy(a); o.b.copy(b); o.w = width; o.jag = jag; o.t = 0; o.col.set(color);
  }
  _bolts(dt) {
    let on = false; const P = this.boltPos.array, C = this.boltCol.array, seg = this.boltSeg, r = this.rng;
    for (let k = 0; k < this.bolts.length; k++) {
      const o = this.bolts[k], base = k * seg * 8 * 3;
      if (o.life <= 0) { if (o.on) { P.fill(0, base, base + seg * 24); o.on = false; on = true; } continue; }
      o.life -= dt; o.t -= dt; on = true; o.on = true;
      if (o.t > 0) continue;
      o.t = 0.035; const L = o.a.distanceTo(o.b), J = o.jag * Math.min(1, L * 0.35);
      let px = o.a.x, py = o.a.y, pz = o.a.z;
      for (let i = 0; i < seg; i++) {
        const t = (i + 1) / seg, e = Math.sin(t * Math.PI) * J + (i === seg - 1 ? 0 : 0.01);
        const nx = o.a.x + (o.b.x - o.a.x) * t + r.range(-e, e), ny = o.a.y + (o.b.y - o.a.y) * t + r.range(-e, e) * 0.6, nz = o.a.z + (o.b.z - o.a.z) * t + r.range(-e, e);
        const w = o.w * (1.2 - 0.6 * t);
        for (let f = 0; f < 2; f++) { // çapraz iki şerit
          const wx = f ? 0 : w, wz = f ? w : 0, wy = Math.abs(ny - py) < 0.02 ? w : 0, q = base + (i * 8 + f * 4) * 3;
          P[q] = px - wx; P[q + 1] = py - wy; P[q + 2] = pz - wz; P[q + 3] = px + wx; P[q + 4] = py + wy; P[q + 5] = pz + wz;
          P[q + 6] = nx + wx; P[q + 7] = ny + wy; P[q + 8] = nz + wz; P[q + 9] = nx - wx; P[q + 10] = ny - wy; P[q + 11] = nz - wz;
          for (let c = 0; c < 4; c++) { C[q + c * 3] = o.col.r * 1.6; C[q + c * 3 + 1] = o.col.g * 1.6; C[q + c * 3 + 2] = o.col.b * 1.6; }
        }
        px = nx; py = ny; pz = nz;
      }
    }
    this.boltMesh.visible = this.bolts.some((b) => b.life > 0);
    if (on) { this.boltPos.needsUpdate = true; this.boltCol.needsUpdate = true; }
  }

  // ---- güncelleme ----------------------------------------------------------------------
  update(dt) {
    if (dt <= 0) dt = 0;
    this.time += dt;
    this._jets(dt); this._drops(dt); this._splats(dt); this._stick(dt); this._stumps();
    this._chunks(this.chunks, this.chunkMesh, dt, true); this._chunks(this.bones, this.boneMesh, dt, false); this._debris(dt);
    this.soft.update(dt); this.glow.update(dt); this._bolts(dt);
  }
  _drops(dt) {
    const p = this.drops, a = p.a, M = this.dropMesh; let k = 0; const nS = this.solids.length;
    for (let i = 0; i < p.n; i++) {
      if (p.life[i] <= 0) continue;
      p.life[i] -= dt; if (p.life[i] <= 0) continue;
      a.vy[i] -= G * dt; a.vx[i] *= 1 - 0.25 * dt; a.vz[i] *= 1 - 0.25 * dt; a.q[i] += dt;
      a.x[i] += a.vx[i] * dt; a.y[i] += a.vy[i] * dt; a.z[i] += a.vz[i] * dt;
      if (a.y[i] < 0.012) { // zemine çarptı
        const h = Math.hypot(a.vx[i], a.vz[i]), fall = Math.min(8, -a.vy[i]);
        this.splat(a.x[i], a.z[i], a.s[i] * (2.2 + 0.36 * fall), a.vx[i], a.vz[i], 1 + Math.min(1.6, h * 0.28));
        if (fall > 4.5 && a.s[i] > 0.02 && this.rng.next() < 0.35) this.drop(a.x[i], 0.03, a.z[i], a.vx[i] * 0.4 + this.rng.range(-0.8, 0.8), fall * 0.22, a.vz[i] * 0.4 + this.rng.range(-0.8, 0.8), a.s[i] * 0.45);
        p.life[i] = 0; continue;
      }
      if (nS && a.q[i] > 0.05 && (i + this._tick) % 2 === 0) {
        let dead = false;
        for (let s = 0; s < nS && !dead; s++) {
          const o = this.solids[s]; if (o.gone) continue;
          _p.set(a.x[i] - o.pos.x, a.y[i] - o.pos.y, a.z[i] - o.pos.z); if (_p.lengthSq() > o.rad * o.rad) continue;
          _p.applyQuaternion(_q.copy(o.quat).invert());
          if (o.ball) { _n.copy(_p).normalize(); _p.copy(_n).multiplyScalar(o.ball); this.stick(o, _p, _n, a.s[i] * 2.4); dead = true; }
          else {
            const dx = o.box.x - Math.abs(_p.x), dy = o.box.y - Math.abs(_p.y), dz = o.box.z - Math.abs(_p.z);
            if (dx > 0 && dy > 0 && dz > 0) {
              if (dx < dy && dx < dz) { _n.set(Math.sign(_p.x) || 1, 0, 0); _p.x = _n.x * o.box.x; } else if (dy < dz) { _n.set(0, Math.sign(_p.y) || 1, 0); _p.y = _n.y * o.box.y; } else { _n.set(0, 0, Math.sign(_p.z) || 1); _p.z = _n.z * o.box.z; }
              this.stick(o, _p, _n, a.s[i] * 2.4); dead = true;
            }
          }
        }
        if (dead) { p.life[i] = 0; continue; }
      }
      const sp = Math.hypot(a.vx[i], a.vy[i], a.vz[i]), st = 1 + Math.min(2.6, sp * 0.3), s = a.s[i];
      if (sp > 0.2) _q.setFromUnitVectors(UP, _v.set(a.vx[i] / sp, a.vy[i] / sp, a.vz[i] / sp)); else _q.identity();
      M.setMatrixAt(k, _m.compose(_p.set(a.x[i], a.y[i], a.z[i]), _q, _s.set(s / Math.sqrt(st), s * st, s / Math.sqrt(st))));
      M.setColorAt(k, _c.set(BLOOD[a.c[i]])); k++;
    }
    this._tick = (this._tick || 0) + 1; M.count = k; M.visible = k > 0;
    if (k) { M.instanceMatrix.needsUpdate = true; M.instanceColor.needsUpdate = true; }
  }
  _splats(dt) {
    for (const L of this.splats) {
      let ch = false;
      for (let i = 0; i < L.n; i++) {
        if (L.r[i] >= L.tr[i] - 0.0005 && L.dry[i]) continue;
        L.r[i] += (L.tr[i] - L.r[i]) * Math.min(1, dt * 5); L.dry[i] = L.tr[i] - L.r[i] < 0.001 ? 1 : 0; ch = true;
        const r = L.r[i], st = L.tr[i] > 0.16 ? 1 + (L.st[i] - 1) * 0.3 : L.st[i];
        L.m.setMatrixAt(i, _m.compose(_p.set(L.x[i], 0.005 + L.lay[i], L.z[i]), _q.setFromAxisAngle(UP, L.rot[i]), _s.set(r / Math.sqrt(st), 1, r * st)));
      }
      if (ch) { L.m.count = L.n; L.m.instanceMatrix.needsUpdate = true; }
    }
  }
  _stick(dt) {
    const M = this.stickMesh, n = this.sticky.length; if (!n) return;
    for (let i = 0; i < n; i++) {
      const s = this.sticky[i];
      if (!s.ref || s.ref.gone) { M.setMatrixAt(i, HIDE); continue; }
      s.size += (s.goal - s.size) * Math.min(1, dt * 6);
      _v.copy(s.local); if (s.ref.scale) _v.multiply(s.ref.scale);
      _p.copy(_v).applyQuaternion(s.ref.quat).add(s.ref.pos); _q.copy(s.ref.quat).multiply(s.q);
      M.setMatrixAt(i, _m.compose(_p, _q, _s.set(s.size * s.asp, s.size * 0.3, s.size / s.asp)));
    }
    M.count = n; M.instanceMatrix.needsUpdate = true;
  }
  _chunks(p, M, dt, meat) {
    const a = p.a; let any = false;
    for (let i = 0; i < p.n; i++) {
      if (p.life[i] <= 0) continue;
      if (a.b[i] < 90) { // hareketli
        any = true; a.vy[i] -= G * dt; a.x[i] += a.vx[i] * dt; a.y[i] += a.vy[i] * dt; a.z[i] += a.vz[i] * dt;
        a.rx[i] += a.wx[i] * dt; a.ry[i] += a.wy[i] * dt; a.rz[i] += a.wz[i] * dt;
        const f = a.s[i] * (meat ? 0.55 : 0.2);
        if (a.y[i] < f) {
          a.y[i] = f; if (meat && a.vy[i] < -1.2) this.splat(a.x[i], a.z[i], a.s[i] * 1.6, a.vx[i], a.vz[i], 1.3);
          a.vy[i] *= -0.32; a.vx[i] *= 0.62; a.vz[i] *= 0.62; a.wx[i] *= 0.5; a.wy[i] *= 0.6; a.wz[i] *= 0.5;
          if (Math.abs(a.vy[i]) < 0.5) {
            a.vy[i] = 0;
            if (Math.hypot(a.vx[i], a.vz[i]) < 0.12) { a.b[i] = 99; if (!meat) { a.rx[i] = Math.PI / 2; a.rz[i] = 0; } }
          }
        }
      }
      M.setMatrixAt(i, _m.compose(_p.set(a.x[i], a.y[i], a.z[i]), _q.setFromEuler(_e.set(a.rx[i], a.ry[i], a.rz[i])), _s.setScalar(a.s[i])));
      if (meat && a.b[i] === 0) {
        M.setColorAt(i, _c.set(BLOOD[i % 4]).lerp(_c2, i % 3 === 0 ? 0.35 : 0.08));
        a.b[i] = 1;
        M.instanceColor.needsUpdate = true;
      }
    }
    if (any || M.count !== p.n) { M.count = p.n; M.instanceMatrix.needsUpdate = true; }
  }
  _debris(dt) {
    const p = this.debris, a = p.a, M = this.chipMesh; let any = false;
    for (let i = 0; i < p.n; i++) {
      if (p.life[i] <= 0) { if (a.rest[i] !== 2) { a.rest[i] = 2; M.setMatrixAt(i, HIDE); any = true; } continue; }
      p.life[i] -= dt; if (a.rest[i] === 1 && p.life[i] > 0.4) continue;
      any = true; const fl = a.f[i];
      if (a.rest[i] !== 1) {
        a.vy[i] -= G * (1 - fl * 0.8) * dt;
        if (fl) {
          const d = 1 - 2.2 * fl * dt;
          a.vx[i] = a.vx[i] * d + Math.sin(p.life[i] * 5 + i) * 1.6 * fl * dt;
          a.vz[i] = a.vz[i] * d + Math.cos(p.life[i] * 4 + i) * 1.6 * fl * dt;
          if (a.vy[i] < -1.4) a.vy[i] = -1.4;
        }
        a.x[i] += a.vx[i] * dt;
        a.y[i] += a.vy[i] * dt;
        a.z[i] += a.vz[i] * dt;
        a.rx[i] += a.wx[i] * dt;
        a.ry[i] += a.wy[i] * dt;
        a.rz[i] += a.wz[i] * dt;
        const f = Math.max(0.006, a.sy[i] * 0.5);
        if (a.y[i] < f) {
          a.y[i] = f; a.vy[i] = Math.abs(a.vy[i]) * 0.3; a.vx[i] *= 0.6; a.vz[i] *= 0.6; a.wx[i] *= 0.5; a.wy[i] *= 0.5; a.wz[i] *= 0.5; a.b[i]++;
          if (a.vy[i] < 0.45 || a.b[i] > 5) { a.rest[i] = 1; a.rx[i] = 0; a.rz[i] = 0; }
        }
      }
      const k = Math.min(1, p.life[i] * 2.5);
      M.setMatrixAt(i, _m.compose(_p.set(a.x[i], a.y[i], a.z[i]), _q2.setFromEuler(_e.set(a.rx[i], a.ry[i], a.rz[i])), _s.set(a.sx[i] * k, a.sy[i] * k, a.sz[i] * k)));
    }
    if (any || M.count !== p.n) { M.count = p.n; M.instanceMatrix.needsUpdate = true; }
  }
  // Ölçüm ve test için canlı parçacık sayıları
  counts() {
    const live = (p) => { let n = 0; for (let i = 0; i < p.n; i++) if (p.life[i] > 0) n++; return n; };
    return { drops: live(this.drops), splats: this.splats.reduce((s, L) => s + L.n, 0), sticky: this.sticky.length, chunks: live(this.chunks), debris: live(this.debris), jets: this.jets.length };
  }
  dispose() {
    for (const m of this.meshes) { m.removeFromParent(); m.dispose(); }
    this.soft.dispose(); this.glow.dispose(); this.boltMesh.removeFromParent(); this.boltGeo.dispose();
    this.solids.length = 0; this.jets.length = 0; this.sticky.length = 0;
  }
}
const _c2 = new Color(0xffa0a0);
