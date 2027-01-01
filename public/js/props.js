// SON KART - özgün, prosedürel 3B eşyalar ve çarpışma şekilleri.
// Her eşya tek seferde kurulup birleştirilir (malzeme başına bir mesh, köşe renkli) ve önbellekte paylaşılır.
// Örnekler yalnızca hafif Group/Mesh nesneleridir; GPU belleği eşya türü sayısıyla sınırlı kalır (disposeSharedProps hepsini bırakır).
import {
  BoxGeometry, BufferAttribute, BufferGeometry, CatmullRomCurve3, Color, ConeGeometry, CylinderGeometry, DoubleSide, Euler, ExtrudeGeometry, Group, IcosahedronGeometry, LatheGeometry,
  Matrix4, Mesh, MeshBasicMaterial, MeshStandardMaterial, Quaternion, Shape, SphereGeometry, TorusGeometry, TubeGeometry, Vector2, Vector3,
} from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';

export const PAL = {
  ink: '#23242b', coal: '#34363f', kor: '#ff5a36', zehir: '#9be22d', buz: '#3cc8ff', lanet: '#b45cff', gold: '#ffc93c', cream: '#f6ecd8',
  wood: '#a5693c', woodD: '#6f4326', steel: '#aab4c4', steelD: '#6d7686', white: '#f7f7f4', red: '#e2322f', pink: '#ff8fb8', teal: '#1fb7a6', brick: '#b9503a', leaf: '#3f9a3a',
};
const C = PAL, PI = Math.PI;

// ---- malzemeler ----------------------------------------------------------------------
const MAT = {
  matte: () => new MeshStandardMaterial({ vertexColors: true, roughness: 0.72, metalness: 0 }),
  gloss: () => new MeshStandardMaterial({ vertexColors: true, roughness: 0.22, metalness: 0.05 }),
  metal: () => new MeshStandardMaterial({ vertexColors: true, roughness: 0.34, metalness: 0.45 }),
  glow: () => new MeshBasicMaterial({ vertexColors: true, toneMapped: false }),
  glass: () => new MeshStandardMaterial({ vertexColors: true, roughness: 0.08, metalness: 0.1, transparent: true, opacity: 0.42, depthWrite: false }),
  ice: () => new MeshStandardMaterial({ color: 0xbfeaff, roughness: 0.1, metalness: 0.05, transparent: true, opacity: 0.55, depthWrite: false, emissive: 0x0d4a6b }),
  water: () => new MeshStandardMaterial({ vertexColors: true, roughness: 0.1, transparent: true, opacity: 0.72, emissive: 0x0a3a55, depthWrite: false }),
  wind: () => new MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.3, side: DoubleSide, depthWrite: false }),
  shade: () => new MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.38, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }),
  hole: () => new MeshBasicMaterial({ color: 0x050308, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }),
};
const mats = {}, geoCache = new Map(), specCache = new Map();
export function material(name) { return mats[name] || (mats[name] = MAT[name]()); }
export function disposeSharedProps() {
  for (const list of geoCache.values()) for (const e of list) e.geo.dispose();
  for (const g of Object.values(unit)) g.dispose();
  for (const k of Object.keys(unit)) delete unit[k];
  for (const k of Object.keys(mats)) { mats[k].dispose(); delete mats[k]; }
  geoCache.clear(); specCache.clear();
}
const unit = {};
export function unitGeo(kind) {
  return unit[kind] || (unit[kind] = kind === 'cyl' ? new CylinderGeometry(1, 1, 1, 7, 1) : kind === 'ball' ? new SphereGeometry(1, 20, 14) : new BoxGeometry(1, 1, 1));
}

// ---- birleştirici --------------------------------------------------------------------
const _m = new Matrix4(), _q = new Quaternion(), _e = new Euler(), _v = new Vector3(), _s = new Vector3(), _c = new Color(), _c2 = new Color();
class Build {
  constructor() { this.b = {}; this.mat = 'matte'; }
  use(m) { this.mat = m; return this; }
  // opt: rx,ry,rz dönüş, s ölçek (sayı|[x,y,z]), mat, top: üst renk (dikey geçiş)
  add(geo, color, x = 0, y = 0, z = 0, o = {}) {
    const s = o.s ?? 1; Array.isArray(s) ? _s.set(...s) : _s.setScalar(s);
    geo.applyMatrix4(_m.compose(_v.set(x, y, z), _q.setFromEuler(_e.set(o.rx || 0, o.ry || 0, o.rz || 0, 'YXZ')), _s));
    const k = o.mat || this.mat, B = this.b[k] || (this.b[k] = { p: [], n: [], c: [], i: [], v: 0 });
    const P = geo.attributes.position, N = geo.attributes.normal; _c.set(color);
    let lo = 0, hi = 1; if (o.top) { _c2.set(o.top); geo.computeBoundingBox(); lo = geo.boundingBox.min.y; hi = geo.boundingBox.max.y; }
    for (let i = 0; i < P.count; i++) {
      B.p.push(P.getX(i), P.getY(i), P.getZ(i));
      B.n.push(N.getX(i), N.getY(i), N.getZ(i));
      const t = o.top ? (P.getY(i) - lo) / (hi - lo) : 0;
      B.c.push(_c.r + (o.top ? (_c2.r - _c.r) * t : 0), _c.g + (o.top ? (_c2.g - _c.g) * t : 0), _c.b + (o.top ? (_c2.b - _c.b) * t : 0));
    }
    if (geo.index) for (const i of geo.index.array) B.i.push(i + B.v); else for (let i = 0; i < P.count; i++) B.i.push(i + B.v);
    B.v += P.count; geo.dispose(); return this;
  }
  box(w, h, d, c, x, y, z, o = {}) {
    const r = Math.min(o.r ?? 0.03, w * 0.49, h * 0.49, d * 0.49);
    return this.add(r > 0.004 ? new RoundedBoxGeometry(w, h, d, 2, r) : new BoxGeometry(w, h, d), c, x, y, z, o);
  }
  cyl(rt, rb, h, c, x, y, z, o = {}) { return this.add(new CylinderGeometry(rt, rb, h, o.seg || 18, 1, !!o.open), c, x, y, z, o); }
  ball(r, c, x, y, z, o = {}) { return this.add(new SphereGeometry(r, o.seg || 18, o.segV || 12, 0, PI * 2, o.t0 || 0, o.t1 || PI), c, x, y, z, o); }
  cone(r, h, c, x, y, z, o = {}) { return this.add(new ConeGeometry(r, h, o.seg || 14), c, x, y, z, o); }
  tor(R, r, c, x, y, z, o = {}) { return this.add(new TorusGeometry(R, r, o.sr || 8, o.seg || 24, o.arc || PI * 2), c, x, y, z, o); }
  lathe(pts, c, x, y, z, o = {}) { return this.add(new LatheGeometry(pts.map((p) => new Vector2(p[0], p[1])), o.seg || 20), c, x, y, z, o); }
  ext(shape, depth, c, x, y, z, o = {}) {
    return this.add(new ExtrudeGeometry(shape, { depth, bevelEnabled: o.bevel !== 0, bevelThickness: o.bevel ?? 0.02, bevelSize: o.bevel ?? 0.02, bevelSegments: 2, curveSegments: o.cs || 10 }), c, x, y, z, o);
  }
  tube(pts, r, c, o = {}) {
    return this.add(new TubeGeometry(new CatmullRomCurve3(pts.map((p) => new Vector3(...p))), o.ts || 24, r, o.sr || 7, false), c, 0, 0, 0, o);
  }
  rock(r, c, x, y, z, o = {}) {
    const g = new IcosahedronGeometry(r, o.d ?? 1), p = g.attributes.position, k = o.k ?? 0.2, sd = o.seed || 1;
    for (let i = 0; i < p.count; i++) {
      _v.fromBufferAttribute(p, i).divideScalar(r);
      const f = 1 + k * (Math.sin(_v.x * 4.7 + sd) * Math.cos(_v.y * 5.3 + sd * 2) + 0.5 * Math.sin(_v.z * 7.9 + sd));
      p.setXYZ(i, _v.x * f * r, _v.y * f * r, _v.z * f * r);
    }
    g.computeVertexNormals(); return this.add(g, c, x, y, z, o);
  }
  // Çizgi film gözleri, +Z'ye bakar
  eyes(x, y, z, k = 1, { gap = 0.13, angry = 1, iris = C.ink, white = C.white } = {}) {
    for (const s of [-1, 1]) {
      this.ball(0.085 * k, white, x + s * gap * k, y, z, { mat: 'gloss', s: [1, 1.15, 0.6] });
      this.ball(0.04 * k, iris, x + s * gap * k * 0.85, y - 0.012 * k, z + 0.045 * k, { mat: 'gloss', s: [1, 1, 0.5] });
      if (angry) this.box(0.2 * k, 0.05 * k, 0.05 * k, C.ink, x + s * gap * k * 1.05, y + 0.095 * k, z + 0.03 * k, { rz: s * 0.45 * angry, r: 0.02 * k });
    }
    return this;
  }
  done() {
    const out = [];
    for (const [mat, B] of Object.entries(this.b)) {
      const g = new BufferGeometry();
      g.setAttribute('position', new BufferAttribute(new Float32Array(B.p), 3));
      g.setAttribute('normal', new BufferAttribute(new Float32Array(B.n), 3));
      g.setAttribute('color', new BufferAttribute(new Float32Array(B.c), 3));
      g.setIndex(B.i);
      g.computeBoundingSphere();
      out.push({ geo: g, mat });
    }
    return out;
  }
}
const NOSHADOW = new Set(['glow', 'glass', 'wind', 'water', 'hole', 'ice', 'shade']);
function instance(key, fn) {
  let list = geoCache.get(key); if (!list) { const b = new Build(); fn(b); list = b.done(); geoCache.set(key, list); }
  const g = new Group(); g.name = key;
  for (const e of list) {
    const m = new Mesh(e.geo, material(e.mat));
    m.castShadow = !NOSHADOW.has(e.mat);
    m.receiveShadow = m.castShadow;
    if (NOSHADOW.has(e.mat)) m.renderOrder = e.mat === 'hole' ? 1 : 3;
    g.add(m);
  }
  return g;
}
// kısaltmalar: çarpışma şekilleri (ölçeksiz yerel ölçüler)
const box = (hx, hy, hz, x = 0, y = 0, z = 0, r) => ({ t: 'box', h: [hx, hy, hz], p: [x, y, z], r });
const ball = (r, x = 0, y = 0, z = 0) => ({ t: 'ball', r, p: [x, y, z] });
const cyl = (hh, r, x = 0, y = 0, z = 0, rot) => ({ t: 'cyl', hh, rad: r, p: [x, y, z], r: rot });
const pick = (arr, v) => arr[((v | 0) % arr.length + arr.length) % arr.length];

function notchCard(w, h, n) { // köşeleri çentikli kart silueti
  const s = new Shape(), x = w / 2, y = h / 2;
  s.moveTo(-x + n, -y);
  s.lineTo(x, -y);
  s.lineTo(x, y - n);
  s.lineTo(x - n, y);
  s.lineTo(-x, y);
  s.lineTo(-x, -y + n);
  s.closePath();
  return s;
}
function gear(R, r, teeth, lean = 0.5) {
  const s = new Shape();
  for (let i = 0; i < teeth; i++) {
    const a = i / teeth * PI * 2, b = (i + lean) / teeth * PI * 2, c = (i + 0.96) / teeth * PI * 2;
    const f = (t, q) => [Math.cos(t) * q, Math.sin(t) * q];
    if (!i) s.moveTo(...f(a, r)); else s.lineTo(...f(a, r));
    s.lineTo(...f(b, R));
    s.lineTo(...f(c, r));
  }
  s.closePath(); return s;
}

// ---- eşya kataloğu --------------------------------------------------------------------
// Her giriş: (variant) => { geo:(b)=>void, col:[...], mass, half:[x,y,z] (kan ve sınır kutusu), snd, nodes?:{ad:(b)=>void konumlu alt parça} }
const K = {};

K.golge = () => ({ mass: 0, half: [1, 0.01, 1], col: [], geo: (b) => b.cyl(1, 1, 0.004, C.ink, 0, 0.004, 0, { seg: 26, mat: 'shade' }) });
K.piyano = (v) => {
  const body = pick([C.ink, '#5a1722', C.cream], v), lid = pick([C.coal, '#7c2433', C.white], v);
  const sh = () => {
    const s = new Shape();
    s.moveTo(-0.75, 0.55);
    s.lineTo(0.75, 0.55);
    s.lineTo(0.75, 0.1);
    s.bezierCurveTo(0.72, -0.35, 0.28, -0.3, 0.2, -0.72);
    s.bezierCurveTo(0.12, -1.12, -0.7, -1.18, -0.75, -0.55);
    s.closePath();
    return s;
  };
  return { mass: 130, half: [0.8, 0.42, 0.9], snd: 'crunch', col: [box(0.76, 0.2, 0.42, 0, 0.05, 0.22), box(0.48, 0.2, 0.42, -0.26, 0.05, -0.55), box(0.05, 0.22, 0.05, 0.6, -0.34, 0.4), box(0.05, 0.22, 0.05, -0.6, -0.34, 0.4), box(0.05, 0.22, 0.05, -0.2, -0.34, -0.7)],
    geo: (b) => {
      b.ext(sh(), 0.28, body, 0, 0.14, 0, { rx: PI / 2, s: [1, 1, 1], mat: 'gloss', bevel: 0.025 });
      b.ext(sh(), 0.03, lid, 0, 0.2, 0, { rx: PI / 2, rz: 0.0, ry: 0, mat: 'gloss', bevel: 0.012 });
      b.box(1.4, 0.07, 0.26, C.white, 0, 0.08, 0.7, { r: 0.015 }); b.box(1.52, 0.12, 0.34, body, 0, -0.01, 0.68, { r: 0.03, mat: 'gloss' });
      for (let i = 0; i < 14; i++) if (![2, 6, 9, 13].includes(i)) b.box(0.045, 0.05, 0.15, C.ink, -0.64 + i * 0.098, 0.13, 0.64, { r: 0.01 });
      b.box(0.62, 0.3, 0.03, lid, 0, 0.32, 0.38, { rx: -0.25, mat: 'gloss' });
      for (const [x, z] of [[0.6, 0.42], [-0.6, 0.42], [-0.2, -0.72]]) {
        b.cyl(0.06, 0.035, 0.42, body, x, -0.33, z, { mat: 'gloss' });
        b.ball(0.045, C.gold, x, -0.54, z, { mat: 'metal' });
      }
      for (let i = 0; i < 9; i++) b.box(0.008, 0.008, 1.0 - i * 0.05, C.gold, -0.55 + i * 0.09, 0.2, -0.32, { r: 0, mat: 'metal' });
    } };
};
K.piyano_govde = (v) => ({ mass: 26, half: [0.5, 0.14, 0.42], snd: 'thud', col: [box(0.5, 0.13, 0.4)], geo: (b) => {
  const c = pick([C.ink, '#5a1722', C.cream], v);
  b.box(1.0, 0.26, 0.8, c, 0, 0, 0, { mat: 'gloss' });
  b.box(0.86, 0.05, 0.66, C.wood, 0, 0.12, 0);
  for (let i = 0; i < 6; i++) b.tube([[-0.3 + i * 0.1, 0.14, -0.3], [-0.28 + i * 0.12, 0.3 + (i % 3) * 0.12, 0.05], [-0.4 + i * 0.16, 0.2, 0.35]], 0.006, C.gold, { mat: 'metal', ts: 8, sr: 4 });
} });
K.piyano_kapak = (v) => ({ mass: 9, half: [0.42, 0.03, 0.5], snd: 'thud', col: [box(0.42, 0.028, 0.5)], geo: (b) => b.box(0.84, 0.05, 1.0, pick([C.coal, '#7c2433', C.white], v), 0, 0, 0, { mat: 'gloss', r: 0.02 }) });
K.piyano_klavye = () => ({ mass: 8, half: [0.4, 0.07, 0.15], snd: 'thud', col: [box(0.4, 0.06, 0.15)], geo: (b) => {
  b.box(0.8, 0.08, 0.3, C.ink, 0, -0.02, 0, { mat: 'gloss' });
  for (let i = 0; i < 8; i++) {
    b.box(0.085, 0.05, 0.22, C.white, -0.34 + i * 0.097, 0.04 + (i % 3 === 0 ? 0.03 : 0), 0.02, { r: 0.012, rx: i % 3 === 0 ? -0.25 : 0 });
    if (i % 4 !== 2) b.box(0.04, 0.05, 0.12, C.ink, -0.29 + i * 0.097, 0.085, -0.03, { r: 0.01 });
  }
} });
K.piyano_ayak = (v) => ({ mass: 3, half: [0.06, 0.22, 0.06], snd: 'thud', col: [cyl(0.21, 0.05)], geo: (b) => {
  b.cyl(0.06, 0.035, 0.42, pick([C.ink, '#5a1722', C.cream], v), 0, 0, 0, { mat: 'gloss' });
  b.ball(0.045, C.gold, 0, -0.21, 0, { mat: 'metal' });
} });

const CAR = [['#ffd9ec', C.pink], [C.teal, C.cream], [C.gold, C.ink]];
K.arac = (v) => {
  const [a, t] = pick(CAR, v);
  return { mass: 420, half: [0.82, 0.8, 1.55], snd: 'thud', col: [box(0.8, 0.27, 1.5, 0, -0.35, 0), box(0.76, 0.5, 0.88, 0, 0.35, -0.56), box(0.78, 0.13, 0.5, 0, 0.0, 0.92, [0.12, 0, 0])], wheels: [[0.72, 0.95], [-0.72, 0.95], [0.72, -0.95], [-0.72, -0.95]], wheelR: 0.31, wheelY: -0.5,
    nodes: { teker: (b) => {
      b.cyl(0.31, 0.31, 0.2, C.ink, 0, 0, 0, { rz: PI / 2 });
      b.cyl(0.17, 0.17, 0.215, C.white, 0, 0, 0, { rz: PI / 2, mat: 'metal' });
      for (let i = 0; i < 5; i++) b.box(0.22, 0.05, 0.05, t, 0, Math.sin(i * 1.257) * 0.1, Math.cos(i * 1.257) * 0.1);
    } },
    geo: (b) => {
      b.box(1.6, 0.52, 3.0, a, 0, -0.34, 0, { r: 0.16, mat: 'gloss' });
      b.box(1.52, 1.0, 1.75, a, 0, 0.35, -0.56, { r: 0.18, mat: 'gloss' });
      b.box(1.62, 0.12, 3.04, t, 0, -0.42, 0, { r: 0.05 });
      b.box(1.3, 0.56, 0.06, '#27435a', 0, 0.42, 0.32, { r: 0.05, rx: -0.12, mat: 'gloss' });
      for (const s of [-1, 1]) b.box(0.05, 0.44, 0.9, '#27435a', s * 0.755, 0.45, -0.35, { r: 0.04, mat: 'gloss' });
      for (const s of [-1, 1]) {
        b.ball(0.16, C.cream, s * 0.52, -0.2, 1.48, { mat: 'gloss', s: [1, 1, 0.55] });
        b.ball(0.07, C.ink, s * 0.5, -0.21, 1.56, { mat: 'gloss', s: [1, 1, 0.5] });
        b.box(0.34, 0.07, 0.08, C.ink, s * 0.52, -0.02, 1.52, { rz: s * 0.4, r: 0.02 });
      }
      b.box(1.0, 0.2, 0.1, C.steel, 0, -0.47, 1.5, { mat: 'metal' });
      for (let i = 0; i < 7; i++) b.cone(0.055, 0.12, C.white, -0.42 + i * 0.14, -0.47 + (i % 2 ? 0.045 : -0.045), 1.56, { rx: i % 2 ? PI : 0 });
      b.box(1.66, 0.14, 0.16, C.steelD, 0, -0.6, 1.5, { mat: 'metal', r: 0.05 });
      const k = ((v | 0) % 3 + 3) % 3;
      if (k === 0) {
        b.cone(0.3, 0.7, '#e3a45c', 0, 1.1, -0.5, { rx: PI });
        b.ball(0.33, C.pink, 0, 1.55, -0.5, { mat: 'gloss' });
        b.ball(0.26, C.cream, 0, 1.86, -0.5, { mat: 'gloss' });
        b.ball(0.09, C.red, 0, 2.12, -0.5, { mat: 'gloss' });
        for (let i = 0; i < 6; i++) b.box(0.26, 0.04, 0.42, i % 2 ? C.white : C.pink, -0.65 + i * 0.26, 0.9, 0.42, { rx: 0.3, r: 0.01 });
      }
      else if (k === 1) {
        b.box(1.2, 0.08, 1.3, C.woodD, 0, 0.93, -0.55);
        b.box(0.5, 0.36, 0.5, C.kor, -0.3, 1.14, -0.8, { ry: 0.3 });
        b.box(0.42, 0.3, 0.5, C.lanet, 0.3, 1.1, -0.3, { ry: -0.2 });
        b.box(0.3, 0.24, 0.3, C.gold, -0.2, 1.42, -0.75, { ry: 0.7 });
      }
      else {
        b.box(0.3, 0.2, 0.16, C.kor, -0.35, 0.97, 0.05, { mat: 'glow' });
        b.box(0.3, 0.2, 0.16, C.buz, 0.35, 0.97, 0.05, { mat: 'glow' });
        b.box(1.0, 0.08, 0.24, C.ink, 0, 0.88, 0.05);
        for (let i = 0; i < 8; i++) b.box(0.18, 0.2, 0.04, i % 2 ? C.ink : C.gold, -0.7 + i * 0.2, -0.05, -1.5, { rz: 0.5, r: 0.005 });
      }
    } };
};
K.top = () => ({ mass: 0, half: [0.4, 0.4, 0.8], snd: 'thud', col: [], geo: (b) => { // namlu: ağız +Y yönünde
  b.lathe([[0.0, -0.75], [0.3, -0.72], [0.42, -0.5], [0.4, 0.1], [0.36, 0.62], [0.43, 0.66], [0.43, 0.82], [0.34, 0.82], [0.32, 0.3]], C.ink, 0, 0, 0, { mat: 'gloss', seg: 24 });
  for (const y of [-0.4, 0.05, 0.45]) b.tor(0.41 - (y + 0.4) * 0.04, 0.03, C.gold, 0, y, 0, { rx: PI / 2, mat: 'metal' });
  b.ball(0.1, C.gold, 0, -0.82, 0, { mat: 'metal' });
  b.tube([[0.2, -0.66, 0], [0.34, -0.85, 0.05], [0.3, -1.0, 0.1]], 0.02, C.cream, { ts: 8 });
} });
K.top_araba = () => ({ mass: 0, half: [0.6, 0.4, 0.6], col: [], geo: (b) => {
  b.box(0.16, 0.5, 1.1, C.kor, 0.5, 0.45, 0, { r: 0.06 });
  b.box(0.16, 0.5, 1.1, C.kor, -0.5, 0.45, 0, { r: 0.06 });
  b.box(0.95, 0.14, 0.3, C.woodD, 0, 0.3, -0.35);
  for (const s of [-1, 1]) for (const z of [-0.35, 0.4]) {
    b.cyl(0.27, 0.27, 0.1, C.woodD, s * 0.63, 0.27, z, { rz: PI / 2 });
    b.tor(0.26, 0.035, C.gold, s * 0.63, 0.27, z, { ry: PI / 2, mat: 'metal' });
    b.ball(0.07, C.gold, s * 0.69, 0.27, z, { mat: 'metal' });
  }
} });
K.duvar = (v) => ({ mass: 0, half: [1.35, 1.55, 0.22], snd: 'crack', col: [box(1.35, 1.55, 0.22)], geo: (b) => {
  const bc = pick([[C.brick, '#a3432f', '#cb6248'], ['#6f7f94', '#5e6d81', '#8494a9'], ['#8a63b8', '#7650a5', '#9f78cc']], v);
  b.box(2.66, 3.06, 0.36, '#d8cbb6', 0, 0, 0, { r: 0.02 });
  for (let r = 0; r < 9; r++) for (let i = 0; i < (r % 2 ? 6 : 5); i++) {
    const w = 0.5, x = -1.35 + (r % 2 ? 0 : 0.27) + i * 0.54;
    const cx = Math.max(-1.35 + w / 2, Math.min(1.35 - w / 2, x + (r % 2 ? 0 : 0)));
    if (cx - x > 0.3 || x - cx > 0.3) continue;
    b.box(w, 0.29, 0.44, bc[(r * 3 + i * 5) % 3], cx, -1.36 + r * 0.34, 0, { r: 0.03 });
  }
} });
K.tugla = (v) => ({ mass: 3.2, half: [0.2, 0.1, 0.13], snd: 'thud', col: [box(0.2, 0.1, 0.13)], geo: (b) => b.box(0.4, 0.2, 0.26, pick([C.brick, '#6f7f94', '#8a63b8'], v), 0, 0, 0, { r: 0.03 }) });
K.yay_tabla = (v) => ({ mass: 0, half: [0.62, 0.07, 0.62], snd: 'spring', col: [cyl(0.07, 0.62)], geo: (b) => {
  const c = pick([C.kor, C.lanet, C.zehir], v);
  b.cyl(0.62, 0.62, 0.12, c, 0, 0, 0, { seg: 28, mat: 'gloss' });
  b.tor(0.6, 0.045, C.ink, 0, 0, 0, { rx: PI / 2, seg: 32 });
  b.cyl(0.4, 0.4, 0.13, C.cream, 0, 0.005, 0, { seg: 24 });
  b.cyl(0.2, 0.2, 0.135, c, 0, 0.008, 0, { seg: 20 });
} });
K.yay_tel = () => ({ mass: 0, half: [0.4, 0.5, 0.4], col: [], geo: (b) => {
  const p = [];
  for (let i = 0; i <= 60; i++) {
    const a = i / 60 * PI * 2 * 5;
    p.push([Math.cos(a) * 0.36, i / 60, Math.sin(a) * 0.36]);
  }
  b.tube(p, 0.035, C.steel, { ts: 110, sr: 6, mat: 'metal' });
} });
K.taban = (v) => ({ mass: 0, half: [0.8, 0.05, 0.8], col: [], geo: (b) => {
  const c = pick([C.gold, C.buz, C.kor], v);
  b.cyl(0.8, 0.86, 0.05, C.coal, 0, 0.025, 0, { seg: 28 });
  for (let i = 0; i < 10; i++) b.box(0.16, 0.02, 0.12, i % 2 ? c : C.ink, Math.sin(i * 0.628) * 0.72, 0.055, Math.cos(i * 0.628) * 0.72, { ry: i * 0.628, r: 0.005 });
} });
K.gulle = (v) => ({ mass: 210, half: [0.5, 0.5, 0.5], snd: 'thud', col: [ball(0.5)], geo: (b) => {
  const k = ((v | 0) % 3 + 3) % 3;
  if (k === 0) {
    b.ball(0.5, C.coal, 0, 0, 0, { seg: 26, segV: 18, mat: 'metal' });
    b.eyes(0, 0.1, 0.43, 1.25);
    b.tor(0.15, 0.03, C.white, 0, -0.18, 0.42, { rx: -0.35, arc: PI, rz: 0 });
  }
  else if (k === 1) {
    b.ball(0.45, '#4a3d63', 0, 0, 0, { seg: 24, segV: 16, mat: 'metal' });
    for (let i = 0; i < 14; i++) {
      const y = 1 - (i + 0.5) / 14 * 2, r = Math.sqrt(1 - y * y), a = i * 2.4;
      const d = [Math.cos(a) * r, y, Math.sin(a) * r];
      _q.setFromUnitVectors(new Vector3(0, 1, 0), new Vector3(...d));
      _e.setFromQuaternion(_q, 'YXZ');
      b.cone(0.09, 0.24, C.steel, d[0] * 0.52, d[1] * 0.52, d[2] * 0.52, { rx: _e.x, ry: _e.y, rz: _e.z, mat: 'metal' });
    }
  }
  else {
    b.ball(0.5, C.kor, 0, 0, 0, { seg: 26, segV: 18, mat: 'gloss' });
    b.tor(0.49, 0.05, C.white, 0, 0, 0, { rx: PI / 2, seg: 30 });
    b.eyes(0, 0.18, 0.42, 1.2, { angry: -0.6 });
  }
  b.cyl(0.09, 0.13, 0.16, C.steelD, 0, 0.52, 0, { mat: 'metal' });
  b.tor(0.08, 0.028, C.steel, 0, 0.65, 0, { mat: 'metal' });
} });
K.testere = () => ({ mass: 0, half: [0.72, 0.72, 0.03], snd: 'saw', col: [], geo: (b) => {
  b.ext(gear(0.75, 0.62, 22), 0.03, C.steel, 0, 0, -0.015, { mat: 'metal', bevel: 0.008 });
  b.cyl(0.2, 0.2, 0.09, C.kor, 0, 0, 0, { rx: PI / 2, mat: 'gloss' });
  b.cyl(0.07, 0.07, 0.12, C.gold, 0, 0, 0, { rx: PI / 2, mat: 'metal' });
  for (let i = 0; i < 5; i++) b.cyl(0.055, 0.055, 0.045, C.ink, Math.cos(i * 1.257) * 0.42, Math.sin(i * 1.257) * 0.42, 0, { rx: PI / 2, seg: 10 });
} });
K.testere_ray = () => ({ mass: 0, half: [3.4, 0.02, 0.1], col: [], geo: (b) => {
  b.box(6.8, 0.02, 0.2, C.ink, 0, 0.01, 0, { r: 0.008 });
  for (let i = 0; i < 24; i++) b.box(0.13, 0.024, 0.07, i % 2 ? C.gold : C.coal, -3.3 + i * 0.287, 0.012, i % 2 ? 0.15 : -0.15, { r: 0.004 });
} });
K.bulut = () => ({ mass: 0, half: [1.1, 0.5, 0.7], col: [], geo: (b) => {
  for (const [x, y, z, r] of [[0, 0, 0, 0.62], [0.62, -0.06, 0.1, 0.45], [-0.62, -0.05, 0, 0.48], [0.3, 0.28, -0.1, 0.45], [-0.32, 0.26, 0.1, 0.42], [1.02, -0.16, 0, 0.28], [-1.02, -0.17, 0.05, 0.28]]) b.ball(r, '#3a3d4c', x, y, z, { top: '#747a92', s: [1, 0.82, 0.9] });
  b.eyes(0, 0.02, 0.58, 1.6);
  b.box(0.3, 0.05, 0.05, C.ink, 0, -0.24, 0.56, { r: 0.02 });
} });
K.meteor = () => ({ mass: 240, half: [0.55, 0.55, 0.55], snd: 'explosion', col: [ball(0.55)], geo: (b) => {
  b.rock(0.56, '#4b3a36', 0, 0, 0, { d: 2, k: 0.16, seed: 2 });
  b.rock(0.53, C.kor, 0, 0, 0, { d: 2, k: 0.24, seed: 5.2, mat: 'glow' });
  for (let i = 0; i < 6; i++) b.ball(0.12, '#2d2220', Math.sin(i * 2.3) * 0.44, Math.cos(i * 1.7) * 0.4, Math.cos(i * 2.3) * 0.44, { s: [1, 1, 1] });
} });
K.kaya = () => ({ mass: 7, half: [0.15, 0.13, 0.15], snd: 'thud', col: [ball(0.14)], geo: (b) => {
  b.rock(0.16, '#4b3a36', 0, 0, 0, { seed: 4, k: 0.25 });
  b.rock(0.145, C.kor, 0, 0, 0, { seed: 9, k: 0.3, mat: 'glow' });
} });
K.krater = () => ({ mass: 0, half: [1, 0.1, 1], col: [], geo: (b) => {
  b.cyl(0.95, 0.95, 0.012, '#1a1412', 0, 0.007, 0, { seg: 26 });
  for (let i = 0; i < 16; i++) {
    const a = i * 0.3927;
    b.rock(0.13 + (i % 3) * 0.05, i % 2 ? '#4a3c36' : '#5e4c43', Math.sin(a) * 1.0, 0.03, Math.cos(a) * 1.0, { seed: i, s: [1, 0.7, 1] });
  }
} });
K.yumruk = (v) => {
  const g = pick([C.kor, C.lanet, C.teal], v), d = pick(['#b32f12', '#6d2aa8', '#0f7a6e'], v);
  return { mass: 0, half: [0.42, 0.4, 0.4], snd: 'thud', col: [box(0.4, 0.33, 0.33, 0, 0.0, 0), cyl(0.7, 0.24, 0, -1.0, 0)], geo: (b) => {
    b.box(0.76, 0.6, 0.6, g, 0, -0.02, -0.02, { r: 0.2, mat: 'gloss' });
    for (let i = 0; i < 4; i++) {
      b.box(0.185, 0.3, 0.38, g, -0.285 + i * 0.19, 0.22, 0.1, { r: 0.085, mat: 'gloss' });
      b.box(0.18, 0.36, 0.2, d, -0.285 + i * 0.19, 0.02, 0.26, { r: 0.08, mat: 'gloss' });
    }
    b.box(0.5, 0.19, 0.2, g, 0.1, -0.1, 0.36, { r: 0.09, rz: 0.25, mat: 'gloss' });
    b.cyl(0.32, 0.34, 0.2, C.white, 0, -0.38, 0, { seg: 24 });
    b.cyl(0.24, 0.26, 2.0, C.ink, 0, -1.4, 0, { seg: 20 });
    for (let i = 0; i < 5; i++) b.tor(0.255, 0.03, C.steel, 0, -0.62 - i * 0.34, 0, { rx: PI / 2, mat: 'metal' });
  } };
};
K.kaziklar = (v) => ({ mass: 0, half: [0.75, 0.02, 0.75], snd: 'slice', col: [], spikes: [], geo: (b) => {
  const c = pick([C.steel, '#d9c9a3', '#8f7bd6'], v);
  for (let i = 0; i < 5; i++) for (let j = 0; j < 5; j++) {
    const h = 0.75 + ((i * 7 + j * 5) % 4) * 0.12;
    b.cone(0.07, h, c, (i - 2) * 0.3, h / 2, (j - 2) * 0.3, { mat: 'metal', seg: 9 });
    b.cyl(0.085, 0.1, 0.05, C.ink, (i - 2) * 0.3, 0.02, (j - 2) * 0.3, { seg: 10 });
  }
} });
K.roket = (v) => ({ mass: 7, half: [0.13, 0.5, 0.13], snd: 'thud', col: [cyl(0.42, 0.12)], geo: (b) => {
  const c = pick([C.kor, C.buz, C.gold], v);
  b.cyl(0.13, 0.13, 0.7, C.white, 0, 0, 0, { mat: 'gloss' });
  for (let i = 0; i < 3; i++) b.cyl(0.133, 0.133, 0.08, c, 0, -0.2 + i * 0.22, 0, { mat: 'gloss' });
  b.cone(0.15, 0.3, c, 0, 0.5, 0, { mat: 'gloss' });
  for (let i = 0; i < 4; i++) b.box(0.03, 0.26, 0.2, c, Math.sin(i * PI / 2) * 0.17, -0.3, Math.cos(i * PI / 2) * 0.17, { ry: i * PI / 2, r: 0.012 });
  b.cyl(0.08, 0.12, 0.12, C.ink, 0, -0.4, 0);
  b.eyes(0, 0.12, 0.13, 0.55, { angry: -0.7 });
} });
K.balon = (v) => ({ mass: 0.4, half: [0.22, 0.26, 0.22], snd: 'bounce', col: [ball(0.2)], geo: (b) => {
  const c = pick([C.kor, C.zehir, C.buz, C.lanet, C.gold, C.pink], v);
  b.ball(0.22, c, 0, 0.02, 0, { s: [1, 1.18, 1], mat: 'gloss' });
  b.cone(0.045, 0.07, c, 0, -0.27, 0, { mat: 'gloss', seg: 8 });
  b.ball(0.05, C.white, 0.08, 0.14, 0.16, { s: [1, 1.4, 0.4], mat: 'glow' });
} });
K.bowling = (v) => ({ mass: 190, half: [0.62, 0.62, 0.62], snd: 'thud', col: [ball(0.62)], geo: (b) => {
  const [c, e] = pick([[C.lanet, '#7a2fd0'], ['#12304a', C.buz], [C.kor, '#8c1f0b']], v);
  b.rock(0.62, c, 0, 0, 0, { d: 4, k: 0, mat: 'gloss' });
  for (let i = 0; i < 5; i++) b.tor(0.61, 0.014, e, 0, 0, 0, { rx: i * 0.8, ry: i * 1.1, seg: 40, sr: 5, mat: 'gloss' });
  for (const [x, y] of [[-0.11, 0.4], [0.11, 0.4], [0, 0.22]]) {
    _v.set(x, y, 0).setZ(Math.sqrt(0.62 * 0.62 - x * x - y * y));
    b.ball(0.065, C.ink, _v.x, _v.y, _v.z - 0.02);
  }
} });
K.labut = () => ({ mass: 3.2, half: [0.14, 0.42, 0.14], snd: 'crack', col: [cyl(0.26, 0.13, 0, -0.15), cyl(0.14, 0.075, 0, 0.25)], geo: (b) => {
  b.lathe([[0, -0.42], [0.08, -0.42], [0.14, -0.2], [0.13, -0.05], [0.06, 0.14], [0.065, 0.24], [0.085, 0.32], [0.06, 0.4], [0, 0.42]], C.cream, 0, 0, 0, { mat: 'gloss', seg: 16 });
  b.tor(0.062, 0.014, C.kor, 0, 0.16, 0, { rx: PI / 2 });
  b.tor(0.07, 0.014, C.kor, 0, 0.09, 0, { rx: PI / 2 });
} });
K.pres = (v) => ({ mass: 0, half: [0.95, 1.05, 0.16], snd: 'thud', col: [box(0.95, 1.05, 0.16)], geo: (b) => {
  const c = pick([C.gold, C.kor, C.buz], v);
  b.box(1.9, 2.1, 0.3, C.steelD, 0, 0, 0, { r: 0.05, mat: 'metal' });
  b.box(1.7, 1.9, 0.05, C.steel, 0, 0, 0.15, { r: 0.02, mat: 'metal' });
  for (const y of [-0.94, 0.94]) for (let i = 0; i < 9; i++) b.box(0.13, 0.18, 0.05, i % 2 ? C.ink : c, -0.8 + i * 0.2, y, 0.145, { rz: 0.5, r: 0.004 });
  for (const [x, y] of [[-0.7, 0.6], [0.7, 0.6], [-0.7, -0.6], [0.7, -0.6], [0, 0]]) { b.cyl(0.07, 0.07, 0.06, C.ink, x, y, 0.17, { rx: PI / 2, seg: 6, mat: 'metal' }); }
  b.cyl(0.14, 0.14, 1.6, C.steel, 0, 0, -0.9, { rx: PI / 2, mat: 'metal' });
  b.cyl(0.22, 0.22, 0.9, c, 0, 0, -1.4, { rx: PI / 2 });
} });
K.hortum = () => ({ mass: 0, half: [1, 2, 1], col: [], geo: (b) => { // sarmal şeritli huni
  const g = new BufferGeometry(), p = [], n = [], c = [], ix = [], R = 40, S = 24;
  const base = b.b.wind || (b.b.wind = { p: [], n: [], c: [], i: [], v: 0 });
  for (let i = 0; i <= R; i++) for (let j = 0; j <= S; j++) {
    const t = i / R, u = j / S * PI * 2, a = u - t * 8.7, r = 0.16 + Math.pow(t, 1.5) * 1.35 + 0.05 * Math.sin(a * 2 + t * 9), y = t * 4.2;
    p.push(Math.sin(a) * r + 0.12 * Math.sin(t * 7), y, Math.cos(a) * r + 0.12 * Math.cos(t * 6));
    n.push(Math.sin(a), 0, Math.cos(a));
    const k = 0.5 + 0.5 * Math.sin(u * 3);
    c.push(0.42 + 0.5 * k, 0.45 + 0.5 * k, 0.52 + 0.46 * k);
    if (i < R && j < S) {
      const q = i * (S + 1) + j;
      if (j % 8 < 6) ix.push(q, q + 1, q + S + 2, q, q + S + 2, q + S + 1);
    }
  }
  base.p.push(...p);
  base.n.push(...n);
  base.c.push(...c);
  for (const i of ix) base.i.push(i + base.v);
  base.v += p.length / 3;
  g.dispose();
} });
K.kart = (v) => ({ mass: 0.6, half: [0.17, 0.26, 0.012], snd: 'card', col: [box(0.17, 0.26, 0.012)], geo: (b) => {
  const c = pick([C.kor, C.zehir, C.buz, C.lanet], v);
  b.ext(notchCard(0.34, 0.52, 0.07), 0.012, C.ink, 0, 0, -0.006, { bevel: 0.004, mat: 'gloss' });
  b.ext(notchCard(0.29, 0.47, 0.06), 0.004, c, 0, 0, 0.008, { bevel: 0, mat: 'glow' });
  b.ext(notchCard(0.26, 0.44, 0.055), 0.004, C.coal, 0, 0, 0.011, { bevel: 0 });
  b.ext(notchCard(0.29, 0.47, 0.06), 0.004, c, 0, 0, -0.013, { bevel: 0, mat: 'glow' });
  b.ext(notchCard(0.26, 0.44, 0.055), 0.004, C.coal, 0, 0, -0.016, { bevel: 0 });
  for (const z of [0.019, -0.017]) {
    const k = ((v | 0) % 4 + 4) % 4;
    if (k === 0) b.cone(0.06, 0.15, c, 0, 0, z, { s: [1, 1, 0.1], mat: 'glow' }); else if (k === 1) b.ball(0.06, c, 0, 0, z, { s: [1, 1.3, 0.1], mat: 'glow' }); else if (k === 2) b.rock(0.075, c, 0, 0, z, { d: 0, k: 0, s: [0.8, 1.2, 0.1], mat: 'glow' }); else b.tor(0.055, 0.016, c, 0, 0, z, { s: [1.3, 0.9, 0.3], mat: 'glow' });
  }
} });
K.deste = () => ({ mass: 6, half: [0.22, 0.17, 0.32], snd: 'card', col: [box(0.2, 0.16, 0.3)], geo: (b) => {
  for (let i = 0; i < 8; i++) b.box(0.4, 0.032, 0.6, i % 2 ? C.ink : C.coal, Math.sin(i * 2) * 0.01, -0.14 + i * 0.038, 0, { ry: Math.sin(i * 3) * 0.05, r: 0.008, mat: 'gloss' });
  b.box(0.3, 0.01, 0.48, C.lanet, 0, 0.155, 0, { mat: 'glow', r: 0.003 });
  b.box(0.26, 0.012, 0.44, C.coal, 0, 0.158, 0, { r: 0.003 });
  b.ball(0.05, C.kor, 0, 0.16, 0, { s: [1, 0.3, 1.6], mat: 'glow' });
} });
K.sineklik = (v) => ({ mass: 0, half: [0.85, 0.05, 0.85], snd: 'splat', col: [box(0.82, 0.05, 0.82)], geo: (b) => {
  const c = pick([C.pink, C.zehir, C.buz], v);
  for (const s of [-1, 1]) {
    b.box(1.7, 0.09, 0.11, c, 0, 0, s * 0.8, { r: 0.04, mat: 'gloss' });
    b.box(0.11, 0.09, 1.7, c, s * 0.8, 0, 0, { r: 0.04, mat: 'gloss' });
  }
  for (let i = 1; i < 7; i++) {
    b.box(1.6, 0.045, 0.06, c, 0, 0, -0.8 + i * 0.2286, { r: 0.018, mat: 'gloss' });
    b.box(0.06, 0.045, 1.6, c, -0.8 + i * 0.2286, 0, 0, { r: 0.018, mat: 'gloss' });
  }
  b.cyl(0.06, 0.06, 2.6, C.cream, 0, 0.0, -2.05, { rx: PI / 2 });
  b.cyl(0.09, 0.09, 0.7, c, 0, 0, -3.0, { rx: PI / 2, mat: 'gloss' });
  b.box(0.5, 0.1, 0.34, c, 0, 0, -0.95, { r: 0.05, mat: 'gloss' });
} });
K.tahterevalli = (v) => ({ mass: 24, half: [0.42, 0.05, 1.7], snd: 'thud', col: [box(0.42, 0.05, 1.7)], geo: (b) => {
  b.box(0.84, 0.1, 3.4, C.wood, 0, 0, 0, { r: 0.03 });
  for (const z of [-1.1, 0, 1.1]) b.box(0.86, 0.03, 0.12, C.woodD, 0, 0.045, z);
  for (const s of [-1, 1]) b.cyl(0.36, 0.36, 0.02, pick([C.kor, C.buz, C.zehir], v), 0, 0.055, s * 1.3, { seg: 22 });
} });
K.destek = () => ({ mass: 0, half: [0.4, 0.2, 0.2], col: [box(0.36, 0.13, 0.1, 0, 0.13, 0)], geo: (b) => {
  b.cyl(0.26, 0.26, 0.86, C.gold, 0, 0.08, 0, { rz: PI / 2, seg: 3, rx: 0, s: [1, 1, 1] });
} });
K.agirlik = (v) => ({ mass: 200, half: [0.45, 0.42, 0.45], snd: 'thud', col: [box(0.42, 0.34, 0.42, 0, -0.05, 0)], geo: (b) => {
  b.lathe([[0, -0.4], [0.5, -0.4], [0.5, -0.32], [0.34, 0.26], [0.3, 0.32], [0, 0.32]], pick([C.coal, '#7a2f2f', '#2f5d7a'], v), 0, 0, 0, { seg: 6, mat: 'metal' });
  b.tor(0.14, 0.04, C.steel, 0, 0.4, 0, { mat: 'metal' });
  b.box(0.36, 0.2, 0.03, C.cream, 0, -0.08, 0.4, { rx: -0.27, r: 0.01 });
  b.box(0.24, 0.04, 0.03, C.ink, 0, -0.05, 0.41, { rx: -0.27, r: 0.005 });
  b.box(0.24, 0.04, 0.03, C.ink, 0, -0.12, 0.43, { rx: -0.27, r: 0.005 });
} });
K.lazer_direk = (v) => ({ mass: 0, half: [0.12, 1.1, 0.12], col: [], geo: (b) => {
  const c = pick([C.kor, C.zehir, C.lanet], v);
  b.box(0.22, 2.2, 0.22, C.ink, 0, 1.1, 0, { r: 0.05, mat: 'gloss' });
  b.box(0.42, 0.1, 0.42, C.coal, 0, 0.05, 0);
  for (let i = 0; i < 6; i++) b.ball(0.055, c, 0, 0.35 + i * 0.32, 0.1, { mat: 'glow' });
  b.ball(0.13, C.steel, 0, 2.28, 0, { mat: 'metal' });
  b.ball(0.06, c, 0, 2.3, 0.1, { mat: 'glow' });
} });
K.buz_parca = (v) => ({ mass: 1.2, half: [0.1, 0.1, 0.1], snd: 'glass', col: [ball(0.09)], geo: (b) => {
  b.rock(0.12, '#d6f4ff', 0, 0, 0, { d: 0, seed: v + 1, k: 0.35, s: [1, 1.4, 0.8], mat: 'ice' });
} });
K.dondurucu = () => ({ mass: 0, half: [0.3, 0.3, 0.6], col: [], geo: (b) => {
  b.cyl(0.28, 0.28, 0.8, C.buz, 0, 0, -0.35, { rx: PI / 2, mat: 'gloss' });
  b.cyl(0.2, 0.33, 0.35, C.white, 0, 0, 0.2, { rx: -PI / 2, open: false, mat: 'gloss' });
  b.cyl(0.29, 0.29, 0.01, '#0d3a52', 0, 0, 0.38, { rx: PI / 2 });
  for (const z of [-0.6, -0.3]) b.tor(0.29, 0.03, C.ink, 0, 0, z);
  b.eyes(0, 0.27, 0.0, 1.0, { angry: 1 });
  b.tube([[0, -0.1, -0.7], [0, -0.3, -1.0], [0, 0.3, -1.5], [0, 1.2, -1.8]], 0.05, C.ink);
} });
K.cekic = (v) => ({ mass: 5, half: [0.1, 0.32, 0.16], snd: 'glass', col: [box(0.07, 0.07, 0.15, 0, 0.26, 0), cyl(0.28, 0.025, 0, -0.02, 0)], geo: (b) => {
  b.cyl(0.025, 0.03, 0.6, C.wood, 0, -0.02, 0);
  b.cyl(0.075, 0.075, 0.3, pick([C.kor, C.gold], v), 0, 0.27, 0, { rx: PI / 2, mat: 'gloss' });
  for (const s of [-1, 1]) b.tor(0.075, 0.014, C.cream, 0, 0.27, s * 0.13, {});
} });
const PLANT = [['#7a35b8', '#b45cff', C.zehir], ['#2c8f5a', '#52d38c', C.kor], ['#c2355f', '#ff7a9c', C.buz]];
K.bitki_ust = (v) => ({ mass: 0, half: [0.75, 0.4, 0.75], snd: 'squish', col: [], geo: (b) => { // menteşe z=-0.7'de; ağız +Z
  const [d, l, sp] = pick(PLANT, v);
  b.ball(0.8, d, 0, 0, 0, { t1: PI / 2, top: l, s: [1, 0.72, 1], seg: 26, mat: 'gloss' });
  b.cyl(0.79, 0.79, 0.02, '#4a0f22', 0, 0.0, 0, { seg: 26 });
  b.tor(0.77, 0.075, l, 0, 0.01, 0, { rx: PI / 2, mat: 'gloss', seg: 30 });
  for (let i = 0; i < 13; i++) {
    const a = -1.9 + i * 0.317;
    b.cone(0.075, 0.26 + (i % 3) * 0.06, C.cream, Math.sin(a) * 0.69, -0.12, Math.cos(a) * 0.69, { rx: PI, seg: 8 });
  }
  for (const [x, y, z, r] of [[0.35, 0.42, -0.25, 0.13], [-0.42, 0.36, -0.2, 0.16], [0.1, 0.55, -0.4, 0.1], [0.55, 0.2, 0.1, 0.09], [-0.2, 0.5, 0.15, 0.08]]) b.ball(r, sp, x, y, z, { s: [1, 0.5, 1] });
  b.tube([[0, 0.45, 0.1], [0, 0.75, 0.2], [0, 0.95, 0.4]], 0.05, l, { ts: 8 });
  b.ball(0.2, C.cream, 0, 1.02, 0.5, { mat: 'gloss' });
  b.ball(0.12, sp, 0, 1.04, 0.62, { mat: 'gloss', s: [1, 1, 0.7] });
  b.ball(0.06, C.ink, 0, 1.04, 0.7, { mat: 'gloss', s: [0.6, 1.3, 0.5] });
  b.box(0.36, 0.07, 0.2, d, 0, 1.17, 0.56, { rx: 0.35, r: 0.03 });
} });
K.bitki_alt = (v) => ({ mass: 0, half: [0.75, 0.35, 0.75], snd: 'squish', col: [], geo: (b) => {
  const [d, l] = pick(PLANT, v);
  b.ball(0.78, d, 0, 0, 0, { t0: PI / 2, t1: PI / 2, s: [1, 0.6, 1], seg: 26, mat: 'gloss' });
  b.cyl(0.76, 0.76, 0.02, '#6d1430', 0, 0, 0, { seg: 26 });
  b.tor(0.75, 0.075, l, 0, 0, 0, { rx: PI / 2, mat: 'gloss', seg: 30 });
  for (let i = 0; i < 12; i++) {
    const a = -1.75 + i * 0.317;
    b.cone(0.07, 0.22 + (i % 2) * 0.07, C.cream, Math.sin(a) * 0.67, 0.11, Math.cos(a) * 0.67, { seg: 8 });
  }
  b.box(0.42, 0.09, 0.95, C.pink, 0, 0.06, 0.2, { r: 0.045, rx: 0.06, mat: 'gloss' });
} });
K.bitki_sap = (v) => ({ mass: 0, half: [0.2, 0.7, 0.2], col: [], geo: (b) => {
  const [, , sp] = pick(PLANT, v);
  b.cyl(0.15, 0.2, 1, C.leaf, 0, 0.5, 0, { top: '#79c94f' });
  for (let i = 0; i < 4; i++) b.cone(0.03, 0.12, sp, Math.sin(i * 2.1) * 0.18, 0.2 + i * 0.2, Math.cos(i * 2.1) * 0.18, { rx: Math.cos(i * 2.1) * 1.4, rz: -Math.sin(i * 2.1) * 1.4, seg: 7 });
} });
K.bitki_yaprak = () => ({ mass: 0, half: [0.4, 0.05, 0.8], col: [], geo: (b) => {
  b.ball(0.5, C.leaf, 0, 0.12, 0.62, { s: [0.62, 0.1, 1.2], top: '#7ed957', rx: -0.35 });
  b.tube([[0, 0, 0], [0, 0.1, 0.5], [0, 0.33, 1.1]], 0.025, '#2d6e29', { ts: 8 });
} });
K.toprak = () => ({ mass: 0, half: [0.8, 0.1, 0.8], col: [], geo: (b) => {
  for (let i = 0; i < 14; i++) {
    const a = i * 0.449, r = 0.55 + (i % 3) * 0.14;
    b.rock(0.15 + (i % 4) * 0.04, i % 2 ? '#5b4030' : '#48321f', Math.sin(a) * r, 0.03, Math.cos(a) * r, { seed: i * 1.7 });
  }
  b.cyl(0.62, 0.62, 0.012, '#1d130c', 0, 0.008, 0, { seg: 22 });
} });
K.kaktus = (v) => ({ mass: 2.2, half: [0.17, 0.26, 0.12], snd: 'thud', col: [cyl(0.2, 0.09)], geo: (b) => {
  const c = pick(['#3e9b4a', '#58a832', '#2b8a6b'], v);
  b.ball(0.1, c, 0, 0.02, 0, { s: [1, 2.3, 1] });
  if (v % 3 !== 1) {
    b.tube([[0.06, -0.02, 0], [0.16, 0, 0], [0.18, 0.13, 0]], 0.045, c, { ts: 10 });
    b.ball(0.046, c, 0.18, 0.13, 0);
  }
  if (v % 3 !== 2) {
    b.tube([[-0.06, 0.04, 0], [-0.15, 0.06, 0], [-0.16, 0.17, 0]], 0.04, c, { ts: 10 });
    b.ball(0.041, c, -0.16, 0.17, 0);
  }
  b.ball(0.06, C.pink, 0, 0.26, 0, { s: [1, 0.6, 1] });
  b.ball(0.03, C.gold, 0, 0.29, 0);
  for (let i = 0; i < 22; i++) {
    const a = i * 2.4, y = -0.18 + i * 0.017;
    b.cone(0.008, 0.06, C.cream, Math.sin(a) * 0.105, y, Math.cos(a) * 0.105, { rx: Math.cos(a) * 1.5, rz: -Math.sin(a) * 1.5, seg: 4 });
  }
} });
K.saksi_top = (v) => ({ mass: 0, half: [0.4, 0.4, 0.5], col: [], geo: (b) => {
  b.cyl(0.4, 0.28, 0.5, '#c8693f', 0, 0, 0, { seg: 20 });
  b.tor(0.4, 0.05, '#dd7f52', 0, 0.25, 0, { rx: PI / 2 });
  b.cyl(0.36, 0.36, 0.02, C.ink, 0, 0.26, 0);
  b.eyes(0, 0.0, 0.34, 1.1);
} });
K.avize = (v) => ({ mass: 90, half: [0.8, 0.45, 0.8], snd: 'glass', col: [cyl(0.05, 0.72, 0, -0.12, 0), cyl(0.3, 0.1, 0, 0.15, 0), ball(0.2, 0, -0.35, 0)], geo: (b) => {
  const c = pick([C.gold, C.steel, '#c98bff'], v);
  b.lathe([[0, -0.3], [0.1, -0.26], [0.16, -0.12], [0.07, 0.0], [0.05, 0.2], [0.11, 0.32], [0.04, 0.42], [0, 0.45]], c, 0, 0, 0, { mat: 'metal' });
  b.tor(0.68, 0.035, c, 0, -0.1, 0, { rx: PI / 2, mat: 'metal', seg: 36 });
  b.tor(0.38, 0.03, c, 0, 0.14, 0, { rx: PI / 2, mat: 'metal', seg: 28 });
  for (let i = 0; i < 8; i++) {
    const a = i * PI / 4, x = Math.sin(a), z = Math.cos(a);
    b.tube([[x * 0.08, -0.05, z * 0.08], [x * 0.4, -0.22, z * 0.4], [x * 0.68, -0.08, z * 0.68]], 0.018, c, { ts: 8, sr: 5, mat: 'metal' });
    b.cyl(0.03, 0.03, 0.14, C.cream, x * 0.68, 0.0, z * 0.68, { seg: 8 });
    b.ball(0.04, '#ffe9a0', x * 0.68, 0.11, z * 0.68, { s: [1, 1.6, 1], mat: 'glow', seg: 8, segV: 6 });
    b.rock(0.05, '#d9f6ff', x * 0.68, -0.22, z * 0.68, { d: 0, k: 0, s: [0.7, 1.6, 0.7], mat: 'glass' });
    b.rock(0.045, '#d9f6ff', x * 0.38, 0.03, z * 0.38, { d: 0, k: 0, s: [0.7, 1.6, 0.7], mat: 'glass' });
  }
  b.rock(0.13, '#bfeaff', 0, -0.4, 0, { d: 1, k: 0, s: [0.9, 1.2, 0.9], mat: 'glass' });
} });
K.tuvalet = (v) => ({ mass: 0, half: [0.35, 0.4, 0.45], snd: 'thud', col: [box(0.3, 0.2, 0.34, 0, 0.2, 0.05), box(0.32, 0.36, 0.12, 0, 0.5, -0.42)], geo: (b) => {
  const c = pick([C.white, '#ffd9ec', '#cdeffb'], v);
  b.lathe([[0, 0], [0.22, 0], [0.18, 0.12], [0.2, 0.22], [0.34, 0.38], [0.36, 0.42], [0.27, 0.42], [0.2, 0.3], [0, 0.26]], c, 0, 0, 0.08, { mat: 'gloss', s: [0.92, 1, 1.15], seg: 26 });
  b.cyl(0.24, 0.24, 0.01, C.buz, 0, 0.34, 0.08, { s: [0.92, 1, 1.15], mat: 'glow' });
  b.box(0.66, 0.46, 0.22, c, 0, 0.62, -0.42, { r: 0.06, mat: 'gloss' });
  b.box(0.7, 0.06, 0.26, c, 0, 0.87, -0.42, { r: 0.025, mat: 'gloss' });
  b.box(0.12, 0.03, 0.05, C.gold, 0.2, 0.7, -0.29, { mat: 'metal' });
  b.ball(0.33, C.woodD, 0, 0.72, -0.24, { s: [0.95, 1.1, 0.09], mat: 'gloss' });
} });
K.su = () => ({ mass: 0, half: [0.3, 0.5, 0.3], col: [], geo: (b) => {
  b.lathe([[0.2, 0], [0.26, 0.2], [0.22, 0.45], [0.27, 0.7], [0.24, 0.9], [0.42, 1], [0, 1.03]], '#8fe0ff', 0, 0, 0, { mat: 'water', top: '#e9fbff', seg: 18 });
} });
K.araba = (v) => ({ mass: 34, half: [0.34, 0.45, 0.5], snd: 'crunch', col: [box(0.3, 0.24, 0.42, 0, 0.12, 0), box(0.26, 0.06, 0.4, 0, -0.32, 0)], geo: (b) => {
  const c = pick([C.kor, C.buz, C.gold, C.lanet, C.zehir], v), m = { mat: 'metal' };
  for (const y of [-0.1, 0.1, 0.34]) {
    const k = 1 + (y + 0.1) * 0.35;
    for (const s of [-1, 1]) {
      b.box(0.025, 0.03, 0.8 * k, C.steel, s * 0.28 * k, y, 0, m);
      b.box(0.56 * k, 0.03, 0.025, C.steel, 0, y, s * 0.4 * k, m);
    }
  }
  for (let i = 0; i < 6; i++) {
    const z = -0.38 + i * 0.152;
    for (const s of [-1, 1]) b.box(0.016, 0.46, 0.016, C.steel, s * 0.305, 0.12, z * 1.08, { ...m, rz: -s * 0.09, r: 0 });
  }
  for (let i = 0; i < 4; i++) for (const s of [-1, 1]) b.box(0.016, 0.46, 0.016, C.steel, -0.2 + i * 0.134, 0.12, s * 0.425, { ...m, rx: s * 0.1, r: 0 });
  b.box(0.56, 0.02, 0.8, C.steelD, 0, -0.12, 0, m);
  for (const s of [-1, 1]) {
    b.box(0.03, 0.03, 0.86, C.steelD, s * 0.24, -0.32, 0, m);
    b.box(0.03, 0.24, 0.03, C.steelD, s * 0.24, -0.22, -0.32, m);
    for (const z of [-0.36, 0.36]) { b.cyl(0.06, 0.06, 0.05, C.ink, s * 0.24, -0.39, z, { rz: PI / 2, seg: 12 }); }
  }
  b.box(0.66, 0.06, 0.06, c, 0, 0.44, -0.5, { mat: 'gloss' });
  b.box(0.6, 0.2, 0.04, c, 0, 0.2, 0.47, { mat: 'gloss', r: 0.02 });
  b.eyes(0, 0.36, 0.5, 1.15);
  for (let i = 0; i < 6; i++) b.cone(0.035, 0.08, C.white, -0.2 + i * 0.08, 0.1, 0.5, { rx: PI, seg: 4 });
} });
K.karadelik = () => ({ mass: 0, half: [0.4, 0.4, 0.4], col: [], geo: (b) => {
  b.rock(0.42, '#020104', 0, 0, 0, { d: 3, k: 0, mat: 'glow' });
  for (const [R, r, c, s] of [[0.47, 0.02, '#ffffff', 1], [0.62, 0.05, C.gold, 0.25], [0.78, 0.06, C.kor, 0.2], [0.98, 0.05, C.lanet, 0.18], [1.18, 0.03, '#5a2a9a', 0.15]]) b.tor(R, r, c, 0, 0, 0, { rx: PI / 2, s: s === 1 ? 1 : [1, 1, s], mat: 'glow', seg: 44, sr: 6 });
} });
K.kukla_carpi = () => ({ mass: 0, half: [0.8, 0.05, 0.5], col: [], geo: (b) => {
  b.box(1.7, 0.09, 0.14, C.wood, 0, 0, 0, { r: 0.03 });
  b.box(0.14, 0.09, 1.2, C.woodD, 0, 0.05, 0, { r: 0.03 });
  for (const [x, z] of [[-0.8, 0], [0.8, 0], [0, 0.55], [0, -0.55]]) b.ball(0.05, C.gold, x, -0.05, z, { mat: 'metal' });
  b.box(0.36, 0.42, 0.3, C.cream, 0, 0.32, 0, { r: 0.12 });
  for (let i = 0; i < 4; i++) b.box(0.075, 0.14, 0.3, C.cream, -0.13 + i * 0.087, 0.09, 0.08, { r: 0.035 });
  b.cyl(0.2, 0.26, 0.5, C.lanet, 0, 0.75, 0);
} });
K.pasta = (v) => ({ mass: 22, half: [0.42, 0.4, 0.42], snd: 'squish', col: [cyl(0.3, 0.42, 0, -0.05, 0)], geo: (b) => {
  const [a, t] = pick([[C.pink, C.white], ['#7a4a2b', C.pink], [C.buz, C.white]], v);
  b.cyl(0.44, 0.44, 0.34, a, 0, -0.18, 0, { seg: 26 });
  b.cyl(0.3, 0.3, 0.26, t, 0, 0.12, 0, { seg: 22 });
  for (let i = 0; i < 12; i++) b.ball(0.06, t, Math.sin(i * 0.5236) * 0.42, 0.0, Math.cos(i * 0.5236) * 0.42, { seg: 8, segV: 6 });
  for (let i = 0; i < 8; i++) {
    b.ball(0.05, a, Math.sin(i * 0.785) * 0.28, 0.26, Math.cos(i * 0.785) * 0.28, { seg: 8, segV: 6 });
    b.box(0.05, 0.03, 0.03, pick([C.kor, C.zehir, C.gold, C.lanet], i), Math.sin(i * 0.785 + 0.3) * 0.445, -0.2 + (i % 3) * 0.08, Math.cos(i * 0.785 + 0.3) * 0.445, { ry: i, r: 0.01 });
  }
  b.cyl(0.05, 0.05, 0.28, C.red, 0, 0.38, 0, { mat: 'gloss', seg: 10 });
  b.tube([[0, 0.5, 0], [0.03, 0.57, 0.02], [0.0, 0.64, 0.04]], 0.01, C.ink, { ts: 6, sr: 4 });
  b.cyl(0.6, 0.55, 0.03, C.steel, 0, -0.36, 0, { mat: 'metal', seg: 26 });
  b.eyes(0, -0.13, 0.42, 1.0, { angry: -0.8 });
} });
K.ordek = (v) => ({ mass: 120, half: [0.68, 0.72, 0.85], snd: 'bounce', col: [ball(0.62, 0, -0.12, -0.05), ball(0.4, 0, 0.48, 0.25)], geo: (b) => {
  const c = pick([C.gold, C.pink, C.buz], v);
  b.ball(0.68, c, 0, -0.14, -0.08, { s: [1, 0.8, 1.16], mat: 'gloss', seg: 26, segV: 18 });
  b.ball(0.42, c, 0, 0.48, 0.28, { mat: 'gloss', seg: 24, segV: 16 });
  b.cone(0.26, 0.5, c, 0, 0.12, -0.78, { rx: -0.9, mat: 'gloss' });
  for (const s of [-1, 1]) b.ball(0.36, c, s * 0.58, -0.05, -0.12, { s: [0.36, 0.65, 1.15], rz: s * 0.25, mat: 'gloss' });
  b.ball(0.2, C.kor, 0, 0.4, 0.68, { s: [1.15, 0.38, 1.15], mat: 'gloss' });
  b.ball(0.17, '#c93b1a', 0, 0.35, 0.66, { s: [1.05, 0.3, 1.05], mat: 'gloss' });
  b.eyes(0, 0.6, 0.6, 1.1, { gap: 0.17, angry: 0.9 });
} });
K.cukur = () => ({ mass: 0, half: [0.7, 0.01, 0.7], col: [], geo: (b) => {
  b.cyl(0.72, 0.72, 0.006, '#050308', 0, 0.007, 0, { seg: 34, mat: 'hole' });
  b.tor(0.73, 0.035, C.lanet, 0, 0.012, 0, { rx: PI / 2, s: [1, 1, 0.4], mat: 'glow', seg: 44 });
  b.tor(0.8, 0.02, '#6d2aa8', 0, 0.01, 0, { rx: PI / 2, s: [1, 1, 0.4], mat: 'glow', seg: 44 });
} });
K.buzdolabi = (v) => ({ mass: 95, half: [0.38, 0.75, 0.36], snd: 'crunch', col: [box(0.37, 0.74, 0.35)], geo: (b) => {
  const c = pick(['#bfe9df', C.cream, C.pink], v);
  b.box(0.76, 1.5, 0.7, c, 0, 0, 0, { r: 0.1, mat: 'gloss' });
  b.box(0.74, 0.02, 0.02, C.steelD, 0, 0.28, 0.35, { r: 0 });
  b.box(0.04, 0.3, 0.05, C.steel, -0.28, 0.5, 0.37, { mat: 'metal' });
  b.box(0.04, 0.4, 0.05, C.steel, -0.28, -0.02, 0.37, { mat: 'metal' });
  b.box(0.12, 0.16, 0.02, C.gold, 0.12, 0.05, 0.36, { rz: 0.2 });
  b.ball(0.03, C.kor, 0.12, 0.12, 0.37);
} });
K.kanepe = (v) => ({ mass: 60, half: [0.85, 0.36, 0.4], snd: 'thud', col: [box(0.84, 0.18, 0.4, 0, -0.14, 0), box(0.84, 0.3, 0.12, 0, 0.1, -0.28)], geo: (b) => {
  const c = pick([C.lanet, C.teal, '#c96a3a'], v);
  b.box(1.7, 0.32, 0.8, c, 0, -0.14, 0, { r: 0.1 });
  b.box(1.7, 0.62, 0.26, c, 0, 0.1, -0.27, { r: 0.12 });
  for (const s of [-1, 1]) {
    b.box(0.24, 0.5, 0.8, c, s * 0.76, 0.0, 0, { r: 0.11 });
    b.box(0.62, 0.16, 0.56, C.cream, s * 0.32, 0.06, 0.08, { r: 0.07 });
    b.cyl(0.04, 0.03, 0.1, C.woodD, s * 0.7, -0.33, 0.3);
  }
} });
K.camasir = () => ({ mass: 85, half: [0.36, 0.42, 0.36], snd: 'crunch', col: [box(0.35, 0.41, 0.35)], geo: (b) => {
  b.box(0.72, 0.84, 0.7, C.white, 0, 0, 0, { r: 0.06, mat: 'gloss' });
  b.tor(0.23, 0.04, C.steel, 0, -0.05, 0.35, { mat: 'metal' });
  b.ball(0.22, '#27435a', 0, -0.05, 0.33, { s: [1, 1, 0.3], mat: 'gloss' });
  b.box(0.64, 0.12, 0.02, C.coal, 0, 0.32, 0.355, { r: 0.01 });
  b.cyl(0.035, 0.035, 0.04, C.kor, 0.2, 0.32, 0.37, { rx: PI / 2 });
} });
K.televizyon = () => ({ mass: 28, half: [0.4, 0.32, 0.3], snd: 'glass', col: [box(0.4, 0.3, 0.28)], geo: (b) => {
  b.box(0.8, 0.6, 0.5, C.wood, 0, 0, 0, { r: 0.07, mat: 'gloss' });
  b.box(0.52, 0.42, 0.04, C.buz, -0.09, 0.0, 0.25, { r: 0.06, mat: 'glow' });
  b.eyes(-0.09, 0.03, 0.27, 0.8, { angry: -0.6 });
  for (const y of [0.12, -0.02]) b.cyl(0.035, 0.035, 0.05, C.gold, 0.28, y, 0.26, { rx: PI / 2 });
  for (const s of [-1, 1]) b.tube([[0, 0.3, 0], [s * 0.12, 0.45, 0], [s * 0.25, 0.62, 0]], 0.012, C.steel, { ts: 5, sr: 4, mat: 'metal' });
} });
K.kuvet = () => ({ mass: 80, half: [0.42, 0.3, 0.8], snd: 'thud', col: [box(0.4, 0.06, 0.76, 0, -0.18, 0), box(0.05, 0.24, 0.76, 0.36, 0, 0), box(0.05, 0.24, 0.76, -0.36, 0, 0), box(0.4, 0.24, 0.05, 0, 0, 0.72), box(0.4, 0.24, 0.05, 0, 0, -0.72)], geo: (b) => {
  b.lathe([[0, -0.24], [0.36, -0.22], [0.42, 0.0], [0.45, 0.24], [0.49, 0.27], [0.45, 0.29], [0.4, 0.2], [0.35, -0.14], [0, -0.17]], C.white, 0, 0, 0, { s: [0.88, 1, 1.72], mat: 'gloss', seg: 28 });
  for (const [x, z] of [[0.25, 0.5], [-0.25, 0.5], [0.25, -0.5], [-0.25, -0.5]]) b.ball(0.07, C.gold, x, -0.26, z, { mat: 'metal' });
  b.cyl(0.02, 0.02, 0.22, C.gold, 0, 0.36, -0.7, { mat: 'metal' });
} });
K.sandalye = (v) => ({ mass: 5, half: [0.22, 0.42, 0.22], snd: 'thud', col: [box(0.2, 0.03, 0.2), box(0.2, 0.2, 0.025, 0, 0.22, -0.18), box(0.18, 0.2, 0.18, 0, -0.21, 0)], geo: (b) => {
  const c = pick([C.kor, C.buz, C.gold], v);
  b.box(0.42, 0.05, 0.42, c, 0, 0, 0, { r: 0.02 });
  b.box(0.4, 0.16, 0.035, c, 0, 0.32, -0.19);
  for (const s of [-1, 1]) {
    b.box(0.035, 0.42, 0.035, C.woodD, s * 0.17, 0.2, -0.19);
    for (const z of [-0.17, 0.17]) b.box(0.035, 0.42, 0.035, C.woodD, s * 0.17, -0.22, z);
  }
} });
K.fici = () => ({ mass: 14, half: [0.26, 0.36, 0.26], snd: 'thud', col: [cyl(0.36, 0.26)], geo: (b) => {
  b.lathe([[0, -0.36], [0.22, -0.36], [0.28, 0], [0.22, 0.36], [0, 0.36]], C.wood, 0, 0, 0, { seg: 14 });
  for (const y of [-0.22, 0.22]) b.tor(0.262, 0.018, C.steelD, 0, y, 0, { rx: PI / 2, mat: 'metal' });
} });
// ---- zincirleme kaza eşyaları ----
K.saksi = (v) => ({ mass: 9, half: [0.16, 0.2, 0.16], snd: 'crack', col: [cyl(0.13, 0.14, 0, -0.06, 0)], geo: (b) => {
  b.cyl(0.16, 0.11, 0.24, '#c8693f', 0, -0.07, 0, { seg: 14 });
  b.tor(0.155, 0.025, '#dd7f52', 0, 0.05, 0, { rx: PI / 2 });
  b.cyl(0.14, 0.14, 0.02, '#3a2417', 0, 0.05, 0);
  for (let i = 0; i < 5; i++) b.ball(0.06, pick([C.kor, C.gold, C.lanet], v), Math.sin(i * 1.257) * 0.07, 0.24, Math.cos(i * 1.257) * 0.07, { s: [1, 0.5, 1], seg: 8, segV: 6 });
  b.ball(0.04, C.ink, 0, 0.26, 0);
  b.cyl(0.015, 0.015, 0.2, C.leaf, 0, 0.14, 0, { seg: 6 });
} });
K.tava = () => ({ mass: 0, half: [0.28, 0.05, 0.28], snd: 'bell', col: [cyl(0.035, 0.27)], geo: (b) => {
  b.lathe([[0, -0.03], [0.22, -0.03], [0.29, 0.05], [0.27, 0.055], [0.2, -0.005], [0, -0.005]], C.coal, 0, 0, 0, { mat: 'metal', seg: 26 });
  b.box(0.06, 0.035, 0.55, C.wood, 0, 0.03, -0.54, { r: 0.015 });
  b.tor(0.03, 0.01, C.steel, 0, 0.03, -0.84, { rx: PI / 2, mat: 'metal' });
} });
K.muz = () => ({ mass: 0.3, half: [0.15, 0.05, 0.15], snd: 'squish', col: [box(0.1, 0.02, 0.1)], geo: (b) => {
  for (let i = 0; i < 4; i++) {
    const a = i * PI / 2 + 0.4, x = Math.sin(a), z = Math.cos(a);
    b.tube([[0, 0.09, 0], [x * 0.07, 0.09, z * 0.07], [x * 0.16, 0.0, z * 0.16], [x * 0.23, -0.005, z * 0.23]], 0.022, i % 2 ? C.gold : '#ffdf70', { ts: 8, sr: 5 });
  }
  b.cyl(0.015, 0.03, 0.09, C.woodD, 0, 0.13, 0, { seg: 6 });
} });
K.bomba = () => ({ mass: 6, half: [0.2, 0.2, 0.2], snd: 'thud', col: [ball(0.19)], geo: (b) => {
  b.ball(0.2, C.ink, 0, 0, 0, { mat: 'gloss', seg: 22, segV: 16 });
  b.cyl(0.07, 0.08, 0.08, C.steelD, 0, 0.2, 0, { mat: 'metal' });
  b.tube([[0, 0.23, 0], [0.03, 0.32, 0.02], [0.09, 0.36, 0]], 0.012, C.cream, { ts: 6, sr: 5 });
  b.eyes(0, 0.03, 0.18, 0.75);
} });
K.oyuncak = (v) => ({ mass: 16, half: [0.2, 0.16, 0.3], snd: 'thud', col: [box(0.18, 0.12, 0.29)], geo: (b) => {
  const c = pick([C.kor, C.zehir, C.buz], v);
  b.box(0.36, 0.14, 0.6, c, 0, -0.02, 0, { r: 0.06, mat: 'gloss' });
  b.box(0.3, 0.14, 0.28, C.cream, 0, 0.1, -0.05, { r: 0.05, mat: 'gloss' });
  for (const s of [-1, 1]) for (const z of [-0.18, 0.18]) b.cyl(0.08, 0.08, 0.06, C.ink, s * 0.18, -0.08, z, { rz: PI / 2 });
  b.tor(0.06, 0.018, C.gold, 0, 0.18, -0.32, { mat: 'metal' });
  b.cyl(0.015, 0.015, 0.1, C.gold, 0, 0.12, -0.32, { mat: 'metal' });
  b.eyes(0, 0.12, 0.1, 0.6);
} });
K.ors = () => ({ mass: 95, half: [0.22, 0.2, 0.36], snd: 'bell', col: [box(0.13, 0.08, 0.34, 0, 0.1, 0), box(0.13, 0.1, 0.2, 0, -0.08, 0)], geo: (b) => {
  b.box(0.26, 0.15, 0.5, C.coal, 0, 0.12, -0.06, { r: 0.03, mat: 'metal' });
  b.cone(0.11, 0.3, C.coal, 0, 0.13, 0.32, { rx: PI / 2, mat: 'metal' });
  b.box(0.16, 0.14, 0.24, C.coal, 0, -0.02, -0.04, { mat: 'metal' });
  b.box(0.32, 0.1, 0.44, C.steelD, 0, -0.14, -0.04, { r: 0.03, mat: 'metal' });
} });

export const PROP_KINDS = Object.keys(K);

export function propSpec(kind, variant = 0) {
  variant = K[kind]?.length ? ((Math.round(variant) % 12) + 12) % 12 : 0; // çeşitler 2, 3, 4 ve 6'lı döner: 12 hepsini kapsar
  const key = kind + ':' + variant; let s = specCache.get(key);
  if (!s) { if (!K[kind]) throw new Error('bilinmeyen eşya: ' + kind); s = K[kind](variant); s.key = key; specCache.set(key, s); }
  return s;
}
// Bir örnek: { object, spec, size, nodes:{ad:[Group]} }
export function makeProp(kind, { variant = 0, size = 1 } = {}) {
  const spec = propSpec(kind, variant), object = instance(spec.key, spec.geo), nodes = {};
  object.scale.setScalar(size);
  if (spec.nodes) for (const [name, fn] of Object.entries(spec.nodes)) {
    const at = name === 'teker' ? spec.wheels.map(([x, z]) => [x, spec.wheelY, z]) : [[0, 0, 0]];
    nodes[name] = at.map((p) => { const g = instance(spec.key + '/' + name, fn); g.position.set(...p); object.add(g); return g; });
  }
  return { object, spec, size, nodes };
}
// Eşyanın çarpışma tanımlarını Rapier'e çevirir
export function colliderDescs(R, spec, size) {
  const out = [];
  for (const c of spec.col) {
    let d;
    if (c.t === 'box') {
      const h = c.h.map((x) => x * size), r = Math.min(0.02, ...h.map((x) => x * 0.4));
      d = R.ColliderDesc.roundCuboid(h[0] - r, h[1] - r, h[2] - r, r);
    }
    else if (c.t === 'ball') d = R.ColliderDesc.ball(c.r * size); else d = R.ColliderDesc.cylinder(c.hh * size, c.rad * size);
    d.setTranslation(c.p[0] * size, c.p[1] * size, c.p[2] * size);
    if (c.r && Array.isArray(c.r)) d.setRotation(new Quaternion().setFromEuler(new Euler(...c.r)));
    out.push({ d, vol: c.t === 'box' ? c.h[0] * c.h[1] * c.h[2] * 8 : c.t === 'ball' ? 4.19 * c.r ** 3 : 6.28 * c.hh * c.rad ** 2 });
  }
  const V = out.reduce((a, o) => a + o.vol, 0) || 1;
  return out.map((o) => ({ desc: o.d, share: o.vol / V }));
}
