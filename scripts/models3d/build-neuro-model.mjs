// Builds public/3d-models/organs/neuro/model.glb from the brain.glb of the
// approved neuro chart page (Z-Anatomy, 13.5 million triangles, 33 MB). Only
// needed to change the model; the app itself just loads the file.
//
//   npm install --no-save @gltf-transform/core@4 @gltf-transform/extensions@4 @gltf-transform/functions@4 draco3dgltf meshoptimizer
//   node scripts/models3d/build-neuro-model.mjs <brain.glb> [output.glb]
//
// Parts whose faces point inwards (the mirrored half of the source) are turned
// outwards. The tracts of the spinal cord lie within hundredths of a millimetre
// of its surface, so they keep ten times the detail of the rest. Units: metres,
// +X patient left, +Y superior, +Z anterior, origin body midline at sole level.
// Extras { source, side } are read by features/models3d/neuro-profile.ts.
import { readFileSync } from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { Worker, isMainThread, parentPort, workerData } from "worker_threads";
import { Document, NodeIO } from "@gltf-transform/core";
import { KHRDracoMeshCompression } from "@gltf-transform/extensions";
import { draco } from "@gltf-transform/functions";
import draco3d from "draco3dgltf";
import { MeshoptSimplifier } from "meshoptimizer";
import * as THREE from "three";
import { mergeVertices } from "three/addons/utils/BufferGeometryUtils.js";

const WORKERS = 4;
const CORD_ERROR = 0.00001;
const ERROR = 0.0001;

if (isMainThread) await main();
else await reduce(workerData);

async function main() {
  const [input, output] = process.argv.slice(2);
  if (!input) throw new Error("Pass the page's brain.glb");
  const file = output ?? path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "public", "3d-models", "organs", "neuro", "model.glb");
  const lists = await Promise.all(
    Array.from({ length: WORKERS }, (_, part) => new Promise((done, fail) => new Worker(fileURLToPath(import.meta.url), { workerData: { input, part } }).once("message", done).once("error", fail))),
  );
  const parts = lists.flat().sort((a, b) => (a.name < b.name ? -1 : 1));
  const doc = new Document();
  const buffer = doc.createBuffer();
  const scene = doc.createScene();
  const accessor = (type, array) => doc.createAccessor().setType(type).setArray(array).setBuffer(buffer);
  for (const p of parts) {
    const prim = doc.createPrimitive().setIndices(accessor("SCALAR", p.index)).setAttribute("POSITION", accessor("VEC3", p.position));
    scene.addChild(doc.createNode(p.name).setExtras({ source: p.source, side: p.side }).setMesh(doc.createMesh(p.name).addPrimitive(prim)));
  }
  await doc.transform(draco({ quantizePosition: 16, quantizationVolume: "mesh" }));
  await new NodeIO().registerExtensions([KHRDracoMeshCompression]).registerDependencies({ "draco3d.encoder": await draco3d.createEncoderModule() }).write(file, doc);
  const sum = (f) => parts.reduce((s, p) => s + f(p), 0);
  console.log(`${file}: ${parts.length} parts, ${sum((p) => p.before)} -> ${sum((p) => p.index.length / 3)} triangles, ${sum((p) => +p.turned)} turned outwards`);
}

async function reduce({ input, part }) {
  await MeshoptSimplifier.ready;
  const D = await draco3d.createDecoderModule();
  const glb = readFileSync(input);
  const jsonLength = glb.readUInt32LE(12);
  const json = JSON.parse(glb.subarray(20, 20 + jsonLength));
  const bin = glb.subarray(28 + jsonLength);
  // Biggest first, dealt out in turn, so the workers finish together.
  const size = (n) => json.accessors[json.meshes[n.mesh].primitives[0].indices].count;
  const nodes = json.nodes.filter((n) => n.mesh !== undefined).sort((a, b) => size(b) - size(a));
  const mine = nodes.filter((_, i) => {
    const r = i % (2 * WORKERS);
    return (r < WORKERS ? r : 2 * WORKERS - 1 - r) === part;
  });
  const out = [];
  for (const node of mine) {
    const { P, I } = decode(D, json, bin, json.meshes[node.mesh].primitives[0]);
    const turned = outwards(P, I);
    const cord = isCord(node.name, P);
    const [small] = MeshoptSimplifier.simplify(I, P, 3, 0, cord ? CORD_ERROR : ERROR, cord ? ["ErrorAbsolute", "LockBorder"] : ["ErrorAbsolute"]);
    const used = new Map();
    const index = Uint32Array.from(small, (i) => used.get(i) ?? (used.set(i, used.size), used.size - 1));
    const position = new Float32Array(used.size * 3);
    let x = 0;
    for (const [i, k] of used) {
      position.set(P.subarray(i * 3, i * 3 + 3), k * 3);
      x += P[i * 3] / used.size;
    }
    const source = node.extras.za_name;
    let side = node.extras.side;
    // Two foot and ear nerves of the source are labelled midline although they lie on one side.
    if (side === "M" && nodes.some((n) => n !== node && n.extras.za_name === source)) side = x > 0 ? "L" : "R";
    const name = `${source.replace(/[^A-Za-z0-9]+/g, "_").replace(/^_|_$/g, "")}_${side}`;
    out.push({ name, source, side, position, index, before: I.length / 3, turned });
  }
  parentPort.postMessage(out);
}

function decode(D, json, bin, primitive) {
  const x = primitive.extensions.KHR_draco_mesh_compression;
  const view = json.bufferViews[x.bufferView];
  const start = view.byteOffset ?? 0;
  const decoder = new D.Decoder();
  const data = new D.DecoderBuffer();
  data.Init(new Int8Array(bin.subarray(start, start + view.byteLength)), view.byteLength);
  const mesh = new D.Mesh();
  const status = decoder.DecodeBufferToMesh(data, mesh);
  if (!status.ok()) throw new Error(status.error_msg());
  const faces = mesh.num_faces() * 3;
  const points = mesh.num_points() * 3;
  const ip = D._malloc(faces * 4);
  decoder.GetTrianglesUInt32Array(mesh, faces * 4, ip);
  const index = new Uint32Array(D.HEAPF32.buffer, ip, faces).slice();
  const pp = D._malloc(points * 4);
  decoder.GetAttributeDataArrayForAllPoints(mesh, decoder.GetAttributeByUniqueId(mesh, x.attributes.POSITION), D.DT_FLOAT32, points * 4, pp);
  const position = new Float32Array(D.HEAPF32.buffer, pp, points).slice();
  D._free(ip);
  D._free(pp);
  for (const o of [mesh, data, decoder]) D.destroy(o);
  const g = mergeVertices(new THREE.BufferGeometry().setAttribute("position", new THREE.BufferAttribute(position, 3)).setIndex(new THREE.BufferAttribute(index, 1)), 1e-6);
  return { P: g.attributes.position.array, I: new Uint32Array(g.index.array) };
}

/** Grey matter and tracts of the cord: midline, slim and running down the canal. */
function isCord(name, P) {
  let x = 0;
  let lo = Infinity;
  let hi = -Infinity;
  for (let i = 0; i < P.length; i += 3) {
    x = Math.max(x, Math.abs(P[i]));
    lo = Math.min(lo, P[i + 1]);
    hi = Math.max(hi, P[i + 1]);
  }
  return name.endsWith("~M") && x < 0.012 && hi - lo > 0.12;
}

/** Turns a part whose faces, taken over all its shells, point inwards. */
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
    if (!shells.has(r)) shells.set(r, { mid: new THREE.Vector3(), n: 0 });
    const s = shells.get(r);
    s.n++;
    for (const [k, axis] of ["x", "y", "z"].entries()) s.mid[axis] += P[I[t] * 3 + k];
  }
  for (const s of shells.values()) s.mid.divideScalar(s.n);
  const [a, b, c] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  let volume = 0;
  for (let t = 0; t < I.length; t += 3) {
    const { mid } = shells.get(find(I[t]));
    volume += a.fromArray(P, I[t] * 3).sub(mid).dot(b.fromArray(P, I[t + 1] * 3).sub(mid).cross(c.fromArray(P, I[t + 2] * 3).sub(mid)));
  }
  if (volume >= 0) return false;
  for (let t = 0; t < I.length; t += 3) [I[t], I[t + 2]] = [I[t + 2], I[t]];
  return true;
}
