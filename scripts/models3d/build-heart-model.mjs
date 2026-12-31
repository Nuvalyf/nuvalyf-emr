// Refines the heart model for a realistic surface, without moving anything a
// saved finding points at: every original vertex stays where it was and every
// structure keeps its name.
//
// - Walls and great vessels are subdivided along their curvature (Phong
//   tessellation), so outlines are round instead of faceted.
// - COLOR_0 is data for the viewer's heart shader (tissue-shader.ts), not a
//   colour: red = ambient light reaching the point (creases are dark),
//   green = epicardial fat, which follows the coronary vessels and the groove
//   between atria and ventricles. The fat is illustrative, not scanned.
//
//   npm install --no-save @gltf-transform/core@4 @gltf-transform/extensions@4 @gltf-transform/functions@4 draco3dgltf
//   node scripts/models3d/build-heart-model.mjs <original heart model.glb> [output.glb]
import { NodeIO } from "@gltf-transform/core";
import { ALL_EXTENSIONS } from "@gltf-transform/extensions";
import { draco } from "@gltf-transform/functions";
import draco3d from "draco3dgltf";
import * as THREE from "three";
import { MeshBVH } from "three-mesh-bvh";

const [, , input, output = "public/3d-models/organs/heart/model.glb"] = process.argv;
const MM = 59.6; // millimetres per model unit
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ "draco3d.decoder": await draco3d.createDecoderModule(), "draco3d.encoder": await draco3d.createEncoderModule() });
const doc = await io.read(input);
if (doc.getRoot().listMeshes().some((m) => m.listPrimitives()[0].getAttribute("COLOR_0"))) throw new Error("This heart is already refined: start from the original file.");

const CHAMBER = /^(Left|Right) (atrium|ventricle)$/;
const VESSEL = /aort|pulmonary (trunk|artery|vein)|vena cava|Bifurcation/i;
const levels = (n) => (CHAMBER.test(n) ? 2 : VESSEL.test(n) && !/leaflet/.test(n) ? 2 : /leaflet|papillary/.test(n) ? 1 : 0);

function weld(pos, idx) {
  const map = new Map(), P = [], remap = new Uint32Array(pos.length / 3);
  for (let i = 0; i < remap.length; i++) {
    const k = [0, 1, 2].map((c) => Math.round(pos[3 * i + c] * 1e5)).join();
    let q = map.get(k);
    if (q === undefined) { map.set(k, (q = P.length / 3)); P.push(pos[3 * i], pos[3 * i + 1], pos[3 * i + 2]); }
    remap[i] = q;
  }
  const I = [];
  for (let t = 0; t < idx.length; t += 3) {
    const a = remap[idx[t]], b = remap[idx[t + 1]], c = remap[idx[t + 2]];
    if (a !== b && b !== c && a !== c) I.push(a, b, c);
  }
  return { P, I };
}
function normals(P, I) {
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(P, 3));
  g.setIndex(I);
  g.computeVertexNormals();
  return g.attributes.normal.array;
}
function subdivide({ P, I }) {
  const N = normals(P, I), out = P.slice(), mid = new Map(), J = [];
  const v = (A, i) => new THREE.Vector3(A[3 * i], A[3 * i + 1], A[3 * i + 2]);
  const half = (a, b) => {
    const k = a < b ? `${a},${b}` : `${b},${a}`;
    if (mid.has(k)) return mid.get(k);
    const pa = v(P, a), pb = v(P, b), na = v(N, a), nb = v(N, b), m = pa.clone().add(pb).multiplyScalar(0.5);
    if (na.dot(nb) > 0.3) {
      const da = m.clone().sub(pa).dot(na), db = m.clone().sub(pb).dot(nb);
      m.addScaledVector(na, -0.375 * da).addScaledVector(nb, -0.375 * db);
    }
    const i = out.length / 3;
    out.push(m.x, m.y, m.z);
    mid.set(k, i);
    return i;
  };
  for (let t = 0; t < I.length; t += 3) {
    const [a, b, c] = [I[t], I[t + 1], I[t + 2]], ab = half(a, b), bc = half(b, c), ca = half(c, a);
    J.push(a, ab, ca, ab, b, bc, ca, bc, c, ab, bc, ca);
  }
  return { P: out, I: J };
}

const parts = [];
for (const node of doc.getRoot().listNodes()) {
  const prim = node.getMesh()?.listPrimitives()[0];
  if (!prim) continue;
  let g = weld(prim.getAttribute("POSITION").getArray(), prim.getIndices().getArray());
  for (let i = 0; i < levels(node.getName()); i++) g = subdivide(g);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(g.P, 3));
  geo.setIndex(g.I);
  parts.push({ name: node.getName(), prim, ...g, N: normals(g.P, g.I), bvh: new MeshBVH(geo) });
}

/** Vessels that lie in fat, and how far it reaches on either side (mm). */
const FAT = [[/^(Right coronary artery|Circumflex|Coronary sinus|Left coronary artery)/, 9], [/^(Great|Middle) cardiac vein|^Anterior interventricular/, 6.5], [/inferolateral branch|^Inferior vein/, 3.5]];
const closest = (p, v, max) => p.bvh.closestPointToPoint(v, {}, 0, max)?.distance ?? Infinity;
const outer = parts.filter((p) => !/leaflet|papillary|Septal branches/.test(p.name));
const inner = parts.filter((p) => /leaflet|papillary/.test(p.name));
const RAYS = 40, REACH = 15 / MM;
const dirs = Array.from({ length: RAYS }, (_, i) => {
  const z = Math.sqrt(1 - (i + 0.5) / RAYS), r = Math.sqrt(1 - z * z), a = i * 2.399963;
  return new THREE.Vector3(r * Math.cos(a), r * Math.sin(a), z);
});
const ray = new THREE.Ray(), p = new THREE.Vector3(), n = new THREE.Vector3(), q = new THREE.Quaternion(), Z = new THREE.Vector3(0, 0, 1);
for (const part of parts) {
  const count = part.P.length / 3, C = new Uint8Array(count * 3);
  const around = inner.includes(part) ? inner : outer;
  const near = around.filter((o) => o.bvh.getBoundingBox(new THREE.Box3()).expandByScalar(REACH).intersectsBox(part.bvh.getBoundingBox(new THREE.Box3())));
  const chamber = CHAMBER.test(part.name);
  for (let i = 0; i < count; i++) {
    p.fromArray(part.P, 3 * i); n.fromArray(part.N, 3 * i);
    q.setFromUnitVectors(Z, n);
    ray.origin.copy(p).addScaledVector(n, 0.5 / MM);
    let blocked = 0;
    for (const d of dirs) {
      ray.direction.copy(d).applyQuaternion(q);
      let t = REACH;
      for (const o of near) t = Math.min(t, o.bvh.raycastFirst(ray, THREE.DoubleSide, 0, t)?.distance ?? t);
      blocked += 1 - t / REACH;
    }
    let fat = 0;
    if (chamber) {
      const reach = (o, mm) => { fat = Math.max(fat, 1 - closest(o, p, mm / MM) * MM / mm); };
      for (const [re, mm] of FAT) for (const o of parts) if (re.test(o.name)) reach(o, mm);
      const other = /ventricle/.test(part.name) ? /atrium$/ : /ventricle$/;
      for (const o of parts) if (other.test(o.name) || /^Ascending|^Pulmonary trunk/.test(o.name)) reach(o, 7);
    }
    C[3 * i] = 255 * (1 - blocked / RAYS); C[3 * i + 1] = 255 * Math.max(0, fat); C[3 * i + 2] = 0;
  }
  const buffer = doc.getRoot().listBuffers()[0], acc = (type, array) => doc.createAccessor().setType(type).setArray(array).setBuffer(buffer);
  part.prim.setAttribute("POSITION", acc("VEC3", new Float32Array(part.P))).setAttribute("NORMAL", acc("VEC3", new Float32Array(part.N)));
  part.prim.setAttribute("COLOR_0", acc("VEC3", C).setNormalized(true)).setIndices(acc("SCALAR", new Uint32Array(part.I)));
}
for (const a of doc.getRoot().listAccessors()) if (a.listParents().length < 2) a.dispose();
await doc.transform(draco({ quantizePosition: 14, quantizeNormal: 10, quantizeColor: 8 }));
await io.write(output, doc);
console.log(`${parts.length} structures, ${parts.reduce((s, x) => s + x.I.length / 3, 0)} triangles → ${output}`);
