// Builds the podiatry model from the source files of the approved prototype:
//   public/3d-models/organs/podiatry/model.glb        healthy foot and every stage
//   features/models3d/condition-models/podiatry.json  structures, conditions, stages, wording
// Only needed to change the model; the app itself just loads the files.
//
//   npm install --no-save @gltf-transform/core@4 @gltf-transform/extensions@4 @gltf-transform/functions@4 draco3dgltf meshoptimizer
//   node scripts/models3d/build-podiatry-model.mjs <source folder>
//
// Source folder: core.js, conditions.js, foot.json and foot.bin of the prototype
// (with a package.json of type "module" and a node_modules that holds three).
//
// Node extras are those of build-condition-model.mjs. The file holds one foot:
// every mesh has a left node and a mirrored right node, so both share the data.
// Axes: +X patient left, +Y superior, +Z anterior. Units: metres, origin at the
// body midline at sole level (same frame as the musculoskeletal model).
import { mkdirSync, readFileSync, writeFileSync } from "fs";
import os from "os";
import path from "path";
import { fileURLToPath, pathToFileURL } from "url";
import { isMainThread, parentPort, Worker, workerData } from "worker_threads";
import { MeshoptSimplifier } from "meshoptimizer";
import * as THREE from "three";

const self = fileURLToPath(import.meta.url);
const root = path.join(path.dirname(self), "..", "..");
const source = path.resolve(isMainThread ? (process.argv[2] ?? "") : workerData.source);
if (isMainThread && !process.argv[2]) throw new Error("Pass the source folder");
const load = (name) => import(pathToFileURL(path.join(source, name)).href);
const core = await load("core.js");
const { CONDITIONS, stageOf, labels, dxAt, plainAt } = await load("conditions.js");
const bin = readFileSync(path.join(source, "foot.bin"));
const foot = core.unpack(JSON.parse(readFileSync(path.join(source, "foot.json"), "utf8")), bin.buffer.slice(bin.byteOffset, bin.byteOffset + bin.length));

const slug = (s) => s.normalize("NFKD").replace(/[^A-Za-z0-9]+/g, "_").replace(/^_|_$/g, "").slice(0, 80);
const round = (v, d = 1) => Number(v.toFixed(d));
/** The wound can be on four places: each is a condition of its own in the list. */
const SCENES = CONDITIONS.flatMap((c) =>
  c.sites ? Object.entries(c.sites).map(([site, s], i) => ({ c, site, key: i ? `${c.id}-${site}` : c.id, name: `${c.name}: ${s.name.charAt(0).toLowerCase()}${s.name.slice(1)}` })) : [{ c, key: c.id, name: c.name }],
);

/* ------------------------------------------------ colours, as the prototype's shader paints them */

const LOOK = {
  skin: ["#d9a17e", 0.62], nail: ["#dcab98", 0.35], bone: ["#dcc99c", 0.62], capsule: ["#a9bdb9", 0.45], joint: ["#cfcdb6", 0.5], tendon: ["#e2d6b8", 0.42],
  muscle: ["#a2433b", 0.5], artery: ["#c0261f", 0.4], vein: ["#3f63a8", 0.4], nerve: ["#e5c546", 0.45], bursa: ["#8fb9c4", 0.35], disease: ["#cc4444", 0.5],
};
const CAP = { skin: "#d3a463", muscle: "#84302b", tendon: "#d6cbae", joint: "#b4bab0", capsule: "#a9bdb9", bursa: "#8fb9c4", vessel: "#8f1d1a", nerve: "#dcbb3f", nail: "#e9d9c6", bone: "#d2b987", disease: "#c98f55" };
const DETAIL = { skin: 0.09, nail: 0.05, bone: 0.08, disease: 0.05, muscle: 0.12, capsule: 0.12 };
const lookOf = (p) => (p.kind === "vessel" ? (/vein|venous/i.test(p.name) ? "vein" : "artery") : p.kind);
const fract = (x) => x - Math.floor(x);
const mix = (a, b, t) => a + (b - a) * t;
const step = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
function h3(x, y, z) {
  const [a, b, c] = [fract(x * 0.3183099 + 0.1) * 17, fract(y * 0.3183099 + 0.1) * 17, fract(z * 0.3183099 + 0.1) * 17];
  return fract(a * b * c * (a + b + c));
}
function ns(x, y, z) {
  const [i, j, k] = [Math.floor(x), Math.floor(y), Math.floor(z)];
  const [u, v, w] = [x - i, y - j, z - k].map((f) => f * f * (3 - 2 * f));
  const row = (b, c) => mix(h3(i, j + b, k + c), h3(i + 1, j + b, k + c), u);
  return mix(mix(row(0, 0), row(1, 0), v), mix(row(0, 1), row(1, 1), v), w);
}
const fb = (x, y, z) => 0.55 * ns(x, y, z) + 0.28 * ns(x * 2.1, y * 2.1, z * 2.1) + 0.17 * ns(x * 4.3, y * 4.3, z * 4.3);

/** Vertex colours (linear) of one part; `rest` is where a point lies on the resting foot. */
function colours(p, rest, normal, ten, raw, paints) {
  const kind = p.kind;
  const own = new THREE.Color(p.color ?? LOOK[lookOf(p)][0]);
  const n = rest.length / 3;
  const out = new Float32Array(rest.length);
  let painted = false;
  for (let i = 0; i < n; i++) {
    const [x, y, z] = [rest[i * 3], rest[i * 3 + 1], rest[i * 3 + 2]];
    const big = fb(x * 0.05, y * 0.05, z * 0.05);
    let c = [own.r, own.g, own.b];
    const times = (k) => (c = c.map((v, j) => v * (Array.isArray(k) ? k[j] : k)));
    if (kind === "skin") {
      const sole = step(0.35, 0.85, -normal[i * 3 + 1]) * (1 - step(16, 34, y));
      const lum = c[0] * 0.3 + c[1] * 0.6 + c[2] * 0.1;
      c = c.map((v, j) => mix(v, mix(v, [0.86, 0.6, 0.48][j], 0.55 + 0.25 * (1 - lum)), sole));
      times(0.9 + 0.2 * big);
      const g = 1 - 0.12 * step(85, 140, z) - 0.08 * step(-70, -100, z);
      times([1, g, g]);
    } else if (kind === "bone") times(0.86 + 0.26 * fb(x * 0.11, y * 0.11, z * 0.11));
    else if (["muscle", "tendon", "joint", "capsule"].includes(kind)) {
      const s = y > 45 ? ns(x * 0.6, y * 0.05, z * 0.6) : ns(x * 0.6, y * 0.4, z * 0.05);
      if (kind === "muscle") {
        times(0.82 + 0.34 * s);
        const t = step(0.25, 0.75, ten ? ten[i] / 255 : 0);
        c = c.map((v, j) => mix(v, [0.86, 0.82, 0.72][j] * (0.85 + 0.25 * s), t));
      } else times(0.87 + 0.2 * s);
    } else if (kind === "nail") {
      const t = step(0.4, 1, normal[i * 3 + 2]) * 0.8;
      c = c.map((v, j) => mix(v, [0.97, 0.93, 0.86][j], t));
    } else if (kind === "disease") {
      const mid = fb(x * 0.22, y * 0.22, z * 0.22);
      times(p.look === "bone" ? 0.8 + 0.35 * mid : p.look === "wet" ? 0.75 + 0.45 * mid : p.look ? 0.85 + 0.3 * mid : 1);
    }
    if (raw?.[i]) {
      const mid = fb(x * 0.22, y * 0.22, z * 0.22);
      const t = step(0.3, 0.75, mid);
      c = kind === "bone" ? [0.6, 0.2, 0.15].map((v, j) => mix(v, [0.78, 0.5, 0.36][j], t)) : [0.7, 0.2, 0.17].map((v) => v * (0.7 + 0.6 * mid));
    }
    for (const [k, q] of paints.entries()) {
      const [a, b] = [q.a, q.b];
      const ab = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
      const d = [x - a[0], y - a[1], z - a[2]];
      const t = Math.min(1, Math.max(0, (d[0] * ab[0] + d[1] * ab[1] + d[2] * ab[2]) / Math.max(ab[0] ** 2 + ab[1] ** 2 + ab[2] ** 2, 1e-4)));
      const R = q.r;
      const r = Math.hypot(d[0] - ab[0] * t, d[1] - ab[1] * t, d[2] - ab[2] * t) / R;
      if (r > 1.6) continue;
      const f = R > 25 ? 0.09 : R > 9 ? 0.22 : 0.6;
      const o = k * 3.7;
      const edge = fb(x * f + o, y * f + o, z * f + o) - 0.5;
      const mid = fb(x * 0.22, y * 0.22, z * 0.22);
      let w = q.s === "red" || q.s === "bruise" ? 1 - step(0.45, 1.12, r + edge * 0.6) : 1 - step(0.84, 1.02, r + edge * 0.45);
      if (w <= 0) continue;
      let to = [q.c.r, q.c.g, q.c.b];
      if (q.s === "red") to = c.map((v, j) => v * (kind === "skin" ? [0.98, 0.47, 0.44] : [0.95, 0.33, 0.29])[j] * (0.9 + 0.25 * mid));
      if (q.s === "crust") to = to.map((v, j) => mix(c[j], v * (0.84 + 0.3 * mid), 0.82));
      if (q.s === "wet") to = to.map((v) => v * (0.7 + 0.6 * mid));
      if (q.s === "bruise") to = c.map((v, j) => mix(v * [0.55, 0.36, 0.62][j], mix(v * [0.8, 0.75, 0.35][j], v * [0.42, 0.3, 0.5][j], step(0.4, 0.6, big + edge * 0.3)), 0.5));
      if (q.s === "scale") {
        w *= step(0.5, 0.62, fb(x * 0.8, y * 0.8, z * 0.5));
        to = to.map((v, j) => mix(c[j], v, 0.8));
      }
      if (q.s === "wart") {
        const g = ns(x * 2.4, y * 2.4, z * 2.4);
        const dot = step(0.8, 0.88, ns(x * 1.25 + 9, y * 1.25 + 9, z * 1.25 + 9));
        to = to.map((v, j) => mix(v * (0.8 + 0.45 * g), [0.13, 0.06, 0.05][j], dot));
      }
      w = Math.min(1, Math.max(0, w * q.k));
      if (w > 0.02) painted = true;
      c = c.map((v, j) => mix(v, to[j], w));
    }
    for (let j = 0; j < 3; j++) out[i * 3 + j] = Math.min(1, Math.max(0, c[j]));
  }
  return { out, painted };
}

/** Fewer triangles, within a fraction of a millimetre; colours are kept. */
function lighter(p, n, c, x, detail) {
  const take = (order) => {
    const map = new Map();
    const [a, b, d] = [[], [], []];
    const idx = Uint32Array.from(order, (v) => {
      let m = map.get(v);
      if (m === undefined) {
        map.set(v, (m = a.length / 3));
        for (let j = 0; j < 3; j++) {
          a.push(p[v * 3 + j] / 1000);
          b.push(n[v * 3 + j]);
          d.push(c[v * 3 + j]);
        }
      }
      return m;
    });
    return { p: Float32Array.from(a), n: Float32Array.from(b), c: Float32Array.from(d), x: idx };
  };
  if (x.length < 450) return take(x);
  const attr = new Float32Array((p.length / 3) * 6);
  for (let i = 0; i < p.length / 3; i++)
    for (let j = 0; j < 3; j++) {
      attr[i * 6 + j] = n[i * 3 + j];
      attr[i * 6 + 3 + j] = c[i * 3 + j];
    }
  const [out] = MeshoptSimplifier.simplifyWithAttributes(Uint32Array.from(x), Float32Array.from(p), 3, attr, 6, [0.15, 0.15, 0.15, 0.8, 0.8, 0.8], null, Math.max(150, Math.floor((x.length * 0.03) / 3) * 3), detail, ["LockBorder", "ErrorAbsolute"]);
  return take(out);
}

const opacityIn = (p, c, layers) => {
  if (c.hide?.test(p.name)) return 0;
  if (p.kind === "disease") return p.opacity ?? 1;
  return layers[p.kind] || (c.show?.test(p.name) ? (c.dim?.test(p.name) ? 0.32 : 1) : 0);
};
const FINE = { wart: 0.5, scale: 0.9, crust: 0.8, wet: 0.7, flat: 0.8 };

/** One stage: what is shown, and the meshes the disease has changed. */
function picture(i, stage) {
  const { c, site } = SCENES[i];
  const st = stageOf(c, stage, site);
  const shown = {};
  const meshes = [];
  const rested = new Map(foot.parts.map((p) => [p.name, p]));
  for (const p of core.build(foot, st).parts) {
    const o = opacityIn(p, c, st.layers);
    if (o < 0.01) continue;
    const paints = (st.paint ?? [])
      .filter((q) => core.matches(q.on ?? "skin", p))
      .flatMap((q) => q.at.map((a) => ({ a, b: [a[4] ?? a[0], a[5] ?? a[1], a[6] ?? a[2]], r: a[3], c: new THREE.Color(q.c), k: q.k, s: q.s ?? "flat" })));
    const healthy = rested.get(p.name);
    let { rest, pos, idx, ten, raw } = p;
    let same = p.kind !== "disease" && idx === healthy.idx;
    for (let v = 0; same && v < pos.length; v++) if (Math.abs(pos[v] - healthy.pos[v]) > 0.05) same = false;
    if (same && !paints.length) {
      shown[p.name] = round(o * 100, 0);
      continue;
    }
    // Paint with an outline needs small triangles where it lies.
    const small = paints.filter((q) => FINE[q.s] && q.r < 45);
    if (small.length && !raw) {
      const n = rest.length / 3;
      const balls = small.flatMap((q) => [0, 0.25, 0.5, 0.75, 1].map((t) => [...[0, 1, 2].map((k) => mix(q.a[k], q.b[k], t)), q.r * 1.15 + 1]));
      const g = core.refine({ pos: rest, idx, bi: new Uint8Array(n * 4), bw: new Float32Array(n * 4).fill(63.75), ten: null }, balls, Math.max(0.5, Math.min(...small.map((q) => Math.min(FINE[q.s], q.r / 4)))));
      // The added points lie halfway on an edge: find them again to move them along.
      if (g.pos.length > rest.length) [rest, pos, ten] = follow(rest, pos, ten, idx, g);
      idx = g.idx;
    }
    const normal = core.normals(pos, idx);
    const { out, painted } = colours(p, rest, normal, ten, raw, paints);
    if (same && !painted) {
      shown[p.name] = round(o * 100, 0);
      continue;
    }
    // Parts that only moved along, and a skin that is seen through, need less.
    const own = painted || raw || p.kind === "disease" || (st.swell ?? []).some((q) => core.matches(q.on ?? "skin", p));
    const detail = (DETAIL[p.kind] ?? 0.08) * (o < 0.5 ? 4 : own ? 1.4 : 3);
    meshes.push({ name: p.name, label: p.label, kind: p.kind, look: lookOf(p), opacity: round(o * 100, 0), ...lighter(pos, normal, out, idx, detail) });
  }
  return { shown, meshes };
}

/** Positions of a refined mesh after the foot has moved: each new point is the middle of an edge of the pass before. */
function follow(rest, pos, ten, idx, g) {
  const key = (x, y, z) => `${x.toFixed(4)},${y.toFixed(4)},${z.toFixed(4)}`;
  const n0 = rest.length / 3;
  const n = g.pos.length / 3;
  const P = new Float32Array(n * 3);
  P.set(pos);
  const T = ten ? new Float32Array(n) : null;
  if (T) T.set(ten);
  // Locate each new point in the triangle it was cut from.
  const cell = 4;
  const grid = new Map();
  for (let t = 0; t < idx.length; t += 3) {
    const v = [idx[t], idx[t + 1], idx[t + 2]];
    const lo = [0, 1, 2].map((k) => Math.floor(Math.min(...v.map((i) => rest[i * 3 + k])) / cell - 0.01));
    const hi = [0, 1, 2].map((k) => Math.floor(Math.max(...v.map((i) => rest[i * 3 + k])) / cell + 0.01));
    for (let a = lo[0]; a <= hi[0]; a++) for (let b = lo[1]; b <= hi[1]; b++) for (let c = lo[2]; c <= hi[2]; c++) {
      const id = `${a},${b},${c}`;
      if (!grid.has(id)) grid.set(id, []);
      grid.get(id).push(t);
    }
  }
  const [q, near, bary, tri] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Triangle()];
  const seen = new Map();
  for (let i = n0; i < n; i++) {
    q.fromArray(g.pos, i * 3);
    const id = key(q.x, q.y, q.z);
    let hit = seen.get(id);
    if (!hit) {
      let best = Infinity;
      for (const t of grid.get([q.x, q.y, q.z].map((v) => Math.floor(v / cell)).join(",")) ?? []) {
        tri.setFromAttributeAndIndices({ getX: (v) => rest[v * 3], getY: (v) => rest[v * 3 + 1], getZ: (v) => rest[v * 3 + 2] }, idx[t], idx[t + 1], idx[t + 2]);
        tri.closestPointToPoint(q, near);
        const d = near.distanceToSquared(q);
        if (d < best && tri.getBarycoord(near, bary)) {
          best = d;
          hit = [t, bary.x, bary.y, bary.z];
        }
      }
      if (!hit) throw new Error("A refined point lies outside its mesh");
      seen.set(id, hit);
    }
    const [t, ...w] = hit;
    for (let k = 0; k < 3; k++) P[i * 3 + k] = w[0] * pos[idx[t] * 3 + k] + w[1] * pos[idx[t + 1] * 3 + k] + w[2] * pos[idx[t + 2] * 3 + k];
    if (T) T[i] = w[0] * ten[idx[t]] + w[1] * ten[idx[t + 1]] + w[2] * ten[idx[t + 2]];
  }
  return [g.pos, P, T];
}

function healthyMesh(i) {
  const p = foot.parts[i];
  const normal = core.normals(p.pos, p.idx);
  return { name: p.name, label: p.label, kind: p.kind, look: lookOf(p), ...lighter(p.pos, normal, colours(p, p.pos, normal, p.ten, null, []).out, p.idx, DETAIL[p.kind] ?? 0.08) };
}

/* ------------------------------------------------ worker */

if (!isMainThread) {
  await MeshoptSimplifier.ready;
  parentPort.on("message", ({ id, job }) => parentPort.postMessage({ id, result: job.part !== undefined ? healthyMesh(job.part) : picture(job.scene, job.stage) }));
} else await main();

/* ------------------------------------------------ main */

async function run(jobs) {
  const results = new Array(jobs.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.max(1, Math.min(6, Math.floor(os.cpus().length / 2))) }, () =>
      new Promise((done, fail) => {
        const w = new Worker(self, { workerData: { source } });
        const give = () => (next < jobs.length ? w.postMessage({ id: next, job: jobs[next++] }) : void w.terminate().then(done));
        w.on("message", ({ id, result }) => {
          results[id] = result;
          give();
        });
        w.on("error", fail);
        give();
      }),
    ),
  );
  return results;
}

async function main() {
  const { Document, NodeIO } = await import("@gltf-transform/core");
  const { KHRDracoMeshCompression } = await import("@gltf-transform/extensions");
  const { draco, prune } = await import("@gltf-transform/functions");
  const draco3d = (await import("draco3dgltf")).default;
  const io = new NodeIO().registerExtensions([KHRDracoMeshCompression]).registerDependencies({ "draco3d.encoder": await draco3d.createEncoderModule() });

  const pictures = SCENES.flatMap((s, scene) => labels(s.c).map((_, stage) => ({ scene, stage })));
  const all = await run([...foot.parts.map((_, part) => ({ part })), ...pictures]);
  const healthy = all.slice(0, foot.parts.length);
  const made = all.slice(foot.parts.length);

  /* structures and the diagnoses offered on them */
  const GENERAL = {
    skin: ["Wound / ulcer", "Callus", "Cellulitis", "Swelling / oedema", "Skin lesion to review", "Burn", "Scar"],
    nail: ["Onychomycosis", "Ingrown toenail (onychocryptosis)", "Nail injury / subungual haematoma", "Pigmented nail band to review"],
    bone: ["Fracture", "Stress fracture", "Osteoarthritis", "Bone spur (osteophyte)", "Osteomyelitis", "Bone cyst or tumour"],
    joint: ["Ligament sprain", "Ligament tear", "Ligament laxity"],
    capsule: ["Synovitis / effusion", "Osteoarthritis", "Rheumatoid arthritis", "Gout", "Septic arthritis"],
    tendon: ["Tendinopathy", "Tenosynovitis", "Partial tendon tear", "Complete tendon tear"],
    muscle: ["Muscle strain", "Muscle atrophy", "Compartment syndrome"],
    artery: ["Peripheral arterial disease", "Absent or weak pulse", "Arterial occlusion"],
    vein: ["Varicose vein", "Deep vein thrombosis", "Superficial thrombophlebitis", "Venous insufficiency"],
    nerve: ["Nerve entrapment", "Neuropathy", "Neuroma", "Nerve injury"],
    bursa: ["Bursitis"],
  };
  const isNormal = (d) => /^(No |Normal )/.test(d);
  const dxOf = (c) => [...new Set([...labels(c).map((_, i) => dxAt(c, i)).filter((d) => !isNormal(d)), ...c.dx])];
  const parts = {};
  const add = (p) => (parts[slug(p.label).toLowerCase()] ??= { label: p.label, layer: p.kind, conditions: [] });
  for (const p of foot.parts) {
    const mine = add(p).conditions;
    for (const { c, site } of SCENES)
      for (let s = 0; s < labels(c).length; s++) {
        const st = stageOf(c, s, site);
        const asked = (m) => m !== undefined && (m instanceof RegExp ? m.test(p.name) : m === p.name);
        const bone = p.kind === "bone" && Object.keys(st.pose ?? {}).length < 7 && Object.keys(st.pose ?? {}).some((k) => foot.bones[foot.by[k]] && boneName(k) === p.name);
        const surface = (p.kind === "skin" && c.layers.skin === 1) || (p.kind === "nail" && (st.paint ?? []).some((q) => q.on === "nail" || asked(q.on)));
        if (surface || bone || [...(st.paint ?? []), ...(st.swell ?? [])].some((q) => asked(q.on)) || (st.snap ?? []).some((q) => q.of === p.name)) mine.push(...dxOf(c));
      }
    mine.push(...GENERAL[lookOf(p)]);
  }
  for (const v of Object.values(parts)) v.conditions = [...new Set(v.conditions)];

  /* meshes */
  const nodes = healthy.map((m) => ({ ...m, title: slug(m.name), extras: { structure: m.label, layer: m.kind, part: slug(m.label).toLowerCase(), cap: CAP[m.kind], in: {} } }));
  const byName = new Map(nodes.map((n) => [n.name, n]));
  const known = new Map();
  pictures.forEach(({ scene, stage }, k) => {
    const { c, key } = SCENES[scene];
    const at = `${key}/${stage + 1}`;
    for (const [name, o] of Object.entries(made[k].shown)) byName.get(name).extras.in[at] = o;
    for (const m of made[k].meshes) {
      const own = m.kind !== "disease";
      const part = own ? slug(m.label).toLowerCase() : `disease_${key}`;
      if (!own) parts[part] ??= { label: c.name, layer: "disease", conditions: dxOf(c) };
      let h = 7;
      for (const a of [m.p, m.c]) for (let i = 0; i < a.length; i += 5) h = (Math.imul(h, 31) + Math.round(a[i] * 50000)) | 0;
      const id = [m.name, part, h, m.p.length].join("|");
      const old = known.get(id);
      if (old) {
        old.extras.in[at] = m.opacity;
        continue;
      }
      const node = { ...m, title: `${slug(key)}_${stage + 1}_${slug(m.name)}`, extras: { structure: m.label, layer: m.kind, part, cap: CAP[m.kind], lesion: true, in: { [at]: m.opacity } } };
      known.set(id, node);
      nodes.push(node);
    }
  });
  // A structure shown alike in every stage of a condition needs one entry.
  for (const n of nodes)
    for (const { c, key } of SCENES) {
      const v = labels(c).map((_, i) => n.extras.in[`${key}/${i + 1}`]);
      if (v[0] === undefined || v.some((o) => o !== v[0])) continue;
      v.forEach((_, i) => delete n.extras.in[`${key}/${i + 1}`]);
      n.extras.in[key] = v[0];
    }

  /* conditions, cameras and cuts */
  const scenes = SCENES.map(({ c, site, key, name }) => ({
    key,
    name,
    group: c.group,
    about: c.about,
    note: c.warn ? "Needs early review: this can get worse within days." : undefined,
    word: c.word,
    start: c.start,
    conditions: dxOf(c),
    plain: [c.name, c.plain],
    help: c.help,
    stages: labels(c).map((label, i) => {
      const st = stageOf(c, i, site);
      const { at, dir, size } = st.view;
      // Cut across the line of sight; from below or above, a cut along the foot shows more.
      const axis = Math.abs(dir[0]) >= Math.abs(dir[2]) || Math.abs(dir[1]) > 0.8 ? "x" : "z";
      const spot = (st.paint ?? []).find((q) => q.at[0][3] < 30)?.at[0] ?? (st.swell ?? [])[0]?.at ?? at;
      const cut = st.cut ?? { [axis]: round(axis === "x" ? spot[0] : spot[2]) };
      const dx = dxAt(c, i);
      const plain = plainAt(c, i);
      return { label, view: { at: at.map((v) => round(v)), size: [0, 1, 2].map(() => round(size * 0.74)), dir }, cut, dx: isNormal(dx) ? undefined : dx, plain: plain === c.plain ? undefined : plain, normal: isNormal(dx) || undefined };
    }),
  }));

  /* the file */
  const doc = new Document();
  const buffer = doc.createBuffer();
  const scene = doc.createScene();
  const materials = new Map();
  const names = new Set();
  let triangles = 0;
  for (const n of nodes) {
    let title = n.title;
    for (let i = 2; names.has(title); i++) title = `${n.title}_${i}`;
    names.add(title);
    if (n.p.some((v) => !Number.isFinite(v))) throw new Error(`${title} has broken coordinates`);
    if (!materials.has(n.look)) materials.set(n.look, doc.createMaterial(n.look).setBaseColorFactor([1, 1, 1, 1]).setRoughnessFactor(LOOK[n.look][1]).setMetallicFactor(0).setDoubleSided(true));
    triangles += n.x.length / 3;
    const prim = doc.createPrimitive().setMaterial(materials.get(n.look))
      .setAttribute("POSITION", doc.createAccessor().setType("VEC3").setArray(n.p).setBuffer(buffer))
      .setAttribute("NORMAL", doc.createAccessor().setType("VEC3").setArray(n.n).setBuffer(buffer))
      .setAttribute("COLOR_0", doc.createAccessor().setType("VEC3").setArray(n.c).setBuffer(buffer))
      .setIndices(doc.createAccessor().setType("SCALAR").setArray(n.x).setBuffer(buffer));
    const mesh = doc.createMesh(title).addPrimitive(prim);
    if (!Object.keys(n.extras.in).length) delete n.extras.in;
    for (const side of ["L", "R"]) scene.addChild(doc.createNode(`${title}_${side}`).setMesh(mesh).setScale([side === "L" ? 1 : -1, 1, 1]).setExtras({ ...n.extras, side }));
  }
  await doc.transform(prune({ keepExtras: true }), draco({ method: "edgebreaker", encodeSpeed: 1, decodeSpeed: 5, quantizePosition: 13, quantizeNormal: 8, quantizeColor: 8 }));
  const dir = path.join(root, "public", "3d-models", "organs", "podiatry");
  mkdirSync(dir, { recursive: true });
  const out = await io.writeBinary(doc);
  writeFileSync(path.join(dir, "model.glb"), out);
  writeFileSync(path.join(root, "features", "models3d", "condition-models", "podiatry.json"), `${JSON.stringify({ parts, scenes }, null, 1)}\n`);
  console.log(`podiatry: ${nodes.length} meshes, ${Math.round(triangles / 1000)}k triangles, ${(out.length / 1e6).toFixed(1)} MB, ${Object.keys(parts).length} structures, ${scenes.length} conditions, ${pictures.length} stages`);
  const heavy = {};
  for (const n of nodes) heavy[`${n.kind}${n.extras.lesion ? " (changed)" : ""}`] = (heavy[`${n.kind}${n.extras.lesion ? " (changed)" : ""}`] ?? 0) + n.x.length / 3;
  console.log(heavy);
}
function boneName(k) {
  const o = ["", "first", "second", "third", "fourth", "fifth"];
  const m = /^(met|pp|mp|dp)(\d)$/.exec(k);
  if (!m) return { ses1: "Medial sesamoid bone", ses2: "Lateral sesamoid bone", talus: "Talus", calc: "Calcaneus", nav: "Navicular bone", cub: "Cuboid bone" }[k];
  const w = o[m[2]];
  return m[1] === "met" ? `${w.charAt(0).toUpperCase()}${w.slice(1)} metatarsal bone` : `${{ pp: "Proximal", mp: "Middle", dp: "Distal" }[m[1]]} phalanx of ${w} finger of foot`;
}
