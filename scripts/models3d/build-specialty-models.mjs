// Builds the hematology, rheumatology and immunology models from the approved
// viewer pages (hematologyemr, rheumatologyviewer and emrimmuno3d on Vercel):
// takes the model embedded in the page, corrects it, and writes
// public/3d-models/organs/<organ>/model.glb in the app's own format.
// Only needed to change a model; the app itself just loads the file.
//
//   npm install --no-save @gltf-transform/core@4 @gltf-transform/extensions@4 @gltf-transform/functions@4 draco3dgltf meshoptimizer
//   node scripts/models3d/build-specialty-models.mjs <hematology|rheumatology|immunology> <page.html> [output.glb]
//
// Nothing is moved: positions are the page's own (metres, +X patient left,
// +Y superior, +Z anterior), the same frame as the musculoskeletal model.
//
// Corrected on the way in:
// - A paired structure's side comes from where it lies, not from its label (the
//   rheumatology page had the lateral temporomandibular ligaments swapped and
//   two paired ligaments marked "Midline").
// - The sample "Lymph node" at the origin (between the feet) is left out.
// - Mirrored and inside-out surfaces are turned the right way round, because a
//   cross-section is drawn by colouring back faces.
// - The immunology nodes were subdivided far below what a screen shows; they
//   are thinned to within 0.02 mm of the original surface.
import { readFileSync } from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { Document, NodeIO } from "@gltf-transform/core";
import { KHRDracoMeshCompression } from "@gltf-transform/extensions";
import { draco, prune, weld } from "@gltf-transform/functions";
import draco3d from "draco3dgltf";
import { MeshoptSimplifier } from "meshoptimizer";

const ORGANS = ["hematology", "rheumatology", "immunology"];
const [organ, input, output] = process.argv.slice(2);
if (!ORGANS.includes(organ) || !input) throw new Error(`Usage: build-specialty-models.mjs <${ORGANS.join("|")}> <page.html> [output.glb]`);
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const file = output ?? path.join(root, "public", "3d-models", "organs", organ, "model.glb");

/** Largest distance (metres) a surface may move when it is thinned; 0 keeps every triangle. */
const TOLERANCE = organ === "immunology" ? 0.00002 : 0;
/** Share of open edges from which a surface counts as a sheet or an open tube, not a solid. */
const OPEN = 0.02;

const html = readFileSync(input, "latin1");
function embedded(start) {
  if (start < 0) throw new Error("The page has no embedded model");
  const end = /[^A-Za-z0-9+/=]/g;
  end.lastIndex = start;
  return Buffer.from(html.slice(start, end.exec(html).index), "base64");
}

const io = new NodeIO().registerExtensions([KHRDracoMeshCompression]).registerDependencies({ "draco3d.encoder": await draco3d.createEncoderModule() });
const src = await io.readBinary(new Uint8Array(embedded(html.indexOf("Z2xURgIAAA"))));
await src.transform(weld());
await MeshoptSimplifier.ready;

// The rheumatology page keeps names and categories in a separate list.
const listed = new Map();
if (organ === "rheumatology") {
  const mark = "const parts=await (await fetch('data:application/json;base64,";
  for (const p of JSON.parse(embedded(html.indexOf(mark) + mark.length).toString("utf8"))) listed.set(p.key, p);
}

/** Name without side and without the atlas's "(uncertain name)" brackets. */
function describe(node) {
  const row = listed.get(node.getName());
  const extras = node.getExtras();
  const label = String(row?.name ?? extras.label).trim();
  const paired = /\((left|right)\)$/i.test(label) || (!!row && row.side !== "Midline");
  const source = label.replace(/\s*\((left|right)\)$/i, "").replace(/^\((.*)\)$/, "$1").trim();
  return { source, group: String(row?.category ?? extras.group), system: extras.system, paired };
}

function read(node) {
  const M = node.getWorldMatrix();
  const prims = node.getMesh().listPrimitives();
  if (prims.length !== 1) throw new Error(`${node.getName()} has ${prims.length} surfaces`);
  const p0 = prims[0].getAttribute("POSITION").getArray();
  const n0 = prims[0].getAttribute("NORMAL").getArray();
  const I = new Uint32Array(prims[0].getIndices().getArray());
  const P = new Float32Array(p0.length);
  const N = new Float32Array(n0.length);
  // Cofactors carry normals correctly through scaling and mirroring.
  const c = [
    [M[5] * M[10] - M[6] * M[9], M[6] * M[8] - M[4] * M[10], M[4] * M[9] - M[5] * M[8]],
    [M[2] * M[9] - M[1] * M[10], M[0] * M[10] - M[2] * M[8], M[1] * M[8] - M[0] * M[9]],
    [M[1] * M[6] - M[2] * M[5], M[2] * M[4] - M[0] * M[6], M[0] * M[5] - M[1] * M[4]],
  ];
  const det = M[0] * c[0][0] + M[1] * c[0][1] + M[2] * c[0][2];
  for (let i = 0; i < P.length; i += 3) {
    const n = [0, 1, 2].map((k) => Math.sign(det) * (c[0][k] * n0[i] + c[1][k] * n0[i + 1] + c[2][k] * n0[i + 2]));
    const len = Math.hypot(...n) || 1;
    for (let k = 0; k < 3; k++) {
      P[i + k] = M[k] * p0[i] + M[4 + k] * p0[i + 1] + M[8 + k] * p0[i + 2] + M[12 + k];
      N[i + k] = n[k] / len;
    }
  }
  if (det < 0) turn(I);
  return { P, N, I };
}

function turn(I) {
  for (let t = 0; t < I.length; t += 3) [I[t + 1], I[t + 2]] = [I[t + 2], I[t + 1]];
}

/** Share of open edges, and the enclosed volume (negative when inside out). */
function measure({ P, I }) {
  const ids = new Map();
  const at = new Uint32Array(P.length / 3);
  for (let i = 0; i < at.length; i++) {
    const key = [0, 1, 2].map((k) => Math.round(P[3 * i + k] * 1e6)).join();
    if (!ids.has(key)) ids.set(key, ids.size);
    at[i] = ids.get(key);
  }
  const edges = new Map();
  let volume = 0;
  const v = (i) => [P[3 * i] - P[0], P[3 * i + 1] - P[1], P[3 * i + 2] - P[2]];
  for (let t = 0; t < I.length; t += 3) {
    const tri = [I[t], I[t + 1], I[t + 2]];
    const [a, b, d] = tri.map(v);
    volume += (a[0] * (b[1] * d[2] - b[2] * d[1]) - a[1] * (b[0] * d[2] - b[2] * d[0]) + a[2] * (b[0] * d[1] - b[1] * d[0])) / 6;
    for (let k = 0; k < 3; k++) {
      const x = at[tri[k]];
      const y = at[tri[(k + 1) % 3]];
      if (x === y) continue;
      const key = Math.min(x, y) * ids.size + Math.max(x, y);
      edges.set(key, (edges.get(key) ?? 0) + 1);
    }
  }
  let open = 0;
  for (const n of edges.values()) if (n === 1) open++;
  return { open: open / edges.size, volume };
}

/** Drops vertices no triangle uses. */
function compact({ P, N, I }) {
  const map = new Int32Array(P.length / 3).fill(-1);
  const p = [];
  const n = [];
  const out = I.map((i) => {
    if (map[i] < 0) {
      map[i] = p.length / 3;
      p.push(P[3 * i], P[3 * i + 1], P[3 * i + 2]);
      n.push(N[3 * i], N[3 * i + 1], N[3 * i + 2]);
    }
    return map[i];
  });
  return { P: new Float32Array(p), N: new Float32Array(n), I: out };
}

const doc = new Document();
doc.getRoot().getAsset().generator = "NuvaLyf build-specialty-models";
const buffer = doc.createBuffer();
const scene = doc.createScene(organ);
const material = doc.createMaterial("tissue").setMetallicFactor(0);
const accessor = (type, array) => doc.createAccessor().setType(type).setArray(array).setBuffer(buffer);
const used = new Set();
let before = 0;
let after = 0;

for (const node of src.getRoot().listNodes()) {
  if (!node.getMesh()) continue;
  const { source, group, system, paired } = describe(node);
  if (source === "Lymph node") {
    console.log("left out: the sample lymph node at the origin");
    continue;
  }
  let g = read(node);
  before += g.I.length / 3;
  const { open, volume } = measure(g);
  if (volume < 0 && open < OPEN) {
    turn(g.I);
    g.N = g.N.map((v) => -v);
    console.log(`turned the right way round: ${source}`);
  }
  if (TOLERANCE && g.I.length > 600) {
    const [index] = MeshoptSimplifier.simplify(g.I, g.P, 3, 300, TOLERANCE, ["ErrorAbsolute", "LockBorder"]);
    g = compact({ ...g, I: index });
  }
  after += g.I.length / 3;

  let lo = Infinity;
  let hi = -Infinity;
  for (let i = 0; i < g.P.length; i += 3) {
    lo = Math.min(lo, g.P[i]);
    hi = Math.max(hi, g.P[i]);
  }
  const x = (lo + hi) / 2;
  // A structure lying wholly on one side whose twin exists is one of a pair, whatever its label says.
  const twin = !paired && Math.min(Math.abs(lo), Math.abs(hi)) > 0.01 && lo * hi > 0 && [...listed.values()].filter((p) => p.name === source || p.name === `(${source})`).length > 1;
  const side = paired || twin ? (x > 0 ? "L" : "R") : "M";
  const said = listed.get(node.getName())?.side?.[0] ?? (/\((left|right)\)$/i.exec(String(node.getExtras().label))?.[1][0].toUpperCase() ?? "M");
  if (said !== side) console.log(`side corrected: ${source} ${said} -> ${side}`);

  const name = `${source.replace(/[^A-Za-z0-9]+/g, "_").replace(/^_|_$/g, "")}_${side}`;
  if (used.has(name)) throw new Error(`Two parts are called ${name}`);
  used.add(name);
  const prim = doc.createPrimitive().setMaterial(material).setIndices(accessor("SCALAR", g.I)).setAttribute("POSITION", accessor("VEC3", g.P)).setAttribute("NORMAL", accessor("VEC3", g.N));
  const extras = { source, side, group, ...(system ? { system } : {}), ...(open >= OPEN ? { open: true } : {}) };
  scene.addChild(doc.createNode(name).setMesh(doc.createMesh(name).addPrimitive(prim)).setExtras(extras));
}

await doc.transform(prune({ keepExtras: true }), draco({ quantizePosition: 14, quantizeNormal: 9, encodeSpeed: 1, decodeSpeed: 5 }));
await io.write(file, doc);
console.log(`${file}: ${used.size} parts, ${before} -> ${after} triangles`);
