// SON KART - 3B sahne: yeraltı arenası, masa, kuklalar, uçan kartlar, kamera yönetmeni ve el sonu gösterisi.
// Sözleşmedeki API'ye ek: setDrawPile(n) (gerçek deste sayısı; verilmezse kart sayılarından tahmin edilir), stats.
import {
  ACESFilmicToneMapping, AdditiveBlending, BoxGeometry, BufferAttribute, BufferGeometry, CanvasTexture, CircleGeometry, Color, CylinderGeometry,
  DoubleSide, DynamicDrawUsage, Fog, Group, HemisphereLight, InstancedBufferAttribute, InstancedBufferGeometry, InstancedMesh, LatheGeometry, LinearFilter,
  LinearMipmapLinearFilter, Matrix4, Mesh, MeshBasicMaterial, MeshStandardMaterial, PCFShadowMap, PerspectiveCamera, PlaneGeometry, PointLight, Quaternion,
  RepeatWrapping, RingGeometry, SRGBColorSpace, Scene, ShaderMaterial, SphereGeometry, SpotLight, Sprite, SpriteMaterial, TorusGeometry, Vector2, Vector3, WebGLRenderer, Euler, ShaderChunk,
} from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { planDeath } from './death-plan.js';
import { ACTIONS, COLORS, COLOR_IDS, NUMBERS, PARTY, isWild, makeRng } from './defs.js';
import { restPose } from './skeleton.js';
import { createCharacter, setDetail } from './character.js';
import { blendFrames, createDance, newFrame, reach, resetFrame, solveFrame } from './dance.js';
import { CARD_ROUND, cardCanvas, drawLettering, drawSymbol, letteringWidth } from './cards.js';

const { PI, sin, cos, abs, min, max, floor, sqrt, exp, tan, atan, atan2 } = Math, TAU = PI * 2;
const clamp = (x, a, b) => (x < a ? a : x > b ? b : x), lerp = (a, b, t) => a + (b - a) * t;
const ease = (x) => { x = clamp(x, 0, 1); return x * x * (3 - 2 * x); };
const back = (x) => { x = clamp(x, 0, 1) - 1; return 1 + 2.4 * x * x * x + 1.4 * x * x; };
const damp = (k, dt) => 1 - exp(-k * dt);
const wrap = (a) => a - TAU * floor((a + PI) / TAU);
const V = (x = 0, y = 0, z = 0) => new Vector3(x, y, z);
const UP = V(0, 1, 0), S2 = ['L', 'R'], sg = { L: 1, R: -1 };
const _v = V(), _v2 = V(), _v3 = V(), _q = new Quaternion(), _q2 = new Quaternion(), _e = new Euler(), _m = new Matrix4(), _c = new Color(), _s = V();

// Yerleşim (metre)
const TABLE_R = 1.0, TABLE_Y = 0.752, SEAT_R = 1.40, STOOL_Y = 0.43;
const DECK = V(-0.235, TABLE_Y + 0.004, -0.01), PILE = V(0.235, TABLE_Y + 0.004, 0.0);
const CARD_W = 0.36, FAN_SCALE = 0.42, PODIUM = V(0, 0.78, -4.7), WALL_R = 7.7;
const NEUTRAL = '#8f7bff';

// ================================================================================================
// Yardımcı üreticiler
class Merger {
  constructor() { this.list = []; }
  add(g, color, at = [0, 0, 0], rot = [0, 0, 0], scale = [1, 1, 1], shade = null) {
    const c = new Color(color), n = g.attributes.position.count, a = new Float32Array(n * 3), p = g.attributes.position;
    for (let i = 0; i < n; i++) { const k = shade ? shade(p.getX(i), p.getY(i), p.getZ(i)) : 1; a[i * 3] = c.r * k; a[i * 3 + 1] = c.g * k; a[i * 3 + 2] = c.b * k; }
    g.setAttribute('color', new BufferAttribute(a, 3)); g.deleteAttribute('uv');
    g.applyMatrix4(_m.compose(_v.set(...at), _q.setFromEuler(_e.set(rot[0], rot[1], rot[2], 'YXZ')), _s.set(...scale)));
    this.list.push(g); return this;
  }
  build() { const g = mergeGeometries(this.list); for (const x of this.list) x.dispose(); this.list = []; return g; }
}
const box = (x, y, z) => new BoxGeometry(x, y, z);
const cyl = (r0, r1, h, s = 16, open = false) => new CylinderGeometry(r0, r1, h, s, 1, open);

function makeCanvas(w, h) { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; }
function toTexture(canvas, aniso = 4) { const t = new CanvasTexture(canvas); t.colorSpace = SRGBColorSpace; t.anisotropy = aniso; t.minFilter = LinearMipmapLinearFilter; t.magFilter = LinearFilter; return t; }

function floorTexture(size) {
  const c = makeCanvas(size, size), x = c.getContext('2d'), rng = makeRng(90210), R = size / 2, m = R / 8; // m: 1 metre
  x.fillStyle = '#0d0b14'; x.fillRect(0, 0, size, size); x.translate(R, R);
  const rings = [0, 1.55, 2.95, 4.35, 5.9, 7.7];
  for (let i = 0; i < rings.length - 1; i++) {
    const n = [6, 12, 18, 24, 30][i], r0 = rings[i] * m, r1 = rings[i + 1] * m, off = i * 0.21;
    for (let k = 0; k < n; k++) {
      const a0 = off + (k / n) * TAU, a1 = off + ((k + 1) / n) * TAU, g = 0.010, tone = 30 + rng.range(-5, 8);
      x.beginPath(); x.arc(0, 0, r1 - 2, a0 + g / (i + 1), a1 - g / (i + 1)); if (r0 > 0) x.arc(0, 0, r0 + 2, a1 - g / (i + 1), a0 + g / (i + 1), true); else x.lineTo(0, 0); x.closePath();
      x.fillStyle = `rgb(${tone + 8},${tone + 3},${tone + 21})`; x.fill();
      x.save(); x.clip(); x.strokeStyle = 'rgba(255,255,255,0.05)'; x.lineWidth = 3; x.stroke();
      for (let j = 0; j < 7; j++) { const a = rng.range(a0, a1), r = rng.range(r0, r1), l = rng.range(0.05, 0.5) * m, b = rng.range(0, TAU); x.strokeStyle = `rgba(${rng.chance(0.5) ? '0,0,0' : '190,175,225'},${rng.range(0.03, 0.10)})`; x.lineWidth = rng.range(0.6, 2.2); x.beginPath(); x.moveTo(cos(a) * r, sin(a) * r); x.lineTo(cos(a) * r + cos(b) * l, sin(a) * r + sin(b) * l); x.stroke(); }
      x.restore();
      for (const rr of [r0 + 0.10 * m, r1 - 0.10 * m]) if (rr > 0.5 * m) { const a = (a0 + a1) / 2; x.fillStyle = 'rgba(0,0,0,0.45)'; x.beginPath(); x.arc(cos(a) * rr, sin(a) * rr, 0.022 * m, 0, 7); x.fill(); }
    }
  }
  // ikaz bandı: 3,1 m halkası, aşınmış boya
  for (let k = 0; k < 96; k++) { const a = (k / 96) * TAU; x.save(); x.rotate(a); x.globalAlpha = rng.range(0.35, 0.8); x.fillStyle = k % 2 ? '#c99a2c' : '#141019'; x.beginPath(); x.moveTo(3.06 * m, 0); x.lineTo(3.24 * m, 0.10 * m); x.lineTo(3.24 * m, 0.27 * m); x.lineTo(3.06 * m, 0.17 * m); x.fill(); x.restore(); }
  // eski lekeler: burada daha önce de oynanmış
  for (let i = 0; i < 26; i++) { const a = rng.range(0, TAU), r = rng.range(1.4, 6.8) * m, s = rng.range(0.08, 0.5) * m, g = x.createRadialGradient(cos(a) * r, sin(a) * r, 0, cos(a) * r, sin(a) * r, s); g.addColorStop(0, `rgba(${rng.chance(0.4) ? '70,8,16' : '4,3,8'},${rng.range(0.18, 0.42)})`); g.addColorStop(1, 'rgba(0,0,0,0)'); x.fillStyle = g; x.beginPath(); x.arc(cos(a) * r, sin(a) * r, s, 0, 7); x.fill(); }
  const v = x.createRadialGradient(0, 0, 2 * m, 0, 0, 7.8 * m); v.addColorStop(0, 'rgba(0,0,0,0)'); v.addColorStop(1, 'rgba(3,2,8,0.62)'); x.fillStyle = v; x.fillRect(-R, -R, size, size);
  return c;
}
function feltTexture(size) {
  const c = makeCanvas(size, size), x = c.getContext('2d'), rng = makeRng(777), R = size / 2;
  x.translate(R, R); const g = x.createRadialGradient(0, 0, R * 0.1, 0, 0, R); g.addColorStop(0, '#33284f'); g.addColorStop(0.7, '#231b3a'); g.addColorStop(1, '#150f26'); x.fillStyle = g; x.fillRect(-R, -R, size, size);
  for (let i = 0; i < size * 14; i++) { x.fillStyle = `rgba(${rng.chance(0.5) ? '255,255,255' : '0,0,0'},${rng.range(0.012, 0.05)})`; x.fillRect(rng.range(-R, R), rng.range(-R, R), 1.4, 1.4); }
  x.strokeStyle = 'rgba(190,165,255,0.34)'; x.lineWidth = size * 0.004; x.beginPath(); x.arc(0, 0, R * 0.955, 0, 7); x.stroke();
  x.setLineDash([size * 0.014, size * 0.012]); x.strokeStyle = 'rgba(190,165,255,0.22)'; x.beginPath(); x.arc(0, 0, R * 0.92, 0, 7); x.stroke(); x.setLineDash([]);
  COLOR_IDS.forEach((id, i) => { const a = PI / 4 + i * PI / 2; x.globalAlpha = 0.62; drawSymbol(x, COLORS[id].sym, cos(a) * R * 0.835, sin(a) * R * 0.835, R * 0.066, COLORS[id].hex, { angle: a + PI / 2 }); });
  x.globalAlpha = 1; // kart yuvaları
  const m = R / 0.94;
  for (const p of [DECK, PILE]) { const w = CARD_W * 1.12 * m, h = CARD_W * 1.62 * m, px = p.x * m - w / 2, py = p.z * m - h / 2, n = w * 0.12; x.beginPath(); x.moveTo(px + n, py); x.arcTo(px + w, py, px + w, py + h, n); x.arcTo(px + w, py + h, px, py + h, n); x.arcTo(px, py + h, px, py, n); x.arcTo(px, py, px + w, py, n); x.closePath(); x.fillStyle = 'rgba(8,4,18,0.45)'; x.fill(); x.strokeStyle = 'rgba(190,165,255,0.30)'; x.lineWidth = size * 0.004; x.stroke(); }
  return c;
}
function chevronTexture() {
  const c = makeCanvas(128, 64), x = c.getContext('2d');
  x.fillStyle = '#fff'; x.beginPath(); x.moveTo(26, 8); x.lineTo(62, 8); x.lineTo(98, 32); x.lineTo(62, 56); x.lineTo(26, 56); x.lineTo(62, 32); x.closePath(); x.fill();
  const t = toTexture(c); t.wrapS = RepeatWrapping; t.repeat.set(16, 1); return t;
}
function glowTexture() {
  const c = makeCanvas(128, 128), x = c.getContext('2d'), g = x.createRadialGradient(64, 64, 2, 64, 64, 64);
  g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(0.35, 'rgba(255,255,255,0.42)'); g.addColorStop(0.7, 'rgba(255,255,255,0.10)'); g.addColorStop(1, 'rgba(255,255,255,0)');
  x.fillStyle = g; x.fillRect(0, 0, 128, 128); return toTexture(c);
}
function signTexture() {
  const c = makeCanvas(1024, 256), x = c.getContext('2d'), text = 'SON KART', h = 150 * min(1, 900 / letteringWidth(text, 150));
  x.fillStyle = '#000'; x.fillRect(0, 0, 1024, 256);
  for (const [blur, a] of [[46, 0.9], [20, 1]]) { x.shadowColor = '#ff4a2e'; x.shadowBlur = blur; x.globalAlpha = a; drawLettering(x, text, 512, 128, h, { face: '#ff7a52' }); }
  x.shadowBlur = 0; x.globalAlpha = 1; drawLettering(x, text, 512, 128, h, { face: '#ffe9d6' });
  return toTexture(c);
}
function burstCanvas(text, color) {
  const c = makeCanvas(512, 256), x = c.getContext('2d'), n = 22;
  x.translate(256, 128); x.lineJoin = 'round';
  for (const [k, col] of [[1, '#120c1c'], [0.92, color], [0.80, '#fff6e4']]) { x.beginPath(); for (let i = 0; i < n * 2; i++) { const a = (i / (n * 2)) * TAU, r = (i % 2 ? 0.76 : 1) * k; x.lineTo(cos(a) * 250 * r, sin(a) * 122 * r); } x.closePath(); x.fillStyle = col; x.fill(); }
  const known = [...text].every((ch) => 'SONKART!+ 0123456789'.includes(ch));
  if (known) drawLettering(x, text, 0, 0, min(84, 84 * 350 / letteringWidth(text, 84)), { face: '#ff4a26' });
  else { x.fillStyle = '#1b1024'; x.textAlign = 'center'; x.textBaseline = 'middle'; let s = 78; x.font = `900 ${s}px system-ui, sans-serif`; while (s > 20 && x.measureText(text).width > 340) { s -= 4; x.font = `900 ${s}px system-ui, sans-serif`; } x.fillText(text, 0, 4); }
  return c;
}

// Toplamalı ışık lekeleri: ucuz "bloom". Hepsi tek çizim çağrısı.
class Glow {
  constructor(cap) {
    const g = new InstancedBufferGeometry(); g.setAttribute('position', new BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3)); g.setIndex([0, 1, 2, 0, 2, 3]);
    this.pos = new InstancedBufferAttribute(new Float32Array(cap * 4), 4); this.col = new InstancedBufferAttribute(new Float32Array(cap * 3), 3);
    this.pos.setUsage(DynamicDrawUsage); this.col.setUsage(DynamicDrawUsage); g.setAttribute('aPos', this.pos); g.setAttribute('aCol', this.col); g.instanceCount = 0;
    this.mat = new ShaderMaterial({ transparent: true, depthWrite: false, blending: AdditiveBlending,
      vertexShader: 'attribute vec4 aPos; attribute vec3 aCol; varying vec2 vP; varying vec3 vC; void main(){ vP=position.xy; vC=aCol; vec4 p=viewMatrix*vec4(aPos.xyz,1.0); p.xy+=position.xy*aPos.w; gl_Position=projectionMatrix*p; }',
      fragmentShader: 'varying vec2 vP; varying vec3 vC; void main(){ float r=length(vP); float a=max(0.0,1.0-r); a=a*a*(0.55+0.45*a); gl_FragColor=vec4(vC*a,1.0); }' });
    this.mesh = new Mesh(g, this.mat); this.mesh.frustumCulled = false; this.mesh.renderOrder = 5; this.cap = cap; this.fixed = []; this.flashes = []; this.t = 0;
    const rng = makeRng(808); this.motes = Array.from({ length: 26 }, () => ({ a: rng.range(0, TAU), r: sqrt(rng.next()) * 2.6, y: rng.range(0.9, 4.2), s: rng.range(0.012, 0.034), v: rng.range(0.03, 0.12) })); this.moteC = new Color('#ffe3bd').convertLinearToSRGB();
  }
  add(x, y, z, size, color, k = 1) { const f = { p: V(x, y, z), size, c: new Color(color).convertLinearToSRGB(), k, pulse: 1 }; this.fixed.push(f); return f; }
  flash(p, size, color, dur = 0.35, k = 1) { if (this.flashes.length < 12) this.flashes.push({ p: p.clone(), size, c: new Color(color).convertLinearToSRGB(), k, t: 0, dur }); }
  update(dt) {
    let i = 0; const P = this.pos.array, C = this.col.array;
    const put = (p, s, c, k) => { if (i >= this.cap || k < 0.004) return; P[i * 4] = p.x; P[i * 4 + 1] = p.y; P[i * 4 + 2] = p.z; P[i * 4 + 3] = s; C[i * 3] = c.r * k; C[i * 3 + 1] = c.g * k; C[i * 3 + 2] = c.b * k; i++; };
    this.t += dt; for (const m of this.motes) { m.a += m.v * dt; m.y += m.v * dt * 0.8; if (m.y > 4.4) m.y = 0.9; put(_v.set(cos(m.a) * m.r, m.y, sin(m.a) * m.r), m.s, this.moteC, 0.5 * (0.5 + 0.5 * sin(this.t * 1.3 + m.a * 9)) * min(1, (4.4 - m.y) * 2)); }
    for (const f of this.fixed) put(f.p, f.size, f.c, f.k * f.pulse);
    for (let j = this.flashes.length - 1; j >= 0; j--) { const f = this.flashes[j]; f.t += dt; const u = f.t / f.dur; if (u >= 1) { this.flashes.splice(j, 1); continue; } put(f.p, f.size * (0.5 + 0.8 * u), f.c, f.k * (1 - u) * (1 - u)); }
    this.mesh.geometry.instanceCount = i; this.pos.needsUpdate = this.col.needsUpdate = true;
  }
}

// Sahte hacimsel ışık huzmeleri (tek InstancedMesh)
class Beams {
  constructor(cap) {
    const g = new CylinderGeometry(0.045, 1, 1, 28, 1, true); g.translate(0, -0.5, 0); // tepe orijinde, -Y'ye açılır
    const m = new ShaderMaterial({ transparent: true, depthWrite: false, side: DoubleSide, blending: AdditiveBlending,
      vertexShader: 'varying vec3 vN; varying vec3 vE; varying float vH; varying vec3 vC; void main(){ vH=-position.y; vC=instanceColor; vec4 p=modelViewMatrix*instanceMatrix*vec4(position,1.0); mat3 k=mat3(modelViewMatrix*instanceMatrix); vN=normalize(k*vec3(normal.x,0.0,normal.z)); vE=normalize(-p.xyz); gl_Position=projectionMatrix*p; }',
      fragmentShader: 'varying vec3 vN; varying vec3 vE; varying float vH; varying vec3 vC; void main(){ float f=pow(abs(dot(normalize(vN),normalize(vE))),1.7); float h=pow(1.0-vH,1.35)*smoothstep(0.0,0.06,vH); gl_FragColor=vec4(vC*f*h,1.0); }' });
    this.mesh = new InstancedMesh(g, m, cap); this.mesh.frustumCulled = false; this.mesh.renderOrder = 4; this.mesh.instanceMatrix.setUsage(DynamicDrawUsage);
    this.cap = cap; for (let i = 0; i < cap; i++) this.set(i, V(0, -50, 0), V(0, -51, 0), 0.01, _c.set(0), 0);
  }
  set(i, from, to, radius, color, k) {
    const d = _v.copy(to).sub(from), L = max(0.01, d.length()); d.divideScalar(L);
    this.mesh.setMatrixAt(i, _m.compose(from, _q.setFromUnitVectors(_v2.set(0, -1, 0), d), _s.set(radius, L, radius)));
    this.mesh.setColorAt(i, _c.copy(color).convertLinearToSRGB().multiplyScalar(k)); this.mesh.instanceMatrix.needsUpdate = true; this.mesh.instanceColor.needsUpdate = true;
  }
}

// Konfeti: tamamı ekran kartında hesaplanır
function makeConfetti(n) {
  const g = new InstancedBufferGeometry(); g.setAttribute('position', new BufferAttribute(new Float32Array([-1, -0.55, 0, 1, -0.55, 0, 1, 0.55, 0, -1, 0.55, 0]), 3)); g.setIndex([0, 1, 2, 0, 2, 3]);
  const a = new Float32Array(n * 4), c = new Float32Array(n * 3), rng = makeRng(4242), cols = [...COLOR_IDS.map((k) => COLORS[k].hex), '#ffd23c', '#ffffff'];
  for (let i = 0; i < n; i++) { const r = sqrt(rng.next()) * 6.2, t = rng.range(0, TAU); a.set([cos(t) * r, sin(t) * r - 2.0, rng.next(), rng.range(0.6, 1.5)], i * 4); const k = _c.set(rng.pick(cols)).convertLinearToSRGB(); c.set([k.r, k.g, k.b], i * 3); }
  g.setAttribute('aB', new InstancedBufferAttribute(a, 4)); g.setAttribute('aC', new InstancedBufferAttribute(c, 3)); g.instanceCount = n;
  const m = new ShaderMaterial({ side: DoubleSide, uniforms: { uT: { value: 0 }, uOn: { value: 0 } },
    vertexShader: `attribute vec4 aB; attribute vec3 aC; uniform float uT,uOn; varying vec3 vC;
      void main(){ float H=8.0, q=fract(aB.z+uT*aB.w*0.115), ph=aB.z*40.0; float y=H*(1.0-q); float w=uT*(2.0+aB.w*3.0)+ph;
      vec3 p=vec3(aB.x+sin(w*0.6)*0.28,y,aB.y+cos(w*0.5)*0.24); float near=smoothstep(1.1,2.4,distance(p,cameraPosition)); float a=w*1.7,b=w; vec3 s=position*0.036*aB.w*near;
      s=vec3(s.x*cos(b),s.y*cos(a)-s.x*sin(b)*sin(a),s.y*sin(a)+s.x*sin(b)*cos(a)); float on=step(fract(aB.z*7.13),uOn);
      vC=aC*(0.55+0.45*abs(sin(a))); gl_Position=projectionMatrix*viewMatrix*vec4(p+s*on,1.0); if(on<0.5) gl_Position=vec4(2.0,2.0,2.0,1.0); }`,
    fragmentShader: 'varying vec3 vC; void main(){ gl_FragColor=vec4(vC,1.0); }' });
  const mesh = new Mesh(g, m); mesh.frustumCulled = false; mesh.visible = false; return mesh;
}

// Seyirci: karanlıkta ışıldayan gözler. Tek çizim çağrısı, zıplama tepe gölgelendiricide.
function makeCrowd(n) {
  const parts = [], tag = (g, k) => { const a = new Float32Array(g.attributes.position.count).fill(k); g.setAttribute('aK', new BufferAttribute(a, 1)); g.deleteAttribute('uv'); parts.push(g); };
  tag(new SphereGeometry(0.20, 9, 7).translate(0, 0.42, 0), 0); tag(new SphereGeometry(0.27, 9, 6).scale(1.15, 1, 0.75).translate(0, 0.02, 0), 0);
  for (const x of [-0.075, 0.075]) tag(new CircleGeometry(0.038, 8).translate(x, 0.45, 0.205), 1);
  const base = mergeGeometries(parts); for (const p of parts) p.dispose();
  const g = new InstancedBufferGeometry(); g.index = base.index; for (const k of ['position', 'normal', 'aK']) g.setAttribute(k, base.attributes[k]);
  const a = new Float32Array(n * 4), b = new Float32Array(n * 4), rng = makeRng(31337);
  for (let i = 0; i < n; i++) { const row = i % 3, t = (floor(i / 3) + 0.33 * row + rng.range(-0.2, 0.2)) / Math.ceil(n / 3) * TAU, r = 8.75 + row * 1.15; a.set([sin(t) * r, 1.00 + row * 0.60 + rng.range(-0.08, 0.08), cos(t) * r, t + PI], i * 4); b.set([rng.next(), rng.range(0.85, 1.25), rng.next(), rng.next()], i * 4); }
  g.setAttribute('aP', new InstancedBufferAttribute(a, 4)); g.setAttribute('aR', new InstancedBufferAttribute(b, 4)); g.instanceCount = n;
  const m = new ShaderMaterial({ uniforms: { uT: { value: 0 }, uHype: { value: 0 }, uBeat: { value: 0 }, uTint: { value: new Color('#6a4dff') } },
    vertexShader: `attribute float aK; attribute vec4 aP,aR; uniform float uT,uHype,uBeat; varying float vK,vL,vB; varying vec3 vS;
      void main(){ float c=cos(aP.w),s=sin(aP.w); vec3 p=position*aR.y; float sway=sin(uT*(0.7+aR.x)+aR.z*6.28)*0.05; float hop=abs(sin((uBeat+aR.x*0.35)*3.14159))*uHype*0.34*(0.4+aR.w);
      p.x+=sway*p.y; p=vec3(p.x*c+p.z*s,p.y+hop,-p.x*s+p.z*c)+aP.xyz; vec3 n=vec3(normal.x*c+normal.z*s,normal.y,-normal.x*s+normal.z*c);
      vec3 V=normalize(cameraPosition-p); vL=pow(1.0-abs(dot(n,V)),2.0)*0.5+max(0.0,n.y)*0.18+max(0.0,dot(n,normalize(vec3(-p.x,1.0,-p.z))))*0.22; vK=aK; vB=step(0.035,fract(uT*(0.11+aR.x*0.12)+aR.z)); vS=vec3(aR.x,aR.z,aR.w); gl_Position=projectionMatrix*viewMatrix*vec4(p,1.0); }`,
    fragmentShader: `uniform vec3 uTint; uniform float uHype; varying float vK,vL,vB; varying vec3 vS; void main(){ vec3 body=mix(vec3(0.035,0.026,0.06),uTint,0.0)+uTint*vL*(0.30+uHype*0.45); vec3 eye=mix(vec3(1.0,0.86,0.45),vec3(1.0,0.45,0.35),step(0.8,vS.x))*(0.55+0.45*uHype)*vB; gl_FragColor=vec4(mix(body,eye,vK),1.0); }` });
  const mesh = new Mesh(g, m); mesh.frustumCulled = false; return mesh;
}

// ================================================================================================
// Kartlar: tek doku atlası + tek InstancedMesh (kart başına çizim çağrısı yok)
const COLS = 8, ROWS = 10, FACE_KEYS = [];
for (const c of COLOR_IDS) for (const v of [...NUMBERS, ...ACTIONS, ...PARTY]) FACE_KEYS.push([{ c, v }, null]);
for (const v of ['wild', '+4']) for (const c of [null, ...COLOR_IDS]) FACE_KEYS.push([{ c: null, v }, c]);
const TILE = new Map(FACE_KEYS.map(([k, c], i) => [`${k.c}|${k.v}|${c}`, i])), BACK_TILE = FACE_KEYS.length;
function tileOf(card, color) {
  if (!card) return BACK_TILE;
  const key = isWild(card) ? `null|${card.v}|${COLORS[color] ? color : COLORS[card.c] ? card.c : null}` : `${card.c}|${card.v}|null`;
  return TILE.get(key) ?? BACK_TILE;
}
class CardField {
  constructor(tilePx, cap, aniso) {
    this.w = tilePx; this.h = Math.round(tilePx * 1.5); this.canvas = makeCanvas(tilePx * COLS, this.h * ROWS); this.ctx = this.canvas.getContext('2d');
    this.ctx.fillStyle = '#0c0c11'; this.ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);
    this.tex = toTexture(this.canvas, aniso); this.done = new Uint8Array(BACK_TILE + 1); this.next = 0; this.dirty = false;
    // ön ve arka yüz ayrı levhalar: arkası görünmeyen levha elenir
    const r = CARD_ROUND, pts = []; const arc = (cx, cy, a0) => { for (let i = 0; i <= 3; i++) { const a = a0 + (i / 3) * PI / 2; pts.push([cx + cos(a) * r, cy + sin(a) * r]); } };
    arc(0.5 - r, 0.75 - r, 0); arc(-0.5 + r, 0.75 - r, PI / 2); arc(-0.5 + r, -0.75 + r, PI); arc(0.5 - r, -0.75 + r, -PI / 2);
    const P = [], N = [], U = [], S = [], I = [];
    for (const side of [0, 1]) { const o = P.length / 3, f = side ? -1 : 1; for (const [x, y] of [[0, 0], ...pts]) { P.push(x * f, y, 0.004 * f); N.push(0, 0, f); U.push(x + 0.5, y / 1.5 + 0.5); S.push(side); } for (let i = 1; i <= pts.length; i++) I.push(o, o + i, o + (i % pts.length) + 1); }
    const g = new BufferGeometry(); g.setAttribute('position', new BufferAttribute(new Float32Array(P), 3)); g.setAttribute('normal', new BufferAttribute(new Float32Array(N), 3)); g.setAttribute('uv', new BufferAttribute(new Float32Array(U), 2)); g.setAttribute('aSide', new BufferAttribute(new Float32Array(S), 1)); g.setIndex(I);
    this.tile = new InstancedBufferAttribute(new Float32Array(cap), 1); this.tile.setUsage(DynamicDrawUsage); g.setAttribute('aTile', this.tile);
    const m = this.mat = new MeshStandardMaterial({ map: this.tex, emissiveMap: this.tex, emissive: 0xffffff, emissiveIntensity: 0.34, roughness: 0.42, metalness: 0.05 });
    m.onBeforeCompile = (sh) => {
      sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute float aTile; attribute float aSide;')
        .replace('#include <uv_vertex>', `#include <uv_vertex>\n{ float t = aSide > 0.5 ? ${BACK_TILE}.0 : aTile; vec2 cell = vec2( mod( t, ${COLS}.0 ), ${ROWS - 1}.0 - floor( t / ${COLS}.0 ) ); vec2 k = ( cell + 0.006 + uv * 0.988 ) / vec2( ${COLS}.0, ${ROWS}.0 ); vMapUv = k; vEmissiveMapUv = k; }`);
    };
    this.mesh = new InstancedMesh(g, m, cap); this.mesh.instanceMatrix.setUsage(DynamicDrawUsage); this.mesh.frustumCulled = false; this.mesh.castShadow = true; this.mesh.receiveShadow = true; this.mesh.count = 0; this.cap = cap; this._paint(BACK_TILE); this.tex.needsUpdate = true;
  }
  _paint(i) { if (this.done[i]) return; this.done[i] = 1; const [card, color] = FACE_KEYS[i] || [null, null], x = (i % COLS) * this.w, y = floor(i / COLS) * this.h; this.ctx.drawImage(cardCanvas(card, this.w, { color }), x, y, this.w, this.h); this.dirty = true; }
  // Atlas arka planda birkaç kare içinde dolar; hemen gereken yüz anında çizilir.
  warm(n) { while (n-- > 0 && this.next <= BACK_TILE) this._paint(this.next++); if (this.dirty && this.next > BACK_TILE) { this.tex.needsUpdate = true; this.dirty = false; } }
  need(tile) { if (!this.done[tile]) { this._paint(tile); this.tex.needsUpdate = true; } }
  begin() { this.n = 0; }
  put(pos, quat, scale, tile) { if (this.n >= this.cap) return; const s = scale * CARD_W; this.mesh.setMatrixAt(this.n, _m.compose(pos, quat, _s.set(s, s, s))); this.tile.array[this.n++] = tile; }
  end() { this.mesh.count = this.n; this.mesh.instanceMatrix.needsUpdate = true; this.tile.needsUpdate = true; }
}
// Masaya yatmış kart: yüzü yukarı, üstü -Z'ye bakar
const FLAT = new Quaternion().setFromAxisAngle(V(1, 0, 0), -PI / 2), FLAT_DOWN = new Quaternion().setFromAxisAngle(V(1, 0, 0), PI / 2);

// ================================================================================================
// Fizik yüklenemezse ya da patlarsa kullanılan sade ölüm: titrer, döner, devrilir, kan gölü büyür.
class PlainDeath {
  constructor({ scene, character, origin, yaw, audio, plan, onEvent }) {
    this.scene = scene; this.c = character; this.o = origin.clone(); this.yaw = yaw; this.audio = audio; this.t = 0; this.done = false; this.timeScale = 1; this.shake = 0; this.focus = origin.clone().add(V(0, 1.1, 0)); this.onEvent = onEvent;
    this.side = ((plan?.seed ?? 0) & 1) ? 1 : -1; this.F = newFrame(); this.P = restPose(); this.hit = false;
    this.pool = new Mesh(new CircleGeometry(1, 28), new MeshStandardMaterial({ color: '#8c0716', roughness: 0.18, metalness: 0.1 })); this.pool.rotation.x = -PI / 2; this.pool.scale.setScalar(0.001); this.pool.position.copy(origin).add(V(0, 0.006, 0)); scene.add(this.pool);
    character.setFace('scared');
  }
  update(dt) {
    this.t += dt; const t = this.t, F = resetFrame(this.F), k = ease((t - 0.9) / 0.75), sh = (1 - k) * sin(t * 46) * 0.05;
    F.x = sh; F.turn = this.side * 5.2 * k; F.y = lerp(0.89, 0.16, k * k); F.pitch = -1.5 * k; F.chest[2] = sh; F.head[1] = sin(t * 30) * 0.3 * (1 - k);
    for (const s of S2) { const m = sg[s]; F.arm[s][0] = lerp(-2.4, -0.3, k); F.arm[s][2] = lerp(0.5, 1.5, k) * m; F.bend[s] = 0.5; const f = F.foot[s]; f.free = k; f.x = lerp(0.13, 0.26, k) * m; f.z = 0.62 * k; f.lift = 0.04 * k; }
    this.c.setPose(solveFrame(F, this.P)); this.c.group.position.copy(this.o); this.c.group.rotation.set(0, this.yaw, 0);
    this.shake = max(0, this.shake - dt * 2);
    if (k >= 1 && !this.hit) { this.hit = true; this.shake = 0.7; this.c.setFace('dead'); this.audio?.play('thud'); this.audio?.play('splat'); this.onEvent?.({ type: 'dead' }); }
    if (this.hit) this.pool.scale.setScalar(max(0.001, 0.85 * (1 - exp(-(t - 1.6) * 1.3))));
    this.focus.set(0, lerp(1.2, 0.45, k), 0).add(this.o); if (t > 3.6) this.done = true;
  }
  dispose() { this.pool.removeFromParent(); this.pool.geometry.dispose(); this.pool.material.dispose(); }
}

// ================================================================================================
let physics = null; // paylaşılan yükleme sözü
function loadPhysics() { return physics || (physics = import('./death-sim.js').then(async (m) => { await m.initPhysics(); return m; }).catch((e) => { console.warn('Ölüm fiziği yüklenemedi, sade gösteri kullanılacak.', e); physics = null; return null; })); }

// Telefonlar için hafif ışıklandırma: parlama hesabı yok, yalnızca yayınık ışık. Malzemelere dokunmadan bütün gölgelendiricileri ucuzlatır.
let plainLight = false;
function usePlainLight() {
  if (plainLight) return; plainLight = true;
  ShaderChunk.lights_physical_pars_fragment += `
void RE_Direct_Hafif( const in IncidentLight directLight, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in PhysicalMaterial material, inout ReflectedLight reflectedLight ) {
	reflectedLight.directDiffuse += saturate( dot( geometryNormal, directLight.direction ) ) * directLight.color * RECIPROCAL_PI * material.diffuseColor * ( 1.0 - 0.45 * material.metalness );
}
void RE_IndirectDiffuse_Hafif( const in vec3 irradiance, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in PhysicalMaterial material, inout ReflectedLight reflectedLight ) {
	reflectedLight.indirectDiffuse += irradiance * RECIPROCAL_PI * material.diffuseColor * ( 1.0 - 0.45 * material.metalness );
}
#undef RE_Direct
#undef RE_IndirectDiffuse
#undef RE_IndirectSpecular
#define RE_Direct RE_Direct_Hafif
#define RE_IndirectDiffuse RE_IndirectDiffuse_Hafif
`;
}
// Kademe başına en çok kaç piksel çizilir. Kartlar ve yazılar HTML olduğu için hep keskin kalır.
const MAX_PIXELS = { high: Infinity, low: 560000, mini: 330000 }, LOWER = { high: 'low', low: 'mini', mini: 'flat' };

const WARM = ['top', 'hortum', 'avize', 'karadelik'];

export class Stage {
  constructor(canvas, { audio = null, quality = 'high', auto = false, onTier = null } = {}) {
    this.canvas = canvas; this.audio = audio; this.low = quality === 'low' || quality === 'mini'; this.quality = this.low ? 'low' : 'high'; this.tier = quality === 'mini' ? 'mini' : this.quality; this.auto = auto; this.onTier = onTier;
    setDetail(this.low ? 0.6 : 1); if (this.low) usePlainLight();
    const r = this.renderer = new WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance', alpha: false, stencil: false });
    r.outputColorSpace = SRGBColorSpace; r.toneMapping = ACESFilmicToneMapping; r.toneMappingExposure = 1.12; r.shadowMap.enabled = true; r.shadowMap.type = PCFShadowMap; r.info.autoReset = true;
    this.maxDpr = this.low ? 1.5 : 2; this.dprScale = 1; this.badT = 0; this.stuck = 0; this.tick = 0; this.touch = matchMedia('(pointer: coarse)').matches;
    this.scene = new Scene(); this.scene.background = new Color('#07050d'); this.scene.fog = new Fog('#0a0714', 9, 26);
    this.camera = new PerspectiveCamera(40, 1, 0.1, 60); this.camera.position.set(0, 3.4, 4.4);
    this.t = 0; this.last = 0; this.bottom = 0; this.swept = false; this.lost = false; this.disposed = false; this.errAt = 0;
    this.actors = new Map(); this.order = []; this.turn = null; this.dir = 1; this.dirVis = 1; this.dirSpin = 0; this.tension = null;
    this.accent = new Color(NEUTRAL); this.accentTo = new Color(NEUTRAL); this.color = null;
    this.discards = []; this.flights = []; this.scatter = []; this.deckCount = null; this.played = 0; this.deckVis = 0; this.bursts = []; this.sims = []; this.show = null; this.pendingPlayers = null;
    this.hype = 0; this.hypeTo = 0; this.danceT = 0; this.beat = 0; this.bpm = 0; this.shake = 0;
    this.cam = { p: V(0, 3.4, 4.4), l: V(0, 0.8, 0), f: 40, off: new Vector2(), roll: 0 }; this.shot = null; this.fit = null;
    this.myR = 1.74;
    this._arena(); this._table(); this._lights(); this._applyTier();
    this.resize();
    this.camera.position.copy(this.fit.p); this.cam.p.copy(this.fit.p); this.cam.l.copy(this.fit.l); this.cam.f = this.fit.f; this.cam.off.copy(this.fit.off); this._applyCamera(0);

    this._onLost = (e) => { e.preventDefault(); this.lost = true; };
    this._onBack = () => { this.lost = false; this.last = 0; this.cards.tex.needsUpdate = true; };
    canvas.addEventListener('webglcontextlost', this._onLost); canvas.addEventListener('webglcontextrestored', this._onBack);
    this._onVis = () => { this.last = 0; }; document.addEventListener('visibilitychange', this._onVis);
    this._loop = this._loop.bind(this); this.raf = requestAnimationFrame(this._loop);
    // fiziği erkenden, ama ilk kareleri takıltmadan yükle
    this.preload = setTimeout(() => { this._warmUp().catch((e) => { console.warn('Isınma atlandı:', e); this._warmEnd(); }); }, this.low ? 2200 : 900);
  }

  // ---------------------------------------------------------------- görüntü kademesi
  _applyTier() {
    const mini = this.tier === 'mini', low = this.tier !== 'high';
    this.key.castShadow = !mini; this.renderer.shadowMap.autoUpdate = !low; this.renderer.shadowMap.needsUpdate = true;
    if (low && this.key.shadow.mapSize.x > 1024) { this.key.shadow.mapSize.setScalar(1024); this.key.shadow.map?.dispose(); this.key.shadow.map = null; }
    this.crowd.geometry.instanceCount = mini ? 36 : low ? 72 : 150; if (low) this.maxDpr = 1.5;
  }
  setTier(tier) { if (tier === this.tier || !MAX_PIXELS[tier]) return; this.tier = tier; this.low = tier !== 'high'; if (this.low) this.quality = 'low'; this.dprScale = 1; this.noAdapt = false; this.trial = null; this._applyTier(); this._shadowBudget(); this.resize(); }
  // Ayar "Otomatik" ise kare hızı belirgin düşünce bir alt kademeye iner; en altta düz masa vardır.
  // Seyrek kare her zaman yavaş cihaz demek değildir: arkada kalan ya da üstü örtülen pencerede tarayıcı kareyi kendisi kısar
  // (RTX'li bilgisayarda saniyede 1 kare görüldü). İnmeden önce bir karenin gerçekte kaç ms sürdüğü ölçülür; readPixels çizimin bitmesini bekletir.
  _slow() {
    const gl = this.renderer.getContext(), px = new Uint8Array(4); let best = 1e9;
    for (let i = 0; i < 2; i++) { const t = performance.now(); this.renderer.render(this.scene, this.camera); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); best = min(best, performance.now() - t); }
    return best > 22;
  }
  _stepDown() {
    const next = LOWER[this.tier]; if (!this.auto || (next === 'flat' && this.show)) return;
    if (!this._slow()) { this.badT = 0; this.stuck = 0; this.slowT = 0; return; }
    this.badT = 0; this.stuck = 0; if (next !== 'flat') this.setTier(next); this.onTier?.(next);
  }

  // ---------------------------------------------------------------- kurulum
  _arena() {
    const S = this.scene, low = this.low, lit = new Merger(), neon = new Merger();
    const floor3 = new Mesh(new CircleGeometry(8, 64), new MeshStandardMaterial({ map: toTexture(floorTexture(low ? 1024 : 2048), 8), roughness: 0.50, metalness: 0.18 }));
    floor3.rotation.x = -PI / 2; floor3.receiveShadow = true; S.add(floor3); this.floor = floor3;
    this.glow = new Glow(72);
    const N = 12, steel = '#6a5c9c', dark = '#2f2748';
    for (let i = 0; i < N; i++) { // çevre duvarı: paneller, ikaz üçgenleri, üst boru
      const a = ((i + 0.5) / N) * TAU, w = 2 * WALL_R * tan(PI / N) * 1.005, at = (y, r = WALL_R) => [sin(a) * r, y, cos(a) * r], rot = [0, a, 0];
      lit.add(box(w, 0.84, 0.22), steel, at(0.42), rot, [1, 1, 1], (x, y) => 0.45 + 0.55 * (y + 0.42));
      lit.add(box(w * 0.80, 0.42, 0.06), dark, at(0.40, WALL_R - 0.12), rot);
      for (let k = -2; k <= 2; k++) lit.add(box(0.12, 0.46, 0.03), k % 2 ? '#f0b23a' : '#4a4070', [sin(a) * (WALL_R - 0.15) + cos(a) * k * w * 0.13, 0.40, cos(a) * (WALL_R - 0.15) - sin(a) * k * w * 0.13], [0, a, 0.55]);
      neon.add(box(w * 0.97, 0.035, 0.05), i % 2 ? '#7a4dff' : '#ff3d6e', at(0.87, WALL_R - 0.06), rot);
      for (let k = 0; k < 3; k++) lit.add(box(w * (1.18 + k * 0.15), 0.55, 1.12), '#241c3c', at(0.42 + k * 0.58, WALL_R + 0.85 + k * 1.15), rot); // tribün basamakları
    }
    for (let i = 0; i < 8; i++) { // sütunlar: element renkli neon tüpler
      const a = ((i + 0.5) / 8) * TAU, c = COLORS[COLOR_IDS[i % 4]].hex, x = sin(a) * (WALL_R - 0.35), z = cos(a) * (WALL_R - 0.35), rot = [0, a, 0];
      lit.add(box(0.46, 5.6, 0.40), '#3c3260', [x, 2.8, z], rot); lit.add(box(0.66, 0.36, 0.60), steel, [x, 0.18, z], rot); lit.add(box(0.62, 0.26, 0.56), steel, [x, 5.5, z], rot);
      for (const y of [1.2, 2.6, 4.0]) lit.add(box(0.54, 0.08, 0.46), '#3a3355', [x, y, z], rot);
      const nx = sin(a) * (WALL_R - 0.62), nz = cos(a) * (WALL_R - 0.62); neon.add(cyl(0.032, 0.032, 3.9, 8), c, [nx, 2.9, nz]);
      for (const y of [0.9, 4.9]) lit.add(cyl(0.05, 0.05, 0.12, 8), '#544c70', [nx, y, nz]);
      for (const y of [1.6, 2.9, 4.2]) this.glow.add(nx, y, nz, 1.25, c, 0.30).pillar = i;
    }
    // tavan halkası: zincirlerle asılı kafes, spot kutuları
    lit.add(new TorusGeometry(3.3, 0.07, 8, 40), '#3a3355', [0, 6.3, 0], [PI / 2, 0, 0]); lit.add(new TorusGeometry(2.95, 0.045, 6, 40), '#3a3355', [0, 6.05, 0], [PI / 2, 0, 0]);
    for (let i = 0; i < 16; i++) { const a = (i / 16) * TAU; lit.add(box(0.05, 0.05, 0.46), '#3a3355', [sin(a) * 3.12, 6.18, cos(a) * 3.12], [i % 2 ? 0.6 : -0.6, a, 0]); }
    for (let i = 0; i < 6; i++) {
      const a = ((i + 0.5) / 6) * TAU, x = sin(a) * 3.12, z = cos(a) * 3.12;
      for (let k = 0; k < 9; k++) lit.add(box(0.035, 0.20, 0.09), '#4a4268', [x, 6.5 + k * 0.17, z], [0, k % 2 ? PI / 2 : 0, 0]);
      lit.add(cyl(0.12, 0.20, 0.36, 12), '#241f38', [x * 0.96, 5.85, z * 0.96], [-0.55 * cos(a), 0, 0.55 * sin(a)]); neon.add(new CircleGeometry(0.17, 14), '#fff1d0', [x * 0.90, 5.68, z * 0.90], [PI / 2 - 0.5 * cos(a), 0, 0.5 * sin(a)]); this.glow.add(x * 0.89, 5.62, z * 0.89, 0.55, '#ffdfa8', 0.5);
    }
    // sallanan kancalı zincirler ve tabela iskeleti
    const rng = makeRng(55); for (let i = 0; i < 7; i++) { const a = rng.range(0, TAU), r = rng.range(4.4, 6.6), L = floor(rng.range(7, 15)), x = sin(a) * r, z = cos(a) * r; for (let k = 0; k < L; k++) lit.add(box(0.03, 0.17, 0.08), '#39324f', [x, 8 - k * 0.14, z], [0, k % 2 ? PI / 2 : 0, 0]); lit.add(new TorusGeometry(0.10, 0.022, 6, 12, PI * 1.4), '#6a6188', [x, 8 - L * 0.14 - 0.06, z], [0, a, 2.4]); }
    lit.add(box(8.4, 0.10, 0.10), steel, [0, 3.72, -8.1]); lit.add(box(8.4, 0.10, 0.10), steel, [0, 6.02, -8.1]); for (const x of [-4.1, -1.4, 1.4, 4.1]) lit.add(box(0.12, 3.4, 0.12), steel, [x, 4.5, -8.2]);
    const L = new Mesh(lit.build(), new MeshStandardMaterial({ vertexColors: true, roughness: 0.6, metalness: 0.35 })); L.receiveShadow = false; S.add(L);
    this.neonMat = new MeshBasicMaterial({ vertexColors: true, toneMapped: false }); S.add(new Mesh(neon.build(), this.neonMat));
    this.sign = new Mesh(new PlaneGeometry(8.2, 2.05), new MeshBasicMaterial({ map: signTexture(), transparent: true, blending: AdditiveBlending, depthWrite: false, toneMapped: false, fog: false })); this.sign.position.set(0, 4.87, -8.0); S.add(this.sign);
    this.signGlow = this.glow.add(0, 4.87, -7.9, 4.6, '#ff4a2e', 0.26);
    // zemindeki vurgu halkaları (etkin rengi taşır)
    const acc = new Merger(); for (const [r0, r1] of [[3.40, 3.43], [6.16, 6.20]]) acc.add(new RingGeometry(r0, r1, 72), '#ffffff', [0, 0.004, 0], [-PI / 2, 0, 0]);
    for (let i = 0; i < 12; i++) { const a = (i / 12) * TAU; acc.add(box(0.035, 0.004, 0.95), '#ffffff', [sin(a) * 5.0, 0.004, cos(a) * 5.0], [0, a, 0], [1, 1, 1], () => 0.55); }
    this.accentMat = new MeshBasicMaterial({ vertexColors: true, color: NEUTRAL, toneMapped: false }); S.add(new Mesh(acc.build(), this.accentMat));
    const refl = [], put = (w, l, x, z, a, col, k, up = 0) => { const g = new PlaneGeometry(w, l), c = new Color(col).multiplyScalar(k), n = g.attributes.position.count, cc = new Float32Array(n * 3); for (let i = 0; i < n; i++) cc.set([c.r, c.g, c.b], i * 3); g.setAttribute('color', new BufferAttribute(cc, 3)); if (up) g.rotateY(a + PI); else { g.rotateX(-PI / 2); g.rotateY(a); } g.translate(x, up || 0.0025, z); refl.push(g); };
    for (let i = 0; i < 8; i++) { const a = ((i + 0.5) / 8) * TAU, c = COLORS[COLOR_IDS[i % 4]].hex; put(1.7, 6.4, sin(a) * 6.1, cos(a) * 6.1, a, c, 0.42); put(0.5, 4.6, sin(a) * 6.2, cos(a) * 6.2, a, c, 0.55); put(1.5, 5.4, sin(a) * (WALL_R - 0.58), cos(a) * (WALL_R - 0.58), a, c, 0.55, 2.9); }
    for (let i = 0; i < N; i++) { const a = ((i + 0.5) / N) * TAU; put(5.2, 2.6, sin(a) * 7.3, cos(a) * 7.3, a, i % 2 ? '#7a4dff' : '#ff3d6e', 0.26); put(5.0, 1.5, sin(a) * (WALL_R - 0.2), cos(a) * (WALL_R - 0.2), a, i % 2 ? '#7a4dff' : '#ff3d6e', 0.60, 0.80); }
    put(7.5, 4.2, 0, -5.9, 0, '#ff4a2e', 0.30); const rg = mergeGeometries(refl); for (const g of refl) g.dispose();
    this.reflMat = new MeshBasicMaterial({ map: glowTexture(), vertexColors: true, transparent: true, blending: AdditiveBlending, depthWrite: false, fog: false }); S.add(Object.assign(new Mesh(rg, this.reflMat), { renderOrder: 1 }));
    this.crowd = makeCrowd(low ? 84 : 150); S.add(this.crowd);
    this.beams = new Beams(8); S.add(this.beams.mesh); S.add(this.glow.mesh);
    this.confetti = makeConfetti(low ? 220 : 520); S.add(this.confetti);
    // kazananın kürsüsü: gösteride yerden yükselir
    const p = new Merger(), hex = (r, h, y, c) => p.add(cyl(r, r * 1.05, h, 6), c, [0, y, 0], [0, PI / 6, 0], [1, 1, 1], (x, yy) => 0.7 + 0.3 * clamp(yy / h + 0.5, 0, 1));
    hex(1.62, 0.26, -0.65, '#2b2446'); hex(1.36, 0.26, -0.39, '#382e5c'); hex(1.12, 0.25, -0.125, '#4a3d78'); p.add(cyl(1.0, 1.0, 0.01, 6), '#1a1430', [0, 0.004, 0], [0, PI / 6, 0]);
    this.podium = new Group(); this.podium.add(Object.assign(new Mesh(p.build(), new MeshStandardMaterial({ vertexColors: true, roughness: 0.42, metalness: 0.35 })), { receiveShadow: true }));
    const pn = new Merger(); for (const [r, y] of [[1.63, -0.53], [1.37, -0.27], [1.13, -0.005]]) for (let i = 0; i < 6; i++) { const a = (i / 6) * TAU + PI / 6 + PI / 6; pn.add(box(r * 0.985, 0.028, 0.028), i % 2 ? '#ffd23c' : '#ff4fa0', [sin(a) * r * 0.866, y, cos(a) * r * 0.866], [0, a, 0]); }
    this.podiumNeon = new MeshBasicMaterial({ vertexColors: true, toneMapped: false }); this.podium.add(new Mesh(pn.build(), this.podiumNeon)); this.podium.visible = false; S.add(this.podium); this.podiumY = 0;
  }

  _table() {
    const T = this.table = new Group(), low = this.low, m = new Merger();
    m.add(cyl(TABLE_R + 0.045, TABLE_R - 0.03, 0.10, 56), '#3b3058', [0, 0.695, 0], [0, 0, 0], [1, 1, 1], (x, y) => 0.6 + 0.4 * (y * 10 + 0.5));
    m.add(new TorusGeometry(TABLE_R - 0.01, 0.042, 10, 64), '#4a3c70', [0, 0.742, 0], [PI / 2, 0, 0]);
    m.add(new LatheGeometry([[0.02, 0.66], [0.30, 0.65], [0.19, 0.52], [0.13, 0.36], [0.16, 0.20], [0.34, 0.09], [0.54, 0.04], [0.56, 0]].map(([x, y]) => new Vector2(x, y)).reverse(), 28), '#2c2444');
    for (let i = 0; i < 6; i++) { const a = (i / 6) * TAU; m.add(box(0.05, 0.07, 0.62), '#241d38', [sin(a) * 0.48, 0.565, cos(a) * 0.48], [-0.24, a, 0]); }
    for (let i = 0; i < 18; i++) { const a = (i / 18) * TAU; m.add(new SphereGeometry(0.014, 6, 5), '#d8a13a', [sin(a) * (TABLE_R + 0.044), 0.70, cos(a) * (TABLE_R + 0.044)]); }
    const body = new Mesh(m.build(), new MeshStandardMaterial({ vertexColors: true, roughness: 0.45, metalness: 0.25 })); body.castShadow = true; body.receiveShadow = true; T.add(body);
    const felt = new Mesh(new CircleGeometry(0.955, 56), new MeshStandardMaterial({ map: toTexture(feltTexture(low ? 512 : 1024), 8), roughness: 0.92 })); felt.rotation.x = -PI / 2; felt.position.y = TABLE_Y - 0.002; felt.receiveShadow = true; T.add(felt);
    this.rimMat = new MeshBasicMaterial({ color: NEUTRAL, toneMapped: false }); const rim = new Mesh(new TorusGeometry(TABLE_R + 0.046, 0.013, 6, 72), this.rimMat); rim.rotation.x = PI / 2; rim.position.y = 0.738; T.add(rim);
    const add = (map, op) => new MeshBasicMaterial({ map, color: NEUTRAL, transparent: true, opacity: op, blending: AdditiveBlending, depthWrite: false, toneMapped: false });
    this.glowMat = add(glowTexture(), 0.5); const gl = new Mesh(new PlaneGeometry(1.75, 1.75), this.glowMat); gl.rotation.x = -PI / 2; gl.position.y = TABLE_Y + 0.001; gl.renderOrder = 1; T.add(gl);
    this.ringTex = chevronTexture(); this.ringMat = add(this.ringTex, 0.75); this.ringMat.side = DoubleSide;
    const g = new RingGeometry(0.635, 0.735, 96, 1), uv = g.attributes.uv; for (let i = 0; i < uv.count; i++) { const row = floor(i / 97); uv.setXY(i, (i % 97) / 96, row); }
    const ring = this.ring = new Mesh(g, this.ringMat); ring.rotation.x = -PI / 2; ring.position.y = TABLE_Y + 0.0025; ring.renderOrder = 2; T.add(ring);
    this.scene.add(T); this.tableV = null;
    // tabureler
    const s = new Merger(); s.add(cyl(0.20, 0.175, 0.07, 20), '#7a2036', [0, STOOL_Y - 0.035, 0]); s.add(new TorusGeometry(0.19, 0.022, 6, 24), '#b98a34', [0, STOOL_Y - 0.06, 0], [PI / 2, 0, 0]); s.add(cyl(0.035, 0.035, STOOL_Y - 0.08, 8), '#544a72', [0, (STOOL_Y - 0.08) / 2, 0]); s.add(cyl(0.05, 0.19, 0.05, 16), '#3a3258', [0, 0.025, 0]);
    this.stools = new InstancedMesh(s.build(), new MeshStandardMaterial({ vertexColors: true, roughness: 0.5, metalness: 0.3 }), 6); this.stools.castShadow = true; this.stools.receiveShadow = true; this.stools.frustumCulled = false; this.stools.count = 0; this.stoolState = []; this.scene.add(this.stools);
    this.cards = new CardField(low ? 176 : 256, 260, min(8, this.renderer.capabilities.getMaxAnisotropy())); this.scene.add(this.cards.mesh);
  }

  _lights() {
    const S = this.scene; S.add(this.hemi = new HemisphereLight('#a9a4ff', '#3a1c34', 1.25));
    const k = this.key = new SpotLight('#ffe9cf', 210, 17, 0.62, 0.75, 1.7); k.position.set(1.3, 7.2, 2.7); k.castShadow = true; k.shadow.mapSize.setScalar(this.low ? 768 : 2048); k.shadow.camera.near = 2.5; k.shadow.camera.far = 14; k.shadow.bias = -0.0006; k.shadow.normalBias = 0.03; k.shadow.radius = this.low ? 1.4 : 2; S.add(k, k.target);
    const f = this.follow = new SpotLight('#ffffff', 0, 14, 0.24, 0.7, 1.6); f.position.set(0, 7, 1.5); S.add(f, f.target);
    this.point = new PointLight(NEUTRAL, 5, 6, 1.8); this.point.position.set(0, 1.35, 0); S.add(this.point);
    this.lightTo = { key: V(0, 0.4, 0), keyPos: V(1.3, 7.2, 2.7), keyI: 210, keyA: 0.62, follow: V(), followI: 0 };
    // etkin oyuncunun ayak dibindeki halka
    this.halo = new Mesh(new RingGeometry(0.34, 0.46, 40), new MeshBasicMaterial({ color: NEUTRAL, transparent: true, opacity: 0, blending: AdditiveBlending, depthWrite: false, toneMapped: false })); this.halo.rotation.x = -PI / 2; this.halo.position.y = 0.008; S.add(this.halo);
  }

  // İlk ölüm takılmasın: fizik yüklenir, birkaç ölüm masa ayağının içinde nokta kadar küçük oynatılır; gölgelendiriciler ve WASM ısınır.
  async _warmUp() {
    const mod = await loadPhysics(); if (!mod || this.disposed || this.warmed || this.show) return; this.warmed = true;
    const g = this.warm = new Group(), sims = this.warmSims = [], nap = (ms) => new Promise((r) => setTimeout(r, ms)), stop = () => this.disposed || this.warm !== g; g.visible = false; g.position.set(0, 0.3, 0); g.scale.setScalar(1e-4); this.scene.add(g);
    for (const cause of WARM) {
      const c = createCharacter({}); g.add(c.group); let sim = null; try { sim = new mod.DeathSim({ scene: g, character: c, origin: V(), yaw: 0, plan: planDeath({ seed: 11, cause }), quality: this.quality, audio: null, onEvent: () => {} }); } catch (e) { console.warn('Isınma ölümü kurulamadı:', cause, e); } sims.push([sim, c]); await nap(30); if (stop()) return;
      for (let i = 0; sim && i < 6; i++) { sim.update(i < 3 ? 1 / 60 : 1 / 30); await nap(16); if (stop()) return; }
    }
    // Ölümlerin kendi kurup sildiği malzeme türleri: görünmez birer eşi hep durur ki gölgelendiricileri her elde yeniden derlenmesin
    const keep = this.keep = new Group(), quad = new PlaneGeometry(1, 1); keep.position.copy(g.position); keep.scale.copy(g.scale); keep.visible = false;
    for (const [Kind, transparent] of [[MeshStandardMaterial, false], [MeshStandardMaterial, true], [MeshBasicMaterial, false], [MeshBasicMaterial, true]]) keep.add(Object.assign(new Mesh(quad, new Kind({ transparent })), { frustumCulled: false })); this.scene.add(keep);
    if (!this.lost) { this.renderer.compile(this.scene, this.camera); await nap(1000); } if (stop()) return; // derlemeyi sürücüye bırak, sonra bir kez çiz
    g.visible = keep.visible = true; g.traverse((o) => { o.frustumCulled = false; }); await nap(120); keep.visible = false; if (!stop()) { this.warmDrawn = true; this._warmEnd(); }
  }
  // Gösteri ısınmayı yarıda keserse kalıntı gizli bekler, birkaç saniye sonra silinir: derlenmiş gölgelendiriciler o gösteride işe yarar.
  _warmEnd() {
    const g = this.warm, sims = this.warmSims; if (!g) return; this.warm = null; this.warmSims = null; g.visible = false; if (this.keep) this.keep.visible = false;
    const clean = () => { clearTimeout(this.warmTimer); this.warmClean = null; for (const [sim, c] of sims) { try { sim?.dispose(); } catch { /* ısınma kalıntısı */ } c.dispose(); } g.removeFromParent(); };
    if (this.warmDrawn || this.disposed) clean(); else { this.warmClean = clean; this.warmTimer = setTimeout(clean, 6000); }
  }

  // ---------------------------------------------------------------- oyuncular
  setPlayers(players, youId) {
    if (this.disposed) return;
    if (this.show) { this.pendingPlayers = [players.map((p) => ({ ...p })), youId]; return; }
    this.pendingPlayers = null;
    const ids = players.map((p) => p.id), at = max(0, ids.indexOf(youId)), order = [...players.slice(at), ...players.slice(0, at)].slice(0, 6);
    for (const [id, a] of this.actors) if (!order.some((p) => p.id === id)) { this._dropActor(a); this.actors.delete(id); }
    const n = order.length;
    order.forEach((p, i) => {
      let a = this.actors.get(p.id); const sig = JSON.stringify(p.avatar ?? null);
      if (!a) { a = this._makeActor(p, sig); this.actors.set(p.id, a); } else if (a.sig !== sig) { a.sig = sig; a.char.setAvatar(p.avatar); }
      const A = [0, 0, 0, 0.84, 1.18, 1.46, 1.68][n], th = i === 0 ? 0 : PI + (n > 2 ? -A + (2 * A * (i - 1)) / (n - 2) : 0), r = i === 0 ? this.myR : SEAT_R; // saat yönü; rakipler karşı yaya toplanır ki yüzleri görünsün
      a.name = p.name; a.you = p.id === youId || (i === 0 && !ids.includes(youId)); a.index = i; a.connected = p.connected !== false; if (Number.isFinite(p.count)) a.count = p.count;
      a.seat.set(-sin(th) * r, 0, cos(th) * r); a.seatYaw = atan2(-a.seat.x, -a.seat.z); a.pos.copy(a.seat); a.yaw = a.seatYaw;
    });
    this.order = order.map((p) => p.id);
    this.stoolState = this.order.map((id) => ({ p: this.actors.get(id).seat.clone(), q: new Quaternion(), v: V(), w: V() }));
    this._shadowBudget(); this.resize();
  }
  _makeActor(p, sig) {
    const char = createCharacter(p.avatar); this.scene.add(char.group);
    return { id: p.id, name: p.name, sig, dance: p.avatar?.dance, char, seat: V(), seatYaw: 0, pos: V(), yaw: 0, cur: newFrame(), tgt: newFrame(), pose: restPose(), count: 0, pending: 0, phase: Math.random() * 9, gest: null, face: null, look: 0, move: null, sim: null, connected: true, act: 'seat', walk: 0, trem: 0, fresh: true, fidget: 2 + Math.random() * 5, glance: null };
  }
  _dropActor(a) { if (a.sim) { try { a.sim.dispose(); } catch { /* sim kendi temizliğini yapamadı */ } this.sims = this.sims.filter((s) => s !== a.sim); } a.char.dispose(); }
  // Düşük kalitede kalabalık masada yalnızca büyük parçalar gölge düşürür (çizim çağrısı bütçesi)
  _shadowBudget() {
    const n = this.order.length, big = ['head', 'chest', 'upperArmL', 'upperArmR', 'foreArmL', 'foreArmR'], mid = [...big, 'thighL', 'thighR', 'shinL', 'shinR', 'pelvis'];
    for (const a of this.actors.values()) for (const [k, m] of Object.entries(a.char.parts)) m.castShadow = !this.low || this.show ? !this.low || mid.includes(k) || n <= 3 : n > 3 ? big.slice(0, 2).includes(k) : big.includes(k);
  }

  setTurn(id, dir) {
    if (dir === 1 || dir === -1) { if (dir !== this.dir) this.glow.flash(_v3.set(0, TABLE_Y + 0.1, 0), 1.3, '#ffffff', 0.5, 0.6); this.dir = dir; }
    this.turn = id ?? null;
  }
  setCounts(map) {
    if (!map) return;
    for (const [id, n] of Object.entries(map)) { const a = this._actor(id); if (a && Number.isFinite(n)) a.count = n; }
    let t = null; for (const a of this.actors.values()) if (a.count === 1 && !this.show) t = a.id; this.tension = t;
  }
  setDrawPile(n) { this.deckCount = Number.isFinite(n) ? max(0, n) : null; }
  _actor(id) { return this.actors.get(id) ?? this.actors.get(String(id)) ?? this.actors.get(Number(id)); }

  setTop(card, color) {
    this.color = COLORS[color] ? color : card && COLORS[card.c] ? card.c : null;
    if (!card) { if (!this.show) { this.discards.length = 0; this.accentTo.set(NEUTRAL); } return; }
    const tile = tileOf(card, this.color), acc = this.color ? COLORS[this.color].hex : NEUTRAL; this.cards.need(tile);
    const f = this.flights.find((x) => x.card && x.card.id === card.id); if (f) { f.tile = tile; f.accent = acc; return; }
    const d = this.discards.find((x) => x.id === card.id); if (d) { d.tile = tile; if (d === this.discards[this.discards.length - 1]) this.accentTo.set(acc); return; }
    if (this.show) return;
    // ilk açılan kart ya da oyuna ortadan katılma: desteden çevrilir
    this._fly({ card, tile, accent: acc, from: this._deckTop(), fromQ: FLAT_DOWN, dur: 0.55, arc: 0.42, spin: 0 });
  }
  _deckTop() { return DECK.clone().setY(DECK.y + this.deckVis * 0.0048); }
  _handPoint(a, out = V()) { // elin dünya konumu
    if (a.you) return out.set(0, 1.02, this.myR - 0.18); return out.set(0.02, 0.90, 0.44).applyAxisAngle(UP, a.yaw).add(a.pos);
  }
  _fly(o) {
    const r = Math.random;
    const f = { t: 0, delay: 0, spin: r() < 0.5 ? 1 : -1, arc: 0.45, dur: 0.46, to: V(PILE.x + (r() - 0.5) * 0.055, 0, PILE.z + (r() - 0.5) * 0.055), toQ: new Quaternion().setFromAxisAngle(UP, (r() - 0.5) * 0.62).multiply(FLAT), s0: 1, s1: 1, ...o };
    this.flights.push(f); return f;
  }
  playCard(byId, card) {
    if (this.show || !card) return; const a = this._actor(byId), tile = tileOf(card, card.c); this.cards.need(tile);
    if (a) { a.count = max(0, a.count - 1); a.gest = { type: 'play', t: 0, dur: 0.62 }; } this.played++;
    const from = a ? this._handPoint(a) : V(0, 1.2, 2), fromQ = new Quaternion().setFromAxisAngle(UP, (a ? a.yaw : 0) + (a?.you ? 0 : PI)).multiply(_q.setFromAxisAngle(_v.set(1, 0, 0), a?.you ? -0.7 : -0.25));
    this._fly({ card, tile, accent: COLORS[card.c]?.hex ?? null, from, fromQ, s0: a?.you ? 0.8 : FAN_SCALE, dur: 0.44, arc: 0.40, power: card.v === '+4' ? 2 : card.v === '+2' || card.v === 'wild' ? 1 : 0, by: a });
    if (a && (card.v === '+2' || card.v === '+4')) this._face(a, 'laugh', 1.9);
  }
  // Temizlik: aynı renkten kartlar önce savrulur, oynanan kart en son gelip üstte kalır
  dumpCards(byId, cards) {
    if (this.show) return; const a = this._actor(byId), last = this.flights.findLast((f) => f.card && f.by === a), list = cards.slice(0, 8);
    list.forEach((card, i) => { const tile = tileOf(card, card.c); this.cards.need(tile); this._fly({ card, tile, accent: null, from: a ? this._handPoint(a) : V(0, 1.2, 2), fromQ: FLAT, s0: a?.you ? 0.8 : FAN_SCALE, dur: 0.38, arc: 0.3 + i * 0.05, delay: 0.05 * i }); });
    if (last) last.delay = 0.3 + 0.05 * list.length;
    if (a) a.count = max(0, a.count - cards.length);
  }
  // Bomba: hedefin önünde patlama parıltısı
  bomb(id) {
    const a = this._actor(id); if (!a || this.show) return; this.shake = max(this.shake, 0.55); _v3.copy(a.pos).setY(1.05);
    this.glow.flash(_v3, 2.6, '#ffb02e', 0.9, 0.55); this.glow.flash(_v3, 1.4, '#ffffff', 0.9, 0.25); a.gest = { type: 'shock', t: 0, dur: 1.4 }; this._face(a, 'shock', 1.6);
  }
  drawCards(toId, count, deal = false) {
    if (this.show) return; const a = this._actor(toId); if (!a || !(count > 0)) return; const n = min(count, 12);
    a.count += count; a.pending += n;
    for (let i = 0; i < n; i++) this._fly({ tile: BACK_TILE, from: this._deckTop(), fromQ: FLAT_DOWN, to: null, actor: a, s1: a.you ? 0.62 : FAN_SCALE, dur: 0.40, arc: 0.30, delay: deal ? i * 0.13 + a.index * 0.045 : i * 0.11, down: true });
    if (!deal) { a.gest = { type: count > 1 ? 'hurt' : 'draw', t: 0, dur: count > 1 ? 1.5 : 0.75 }; if (count > 1) this._face(a, count > 3 ? 'cry' : 'angry', 2.2); }
  }
  emote(id, e) {
    const a = this._actor(id); if (!a || a.sim) return;
    a.gest = { type: e, t: 0, dur: 2.3 }; this._face(a, { laugh: 'laugh', cry: 'cry', angry: 'angry', clap: 'happy', taunt: 'taunt', shock: 'shock' }[e] || 'happy', 2.4);
  }
  shout(id, text) {
    const a = this._actor(id); if (!a || this.show) return;
    a.gest = { type: 'shout', t: 0, dur: 1.5 }; this._face(a, 'laugh', 1.6);
    const t = toTexture(burstCanvas(String(text || 'SON KART!').slice(0, 14), '#ff5a36')), s = new Sprite(new SpriteMaterial({ map: t, transparent: true, depthTest: false, toneMapped: false, fog: false })); s.renderOrder = 20;
    this.scene.add(s); this.bursts.push({ s, a, t: 0 }); this.shake = max(this.shake, 0.25);
    for (const o of this.actors.values()) if (o !== a) { o.gest = o.gest || { type: 'shock', t: 0, dur: 0.9 }; this._face(o, 'shock', 1.3); }
    this.glow.flash(_v3.copy(a.pos).setY(1.4), 1.8, '#ff5a36', 0.6, 0.7);
  }
  _face(a, expr, dur) { a.face = { expr, until: this.t + dur }; }

  seatScreenPos(id) {
    const a = this._actor(id), W = this.W, H = this.H; if (!a) return { x: W / 2, y: H * 0.3 };
    _v3.copy(a.pos); _v3.y += this.show ? 1.95 : 1.52; _v3.project(this.camera);
    return { x: (_v3.x * 0.5 + 0.5) * W, y: (0.5 - _v3.y * 0.5) * H };
  }

  // ---------------------------------------------------------------- görünüm alanı
  setSafeArea({ bottom = 0 } = {}) { const b = max(0, Number(bottom) || 0); if (b !== this.bottom) { this.bottom = b; this._frame(); } }
  resize() {
    const c = this.canvas, W = max(1, c.clientWidth || window.innerWidth), H = max(1, c.clientHeight || window.innerHeight); this.W = W; this.H = H;
    this.renderer.setPixelRatio(max(0.6, min(window.devicePixelRatio || 1, this.maxDpr, max(0.85, sqrt(MAX_PIXELS[this.tier] / (W * H)))) * this.dprScale)); this.renderer.setSize(W, H, false); this._frame();
  }
  // Masa kadrajı: oturanlar ve masa, el arayüzünün üstünde kalan dikdörtgene sığana dek kamera uzaklaşır.
  _frame() {
    const W = this.W, H = this.H, b = min(this.bottom, H * 0.62), top = H < 500 ? H * 0.25 : H * 0.12, h = max(60, H - b - top), wide = W / h;
    const el = lerp(0.74, 0.445, clamp((wide - 0.62) / 1.3, 0, 1)), f = lerp(52, 44, clamp((wide - 0.7) / 1.1, 0, 1)), cam = this._fitCam || (this._fitCam = new PerspectiveCamera());
    cam.clearViewOffset(); cam.fov = f; cam.aspect = W / H; cam.updateProjectionMatrix(); const pts = [], L = V(0, 0.86, 0);
    for (let i = 0; i < 12; i++) { const a = (i / 12) * TAU; pts.push(V(sin(a) * 1.05, 0.74, cos(a) * 1.05)); }
    const seats = this.order.length > 1 ? this.order.slice(1).map((id) => this.actors.get(id)) : []; for (const a of seats) for (const dx of [-0.30, 0.30]) { pts.push(V(dx, 1.50, 0).applyAxisAngle(UP, a.seatYaw).add(a.seat)); pts.push(V(dx, 0.80, 0).applyAxisAngle(UP, a.seatYaw).add(a.seat)); }
    if (!seats.length) pts.push(V(-1.2, 1.5, -1), V(1.2, 1.5, -1));
    this.myR = lerp(1.74, 2.16, clamp((wide - 0.9) / 0.9, 0, 1)); const me = this.actors.get(this.order[0]); if (me && me.seat.x === 0) { me.seat.z = this.myR; if (me.act === 'seat' && !this.show) { me.pos.copy(me.seat); if (this.stoolState[0]) this.stoolState[0].p.copy(me.seat); } }
    let lo = 2, hi = 24, x0, x1, y0, y1; const measure = (d) => { cam.position.set(0, L.y + sin(el) * d, L.z + cos(el) * d); cam.lookAt(L); cam.updateMatrixWorld(); x0 = y0 = 9; x1 = y1 = -9; for (const p of pts) { _v.copy(p).project(cam); x0 = min(x0, _v.x); x1 = max(x1, _v.x); y0 = min(y0, _v.y); y1 = max(y1, _v.y); } };
    for (let i = 0; i < 26; i++) { const d = (lo + hi) / 2; measure(d); if (x1 - x0 > 1.90 || (y1 - y0) / 2 * H > h * 0.97) lo = d; else hi = d; } measure(hi);
    const wantY = ((b + h / 2) / H) * 2 - 1, off = new Vector2(0, (wantY - (y0 + y1) / 2) * H / 2); // piksel: görüntüyü yukarı kaydır
    this.fit = { p: cam.position.clone(), l: L, f, off };
  }
  // Gösteri kadrajı: yarı en ve yarı boyu görüşe sığdıran uzaklık
  _dist(hw, hh, fov) { const t = tan(fov * PI / 360), a = this.W / this.H; return max(hh / t, hw / (t * a)); }
  get tall() { return this.W < this.H * 0.85; }

  // ---------------------------------------------------------------- döngü
  _loop(now) {
    if (this.disposed) return; this.raf = requestAnimationFrame(this._loop);
    const real = this.last ? (now - this.last) / 1000 : 0.016; this.last = now; if (this.lost || document.hidden) return;
    this._adapt(real); this.step(clamp(real, 0.001, 0.1));
  }
  step(dt) {
    try { this._update(dt); } catch (e) { if (this.t - this.errAt > 2 || !this.errAt) { this.errAt = this.t + 0.001; console.error('Sahne güncellemesi:', e); } if (this.show) this._showError(e); }
    if (this.lost) return; if (this.tier !== 'high') this.renderer.shadowMap.needsUpdate = this.tier === 'low' && (this.tick++ & 1) === 0; // telefonda gölge iki karede bir
    this.renderer.render(this.scene, this.camera);
  }
  // Kare hızı uzun süre düşükse önce çözünürlüğü dene-gör ile azalt; işe yaramıyorsa (ör. 30 kareye kilitli güç tasarrufu) geri al ve bırak.
  // 25 karenin altında kalıyorsa kademe düşür.
  _adapt(real) {
    if (real > 0.7 || (!this.touch && !document.hasFocus())) { this.badT = 0; this.slowT = 0; return; } // saniyede 1 kare: tarayıcı arkadaki pencereyi kısmış, cihaz yavaş değil
    if (real > 0.25) { this.slowT = 0; if (++this.stuck >= 6 && this.t > 1) this._stepDown(); return; } this.stuck = max(0, this.stuck - 0.2);
    this.avg = lerp(this.avg ?? real, real, 0.05); this.badT = this.avg > 0.040 && this.t > 3 ? this.badT + real : max(0, this.badT - real * 2);
    if (this.badT > 3) { this.avg = 0.03; this._stepDown(); return; } if (this.noAdapt) return; const tr = this.trial;
    if (tr) { tr.t += real; if (tr.t < 2.5) return; if (this.avg > tr.avg * 0.88) { this.dprScale = tr.scale; this.noAdapt = true; this.resize(); } this.trial = null; this.slowT = 0; return; }
    this.slowT = this.avg > 0.026 && this.t > 4 ? (this.slowT || 0) + real : 0;
    if (this.slowT > 2.5 && this.dprScale > 0.6) { this.trial = { t: 0, avg: this.avg, scale: this.dprScale }; this.dprScale *= 0.8; this.slowT = 0; this.resize(); }
  }
  get stats() { const i = this.renderer.info; return { calls: i.render.calls, triangles: i.render.triangles, fps: this.avg ? 1 / this.avg : 0, geometries: i.memory.geometries, textures: i.memory.textures, dpr: this.renderer.getPixelRatio() }; }

  _update(dt) {
    this.t += dt; this.cards.warm(2);
    this._danceClock(dt);
    if (this.show) this._runShow(dt);
    for (const a of this.actors.values()) this._actorUpdate(a, dt);
    this._simUpdate(dt); this._cardsUpdate(dt); this._tableUpdate(dt); this._burstUpdate(dt); this._mood(dt); this._camera(dt);
    this.glow.update(dt);
  }
  _danceClock(dt) {
    if (!this.dance) { this.beat += dt * 1.4; return; }
    this.danceT += dt; const m = this.audio?.musicTime; // müziğin vuruşuna otur
    if (Number.isFinite(m) && this.audio && this.show?.music) { const d = m - this.danceT; if (abs(d) > 0.3) this.danceT = m; else this.danceT += d * min(1, dt * 4); }
    this.beat = this.danceT * this.dance.bpm / 60;
  }

  // ---------------------------------------------------------------- kuklalar
  _actorUpdate(a, dt) {
    const c = a.char; if (a.sim && !a.sim.plain) return; if (a.sim) return;
    if (a.act === 'gone') { c.group.visible = false; return; } c.group.visible = true;
    const F = resetFrame(a.tgt), t = this.t; let rate = 11;
    if (a.gest) { a.gest.t += dt; if (a.gest.t > a.gest.dur) a.gest = null; }
    if (a.move) { const m = a.move; m.t += dt; const u = clamp(m.t / m.dur, 0, 1); a.pos.lerpVectors(m.p0, m.p1, m.hop ? u : ease(u)); if (m.hop) a.pos.y += m.hop * 4 * u * (1 - u); a.yaw = m.y0 + wrap(m.y1 - m.y0) * ease(u); a.walk = m.hop ? 0 : 1 - abs(2 * u - 1) ** 6; if (u >= 1) { a.move = null; a.walk = 0; if (m.hop) this.shake = max(this.shake, 0.12); } }
    if (a.act === 'seat') this._seatFrame(F, a, t); else if (a.act === 'dance' && this.dance && !a.move) {
      c.setPose(this.dance.poseAt(max(0, this.danceT), a.pose)); a.danced = true; c.group.position.copy(a.pos); c.group.rotation.set(0, a.yaw, 0); this._faceUpdate(a, 'happy'); c.setLook(0, 0); c.update(dt); return;
    } else this._standFrame(F, a, t);
    if (a.move?.hop) { const u = clamp(a.move.t / a.move.dur, 0, 1), k = sin(PI * u); F.y = 0.93; for (const s of S2) { F.arm[s][0] = -1.1 - 1.3 * k; F.arm[s][2] = (0.5 + 0.5 * k) * sg[s]; F.bend[s] = 0.4; const f = F.foot[s]; f.lift = 0.26 * k; f.z = (s === 'L' ? 0.16 : -0.12) * k; f.pitch = 0.4 * k; } rate = 22; }
    if (a.fresh) { blendFrames(F, F, 1, a.cur, false); a.fresh = false; } else blendFrames(a.cur, F, damp(rate, dt), a.cur, false);
    if (a.trem > 0.01) { a.cur.x += sin(t * 47 + a.phase) * 0.0035 * a.trem; a.cur.roll = sin(t * 53 + a.phase) * 0.010 * a.trem; }
    c.setPose(solveFrame(a.cur, a.pose, { floor: a.act === 'seat' ? null : 0.002 }));
    c.group.position.copy(a.pos); c.group.rotation.set(0, a.yaw, 0); c.update(dt);
  }
  _faceUpdate(a, base) { const f = a.face; if (f && this.t < f.until) a.char.setFace(f.expr); else { a.face = null; a.char.setFace(base); } }
  _lookAt(a, target) { return clamp(wrap(atan2(target.x - a.pos.x, target.z - a.pos.z) - a.yaw), -1.25, 1.25); }

  _seatFrame(F, a, t) {
    const ph = a.phase, on = this.turn === a.id, br = sin(t * 1.65 + ph), one = a.count === 1 && !this.show, scared = this.tension && this.tension !== a.id && !this.show, away = !a.connected;
    F.y = 0.532 + 0.003 * br; F.pitch = 0.045 + (on ? 0.09 : 0) + 0.012 * sin(t * 0.7 + ph); F.x = 0.012 * sin(t * 0.43 + ph * 2); F.chest[0] = 0.10 + 0.022 * br + (on ? 0.08 : 0); F.chest[2] = 0.035 * sin(t * 0.51 + ph);
    for (const s of S2) { const f = F.foot[s]; f.x = 0.155 * sg[s]; f.z = a.you ? 0.30 : 0.33; f.yaw = 0.24 * sg[s]; if (s === 'R') f.pitch = on ? 0.16 * max(0, sin(t * 9 + ph)) : scared ? 0.22 * max(0, sin(t * 21)) : 0; }
    // bakış: sırası olana, arada kendi kartlarına ya da çevreye
    a.fidget -= 0.016; if (a.fidget < 0) { a.fidget = 2.2 + Math.random() * 4.5; a.glance = Math.random() < 0.45 ? 'cards' : Math.random() < 0.5 ? [...this.actors.values()][floor(Math.random() * this.actors.size)] : null; }
    const act = this._actor(this.turn); let yaw = 0, nod = 0.02;
    if (on) { nod = 0.10 + 0.10 * sin(t * 0.9 + ph); yaw = 0.16 * sin(t * 0.8 + ph); } else if (a.glance === 'cards') nod = 0.17; else { const who = a.glance && a.glance !== a && a.glance.pos ? a.glance : act && act !== a ? act : null; if (who) yaw = this._lookAt(a, who.pos); nod = -0.06; }
    if (a.look === undefined) a.look = 0; a.look += (yaw - a.look) * 0.09; F.head[1] = a.look * 0.72; F.chest[1] = a.look * 0.26; F.head[0] = nod - 0.09; F.head[2] = 0.05 * sin(t * 0.6 + ph); a.char.setLook(clamp(yaw - a.look * 0.9, -1, 1) * 0.9 + yaw * 0.25, on || a.glance === 'cards' ? -0.75 : 0.1);
    if (a.you) for (const s of S2) reach(F, s, 0.17 * sg[s], -0.17 + 0.01 * br, 0.32, 0.35);
    else {
      reach(F, 'L', 0.075, -0.045 + 0.006 * br, 0.37, 0.38); F.hand.L[0] = -0.35;
      if (on) reach(F, 'R', -0.05 + 0.05 * sin(t * 2.1 + ph), 0.045 + 0.02 * sin(t * 3.3 + ph), 0.37, 0.45); else reach(F, 'R', -0.255, -0.045, 0.385 + 0.008 * sin(t * 0.9 + ph), 0.42); F.hand.R[0] = on ? -0.3 : 0.25 + 0.14 * max(0, sin(t * 5 + ph)) * (scared ? 1 : 0.3);
    }
    let base = 'idle'; a.trem = 0;
    if (away) { F.head[0] = 0.62; F.head[2] = 0.32; F.chest[0] = 0.34; F.pitch = 0.16; base = 'dead'; } // bağlantısı kopan uyuyakalır
    else if (one) { F.y += 0.018 * abs(sin(t * 5.2)); F.head[2] = 0.16 * sin(t * 5.2); base = 'happy'; } else if (scared) { a.trem = 0.75; F.chest[0] += 0.06; F.head[0] -= 0.02; base = 'scared'; }
    this._gesture(F, a, t); this._faceUpdate(a, base);
  }
  _gesture(F, a, t) {
    const g = a.gest; if (!g) return; const u = g.t / g.dur, e = ease(min(u * 5, (1 - u) * 4)), q = g.t, both = (fn) => { for (const s of S2) fn(s, sg[s]); }, seat = a.act === 'seat', L = (s, x, y, z, fl) => { const A = F.arm[s].slice(), b = F.bend[s]; reach(F, s, x, y, z, fl); for (let i = 0; i < 3; i++) F.arm[s][i] = lerp(A[i], F.arm[s][i], e); F.bend[s] = lerp(b, F.bend[s], e); };
    const arm = (s, x, z, b) => { F.arm[s][0] = lerp(F.arm[s][0], x, e); F.arm[s][1] *= 1 - e; F.arm[s][2] = lerp(F.arm[s][2], z * sg[s], e); F.bend[s] = lerp(F.bend[s], b, e); };
    switch (g.type) {
      case 'play': { const w = ease(u / 0.35), th = ease((u - 0.30) / 0.25), k = ease((1 - u) * 3.5); reach(F, 'R', lerp(-0.10, -0.24, w) + 0.16 * th, lerp(0.05, 0.42, w * (1 - th)), lerp(0.34, 0.24, w) + 0.24 * th, 0.6); F.hand.R[0] = lerp(-0.7, 0.6, th); F.chest[0] += (0.20 * th - 0.10 * w * (1 - th)) * k; F.chest[1] += 0.25 * th * k; break; }
      case 'draw': L('R', -0.10, 0.03, 0.50, 0.3); F.chest[0] += 0.24 * e; F.pitch += 0.06 * e; break;
      case 'hurt': F.pitch -= 0.13 * e; F.head[1] += 0.55 * sin(q * 15) * e * (1 - u); F.head[0] -= 0.25 * e; both((s, k) => L(s, (0.27 + 0.02 * sin(q * 20)) * k, 0.16, 0.30, 0.8)); break;
      case 'laugh': F.head[0] = lerp(F.head[0], -0.42 + 0.08 * sin(q * 24), e); F.chest[0] = lerp(F.chest[0], -0.10 + 0.05 * sin(q * 24), e); F.y += 0.010 * abs(sin(q * 24)) * e; both((s, k) => L(s, 0.10 * k, -0.08 + 0.02 * sin(q * 24), 0.25, 0.75)); break;
      case 'cry': F.head[0] = lerp(F.head[0], 0.34, e); F.chest[0] += (0.16 + 0.03 * sin(q * 19)) * e; both((s, k) => L(s, 0.085 * k, 0.27, 0.285, 0.55)); F.head[1] += 0.12 * sin(q * 7) * e; break;
      case 'angry': { const b = 0.5 + 0.5 * sin(q * 17); both((s, k) => L(s, 0.21 * k, lerp(0.34, 0.01, b), 0.34 + 0.05 * b, 0.5)); F.head[0] += 0.10 * e; F.head[2] += 0.06 * sin(q * 34) * e; F.pitch += 0.12 * e; if (b < 0.06 && seat) this.shake = max(this.shake, 0.06); break; }
      case 'clap': { const o = 0.5 + 0.5 * sin(q * 24); both((s, k) => L(s, (0.055 + 0.12 * o) * k, 0.10, 0.34, 0.5)); F.head[2] += 0.10 * sin(q * 6) * e; F.y += 0.008 * o * e; break; }
      case 'taunt': both((s, k) => { arm(s, -1.45, 1.15 + 0.10 * sin(q * 14 + k), 2.05 + 0.2 * sin(q * 18)); F.hand[s][2] = 0.45 * sin(q * 18) * e; }); F.roll += 0.07 * sin(q * 8) * e; F.head[2] += 0.22 * sin(q * 8) * e; break;
      case 'shock': both((s) => arm(s, -2.1, 0.75, 0.9)); F.pitch -= 0.14 * e; F.head[0] -= 0.12 * e; F.y += 0.02 * sin(PI * min(1, u * 4)); break;
      case 'shout': { const j = sin(PI * min(1, u * 1.8)); both((s) => arm(s, -2.65, 0.45, 0.25 + 0.2 * sin(q * 16))); F.y += 0.17 * j; F.pitch = lerp(F.pitch, -0.06, e); F.head[0] = lerp(F.head[0], -0.3, e); break; }
      default: break;
    }
  }
  // Ayakta: bekleme, korkudan titreme, yürüme, kazanma sevinci
  _standFrame(F, a, t) {
    const ph = a.phase, mood = a.mood || 'idle', w = a.walk; F.y = 0.905 + 0.004 * sin(t * 1.7 + ph); F.chest[0] = 0.04; a.trem = mood === 'scared' ? 1 : 0; let base = 'idle';
    if (mood === 'scared') { base = 'scared'; const kn = 0.5 + 0.5 * sin(t * 15 + ph); F.y = 0.86; F.chest[0] = 0.18; F.head[0] = -0.05; for (const s of S2) { const f = F.foot[s]; f.x = 0.10 * sg[s]; f.yaw = lerp(-0.30, -0.05, kn) * sg[s]; reach(F, s, 0.075 * sg[s], 0.15 + 0.012 * sin(t * 30), 0.27, 0.30); } if (a.lookAt) { const y = this._lookAt(a, a.lookAt); a.look = lerp(a.look || 0, y, 0.12); F.head[1] = a.look * 0.75; F.chest[1] = a.look * 0.25; } }
    else if (mood === 'cheer') { base = 'laugh'; const h = abs(sin(t * 6)); F.y += 0.05 * h; for (const s of S2) { F.arm[s][0] = -2.6; F.arm[s][2] = 0.5 * sg[s]; F.bend[s] = 0.35 + 0.3 * h; F.foot[s].pitch = 0.25 * h; } }
    if (w > 0) { const q = t * 13; F.y = 0.88 - 0.02 * abs(sin(q)); F.pitch = 0.12 * w; for (const s of S2) { const p = q + (s === 'L' ? 0 : PI), f = F.foot[s]; f.z = 0.24 * sin(p) * w; f.lift = 0.12 * max(0, cos(p)) * w; f.pitch = 0.3 * max(0, -sin(p)) * w; f.x = 0.09 * sg[s]; if (mood !== 'scared') { F.arm[s][0] = -0.6 * sin(p) * w; F.bend[s] = 0.9; } } }
    this._gesture(F, a, t); this._faceUpdate(a, base);
  }

  // ---------------------------------------------------------------- kartlar
  _fanCard(a, i, n, pos, quat) {
    const step = min(0.15, 1.25 / max(1, n)), th = -(i - (n - 1) / 2) * step, r = 0.175;
    _v3.set(0.015 - sin(th) * r * 1.25, 0.735 + cos(th) * r, 0.468 - (i - n / 2) * 0.0035); // yelpaze ekseni, karakter uzayı
    _q2.setFromAxisAngle(UP, PI).multiply(_q.setFromAxisAngle(_v2.set(1, 0, 0), 0.30)).multiply(_q.setFromAxisAngle(_v2.set(0, 0, 1), -th)); // yüz oyuncuya, sırt masaya
    quat.setFromAxisAngle(UP, a.yaw).multiply(_q2); return pos.copy(_v3).applyAxisAngle(UP, a.yaw).add(a.pos);
  }
  _cardsUpdate(dt) {
    const C = this.cards, p = this._cp || (this._cp = V()), q = this._cq || (this._cq = new Quaternion()); C.begin();
    if (this.table.visible && !this.tableV) {
      // deste: sayı bilinmiyorsa 108 - eller - ortadakiler
      let held = 0; for (const a of this.actors.values()) held += a.count; let est = this.deckCount ?? 108 - held - this.played - 1; if (this.deckCount === null && est < 1) { this.played = 0; est = max(0, 108 - held - 1); }
      if (!this.discards.length && !this.flights.length && !held) est = 108; const want = est <= 0 ? 0 : clamp(Math.ceil(est / 3), 1, 36); this.deckVis += clamp(want - this.deckVis, -dt * 26, dt * 40); const n = Math.round(this.deckVis);
      for (let i = 0; i < n; i++) { const j = sin(i * 12.9898) * 43758.5453, r = j - floor(j); C.put(p.set(DECK.x + (r - 0.5) * 0.010, DECK.y + i * 0.0048, DECK.z + (((r * 7) % 1) - 0.5) * 0.010), q.setFromAxisAngle(UP, (r - 0.5) * 0.07).multiply(FLAT_DOWN), 1, BACK_TILE); }
      this.discards.forEach((d, i) => { p.copy(d.p); p.y = PILE.y + i * 0.0052 + d.lift; C.put(p, d.q, 1 + d.pop * 0.10, d.tile); d.pop = max(0, d.pop - dt * 4); });
      for (const a of this.actors.values()) if (!a.you) { const n2 = min(22, max(0, a.count - a.pending)); a.fan = n2; for (let i = 0; i < n2; i++) { this._fanCard(a, i, n2, p, q); C.put(p, q, FAN_SCALE, BACK_TILE); } }
    }
    for (let i = this.flights.length - 1; i >= 0; i--) {
      const f = this.flights[i]; if (f.delay > 0) { f.delay -= dt; continue; } f.t += dt; const u = clamp(f.t / f.dur, 0, 1), e = ease(u);
      if (f.actor) { const n = max(1, f.actor.count - f.actor.pending + 1); if (f.actor.you) { f.end = f.end || V(0.1 * (Math.random() - 0.5), 0.92, this.myR - 0.32); f.endQ = f.endQ || new Quaternion().setFromAxisAngle(_v.set(1, 0, 0), 0.5); } else { f.end = f.end || V(); f.endQ = f.endQ || new Quaternion(); this._fanCard(f.actor, n - 1, n, f.end, f.endQ); } } else { f.end = f.to; f.end.y = PILE.y + this.discards.length * 0.0052; f.endQ = f.toQ; }
      p.lerpVectors(f.from, f.end, e); p.y += f.arc * 4 * u * (1 - u) * (f.power ? 1.35 : 1); q.slerpQuaternions(f.fromQ, f.endQ, ease(u * 1.15)); if (f.spin && f.card) q.premultiply(_q.setFromAxisAngle(UP, f.spin * TAU * (1 - e))); else if (f.down) q.premultiply(_q.setFromAxisAngle(UP, (1 - e) * 1.6));
      C.put(p, q, lerp(f.s0, f.s1, e), f.tile);
      if (u >= 1) { this.flights.splice(i, 1); if (f.actor) f.actor.pending = max(0, f.actor.pending - 1); else this._land(f); }
    }
    for (const s of this.scatter) {
      if (!s.rest) { s.v.y -= 7.5 * dt; s.v.multiplyScalar(1 - 0.9 * dt); s.p.addScaledVector(s.v, dt); _q.setFromAxisAngle(s.ax, s.w * dt); s.q.premultiply(_q); if (s.p.y < 0.012) { s.p.y = 0.007 + s.h; s.rest = true; s.q.setFromAxisAngle(UP, s.a).multiply(s.up ? FLAT : FLAT_DOWN); } }
      C.put(s.p, s.q, s.s, s.tile);
    }
    C.end();
  }
  _land(f) {
    this.discards.push({ id: f.card.id, tile: f.tile, p: f.end.clone(), q: f.endQ.clone(), pop: 1, lift: 0 }); if (this.discards.length > 16) this.discards.splice(0, this.discards.length - 16);
    if (f.accent) this.accentTo.set(f.accent); const col = f.accent || '#ffffff', at = _v3.copy(PILE).setY(PILE.y + 0.12);
    this.glow.flash(at, f.power ? 1.5 + f.power * 0.5 : 0.75, col, f.power ? 0.6 : 0.3, f.power ? 0.9 : 0.5); this.pulse = 1; if (f.power) this.shake = max(this.shake, 0.14 * f.power);
    if (f.power === 2) for (const o of this.actors.values()) if (o !== f.by && !o.gest) { o.gest = { type: 'shock', t: 0, dur: 0.8 }; this._face(o, 'shock', 1.0); }
  }

  // ---------------------------------------------------------------- masa, hava, ışık
  _tableUpdate(dt) {
    const T = this.table;
    if (this.tableV) { // savrulan masa
      const v = this.tableV; v.t += dt; if (v.kind === 'out') { v.v.y -= 9 * dt; T.position.addScaledVector(v.v, dt); T.rotation.x += v.w.x * dt; T.rotation.y += v.w.y * dt; T.rotation.z += v.w.z * dt; if (v.t > 2.1) T.visible = false; } else { const u = v.t / 0.75; T.rotation.set(0, 0, 0); T.position.set(0, 4.2 * (1 - back(u)) ** 1, 0); if (T.position.y < 0) T.position.y *= 0.25; if (u >= 1) { T.position.y = 0; this.tableV = null; this.shake = max(this.shake, 0.3); this.audio?.play('thud', { gain: 0.6 }); } }
    }
    this.stoolState.forEach((s, i) => { if (s.fly) { s.v.y -= 12 * dt; s.p.addScaledVector(s.v, dt); if (s.p.y < 0.19 && s.v.y < 0) { s.p.y = 0.19; s.v.y *= -0.35; s.v.x *= 0.7; s.v.z *= 0.7; s.w.multiplyScalar(0.6); } _q.setFromEuler(_e.set(s.w.x * dt, s.w.y * dt, s.w.z * dt)); s.q.premultiply(_q); } this.stools.setMatrixAt(i, _m.compose(s.p, s.q, _s.set(1, 1, 1))); });
    this.stools.count = this.stoolState.length; this.stools.instanceMatrix.needsUpdate = true;
    this.podiumY += ((this.show && this.show.podium ? 1 : 0) - this.podiumY) * damp(4.5, dt); this.podium.visible = this.podiumY > 0.01; this.podium.position.set(PODIUM.x, lerp(-0.12, PODIUM.y, this.podiumY), PODIUM.z);
    this.dirVis += (this.dir - this.dirVis) * damp(7, dt); this.ring.scale.x = this.dirVis < 0 ? max(0.05, -this.dirVis) : -max(0.05, this.dirVis); this.dirSpin = (this.dirSpin + dt * 0.8) % 1; this.ringTex.offset.x = 1 - this.dirSpin; // halka geometrisi saat yönünün tersine döner; dir=1 için aynalanır
    this.ringMat.opacity = this.turn == null ? 0.18 : 0.55 + 0.15 * sin(this.t * 3);
  }
  _mood(dt) {
    const t = this.t, S = this.show, k = damp(6, dt); this.accent.lerp(this.accentTo, k); this.pulse = max(0, (this.pulse || 0) - dt * 2.6);
    this.rimMat.color.copy(this.accent).multiplyScalar(1 + this.pulse * 1.2); this.glowMat.color.copy(this.accent); this.glowMat.opacity = 0.42 + 0.06 * sin(t * 2.2) + this.pulse * 0.5; this.ringMat.color.copy(this.accent); this.accentMat.color.copy(this.accent).multiplyScalar(0.75 + 0.4 * this.pulse);
    this.point.color.copy(this.accent); this.point.intensity = (S ? 0 : 5.5) + this.pulse * 9; this.halo.material.color.copy(this.accent);
    this.hype += (this.hypeTo - this.hype) * damp(2.5, dt); const u = this.crowd.material.uniforms; u.uT.value = t; u.uHype.value = this.hype; u.uBeat.value = this.beat; u.uTint.value.copy(this.accent).lerp(_c.set('#6a4dff'), 0.55);
    const bp = exp(-4 * (this.beat - floor(this.beat))), party = this.hype; // vuruşta parlama
    for (const f of this.glow.fixed) if (f.pillar !== undefined) f.pulse = 1 + party * (bp * 1.6 - 0.3) * ((floor(this.beat) + f.pillar) % 2 ? 1 : 0.35);
    this.neonMat.color.setScalar(0.92 + 0.08 * sin(t * 1.3) + party * bp * 0.45); this.reflMat.color.setScalar(0.9 + party * bp * 0.8); this.podiumNeon.color.setScalar(0.8 + bp * 0.8);
    const fl = sin(t * 0.9) > 0.985 || (t % 11 > 10.7 && sin(t * 60) > 0) ? 0.35 : 1; this.sign.material.color.setScalar(fl * (0.9 + 0.2 * party * bp)); this.signGlow.pulse = fl;
    this.confetti.visible = this.confetti.material.uniforms.uOn.value > 0.01; const cu = this.confetti.material.uniforms; cu.uOn.value += ((S?.confetti || 0) - cu.uOn.value) * damp(2.2, dt); cu.uT.value += dt;
    // ışıklar
    const L = this.lightTo, act = this._actor(this.turn), b = this.beams; if (!S) { L.keyPos.set(1.3, 7.2, 2.7); L.key.set(0, 0.5, 0); L.keyI = 210; L.keyA = 0.62; if (act) { L.follow.copy(act.pos).setY(0.9); L.followI = 95; } else L.followI = 0; }
    this.key.position.lerp(L.keyPos, k); this.key.target.position.lerp(L.key, k); this.key.intensity += (L.keyI - this.key.intensity) * k; this.key.angle += (L.keyA - this.key.angle) * k;
    const fp = this.follow; fp.target.position.lerp(L.follow, damp(7, dt)); fp.intensity += (L.followI - fp.intensity) * k; const tp = fp.target.position; fp.position.set(tp.x * 0.55, 6.6, tp.z * 0.55 + (S ? 2.4 : 0.6));
    const q = clamp(fp.intensity / 95, 0, 1); this.halo.position.set(tp.x, 0.008, tp.z); this.halo.material.opacity = (S ? 0 : 0.55) * q * (0.75 + 0.25 * sin(t * 4)); this.halo.scale.setScalar(1 + 0.05 * sin(t * 4));
    _c.set('#fff2d8'); b.set(0, fp.position, _v3.copy(tp).setY(S && S.podium ? PODIUM.y : 0), S ? 1.15 : 0.62, _c.clone(), 0.20 * q);
    b.set(1, this.key.position, _v3.copy(this.key.target.position).setY(0), S ? 1.5 : 2.6, _c.set('#ffe2b8').clone(), S ? 0.16 * clamp(this.key.intensity / 200, 0, 1) : 0.045);
    for (let i = 0; i < 6; i++) { const a = t * (0.5 + 0.09 * i) * (i % 2 ? 1 : -1) + i * 1.05, col = _c.set(COLORS[COLOR_IDS[(i + floor(this.beat / 4)) % 4]].hex).clone(), y = ((i + 0.5) / 6) * TAU; b.set(2 + i, _v3.set(sin(y) * 2.8, 5.6, cos(y) * 2.8).clone(), V(sin(a) * 5.2, 0, cos(a) * 4.4 - 1.6), 0.75, col, 0.24 * party * (0.45 + 0.75 * bp)); }
    this.beams.mesh.visible = this.tier === 'high' || (this.tier === 'low' && !!S); // geniş saydam yüzeyler telefonda pahalı
    this.hemi.intensity += ((S ? 1.2 : 1.25) - this.hemi.intensity) * k;
  }
  // Konuşma patlaması başın yanında, masaya doğru durur: isim etiketi örtmez
  _burstUpdate(dt) { for (let i = this.bursts.length - 1; i >= 0; i--) { const b = this.bursts[i]; b.t += dt; const u = b.t / 1.7, s = back(min(1, b.t * 5)) * (u > 0.85 ? max(0.001, (1 - u) / 0.15) : 1), k = 0.62 * (1 + 0.04 * sin(b.t * 22)); b.s.scale.set(k * 2 * s, k * s, 1); b.s.position.set(b.a.pos.x * 0.34, b.a.you ? 1.25 : 1.40, b.a.pos.z * (b.a.you ? 0.72 : 0.66)); if (u >= 1) { b.s.removeFromParent(); b.s.material.map.dispose(); b.s.material.dispose(); this.bursts.splice(i, 1); } } }

  // ---------------------------------------------------------------- kamera
  _camera(dt) {
    const c = this.cam, S = this.show; let p, l, f, off = 0, k = 3.2;
    if (!S || !this.shot) { const fit = this.fit, act = this._actor(this.turn); p = _v.copy(fit.p); l = _v2.copy(fit.l); p.x += 0.07 * sin(this.t * 0.31) + (act ? act.pos.x * 0.05 : 0); p.y += 0.04 * sin(this.t * 0.23); l.x += act ? act.pos.x * 0.03 : 0; f = fit.f; off = fit.off; } else { const o = this.shot(dt); p = _v.copy(o.p); l = _v2.copy(o.l); f = o.f; k = o.k ?? 3.2; const r = Math.hypot(p.x, p.z); if (r > WALL_R - 0.45) { p.x *= (WALL_R - 0.45) / r; p.z *= (WALL_R - 0.45) / r; } p.y = max(0.35, p.y); }
    const e = this.cut ? 1 : damp(k, dt); c.p.lerp(p, e); c.l.lerp(l, this.cut ? 1 : damp(k * 1.6, dt)); c.f += (f - c.f) * e; if (off) c.off.lerp(off, e); else c.off.multiplyScalar(1 - e); this.cut = false;
    this.shake = max(0, this.shake - dt * 1.9); this._applyCamera(this.shake);
  }
  _applyCamera(sh) {
    const c = this.cam, cam = this.camera, t = this.t * 38; cam.fov = c.f; cam.aspect = this.W / this.H; cam.position.copy(c.p); const s = sh * sh * 0.5 + sh * 0.5;
    cam.position.x += sin(t * 1.1) * 0.055 * s; cam.position.y += sin(t * 1.37 + 1) * 0.055 * s; cam.lookAt(c.l); cam.rotateZ(sin(t * 0.9 + 2) * 0.016 * s);
    if (abs(c.off.y) > 0.5) cam.setViewOffset(this.W, this.H, 0, Math.round(c.off.y * 4) / 4, this.W, this.H); else if (cam.view && cam.view.enabled) cam.clearViewOffset(); cam.updateProjectionMatrix(); cam.updateMatrixWorld();
  }
  _setShot(fn, cut = false) { this.shot = fn; if (cut) this.cut = true; }

  // ---------------------------------------------------------------- el sonu gösterisi
  roundEnd(result, players = [], { onCaption = () => {}, onPhase = () => {} } = {}) {
    if (this.disposed || !result) return Promise.resolve();
    this._warmEnd(); this._endShow(); this._clearSims(); this._ready(result, players);
    const say = (fn) => (...a) => { try { fn(...a); } catch (e) { console.error('Gösteri geri çağrısı:', e); } };
    return new Promise((resolve) => {
      const S = this.show = { result, resolve, open: true, caption: say(onCaption), phase: say(onPhase), wait: 0, until: null, again: this.swept, podium: this.swept, confetti: 0, music: false, names: new Map(players.map((p) => [p.id, p.name])), rng: makeRng((result.seed >>> 0) ^ 0xabc), remaining: [] };
      this._shadowBudget(); S.gen = this._script(S); S.time = 0;
    });
  }
  // Sahnedeki kuklaları sonuçla eşle: ayrılmış oyuncular için de kukla olsun
  _ready(result, players) {
    const ids = [result.winnerId, ...(result.losers || []).map((l) => l.id)];
    for (const id of ids) if (!this._actor(id)) { const p = players.find((x) => x.id === id) || { id, name: '?', avatar: null }, a = this._makeActor(p, 'gösteri'); a.guest = true; a.seat.set(2.4, 0, 0.5); a.pos.copy(a.seat); a.seatYaw = a.yaw = -PI / 2; a.act = 'stand'; this.actors.set(id, a); }
    for (const a of this.actors.values()) { a.char.group.visible = true; a.gest = null; a.face = null; }
  }
  _runShow(dt) {
    const S = this.show; S.time += dt; if (!S.gen) return; if (S.wait > 0) { S.wait -= dt; if (S.wait > 0) return; } if (S.until) { S.left -= dt; if (!S.until() && S.left > 0) return; S.until = null; }
    const r = S.gen.next(); if (r.done) { S.gen = null; this._resolve(S); return; } const y = r.value; if (typeof y === 'number') S.wait = y; else if (Array.isArray(y)) { S.until = y[0]; S.left = y[1]; }
  }
  _showError() { // gösteri betiği hata verirse: kalanları sade biçimde bitir, söz yine çözülsün
    const S = this.show; if (!S || S.failed) return; S.failed = true; if (S.gen) { S.gen = null; this._finale(S); this._resolve(S); }
  }
  _resolve(S) { if (S.open) { S.open = false; S.resolve(); } }
  _endShow() { const S = this.show; if (!S) return; S.gen = null; this._resolve(S); this.show = null; this.shot = null; }
  skipRoundEnd() { const S = this.show; if (!S || !S.gen) return; S.gen = null; try { this._finale(S); } catch (e) { console.error('Gösteri atlanırken:', e); } this._resolve(S); }

  *_script(S) {
    const R = S.result, W = this._actor(R.winnerId), rng = S.rng, A = this.audio, losers = (R.losers || []).map((l) => ({ ...l, a: this._actor(l.id) })).filter((l) => l.a), name = (id) => S.names.get(id) || this._actor(id)?.name || '?';
    const mark = (i, n) => { const x = (i - (n - 1) / 2) * (n > 3 ? 1.75 : 2.15); return V(x, 0, 0.55 - 0.10 * abs(x)); }; S.losers = losers; S.W = W; losers.forEach((l, i) => { l.mark = mark(i, losers.length); const s = losers.length > 1 ? (l.mark.x === 0 ? (i % 2 ? 1 : -1) : Math.sign(l.mark.x)) : (l.a.seat.x < 0 ? -1 : 1), k = abs(i - (losers.length - 1) / 2); l.wait = V(s * (2.75 + 0.42 * k), 0, -2.75 + 0.62 * k); }); S.remaining = [...losers];
    loadPhysics(); this.turn = null; this.tension = null; this.flights.length = 0; for (const b of this.bursts) b.t = max(b.t, 1.45);
    this.dance = createDance((R.seed >>> 0) ^ 0x7f4a, W?.dance); this.danceT = 0; for (const a of this.actors.values()) a.pending = 0;
    if (S.again) { // tekrar izleme: masa çoktan savruldu, kürsü ayakta; doğrudan dansa
      this.table.visible = false; this.podiumY = 1; W.move = null; W.pos.copy(PODIUM); W.yaw = 0; S.phase('dance', { id: R.winnerId, name: this.dance.name, bpm: this.dance.bpm });
      for (const l of losers) { const a = l.a; a.move = null; a.pos.copy(l.wait); a.yaw = this._yawTo(a.pos, W.pos); a.act = 'stand'; a.mood = 'scared'; a.lookAt = W.pos; a.look = 0; a.fresh = true; }
    } else yield* this._opening(S, W, losers, rng);
    // 3) kazananın dansı
    A?.play('fanfare'); A?.music?.('victory', { seed: (R.seed >>> 0) || 1, bpm: this.dance.bpm }); S.music = true; this.danceT = 0; W.act = 'dance'; S.confetti = 1; this.hypeTo = 1; this.lightTo.follow.copy(PODIUM).setY(1.6); this.lightTo.followI = 150; this.lightTo.keyPos.set(0.5, 6.8, 1.2); this.lightTo.key.set(0, 0.8, -4.2); this.lightTo.keyI = 190; this.lightTo.keyA = 0.5;
    for (let i = 0; i < 3; i++) this.glow.flash(_v3.set((i - 1) * 1.6, 1.4 + i * 0.2, PODIUM.z + 0.6), 2.2, ['#ff4fa0', '#ffd23c', '#3cc8ff'][i], 0.7, 0.8);
    S.caption(`${name(R.winnerId)} kazandı! Dansı: ${this.dance.name}`); this._setShot(this._winnerShot(rng, 1), true); yield 3.0; A?.play('clap', { gain: 0.8 }); this._setShot(this._winnerShot(rng, 2), true); yield 2.3;
    // 4) kaybedenler sırayla
    for (let i = 0; i < losers.length; i++) { yield* this._killOne(S, losers[i], i, rng, name); S.remaining = S.remaining.filter((x) => x !== losers[i]); }
    // 5) geniş final
    this._finale(S); S.caption(''); yield 3.4;
  }
  *_opening(S, W, losers, rng) {
    const R = S.result, A = this.audio;
    // 1) sessizlik: herkes kazanana bakar
    S.phase('sweep', { winnerId: R.winnerId }); A?.play('drumroll', { gain: 0.8 }); const p0 = this.cam.p.clone(), W0 = W.pos.clone(); W.gest = { type: 'shout', t: 0, dur: 1.6 }; this._face(W, 'laugh', 2); for (const l of losers) { this._face(l.a, 'shock', 1.6); l.a.gest = { type: 'shock', t: 0, dur: 1.5 }; }
    this._setShot(() => ({ p: _v3.lerpVectors(p0, W0, 0.18), l: this._tmp(W0.x * 0.55, 0.95, W0.z * 0.55), f: this.fit.f, k: 1.6 })); yield 1.15;
    // 2) masa savrulur, herkes yerine sıçrar
    const side = rng.chance(0.5) ? 1 : -1; this._sweep(side, rng); S.podium = true; S.phase('dance', { id: R.winnerId, name: this.dance.name, bpm: this.dance.bpm }); this.hypeTo = 0.55;
    const D = this._dist(3.0, 1.9, 48); this._setShot(() => { const u = S.time * 0.35; return { p: this._tmp2(-side * 2.6 + sin(u) * 0.5, 2.7, min(7, D * 0.92)), l: this._tmp(0, 1.25, -1.2), f: this.tall ? 60 : 48, k: 2.6 }; });
    yield 0.28; this._hop(W, PODIUM, 0, 1.15, 1.5); W.act = 'stand'; W.mood = 'cheer'; losers.forEach((l) => { l.a.act = 'stand'; l.a.mood = 'scared'; l.a.lookAt = W.pos; this._hop(l.a, l.wait, 0, 0.85, 0.75); }); yield 1.25;
  }
  _yawTo(from, to) { return atan2(to.x - from.x, to.z - from.z); }
  _tmp(x, y, z) { return (this._ta || (this._ta = V())).set(x, y, z); }
  _tmp2(x, y, z) { return (this._tb || (this._tb = V())).set(x, y, z); }
  _winnerShot(rng, kind) {
    const s = rng.chance(0.5) ? 1 : -1, f = this.tall ? 46 : 38, D = this._dist(1.15, kind === 3 ? 0.85 : 1.25, f), t0 = this.t;
    return () => { const u = this.t - t0, a = s * (kind === 2 ? 0.62 - u * 0.10 : 0.30 - u * 0.13), h = kind === 2 ? 0.75 : 1.5; return { p: this._tmp2(PODIUM.x + sin(a) * D, PODIUM.y + h, PODIUM.z + cos(a) * D), l: this._tmp(PODIUM.x, PODIUM.y + (kind === 3 ? 1.25 : 0.98), PODIUM.z), f, k: 4 }; };
  }
  _hop(a, to, yaw, dur, h) { a.move = { p0: a.pos.clone(), p1: to.clone(), y0: a.yaw, y1: yaw, t: 0, dur, hop: h }; a.gest = null; this.audio?.play('whoosh', { gain: 0.35 }); }

  *_killOne(S, l, i, rng, name) {
    const a = l.a, A = this.audio, m = l.mark, L = this.lightTo, W = S.W, az = rng.range(-0.42, 0.42), yaw = az * 0.5, f = this.tall ? 52 : 42;
    S.phase('death', { id: l.id, index: i, cause: l.plan?.cause }); S.confetti = 0.25; this.hypeTo = 0.25; const spot = (p) => { L.keyPos.set(p.x * 0.72 + 0.7, 6.6, p.z * 0.8 + 2.9); L.key.set(p.x, 0.4, p.z); }; spot(m); L.keyI = 330; L.keyA = 0.40; for (const o of S.remaining) o.a.lookAt = m;
    // spot yanar, kurban öne itilir
    A?.play('bell', { gain: 0.6 }); const D0 = this._dist(0.95, 1.05, f); this._setShot(() => ({ p: this._tmp2(m.x + sin(az) * D0, 1.35, m.z + cos(az) * D0), l: this._tmp(lerp(a.pos.x, m.x, 0.6), 1.05, lerp(a.pos.z, m.z, 0.6)), f, k: 5 }), true);
    // önceki ölümün büyük eşyaları kesme anında kalkar; üstlerindeki ceset yere otursun diye benzetim biraz daha sürer
    for (const o of this.sims) { try { if (o.clearBigProps?.()) { o.after = 0; o.live = true; } } catch (e) { console.warn('Eşya temizliği:', e); } }
    a.move = { p0: a.pos.clone(), p1: m.clone(), y0: a.yaw, y1: yaw, t: 0, dur: 1.1, hop: 0 }; a.lookAt = W.pos; S.caption(`Sıradaki: ${name(l.id)}`); yield 0.65; A?.play('gasp'); a.lookAt = V(m.x + sin(az) * 5, 0, m.z + cos(az) * 5); this._face(a, 'shock', 0.7); yield 1.0;
    const mod = yield* this._await(loadPhysics(), 6); let sim = null; a.pos.copy(m); a.yaw = yaw; a.move = null; a.char.group.position.copy(m); a.char.group.rotation.set(0, yaw, 0); a.char.group.updateMatrixWorld(true);
    const ev = { dead: 0, hit: 0 }, args = { scene: this.scene, character: a.char, origin: m.clone(), yaw, plan: l.plan, quality: this.quality, audio: A, onEvent: (e) => { if (e.type === 'dead') ev.dead = ev.dead || this.t; else if (e.type !== 'done') { ev.hit = ev.hit || this.t; this.hypeTo = 0.9; } } };
    if (mod && l.plan) try { sim = new mod.DeathSim(args); } catch (e) { console.error('Ölüm kurulamadı:', l.plan?.cause, e); a.char.group.position.copy(m); a.char.group.rotation.set(0, yaw, 0); }
    if (!sim) { sim = new PlainDeath(args); sim.plain = true; } sim.live = true; a.sim = sim; this.sims.push(sim); S.sim = sim; sim.takeover = () => { // benzetim yolda bozuldu
      try { sim.dispose(); } catch (e) { console.warn('Bozulan ölüm temizlenemedi:', e); } this.sims = this.sims.filter((x) => x !== sim); for (const q of Object.values(a.char.parts)) q.visible = true; a.char.group.visible = true;
      const p = new PlainDeath(args); p.plain = true; p.live = true; p.t = 0.7; a.sim = p; this.sims.push(p); S.sim = p; };
    const D = this._dist(1.75, 1.5, f), sm = sim.focus.clone(), shot = (dt) => { sm.lerp(a.sim.focus, damp(6, dt)); spot(sm); const dx = sm.x - m.x, dz = sm.z - m.z, up = max(0, sm.y - 1.1), far = 1 + 0.10 * min(4, Math.hypot(dx, dz)) + 0.16 * up; return { p: this._tmp2(m.x + dx * 0.45 + sin(az) * D * far, 1.75 + up * 0.35, m.z + dz * 0.35 + cos(az) * D * far), l: this._tmp(sm.x, max(0.55, sm.y), sm.z), f, k: 5.5 }; };
    this._setShot(shot); const t0 = this.t; let told = false, cutAt = 0, cuts = 0; const tell = () => { if (!told) { told = true; S.caption(l.plan?.caption || `${name(l.id)} bu eli kaldıramadı.`); } };
    while (!a.sim.done && this.t - t0 < 17) {
      if (ev.dead || (ev.hit && this.t - ev.hit > 1.0) || this.t - t0 > 5) tell(); this.shake = max(this.shake, a.sim.shake);
      // kazanana kısa kesmeler: vahşetten hemen sonra kahkaha
      if (!cutAt && cuts === 0 && ev.dead && this.t - ev.dead > 1.1) { cuts++; cutAt = this.t; this._setShot(this._winnerShot(rng, 3), true); this._face(W, 'laugh', 1.5); A?.play('laugh'); } else if (cutAt && this.t - cutAt > 1.35) { cutAt = 0; this._setShot(shot, true); }
      yield 0;
    }
    tell(); if (cuts === 0) { yield 0.5; this._setShot(this._winnerShot(rng, 3), true); this._face(W, 'laugh', 1.6); A?.play(rng.chance(0.5) ? 'laugh' : 'clap'); yield 1.35; } else yield 0.75;
  }
  *_await(promise, limit) { let v, ok = false; promise.then((x) => { v = x; ok = true; }, () => { ok = true; }); yield [() => ok, limit]; return v; }

  _simUpdate(dt) {
    for (const s of [...this.sims]) { if (!s.live) continue; if (s.done) { s.after = (s.after || 0) + dt; if (s.after > 4) { s.live = false; continue; } } try { s.update(dt * clamp(s.timeScale || 1, 0.05, 1)); } catch (e) { console.error('Ölüm benzetimi durdu:', e); s.live = false; if (!s.done && s.takeover) s.takeover(); } }
  }
  // Geniş son kare. Atlandıysa ölmemiş kaybedenler yerde yatar.
  _finale(S) {
    const W = S.W || this._actor(S.result.winnerId), L = this.lightTo; S.phase('win', { id: S.result.winnerId }); S.podium = true; S.confetti = 1; this.hypeTo = 1; this.turn = null; this.tension = null; this.flights.length = 0;
    if (!this.dance) { this.dance = createDance((S.result.seed >>> 0) ^ 0x7f4a, W?.dance); this.danceT = 0; } if (!S.music) { this.audio?.music?.('victory', { seed: (S.result.seed >>> 0) || 1, bpm: this.dance.bpm }); S.music = true; }
    if (!this.tableV && this.table.visible) this._sweep(1, S.rng); if (S.gen === null && !S.sim) this.table.visible = false;
    if (W) { W.move = null; W.pos.copy(PODIUM); W.yaw = 0; W.act = 'dance'; W.gest = null; }
    const left = S.losers ? S.remaining : (S.result.losers || []).map((l, i, all) => ({ ...l, a: this._actor(l.id), mark: V((i - (all.length - 1) / 2) * 1.9, 0, 0.4) })).filter((l) => l.a);
    for (const l of left) if (!l.a.sim) { const o = l.mark.clone(), s = new PlainDeath({ scene: this.scene, character: l.a.char, origin: o, yaw: S.rng.range(-0.6, 0.6), plan: l.plan, audio: null }); l.a.move = null; l.a.pos.copy(o); s.plain = true; s.live = true; l.a.sim = s; this.sims.push(s); for (let k = 0; k < 40; k++) s.update(0.1); } S.remaining = [];
    L.follow.copy(PODIUM).setY(1.6); L.followI = 150; L.keyPos.set(1.2, 7.4, 3.4); L.key.set(0, 0.2, 0); L.keyI = 230; L.keyA = 0.62;
    this._setShot(this._finalShot(), true);
  }
  _finalShot() {
    const pts = [V(PODIUM.x, PODIUM.y + 1.0, PODIUM.z), V(PODIUM.x, 0, PODIUM.z), ...this.sims.map((s) => s.focus.clone().setY(clamp(s.focus.y, 0.1, 1.2)))], asp = this.W / this.H, tall = this.tall, h = tall ? 4.3 : 3.1; let best = null;
    for (let i = -7; i <= 7; i++) { // çember üstündeki aday kameralardan en dar açıyla hepsini göreni seç
      const a = i * 0.13, p = V(sin(a) * 7.0, h, cos(a) * 7.0), d = pts.map((q) => q.clone().sub(p)), yaws = d.map((q) => wrap(atan2(q.x, q.z) - a - PI)), pit = d.map((q) => atan2(q.y, Math.hypot(q.x, q.z)));
      const y0 = min(...yaws), y1 = max(...yaws), p0 = min(...pit), p1 = max(...pit), half = max((p1 - p0) / 2 + 0.10, atan(tan(min(1.3, (y1 - y0) / 2 + 0.13)) / asp)), cost = half + abs(a) * 0.05;
      if (!best || cost < best.cost) best = { cost, a, yaw: a + PI + (y0 + y1) / 2, pitch: (p0 + p1) / 2, f: clamp(half * 2 * 180 / PI, tall ? 50 : 38, tall ? 78 : 62) };
    }
    const t0 = this.t, l = V(sin(best.yaw), tan(best.pitch), cos(best.yaw)).multiplyScalar(6); return () => { const u = this.t - t0, a = best.a + sin(u * 0.17) * 0.09, r = 7.0 - min(0.5, u * 0.02); this._tmp2(sin(a) * r, h, cos(a) * r); return { p: this._tb, l: this._tmp(sin(best.a) * 7 + l.x, h + l.y, cos(best.a) * 7 + l.z), f: best.f, k: 2.4 }; };
  }
  _sweep(side, rng) { // masa, tabureler ve bütün kartlar havaya uçar
    if (this.swept) return; this.swept = true;
    const A = this.audio; A?.play('whoosh'); A?.play('spring', { gain: 0.7 }); A?.play('crack', { gain: 0.7 }); this.shake = max(this.shake, 0.8); this.glow.flash(_v3.set(0, 0.6, 0), 2.6, '#ffffff', 0.45, 0.8);
    this.tableV = { kind: 'out', t: 0, v: V(side * 6.4, 8.2, -3.2), w: V(-2.2, 1.6, -side * 3.6) };
    for (const s of this.stoolState) { s.fly = true; s.v.set(s.p.x * 2.6 + rng.range(-1, 1), rng.range(3.5, 6.5), s.p.z * 2.4 + rng.range(-1, 1)); s.w.set(rng.range(-9, 9), rng.range(-6, 6), rng.range(-9, 9)); }
    const toss = (p, q, s, tile) => { if (this.scatter.length > 130) return; this.scatter.push({ p: p.clone(), q: q.clone(), s, tile, v: V(rng.range(-3.2, 3.2) + side * 1.6, rng.range(2.6, 7.2), rng.range(-3.2, 3.2)), ax: V(rng.range(-1, 1), rng.range(-1, 1), rng.range(-1, 1)).normalize(), w: rng.range(5, 15), a: rng.range(0, TAU), up: rng.chance(0.5), h: rng.next() * 0.010, rest: false }); };
    const p = V(), q = new Quaternion(); for (const d of this.discards) toss(_v3.copy(d.p).setY(0.85), d.q, 1, d.tile); for (let i = 0; i < min(26, this.deckVis); i++) toss(_v3.copy(DECK).setY(0.8 + i * 0.005), FLAT_DOWN, 1, rng.int(0, BACK_TILE - 1));
    for (const a of this.actors.values()) if (!a.you) for (let i = 0; i < min(14, a.count); i++) { this._fanCard(a, i, min(14, a.count), p, q); toss(p, q, FAN_SCALE, rng.int(0, BACK_TILE - 1)); } for (const s of this.scatter) this.cards.need(s.tile); this.discards.length = 0;
  }
  _clearSims() {
    for (const s of this.sims) { try { s.dispose(); } catch (e) { console.warn('Ölüm temizliği:', e); } } this.sims.length = 0;
    for (const a of this.actors.values()) { a.sim = null; a.char.group.visible = true; for (const m of Object.values(a.char.parts)) m.visible = true; a.char.setFace('idle'); a.fresh = true; }
  }

  // Masaya dönüş: kalıntılar temizlenir, masa yukarıdan iner, herkes yerine oturur
  toTable() {
    const was = this.show; this._endShow(); this._clearSims(); this.dance = null; this.swept = false; this.scatter.length = 0; this.flights.length = 0; this.discards.length = 0; this.hypeTo = 0; this.played = 0; this.turn = null; this.tension = null;
    for (const [id, a] of [...this.actors]) if (a.guest) { this._dropActor(a); this.actors.delete(id); }
    for (const a of this.actors.values()) { a.act = 'seat'; a.mood = null; a.move = null; a.gest = null; a.face = null; a.walk = 0; a.trem = 0; a.look = 0; a.count = 0; a.pending = 0; a.pos.copy(a.seat); a.yaw = a.seatYaw; a.fresh = true; }
    this.stoolState.forEach((s, i) => { const a = this.actors.get(this.order[i]); s.fly = false; s.v.set(0, 0, 0); s.w.set(0, 0, 0); s.q.identity(); if (a) s.p.copy(a.seat); });
    this.table.visible = true; this.table.rotation.set(0, 0, 0); this.table.position.set(0, 0, 0); this.tableV = was ? { kind: 'in', t: 0 } : null; if (was) { this.table.position.y = 4.2; this.cut = true; } this.accentTo.set(NEUTRAL); this.lightTo.followI = 0; this.podiumY = 0; this.podium.visible = false;
    this._shadowBudget(); if (this.pendingPlayers) { const [p, y] = this.pendingPlayers; this.setPlayers(p, y); } else this._frame();
  }

  dispose() {
    if (this.disposed) return; this.disposed = true; cancelAnimationFrame(this.raf); clearTimeout(this.preload); this._warmEnd(); this.warmClean?.(); this._endShow(); this._clearSims();
    for (const a of this.actors.values()) a.char.dispose(); this.actors.clear();
    this.canvas.removeEventListener('webglcontextlost', this._onLost); this.canvas.removeEventListener('webglcontextrestored', this._onBack); document.removeEventListener('visibilitychange', this._onVis);
    this.scene.traverse((o) => { o.geometry?.dispose?.(); for (const m of [].concat(o.material || [])) { m.map?.dispose?.(); m.dispose?.(); } if (o.isInstancedMesh) o.dispose(); }); this.renderer.dispose();
  }
}
