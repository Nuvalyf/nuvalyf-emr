// Builds the standalone kidney page: one HTML file with the kidney model, the
// app's 3D engine and nothing loaded from the internet.
//
//   npm install --no-save @gltf-transform/core@4 @gltf-transform/extensions@4 @gltf-transform/functions@4 draco3dgltf
//   node scripts/models3d/build-kidney-page.mjs kidney-model.html
import { writeFileSync } from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { gzipSync } from "zlib";
import { NodeIO } from "@gltf-transform/core";
import { KHRDracoMeshCompression } from "@gltf-transform/extensions";
import draco3d from "draco3dgltf";
import { build } from "esbuild";

const output = process.argv[2];
if (!output) throw new Error("Pass the output .html");
const here = path.dirname(fileURLToPath(import.meta.url));
const root = process.env.EMR_ROOT ?? path.join(here, "..", "..");

/* ------------------------------------------------ model: 16-bit positions, 8-bit normals, packed */

const io = new NodeIO().registerExtensions([KHRDracoMeshCompression]).registerDependencies({ "draco3d.decoder": await draco3d.createDecoderModule() });
const src = await io.read(process.env.KIDNEY_GLB ?? path.join(root, "public", "3d-models", "organs", "kidney", "model.glb"));
const json = { asset: { version: "2.0" }, extensionsUsed: ["KHR_mesh_quantization"], extensionsRequired: ["KHR_mesh_quantization"], scene: 0, scenes: [{ nodes: [] }], nodes: [], meshes: [], accessors: [], bufferViews: [], buffers: [{ byteLength: 0 }] };
const chunks = [];
const packed = [];
let offset = 0;
function view(array, word, type, componentType, count, extra = {}) {
  const bytes = Buffer.from(array.buffer, array.byteOffset, array.byteLength);
  for (let k = 0; k < word; k++) for (let c = 0, q = k; q < bytes.length; q += word) {
    packed.push((bytes[q] - c) & 255);
    c = bytes[q];
  }
  chunks.push(bytes);
  json.bufferViews.push({ buffer: 0, byteOffset: offset, byteLength: bytes.length, ...(type === "VEC3" ? { byteStride: word } : {}), extras: { word } });
  offset += bytes.length;
  json.accessors.push({ bufferView: json.bufferViews.length - 1, componentType, count, type, ...extra });
  return json.accessors.length - 1;
}
for (const node of src.getRoot().listNodes()) {
  const p = node.getMesh()?.listPrimitives()[0];
  if (!p) continue;
  const P = p.getAttribute("POSITION").getArray();
  const N = p.getAttribute("NORMAL").getArray();
  const I = p.getIndices().getArray();
  const count = P.length / 3;
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < P.length; i++) {
    min[i % 3] = Math.min(min[i % 3], P[i]);
    max[i % 3] = Math.max(max[i % 3], P[i]);
  }
  const step = Math.max(...max.map((v, k) => v - min[k])) / 65535;
  // Order points as the triangles use them, so neighbours follow each other.
  const order = new Int32Array(count).fill(-1);
  const from = [];
  const index = new Uint32Array(I.length);
  for (let i = 0; i < I.length; i++) {
    if (order[I[i]] < 0) order[I[i]] = from.push(I[i]) - 1;
    index[i] = order[I[i]];
  }
  const Q = new Uint16Array(from.length * 4);
  const M = new Int8Array(from.length * 4);
  const top = [0, 0, 0];
  from.forEach((v, i) => {
    for (let k = 0; k < 3; k++) {
      Q[i * 4 + k] = Math.round((P[v * 3 + k] - min[k]) / step);
      top[k] = Math.max(top[k], Q[i * 4 + k]);
      M[i * 4 + k] = Math.round(N[v * 3 + k] * 127);
    }
  });
  json.meshes.push({
    primitives: [{ attributes: { POSITION: view(Q, 8, "VEC3", 5123, from.length, { min: [0, 0, 0], max: top }), NORMAL: view(M, 4, "VEC3", 5120, from.length, { normalized: true }) }, indices: view(index, 4, "SCALAR", 5125, index.length) }],
  });
  json.nodes.push({ name: node.getName(), mesh: json.meshes.length - 1, translation: min, scale: [step, step, step], extras: node.getExtras() });
  json.scenes[0].nodes.push(json.nodes.length - 1);
}
json.buffers[0].byteLength = offset;
let text = JSON.stringify(json);
text += " ".repeat((4 - (Buffer.byteLength(text) % 4)) % 4);
const head = Buffer.alloc(20);
head.write("glTF");
head.writeUInt32LE(2, 4);
head.writeUInt32LE(28 + Buffer.byteLength(text) + offset, 8);
head.writeUInt32LE(Buffer.byteLength(text), 12);
head.write("JSON", 16);
const bin = Buffer.alloc(8);
bin.writeUInt32LE(offset, 0);
bin.write("BIN\0", 4);
const model = gzipSync(Buffer.concat([head, Buffer.from(text), bin, Buffer.from(packed)]), { level: 9 }).toString("base64");

/* ------------------------------------------------ page */

const bundle = await build({ entryPoints: [path.join(root, "scripts", "models3d", "kidney-page.ts")], bundle: true, minify: true, write: false, format: "iife", target: "es2022", alias: { "@": root }, define: { "process.env.NODE_ENV": '"production"' }, legalComments: "none", logLevel: "warning" });
const script = bundle.outputFiles[0].text.replaceAll("</script", "<\\/script");

const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Kidney & Urinary Tract 3D</title>
<meta name="claude:search" content="Interactive 3D anatomy viewer of the kidneys and urinary tract. Turn and zoom the model, open each kidney to see the cortex, pyramids, calyces and vessels, use cross-section sliders, and show or hide structures. Dark clinical viewer with a side panel; an anatomy atlas for patient education and teaching.">
<style>
:root{color-scheme:dark;--ink:#e8ebf0;--soft:#a3adbb;--line:#2b3442;--panel:#141a23;--on:#a8483c}
*{box-sizing:border-box}html,body{height:100%}body{margin:0;display:flex;font:14px/1.45 "Segoe UI",system-ui,sans-serif;color:var(--ink);background:#0a0d13}
aside{width:300px;flex:none;overflow:auto;padding:16px;background:var(--panel);border-right:1px solid var(--line)}
h1{font-size:18px;line-height:1.25;margin:0 0 4px}h2{font-size:14px;margin:20px 0 8px}h3{font-size:13px;font-weight:600;color:var(--soft);margin:12px 0 4px}
p{margin:0;color:var(--soft);font-size:13px}.row{display:flex;flex-wrap:wrap;gap:6px}
button{font:inherit;color:var(--ink);background:#1e2632;border:1px solid var(--line);border-radius:6px;padding:6px 10px;cursor:pointer}
button:hover{background:#283243}button[aria-pressed=true]{background:var(--on);border-color:var(--on);color:#fff}
:focus-visible{outline:2px solid #f0b287;outline-offset:2px}input{accent-color:#d9705f}input[type=range]{width:100%;margin:4px 0}
.cut{display:grid;grid-template-columns:1fr auto;align-items:center;gap:0 8px;margin-bottom:8px}.cut input[type=range]{grid-column:1/-1}.cut button{padding:2px 8px}
.part{display:flex;align-items:center;gap:8px}.part[hidden]{display:none}.dot{width:10px;height:10px;border-radius:50%;flex:none}.name{background:none;border:0;padding:4px 0;text-align:left;flex:1}.name:hover{background:none;text-decoration:underline}
.between{display:flex;justify-content:space-between;align-items:center}
#stage{position:relative;flex:1;min-width:0;background:radial-gradient(ellipse at 50% 38%,#2a3342 0%,#141a24 55%,#0a0d13 100%)}#view{width:100%;height:100%;display:block;touch-action:none}
#tip{position:absolute;display:none;flex-direction:column;pointer-events:none;background:#0a0d13ee;border:1px solid var(--line);border-radius:6px;padding:6px 10px;font-size:13px;max-width:260px}#tip span{color:var(--soft);font-size:12px}
#labels{position:absolute;inset:0;pointer-events:none}#cover{position:absolute;inset:0;display:grid;place-items:center;color:var(--soft);padding:24px;text-align:center}
#credit{margin-top:20px;font-size:12px}
@media(max-width:760px){body{flex-direction:column-reverse}aside{width:auto;height:44%;border-right:0;border-top:1px solid var(--line);padding:12px 16px}button{padding:8px 12px}}
</style></head><body>
<aside><h1>Kidney & urinary tract</h1><p>Drag to turn, scroll to zoom, right-drag to move. Point at a part to see its name.</p>
<h2>Views</h2><div class="row" id="views"></div>
<h2>Turn</h2><div class="row" id="turn"></div>
<h2>Urinary tract</h2><div class="row" id="sex"></div>
<h2 class="between"><label for="opacity">Kidney opacity</label><span id="opacityValue">100%</span></h2><input id="opacity" type="range" min="10" max="100" value="100">
<h2>Cross-sections</h2><div id="cuts"></div>
<div class="between"><h2>Structures</h2><button type="button" id="all">Show all</button></div><p>Click a name to show only that part.</p><div id="parts"></div>
<p id="credit"></p></aside>
<main id="stage"><canvas id="view" aria-label="3D model of the kidneys and urinary tract"></canvas><div id="labels"></div><div id="tip"></div><div id="cover"><span id="status">Preparing the model…</span></div></main>
<script type="application/octet-stream" id="model">${model}</script>
<script>${script}</script>
</body></html>`;
writeFileSync(output, html);
console.log(`${output}: ${(html.length / 1e6).toFixed(2)} MB (model ${(model.length / 1e6).toFixed(2)}, script ${(script.length / 1e6).toFixed(2)})`);
