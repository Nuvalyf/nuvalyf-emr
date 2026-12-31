// Builds the male reproductive, maxillofacial, skin and pregnancy models
// (public/3d-models/organs/<organ>/model.glb) from the data
// files of the approved chart pages. Only needed to change the models; the app
// itself just loads the files.
//
//   npm install --no-save @gltf-transform/core@4 @gltf-transform/extensions@4 @gltf-transform/functions@4 draco3dgltf meshoptimizer
//   node scripts/models3d/build-specialty-models.mjs <organ> <folder or file> [output.glb]
//
//   male-reproductive  folder with anatomy.json, mesh.json
//   maxillofacial      folder with parts-1.json ... parts-6.json
//   skin               folder with parts.json, atlas.bin, shade.bin
//   pregnancy          preg.json: shapes exported from the running page, per week
//
// Axes: +X patient left, +Y superior, +Z anterior. Units: metres. Each node
// carries glTF extras { structure, side, variant? }, read by
// features/models3d/specialty-profiles.ts. Colours are in the model file.
import { readFileSync, mkdirSync } from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { Document, NodeIO } from "@gltf-transform/core";
import { KHRDracoMeshCompression } from "@gltf-transform/extensions";
import { draco } from "@gltf-transform/functions";
import draco3d from "draco3dgltf";
import { MeshoptSimplifier } from "meshoptimizer";
import * as THREE from "three";

const [organ, source, output] = process.argv.slice(2);
const BUILD = { "male-reproductive": male, maxillofacial, skin, pregnancy };
if (!BUILD[organ] || !source) throw new Error(`Pass one of ${Object.keys(BUILD).join(", ")} and its data`);
const file = output ?? path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "public", "3d-models", "organs", organ, "model.glb");
const json = (p) => JSON.parse(readFileSync(p, "utf8"));
const bytes = (b) => b.buffer.slice(b.byteOffset, b.byteOffset + b.length);
const from64 = (s) => bytes(Buffer.from(s, "base64"));

/** One piece of the model: positions in mm, triangles, colour, and optionally shading per point or a split into named regions. */
const piece = (structure, side, p, index, color, error, more = {}) => ({ structure, side, p, index, color, error, ...more });

/* ------------------------------------------------ male reproductive */

function male() {
  const { parts } = json(path.join(source, "anatomy.json"));
  const mesh = from64(json(path.join(source, "mesh.json"))[0]);
  const NAMES = { "Ductus deferens": "Ductus (vas) deferens", "Seminal gland": "Seminal gland (vesicle)", "Sigmoid colon": "Rectum & sigmoid colon", "Urogenital region": "Skin of penis & scrotum" };
  const COLORS = [
    [/^Testis/, "#e3c3ae"], [/^Epididymis/, "#cf9580"], [/^Ductus/, "#ecd3b4"], [/^Ejaculatory/, "#e6bf94"], [/^Urethra/, "#e79a93"], [/^Prostate/, "#c98672"], [/^Seminal/, "#e0b184"],
    [/^Corpus cav/, "#b5606a"], [/^Corpus spo/, "#c97a80"], [/^Glans/, "#d08a86"], [/bladder/, "#d99a86"], [/^Ureter/, "#e9c79c"], [/symphysis/, "#b3ced1"], [/^(Hip bone|Sacrum|Coccyx)/, "#e8d9ba"],
    [/^Sigmoid/, "#cf9184"], [/^Urogenital/, "#d9a583"], [/^Tendinous/, "#e2d9c6"], [/arter/i, "#c9302e"], [/vein/i, "#4467ab"], [/./, "#a8443a"],
  ];
  return parts.map((q) => {
    const u = new Uint16Array(mesh, q.p, q.nv * 4);
    const p = new Float32Array(q.nv * 3);
    for (let i = 0; i < q.nv; i++) for (let a = 0; a < 3; a++) p[i * 3 + a] = q.lo[a] + (u[i * 4 + a] / 65535) * (q.hi[a] - q.lo[a]);
    const index = q.w === 2 ? new Uint16Array(mesh, q.i, q.nf * 3) : new Uint32Array(mesh, q.i, q.nf * 3);
    return piece(NAMES[q.name] ?? q.name, q.side, p, index, COLORS.find(([r]) => r.test(q.name))[1], /bone|Sacrum|Coccyx|colon/.test(q.name) ? 0.15 : 0.05);
  });
}

/* ------------------------------------------------ maxillofacial */

const FACE_COLORS = { bone: "#e0cda9", tooth: "#f1e9d7", gum: "#cf7672", mucosa: "#bb6260", muscle: "#98382f", tendon: "#d3c7ae", nerve: "#e2b945", artery: "#bd2422", vein: "#3a5895", gland: "#cb9763", node: "#8aa258", cart: "#abc2c6", sinus: "#d69890", skin: "#d09a78", sclera: "#efe6dd", hair: "#4a3222", iris: "#4d6d75" };
const FACE_GROUPS = { "Facial bones": "bone", "Upper teeth": "tooth", "Lower teeth": "tooth", Gingiva: "gum", "TMJ and ligaments": "tendon", Cranium: "bone", "Paranasal sinuses": "sinus", "Muscles of mastication": "muscle", "Muscles of facial expression": "muscle", "Tongue, floor of mouth and suprahyoid": "muscle", "Palate and pharynx": "mucosa", Nerves: "nerve", Arteries: "artery", Veins: "vein", "Salivary glands": "gland", "Lymph nodes": "node", "Nasal and laryngeal cartilage": "cart", Orbit: "muscle", "Hyoid and cervical spine": "bone", "Skin and ear": "skin" };

function faceTissue({ id, group }) {
  const rules = [
    [/^(Tongue|Gingiva)/, "gum"], [/^(Epicranial|Intermediate tendon|Superior tarsus|Inferior tarsus|Median thyrohyoid)/, "tendon"], [/^(Articular disc|Intervertebral|Auditory)/, "cart"], [/constrictor|pharyngeus muscle/, "muscle"],
    [/^Palatine tonsil/, "node"], [/^(Sclera|Lens|Cornea)/, "sclera"], [/^Iris/, "iris"], [/^Lacrimal gland/, "gland"], [/^(Lacrimal sac|Nasolacrimal)/, "mucosa"], [/^Eyebrow/, "hair"],
  ];
  return rules.find(([r]) => r.test(id))?.[1] ?? FACE_GROUPS[group];
}

/** The page's regions of the mandible, by position (mm, origin between the jaw joints). */
function jawRegion(X, y, z) {
  const x = Math.abs(X);
  if (z > 56 && x < 19) return "symphysis";
  if (y > -24) return z < 19 ? "condyle" : "coronoid process";
  if (z < 34 && y > -47 + z * 0.1) return "ramus";
  if (z < 32) return "angle";
  return y > -40 && z < 40 ? "ramus" : "body";
}

function maxillofacial() {
  const list = [];
  for (let f = 1; f <= 6; f++) {
    for (const q of json(path.join(source, `parts-${f}.json`))) {
      const p = new Float32Array(q.nv * 3);
      const index = new Uint32Array(q.ni);
      const at = [0, 0, 0];
      for (let i = 0; i < p.length; i++) p[i] = (at[i % 3] += q.p[i]) / 200;
      for (let i = 0, l = 0; i < index.length; i++) index[i] = l += q.i[i];
      const side = q.side === "left" ? "L" : q.side === "right" ? "R" : "M";
      const tissue = faceTissue(q);
      const structure = q.fdi ? `Tooth ${q.fdi} – ${q.name}` : q.name.replace(/, (left|right)$/, "");
      const error = { tooth: 0.05, nerve: 0.06, artery: 0.06, vein: 0.06, bone: 0.12 }[tissue] ?? 0.1;
      // Neighbours of one tissue differ a little, so their borders can be seen.
      const c = new THREE.Color(FACE_COLORS[tissue]);
      if (!q.fdi && q.id !== "Mandible") c.offsetHSL(0, 0, ((hash(structure) % 100) / 100 - 0.5) * 0.07);
      const more = { shade: Uint8Array.from(q.a) };
      if (q.id === "Mandible") {
        const names = [["Mandible, symphysis", "M"]];
        for (const n of ["condyle", "coronoid process", "ramus", "angle", "body"]) for (const s of ["L", "R"]) names.push([`Mandible, ${n}`, s]);
        more.split = {
          names,
          of: (v) => {
            const [x, y, z] = p.subarray(v * 3, v * 3 + 3);
            const n = jawRegion(x, y, z);
            return names.findIndex((k) => k[0] === `Mandible, ${n}` && (k[1] === "M" || k[1] === (x > 0 ? "L" : "R")));
          },
        };
      }
      list.push(piece(structure, side, p, index, `#${c.getHexString()}`, error, { ...more, group: q.group }));
    }
  }
  return list;
}

function hash(s) {
  let h = 7;
  for (const c of s) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return h;
}

/* ------------------------------------------------ skin */

function skin() {
  const meta = json(path.join(source, "parts.json"));
  const b = bytes(readFileSync(path.join(source, "atlas.bin")));
  const ao = readFileSync(path.join(source, "shade.bin"));
  const COLORS = ["#dcae90", "#d8a789", "#dbab8d", "#d9a98a", "#d6a486", "#c98f78", "#eed6c8"];
  const list = [];
  let o = 0;
  let s = 0;
  for (const [raw, n, k, group] of meta) {
    const q = new Float32Array(b, o, n);
    o += 4 * n;
    const index = new Uint32Array(b, o, k);
    o += 4 * k;
    const shade = Uint8Array.from({ length: n / 3 }, (_, i) => ao[s + i] ?? 255);
    s += n / 3;
    const p = new Float32Array(n);
    for (let j = 0; j < n; j += 3) p.set([q[j] * 1000, q[j + 2] * 1000, -q[j + 1] * 1000], j);
    const side = /\.l$/.test(raw) ? "L" : /\.r$/.test(raw) ? "R" : "M";
    const name = raw.replace(/\.[lr]$/, "");
    list.push(piece(name, side, p, index, COLORS[group], 0.05, { shade, variant: "male" }));
    if (name !== "Urogenital region") list.push(piece(name, side, femaleBody(p), index, COLORS[group], 0.05, { shade, variant: "female" }));
    else {
      const g = new THREE.SphereGeometry(1, 32, 24, side === "L" ? Math.PI / 2 : -Math.PI / 2, Math.PI);
      g.scale(36, 32, 65);
      g.rotateX(-0.38);
      g.translate(0, -41 + 855, 15);
      list.push(piece(name, side, Float32Array.from(g.attributes.position.array), g.index.array, COLORS[group], 0.05, { variant: "female" }));
    }
  }
  if (o !== b.byteLength) throw new Error("atlas.bin does not match parts.json");
  return list;
}

/** The page's illustrative adult female shape: one smooth change of the same surface. */
function femaleBody(p) {
  const out = new Float32Array(p.length);
  const bell = (a, b) => Math.exp(-((a / b) ** 2));
  for (let j = 0; j < p.length; j += 3) {
    const [x, h, z] = p.subarray(j, j + 3);
    const flank = bell(Math.max(0, Math.abs(x) - 155), 52);
    const width = 1 - 0.115 * bell(h - 1360, 206) - 0.145 * bell(h - 1090, 125) * flank + 0.105 * bell(h - 864, 140) * flank;
    const chest = bell(Math.abs(x) - 91, 66) * bell(h - 1271, 62) * THREE.MathUtils.smoothstep(z, 25, 98);
    out.set([x * width, (h - 855) * 0.962 + 855 - 9 * chest, z * (1 - 0.1 * bell(h - 1110, 160) * flank) + 64 * chest], j);
  }
  return out;
}

/* ------------------------------------------------ pregnancy */

const BABY = { 0: "Baby’s head", 1: "Baby’s belly", 2: "Baby’s chest", 3: "Baby’s upper arm", 4: "Baby’s forearm", 5: "Baby’s thigh", 6: "Baby’s lower leg", 7: "Baby’s foot", 8: "Baby’s hand", 9: "Baby’s eye", 10: "Baby’s nose", 11: "Baby’s mouth", 12: "Baby’s ear" };
const WOMB = {
  "Mother’s body": ["Mother’s body", "#dcae90", 0.6], "Mother’s pelvis": ["Mother’s pelvis", "#e8d9ba", 0.3], "Mother’s bladder": ["Mother’s bladder", "#d9a08c", 0.1],
  Embryo: ["Embryo", "#e8b09c", 0.02], Heart: ["Baby’s heart", "#b8323a", 0.03], Lungs: ["Baby’s lungs", "#e0918c", 0.03], Liver: ["Baby’s liver", "#8e3b32", 0.03], Stomach: ["Baby’s stomach", "#d9a37f", 0.03],
  Kidneys: ["Baby’s kidneys", "#a8504a", 0.03], Bladder: ["Baby’s bladder", "#e3c07a", 0.03], Bowel: ["Baby’s bowel", "#d98f7c", 0.03], Brain: ["Baby’s brain", "#e2b0a8", 0.03], Spine: ["Baby’s spine", "#efe4cb", 0.03], Ribs: ["Baby’s ribs", "#efe4cb", 0.03], "Limb bones": ["Baby’s limb bones", "#efe4cb", 0.03],
  Placenta: ["Placenta", "#a33c41", 0.08], "Placental vessels": ["Placental vessels", "#7d3f8c", 0.06], "Umbilical cord": ["Umbilical cord", "#dcd3dc", 0.04], "Yolk sac": ["Yolk sac", "#efcf7a", 0.02],
  "Lining of the womb": ["Decidua (lining of the womb)", "#c75f5c", 0.12], "Wall of the womb": ["Myometrium (wall of the womb)", "#c27a70", 0.12], Cervix: ["Cervix", "#d99a92", 0.06], "Amniotic sac": ["Amniotic sac", "#cfe3ec", 0.12],
};

function pregnancy() {
  const list = [];
  const seen = {};
  for (const m of json(source)) {
    const p = new Float32Array(from64(m.P));
    const index = new Uint32Array(from64(m.I));
    const variant = `w${m.w}`;
    if (m.name === "fetus") {
      // The baby's skin is one mesh; every point knows its region (low bits) and side (high bits).
      const ids = new Uint8Array(from64(m.id));
      const codes = [...new Set(ids)];
      const names = codes.map((c) => [BABY[c & 15], ["M", "L", "R"][c >> 4]]);
      list.push(piece("", "M", p, index, "#e3a78f", m.w < 16 ? 0.03 : 0.1, { variant, split: { names, of: (v) => codes.indexOf(ids[v]) } }));
      continue;
    }
    const [structure, base, error] = WOMB[m.name];
    // The pelvis does not change from week to week.
    if (structure === "Mother’s pelvis") {
      if (!seen.pelvis) list.push(piece(structure, "M", p, index, base, error));
      seen.pelvis = true;
      continue;
    }
    const n = (seen[variant + m.name] = (seen[variant + m.name] ?? 0) + 1);
    const color = m.name === "Placental vessels" ? ["#c42f35", "#3f62ab"][n - 1] : base;
    const side = /^(Lungs|Kidneys)$/.test(m.name) ? ["L", "R"][n - 1] : "M";
    list.push(piece(structure, side, p, index, color, error, { variant }));
  }
  return list;
}

/* ------------------------------------------------ weld, face outwards, simplify, write */

function weld(p, index) {
  const at = new Map();
  const first = [];
  const to = new Uint32Array(p.length / 3);
  for (let i = 0; i < to.length; i++) {
    const k = `${Math.round(p[i * 3] * 500)},${Math.round(p[i * 3 + 1] * 500)},${Math.round(p[i * 3 + 2] * 500)}`;
    let v = at.get(k);
    if (v === undefined) {
      at.set(k, (v = first.length));
      first.push(i);
    }
    to[i] = v;
  }
  const I = [];
  for (let t = 0; t < index.length; t += 3) {
    const [a, b, c] = [to[index[t]], to[index[t + 1]], to[index[t + 2]]];
    if (a !== b && b !== c && a !== c) I.push(a, b, c);
  }
  const P = new Float32Array(first.length * 3);
  first.forEach((i, k) => P.set(p.subarray(i * 3, i * 3 + 3), k * 3));
  return { P, I: Uint32Array.from(I), first };
}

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
    if (!shells.has(r)) shells.set(r, []);
    shells.get(r).push(t);
  }
  const [a, b, c, mid] = [0, 1, 2, 3].map(() => new THREE.Vector3());
  for (const tris of shells.values()) {
    mid.set(0, 0, 0);
    for (const t of tris) mid.add(a.fromArray(P, I[t] * 3));
    mid.divideScalar(tris.length);
    let volume = 0;
    for (const t of tris) volume += a.fromArray(P, I[t] * 3).sub(mid).dot(b.fromArray(P, I[t + 1] * 3).sub(mid).cross(c.fromArray(P, I[t + 2] * 3).sub(mid)));
    if (volume < 0) for (const t of tris) [I[t], I[t + 2]] = [I[t + 2], I[t]];
  }
}

await MeshoptSimplifier.ready;
const doc = new Document();
doc.getRoot().getAsset().generator = "NuvaLyf build-specialty-models";
const buffer = doc.createBuffer();
const scene = doc.createScene(organ);
const accessor = (type, array) => doc.createAccessor().setType(type).setArray(array).setBuffer(buffer);
const materials = new Map();
const material = (color) => {
  if (!materials.has(color)) {
    const c = new THREE.Color(color);
    materials.set(color, doc.createMaterial(color).setBaseColorFactor([c.r, c.g, c.b, 1]).setRoughnessFactor(0.5).setMetallicFactor(0).setDoubleSided(true));
  }
  return materials.get(color);
};
// Pieces of one structure (both ends of a vessel, many fat lobules) become one node.
const nodes = new Map();
let before = 0;
let after = 0;
for (const q of BUILD[organ]()) {
  const { P, I, first } = weld(q.p, q.index);
  if (!I.length) throw new Error(`${q.structure}: nothing left after welding`);
  outwards(P, I);
  const [small] = MeshoptSimplifier.simplify(I, P, 3, 0, q.error, ["ErrorAbsolute"]);
  before += q.index.length / 3;
  after += small.length / 3;
  const whole = new THREE.BufferGeometry().setAttribute("position", new THREE.BufferAttribute(P, 3)).setIndex(new THREE.BufferAttribute(small, 1));
  whole.computeVertexNormals();
  const N = whole.attributes.normal.array;
  // A split mesh keeps the normals of the whole, so no border shows on the surface.
  const groups = q.split ? q.split.names.map(([structure, side], i) => ({ structure, side, color: q.split.colors?.[i] ?? q.color, tris: [] })) : [{ structure: q.structure, side: q.side, color: q.color, tris: small }];
  if (q.split) for (let t = 0; t < small.length; t += 3) groups[q.split.of(first[small[t]])].tris.push(small[t], small[t + 1], small[t + 2]);
  for (const g of groups) {
    if (!g.tris.length) continue;
    const used = new Map();
    const index = Uint32Array.from(g.tris, (i) => used.get(i) ?? (used.set(i, used.size), used.size - 1));
    const [pos, nor, col] = [new Float32Array(used.size * 3), new Float32Array(used.size * 3), q.shade && new Uint8Array(used.size * 4)];
    for (const [i, k] of used) {
      for (let a = 0; a < 3; a++) {
        pos[k * 3 + a] = P[i * 3 + a] / 1000;
        nor[k * 3 + a] = N[i * 3 + a];
      }
      if (col) col.set([...Array(3).fill(q.shade[first[i]]), 255], k * 4);
    }
    const prim = doc.createPrimitive().setIndices(accessor("SCALAR", index)).setAttribute("POSITION", accessor("VEC3", pos)).setAttribute("NORMAL", accessor("VEC3", nor)).setMaterial(material(g.color));
    if (col) prim.setAttribute("COLOR_0", accessor("VEC4", col).setNormalized(true));
    const key = [q.variant ?? "", g.structure, g.side, g.color].join("|");
    if (!nodes.has(key)) nodes.set(key, { ...g, variant: q.variant, group: q.group, prims: [] });
    nodes.get(key).prims.push(prim);
  }
}
for (const { structure, side, variant, group, prims } of nodes.values()) {
  const name = [structure, side, variant].filter(Boolean).join("_").replace(/[^A-Za-z0-9]+/g, "_");
  scene.addChild(doc.createNode(name).setMesh(join(prims, name)).setExtras({ structure, side, ...(variant && { variant }), ...(group && { group }) }));
}

/** One primitive per node: the viewer reads a node as one structure. */
function join(prims, name) {
  const mesh = doc.createMesh(name);
  if (prims.length === 1) return mesh.addPrimitive(prims[0]);
  const all = (get) => prims.map((p) => get(p).getArray());
  const pos = all((p) => p.getAttribute("POSITION"));
  const idx = all((p) => p.getIndices());
  const flat = (list) => {
    const out = new Float32Array(list.reduce((s, a) => s + a.length, 0));
    let o = 0;
    for (const a of list) {
      out.set(a, o);
      o += a.length;
    }
    return out;
  };
  const index = new Uint32Array(idx.reduce((s, a) => s + a.length, 0));
  let o = 0;
  let v = 0;
  idx.forEach((a, i) => {
    index.set(a.map((x) => x + v), o);
    o += a.length;
    v += pos[i].length / 3;
  });
  const joined = doc.createPrimitive().setIndices(accessor("SCALAR", index)).setAttribute("POSITION", accessor("VEC3", flat(pos))).setAttribute("NORMAL", accessor("VEC3", flat(all((p) => p.getAttribute("NORMAL"))))).setMaterial(prims[0].getMaterial());
  for (const p of prims) {
    for (const a of [p.getIndices(), ...p.listAttributes()]) a.dispose();
    p.dispose();
  }
  return mesh.addPrimitive(joined);
}

mkdirSync(path.dirname(file), { recursive: true });
await doc.transform(draco({ quantizePosition: 14, quantizeNormal: 8, quantizeColor: 6, encodeSpeed: 1, decodeSpeed: 5 }));
await new NodeIO()
  .registerExtensions([KHRDracoMeshCompression])
  .registerDependencies({ "draco3d.encoder": await draco3d.createEncoderModule(), "draco3d.decoder": await draco3d.createDecoderModule() })
  .write(file, doc);
const size = readFileSync(file).length;
console.log(`${organ}: ${nodes.size} parts, ${before} -> ${after} triangles, ${(size / 1e6).toFixed(2)} MB`);
