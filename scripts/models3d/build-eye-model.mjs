// Builds public/3d-models/organs/eye/model.glb from the approved eye marking
// page (Z-Anatomy eyes plus that page's own eyelids, lashes and optic nerve).
// Only needed to change the model; the app itself just loads the file.
//
//   npm install --no-save @gltf-transform/core@4 @gltf-transform/extensions@4 @gltf-transform/functions@4 draco3dgltf meshoptimizer
//   node scripts/models3d/build-eye-model.mjs "eye_emr (5) compressed.html" [output.glb]
//
// The page's right and left eyes are mirror images, so each part is stored once
// and shown by two nodes, <Part>_R and <Part>_L (x mirrored), with glTF extras
// { part, side, origin, axis } read by the eye profile in
// features/models3d/organ-profiles.ts. Choroid, ciliary body, drainage angle,
// macula and optic disc are not in the source; they are drawn here to scale
// because the clinic marks findings on them.
// Axes: +X patient left, +Y superior, +Z anterior. Units: metres, origin at the
// body midline at sole level (same frame as the musculoskeletal model).
import { readFileSync } from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { gunzipSync } from "zlib";
import { Document, NodeIO } from "@gltf-transform/core";
import { KHRDracoMeshCompression, KHRMaterialsClearcoat } from "@gltf-transform/extensions";
import { draco, prune } from "@gltf-transform/functions";
import draco3d from "draco3dgltf";
import { MeshoptSimplifier } from "meshoptimizer";
import * as THREE from "three";
import { MeshBVH } from "three-mesh-bvh";
import { mergeGeometries, mergeVertices, toCreasedNormals } from "three/addons/utils/BufferGeometryUtils.js";

const [input, output] = process.argv.slice(2);
if (!input) throw new Error("Pass the eye marking page (.html)");
const file = output ?? path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "public", "3d-models", "organs", "eye", "model.glb");
const V = THREE.Vector3;
await MeshoptSimplifier.ready;

/* ------------------------------------------------ the page: right-eye model and its build() */

const html = readFileSync(input, "latin1");
const start = html.indexOf('["OD","data:') + 7;
const uri = html.slice(start, html.indexOf('"', start));
let glb = Buffer.from(uri.slice(uri.indexOf(",") + 1), "base64");
if (uri.startsWith("data:application/gzip")) glb = unpack(gunzipSync(glb));

/** Undoes the page's lossless packing: byte planes, delta coded. */
function unpack(z) {
  const n = z.readUInt32LE(12);
  const j = JSON.parse(z.subarray(20, 20 + n).toString("utf8"));
  const o = 28 + n;
  const out = Buffer.alloc(z.length);
  z.copy(out, 0, 0, o);
  let i = o;
  for (const a of j.accessors) {
    const v = j.bufferViews[a.bufferView];
    const w = { 5126: 4, 5125: 4, 5123: 2, 5121: 1 }[a.componentType] * { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 }[a.type];
    const s = o + (v.byteOffset ?? 0);
    for (let k = 0; k < w; k++) for (let c = 0, q = s + k; q < s + v.byteLength; q += w) out[q] = c = (c + z[i++]) & 255;
  }
  return out;
}

const mine = [];
const group = new THREE.Group();
{
  const n = glb.readUInt32LE(12);
  const j = JSON.parse(glb.subarray(20, 20 + n).toString("utf8"));
  const read = (index) => {
    const a = j.accessors[index];
    const v = j.bufferViews[a.bufferView];
    const at = 28 + n + (v.byteOffset ?? 0);
    const bytes = glb.buffer.slice(glb.byteOffset + at, glb.byteOffset + at + v.byteLength);
    return a.componentType === 5126 ? new Float32Array(bytes) : a.componentType === 5125 ? new Uint32Array(bytes) : Uint32Array.from(new Uint16Array(bytes));
  };
  for (const node of j.nodes) {
    const p = j.meshes[node.mesh].primitives[0];
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(read(p.attributes.POSITION), 3));
    g.setIndex(new THREE.BufferAttribute(read(p.indices), 1));
    const o = new THREE.Mesh(g);
    o.position.fromArray(node.translation ?? [0, 0, 0]);
    o.quaternion.fromArray(node.rotation ?? [0, 0, 0, 1]);
    o.scale.fromArray(node.scale ?? [1, 1, 1]);
    o.userData.label = node.extras.label;
    group.add(o);
    mine.push(o);
  }
  group.updateMatrixWorld(true);
}
// The page's own function, unchanged; it adds the schematic parts to `mine`.
const EYES = {};
const from = html.indexOf("function build(eye,group,mine){");
const source = html.slice(from, html.indexOf("\n}\n", from) + 2);
new Function("THREE", "V", "EYES", "planes", "parts", "mergeGeometries", "speckle", "skin", "paint", "eye", "group", "mine", `${source}\nbuild(eye,group,mine)`)(
  THREE, V, EYES, [], [], mergeGeometries, () => null, (color) => new THREE.MeshPhysicalMaterial({ color }), () => {}, "OD", group, mine,
);
group.updateMatrixWorld(true);
const { globe, a: axis, g: radius, iris } = EYES.OD;

/* ------------------------------------------------ parts */

/** Page label → [node name, colour, opacity, triangles to aim for, tissue]. */
const PARTS = [
  [/^Upper eyelid \(/, "Upper_eyelid", 0xc68e72, 1, 4000],
  [/^Lower eyelid \(/, "Lower_eyelid", 0xc68e72, 1, 4000],
  [/eyelashes/, "Eyelashes", 0x0d0806, 1, 4000],
  [/caruncle/i, "Caruncle", 0xc4645f, 1, 800],
  [/^Conjunctiva/, "Conjunctiva", 0xf0b4ac, 0.14, 2000],
  [/^Cornea/, "Cornea", 0xcfe9ff, 0.1, 9000],
  [/^Sclera/, "Sclera", 0xeee6dc, 1, 16000],
  [/^Iris/, "Iris", 0x6b4226, 1, 22000],
  [/^Pupil/, "Pupil", 0x000000, 1, 400],
  [/^Lens/, "Lens", 0xf2e6b8, 0.6, 7000],
  [/^Zonular/, "Zonular_fibres", 0xd9cdb8, 1, 30000],
  [/^Anterior chamber/, "Anterior_chamber", 0xbfe3ee, 0.15, 6000],
  [/^Vitreous/, "Vitreous", 0xbfe3ee, 0.12, 6000],
  [/^Retina/, "Retina", 0xd9704f, 1, 16000],
  [/^Central retinal artery/, "Central_retinal_artery", 0xb3202a, 1, 34000],
  [/^Long posterior ciliary/, "Ciliary_arteries", 0xb3202a, 1, 4000],
  [/^Supratrochlear artery/, "Supratrochlear_artery", 0xb3202a, 1, 4000],
  [/^Optic nerve/, "Optic_nerve", 0xe6cf8a, 1, 5000],
  [/^Trochlear nerve/, "Trochlear_nerve", 0xe6cf8a, 1, 3700],
  [/^Medial rectus/, "Medial_rectus", 0xa8423c, 1, 7000],
  [/^Lateral rectus/, "Lateral_rectus", 0xa8423c, 1, 7000],
  [/^Superior rectus/, "Superior_rectus", 0xa8423c, 1, 7000],
  [/^Inferior rectus/, "Inferior_rectus", 0xa8423c, 1, 7000],
  [/^Superior oblique/, "Superior_oblique", 0xa8423c, 1, 7000],
  [/^Inferior oblique/, "Inferior_oblique", 0xa8423c, 1, 7000],
  [/^Trochlea of/, "Trochlea", 0xc9b79c, 1, 1600],
  [/^Suspensory ligament/, "Suspensory_ligament", 0xcdbfa8, 1, 14000],
  [/^Levator palpebrae/, "Levator_palpebrae", 0xa8423c, 1, 9000],
  [/^Palpebral part of orbicularis/, "Orbicularis_oculi", 0xb5564c, 1, 9000],
  [/^Superior tarsus/, "Upper_tarsus", 0xdcb8a2, 1, 2500],
  [/^Inferior tarsus/, "Lower_tarsus", 0xdcb8a2, 1, 2000],
  [/^Corrugator/, "Corrugator", 0xa8423c, 1, 3000],
  [/^Lacrimal gland/, "Lacrimal_gland", 0xd99a8a, 1, 9000],
  [/^(Lacrimal canaliculus|Ampulla)/, "Lacrimal_canaliculi", 0xd99a8a, 1, 5000],
  [/^Lacrimal sac/, "Lacrimal_sac", 0xd99a8a, 1, 3500],
  [/^Nasolacrimal duct/, "Nasolacrimal_duct", 0xd99a8a, 1, 3500],
];
/** Left out: they repeat the sclera, retina and lids, or are fragments. */
const SKIP = /^(Anterior segment|Posterior segment|Infra-orbital)/;
const TISSUE = { Sclera: globe, Iris: iris };
/** Largest allowed distance from the original surface. */
const ERROR = 0.00005;

function baked(o) {
  const list = [];
  o.traverse((m) => {
    if (!m.isMesh) return;
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", m.geometry.attributes.position.clone());
    g.setIndex(m.geometry.index ? m.geometry.index.clone() : [...Array(m.geometry.attributes.position.count).keys()]);
    g.applyMatrix4(m.matrixWorld);
    if (m.matrixWorld.determinant() < 0) for (let i = 0; i < g.index.count; i += 3) {
      const b = g.index.getX(i + 1);
      g.index.setX(i + 1, g.index.getX(i + 2));
      g.index.setX(i + 2, b);
    }
    list.push(g);
  });
  return list;
}
const out = [];
function put(name, g, color, opacity, crease = 0.9) {
  // toCreasedNormals joins points closer than 0.01 units, so it needs millimetres.
  const smooth = mergeVertices(toCreasedNormals(g.clone().scale(1000, 1000, 1000), crease), 1e-4).scale(0.001, 0.001, 0.001);
  const at = TISSUE[name];
  out.push({ name, g: smooth, color, opacity, extras: at ? { origin: at.toArray().map((v) => +v.toFixed(6)), axis: axis.toArray().map((v) => +v.toFixed(4)) } : {} });
}

/** The source draws the retinal vessels behind the retina; they lie on its inner surface. */
function layOnRetina(g) {
  const P = g.attributes.position;
  const retina = new MeshBVH(solids.Retina);
  const inner = [];
  const p = new V();
  const radii = [];
  for (let i = 0; i < P.count; i++) {
    const d = p.fromBufferAttribute(P, i).sub(globe).length();
    if (d < radius) radii.push(d);
  }
  radii.sort((a, b) => a - b);
  for (let i = 0; i < 40; i++) {
    const h = retina.raycastFirst(new THREE.Ray(globe, new V(Math.sin(i), Math.cos(i * 1.7), -2).normalize()), THREE.DoubleSide);
    if (h) inner.push(h.distance);
  }
  inner.sort((a, b) => a - b);
  const shift = radii[radii.length >> 1] - (inner[inner.length >> 1] - 0.00006);
  console.log("retinal vessels at mm", [0.02, 0.5, 0.98].map((k) => +(radii[Math.floor(radii.length * k)] * 1000).toFixed(2)), "retina inner", +(inner[inner.length >> 1] * 1000).toFixed(2));
  for (let i = 0; i < P.count; i++) {
    p.fromBufferAttribute(P, i).sub(globe);
    const d = p.length();
    p.setLength(d - shift * (1 - THREE.MathUtils.smoothstep(d, radius, radius + 0.002))).add(globe);
    P.setXYZ(i, p.x, p.y, p.z);
  }
}
function split(g, test) {
  const P = g.attributes.position;
  const lists = [[], []];
  const p = new V();
  for (let t = 0; t < g.index.count; t += 3) {
    const ids = [0, 1, 2].map((k) => g.index.getX(t + k));
    lists[ids.every((i) => test(p.fromBufferAttribute(P, i))) ? 0 : 1].push(...ids);
  }
  return lists.map((I) => mergeVertices(new THREE.BufferGeometry().setAttribute("position", P.clone()).setIndex(I).toNonIndexed(), 1e-7));
}

const used = new Set();
const solids = {};
for (const [re, name, color, opacity, target] of PARTS) {
  const list = mine.filter((o) => re.test(o.userData.label));
  if (!list.length) throw new Error(`Not in the page: ${name}`);
  list.forEach((o) => used.add(o));
  let g = mergeVertices(mergeGeometries(list.flatMap(baked)), 1e-7);
  if (["Sclera", "Retina", "Iris"].includes(name)) solids[name] = g;
  if (name === "Central_retinal_artery") layOnRetina(g);
  const before = g.index.count / 3;
  if (before > target) {
    const P = g.attributes.position.array;
    let [I] = MeshoptSimplifier.simplify(new Uint32Array(g.index.array), P, 3, target * 3, ERROR, ["ErrorAbsolute"]);
    // Bundles of hairs cannot collapse further without losing their caps.
    if (I.length > target * 3 * 1.5) [I] = MeshoptSimplifier.simplify(new Uint32Array(g.index.array), P, 3, target * 3, ERROR * 3, ["ErrorAbsolute", "Prune"]);
    g = g.clone().setIndex(new THREE.BufferAttribute(I, 1));
  }
  console.log(name.padEnd(24), before, "->", g.index.count / 3);
  if (name === "Central_retinal_artery") {
    // The stretch outside the globe is its own part, shown with the nerves.
    const [inside, outside] = split(g, (p) => p.distanceTo(globe) < radius - 0.0002);
    put(name, inside, color, opacity);
    put("Central_retinal_artery_orbital", outside, color, opacity);
  } else put(name, g, color, opacity);
}
const left = mine.filter((o) => !used.has(o) && !SKIP.test(o.userData.label)).map((o) => o.userData.label);
if (left.length) console.log("not used:", left.join(", "));

/* ------------------------------------------------ parts drawn to scale */

const up = new V(0, 1, 0).addScaledVector(axis, -axis.y).normalize();
const lateral = up.clone().cross(axis).normalize(); // towards the patient's left: nasal for the right eye
const bvh = Object.fromEntries(Object.entries(solids).map(([k, g]) => [k, new MeshBVH(g)]));
/** Distances from the globe centre to every wall of a part along a direction. */
const walls = (part, dir) => bvh[part].raycast(new THREE.Ray(globe, dir), THREE.DoubleSide).map((h) => h.distance).sort((a, b) => a - b);
const polar = (theta, phi) => axis.clone().multiplyScalar(Math.cos(theta)).addScaledVector(lateral, Math.sin(theta) * Math.cos(phi)).addScaledVector(up, Math.sin(theta) * Math.sin(phi));
const median = (list) => list.sort((a, b) => a - b)[list.length >> 1];
const ring = (part, theta, pick) => median([...Array(24).keys()].map((k) => pick(walls(part, polar(theta, (k / 24) * 2 * Math.PI)))).filter(Number.isFinite));
const retinaOut = ring("Retina", 2.2, (w) => w.at(-1));
const scleraIn = ring("Sclera", 2.2, (w) => w[0]);
const scleraOut = ring("Sclera", 2.2, (w) => w.at(-1));
const irisBox = new THREE.Box3();
let irisR = 0;
{
  const P = solids.Iris.attributes.position;
  const p = new V();
  for (let i = 0; i < P.count; i++) {
    p.fromBufferAttribute(P, i).sub(globe);
    const z = p.dot(axis);
    irisBox.expandByPoint(new V(0, 0, z));
    irisR = Math.max(irisR, p.addScaledVector(axis, -z).length());
  }
}
const mm = (v) => +(v * 1000).toFixed(2);
console.log("mm: globe", mm(radius), "retina outer", mm(retinaOut), "sclera", mm(scleraIn), mm(scleraOut), "iris r", mm(irisR), "z", mm(irisBox.min.z), mm(irisBox.max.z), "centre", globe.toArray().map(mm), "axis", axis.toArray().map((v) => +v.toFixed(3)));

/** Turns a closed outline of [distance from the axis, position along it] about the eye's axis. */
function lathe(outline, segments) {
  const P = [];
  const I = [];
  const n = outline.length;
  for (let i = 0; i < segments; i++) {
    const phi = (i / segments) * Math.PI * 2;
    const r = lateral.clone().multiplyScalar(Math.cos(phi)).addScaledVector(up, Math.sin(phi));
    for (const [d, z] of outline) P.push(...globe.clone().addScaledVector(r, d).addScaledVector(axis, z).toArray());
    for (let k = 0; k < n; k++) {
      const A = i * n + k;
      const B = i * n + ((k + 1) % n);
      const C = ((i + 1) % segments) * n + k;
      const D = ((i + 1) % segments) * n + ((k + 1) % n);
      I.push(A, B, C, B, D, C);
    }
  }
  const g = new THREE.BufferGeometry().setAttribute("position", new THREE.BufferAttribute(new Float32Array(P), 3)).setIndex(I);
  // Face outwards whichever way the outline runs.
  let volume = 0;
  const [x, y, z] = [new V(), new V(), new V()];
  for (let t = 0; t < I.length; t += 3) volume += x.fromArray(P, I[t] * 3).sub(globe).dot(y.fromArray(P, I[t + 1] * 3).sub(globe).cross(z.fromArray(P, I[t + 2] * 3).sub(globe)));
  if (volume < 0) for (let t = 0; t < I.length; t += 3) [I[t + 1], I[t + 2]] = [I[t + 2], I[t + 1]];
  return g.setIndex(I);
}
{
  // Choroid: fills the gap between retina and sclera, back to the ora serrata.
  const gap = scleraIn - retinaOut;
  const r0 = retinaOut + Math.min(0.00004, gap * 0.1);
  const r1 = scleraIn - Math.min(0.00004, gap * 0.1);
  const arc = (r, k) => [r * Math.sin(k), r * Math.cos(k)];
  const angles = [...Array(41).keys()].map((k) => 1.12 + ((Math.PI - 0.004 - 1.12) * k) / 40);
  if (gap > 0.0001) put("Choroid", lathe([...angles.map((k) => arc(r0, k)), ...[...angles].reverse().map((k) => arc(r1, k))], 72), 0x7a2d2a, 1);
  // Ciliary body: a wedge behind the iris root, against the sclera, with its processes.
  const z = irisBox.min.z;
  const wall = (h) => Math.sqrt(Math.max(0, scleraIn ** 2 - h ** 2)) - 0.0001;
  put("Ciliary_body", lathe([[irisR - 0.0002, z + 0.0004], [wall(z + 0.0004), z + 0.0004], [wall(z - 0.0018), z - 0.0018], [wall(z - 0.0038), z - 0.0038], [wall(z - 0.0038) - 0.00025, z - 0.0038], [irisR + 0.0008, z - 0.0016]], 96), 0x6e3d30, 1, 0.5);
  // Drainage angle: the ring where iris meets cornea.
  const at = [irisR + 0.0001, z + 0.0009];
  put("Drainage_angle", lathe([...Array(10).keys()].map((k) => [at[0] + 0.00028 * Math.cos((k / 10) * 2 * Math.PI), at[1] + 0.00028 * Math.sin((k / 10) * 2 * Math.PI)]), 96), 0xd8b46a, 1);
}
/** A patch lying on the inside of the retina. */
function patch(direction, size, lift) {
  const e1 = lateral.clone().addScaledVector(direction, -lateral.dot(direction)).normalize();
  const e2 = direction.clone().cross(e1);
  const P = [];
  const I = [];
  const RINGS = 8;
  const N = 40;
  const at = (d, phi) => {
    const dir = direction.clone().multiplyScalar(retinaOut).addScaledVector(e1, d * Math.cos(phi)).addScaledVector(e2, d * Math.sin(phi)).normalize();
    return globe.clone().addScaledVector(dir, (walls("Retina", dir)[0] ?? retinaOut) - lift);
  };
  P.push(...at(0, 0).toArray());
  for (let i = 1; i <= RINGS; i++) for (let k = 0; k < N; k++) P.push(...at((size * i) / RINGS, (k / N) * 2 * Math.PI).toArray());
  const id = (i, k) => 1 + (i - 1) * N + (k % N);
  for (let k = 0; k < N; k++) I.push(0, id(1, k + 1), id(1, k));
  for (let i = 1; i < RINGS; i++) for (let k = 0; k < N; k++) I.push(id(i, k), id(i, k + 1), id(i + 1, k), id(i, k + 1), id(i + 1, k + 1), id(i + 1, k));
  return new THREE.BufferGeometry().setAttribute("position", new THREE.BufferAttribute(new Float32Array(P), 3)).setIndex(I);
}
// Disc where the page's optic nerve leaves the globe; macula on the pit (fovea) of the source retina.
const disc = axis.clone().multiplyScalar(-0.96).addScaledVector(lateral, 0.25).normalize();
const macula = axis.clone().multiplyScalar(-1).addScaledVector(lateral, -0.36).normalize();
put("Macula", patch(macula, 0.0024, 0.00004), 0x8c2f14, 0.3);
put("Optic_disc", patch(disc, 0.00095, 0.00005), 0xf4cf9b, 1);

/* ------------------------------------------------ write */

const doc = new Document();
doc.getRoot().getAsset().generator = "NuvaLyf build-eye-model";
const buffer = doc.createBuffer();
const scene = doc.createScene("eyes");
const clearcoat = doc.createExtension(KHRMaterialsClearcoat);
const accessor = (type, array) => doc.createAccessor().setType(type).setArray(array).setBuffer(buffer);
let triangles = 0;
for (const { name, g, color, opacity, extras } of out) {
  const c = new THREE.Color(color);
  const wet = /Cornea|Conjunctiva|Sclera|Iris|Lens|rectus|oblique|Lacrimal_gland/.test(name);
  const m = doc.createMaterial(name).setBaseColorFactor([c.r, c.g, c.b, opacity]).setMetallicFactor(0).setRoughnessFactor(opacity < 1 ? 0.12 : wet ? 0.42 : 0.6);
  if (opacity < 1) m.setAlphaMode("BLEND");
  if (wet) m.setExtension("KHR_materials_clearcoat", clearcoat.createClearcoat().setClearcoatFactor(0.35).setClearcoatRoughnessFactor(0.2));
  const prim = doc.createPrimitive().setMaterial(m).setIndices(accessor("SCALAR", new Uint32Array(g.index.array))).setAttribute("POSITION", accessor("VEC3", new Float32Array(g.attributes.position.array))).setAttribute("NORMAL", accessor("VEC3", new Float32Array(g.attributes.normal.array)));
  const mesh = doc.createMesh(name).addPrimitive(prim);
  scene.addChild(doc.createNode(`${name}_R`).setMesh(mesh).setExtras({ part: name, side: "R", ...extras }));
  scene.addChild(doc.createNode(`${name}_L`).setMesh(mesh).setScale([-1, 1, 1]).setExtras({ part: name, side: "L", ...extras }));
  triangles += g.index.count / 3;
}
await doc.transform(prune({ keepExtras: true }), draco({ quantizePosition: 14, quantizeNormal: 8, encodeSpeed: 1, decodeSpeed: 5 }));
await new NodeIO()
  .registerExtensions([KHRDracoMeshCompression, KHRMaterialsClearcoat])
  .registerDependencies({ "draco3d.encoder": await draco3d.createEncoderModule(), "draco3d.decoder": await draco3d.createDecoderModule() })
  .write(file, doc);
console.log(`${file}: ${out.length} parts per eye, ${triangles} triangles`);
