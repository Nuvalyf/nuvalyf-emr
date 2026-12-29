// Adds the inside of the kidneys to public/3d-models/organs/kidney/model.glb:
// cortex and medullary pyramids, minor calyces, renal sinus fat, arcuate and
// interlobular vessels. The outer shapes stay the
// Z-Anatomy ones and nothing moves, so stored points keep their place.
// Only needed to change the model; the app itself just loads the file.
//
//   npm install --no-save @gltf-transform/core@4 @gltf-transform/extensions@4 @gltf-transform/functions@4 draco3dgltf manifold-3d
//   node scripts/models3d/build-kidney-model.mjs <original model.glb> [output.glb]
//
// The input is the model before this script (git show b8e3dca:public/3d-models/organs/kidney/model.glb).
// A cross-section is drawn by colouring back faces, so solids that touch must
// be carved out of each other: the kidney mesh has a cavity for each pyramid
// and for the sinus, a hair (GAP) wider than what sits in it.
// Work is in millimetres; the file is in metres. Axes: +X patient left, +Y superior, +Z anterior.
import path from "path";
import { fileURLToPath } from "url";
import { Worker, isMainThread, parentPort, workerData } from "worker_threads";
import { Document, NodeIO } from "@gltf-transform/core";
import { KHRDracoMeshCompression } from "@gltf-transform/extensions";
import { draco, prune } from "@gltf-transform/functions";
import draco3d from "draco3dgltf";
import Module from "manifold-3d";
import * as THREE from "three";
import { MeshBVH } from "three-mesh-bvh";
import { mergeVertices, toCreasedNormals } from "three/addons/utils/BufferGeometryUtils.js";

const [input, output] = isMainThread ? process.argv.slice(2) : workerData.args;
if (!input) throw new Error("Pass the original kidney model.glb");
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const file = output ?? path.join(root, "public", "3d-models", "organs", "kidney", "model.glb");

const CORTEX = 4.6; // thickness of the cortex over the pyramids
const GAP = 0.12;
const SINUS = 2.1; // fat around the pelvis and calyces
const V = THREE.Vector3;

const io = new NodeIO()
  .registerExtensions([KHRDracoMeshCompression])
  .registerDependencies({ "draco3d.encoder": await draco3d.createEncoderModule(), "draco3d.decoder": await draco3d.createDecoderModule() });
const src = await io.read(input);
const wasm = await Module();
wasm.setup();
const { Manifold, Mesh } = wasm;

/* ------------------------------------------------ helpers */

const sources = new Map();
for (const node of src.getRoot().listNodes()) {
  const prim = node.getMesh()?.listPrimitives()[0];
  if (!prim) continue;
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(Float32Array.from(prim.getAttribute("POSITION").getArray(), (v) => v * 1000), 3));
  g.setAttribute("normal", new THREE.BufferAttribute(Float32Array.from(prim.getAttribute("NORMAL").getArray()), 3));
  g.setIndex(new THREE.BufferAttribute(Uint32Array.from(prim.getIndices().getArray()), 1));
  sources.set(node.getExtras().source, { name: node.getName(), g });
}
if ([...sources.keys()].some((k) => k.startsWith("Renal pyramid"))) throw new Error("This file already has the pyramids; pass the original model");

const solid = (g) => new Manifold(new Mesh({ numProp: 3, vertProperties: g.attributes.position.array, triVerts: g.index.array }));
function geometry(manifold, crease = 0.7) {
  const m = manifold.getMesh();
  const g = new THREE.BufferGeometry();
  const P = new Float32Array(m.numVert * 3);
  for (let i = 0; i < m.numVert; i++) for (let k = 0; k < 3; k++) P[i * 3 + k] = m.vertProperties[i * m.numProp + k];
  g.setAttribute("position", new THREE.BufferAttribute(P, 3));
  g.setIndex(new THREE.BufferAttribute(new Uint32Array(m.triVerts), 1));
  return mergeVertices(toCreasedNormals(g, crease), 1e-4);
}

/** Signed distance to a closed mesh (positive inside), sampled on a grid and read back trilinearly. */
function depthField(g, box, step) {
  const bvh = new MeshBVH(g);
  const n = ["x", "y", "z"].map((k) => Math.ceil((box.max[k] - box.min[k]) / step) + 1);
  const data = new Float32Array(n[0] * n[1] * n[2]);
  const p = new V();
  const ray = new THREE.Ray(new V(), new V(0, 0, 1));
  const hit = {};
  for (let j = 0; j < n[1]; j++)
    for (let q = 0; q < n[0]; q++) {
      // One line through the mesh per column: surfaces crossed so far tell inside from outside.
      ray.origin.set(box.min.x + q * step + 1e-4, box.min.y + j * step + 1e-4, box.min.z - 1000);
      const crossings = bvh.raycast(ray, THREE.DoubleSide).map((h) => ({ z: h.point.z, w: h.face.normal.z < 0 ? 1 : -1 }));
      for (let k = 0; k < n[2]; k++) {
        const z = box.min.z + k * step;
        const winding = crossings.reduce((sum, c) => (c.z < z ? sum + c.w : sum), 0);
        const d = bvh.closestPointToPoint(p.set(box.min.x + q * step, box.min.y + j * step, z), hit).distance;
        data[(k * n[1] + j) * n[0] + q] = winding > 0 ? d : -d;
      }
    }
  const clamp = (v, m) => Math.min(m - 1.001, Math.max(0, v));
  return (x, y, z) => {
    const a = clamp((x - box.min.x) / step, n[0]);
    const b = clamp((y - box.min.y) / step, n[1]);
    const c = clamp((z - box.min.z) / step, n[2]);
    const i = a | 0;
    const j = b | 0;
    const k = c | 0;
    const u = a - i;
    const v = b - j;
    const w = c - k;
    const o = (k * n[1] + j) * n[0] + i;
    const r = n[0];
    const s = n[0] * n[1];
    return (
      ((data[o] * (1 - u) + data[o + 1] * u) * (1 - v) + (data[o + r] * (1 - u) + data[o + r + 1] * u) * v) * (1 - w) +
      ((data[o + s] * (1 - u) + data[o + s + 1] * u) * (1 - v) + (data[o + s + r] * (1 - u) + data[o + s + r + 1] * u) * v) * w
    );
  };
}

/** Smooth minimum (rounds the edge where two solids meet). */
const smin = (a, b, k) => {
  const h = Math.max(0, k - Math.abs(a - b)) / k;
  return Math.min(a, b) - (h * h * k) / 4;
};
const box3 = (b, grow = 0) => ({ min: [b.min.x - grow, b.min.y - grow, b.min.z - grow], max: [b.max.x + grow, b.max.y + grow, b.max.z + grow] });

/**
 * The seven calyces of each kidney: [x, y] of the end and of a point further
 * back, read off the frontal view; the third axis and the exact centre come
 * from the renal pelvis mesh.
 */
const CALYCES = {
  l: [[[48.3, 1141.2], [55.4, 1134.5]], [[60.6, 1147.3], [59, 1138]], [[77.5, 1128.7], [66, 1128.7]], [[78, 1107.7], [66, 1112]], [[76.2, 1088.5], [67, 1092.4]], [[65.5, 1074], [62, 1085]], [[51.7, 1079.6], [59, 1088]]],
  r: [[[-39.5, 1124.5], [-43, 1115]], [[-50.8, 1130.3], [-49.3, 1120.5]], [[-70, 1114.6], [-57.7, 1111]], [[-72.8, 1093.6], [-60.9, 1096.3]], [[-71.2, 1073.2], [-62.4, 1075.3]], [[-62.1, 1059.9], [-59.3, 1070.3]], [[-46.7, 1063.5], [-53.6, 1071.7]]],
};
function calyxEnds(pelvis, s) {
  const P = pelvis.attributes.position;
  const centre = ([x, y]) => {
    const near = [];
    for (let i = 0; i < P.count; i++) near.push({ d: Math.hypot(P.getX(i) - x, P.getY(i) - y), i });
    near.sort((a, b) => a.d - b.d);
    const box = new THREE.Box3();
    for (const n of near.filter((q, k) => q.d < 3.2 || k < 10)) box.expandByPoint(new V().fromBufferAttribute(P, n.i));
    return box.getCenter(new V());
  };
  return CALYCES[s].map(([end, back]) => {
    const tip = centre(end);
    return { tip, dir: tip.clone().sub(centre(back)).normalize() };
  });
}

/** A tube through points, tapering from r0 to r1, closed at both ends. */
function tube(points, r0, r1, sides, segments) {
  const curve = new THREE.CatmullRomCurve3(points);
  const frames = curve.computeFrenetFrames(segments, false);
  const P = [];
  const N = [];
  const I = [];
  for (let i = 0; i <= segments; i++) {
    const c = curve.getPointAt(i / segments);
    const r = r0 + ((r1 - r0) * i) / segments;
    for (let j = 0; j < sides; j++) {
      const a = (j / sides) * Math.PI * 2;
      const n = frames.normals[i].clone().multiplyScalar(Math.cos(a)).addScaledVector(frames.binormals[i], Math.sin(a));
      P.push(c.x + n.x * r, c.y + n.y * r, c.z + n.z * r);
      N.push(n.x, n.y, n.z);
      if (i === segments) continue;
      const A = i * sides + j;
      const B = i * sides + ((j + 1) % sides);
      I.push(A, B, A + sides, B, B + sides, A + sides);
    }
  }
  for (const [ring, flip] of [[0, true], [segments, false]]) {
    const c = curve.getPointAt(ring / segments);
    const n = frames.tangents[ring].clone().multiplyScalar(flip ? -1 : 1);
    const at = P.length / 3;
    P.push(c.x, c.y, c.z);
    N.push(n.x, n.y, n.z);
    for (let j = 0; j < sides; j++) {
      const A = ring * sides + j;
      const B = ring * sides + ((j + 1) % sides);
      I.push(...(flip ? [at, B, A] : [at, A, B]));
    }
  }
  return { P, N, I };
}
function joined(list) {
  const P = [];
  const N = [];
  const I = [];
  for (const t of list) {
    const o = P.length / 3;
    for (const v of t.P) P.push(v);
    for (const v of t.N) N.push(v);
    for (const v of t.I) I.push(v + o);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(new Float32Array(P), 3));
  g.setAttribute("normal", new THREE.BufferAttribute(new Float32Array(N), 3));
  g.setIndex(new THREE.BufferAttribute(new Uint32Array(I), 1));
  return g;
}

/* ------------------------------------------------ parts */

const parts = [];
function put(source, g, extras = {}) {
  parts.push({ source, extras, name: sources.get(source)?.name ?? source.replace(/[^A-Za-z0-9]+/g, "_"), P: Float32Array.from(g.attributes.position.array, (v) => v / 1000), N: new Float32Array(g.attributes.normal.array), I: new Uint32Array(g.index.array) });
}

/* ------------------------------------------------ one kidney */

function buildKidney(s) {
  const side = s === "l" ? "left" : "right";
  const outer = sources.get(`Kidney.${s}`).g;
  const pelvis = sources.get(`Renal pelvis.${s}`).g;
  outer.computeBoundingBox();
  const bounds = outer.boundingBox.clone().expandByScalar(4);
  const depth = depthField(outer, bounds, 2);
  const inPelvis = depthField(pelvis, bounds, 1.1);

  const ends = calyxEnds(pelvis, s);

  // Pyramid frames: the apex (papilla) sits in the end of its calyx.
  const front = new V(0, 0, 1);
  const cones = ends.map(({ tip, dir }) => {
    const u = front.clone().cross(dir).normalize(); // across, in the coronal plane
    const w = dir.clone().cross(u); // front to back
    return { apex: tip.clone().addScaledVector(dir, -0.6), dir, u, w };
  });
  const T = Math.tan(THREE.MathUtils.degToRad(54));
  const COS = Math.cos(Math.atan(T));
  /** Positive inside the cone; wider front to back, because the pyramids fan out in one row here. */
  const cone = (c, x, y, z) => {
    const dx = x - c.apex.x;
    const dy = y - c.apex.y;
    const dz = z - c.apex.z;
    const a = dx * c.dir.x + dy * c.dir.y + dz * c.dir.z;
    const r = Math.hypot(dx * c.u.x + dy * c.u.y + dz * c.u.z, (dx * c.w.x + dy * c.w.y + dz * c.w.z) / 1.35);
    return ((a + 1.5) * T - r) * COS;
  };
  const pyramid = (i, x, y, z) => {
    const own = cone(cones[i], x, y, z);
    if (own < -2) return -2;
    let v = smin(own, depth(x, y, z) - CORTEX, 2.4);
    if (v < -2) return -2;
    // Renal columns: cortex reaches in between neighbouring pyramids.
    for (let j = 0; j < cones.length; j++) if (j !== i) v = smin(v, (own - cone(cones[j], x, y, z)) / 2 - 0.75, 0.8);
    const dx = x - cones[i].apex.x;
    const dy = y - cones[i].apex.y;
    const dz = z - cones[i].apex.z;
    const a = dx * cones[i].dir.x + dy * cones[i].dir.y + dz * cones[i].dir.z;
    v = smin(v, a + 0.4, 1.5); // rounded papilla
    // Only the papilla touches the collecting system; elsewhere sinus fat lies between.
    return Math.min(v, -inPelvis(x, y, z) - 0.15 - 1.7 * THREE.MathUtils.smoothstep(Math.hypot(dx, dy, dz), 3.5, 6.5));
  };
  /** Minor calyx: a thin cup around each papilla. */
  const CUP = 0.75;
  const cup = (x, y, z) => {
    let best = -9;
    for (const c of cones) {
      const dx = x - c.apex.x;
      const dy = y - c.apex.y;
      const dz = z - c.apex.z;
      const a = dx * c.dir.x + dy * c.dir.y + dz * c.dir.z;
      if (a < -5 || a > 6) continue;
      const r = Math.hypot(dx - a * c.dir.x, dy - a * c.dir.y, dz - a * c.dir.z);
      const wall = 2.6 + 1.5 * THREE.MathUtils.smoothstep(a, -3.2, 2.6);
      best = Math.max(best, smin(smin(CUP - Math.abs(r - wall), 2.6 - a, 0.6), a + 3.4, 0.6));
    }
    return best;
  };
  const pyramids = (x, y, z) => {
    let v = -9;
    for (let i = 0; i < cones.length; i++) v = Math.max(v, pyramid(i, x, y, z));
    return v;
  };
  const withoutCup = (i, x, y, z) => Math.min(pyramid(i, x, y, z), -cup(x, y, z) - 0.1);
  const sinus = (x, y, z) => {
    const v = Math.max(inPelvis(x, y, z) + SINUS, cup(x, y, z) + 0.3);
    return v < -1.5 ? -1.5 : Math.min(v, -pyramids(x, y, z) - 0.05);
  };

  const EDGE = 0.7;
  const area = box3(outer.boundingBox, 1);
  let tissue = solid(outer);
  const cavity = Manifold.levelSet(([x, y, z]) => sinus(x, y, z), area, EDGE, 0);
  tissue = tissue.subtract(cavity);
  cones.forEach((c, i) => {
    const b = new THREE.Box3().setFromCenterAndSize(c.apex.clone().addScaledVector(c.dir, 8), new V(44, 44, 44)).intersect(outer.boundingBox);
    const f = ([x, y, z]) => withoutCup(i, x, y, z);
    const p = Manifold.levelSet(f, box3(b), EDGE, 0).simplify(0.03);
    // Marching leaves loose crumbs where a field only just reaches zero.
    const main = p.decompose().sort((a, q) => q.volume() - a.volume())[0];
    tissue = tissue.subtract(Manifold.levelSet(f, box3(b), EDGE, -GAP).decompose().sort((a, q) => q.volume() - a.volume())[0]);
    put(`Renal pyramid ${i + 1}.${s}`, geometry(main), { apex: c.apex.toArray().map((v) => +(v / 1000).toFixed(6)) });
  });
  const kept = tissue.decompose().sort((a, q) => q.volume() - a.volume())[0].simplify(0.03);
  put(`Kidney.${s}`, geometry(kept));
  put(`Minor calyces.${s}`, geometry(Manifold.levelSet(([x, y, z]) => cup(x, y, z), area, 0.6, 0).simplify(0.03)));

  // Fat lining of the sinus: the cavity wall, a hair inside it, open at the hilum.
  const lining = Manifold.levelSet(([x, y, z]) => Math.min(sinus(x, y, z) - GAP, depth(x, y, z) + 0.5), area, EDGE, 0).simplify(0.03);
  const fat = geometry(lining, 1.2);
  const FP = fat.attributes.position;
  const keep = [];
  for (let t = 0; t < fat.index.count; t += 3) {
    const [a, b, c] = [0, 1, 2].map((k) => new V().fromBufferAttribute(FP, fat.index.getX(t + k)));
    const m = a.add(b).add(c).divideScalar(3);
    if (depth(m.x, m.y, m.z) > 0.1) keep.push(fat.index.getX(t), fat.index.getX(t + 2), fat.index.getX(t + 1));
  }
  fat.setIndex(new THREE.BufferAttribute(new Uint32Array(keep), 1));
  // Seen from the cavity, so it faces inwards.
  for (let i = 0; i < fat.attributes.normal.array.length; i++) fat.attributes.normal.array[i] *= -1;
  put(`Renal sinus fat.${s}`, mergeVertices(fat, 1e-4));

  // Interlobar vessels climb beside each pyramid, arch over its base (arcuate)
  // and send interlobular twigs out through the cortex.
  const arteries = [];
  const veins = [];
  cones.forEach((c, i) => {
    const along = (tilt, psi, a) => {
      const lat = c.u.clone().multiplyScalar(Math.cos(psi)).addScaledVector(c.w, Math.sin(psi) * 1.35);
      return c.dir.clone().addScaledVector(lat, Math.tan(tilt)).multiplyScalar(a).add(c.apex).addScaledVector(lat, 1.7 * Math.min(1, tilt / 0.5));
    };
    const toDepth = (tilt, psi, target) => {
      for (let a = 3; a < 40; a += 0.25) if (depth(...along(tilt, psi, a).toArray()) < target) return a;
      return null;
    };
    const outward = (p) => {
      const e = 0.8;
      return new V(depth(p.x - e, p.y, p.z) - depth(p.x + e, p.y, p.z), depth(p.x, p.y - e, p.z) - depth(p.x, p.y + e, p.z), depth(p.x, p.y, p.z - e) - depth(p.x, p.y, p.z + e)).normalize();
    };
    for (const [list, turn, level, r] of [[arteries, 0, CORTEX - 0.45, 0.42], [veins, 0.5, CORTEX - 0.1, 0.52]]) {
      for (let k = 0; k < 6; k++) {
        const psi = ((k + turn) / 6) * Math.PI * 2 + i * 0.4;
        const rim = toDepth(0.92, psi, level + 0.6);
        if (!rim || rim < 3.6) continue;
        const pts = [along(0.99, psi, 2.4), along(0.97, psi, rim * 0.6), along(0.94, psi, rim * 0.9)];
        for (const tilt of [0.84, 0.66, 0.46, 0.24]) {
          const a = toDepth(tilt, psi, level);
          if (a) pts.push(along(tilt, psi, a));
        }
        // A neighbour's pyramid or calyx in the way: this side has no room for a vessel.
        if (pts.slice(0, 3).some((p) => cones.some((o, j) => j !== i && pyramid(j, p.x, p.y, p.z) > 0.3) || inPelvis(p.x, p.y, p.z) > -0.2 || depth(p.x, p.y, p.z) < 2)) continue;
        list.push(tube(pts, r, r * 0.5, 7, 22));
        for (const p of pts.slice(3)) {
          const n = outward(p);
          const swirl = new V().crossVectors(n, c.dir).multiplyScalar(0.35);
          const len = level - 1.1;
          list.push(tube([p, p.clone().addScaledVector(n, len * 0.5).add(swirl), p.clone().addScaledVector(n, len)], r * 0.42, 0.09, 5, 4));
        }
      }
    }
  });
  put(`Intrarenal arteries of ${side} kidney, arcuate and interlobular`, joined(arteries));
  put(`Intrarenal veins of ${side} kidney, arcuate and interlobular`, joined(veins));
  console.log(`${side}: ${ends.length} calyces, ${(kept.volume() / 1000).toFixed(0)} ml tissue`);
}

/* ------------------------------------------------ everything */

function buildRest() {
  for (const [source, { g }] of sources) {
    if (/^Kidney\./.test(source)) continue;
    if (/^Suprarenal|^Prostate|^Urinary bladder/.test(source)) put(source, geometry(solid(g).simplify(0.05), 1));
    else put(source, g);
  }
}
const JOBS = { rest: buildRest, left: () => buildKidney("l"), right: () => buildKidney("r") };

if (!isMainThread) {
  JOBS[workerData.job]();
  parentPort.postMessage(parts);
} else {
  const done = await Promise.all(
    Object.keys(JOBS).map(
      (job) =>
        new Promise((resolve, reject) => {
          const w = new Worker(fileURLToPath(import.meta.url), { workerData: { job, args: [input, file] } });
          w.on("message", resolve);
          w.on("error", reject);
        }),
    ),
  );
  const doc = new Document();
  doc.getRoot().getAsset().generator = "NuvaLyf build-kidney-model";
  const buffer = doc.createBuffer();
  const scene = doc.createScene("kidney");
  const material = doc.createMaterial("tissue").setMetallicFactor(0);
  const accessor = (type, array) => doc.createAccessor().setType(type).setArray(array).setBuffer(buffer);
  let triangles = 0;
  for (const p of done.flat()) {
    const prim = doc.createPrimitive().setMaterial(material).setIndices(accessor("SCALAR", p.I)).setAttribute("POSITION", accessor("VEC3", p.P)).setAttribute("NORMAL", accessor("VEC3", p.N));
    scene.addChild(doc.createNode(p.name).setMesh(doc.createMesh(p.name).addPrimitive(prim)).setExtras({ source: p.source, ...p.extras }));
    triangles += p.I.length / 3;
  }
  await doc.transform(prune({ keepExtras: true }), draco({ quantizePosition: 14, quantizeNormal: 9, encodeSpeed: 1, decodeSpeed: 5 }));
  await io.write(file, doc);
  console.log(`${file}: ${scene.listChildren().length} parts, ${triangles} triangles`);
}
