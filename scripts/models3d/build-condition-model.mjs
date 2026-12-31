// Builds the four condition models (oncology, hepatology, infectious-diseases,
// pediatrics) from the source files of the approved prototypes:
//   public/3d-models/organs/<key>/model.glb           healthy anatomy and every stage
//   features/models3d/condition-models/<key>.json     structures, conditions, stages, wording
// Only needed to change a model; the app itself just loads the files.
//
//   npm install --no-save @gltf-transform/core@4 @gltf-transform/extensions@4 @gltf-transform/functions@4 draco3dgltf meshoptimizer
//   node scripts/models3d/build-condition-model.mjs <key> <source folder>
//
// Source folders:
//   oncology, hepatology              the prototype site: index.html and <key>.glb
//   infectious-diseases, pediatrics   the prototype site with source.zip unpacked:
//                                     conditions.js or infections.js, tissue.js, growth.js, body.pack, parts.json, shade.bin
//                                     (with a node_modules that holds three, for their imports)
//
// Node extras: { structure, side, layer, part, in, lesion?, sex? }. `in` says in
// which pictures a mesh is shown and how opaque (percent): "hcc" for every stage
// of a condition, "hcc/3" for one stage (it wins over "hcc"). A mesh with
// `lesion` belongs to the disease and is never part of the healthy body; an
// organ the disease has changed replaces the healthy one, which gets 0 there.
// Axes: +X patient left, +Y superior, +Z anterior. Units: metres, origin at the
// body midline at sole level (same frame as the musculoskeletal model).
import { mkdirSync, readFileSync, writeFileSync } from "fs";
import path from "path";
import { fileURLToPath, pathToFileURL } from "url";
import { gunzipSync } from "zlib";
import { Document, NodeIO } from "@gltf-transform/core";
import { KHRDracoMeshCompression } from "@gltf-transform/extensions";
import { draco, prune } from "@gltf-transform/functions";
import draco3d from "draco3dgltf";
import { MeshoptSimplifier } from "meshoptimizer";
import * as THREE from "three";
import { acceleratedRaycast, MeshBVH } from "three-mesh-bvh";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";

const [key, source] = process.argv.slice(2);
if (!key || !source) throw new Error("Pass the model key and its source folder");
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const from = (name) => path.join(source, name);
await MeshoptSimplifier.ready;
THREE.Mesh.prototype.raycast = acceleratedRaycast;

const io = new NodeIO()
  .registerExtensions([KHRDracoMeshCompression])
  .registerDependencies({ "draco3d.encoder": await draco3d.createEncoderModule(), "draco3d.decoder": await draco3d.createDecoderModule() });
const slug = (s) => s.normalize("NFKD").replace(/[^A-Za-z0-9]+/g, "_").replace(/^_|_$/g, "").slice(0, 70);
const round = (v, d = 1) => Number(v.toFixed(d));

/** What the readers fill: meshes for the file, and the data the viewer's profile reads. */
const nodes = [];
const parts = {};
const scenes = [];
/** Layer names that hold nothing in any picture are dropped with their parts. */
const addPart = (part, label, layer, conditions = []) => (parts[part] ??= { label, layer, conditions: [...new Set(conditions)] });


/* ------------------------------------------------ oncology and hepatology */

async function readTumourAtlas() {
  const html = readFileSync(from("index.html"), "utf8");
  const open = '<script id="cfg" type="application/json">';
  const start = html.indexOf(open) + open.length;
  const cfg = JSON.parse(html.slice(start, html.indexOf("</script>", start)));
  const list = cfg.cancers ?? cfg.diseases;
  const ofMesh = (m) => m.cancer ?? m.disease;
  const isLiver = key === "hepatology";
  // Tissue colours and fixed opacities are the page's own tables.
  const table = (name) => {
    const at = html.indexOf(`const ${name} = {`) + `const ${name} = `.length;
    let depth = 0;
    let end = at;
    do {
      if (html[end] === "{") depth++;
      if (html[end] === "}") depth--;
      end++;
    } while (depth);
    return new Function(`return ${html.slice(at, end)}`)();
  };
  const TISSUE = table("T");
  const FIXED = table("FIXED_OP");

  const file = await io.read(from(`${key}.glb`));
  const geo = new Map();
  for (const n of file.getRoot().listNodes()) {
    const p = n.getMesh()?.listPrimitives()[0];
    if (!p) continue;
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(Float32Array.from(p.getAttribute("POSITION").getArray()), 3));
    g.setAttribute("normal", new THREE.BufferAttribute(Float32Array.from(p.getAttribute("NORMAL").getArray()), 3));
    g.setIndex(new THREE.BufferAttribute(Uint32Array.from(p.getIndices().getArray()), 1));
    g.applyMatrix4(new THREE.Matrix4().fromArray(n.getWorldMatrix()));
    geo.set(n.getName(), g);
  }

  const LAYER = { visceral: "organ", nervous: "nerve", vascular: "vessel", lymph: "node", bone: "bone", skin: "skin" };
  const healthy = cfg.meta.filter((m) => m.sys !== "tumour" && geo.has(m.id));
  const lesions = cfg.meta.filter((m) => m.sys === "tumour" && geo.has(m.mesh ?? m.id));
  if (key === "oncology") {
    // The page shows the second liver-metastasis stage for liver lymphoma, too.
    const liver = lesions.find((l) => l.cancer === "livermets" && l.stage === 2 && l.tis === "metastasis");
    if (liver) lesions.push({ ...liver, mesh: liver.id, id: "liver-lymphoma", name: "Liver deposits", cancer: "lymphoma", stage: 4, tis: "lymphoma" });
    for (const l of lesions) if (l.cancer === "osteosarcoma" && l.stage === 1 && /soft-tissue/.test(l.name)) l.name = "Osteosarcoma inside the bone";
  }
  const listed = (names, m) => names.includes(m.org) || names.includes(m.name);
  const shown = new Map(healthy.map((m) => [m, {}]));
  const liverBox = new THREE.Box3();
  for (const m of healthy) if (m.org === "Liver") liverBox.union(box(geo.get(m.id)));
  const MINOR = ["neovessel", "oedema", "calcium", "duct", "capsule"];

  for (const c of list) {
    const mine = lesions.filter((l) => ofMesh(l) === c.id);
    const ghost = isLiver ? c.ghost : 0.3;
    const faded = (tis) => (c.fade?.[tis] !== undefined ? c.fade[tis] : null);
    const nodesOf = c.nodes ? new RegExp(c.nodes, "i") : null;
    for (const m of healthy) {
      let o = 0;
      if (c.id === "melanoma") o = m.sys === "skin" ? 1 : 0;
      else if (listed(c.host, m)) o = isLiver ? (m.org === "Liver" ? ghost : (faded(m.tis) ?? 1)) : c.id === "lymphoma" ? 1 : ["duct", "neovessel"].includes(m.tis) && m.org === "Pancreas" ? 0.48 : ghost;
      else if (listed(c.ctx, m)) o = 0.16;
      if (m.org === "Lymph nodes" && nodesOf) o = nodesOf.test(m.name) ? 1 : 0;
      if (!o) continue;
      const at = shown.get(m);
      at[c.id] = round(o * 100, 0);
      for (let s = 1; s <= c.stages.length; s++) if (mine.some((l) => l.stage === s && (l.hides ?? []).some((h) => h === m.org || h === m.name || h === m.id))) at[`${c.id}/${s}`] = 0;
    }
    const stages = c.stages.map((label, i) => {
      const cur = mine.filter((l) => l.stage === i + 1);
      if (!cur.length) throw new Error(`${c.id} stage ${i + 1} has nothing to show`);
      const b = new THREE.Box3();
      for (const l of cur) b.union(box(geo.get(l.mesh ?? l.id)));
      const host = new THREE.Box3();
      for (const m of healthy) if (c.host.includes(m.org)) host.union(box(geo.get(m.id)));
      let frame = b.clone();
      const size = b.getSize(new THREE.Vector3());
      if (isLiver) {
        const fresh = cur.filter((l) => !l.hides?.length && !MINOR.includes(l.tis));
        const n = new THREE.Box3();
        for (const l of fresh) n.union(box(geo.get(l.mesh ?? l.id)));
        frame = liverBox.clone().union(b);
        if (c.zoom && !n.isEmpty()) frame.setFromCenterAndSize(liverBox.clampPoint(n.getCenter(new THREE.Vector3()), new THREE.Vector3()), liverBox.getSize(new THREE.Vector3()).multiplyScalar(c.zoom));
      } else if (!["lymphoma", "bonemets"].includes(c.id) || size.length() < 0.1) {
        const long = Math.max(size.length(), c.id === "melanoma" ? 0.06 : 0.025);
        frame.expandByScalar(Math.min(host.getSize(new THREE.Vector3()).length() * 0.22, long * 1.6));
        if (!host.isEmpty()) frame.intersect(host.clone().union(b).expandByScalar(0.004));
      }
      // The cut goes through the largest new mass (or the middle of the liver).
      const main = cur.filter((l) => !l.hides?.length && !MINOR.includes(l.tis)).sort((p, q) => extent(q) - extent(p))[0];
      const cutBox = c.cut === "liver" || !main ? (isLiver ? liverBox : b) : box(geo.get(main.mesh ?? main.id));
      return { label, view: view(frame, c.view), cut: { z: round(cutBox.getCenter(new THREE.Vector3()).z * 1000) } };
    });
    scenes.push({ key: c.id, name: c.name, group: isLiver ? LIVER_GROUP(c) : CANCER_GROUP(c), about: isLiver ? (LIVER_TEXT[c.id] ?? c.how) : `Growth pattern: ${c.growth.charAt(0).toLowerCase()}${c.growth.slice(1)}.`, note: c.note || undefined, word: "Stage", start: 2, sex: c.sex === "M" ? "male" : c.sex === "F" ? "female" : undefined, conditions: c.hist, plain: c.plain, stages });
  }

  // Kept: what a picture uses, and the body around it. The liver chart leaves out head and limbs.
  const used = new Set(healthy.filter((m) => Object.keys(shown.get(m)).length).map((m) => m.org));
  const AROUND = isLiver ? ["Rib cage", "Spine", "Pelvis", "Heart", "Lungs", "Kidneys & ureters", "Great vessels", "Adrenal glands"] : null;
  for (const m of healthy) {
    const regional = /^Regional/.test(m.org);
    if (!Object.keys(shown.get(m)).length && (regional || (AROUND ? !AROUND.includes(m.org) : !used.has(m.org) && m.org === "Regional arteries"))) continue;
    if (isLiver && m.org === "Great vessels" && !Object.keys(shown.get(m)).length && /iliac|femoral|jugular|axillary/i.test(m.name)) continue;
    const part = slug(m.org).toLowerCase();
    const related = list.filter((c) => c.host.includes(m.org) && !["ovary", "lymphoma", "bonemets"].includes(c.id)).flatMap((c) => c.hist);
    addPart(part, m.org, LAYER[m.sys], [...(cfg.organ_conditions[m.org] ?? []), ...related.slice(0, 14), ...cfg.generic_conditions]);
    // The atlas has one skin (from a male body), used for everyone.
    const sexes = new Set(healthy.filter((h) => h.org === m.org).map((h) => h.sex));
    if (m.sex && sexes.size === 1 && m.sys !== "skin") parts[part].sex = m.sex === "M" ? "male" : "female";
    let g = geo.get(m.id);
    if (m.name === "Vagina") {
      const top = box(g).max.y; // kept within the pelvic outlet, as on the page
      g = g.clone().translate(0, -top, 0).scale(1, 0.72, 1).translate(0, top, 0);
    }
    const [color, cap] = TISSUE[m.tis] ?? TISSUE.gland;
    nodes.push({ name: `${slug(m.name)}${m.side === "M" ? "" : `_${m.side}`}`, g, color, opacity: 1, extras: { structure: m.name, side: m.side, layer: LAYER[m.sys], part, cap, in: shown.get(m) }, detail: m.sys === "skin" ? 0.5 : 0.3 });
  }
  const byMesh = new Map();
  for (const l of lesions) {
    const c = list.find((x) => x.id === ofMesh(l));
    const part = `disease_${slug(c.id)}`;
    addPart(part, c.name, "disease", [...c.hist, ...cfg.generic_conditions]);
    const [color, cap] = TISSUE[l.tis] ?? TISSUE.tumour;
    const organ = (l.hides ?? []).includes("Liver");
    const o = organ ? c.ghost : (FIXED[l.tis] ?? c.fade?.[l.tis] ?? 1);
    const id = [l.mesh ?? l.id, l.name, l.tis, o, c.id].join("|");
    const known = byMesh.get(id);
    if (known) known.extras.in[`${c.id}/${l.stage}`] = round(o * 100, 0);
    else {
      const PAIRED = ["thyroid", "lung", "breast", "kidney", "testis", "ovary", "osteosarcoma"];
      const side = PAIRED.includes(c.id) && !isLiver ? sideOf(geo.get(l.mesh ?? l.id)) : "M";
      const n = { name: `${slug(c.id)}_${l.stage}_${slug(l.name)}${side === "M" ? "" : `_${side}`}`, g: geo.get(l.mesh ?? l.id), share: l.mesh ?? l.id, color, opacity: 1, extras: { structure: l.name, side, layer: "disease", part, cap, lesion: true, in: { [`${c.id}/${l.stage}`]: round(o * 100, 0) } }, detail: 0.25 };
      byMesh.set(id, n);
      nodes.push(n);
    }
  }
  function extent(l) {
    return Math.max(...box(geo.get(l.mesh ?? l.id)).getSize(new THREE.Vector3()).toArray());
  }
}

function CANCER_GROUP(c) {
  const G = { "Head & neck": ["glioblastoma", "tongue", "thyroid"], "Chest & breast": ["lung", "lungmets", "breast"], "Digestive system": ["oesophagus", "stomach", "hcc", "livermets", "pancreas", "colon", "rectum"], "Urinary & male": ["kidney", "bladder", "prostate", "testis"], "Female pelvis": ["cervix", "endometrium", "ovary"] };
  return Object.keys(G).find((k) => G[k].includes(c.id)) ?? "Blood, bone & skin";
}
/** Clinical wording where the prototype described how its picture was made. */
const LIVER_TEXT = {
  masld: "Fat builds up in the liver cells. The liver grows larger, yellow and greasy; in the last step fine scarring begins.",
  varices: "High pressure in the portal vein forces blood through veins in the wall of the oesophagus and stomach. They widen, twist and can bleed.",
  ascites: "Fluid collects in the abdominal cavity, from the pelvis upwards.",
  livermets: "Deposits from a cancer elsewhere, spread through all segments; the larger ones have a dead centre.",
  cysts: "Thin-walled, fluid-filled cysts. In polycystic disease they fill the liver and its surface bulges around them.",
  hydatid: "A layered wall holding sand, daughter cysts, a detached lining or solid calcified contents. Best seen cut open.",
  gallstones: "Stones form in the gallbladder. A stone in the common duct widens every duct above it.",
  pvt: "Clot fills part, then all, of the portal vein. Bypass veins form around an old blockage.",
  trauma: "Tears of increasing depth, with clot inside and blood under the capsule.",
  transplant: "Which part of the liver is given, along the lines used in surgery.",
};
function LIVER_GROUP(c) {
  const G = { "Whole-liver disease": ["masld", "hepatitis", "fibrosis", "cirrhosis", "iron"], "Portal hypertension & vessels": ["varices", "ascites", "pvt", "buddchiari"], "Tumours & cysts": ["hcc", "cca", "livermets", "haemangioma", "benign", "cysts"], "Infection & injury": ["hydatid", "abscess", "trauma"] };
  return Object.keys(G).find((k) => G[k].includes(c.id)) ?? "Bile ducts & transplant";
}

/* ------------------------------------------------ infectious diseases and pediatrics */

async function readBodyAtlas() {
  const child = key === "pediatrics";
  const load = (name) => import(pathToFileURL(path.resolve(from(name))).href);
  const T = await load("tissue.js");
  const list = child ? (await load("conditions.js")).CONDITIONS : (await load("infections.js")).INFECTIONS;
  // The prototype's page script holds the group table, the colours and the names; it is read, not run.
  const app = readFileSync(from("app.js"), "utf8");
  const code = (begin, end = "\n}") => {
    const at = app.indexOf(begin);
    if (at < 0) throw new Error(`app.js has no "${begin}"`);
    return app.slice(at, app.indexOf(end, at) + end.length);
  };
  const page = new Function(`${code("const GROUPS=[", ".map(([id,name,color,problems])=>({id,name,color,problems,on:true,op:100}))")}
${code("function classify(")}\n${code("function conditions(raw,g){")}\n${code("const regionGuides={", "}")}\n${code("const CAPS={", "}")}
return {GROUPS,classify,conditions,regionGuides,CAPS}`)();
  const tint = new Function("raw", "group", `return ${/const color=(.+)/.exec(app)[1]}`);

  /* ---- the anatomy, in atlas millimetres (y 0 is 855 mm above the soles) */
  const bytes = gunzipSync(readFileSync(from("body.pack")));
  const buf = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length);
  const shade = readFileSync(from("shade.bin"));
  const meshes = [];
  let off = 0;
  let vi = 0;
  for (const [raw, n, k, src] of JSON.parse(readFileSync(from("parts.json"), "utf8"))) {
    const q = new Int16Array(buf, off, n);
    off += 2 * n;
    const d = new Int32Array(buf.slice(off, off + 4 * k));
    off += 4 * k;
    let p = new Float32Array(n);
    let idx = new Uint32Array(k);
    let rgb = new Uint8Array(n);
    for (let j = 0; j < n; j += 3) {
      p[j] = q[j] / 32;
      p[j + 1] = q[j + 2] / 32;
      p[j + 2] = -q[j + 1] / 32;
      rgb[j] = rgb[j + 1] = rgb[j + 2] = shade[vi++] * 0.75 + 63;
    }
    for (let j = 0, v = 0; j < k; j++) idx[j] = v += d[j];
    if (raw === "Stomach" && T.patchHole) ({ p, idx, rgb } = T.patchHole(p, idx, rgb, (x, y, z) => x > 30 && z > 55, 5));
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(p, 3));
    g.setAttribute("color", new THREE.BufferAttribute(rgb, 3, true));
    g.setIndex(new THREE.BufferAttribute(idx, 1));
    g.userData.base = p.slice();
    const group = page.classify(raw, src);
    meshes.push({ geometry: g, userData: { raw, source: src, group } });
  }
  const skin = meshes.filter((m) => m.userData.source === 7);
  if (child) {
    // One soft child's skin instead of 242 muscular plates; the viewer then gives the body its age.
    const G = await load("growth.js");
    G.prepareSkin(skin);
    for (const m of skin) {
      const a = m.geometry.attributes.position.array;
      const s = m.userData.skin;
      const cloth = new Float32Array(a.length / 3);
      for (let i = 0; i < a.length; i++) a[i] += s[i];
      for (let i = 0; i < cloth.length; i++) {
        const [x, y] = [Math.abs(a[i * 3]), a[i * 3 + 1]];
        cloth[i] = Math.min(72 - y, (y + 112 - 0.42 * x) * 0.92, (188 - x) * 3);
      }
      m.cloth = cloth;
    }
    G.skinNormals(skin);
  }
  for (const m of meshes) {
    if (!m.geometry.attributes.normal) m.geometry.computeVertexNormals();
    m.geometry.computeBoundingBox();
    m.color = new THREE.Color(tint(m.userData.raw, m.userData.group));
    m.box = m.geometry.boundingBox;
    m.shown = {};
    m.id = organOf(m);
  }

  /* ---- skin surface in front of a point */
  const plates = skin.map((m) => {
    const o = new THREE.Mesh(m.geometry, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }));
    m.geometry.boundsTree = new MeshBVH(m.geometry);
    return o;
  });
  const ray = new THREE.Raycaster();
  const skinAt = (x, y) => {
    ray.set(new THREE.Vector3(x, y, 2000), new THREE.Vector3(0, 0, -1));
    const h = ray.intersectObjects(plates, false)[0];
    if (!h) return null;
    const n = h.face.normal.clone();
    if (n.z < 0) n.negate();
    return { z: h.point.z, n };
  };
  const at = (c) => c.map((v, i) => (v === "f" ? (skinAt(c[i - 2], c[i - 1])?.z ?? 0) : v));

  /* ---- pictures */
  const allowed = (m) => m.userData.source !== 6 || !child;
  const atlasShape = (m) => {
    const g = new THREE.BufferGeometry();
    for (const a of ["position", "color"]) g.setAttribute(a, m.geometry.attributes[a].clone());
    g.setIndex(m.geometry.index.clone());
    g.computeBoundingBox();
    return g;
  };
  const made = new Map();
  /** One mesh of the disease; the same shape in several stages is stored once. */
  function lesion(d, n, name, layer, part, g, color, opacity, cap, detail, structure = name, side = "M") {
    const p = g.attributes.position.array;
    let h = 7;
    for (let i = 0; i < p.length; i += 7) h = (Math.imul(h, 31) + Math.round(p[i] * 50)) | 0;
    const c = g.attributes.color?.array;
    if (c) for (let i = 0; i < c.length; i += 11) h = (Math.imul(h, 31) + Math.round(c[i] * 255)) | 0;
    const id = [d.id, name, h, p.length, color, opacity].join("|");
    const old = made.get(id);
    if (old) return void (old.extras.in[`${d.id}/${n}`] = round(opacity * 100, 0));
    const node = { name: `${slug(d.id)}_${n}_${slug(name)}${side === "M" ? "" : `_${side}`}`, g, color, opacity: 1, mm: true, detail, extras: { structure, side, layer, part, cap, lesion: true, in: { [`${d.id}/${n}`]: round(opacity * 100, 0) } } };
    made.set(id, node);
    nodes.push(node);
  }

  for (const d of list) {
    const part = `disease_${slug(d.id)}`;
    addPart(part, d.name, "disease", d.dx);
    const affected = new Set();
    const stages = d.steps.map((s, i) => {
      const n = i + 1;
      const vis = { ...d.vis, ...s.vis };
      const only = s.only ?? d.only;
      const zoneOf = s.zone !== undefined ? s.zone : d.zone;
      const zone = zoneOf === null ? null : (zoneOf ?? page.regionGuides[d.site]);
      const area = zone && new THREE.Box3().setFromCenterAndSize(new THREE.Vector3(zone[0], zone[1] - 855, zone[2]), new THREE.Vector3(zone[3], zone[3], zone[3] * 1.1));
      const inPicture = meshes.filter((m) => !(child && m.userData.group.id === "pelvis") && allowed(m) && m.userData.group.id in vis && (!only || only.test(m.userData.raw)));
      const hosts = inPicture;
      const ghosts = s.ghost ?? d.ghost ?? [];
      const opacityOf = (m) => (ghosts.find(([re]) => re.test(m.userData.raw))?.[1] ?? vis[m.userData.group.id]) / 100;
      const seen = inPicture.filter((m) => !area || area.intersectsBox(m.box));

      // Only what the picture shows counts as affected.
      const touched = (m) => seen.includes(m) && affected.add(m);

      /* swollen, enlarged, bent, moved and broken structures */
      const change = new Map();
      const edit = (re, o) => {
        const pool = child ? hosts : meshes.filter((m) => m.userData.group.id !== "air");
        for (const m of pool) if (re.test(m.userData.raw)) change.set(m, { ...change.get(m), ...o });
      };
      for (const [re, mm] of s.swell ?? []) edit(re, { mm });
      for (const [re, factor, pivot] of s.scale ?? []) edit(re, { factor, pivot });
      for (const [re, fn, fine] of s.move ?? []) edit(re, { fn, fine });
      for (const [re, o] of s.snap ?? []) edit(re, { snap: o });
      const shape = new Map();
      for (const [m, o] of change) {
        let g = atlasShape(m);
        const skinPlate = m.userData.group.id === "skin";
        if (o.fine) g = T.refine(g, o.fine);
        if (o.snap) g = T.snap(g, o.snap);
        if (o.mm || o.factor || o.fn) g = T.reshape(g, o);
        // Skin keeps its soft normals: a changed plate must still meet its neighbours.
        if (skinPlate && g.attributes.position.count === m.geometry.attributes.position.count) g.setAttribute("normal", m.geometry.attributes.normal.clone());
        else g.computeVertexNormals();
        shape.set(m, g);
        if (!s.quiet?.test(m.userData.raw)) touched(m);
      }

      /* painted tissue */
      const paint = new Map();
      const put = (m, p) => paint.set(m, [...(paint.get(m) ?? []), p]);
      for (const [re, color, mix, style, spots] of s.paint ?? []) {
        const near = spots?.map(at);
        for (const m of hosts) {
          if (!re.test(m.userData.raw)) continue;
          if (near && style === "red" && m.userData.group.id === "skin" && !near.some((a) => touches(m.box, a))) continue;
          put(m, { color, mix, style, spots: near });
          touched(m);
        }
      }

      const solids = [];
      const add = (g, t, name, o = {}) => {
        const [c, cap] = T.TISSUES[t];
        if (o.n) g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), o.n));
        if (o.c) g.translate(...o.c);
        solids.push({ g, name, color: o.color ?? c, opacity: o.o ?? 1, cap: cap === "hollow" ? null : (o.color ?? c), side: o.side ?? "M" });
      };
      for (const b of s.blobs ?? []) {
        if (b.path) add(T.tube(b), b.t, b.name, { o: b.o });
        else {
          const [x, y, z, dz = 0] = at(b.c);
          add(T.blob(b), b.t, b.name, { c: [x, y, z + dz], o: b.o });
        }
      }
      for (const c of s.coat ?? []) for (const m of hosts) if (c.from.test(m.userData.raw)) add(T.reshape(shapeOf(m), { mm: c.mm, top: c.top }), c.t, c.name, { o: c.o });
      if (s.pox) pox(s.pox);
      if (s.shingles) shingles(s.shingles);
      if (s.veg) vegetations(s.veg);

      /* the changed organs, and the healthy ones they replace */
      for (const m of new Set([...shape.keys(), ...paint.keys()])) {
        if (!seen.includes(m)) continue;
        const g = shape.get(m) ?? shapeOf(m);
        const { label, side } = nameOf(m.userData.raw);
        m.shown[`${d.id}/${n}`] = 0;
        const [layer, organ] = [m.userData.group.id, m.id];
        lesion(d, n, label, layer, organ, coloured(g, m, paint.get(m)), "#ffffff", opacityOf(m), capOf(m), fine(m) * (paint.has(m) ? 1.4 : 1), label, side);
      }
      /* everything the disease added, one mesh per kind */
      const kinds = new Map();
      for (const o of solids) {
        const id = [o.name, o.color, o.opacity].join("|");
        if (!kinds.has(id)) kinds.set(id, []);
        kinds.get(id).push(o);
      }
      for (const group of kinds.values()) {
        const [o] = group;
        const g = group.length === 1 ? group[0].g : mergeGeometries(group.map((x) => plain(x.g)));
        const side = ["ENT", "Lungs", "Urinary", "Pelvic", "Brain", "Bones", "Skin"].includes(d.site) ? sideOf(g) : "M";
        lesion(d, n, o.name, "disease", part, plain(g), o.color, o.opacity, o.cap, Math.min(0.3, box(g).getSize(new THREE.Vector3()).length() * 0.0008), o.name, side); // thin walls must not touch
      }
      for (const m of seen) {
        const percent = round(opacityOf(m) * 100, 0);
        if (m.shown[`${d.id}/${n}`] !== 0) m.shown[`${d.id}/${n}`] = percent;
        m.shown[d.id] ??= percent;
      }

      const [x, y, z, w, h = w * 0.84] = at(s.view ?? d.view);
      let cut = s.cut === undefined ? (d.cut ?? null) : s.cut;
      const opens = !!cut;
      if (!cut) {
        const b = new THREE.Box3();
        for (const o of solids) b.union(box(o.g));
        cut = { z: b.isEmpty() ? z : b.getCenter(new THREE.Vector3()).z };
      }
      const dir = { front: [0, 0, 1], back: [0, 0, -1], left: [1, 0, 0], right: [-1, 0, 0], top: [0, 1, 0.001], bottom: [0, -1, 0.001] }[s.dir ?? d.dir ?? "front"];
      const mm = (axis, v) => round(axis === "y" ? v + 855 : v);
      return { label: s.t, view: { at: [round(x), round(y + 855), round(z)], size: [round(w), round(h), round(w)], dir }, cut: Object.fromEntries(Object.entries(cut).map(([a, v]) => [a, mm(a, v)])), ...(opens ? { opens: true } : {}) };

      function shapeOf(m) {
        const g = atlasShape(m);
        g.setAttribute("normal", m.geometry.attributes.normal.clone());
        return g;
      }

      /* chickenpox, shingles and valve growths, as on the prototype pages */
      function pox({ stage, count }) {
        let seed = 9173;
        const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
        const areas = [[-112, 112, 130, 520, 0.62], [-40, 40, 765, 828, 0.1], [-52, -30, 655, 700, 0.05], [30, 52, 655, 700, 0.05], [190, 232, 320, 460, 0.09], [-232, -190, 320, 460, 0.09]];
        const spots = [];
        for (let i = 0; i < count; i++) {
          let u = rand();
          let a;
          for (a of areas) if ((u -= a[4]) < 0) break;
          const px = a[0] + rand() * (a[1] - a[0]);
          const py = a[2] + rand() * (a[3] - a[2]);
          const q = rand();
          const r = 2.9 + rand() * 2;
          const hit = skinAt(px, py);
          if (hit && hit.n.z > 0.25 && spots.every((k) => Math.hypot(k.x - px, k.y - py) > 12)) spots.push({ x: px, y: py, q, r, ...hit });
        }
        const kind = (k) => (stage === 1 ? "spot" : stage === 2 ? (k.q < 0.3 ? "spot" : "blister") : stage === 4 ? (k.q < 0.18 ? "fade" : "crust") : k.q < 0.25 ? "spot" : k.q < 0.6 ? "blister" : "crust");
        const red = spots.map((k) => [k.x, k.y, k.z, k.r * (kind(k) === "blister" || kind(k) === "fade" ? 2.1 : 1.5)]);
        for (const m of hosts) {
          const near = red.filter((a) => touches(m.box, a));
          if (near.length) {
            put(m, { color: stage === 4 ? "#a5553f" : "#cf3b30", mix: stage === 4 ? 0.55 : 0.82, style: "red", spots: near });
            touched(m);
          }
        }
        for (const k of spots) {
          const t = kind(k);
          if (t === "fade") continue;
          const r = t === "spot" ? [k.r * 0.95, k.r * 0.95, k.r * 0.3] : t === "blister" ? [k.r, k.r * 0.92, k.r * 0.62] : [k.r * 0.95, k.r * 0.85, k.r * 0.34];
          add(T.blob({ r, n: t === "crust" ? 0.32 : 0.05, seed: Math.floor(k.q * 60) }), "pus", { spot: "Red spot", blister: "Blister", crust: "Crust" }[t], { c: [k.x, k.y, k.z], n: k.n, color: { spot: "#c8473a", blister: "#f0c9b4", crust: "#74412a" }[t] });
        }
      }
      function shingles(n) {
        let seed = 7301;
        const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
        const spots = [];
        const peaks = [];
        const depth = (px, py) => skinAt(px, py)?.z ?? 0;
        for (let j = 0; j < 7; j++) {
          const a = 22 + j * 18;
          const b = 356 + j * 4 + rand() * 11;
          peaks.push([a, b, depth(a, b), n === 1 ? 11 : 14]);
          for (let k = 0; k < 17; k++) {
            const t = rand() * 6.28;
            const r = Math.sqrt(rand()) * 10;
            spots.push([a + r * Math.cos(t), b + r * Math.sin(t), 0.9 + rand() * 1.35, rand()]);
          }
        }
        for (const m of skin) {
          const near = peaks.filter((a) => touches(m.box, a));
          if (!near.length) continue;
          put(m, { color: n === 4 ? "#8a4a38" : "#c0392b", mix: [0.55, 0.72, 0.75, 0.5][n - 1], style: "red", spots: near });
          touched(m);
        }
        if (n === 1) return;
        for (const [px, py, r, q] of spots) {
          const pz = depth(px, py);
          if (!pz) continue;
          const crust = n === 4 || (n === 3 && q > 0.55);
          const k = crust ? 1.15 : 1;
          add(T.blob({ r: [r * k, r * 0.92 * k, r * (crust ? 0.24 : 0.5)], n: crust ? 0.4 : 0.05, seed: Math.floor(q * 50) }), "pus", crust ? "Crust" : n === 3 ? "Cloudy blister" : "Blister", { c: [px, py, pz], color: crust ? "#7d4526" : n === 3 ? "#e6cf8e" : "#eab7a0" });
        }
      }
      function vegetations(growths) {
        const p = meshes.find((m) => m.userData.raw.startsWith("Posterior leaflet of left")).geometry.attributes.position;
        growths.forEach(([f, r], i) => {
          const v = new THREE.Vector3().fromBufferAttribute(p, Math.floor(p.count * f));
          for (let k = 0; k < 3; k++) add(T.blob({ r: [r * (1 - 0.18 * k), r * (0.85 - 0.1 * k), r * (0.9 - 0.15 * k)], n: 0.22, lob: 0.85, seed: i * 5 + k }), "veg", "Vegetation", { c: [v.x + (k - 1) * r * 0.75, v.y + Math.sin(k * 2 + i) * r * 0.45, v.z + Math.cos(k * 2.4 + i) * r * 0.5] });
        });
      }
    });
    // One opacity for every stage: keep only the short key.
    for (const m of meshes) {
      const base = m.shown[d.id];
      if (base === undefined) continue;
      d.steps.forEach((_, i) => {
        const k = `${d.id}/${i + 1}`;
        if (m.shown[k] === undefined) m.shown[k] = 0;
        if (m.shown[k] === base) delete m.shown[k];
      });
    }
    for (const m of affected) m.dx = [...(m.dx ?? []), ...d.dx];
    scenes.push({ key: d.id, name: d.name, group: d.system ?? GROUP_OF_SITE[d.site] ?? "Other", about: [d.agent, d.about].filter(Boolean).join(". "), url: d.url, usual: d.usual, word: d.word ?? "Step", start: d.start ?? 2, sex: d.body ? d.body.toLowerCase() : undefined, conditions: d.dx, plain: d.plain, stages });
  }

  /* ---- the healthy body */
  for (const m of meshes) {
    const { raw, source: src, group } = m.userData;
    if (child && group.id === "pelvis" && src === 6) continue;
    const { label, side } = nameOf(raw);
    addPart(m.id, m.organ, group.id, page.conditions(raw, group).split("|"));
    parts[m.id].conditions = [...new Set([...(m.dx ?? []), ...parts[m.id].conditions])];
    if (src === 6) parts[m.id].sex = "female";
    else if (/Testis|Epididymis|Prostate/.test(raw)) parts[m.id].sex = "male";
    nodes.push({ name: `${slug(label)}${side === "M" ? "" : `_${side}`}`, g: coloured(shapeCopy(m), m), color: "#ffffff", opacity: group.id === "pleura" ? 0.25 : 1, mm: true, detail: fine(m), extras: { structure: label, side, layer: group.id, part: m.id, cap: capOf(m), in: m.shown } });
  }
  function shapeCopy(m) {
    const g = new THREE.BufferGeometry();
    for (const a of ["position", "normal", "color"]) g.setAttribute(a, m.geometry.attributes[a].clone());
    g.setIndex(m.geometry.index.clone());
    return g;
  }

  /** How far (mm) the lighter surface may be from the original. */
  function fine(m) {
    return { frame: 0.6, skin: 0.8, brain: 0.6 }[m.userData.group.id] ?? 0.3;
  }

  /** null: a tube, a sac or skin; a cut shows its inside. */
  function capOf(m) {
    const { raw, group } = m.userData;
    if (/white matter/i.test(raw)) return "#efe3cd";
    if (/Pancreas/.test(raw)) return "#e0a873";
    if (/Gallbladder|Bile duct|Ureter|Renal pelvis|tube|pleura/i.test(raw)) return null;
    const [kind, color] = page.CAPS[group.id] ?? ["hollow"];
    return kind === "hollow" ? null : (color ?? `#${m.color.getHexString()}`);
  }

  function nameOf(raw) {
    const lr = /\.(l|r)$/i.exec(raw);
    const word = /^(Left|Right) |of (left|right) lung/i.exec(raw);
    const side = lr ? lr[1].toUpperCase() : word ? (word[1] ?? word[2])[0].toUpperCase() : "M";
    return { side: lr ? side : word ? side : "M", label: raw.replace(/\.(l|r)$/i, "").replace(/\*/g, "").replace(/\s+/g, " ").replace(/^\((.*)\)$/, "$1").trim() };
  }

  /** The entry of the Structures list a mesh belongs to. */
  function organOf(m) {
    const { raw, group } = m.userData;
    const c = m.box.getCenter(new THREE.Vector3());
    const x = Math.abs(c.x);
    const set = (id, name) => {
      m.organ = name;
      return id;
    };
    const own = () => {
      const { label } = nameOf(raw);
      return set(slug(label).toLowerCase(), label);
    };
    switch (group.id) {
      case "brain":
        if (/spinal cord/.test(raw)) return set("spinal_cord", "Spinal cord");
        if (/white matter/i.test(raw)) return set("white_matter", "White matter");
        if (/cerebral artery|Branch to/.test(raw)) return set("brain_arteries", "Brain arteries");
        if (/Pons|Medulla|Thalamus|Hippocampus/.test(raw)) return set("deep_brain", "Brainstem & deep brain");
        if (/cerebell|quadrangular|vermis|lobule$|Culmen|Declive|Flocculus/i.test(raw.replace(/\.(l|r)$/, "")) && !/parietal|Paracentral/.test(raw)) return set("cerebellum", "Cerebellum");
        return set("cerebral_cortex", "Cerebral cortex");
      case "ent":
        return /tonsil/.test(raw) ? set("tonsil", "Palatine tonsils") : /Sinus/.test(raw) ? set("sinuses", "Sinuses") : set("pharynx", "Throat (pharynx)");
      case "air":
        return raw === "Trachea" ? own() : set("bronchi", "Bronchi");
      case "valve":
        return set("heart_valves", "Heart valves");
      case "spleen":
        return /thymus/.test(raw) ? set("thymus", "Thymus") : own();
      case "gi":
        return /colon/.test(raw) ? set("colon", "Colon") : own();
      case "frame":
        if (/vertebra|Atlas|Axis|Sacrum|Coccyx/i.test(raw)) return set("spine", "Spine");
        if (/rib\b|costal|Sternum|Manubrium|Xiphoid|Body of sternum/i.test(raw)) return set("rib_cage", "Rib cage");
        if (/hip bone|Hip/i.test(raw)) return set("pelvis_bones", "Pelvis");
        if (c.y > 590) return set("skull", "Skull & jaw");
        return x > 60 && c.y > -160 && (x > 130 || c.y > 400) ? set("arm_bones", "Arm & hand bones") : set("leg_bones", "Leg & foot bones");
      case "joint":
        return /disc/i.test(raw) ? set("discs", "Intervertebral discs") : set("joint_capsules", "Joint capsules");
      case "nodes":
        return x > 150 && c.y > 0 ? set("limb_nodes", "Groin & limb nodes") : c.y > 560 ? set("neck_nodes", "Neck nodes") : x > 90 && c.y > 380 ? set("axillary_nodes", "Armpit nodes") : c.y > 340 ? set("chest_nodes", "Chest nodes") : c.y > 90 ? set("abdominal_nodes", "Abdominal nodes") : c.y > -20 && c.z < 40 && x < 75 ? set("pelvic_nodes", "Pelvic nodes") : set("limb_nodes", "Groin & limb nodes");
      case "skin":
        return c.y > 610 ? set("skin_head", "Skin: head & neck") : x > 165 ? set("skin_arm", "Skin: arm & hand") : c.y < -20 ? set("skin_leg", "Skin: leg & foot") : set("skin_trunk", "Skin: trunk");
      default:
        return own();
    }
  }
}

const GROUP_OF_SITE = { Brain: "Brain", ENT: "Ear, nose & throat", Lungs: "Lungs", Heart: "Heart", Liver: "Abdomen", "GI tract": "Abdomen", Spleen: "Abdomen", Urinary: "Kidneys & pelvis", Pelvic: "Kidneys & pelvis", Bones: "Bones & joints", Nodes: "Lymph nodes", Skin: "Skin", Overview: "Whole body" };

/* ------------------------------------------------ painted colour (the prototype's shader, per vertex) */

function hash3(x, y, z) {
  const f = (v) => v - Math.floor(v);
  x = f(x * 0.1031);
  y = f(y * 0.1031);
  z = f(z * 0.1031);
  const d = x * (y + 33.33) + y * (z + 33.33) + z * (x + 33.33);
  return f((x + d + y + d) * (z + d));
}
function noise3(x, y, z) {
  const [i, j, k] = [Math.floor(x), Math.floor(y), Math.floor(z)];
  const s = (t) => t * t * (3 - 2 * t);
  const [u, v, w] = [s(x - i), s(y - j), s(z - k)];
  const l = (a, b, t) => a + (b - a) * t;
  const h = (a, b, c) => hash3(i + a, j + b, k + c);
  return l(l(l(h(0, 0, 0), h(1, 0, 0), u), l(h(0, 1, 0), h(1, 1, 0), u), v), l(l(h(0, 0, 1), h(1, 0, 1), u), l(h(0, 1, 1), h(1, 1, 1), u), v), w);
}
const fbm = (x, y, z) => noise3(x, y, z) * 0.55 + noise3(x * 2.1 + 7, y * 2.1 + 7, z * 2.1 + 7) * 0.3 + noise3(x * 4.3 + 3, y * 4.3 + 3, z * 4.3 + 3) * 0.15;
function cells(x, y, z) {
  let a = 9;
  const [q, r, s] = [Math.floor(x), Math.floor(y), Math.floor(z)];
  for (let i = -1; i < 2; i++)
    for (let j = -1; j < 2; j++)
      for (let k = -1; k < 2; k++) {
        const o = [q + i, r + j, s + k];
        const d = Math.hypot(o[0] + 0.16 + 0.68 * hash3(...o) - x, o[1] + 0.16 + 0.68 * hash3(o[0] + 11, o[1] + 11, o[2] + 11) - y, o[2] + 0.16 + 0.68 * hash3(o[0] + 43, o[1] + 43, o[2] + 43) - z);
        a = Math.min(a, d);
      }
  return a;
}
const step = (a, b, v) => {
  const t = Math.min(1, Math.max(0, (v - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
/** 0 healthy, 1 fully affected. */
function affectedAt({ mix, style, spots }, [x, y, z], ao, centre, radius) {
  const f = fbm(x * 0.16, y * 0.16, z * 0.16);
  let k = 1;
  if (spots?.length) {
    let r = 9;
    if (style === "wedge") {
      const q = [(x - centre.x) / radius.x, (y - centre.y) / radius.y, (z - centre.z) / radius.z];
      const len = Math.hypot(...q);
      for (const a of spots) {
        const d = [(a[0] - centre.x) / radius.x, (a[1] - centre.y) / radius.y, (a[2] - centre.z) / radius.z];
        r = Math.min(r, Math.acos(Math.max(-1, Math.min(1, (q[0] * d[0] + q[1] * d[1] + q[2] * d[2]) / len / Math.hypot(...d)))) / a[3]);
      }
      k = (1 - step(0.82, 1.12, r + 0.35 * (f - 0.5))) * step(0.42, 0.55, len);
    } else {
      for (const a of spots) {
        const b = [(a[4] ?? a[0]) - a[0], (a[5] ?? a[1]) - a[1], (a[6] ?? a[2]) - a[2]];
        const d = [x - a[0], y - a[1], z - a[2]];
        const t = Math.min(1, Math.max(0, (d[0] * b[0] + d[1] * b[1] + d[2] * b[2]) / Math.max(b[0] ** 2 + b[1] ** 2 + b[2] ** 2, 1e-4)));
        r = Math.min(r, Math.hypot(d[0] - b[0] * t, d[1] - b[1] * t, d[2] - b[2] * t) / a[3]);
      }
      k = 1 - step(0.5, 1.25, r + 0.75 * (f - 0.5) + 0.3 * (noise3(x * 0.5, y * 0.5, z * 0.5) - 0.5));
    }
  }
  if (style === "spots") k *= 1 - step(0.26, 0.4, cells(x * 0.42, y * 0.42, z * 0.42));
  if (style === "miliary") k *= 1 - step(0.2, 0.3, cells(x * 0.17, y * 0.17, z * 0.17));
  if (style === "film") k *= step(0.02, 0.34, (1 - ao) * 0.85 + (f - 0.5) * 0.8);
  if (style === "film2") k *= step(-0.12, 0.2, (1 - ao) * 0.9 + (f - 0.5) * 1.1);
  return Math.min(1, Math.max(0, k)) * mix;
}
function touches(b, a) {
  const c = b.clone().expandByScalar(a[3] * 1.7);
  if (a.length < 5) return c.containsPoint(new THREE.Vector3(a[0], a[1], a[2]));
  return new THREE.Box3().setFromPoints([new THREE.Vector3(a[0], a[1], a[2]), new THREE.Vector3(a[4], a[5], a[6])]).intersectsBox(c);
}

/** Bakes the organ's colour, its soft shadows and any paint into the vertices. */
function coloured(g, m, paints = []) {
  const small = paints.some((p) => ["spots", "miliary"].includes(p.style) || p.spots?.some((a) => a[3] < 9));
  if (m.cloth && g.attributes.position.count === m.cloth.length) g.setAttribute("cloth", new THREE.BufferAttribute(m.cloth, 1));
  // Only paint with an outline needs small triangles, and only where that outline can be.
  const outlined = paints.filter((p) => p.spots?.length || ["spots", "miliary"].includes(p.style));
  if (outlined.length) g = finer(g, small ? 2.2 : 5, outlined.every((p) => p.spots?.length && p.style !== "wedge") ? outlined.flatMap((p) => p.spots) : null);
  if (g.attributes.cloth) g = hem(g);
  const p = g.attributes.position;
  const ao = g.attributes.color;
  const out = new Float32Array(p.count * 3);
  const own = m.color;
  g.computeBoundingBox();
  const centre = g.boundingBox.getCenter(new THREE.Vector3());
  const radius = g.boundingBox.getSize(new THREE.Vector3()).multiplyScalar(0.5);
  if (/^Kidney/.test(m.userData.raw)) centre.x += m.userData.raw.endsWith(".l") ? -6 : 6;
  const grain = m.userData.group.id === "skin" ? 0.3 : 1;
  const tints = paints.map((q) => new THREE.Color(q.color));
  for (let i = 0; i < p.count; i++) {
    const at = [p.getX(i), p.getY(i), p.getZ(i)];
    const shade = ao ? ao.getX(i) : 1;
    const mottle = noise3(at[0] * 0.12, at[1] * 0.12, at[2] * 0.12) + noise3(at[0] * 0.47, at[1] * 0.47, at[2] * 0.47) * 0.5 - 0.75;
    let r = own.r * shade * (1 + grain * 0.2 * mottle);
    let gr = own.g * shade * (1 + grain * 0.2 * mottle) * (1 + 0.18 * grain * mottle);
    let b = own.b * shade * (1 + grain * 0.2 * mottle);
    paints.forEach((q, j) => {
      const k = affectedAt(q, at, shade, centre, radius);
      if (k <= 0) return;
      const t = (q.style === "red" ? 0.72 + 0.5 * fbm(at[0] * 0.45, at[1] * 0.45, at[2] * 0.45) : 0.8 + 0.4 * fbm(at[0] * 0.5, at[1] * 0.5, at[2] * 0.5)) * (0.55 + 0.45 * shade);
      r += (tints[j].r * t - r) * k;
      gr += (tints[j].g * t - gr) * k;
      b += (tints[j].b * t - b) * k;
    });
    // Plain shorts.
    if (g.attributes.cloth && g.attributes.cloth.getX(i) > 0) [r, gr, b] = [0.11, 0.25, 0.36].map((v) => v * (0.45 + 0.55 * shade));
    out.set([r, gr, b].map((v) => Math.min(1, Math.max(0, v))), i * 3);
  }
  g.setAttribute("color", new THREE.BufferAttribute(out, 3));
  g.deleteAttribute("cloth");
  return g;
}

/** Splits edges longer than `edge` mm, so that paint has room for its outline. */
function finer(g, edge, spots) {
  const names = Object.keys(g.attributes);
  const data = Object.fromEntries(names.map((n) => [n, Array.from({ length: g.attributes[n].count * g.attributes[n].itemSize }, (_, i) => (g.attributes[n].normalized ? g.attributes[n].array[i] / 255 : g.attributes[n].array[i]))]));
  let idx = Array.from(g.index.array);
  const P = data.position;
  const near = (v) => {
    const [x, y, z] = [P[v * 3], P[v * 3 + 1], P[v * 3 + 2]];
    return spots.some((a) => {
      const b = [(a[4] ?? a[0]) - a[0], (a[5] ?? a[1]) - a[1], (a[6] ?? a[2]) - a[2]];
      const d = [x - a[0], y - a[1], z - a[2]];
      const t = Math.min(1, Math.max(0, (d[0] * b[0] + d[1] * b[1] + d[2] * b[2]) / Math.max(b[0] ** 2 + b[1] ** 2 + b[2] ** 2, 1e-4)));
      return Math.hypot(d[0] - b[0] * t, d[1] - b[1] * t, d[2] - b[2] * t) < a[3] * 1.8 + edge * 2;
    });
  };
  const long = (a, b) => Math.hypot(P[a * 3] - P[b * 3], P[a * 3 + 1] - P[b * 3 + 1], P[a * 3 + 2] - P[b * 3 + 2]) > edge && (!spots || near(a) || near(b));
  for (let pass = 0; pass < 4 && idx.length < 900000; pass++) {
    const mid = new Map();
    const half = (a, b) => {
      if (!long(a, b)) return -1;
      const id = a < b ? a * 4194304 + b : b * 4194304 + a;
      let i = mid.get(id);
      if (i === undefined) {
        i = P.length / 3;
        for (const n of names) {
          const s = g.attributes[n].itemSize;
          for (let j = 0; j < s; j++) data[n].push((data[n][a * s + j] + data[n][b * s + j]) / 2);
        }
        mid.set(id, i);
      }
      return i;
    };
    const out = [];
    for (let i = 0; i < idx.length; i += 3) {
      const [a, b, c] = [idx[i], idx[i + 1], idx[i + 2]];
      const [x, y, z] = [half(a, b), half(b, c), half(c, a)];
      const n = (x >= 0) + (y >= 0) + (z >= 0);
      if (!n) out.push(a, b, c);
      else if (n === 3) out.push(a, x, z, x, b, y, z, y, c, x, y, z);
      else {
        // Turn the triangle so that the split edges come first.
        const [A, B, C, X, Y] = n === 1 ? (x >= 0 ? [a, b, c, x] : y >= 0 ? [b, c, a, y] : [c, a, b, z]) : x < 0 ? [b, c, a, y, z] : y < 0 ? [c, a, b, z, x] : [a, b, c, x, y];
        if (n === 1) out.push(A, X, C, X, B, C);
        else out.push(X, B, Y, A, X, Y, A, Y, C);
      }
    }
    if (!mid.size) break;
    idx = out;
  }
  const f = new THREE.BufferGeometry();
  for (const n of names) f.setAttribute(n, new THREE.BufferAttribute(Float32Array.from(data[n]), g.attributes[n].itemSize));
  f.setIndex(idx);
  return f;
}

/** Cuts the skin along the hem of the shorts, so the edge is a clean line. */
function hem(g) {
  const c = g.attributes.cloth.array;
  const names = Object.keys(g.attributes);
  const read = (a, i) => (a.normalized ? a.array[i] / 255 : a.array[i]);
  const data = Object.fromEntries(names.map((n) => [n, Array.from({ length: g.attributes[n].array.length }, (_, i) => read(g.attributes[n], i))]));
  const x = g.index.array;
  if (!c.some((v) => v > 0) || !c.some((v) => v <= 0)) return g;
  const out = [];
  const cuts = new Map();
  const cross = (a, b, on) => {
    const id = `${Math.min(a, b)}_${Math.max(a, b)}_${on}`;
    if (!cuts.has(id)) {
      const t = c[a] / (c[a] - c[b]);
      cuts.set(id, data.position.length / 3);
      for (const n of names) {
        const s = g.attributes[n].itemSize;
        for (let j = 0; j < s; j++) data[n].push(n === "cloth" ? (on ? 1 : -1) : data[n][a * s + j] + (data[n][b * s + j] - data[n][a * s + j]) * t);
      }
    }
    return cuts.get(id);
  };
  for (let i = 0; i < x.length; i += 3) {
    const tri = [x[i], x[i + 1], x[i + 2]];
    const on = tri.map((v) => c[v] > 0);
    if (on[0] === on[1] && on[1] === on[2]) {
      out.push(...tri);
      continue;
    }
    for (const want of [true, false]) {
      const poly = [];
      for (let j = 0; j < 3; j++) {
        const [a, b] = [tri[j], tri[(j + 1) % 3]];
        if (c[a] > 0 === want) poly.push(a);
        if (c[a] > 0 !== c[b] > 0) poly.push(cross(a, b, want));
      }
      for (let j = 1; j < poly.length - 1; j++) out.push(poly[0], poly[j], poly[j + 1]);
    }
  }
  const f = new THREE.BufferGeometry();
  for (const n of names) f.setAttribute(n, new THREE.BufferAttribute(Float32Array.from(data[n]), g.attributes[n].itemSize));
  f.setIndex(out);
  return f;
}

/* ------------------------------------------------ writing */

function box(g) {
  if (!g.boundingBox) g.computeBoundingBox();
  return g.boundingBox;
}
/** The side a lesion lies on; "M" when it reaches the midline or both sides. */
function sideOf(g) {
  const { min, max } = box(g);
  return min.x > 0 ? "L" : max.x < 0 ? "R" : "M";
}
function view(b, dir) {
  const c = b.getCenter(new THREE.Vector3()).multiplyScalar(1000);
  const s = b.getSize(new THREE.Vector3()).multiplyScalar(1000);
  return { at: c.toArray().map((v) => round(v)), size: s.toArray().map((v) => round(v)), dir };
}
function plain(g) {
  const f = new THREE.BufferGeometry();
  f.setAttribute("position", g.attributes.position);
  f.setAttribute("normal", g.attributes.normal);
  f.setIndex(g.index);
  return f;
}

/** Fewer triangles, within a fraction of a millimetre; colours and open edges are kept. */
function lighter(g, mm, detail) {
  const p = Float32Array.from(g.attributes.position.array);
  const x = Uint32Array.from(g.index.array);
  if (x.length < 450) return { p, n: Float32Array.from(g.attributes.normal.array), c: g.attributes.color && Float32Array.from(g.attributes.color.array), x };
  // Welded first: vertices split for their normals would otherwise block every collapse.
  const c = g.attributes.color;
  const stride = c ? 6 : 3;
  const attr = new Float32Array((p.length / 3) * stride);
  for (let i = 0; i < p.length / 3; i++) {
    for (let j = 0; j < 3; j++) attr[i * stride + j] = g.attributes.normal.array[i * 3 + j];
    if (c) for (let j = 0; j < 3; j++) attr[i * stride + 3 + j] = c.array[i * 3 + j];
  }
  const [out] = MeshoptSimplifier.simplifyWithAttributes(x, p, 3, attr, stride, c ? [0.25, 0.25, 0.25, 1, 1, 1] : [0.4, 0.4, 0.4], null, Math.max(150, Math.floor((x.length * 0.1) / 3) * 3), mm ? detail : detail / 1000, ["LockBorder", "ErrorAbsolute"]);
  const map = new Map();
  const [np, nn, nc] = [[], [], []];
  const nx = Uint32Array.from(out, (v) => {
    if (!map.has(v)) {
      map.set(v, np.length / 3);
      for (let j = 0; j < 3; j++) {
        np.push(p[v * 3 + j]);
        nn.push(g.attributes.normal.array[v * 3 + j]);
        if (c) nc.push(c.array[v * 3 + j]);
      }
    }
    return map.get(v);
  });
  return { p: Float32Array.from(np), n: Float32Array.from(nn), c: c && Float32Array.from(nc), x: nx };
}

/** Triangles face the way their normals point (the skin plates of the atlas are not consistent). */
function face({ p, n, x }) {
  const V = (a, i) => new THREE.Vector3(a[i * 3], a[i * 3 + 1], a[i * 3 + 2]);
  for (let i = 0; i < x.length; i += 3) {
    const a = V(p, x[i]);
    const f = V(p, x[i + 1]).sub(a).cross(V(p, x[i + 2]).sub(a));
    if (f.dot(V(n, x[i]).add(V(n, x[i + 1])).add(V(n, x[i + 2]))) < 0) [x[i + 1], x[i + 2]] = [x[i + 2], x[i + 1]];
  }
}

async function write() {
  const doc = new Document();
  const buffer = doc.createBuffer();
  const scene = doc.createScene();
  const materials = new Map();
  const shared = new Map();
  const names = new Set();
  let triangles = 0;
  for (const n of nodes) {
    let name = n.name || "part";
    for (let i = 2; names.has(name); i++) name = `${n.name}_${i}`;
    names.add(name);
    const look = [n.color, n.opacity, !!n.g.attributes.color].join("|");
    if (!materials.has(look)) {
      const c = new THREE.Color(n.color);
      materials.set(look, doc.createMaterial().setBaseColorFactor([c.r, c.g, c.b, n.opacity]).setAlphaMode(n.opacity < 1 ? "BLEND" : "OPAQUE").setRoughnessFactor(0.5).setMetallicFactor(0).setDoubleSided(true));
    }
    const id = n.share && `${n.share}|${look}`;
    let mesh = id && shared.get(id);
    if (!mesh) {
      if (!n.g.attributes.normal) n.g.computeVertexNormals();
      const m = lighter(n.g, n.mm, n.detail);
      if (n.extras.layer === "skin") face(m);
      if (n.mm) for (let i = 0; i < m.p.length; i += 3) [m.p[i], m.p[i + 1], m.p[i + 2]] = [m.p[i] / 1000, (m.p[i + 1] + 855) / 1000, m.p[i + 2] / 1000];
      if (m.p.some((v) => !Number.isFinite(v))) throw new Error(`${name} has broken coordinates`);
      triangles += m.x.length / 3;
      const prim = doc.createPrimitive().setMaterial(materials.get(look))
        .setAttribute("POSITION", doc.createAccessor().setType("VEC3").setArray(m.p).setBuffer(buffer))
        .setAttribute("NORMAL", doc.createAccessor().setType("VEC3").setArray(m.n).setBuffer(buffer))
        .setIndices(doc.createAccessor().setType("SCALAR").setArray(m.x).setBuffer(buffer));
      if (m.c) prim.setAttribute("COLOR_0", doc.createAccessor().setType("VEC3").setArray(m.c).setBuffer(buffer));
      mesh = doc.createMesh(name).addPrimitive(prim);
      if (id) shared.set(id, mesh);
    }
    const extras = Object.fromEntries(Object.entries(n.extras).filter(([, v]) => v !== undefined));
    if (!Object.keys(extras.in).length) delete extras.in;
    scene.addChild(doc.createNode(name).setMesh(mesh).setExtras(extras));
  }
  await doc.transform(prune({ keepExtras: true }), draco({ method: "edgebreaker", encodeSpeed: 1, decodeSpeed: 5, quantizePosition: 13, quantizeNormal: 8, quantizeColor: 8 }));
  const dir = path.join(root, "public", "3d-models", "organs", key);
  mkdirSync(dir, { recursive: true });
  const out = await io.writeBinary(doc);
  writeFileSync(path.join(dir, "model.glb"), out);
  const data = path.join(root, "features", "models3d", "condition-models");
  mkdirSync(data, { recursive: true });
  const used = new Set(nodes.map((n) => n.extras.part));
  const kept = Object.fromEntries(Object.entries(parts).filter(([k]) => used.has(k)));
  writeFileSync(path.join(data, `${key}.json`), `${JSON.stringify({ parts: kept, scenes }, null, 1)}\n`);
  console.log(`${key}: ${nodes.length} meshes, ${Math.round(triangles / 1000)}k triangles, ${(out.length / 1e6).toFixed(1)} MB, ${Object.keys(kept).length} structures, ${scenes.length} conditions, ${scenes.reduce((a, s) => a + s.stages.length, 0)} stages`);
}
if (key === "oncology" || key === "hepatology") await readTumourAtlas();
else if (key === "infectious-diseases" || key === "pediatrics") await readBodyAtlas();
else throw new Error(`Unknown model ${key}`);
await write();
