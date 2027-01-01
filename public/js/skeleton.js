// SON KART - ortak iskelet. Karakter çizimi, dans (FK) ve ragdoll aynı ölçüleri kullanır.
// Birim metre. Karakter +Z'ye bakar, ayak tabanı y=0. Karakterin SOLU = +X.
import { Quaternion, Vector3 } from 'three';

const v = (x, y, z) => new Vector3(x, y, z);

// center: dinlenme duruşunda parçanın merkezi, half: yarı ölçüler, pivot: ebeveyne bağlandığı eklem noktası
// joint.type: 'ball' | 'hinge' (hinge ekseni yerel X). limits radyan (x: öne/arkaya, y: burulma, z: yana)
function build() {
  const p = {
    pelvis: { parent: null, center: v(0, 0.95, 0), half: v(0.17, 0.10, 0.11), mass: 10 },
    chest: { parent: 'pelvis', center: v(0, 1.25, 0), half: v(0.21, 0.20, 0.13), mass: 20, pivot: v(0, 1.05, 0),
      joint: { type: 'ball', min: v(-0.5, -0.6, -0.5), max: v(1.0, 0.6, 0.5) } },
    head: { parent: 'chest', center: v(0, 1.63, 0), half: v(0.17, 0.17, 0.17), mass: 5, pivot: v(0, 1.46, 0),
      joint: { type: 'ball', min: v(-0.8, -1.2, -0.6), max: v(0.8, 1.2, 0.6) } },
  };
  for (const [s, x] of [['L', 1], ['R', -1]]) {
    p['upperArm' + s] = { parent: 'chest', center: v(0.28 * x, 1.27, 0), half: v(0.055, 0.14, 0.055), mass: 2.4, pivot: v(0.28 * x, 1.41, 0),
      joint: { type: 'ball', min: x > 0 ? v(-3.0, -1.2, -0.4) : v(-3.0, -1.2, -2.8), max: x > 0 ? v(1.0, 1.2, 2.8) : v(1.0, 1.2, 0.4) } };
    p['foreArm' + s] = { parent: 'upperArm' + s, center: v(0.28 * x, 1.00, 0), half: v(0.048, 0.13, 0.048), mass: 1.6, pivot: v(0.28 * x, 1.13, 0),
      joint: { type: 'hinge', min: v(-2.4, 0, 0), max: v(0.02, 0, 0) } };
    p['hand' + s] = { parent: 'foreArm' + s, center: v(0.28 * x, 0.81, 0), half: v(0.05, 0.06, 0.05), mass: 0.6, pivot: v(0.28 * x, 0.87, 0),
      joint: { type: 'ball', min: v(-0.9, -0.5, -0.5), max: v(0.9, 0.5, 0.5) } };
    p['thigh' + s] = { parent: 'pelvis', center: v(0.10 * x, 0.68, 0), half: v(0.075, 0.20, 0.075), mass: 8, pivot: v(0.10 * x, 0.88, 0),
      joint: { type: 'ball', min: x > 0 ? v(-2.2, -0.5, -0.3) : v(-2.2, -0.5, -0.9), max: x > 0 ? v(0.6, 0.5, 0.9) : v(0.6, 0.5, 0.3) } };
    p['shin' + s] = { parent: 'thigh' + s, center: v(0.10 * x, 0.29, 0), half: v(0.06, 0.19, 0.06), mass: 4, pivot: v(0.10 * x, 0.48, 0),
      joint: { type: 'hinge', min: v(-0.02, 0, 0), max: v(2.4, 0, 0) } };
    p['foot' + s] = { parent: 'shin' + s, center: v(0.10 * x, 0.05, 0.05), half: v(0.065, 0.05, 0.13), mass: 1.2, pivot: v(0.10 * x, 0.10, 0),
      joint: { type: 'ball', min: v(-0.6, -0.3, -0.3), max: v(0.8, 0.3, 0.3) } };
  }
  return p;
}
export const SKELETON = build();
export const PART_NAMES = Object.keys(SKELETON); // ebeveynler her zaman çocuklardan önce gelir

// Poz: { root:{pos:Vector3, quat:Quaternion}, joints:{ [parça]: Quaternion } } ; joints = ebeveyne göre yerel dönüş.
export function restPose() {
  const joints = {};
  for (const n of PART_NAMES) if (n !== 'pelvis') joints[n] = new Quaternion();
  return { root: { pos: SKELETON.pelvis.center.clone(), quat: new Quaternion() }, joints };
}
export function makeTransforms() {
  const out = {};
  for (const n of PART_NAMES) out[n] = { pos: new Vector3(), quat: new Quaternion() };
  return out;
}
const _a = new Vector3();
// İleri kinematik: poz -> her parçanın merkez konumu ve dönüşü (karakter grubunun yerel uzayında)
export function solvePose(pose, out = makeTransforms()) {
  for (const n of PART_NAMES) {
    const s = SKELETON[n], o = out[n];
    if (!s.parent) { o.pos.copy(pose.root.pos); o.quat.copy(pose.root.quat); continue; }
    const ps = SKELETON[s.parent], po = out[s.parent];
    o.quat.copy(po.quat).multiply(pose.joints[n]);
    o.pos.copy(s.pivot).sub(ps.center).applyQuaternion(po.quat).add(po.pos);
    o.pos.add(_a.copy(s.center).sub(s.pivot).applyQuaternion(o.quat));
  }
  return out;
}
export function descendants(name) {
  const r = [name];
  for (const n of PART_NAMES) if (SKELETON[n].parent && r.includes(SKELETON[n].parent) && !r.includes(n)) r.push(n);
  return r;
}
