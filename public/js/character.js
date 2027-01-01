// SON KART - karakterler: tıknaz, koca kafalı kuklalar. Her şey burada kodla üretilir, dış varlık yoktur.
// Her parça TEK bir Mesh'tir (tepe rengi + ortak malzeme), group'un doğrudan çocuğudur ve orijini parça merkezidir.
// setAvatar parça nesnelerini DEĞİŞTİRMEZ, yalnızca geometri/renk yazar; dışarıda tutulan referanslar geçerli kalır.
//
// Sözleşmeye ek (isteğe bağlı) üyeler: update(dt) göz kırpma/pervane, setLook(x,y) bakış yönü (-1..1),
// ve fazladan ifadeler: 'laugh' | 'cry' | 'shock' | 'taunt'.
import {
  BufferAttribute, BufferGeometry, CanvasTexture, CatmullRomCurve3, Color, Group, LinearFilter, LinearMipmapLinearFilter,
  Matrix4, Mesh, MeshStandardMaterial, Object3D, Quaternion, SRGBColorSpace, Vector3, Euler,
} from 'three';
import { AVATAR_OPTIONS } from './defs.js';
import { PART_NAMES, SKELETON, makeTransforms, solvePose, restPose } from './skeleton.js';

// ---------------------------------------------------------------------------------------------
// Renk yuvaları: geometri bir kez üretilir, avatar değişince yalnızca tepe renkleri yeniden yazılır.
const SLOTS = ['skin', 'skinDark', 'shirt', 'shirtDark', 'shirtLight', 'pants', 'pantsDark', 'shoe', 'sole', 'glove',
  'gloveDark', 'belt', 'metal', 'accent', 'accentDark', 'hair', 'white', 'black', 'orange', 'gold', 'bone', 'flesh', 'fleshDark', 'nose', 'mint'];
const SLOT = Object.fromEntries(SLOTS.map((s, i) => [s, i]));

// ---------------------------------------------------------------------------------------------
// Küçük geometri atölyesi
const _m = new Matrix4(), _q = new Quaternion(), _e = new Euler(), _p = new Vector3(), _n = new Vector3(), _s = new Vector3(1, 1, 1);

// Telefonda kuklalar daha az üçgenle kurulur. İlk kukladan ÖNCE çağrılmalı (geometriler önbellekte tutulur).
let detail = 1;
export function setDetail(k) { if (k !== detail) { detail = k; cache.clear(); } }

class Builder {
  constructor() { this.pos = []; this.nor = []; this.slot = []; this.shade = []; this.idx = []; }

  _push(p, n, slot, shade) {
    this.pos.push(p.x, p.y, p.z); this.nor.push(n.x, n.y, n.z);
    this.slot.push(slot); this.shade.push(shade);
  }

  // (u,v) yüzeyi: fn(u,v,out) konum verir; normaller sonlu farkla bulunur.
  _surface(fn, nu, nv, slot, { at = [0, 0, 0], rot = [0, 0, 0], shade = null } = {}) {
    if (detail < 1) { nu = Math.min(nu, Math.max(5, Math.round(nu * detail))); nv = Math.min(nv, Math.max(3, Math.round(nv * detail))); }
    const base = this.pos.length / 3;
    const a = new Vector3(), b = new Vector3(), c = new Vector3(), d = new Vector3();
    _m.compose(_p.set(...at), _q.setFromEuler(_e.set(rot[0], rot[1], rot[2])), _s);
    const mat = _m.clone(), eps = 1e-3, id = SLOT[slot];
    for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) {
      const u = i / nu, v = j / nv;
      const p = fn(u, v, new Vector3());
      const v0 = Math.min(Math.max(v, 0.004), 0.996);
      fn(u + eps, v0, a); fn(u - eps, v0, b); fn(u, Math.min(1, v0 + eps), c); fn(u, Math.max(0, v0 - eps), d);
      const n = c.sub(d).cross(a.sub(b)).normalize();
      const sh = shade ? shade(p, n) : 1;
      this._push(p.applyMatrix4(mat), n.transformDirection(mat), id, sh);
    }
    for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) {
      const k = base + j * (nu + 1) + i, l = k + nu + 1;
      this.idx.push(k, l, k + 1, k + 1, l, l + 1);
    }
    return this;
  }

  // Yumuşak köşeli blok/damla: süper elipsoit. n=2 küre, n büyüdükçe kutulaşır.
  blob(slot, h, { n = 3, seg = 14, rings = 9, at, rot, shape = null, shade = null } = {}) {
    return this._surface((u, v, o) => {
      const th = u * Math.PI * 2, ph = v * Math.PI;
      const x = Math.sin(ph) * Math.cos(th), y = Math.cos(ph), z = -Math.sin(ph) * Math.sin(th);
      const k = Math.pow(Math.abs(x) ** n + Math.abs(y) ** n + Math.abs(z) ** n, -1 / n);
      o.set(x * k * h[0], y * k * h[1], z * k * h[2]);
      if (shape) shape(o, h);
      return o;
    }, seg, rings, slot, { at, rot, shade: shade || ((p) => 0.84 + 0.16 * Math.min(1, Math.max(0, p.y / h[1] * 0.5 + 0.5))) });
  }

  // Döndürme yüzeyi: profil [[yarıçap, y], ...] yukarıdan aşağıya; her dilim kendi normalini taşır (keskin kenar).
  lathe(slots, profile, { seg = 16, at, rot, wobble = null, shade = null } = {}) {
    for (let i = 0; i < profile.length - 1; i++) {
      const [r0, y0] = profile[i], [r1, y1] = profile[i + 1];
      this._surface((u, v, o) => {
        const th = u * Math.PI * 2, r = r0 + (r1 - r0) * v;
        o.set(Math.cos(th) * r, y0 + (y1 - y0) * v, -Math.sin(th) * r);
        if (wobble) wobble(o, th);
        return o;
      }, wobble && detail < 1 ? Math.round(28 / detail) : seg, 1, Array.isArray(slots) ? slots[i % slots.length] : slots, { at, rot, shade });
    }
    return this;
  }

  // Bir eğri boyunca incelen tüp (boynuz, bağcık, perçem)
  tube(slot, pts, radii, { seg = 8, at, rot, shade = null } = {}) {
    const curve = new CatmullRomCurve3(pts.map((p) => new Vector3(...p)), false, 'centripetal'), N = pts.length - 1;
    const up = new Vector3(0.13, 0.21, 1).normalize(), c = new Vector3(), t = new Vector3(), s = new Vector3(), w = new Vector3();
    return this._surface((u, v, o) => {
      const k = Math.min(1, Math.max(0, v)), x = Math.min(N - 1e-6, k * N), i = Math.floor(x), r = radii[i] + (radii[i + 1] - radii[i]) * (x - i);
      curve.getPoint(k, c); curve.getTangent(k, t);
      s.crossVectors(up, t).normalize(); w.crossVectors(t, s);
      const th = u * Math.PI * 2;
      return o.copy(c).addScaledVector(s, Math.cos(th) * r).addScaledVector(w, -Math.sin(th) * r);
    }, seg, N * 3, slot, { at, rot, shade });
  }

  done() {
    return {
      pos: new Float32Array(this.pos), nor: new Float32Array(this.nor), slot: new Uint8Array(this.slot),
      shade: new Float32Array(this.shade), idx: new Uint16Array(this.idx),
    };
  }
}

const cache = new Map();
const cached = (key, make) => { let g = cache.get(key); if (!g) cache.set(key, g = make()); return g; };

// Ortak dizileri paylaşan ama kendi GPU tamponları olan geometri (dispose başka karakteri bozmasın diye).
function toGeometry(src) {
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(src.pos, 3));
  g.setAttribute('normal', new BufferAttribute(src.nor, 3));
  g.setAttribute('color', new BufferAttribute(new Float32Array(src.slot.length * 3), 3));
  g.setIndex(new BufferAttribute(src.idx, 1));
  g.computeBoundingSphere();
  return g;
}
function paint(geometry, src, palette) {
  const c = geometry.attributes.color.array;
  for (let i = 0; i < src.slot.length; i++) {
    const p = palette[src.slot[i]], s = src.shade[i];
    c[i * 3] = p.r * s; c[i * 3 + 1] = p.g * s; c[i * 3 + 2] = p.b * s;
  }
  geometry.attributes.color.needsUpdate = true;
}

// ---------------------------------------------------------------------------------------------
// Parça geometrileri. Ölçüler SKELETON yarı ölçülerini esas alır; yalnızca süsler hafifçe taşar.
const H = (n) => { const h = SKELETON[n].half; return [h.x, h.y, h.z]; };

function pelvisGeo() {
  return cached('pelvis', () => new Builder()
    .blob('pants', [0.172, 0.105, 0.118], { n: 2.7, seg: 18, rings: 10 })
    .blob('belt', [0.176, 0.026, 0.124], { n: 3.2, seg: 18, rings: 6, at: [0, 0.074, 0] })
    .blob('gold', [0.036, 0.027, 0.012], { n: 4, seg: 10, rings: 6, at: [0, 0.074, 0.122] })
    .blob('belt', [0.018, 0.012, 0.008], { n: 4, seg: 8, rings: 5, at: [0, 0.074, 0.132] })
    .blob('pantsDark', [0.045, 0.03, 0.012], { n: 4, seg: 8, rings: 5, at: [-0.09, -0.01, -0.11], rot: [0, 0.25, 0] })
    .done());
}

// Gövde: gömlek rengine göre 7 farklı küçük tasarım
function chestGeo(design) {
  return cached('chest' + design, () => {
    const b = new Builder();
    const taper = (o, h) => { const k = 1 - 0.13 * Math.max(0, -o.y / h[1]) - 0.06 * Math.max(0, o.y / h[1]); o.x *= k; o.z *= 1 + 0.10 * Math.max(0, -o.y / h[1]); };
    b.blob('shirt', [0.214, 0.205, 0.134], { n: 2.9, seg: 22, rings: 14, shape: taper });
    // omuz yastıkları ve boyun
    for (const x of [1, -1]) b.blob('shirt', [0.075, 0.062, 0.078], { n: 2.3, seg: 12, rings: 8, at: [0.215 * x, 0.145, 0], rot: [0, 0, -0.25 * x] });
    b.blob('skinDark', [0.075, 0.06, 0.07], { n: 2.2, seg: 14, rings: 7, at: [0, 0.205, 0] });
    b.blob('shirtDark', [0.105, 0.024, 0.098], { n: 2.2, seg: 18, rings: 6, at: [0, 0.186, 0.004] });
    b.blob('shirtDark', [0.186, 0.02, 0.138], { n: 3, seg: 20, rings: 6, at: [0, -0.182, 0] });
    if (design === 0) { // kapüşon + kanguru cebi
      b.blob('shirtDark', [0.10, 0.045, 0.014], { n: 4, seg: 12, rings: 6, at: [0, -0.095, 0.134] });
      b.blob('shirtDark', [0.12, 0.055, 0.05], { n: 2.3, seg: 14, rings: 8, at: [0, 0.165, -0.105] });
      for (const x of [1, -1]) b.tube('white', [[0.035 * x, 0.155, 0.115], [0.04 * x, 0.10, 0.137], [0.036 * x, 0.045, 0.139]], [0.006, 0.006, 0.009], { seg: 6 });
    } else if (design === 1) { // düğmeler
      b.blob('shirtDark', [0.022, 0.155, 0.01], { n: 4, seg: 8, rings: 8, at: [0, -0.012, 0.131] });
      for (const y of [0.09, 0.02, -0.05, -0.12]) b.blob('white', [0.015, 0.015, 0.008], { n: 2.2, seg: 8, rings: 5, at: [0, y, 0.143] });
    } else if (design === 2) { // enine kalın şerit
      b.blob('white', [0.219, 0.040, 0.142], { n: 2.9, seg: 22, rings: 6, at: [0, 0.035, 0] });
      b.blob('shirtDark', [0.217, 0.020, 0.143], { n: 2.9, seg: 22, rings: 5, at: [0, -0.045, 0] });
    } else if (design === 3) { // askılar
      for (const x of [1, -1]) {
        b.tube('accent', [[0.075 * x, 0.17, -0.10], [0.085 * x, 0.207, 0], [0.085 * x, 0.12, 0.125], [0.08 * x, -0.02, 0.145], [0.075 * x, -0.16, 0.14]], [0.016, 0.016, 0.016, 0.016, 0.016], { seg: 6 });
        b.blob('gold', [0.02, 0.02, 0.009], { n: 3, seg: 8, rings: 5, at: [0.08 * x, 0.02, 0.158] });
      }
    } else if (design === 4) { // yıldırım amblemi
      b.blob('black', [0.066, 0.066, 0.009], { n: 2.2, seg: 16, rings: 6, at: [0, 0.03, 0.134] });
      b.blob('gold', [0.012, 0.034, 0.008], { n: 3, seg: 6, rings: 5, at: [0.012, 0.05, 0.143], rot: [0, 0, -0.45] });
      b.blob('gold', [0.012, 0.034, 0.008], { n: 3, seg: 6, rings: 5, at: [-0.012, 0.01, 0.143], rot: [0, 0, -0.45] });
      b.blob('gold', [0.026, 0.009, 0.008], { n: 3, seg: 6, rings: 5, at: [0, 0.03, 0.143], rot: [0, 0, 0.1] });
    } else if (design === 5) { // papyon + düğme
      for (const x of [1, -1]) b.blob('accent', [0.036, 0.028, 0.017], { n: 2.4, seg: 10, rings: 6, at: [0.037 * x, 0.145, 0.128], rot: [0, 0, 0.18 * x] });
      b.blob('accentDark', [0.013, 0.016, 0.016], { n: 2.6, seg: 8, rings: 5, at: [0, 0.145, 0.136] });
      for (const y of [0.05, -0.03, -0.11]) b.blob('black', [0.012, 0.012, 0.007], { n: 2.2, seg: 8, rings: 5, at: [0, y, 0.137] });
    } else { // fermuarlı mont + cep
      b.blob('metal', [0.007, 0.165, 0.008], { n: 4, seg: 6, rings: 8, at: [0, -0.008, 0.134] });
      b.blob('metal', [0.011, 0.018, 0.007], { n: 3, seg: 6, rings: 5, at: [0, 0.105, 0.143] });
      b.blob('accent', [0.045, 0.012, 0.008], { n: 4, seg: 8, rings: 5, at: [0.105, 0.05, 0.128], rot: [0, 0.2, 0.12] });
      b.blob('accent', [0.045, 0.012, 0.008], { n: 4, seg: 8, rings: 5, at: [-0.10, -0.09, 0.13], rot: [0, -0.15, -0.12] });
    }
    return b.done();
  });
}

function upperArmGeo() {
  return cached('upperArm', () => new Builder()
    .blob('skin', [0.047, 0.142, 0.047], { n: 2.8, seg: 12, rings: 10 })
    .blob('shirt', [0.066, 0.098, 0.066], { n: 2.6, seg: 14, rings: 9, at: [0, 0.052, 0], shape: (o, h) => { const k = 1 + 0.10 * Math.max(0, -o.y / h[1]); o.x *= k; o.z *= k; } })
    .blob('shirtDark', [0.070, 0.014, 0.070], { n: 2.6, seg: 14, rings: 5, at: [0, -0.035, 0] })
    .done());
}
function foreArmGeo(band) {
  return cached('foreArm' + band, () => {
    const b = new Builder().blob('skin', [0.048, 0.138, 0.048], { n: 2.7, seg: 12, rings: 10, shape: (o, h) => { const k = 1 + 0.12 * (o.y / h[1]); o.x *= k; o.z *= k; } });
    if (band) b.blob('accent', [0.052, 0.022, 0.052], { n: 3, seg: 14, rings: 6, at: [0, -0.07, 0] });
    return b.done();
  });
}
// Eldiven: avuç, üç tombul parmak, başparmak. s: +1 sol, -1 sağ. Avuç içi gövdeye bakar, başparmak öne.
function handGeo(s) {
  return cached('hand' + s, () => {
    const b = new Builder()
      .blob('gloveDark', [0.050, 0.018, 0.050], { n: 2.6, seg: 14, rings: 6, at: [0, 0.052, 0] })
      .blob('glove', [0.040, 0.045, 0.053], { n: 2.5, seg: 14, rings: 9, at: [0, 0.012, 0] })
      .blob('glove', [0.019, 0.033, 0.019], { n: 2.3, seg: 9, rings: 6, at: [-0.012 * s, 0.008, 0.058], rot: [-0.75, 0, 0] });
    for (let i = 0; i < 3; i++) b.blob('glove', [0.020, 0.034, 0.0195], { n: 2.3, seg: 9, rings: 6, at: [-0.006 * s, -0.040 + Math.abs(i - 1) * 0.004, (i - 1) * 0.034], rot: [(1 - i) * 0.12, 0, -0.22 * s] });
    for (let i = 0; i < 3; i++) b.blob('gloveDark', [0.006, 0.018, 0.005], { n: 3, seg: 6, rings: 4, at: [0.038 * s, 0.018, (i - 1) * 0.024] });
    return b.done();
  });
}
function thighGeo() {
  return cached('thigh', () => new Builder()
    .blob('pants', [0.082, 0.215, 0.084], { n: 2.8, seg: 14, rings: 11, shape: (o, h) => { const k = 1 + 0.07 * (o.y / h[1]); o.x *= k; o.z *= k; } })
    .done());
}
function shinGeo() {
  return cached('shin', () => new Builder()
    .blob('pants', [0.070, 0.175, 0.070], { n: 2.9, seg: 14, rings: 10, at: [0, 0.028, 0] })
    .blob('pantsDark', [0.077, 0.022, 0.077], { n: 2.8, seg: 14, rings: 6, at: [0, -0.118, 0] })
    .blob('white', [0.050, 0.050, 0.050], { n: 2.6, seg: 12, rings: 6, at: [0, -0.150, 0] })
    .done());
}
function footGeo() {
  return cached('foot', () => new Builder()
    .blob('sole', [0.072, 0.016, 0.136], { n: 3.2, seg: 16, rings: 6, at: [0, -0.034, 0] })
    .blob('shoe', [0.067, 0.045, 0.128], { n: 2.7, seg: 16, rings: 9, at: [0, -0.004, 0], shape: (o, h) => { if (o.y > 0) o.y *= 1 - 0.28 * Math.max(0, o.z / h[2]); } })
    .blob('sole', [0.060, 0.026, 0.040], { n: 2.4, seg: 12, rings: 6, at: [0, -0.012, 0.094] })
    .blob('shoe', [0.056, 0.030, 0.052], { n: 2.5, seg: 12, rings: 6, at: [0, 0.036, -0.050] })
    .blob('white', [0.040, 0.006, 0.007], { n: 3, seg: 8, rings: 4, at: [0, 0.036, 0.022], rot: [0.3, 0, 0] })
    .blob('white', [0.037, 0.006, 0.007], { n: 3, seg: 8, rings: 4, at: [0, 0.030, 0.048], rot: [0.3, 0, 0] })
    .done());
}

// Kafa yüzeyi: hem kafa hem yüz yaması aynı işlevi kullanır, dikiş görünmez.
const HEAD = { h: [0.176, 0.170, 0.170], n: 2.55 };
function headSurface(az, el, o) {
  const x = Math.cos(el) * Math.sin(az), y = Math.sin(el), z = Math.cos(el) * Math.cos(az);
  const k = Math.pow(Math.abs(x) ** HEAD.n + Math.abs(y) ** HEAD.n + Math.abs(z) ** HEAD.n, -1 / HEAD.n);
  o.set(x * k * HEAD.h[0], y * k * HEAD.h[1], z * k * HEAD.h[2]);
  const jaw = Math.max(0, -y); o.x *= 1 + 0.05 * jaw; // dolgun yanaklar
  return o;
}

const HATS = {
  none(b) { // kel değil: tepede asi bir perçem
    b.blob('hair', [0.150, 0.060, 0.150], { n: 2.3, seg: 16, rings: 7, at: [0, 0.128, -0.018], shade: () => 1 });
    b.tube('hair', [[0.0, 0.17, 0.05], [0.01, 0.215, 0.07], [0.035, 0.235, 0.105], [0.062, 0.222, 0.135]], [0.045, 0.036, 0.024, 0.004], { seg: 9 });
    b.tube('hair', [[-0.03, 0.17, 0.0], [-0.045, 0.215, 0.0], [-0.075, 0.232, 0.018]], [0.036, 0.024, 0.003], { seg: 8 });
    for (const x of [1, -1]) b.blob('hair', [0.02, 0.055, 0.05], { n: 2.4, seg: 8, rings: 6, at: [0.166 * x, 0.055, -0.02] });
  },
  beanie(b) {
    b.blob('accent', [0.182, 0.125, 0.180], { n: 2.3, seg: 20, rings: 10, at: [0, 0.092, -0.006], shape: (o) => { if (o.y < 0) o.y = Math.max(o.y, -0.02); } });
    b.blob('accentDark', [0.192, 0.034, 0.190], { n: 2.7, seg: 22, rings: 7, at: [0, 0.092, -0.006] });
    b.blob('white', [0.046, 0.046, 0.046], { n: 2, seg: 12, rings: 8, at: [0, 0.238, -0.006] });
    for (let i = 0; i < 8; i++) { const a = i / 8 * Math.PI * 2; b.blob('white', [0.022, 0.022, 0.022], { n: 2, seg: 6, rings: 5, at: [Math.cos(a) * 0.034, 0.24 + (i % 2) * 0.02, Math.sin(a) * 0.034 - 0.006] }); }
  },
  crown(b) {
    b.blob('hair', [0.150, 0.060, 0.150], { n: 2.3, seg: 16, rings: 7, at: [0, 0.120, -0.018], shade: () => 1 });
    const zig = (o, th) => { if (o.y > 0.03) o.y += 0.05 * (Math.abs(((th / (Math.PI * 2)) * 7) % 1 - 0.5) * 2); };
    b.lathe(['gold', 'gold', 'accentDark'], [[0.118, 0.045], [0.138, 0.045], [0.128, -0.04], [0.108, -0.04]], { seg: 42, at: [0, 0.198, -0.01], wobble: zig });
    b.lathe('accentDark', [[0.108, -0.04], [0.118, 0.045]], { seg: 42, at: [0, 0.198, -0.01], wobble: zig });
    b.blob('gold', [0.140, 0.014, 0.140], { n: 2.1, seg: 24, rings: 5, at: [0, 0.165, -0.01] });
    for (let i = 0; i < 7; i++) { const a = (i / 7) * Math.PI * 2; b.blob('gold', [0.013, 0.013, 0.013], { n: 2, seg: 7, rings: 5, at: [Math.cos(a) * 0.129, 0.30, -Math.sin(a) * 0.129 - 0.01] }); }
    for (let i = 0; i < 5; i++) { const a = Math.PI / 2 + (i - 2) * 0.62; b.blob(i % 2 ? 'mint' : 'flesh', [0.014, 0.017, 0.010], { n: 2.2, seg: 8, rings: 5, at: [Math.cos(a) * 0.133, 0.195, Math.sin(a) * 0.133 - 0.01], rot: [0, Math.PI / 2 - a, 0] }); }
  },
  cone(b) {
    b.blob('orange', [0.158, 0.014, 0.158], { n: 5, seg: 20, rings: 5, at: [0, 0.158, -0.01], rot: [0, 0.4, 0] });
    b.lathe(['orange', 'orange', 'white', 'orange', 'white', 'orange'], [[0.004, 0.245], [0.026, 0.24], [0.045, 0.18], [0.062, 0.14], [0.079, 0.095], [0.094, 0.055], [0.115, 0.0]], { seg: 20, at: [0, 0.166, -0.01], rot: [-0.05, 0, 0.06] });
  },
  horns(b) {
    b.blob('hair', [0.150, 0.060, 0.150], { n: 2.3, seg: 16, rings: 7, at: [0, 0.126, -0.018], shade: () => 1 });
    for (const x of [1, -1]) {
      b.tube('bone', [[0.095 * x, 0.125, 0.03], [0.150 * x, 0.165, 0.03], [0.182 * x, 0.215, 0.035], [0.180 * x, 0.268, 0.05], [0.152 * x, 0.308, 0.07]], [0.040, 0.037, 0.029, 0.018, 0.002], { seg: 10, shade: (p) => 0.62 + 0.38 * Math.min(1, Math.max(0, (p.y - 0.12) / 0.17)) });
      b.blob('accentDark', [0.044, 0.018, 0.044], { n: 2.3, seg: 12, rings: 5, at: [0.108 * x, 0.142, 0.03], rot: [0, 0, -0.75 * x] });
    }
  },
  chef(b) {
    b.lathe('white', [[0.135, 0.075], [0.146, 0.075], [0.150, -0.02]], { seg: 22, at: [0, 0.142, -0.01] });
    b.blob('metal', [0.152, 0.009, 0.152], { n: 2.1, seg: 22, rings: 4, at: [0, 0.136, -0.01] });
    b.blob('white', [0.135, 0.062, 0.135], { n: 2.1, seg: 16, rings: 8, at: [0, 0.255, -0.01] });
    for (let i = 0; i < 6; i++) { const a = (i / 6) * Math.PI * 2; b.blob('white', [0.072, 0.058, 0.072], { n: 2, seg: 10, rings: 7, at: [Math.cos(a) * 0.098, 0.258 + (i % 3) * 0.010, Math.sin(a) * 0.098 - 0.01] }); }
  },
  propeller(b) {
    const cols = ['accent', 'white', 'accentDark', 'white'];
    for (let i = 0; i < 8; i++) {
      const a0 = i / 8, a1 = (i + 1) / 8;
      b._surface((u, v, o) => { const th = (a0 + (a1 - a0) * u) * Math.PI * 2, ph = v * 1.36; return o.set(Math.sin(ph) * Math.cos(th) * 0.183, Math.cos(ph) * 0.135, -Math.sin(ph) * Math.sin(th) * 0.183); }, 4, 7, cols[i % 4], { at: [0, 0.078, -0.006], shade: (p) => 0.85 + p.y * 1.1 });
    }
    b.blob('accentDark', [0.150, 0.010, 0.075], { n: 2.4, seg: 18, rings: 5, at: [0, 0.112, 0.155], rot: [0.16, 0, 0] });
    b.lathe('metal', [[0.008, 0.05], [0.008, 0]], { seg: 8, at: [0, 0.20, -0.006] });
    b.blob('gold', [0.016, 0.014, 0.016], { n: 2, seg: 8, rings: 5, at: [0, 0.264, -0.006] });
  },
  kedi(b) { // kedi kulakları ve bandı
    HATS.none(b);
    b.tube('accent', [[0.178, 0.02, 0.0], [0.160, 0.130, 0.0], [0.0, 0.196, 0.0], [-0.160, 0.130, 0.0], [-0.178, 0.02, 0.0]], [0.014, 0.016, 0.017, 0.016, 0.014], { seg: 8 });
    for (const x of [1, -1]) {
      b.tube('accent', [[0.108 * x, 0.140, 0.0], [0.128 * x, 0.215, 0.004], [0.146 * x, 0.305, 0.010]], [0.062, 0.042, 0.003], { seg: 12 });
      b.tube('nose', [[0.106 * x, 0.158, 0.034], [0.124 * x, 0.215, 0.030], [0.140 * x, 0.272, 0.022]], [0.036, 0.025, 0.002], { seg: 10 });
    }
  },
  sihirbaz(b) { // kenarlıklı, ucu bükük sivri şapka
    b.blob('hair', [0.150, 0.050, 0.150], { n: 2.3, seg: 16, rings: 7, at: [0, 0.108, -0.018], shade: () => 1 });
    b.blob('accentDark', [0.262, 0.013, 0.262], { n: 2.1, seg: 26, rings: 5, at: [0, 0.140, -0.012], rot: [0.05, 0, 0.05], shape: (o, h) => { o.y += 0.028 * Math.sin(Math.atan2(o.z, o.x) * 3) * Math.hypot(o.x, o.z) / h[0]; } });
    b.tube('accentDark', [[0, 0.135, -0.012], [0.004, 0.235, -0.016], [0.030, 0.335, -0.030], [0.086, 0.405, -0.062]], [0.142, 0.096, 0.052, 0.004], { seg: 18 });
    b.lathe('gold', [[0.136, 0.022], [0.149, -0.018]], { seg: 22, at: [0, 0.168, -0.012] });
    for (const [x, y, z] of [[0.050, 0.235, 0.078], [-0.060, 0.262, 0.050], [0.010, 0.300, 0.040]]) b.blob('gold', [0.017, 0.017, 0.008], { n: 1.1, seg: 8, rings: 6, at: [x, y, z], rot: [-0.4, 0, 0] });
  },
  korsan(b) { // kenarı kalkık kara şapka, kurukafa
    b.blob('flesh', [0.184, 0.050, 0.182], { n: 2.3, seg: 20, rings: 7, at: [0, 0.098, -0.006] });
    b.blob('black', [0.150, 0.092, 0.140], { n: 2.3, seg: 18, rings: 8, at: [0, 0.190, -0.014] });
    b.blob('black', [0.262, 0.074, 0.030], { n: 2.3, seg: 22, rings: 8, at: [0, 0.196, 0.118], rot: [-0.22, 0, 0], shape: (o, h) => { const k = o.x / h[0]; o.y += 0.050 * (1 - k * k); o.z -= 0.10 * k * k; } });
    b.tube('gold', [[-0.250, 0.158, 0.040], [-0.13, 0.300, 0.100], [0, 0.335, 0.112], [0.13, 0.300, 0.100], [0.250, 0.158, 0.040]], [0.006, 0.010, 0.010, 0.010, 0.006], { seg: 7 });
    b.blob('white', [0.040, 0.036, 0.014], { n: 2.2, seg: 12, rings: 7, at: [0, 0.248, 0.150], rot: [-0.22, 0, 0] });
    b.blob('white', [0.022, 0.018, 0.012], { n: 3, seg: 8, rings: 5, at: [0, 0.212, 0.158], rot: [-0.22, 0, 0] });
    for (const x of [1, -1]) b.blob('black', [0.010, 0.011, 0.008], { n: 2, seg: 7, rings: 5, at: [0.016 * x, 0.248, 0.165] });
  },
  hale(b) { // başın üstünde altın halka
    HATS.none(b);
    b._surface((u, v, o) => { const th = u * Math.PI * 2, f = v * Math.PI * 2, k = 0.118 + Math.cos(f) * 0.017; return o.set(Math.cos(th) * k, Math.sin(f) * 0.017, -Math.sin(th) * k); }, 28, 9, 'gold', { at: [0, 0.325, -0.02], rot: [0.16, 0, 0.08], shade: () => 1.25 });
  },
  uzayli(b) { // antenli bant
    b.blob('mint', [0.150, 0.062, 0.150], { n: 2.3, seg: 16, rings: 7, at: [0, 0.126, -0.018] });
    b.blob('metal', [0.186, 0.018, 0.184], { n: 2.5, seg: 22, rings: 5, at: [0, 0.098, -0.006] });
    for (const x of [1, -1]) {
      b.tube('metal', [[0.066 * x, 0.165, 0], [0.092 * x, 0.245, 0.01], [0.140 * x, 0.315, 0.03]], [0.012, 0.009, 0.008], { seg: 7 });
      b.blob('mint', [0.036, 0.036, 0.036], { n: 2, seg: 12, rings: 8, at: [0.146 * x, 0.338, 0.034], shade: () => 1.2 });
    }
    b.blob('gold', [0.026, 0.026, 0.012], { n: 2, seg: 12, rings: 6, at: [0, 0.110, 0.178] });
  },
  mohawk(b) {
    b.blob('hair', [0.052, 0.100, 0.175], { n: 2.2, seg: 14, rings: 8, at: [0, 0.080, -0.022] });
    const rows = [[0.085, 0.150, 0.062, 0.55], [0.045, 0.178, 0.088, 0.30], [-0.002, 0.190, 0.105, 0.03], [-0.052, 0.180, 0.100, -0.28], [-0.100, 0.145, 0.088, -0.65], [-0.140, 0.090, 0.070, -1.05]];
    rows.forEach(([z, y, h, r], i) => b.tube(i % 2 ? 'accentDark' : 'accent', [[0, y - 0.03, z], [0, y + Math.cos(r) * h * 0.55, z + Math.sin(r) * h * 0.55], [0, y + Math.cos(r) * h * 1.35, z + Math.sin(r) * h * 1.1 - 0.012]], [0.040, 0.034, 0.003], { seg: 8 }));
  },
};
function headGeo(hat) {
  return cached('head-' + hat, () => {
    const b = new Builder();
    b._surface((u, v, o) => headSurface(u * Math.PI * 2, (0.5 - v) * Math.PI, o), 26, 18, 'skin', { shade: () => 1 });
    for (const x of [1, -1]) {
      b.blob('skin', [0.026, 0.040, 0.034], { n: 2.2, seg: 10, rings: 7, at: [0.178 * x, -0.008, -0.012], rot: [0, 0.3 * x, 0] });
      b.blob('nose', [0.012, 0.022, 0.018], { n: 2.2, seg: 8, rings: 5, at: [0.196 * x, -0.008, -0.004], rot: [0, 0.3 * x, 0] });
    }
    b.blob('nose', [0.030, 0.026, 0.030], { n: 2.1, seg: 12, rings: 8, at: [0, -0.022, 0.182], shade: (p) => 0.92 + p.y * 3 });
    (HATS[hat] || HATS.none)(b);
    return b.done();
  });
}
function bladeGeo() {
  return cached('blade', () => new Builder()
    .blob('gold', [0.070, 0.006, 0.020], { n: 2.4, seg: 10, rings: 5, at: [0.078, 0, 0], rot: [0.35, 0, 0] })
    .blob('accent', [0.070, 0.006, 0.020], { n: 2.4, seg: 10, rings: 5, at: [-0.078, 0, 0], rot: [-0.35, 0, 0] })
    .done());
}

// Kopma kapağı: abartılı, çizgi film "jambon" kesiti: kırmızı et, koyu halka, beyaz kemik. +Y yönüne bakar.
function capGeo(r) {
  return cached('cap' + r, () => new Builder()
    .blob('fleshDark', [r * 1.06, r * 0.42, r * 1.06], { n: 2.3, seg: 14, rings: 6, shade: () => 1 })
    .blob('flesh', [r * 0.86, r * 0.52, r * 0.86], { n: 2.2, seg: 12, rings: 6, shade: () => 1 })
    .blob('bone', [r * 0.34, r * 0.82, r * 0.34], { n: 2.6, seg: 8, rings: 6, shade: () => 1 })
    .done());
}
// Her eklem için: çocuk ucundaki ve ebeveyn yuvasındaki kapağın yarıçapı
const CAP_R = { chest: 0.105, head: 0.080, upperArm: 0.056, foreArm: 0.046, hand: 0.042, thigh: 0.076, shin: 0.064, foot: 0.050 };

// ---------------------------------------------------------------------------------------------
// Yüz: 256x256 tuval, gözler hafif kubbeli bir yama üzerinde.
const FACE = { size: 256, az: 1.02, elTop: 0.80, elBot: -0.86, eyeX: 45, eyeY: 106, eyeR: 34 };
function faceGeo() {
  return cached('face', () => {
    const b = new Builder(), S = FACE.size, uv = [];
    const fn = (u, v, o) => {
      const az = (u - 0.5) * 2 * FACE.az, el = FACE.elTop + (FACE.elBot - FACE.elTop) * v;
      headSurface(az, el, o);
      const px = u * S, py = v * S;
      let bump = 0;
      for (const x of [1, -1]) {
        const d = Math.hypot(px - (S / 2 + FACE.eyeX * x), py - FACE.eyeY) / (FACE.eyeR + 5);
        if (d < 1) bump = Math.max(bump, 0.017 * Math.sqrt(1 - d * d));
      }
      return o.multiplyScalar(1 + (0.0006 + bump) / o.length());
    };
    const nu = 26, nv = 24;
    b._surface(fn, nu, nv, 'white', { shade: () => 1 });
    for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) uv.push(i / nu, 1 - j / nv);
    const g = b.done(); g.uv = new Float32Array(uv);
    return g;
  });
}

const STYLE = {
  smug:   { lidL: 0.34, lidR: 0.40, low: 0.10, pL: 1, pR: 1, brow: -0.10, browY: 0, browSkew: 9, mouth: 'smirk' },
  dopey:  { lidL: 0.06, lidR: 0.20, low: 0, pL: 1.18, pR: 0.92, brow: 0.22, browY: -4, browSkew: 0, mouth: 'dopey', cross: 5 },
  angry:  { lidL: 0.22, lidR: 0.22, low: 0.10, pL: 0.85, pR: 0.85, brow: -0.42, browY: 9, browSkew: 0, mouth: 'frown' },
  sleepy: { lidL: 0.55, lidR: 0.60, low: 0.06, pL: 1, pR: 1, brow: 0.12, browY: -3, browSkew: 0, mouth: 'yawn', bags: true },
  crazy:  { lidL: 0, lidR: 0.05, low: 0, pL: 0.50, pR: 1.28, brow: -0.18, browY: -8, browSkew: -8, mouth: 'crazy' },
};

function shadeCss(hex, k) { const c = new Color(hex); if (k < 0) c.lerp(new Color(0x2a0d18), -k); else c.lerp(new Color(0xffffff), k); return '#' + c.getHexString(); }

function drawFace(ctx, { skin, style, expr, blink, lookX, lookY }) {
  const S = FACE.size, st = STYLE[style] || STYLE.smug, dark = shadeCss(skin, -0.42), line = '#241019', lid = shadeCss(skin, -0.13);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1; ctx.fillStyle = skin; ctx.fillRect(0, 0, S, S);
  ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  const cx = S / 2, eyY = FACE.eyeY, R = FACE.eyeR;
  // yanaklar
  for (const x of [1, -1]) {
    const gx = cx + x * 78, gy = 158, g = ctx.createRadialGradient(gx, gy, 2, gx, gy, 26);
    const heat = expr === 'happy' || expr === 'laugh' || expr === 'angry' ? 0.55 : expr === 'scared' || expr === 'dead' ? 0.10 : 0.34;
    g.addColorStop(0, `rgba(255,70,80,${heat})`); g.addColorStop(1, 'rgba(255,70,80,0)');
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(gx, gy, 26, 0, 7); ctx.fill();
  }
  // korkuda alın morarır
  if (expr === 'scared' || expr === 'shock' || expr === 'dead') {
    ctx.save(); ctx.translate(cx, 48); ctx.scale(2.6, 1);
    const g = ctx.createRadialGradient(0, 0, 4, 0, 0, 40);
    g.addColorStop(0, 'rgba(70,90,190,0.34)'); g.addColorStop(1, 'rgba(70,90,190,0)');
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(0, 0, 40, 0, 7); ctx.fill(); ctx.restore();
  }

  let p = { ...st, eye: 'open', eyeScale: 1, tears: false, sweat: false };
  if (expr === 'happy') p = { ...p, eye: style === 'crazy' ? 'open' : 'arc', lidL: 0, lidR: 0, low: 0.22, brow: 0.12, browY: -12, browSkew: 0, mouth: 'grin' };
  else if (expr === 'laugh') p = { ...p, eye: 'arc', brow: 0.10, browY: -10, browSkew: 0, mouth: 'laugh', tears: 'joy' };
  else if (expr === 'taunt') p = { ...p, eye: 'wink', lidL: 0.2, lidR: 0.2, brow: -0.1, browY: -4, browSkew: 12, mouth: 'tongue' };
  else if (expr === 'scared') p = { ...p, lidL: 0, lidR: 0, low: 0, pL: 0.42, pR: 0.42, brow: 0.42, browY: -10, browSkew: 0, mouth: 'wobble', sweat: true, eyeScale: 1.08 };
  else if (expr === 'shock') p = { ...p, lidL: 0, lidR: 0, low: 0, pL: 0.34, pR: 0.34, brow: 0.28, browY: -18, browSkew: 0, mouth: 'o', eyeScale: 1.12 };
  else if (expr === 'cry') p = { ...p, eye: 'open', lidL: 0.30, lidR: 0.30, low: 0.15, pL: 1.15, pR: 1.15, brow: 0.50, browY: -2, browSkew: 0, mouth: 'sob', tears: 'sad' };
  else if (expr === 'pain') p = { ...p, eye: 'squeeze', brow: -0.40, browY: 8, browSkew: 0, mouth: 'grit', tears: 'drop' };
  else if (expr === 'dead') p = { ...p, eye: 'x', brow: 0.30, browY: -4, browSkew: 0, mouth: 'dead' };
  else if (expr === 'angry') p = { ...p, lidL: 0.26, lidR: 0.26, low: 0.16, pL: 0.7, pR: 0.7, brow: -0.55, browY: 13, browSkew: 0, mouth: 'grit' };

  // gözler
  for (const x of [-1, 1]) {
    const ex = cx + FACE.eyeX * x, left = x < 0, lidV = left ? p.lidR : p.lidL, pup = left ? p.pR : p.pL;
    ctx.save(); ctx.translate(ex, eyY);
    const kind = p.eye === 'wink' ? (left ? 'arc' : 'open') : p.eye;
    if (kind === 'open' && !blink) {
      const r = R * p.eyeScale;
      ctx.beginPath(); ctx.ellipse(0, 0, r, r * 1.04, 0, 0, 7); ctx.fillStyle = '#fffdf6'; ctx.fill();
      ctx.save(); ctx.clip();
      const g = ctx.createLinearGradient(0, -r, 0, r); g.addColorStop(0, 'rgba(70,60,110,0.34)'); g.addColorStop(0.5, 'rgba(70,60,110,0)');
      ctx.fillStyle = g; ctx.fillRect(-r, -r * 1.1, r * 2, r * 2.2);
      const qx = lookX * 13 - x * (st.cross || 0), qy = -lookY * 11 + (expr === 'idle' && style === 'sleepy' ? 5 : 1);
      ctx.fillStyle = '#17101c'; ctx.beginPath(); ctx.arc(qx, qy, 15.5 * pup, 0, 7); ctx.fill();
      ctx.fillStyle = 'rgba(120,90,190,0.5)'; ctx.beginPath(); ctx.arc(qx, qy + 5 * pup, 8 * pup, 0, 7); ctx.fill();
      ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(qx - 5 * pup, qy - 6 * pup, 5.2 * Math.max(0.62, pup), 0, 7); ctx.fill();
      ctx.beginPath(); ctx.arc(qx + 6 * pup, qy + 5 * pup, 2.4 * Math.max(0.5, pup), 0, 7); ctx.fill();
      if (expr === 'scared' || expr === 'shock') { // kılcal damarlar
        ctx.strokeStyle = 'rgba(230,60,70,0.55)'; ctx.lineWidth = 1.7;
        for (const a of [0.2, 1.1, 2.5, 3.4, 4.6]) { ctx.beginPath(); ctx.moveTo(Math.cos(a) * r, Math.sin(a) * r); ctx.lineTo(Math.cos(a + 0.12) * r * 0.62, Math.sin(a + 0.12) * r * 0.62); ctx.stroke(); }
      }
      // kapaklar
      ctx.fillStyle = lid;
      if (lidV > 0.01) { ctx.fillRect(-r - 2, -r * 1.1, r * 2 + 4, r * 2.16 * lidV + 2); ctx.strokeStyle = line; ctx.lineWidth = 5; ctx.beginPath(); ctx.moveTo(-r, -r * 1.1 + r * 2.16 * lidV + 2); ctx.lineTo(r, -r * 1.1 + r * 2.16 * lidV + 2); ctx.stroke(); }
      if (p.low > 0.01) ctx.fillRect(-r - 2, r * 1.06 - r * 2 * p.low, r * 2 + 4, r * 2);
      ctx.restore();
      ctx.beginPath(); ctx.ellipse(0, 0, r, r * 1.04, 0, 0, 7); ctx.strokeStyle = line; ctx.lineWidth = 3.4; ctx.stroke();
    } else if (kind === 'open') { // kırpma
      ctx.beginPath(); ctx.ellipse(0, 0, R, R * 1.04, 0, 0, 7); ctx.fillStyle = lid; ctx.fill(); ctx.strokeStyle = dark; ctx.lineWidth = 2; ctx.stroke();
      ctx.strokeStyle = line; ctx.lineWidth = 6; ctx.beginPath(); ctx.moveTo(-R + 3, 8); ctx.quadraticCurveTo(0, 21, R - 3, 8); ctx.stroke();
    } else if (kind === 'arc') {
      ctx.strokeStyle = line; ctx.lineWidth = 9; ctx.beginPath(); ctx.moveTo(-R * 0.82, 13); ctx.quadraticCurveTo(0, -30, R * 0.82, 13); ctx.stroke();
    } else if (kind === 'squeeze') {
      ctx.strokeStyle = line; ctx.lineWidth = 9; ctx.beginPath(); ctx.moveTo(x * R * 0.72, -20); ctx.lineTo(-x * R * 0.62, 0); ctx.lineTo(x * R * 0.72, 20); ctx.stroke();
    } else if (kind === 'x') {
      ctx.beginPath(); ctx.ellipse(0, 0, R, R * 1.04, 0, 0, 7); ctx.fillStyle = '#f3ecdf'; ctx.fill(); ctx.strokeStyle = dark; ctx.lineWidth = 3; ctx.stroke();
      ctx.strokeStyle = line; ctx.lineWidth = 9; ctx.beginPath(); ctx.moveTo(-17, -17); ctx.lineTo(17, 17); ctx.moveTo(17, -17); ctx.lineTo(-17, 17); ctx.stroke();
    }
    if (st.bags && expr !== 'dead') { ctx.strokeStyle = 'rgba(70,40,90,0.45)'; ctx.lineWidth = 4; ctx.beginPath(); ctx.moveTo(-22, R + 7); ctx.quadraticCurveTo(0, R + 17, 22, R + 7); ctx.stroke(); }
    // kaşlar: brow > 0 iç uçlar yukarı (üzgün), < 0 iç uçlar aşağı (kızgın)
    const by = -R - 13 + p.browY + (left ? -p.browSkew : p.browSkew) * 0.8;
    ctx.save(); ctx.translate(x * 2, by); ctx.rotate(p.brow * x);
    ctx.fillStyle = '#2b1720'; ctx.beginPath(); ctx.moveTo(-25, 5); ctx.quadraticCurveTo(0, -12, 25, 4); ctx.quadraticCurveTo(27, 9, 21, 9); ctx.quadraticCurveTo(0, 0, -21, 10); ctx.quadraticCurveTo(-28, 10, -25, 5); ctx.fill();
    ctx.restore();
    // gözyaşı
    if (p.tears) {
      ctx.fillStyle = '#8fdcff'; ctx.strokeStyle = 'rgba(30,110,190,0.8)'; ctx.lineWidth = 2;
      if (p.tears === 'sad') { ctx.beginPath(); ctx.moveTo(-13, R - 4); ctx.lineTo(-10, 112); ctx.quadraticCurveTo(0, 126, 10, 112); ctx.lineTo(13, R - 4); ctx.closePath(); ctx.fill(); }
      else { ctx.beginPath(); const tx = x * (p.tears === 'joy' ? 34 : 26), ty = p.tears === 'joy' ? 14 : 34; ctx.moveTo(tx, ty - 15); ctx.quadraticCurveTo(tx + 12, ty + 6, tx, ty + 11); ctx.quadraticCurveTo(tx - 12, ty + 6, tx, ty - 15); ctx.fill(); ctx.stroke(); }
    }
    ctx.restore();
  }
  if (p.sweat) {
    ctx.fillStyle = '#9fe2ff'; ctx.strokeStyle = 'rgba(30,110,190,0.85)'; ctx.lineWidth = 2.4;
    for (const [sx, sy, k] of [[214, 70, 1], [37, 92, 0.75]]) { ctx.beginPath(); ctx.moveTo(sx, sy - 17 * k); ctx.quadraticCurveTo(sx + 14 * k, sy + 6 * k, sx, sy + 12 * k); ctx.quadraticCurveTo(sx - 14 * k, sy + 6 * k, sx, sy - 17 * k); ctx.fill(); ctx.stroke(); }
  }

  // ağız
  const my = 192;
  ctx.save(); ctx.translate(cx, my); ctx.strokeStyle = line; ctx.lineWidth = 6; ctx.fillStyle = '#5a0f1f';
  const teeth = (x0, x1, y, h) => { ctx.fillStyle = '#fffdf2'; ctx.fillRect(x0, y, x1 - x0, h); };
  switch (p.mouth) {
    case 'smirk': ctx.beginPath(); ctx.moveTo(-26, 4); ctx.quadraticCurveTo(8, 14, 34, -13); ctx.stroke(); ctx.lineWidth = 4; ctx.beginPath(); ctx.moveTo(30, -19); ctx.quadraticCurveTo(41, -15, 38, -5); ctx.stroke(); break;
    case 'dopey':
      ctx.beginPath(); ctx.moveTo(-32, -8); ctx.quadraticCurveTo(0, 30, 32, -8); ctx.stroke();
      ctx.fillStyle = '#fffdf2'; ctx.lineWidth = 3; ctx.beginPath(); ctx.rect(-14, 5, 12, 15); ctx.rect(1, 5, 12, 15); ctx.fill(); ctx.stroke(); break;
    case 'frown': ctx.beginPath(); ctx.moveTo(-28, 9); ctx.quadraticCurveTo(0, -12, 28, 9); ctx.stroke(); break;
    case 'yawn': ctx.beginPath(); ctx.ellipse(6, 0, 13, 9, 0.1, 0, 7); ctx.fill(); ctx.stroke(); ctx.fillStyle = 'rgba(160,225,255,0.9)'; ctx.beginPath(); ctx.ellipse(17, 14, 4, 9, 0, 0, 7); ctx.fill(); break;
    case 'crazy': case 'grin': case 'laugh': {
      const w = p.mouth === 'laugh' ? 42 : p.mouth === 'grin' ? 45 : 40, d = p.mouth === 'laugh' ? 46 : p.mouth === 'grin' ? 34 : 24;
      ctx.beginPath(); ctx.moveTo(-w, -14); ctx.quadraticCurveTo(0, p.mouth === 'crazy' ? 0 : -6, w, -14); ctx.quadraticCurveTo(w * 0.72, d, 0, d); ctx.quadraticCurveTo(-w * 0.72, d, -w, -14); ctx.closePath(); ctx.fill();
      ctx.save(); ctx.clip();
      ctx.fillStyle = '#ff6d80'; ctx.beginPath(); ctx.ellipse(4, d, w * 0.55, d * 0.52, 0, 0, 7); ctx.fill();
      teeth(-w, w, -16, p.mouth === 'crazy' ? 18 : 17); if (p.mouth === 'crazy') teeth(-w, w, d - 13, 16);
      ctx.strokeStyle = 'rgba(60,30,40,0.5)'; ctx.lineWidth = 2; for (let i = -3; i <= 3; i++) { ctx.beginPath(); ctx.moveTo(i * 12, -18); ctx.lineTo(i * 12, 2); if (p.mouth === 'crazy') { ctx.moveTo(i * 12 + 5, d - 13); ctx.lineTo(i * 12 + 5, d); } ctx.stroke(); }
      if (style === 'dopey' || style === 'smug') { ctx.fillStyle = style === 'smug' ? '#ffc93c' : '#5a0f1f'; ctx.fillRect(13, -18, 10, 19); } // altın ya da eksik diş
      ctx.restore(); ctx.strokeStyle = line; ctx.lineWidth = 5; ctx.stroke(); break;
    }
    case 'tongue':
      ctx.beginPath(); ctx.moveTo(-34, -10); ctx.quadraticCurveTo(0, 14, 36, -14); ctx.stroke();
      ctx.fillStyle = '#ff6d80'; ctx.lineWidth = 4; ctx.beginPath(); ctx.moveTo(0, 2); ctx.quadraticCurveTo(0, 36, 14, 36); ctx.quadraticCurveTo(29, 34, 24, -6); ctx.fill(); ctx.stroke(); ctx.beginPath(); ctx.moveTo(13, 6); ctx.lineTo(14, 24); ctx.lineWidth = 2.5; ctx.stroke(); break;
    case 'wobble':
      ctx.beginPath(); ctx.moveTo(-34, 6); for (let i = 0; i < 6; i++) ctx.quadraticCurveTo(-34 + i * 11.3 + 5.6, i % 2 ? 19 : -9, -34 + (i + 1) * 11.3, 6); ctx.lineWidth = 7; ctx.stroke(); break;
    case 'o': ctx.beginPath(); ctx.ellipse(0, 8, 20, 29, 0, 0, 7); ctx.fill(); ctx.save(); ctx.clip(); ctx.fillStyle = '#ff6d80'; ctx.beginPath(); ctx.ellipse(0, 36, 17, 14, 0, 0, 7); ctx.fill(); ctx.restore(); ctx.stroke(); break;
    case 'sob': ctx.beginPath(); ctx.moveTo(-32, 18); ctx.quadraticCurveTo(-26, -20, 0, -18); ctx.quadraticCurveTo(26, -20, 32, 18); ctx.quadraticCurveTo(0, 6, -32, 18); ctx.closePath(); ctx.fill(); ctx.stroke(); break;
    case 'grit': {
      ctx.beginPath(); ctx.moveTo(-36, -8); ctx.quadraticCurveTo(0, -17, 36, -8); ctx.quadraticCurveTo(42, 8, 34, 17); ctx.quadraticCurveTo(0, 9, -34, 17); ctx.quadraticCurveTo(-42, 8, -36, -8); ctx.closePath();
      ctx.fillStyle = '#fffdf2'; ctx.fill(); ctx.stroke(); ctx.save(); ctx.clip(); ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(60,30,40,0.8)';
      for (let i = -2; i <= 2; i++) { ctx.beginPath(); ctx.moveTo(i * 13, -20); ctx.lineTo(i * 13, 20); ctx.stroke(); } ctx.beginPath(); ctx.moveTo(-40, 2); ctx.lineTo(40, 2); ctx.stroke(); ctx.restore(); break;
    }
    case 'dead':
      ctx.beginPath(); ctx.moveTo(-30, 2); ctx.quadraticCurveTo(-12, -9, 2, 1); ctx.quadraticCurveTo(16, 10, 30, -1); ctx.stroke();
      ctx.fillStyle = '#ff5f7a'; ctx.lineWidth = 4; ctx.beginPath(); ctx.moveTo(4, 2); ctx.lineTo(3, 26); ctx.quadraticCurveTo(12, 42, 22, 26); ctx.lineTo(22, 5); ctx.fill(); ctx.stroke(); break;
  }
  ctx.restore();
}

// ---------------------------------------------------------------------------------------------
// Malzeme: hafif kenar ışığı, karanlık arenada siluet okunsun.
function makeMaterial(extra = {}) {
  const m = new MeshStandardMaterial({ vertexColors: true, roughness: 0.62, metalness: 0.02, ...extra });
  m.onBeforeCompile = (sh) => {
    sh.fragmentShader = sh.fragmentShader.replace('#include <opaque_fragment>', `
      float skRim = pow( 1.0 - clamp( dot( normalize( normal ), normalize( vViewPosition ) ), 0.0, 1.0 ), 3.2 );
      outgoingLight += ( diffuseColor.rgb * 0.55 + vec3( 0.10, 0.07, 0.20 ) ) * skRim * 0.75;
      #include <opaque_fragment>`);
  };
  m.customProgramCacheKey = () => 'sonkart-kukla';
  return m;
}

const HAIR = ['#3b2418', '#1d1a22', '#7a3b1c', '#d8a13a', '#5b2a6e', '#e8e4dc'];
const lum = (c) => c.r * 0.3 + c.g * 0.59 + c.b * 0.11;

function optionOf(kind, value) {
  const list = AVATAR_OPTIONS[kind];
  if (typeof value === 'number') return list[((Math.floor(value) % list.length) + list.length) % list.length];
  if (kind === 'hat' || kind === 'face') return list.includes(value) ? value : list[0];
  return typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value) ? value : list[0];
}
export function normalizeAvatar(a) {
  const out = {};
  for (const k of Object.keys(AVATAR_OPTIONS)) out[k] = optionOf(k, a ? a[k] : undefined);
  return out;
}

function makePalette(av) {
  const C = (h) => new Color(h), dk = (h, k) => C(h).lerp(new Color(0x0c0714), k), lt = (h, k) => C(h).lerp(new Color(0xffffff), k);
  const shirts = AVATAR_OPTIONS.shirt, si = Math.max(0, shirts.indexOf(av.shirt)), hi = Math.max(0, AVATAR_OPTIONS.hat.indexOf(av.hat));
  const ki = Math.max(0, AVATAR_OPTIONS.skin.indexOf(av.skin));
  let accent = shirts[(si + 2 + (hi % 3)) % 5]; if (accent === av.shirt) accent = shirts[(si + 1) % 5];
  const bright = lum(C(av.shirt)) > 0.55;
  return {
    skin: C(av.skin), skinDark: dk(av.skin, 0.22), nose: C(av.skin).lerp(new Color('#ff4a55'), 0.32),
    shirt: C(av.shirt), shirtDark: dk(av.shirt, bright ? 0.40 : 0.45), shirtLight: lt(av.shirt, 0.35),
    pants: C(av.pants), pantsDark: dk(av.pants, 0.45),
    shoe: C(['#e63d3d', '#2a2d3e', '#e8e8ee', '#ffb02e', '#4a5cff', '#35b28a', '#8a4b2c'][(si + hi) % 7]), sole: C('#f1ece2'),
    glove: C(av.shirt === '#f4f4f4' ? '#ffd23c' : '#f6f3ec'), gloveDark: C('#8d8799'),
    belt: C('#241a1c'), metal: C('#aab2c4'), accent: C(accent), accentDark: dk(accent, 0.42),
    hair: C(HAIR[(ki * 2 + si + hi) % HAIR.length]), white: C('#f7f4ee'), black: C('#17131d'), orange: C('#ff6a1f'), gold: C('#ffc233'),
    bone: C('#f4ead2'), flesh: C('#ff3348'), fleshDark: C('#8c0f22'), mint: C('#35e0c0'),
  };
}

const TMP_A = new Vector3(), TMP_B = new Vector3(), UP = new Vector3(0, 1, 0);

export function createCharacter(avatar) {
  let av = normalizeAvatar(avatar), src = {}, disposed = false;
  const group = new Group(); group.name = 'karakter';
  const material = makeMaterial();
  const parts = {}, caps = [];
  const canvas = document.createElement('canvas'); canvas.width = canvas.height = FACE.size;
  const ctx = canvas.getContext('2d');
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace; texture.anisotropy = 4; texture.minFilter = LinearMipmapLinearFilter; texture.magFilter = LinearFilter;
  const faceMaterial = makeMaterial({ vertexColors: false, map: texture, roughness: 0.5 });
  faceMaterial.customProgramCacheKey = () => 'sonkart-yuz';

  for (const n of PART_NAMES) {
    const m = new Mesh(new BufferGeometry(), material);
    m.name = n; m.castShadow = true; m.receiveShadow = true;
    m.position.copy(SKELETON[n].center);
    parts[n] = m; group.add(m);
  }
  const fg = faceGeo(), faceGeometry = new BufferGeometry();
  faceGeometry.setAttribute('position', new BufferAttribute(fg.pos, 3)); faceGeometry.setAttribute('normal', new BufferAttribute(fg.nor, 3));
  faceGeometry.setAttribute('uv', new BufferAttribute(fg.uv, 2)); faceGeometry.setIndex(new BufferAttribute(fg.idx, 1)); faceGeometry.computeBoundingSphere();
  const face = new Mesh(faceGeometry, faceMaterial); face.name = 'yuz'; face.receiveShadow = true;
  parts.head.add(face);
  const blade = new Mesh(new BufferGeometry(), material); blade.name = 'pervane'; blade.visible = false; blade.position.set(0, 0.252, -0.006);
  parts.head.add(blade);

  // Kopma kapakları: eklem ayrılınca kendiliğinden görünür (group.updateMatrixWorld her karede denetler).
  const capSrc = {};
  function addCap(owner, r, at, dir) {
    const key = 'c' + r; capSrc[key] = capGeo(r);
    const m = new Mesh(toGeometry(capSrc[key]), material); m.name = 'kapak'; m.userData.capKey = key; m.visible = false; m.castShadow = false;
    m.position.copy(at); m.quaternion.setFromUnitVectors(UP, TMP_A.copy(dir).normalize());
    owner.add(m); return m;
  }
  for (const n of PART_NAMES) {
    const s = SKELETON[n]; if (!s.parent) continue;
    const r = CAP_R[n.replace(/[LR]$/, '')], p = SKELETON[s.parent];
    const childAt = s.pivot.clone().sub(s.center), parentAt = s.pivot.clone().sub(p.center);
    const outChild = TMP_B.set(0, 1, 0).clone();
    const outParent = n.startsWith('upperArm') ? new Vector3(Math.sign(s.pivot.x), -0.25, 0) : n === 'chest' || n === 'head' ? new Vector3(0, 1, 0) : new Vector3(0, -1, 0);
    // omuz yuvası gövdenin yüzeyine, diğerleri uzvun ucuna otursun
    if (n.startsWith('upperArm')) parentAt.x -= Math.sign(s.pivot.x) * 0.012;
    if (n === 'chest') { childAt.y += 0.012; outChild.set(0, -1, 0); } else if (n === 'head') { childAt.y += 0.012; outChild.set(0, -1, 0); }
    caps.push({ child: parts[n], parent: parts[s.parent], a: s.pivot.clone().sub(s.center), b: s.pivot.clone().sub(p.center), open: false,
      m1: addCap(parts[n], r, childAt, outChild), m2: addCap(parts[s.parent], r, parentAt, outParent) });
  }
  function checkCaps() {
    for (const c of caps) {
      const d = TMP_A.copy(c.a).applyMatrix4(c.child.matrixWorld).distanceTo(TMP_B.copy(c.b).applyMatrix4(c.parent.matrixWorld));
      if (!c.open && d > 0.055) c.open = true; else if (c.open && d < 0.02) c.open = false; else continue;
      c.m1.visible = c.m2.visible = c.open;
      if (c.open) { c.m1.updateMatrixWorld(true); c.m2.updateMatrixWorld(true); }
    }
  }
  const baseUpdate = Object3D.prototype.updateMatrixWorld;
  group.updateMatrixWorld = function (force) { baseUpdate.call(this, force); checkCaps(); };

  // --- görünüm ---
  let expr = 'idle', blink = false, lookX = 0, lookY = 0, qx = 0, qy = 0, drawnKey = '', blinkT = 1 + Math.random() * 3;
  function redraw() {
    const key = expr + blink + qx + ',' + qy + av.skin + av.face;
    if (key === drawnKey || disposed) return;
    drawnKey = key;
    drawFace(ctx, { skin: av.skin, style: av.face, expr, blink, lookX: qx, lookY: qy });
    texture.needsUpdate = true;
  }
  function build() {
    const design = Math.max(0, AVATAR_OPTIONS.shirt.indexOf(av.shirt)) % 7;
    const pal = makePalette(av), palette = SLOTS.map((s) => pal[s]);
    const next = { pelvis: pelvisGeo(), chest: chestGeo(design), head: headGeo(av.hat) };
    for (const s of ['L', 'R']) {
      next['upperArm' + s] = upperArmGeo(); next['foreArm' + s] = foreArmGeo((design + (s === 'L' ? 0 : 1)) % 2);
      next['hand' + s] = handGeo(s === 'L' ? 1 : -1); next['thigh' + s] = thighGeo(); next['shin' + s] = shinGeo(); next['foot' + s] = footGeo();
    }
    for (const n of PART_NAMES) {
      if (src[n] !== next[n]) { parts[n].geometry.dispose(); parts[n].geometry = toGeometry(next[n]); }
      paint(parts[n].geometry, next[n], palette);
    }
    src = next;
    if (!blade.geometry.attributes.position) blade.geometry = toGeometry(bladeGeo());
    paint(blade.geometry, bladeGeo(), palette);
    blade.visible = av.hat === 'propeller';
    for (const c of caps) for (const m of [c.m1, c.m2]) paint(m.geometry, capSrc[m.userData.capKey], palette);
    redraw();
  }

  const tf = makeTransforms();
  const api = {
    group, parts, material,
    get avatar() { return av; },
    get face() { return expr; },
    setPose(pose) {
      solvePose(pose, tf);
      for (const n of PART_NAMES) { parts[n].position.copy(tf[n].pos); parts[n].quaternion.copy(tf[n].quat); }
    },
    setFace(e) { if (e !== expr) { expr = e || 'idle'; blink = false; redraw(); } },
    // Bakış yönü: x sağa/sola (karakterin soluna +), y yukarı; -1..1. Dokuya kademeli yazılır.
    setLook(x, y) {
      lookX = Math.max(-1, Math.min(1, x || 0)); lookY = Math.max(-1, Math.min(1, y || 0));
      const nx = Math.round(lookX * 3) / 3, ny = Math.round(lookY * 2) / 2;
      if (nx !== qx || ny !== qy) { qx = nx; qy = ny; if (!blink) redraw(); }
    },
    update(dt) {
      if (blade.visible) blade.rotation.y += dt * (expr === 'scared' || expr === 'laugh' || expr === 'happy' ? 26 : 7);
      if (expr === 'dead' || expr === 'pain') return;
      blinkT -= dt;
      if (blinkT <= 0) {
        blink = !blink;
        blinkT = blink ? (av.face === 'sleepy' ? 0.22 : 0.11) : (Math.random() < 0.18 ? 0.12 : 1.6 + Math.random() * 3.4);
        redraw();
      }
    },
    setAvatar(a) { av = normalizeAvatar(a); build(); },
    dispose() {
      if (disposed) return; disposed = true;
      group.removeFromParent();
      for (const n of PART_NAMES) parts[n].geometry.dispose();
      for (const c of caps) { c.m1.geometry.dispose(); c.m2.geometry.dispose(); }
      faceGeometry.dispose(); blade.geometry.dispose(); texture.dispose(); faceMaterial.dispose(); material.dispose();
    },
  };
  build();
  api.setPose(restPose());
  return api;
}
