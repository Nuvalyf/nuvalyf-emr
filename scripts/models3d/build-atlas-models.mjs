// Builds public/3d-models/organs/endocrine/model.glb from the data files of the
// approved endocrinology atlas page (Z-Anatomy meshes selected and smoothed by it). Only needed to change
// the models; the app itself just loads the files.
//
//   npm install --no-save @gltf-transform/core@4 @gltf-transform/extensions@4 @gltf-transform/functions@4 draco3dgltf meshoptimizer
//   node scripts/models3d/build-atlas-models.mjs endocrine <folder with parts.json, body.pack> [output.glb]
//
// Axes: +X patient left, +Y superior, +Z anterior. Units: metres, origin at the
// body midline at sole level (same frame as the musculoskeletal model). Each
// node keeps its Z-Anatomy name in glTF extras { source }, read by
// features/models3d/atlas-profiles.ts.
import { readFileSync } from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { gunzipSync } from "zlib";
import { Document, NodeIO } from "@gltf-transform/core";
import { KHRDracoMeshCompression } from "@gltf-transform/extensions";
import { draco } from "@gltf-transform/functions";
import draco3d from "draco3dgltf";
import { MeshoptSimplifier } from "meshoptimizer";
import * as THREE from "three";
import { mergeVertices } from "three/addons/utils/BufferGeometryUtils.js";

const [organ, folder, output] = process.argv.slice(2);
if (organ !== "endocrine" || !folder) throw new Error("Pass endocrine, and the folder with the page's data files");
const file = output ?? path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "public", "3d-models", "organs", organ, "model.glb");
const load = (name) => {
  const b = name.endsWith(".pack") ? gunzipSync(readFileSync(path.join(folder, name))) : readFileSync(path.join(folder, name));
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.length);
};
const meta = JSON.parse(readFileSync(path.join(folder, "parts.json"), "utf8"));
await MeshoptSimplifier.ready;

/* ------------------------------------------------ the pages' own formats, to millimetres */

const parts = endocrine();

function endocrine() {
  const b = load("body.pack");
  const list = [];
  let o = 0;
  for (const [source, n, k, group] of meta) {
    const q = new Int16Array(b, o, n);
    o += 2 * n;
    const d = new Int16Array(b, o, k);
    o += 2 * k;
    const p = new Float32Array(n);
    for (let j = 0; j < n; j += 3) p.set([q[j] / 32, q[j + 2] / 32 + 855, -q[j + 1] / 32], j);
    const index = new Uint32Array(k);
    for (let j = 0, v = 0; j < k; j++) index[j] = v += d[j];
    // Glands stay close to the source; bones are only a faint reference.
    list.push({ source, p, index, error: group === 5 ? 0.35 : group === 1 || group === 6 ? 0.04 : 0.06 });
  }
  if (o !== b.byteLength) throw new Error("body.pack does not match parts.json");
  return list;
}

/* ------------------------------------------------ weld, face outwards, simplify */

/** Turns every separate shell so that its faces point outwards. */
function outwards(P, I) {
  const root = Int32Array.from({ length: P.length / 3 }, (_, i) => i);
  const find = (i) => {
    while (root[i] !== i) i = root[i] = root[root[i]];
    return i;
  };
  for (let t = 0; t < I.length; t += 3) {
    root[find(I[t])] = find(I[t + 1]);
    root[find(I[t + 1])] = find(I[t + 2]);
  }
  const shells = new Map();
  for (let t = 0; t < I.length; t += 3) {
    const r = find(I[t]);
    if (!shells.has(r)) shells.set(r, { tris: [], at: new THREE.Vector3().fromArray(P, I[t] * 3), volume: 0 });
    shells.get(r).tris.push(t);
  }
  const [a, b, c] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  for (const s of shells.values()) {
    const mid = new THREE.Vector3();
    for (const t of s.tris) mid.add(a.fromArray(P, I[t] * 3));
    mid.divideScalar(s.tris.length);
    for (const t of s.tris) s.volume += a.fromArray(P, I[t] * 3).sub(mid).dot(b.fromArray(P, I[t + 1] * 3).sub(mid).cross(c.fromArray(P, I[t + 2] * 3).sub(mid)));
    if (s.volume < 0) for (const t of s.tris) [I[t], I[t + 2]] = [I[t + 2], I[t]];
  }
}

const doc = new Document();
doc.getRoot().getAsset().generator = "NuvaLyf build-atlas-models";
const buffer = doc.createBuffer();
const scene = doc.createScene(organ);
const accessor = (type, array) => doc.createAccessor().setType(type).setArray(array).setBuffer(buffer);
let before = 0;
let after = 0;
for (const { source, p, index, error } of parts) {
  let g = new THREE.BufferGeometry().setAttribute("position", new THREE.BufferAttribute(p, 3)).setIndex(new THREE.BufferAttribute(new Uint32Array(index), 1));
  g = mergeVertices(g, 0.002);
  const P = g.attributes.position.array;
  // Triangles that welding closed.
  const I = [];
  for (let t = 0; t < g.index.count; t += 3) {
    const [x, y, z] = [g.index.getX(t), g.index.getX(t + 1), g.index.getX(t + 2)];
    if (x !== y && y !== z && x !== z) I.push(x, y, z);
  }
  outwards(P, I);
  const [small] = MeshoptSimplifier.simplify(new Uint32Array(I), P, 3, 0, error, ["ErrorAbsolute"]);
  // Drop the points no triangle uses any more.
  const used = new Map();
  const next = Uint32Array.from(small, (i) => used.get(i) ?? (used.set(i, used.size), used.size - 1));
  const Q = new Float32Array(used.size * 3);
  for (const [i, k] of used) Q.set(P.subarray(i * 3, i * 3 + 3), k * 3);
  const out = new THREE.BufferGeometry().setAttribute("position", new THREE.BufferAttribute(Q, 3)).setIndex(new THREE.BufferAttribute(next, 1));
  out.computeVertexNormals();
  before += index.length / 3;
  after += next.length / 3;
  const prim = doc.createPrimitive().setIndices(accessor("SCALAR", next)).setAttribute("POSITION", accessor("VEC3", Q.map((v) => v / 1000))).setAttribute("NORMAL", accessor("VEC3", out.attributes.normal.array));
  const name = source.replace(/[^A-Za-z0-9]+/g, "_").replace(/^_|_$/g, "");
  scene.addChild(doc.createNode(name).setMesh(doc.createMesh(name).addPrimitive(prim)).setExtras({ source }));
}
await doc.transform(draco({ quantizePosition: 14, quantizeNormal: 8, encodeSpeed: 1, decodeSpeed: 5 }));
await new NodeIO()
  .registerExtensions([KHRDracoMeshCompression])
  .registerDependencies({ "draco3d.encoder": await draco3d.createEncoderModule(), "draco3d.decoder": await draco3d.createDecoderModule() })
  .write(file, doc);
console.log(`${file}: ${parts.length} parts, ${before} -> ${after} triangles`);
