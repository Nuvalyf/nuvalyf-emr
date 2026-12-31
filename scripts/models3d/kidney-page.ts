// The standalone kidney page (build-kidney-page.mjs): the app's own 3D engine
// and kidney profile with a small panel, for sharing outside the EMR. No
// patient data and no marking.
import { Float32BufferAttribute, Vector3, type Mesh } from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { AnatomyEngine, type EngineState } from "@/app/(clinic)/models-3d/[patientId]/anatomy-engine";
import { ORGAN_PROFILES } from "@/features/models3d/organ-profiles";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const profile = ORGAN_PROFILES.kidney;
const el = <K extends keyof HTMLElementTagNameMap>(tag: K, text = "", cls = "") => Object.assign(document.createElement(tag), { textContent: text, className: cls });

const sync: ((s: EngineState) => void)[] = [];
const engine = new AnatomyEngine(profile, $<HTMLDivElement>("stage"), $<HTMLCanvasElement>("view"), $<HTMLDivElement>("tip"), $<HTMLDivElement>("labels"), {
  onProgress: (text) => ($("status").textContent = text),
  onReady: () => {
    $("cover").remove();
    engine.customView("kidneys");
  },
  onError: (message) => ($("status").textContent = `The model could not be shown: ${message}`),
  onState: (s) => sync.forEach((f) => f(s)),
  onPick: () => {},
  onMarkerClick: () => {},
  onPartClick: undefined,
});

function button(parent: string, label: string, title: string, run: () => void, active?: (s: EngineState) => boolean) {
  const b = el("button", label);
  b.type = "button";
  b.title = title;
  b.onclick = run;
  $(parent).append(b);
  if (active) sync.push((s) => b.setAttribute("aria-pressed", String(active(s))));
}
for (const v of profile.customViews!) button("views", v.label, v.title, () => engine.customView(v.key), (s) => s.customView === v.key);
button("views", "Whole tract", "Kidneys, ureters and bladder", () => engine.reset());
for (const v of profile.views) button("turn", v.label, `${v.label} view`, () => engine.view(v.key));
button("turn", "Auto-rotate", "Turn the model slowly", () => engine.setAutoRotate(!engine.state.autoRotate), (s) => s.autoRotate);
for (const o of profile.variants!.options) button("sex", o.label, `${o.label} urinary tract`, () => engine.setVariant(o.key), (s) => s.variant === o.key);

const opacity = $<HTMLInputElement>("opacity");
opacity.oninput = () => engine.setOpacity(+opacity.value);
sync.push((s) => {
  opacity.value = String(s.opacity);
  $("opacityValue").textContent = `${s.opacity}%`;
});

for (const [axis, name] of [["x", "Side to side"], ["y", "Top to bottom"], ["z", "Front to back"]] as const) {
  const row = el("div", "", "cut");
  const label = el("label");
  const on = Object.assign(el("input"), { type: "checkbox" });
  label.append(on, ` ${name}`);
  const range = Object.assign(el("input"), { type: "range" });
  range.setAttribute("aria-label", `${name} position`);
  const flip = Object.assign(el("button", "Flip"), { type: "button" });
  on.onchange = () => engine.setSection(axis, { on: on.checked });
  range.oninput = () => engine.setSection(axis, { on: true, v: +range.value });
  flip.onclick = () => engine.setSection(axis, { on: true, flip: !engine.state.sections[axis].flip });
  row.append(label, flip, range);
  $("cuts").append(row);
  sync.push((s) => {
    const c = s.sections[axis];
    on.checked = c.on;
    range.min = String(c.min);
    range.max = String(c.max);
    range.value = String(c.v);
  });
}

for (const group of profile.structures!.groups) {
  $("parts").append(el("h3", group.label));
  for (const item of profile.structures!.items.filter((i) => i.group === group.key)) {
    const row = el("div", "", "part");
    const box = Object.assign(el("input"), { type: "checkbox" });
    box.setAttribute("aria-label", `Show ${item.label}`);
    box.onchange = () => engine.setPartsVisible([item.key], box.checked);
    const dot = el("span", "", "dot");
    dot.style.background = item.color ?? "#888";
    const name = Object.assign(el("button", item.label, "name"), { type: "button", title: "Show only this" });
    name.onclick = () => engine.isolateParts([item.key]);
    row.append(box, dot, name);
    $("parts").append(row);
    sync.push((s) => {
      box.checked = !s.hiddenParts[item.key] && s.layer[item.group] !== false;
      row.hidden = !!profile.variants!.options.find((o) => o.key === s.variant)?.hideParts.includes(item.key);
    });
  }
}
$("all").onclick = () => engine.setAllParts(true);
$("credit").textContent = profile.credit;

/** The model is packed losslessly: byte planes, delta coded, then gzip. */
async function unpack(base64: string) {
  const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
  const z = new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"))).arrayBuffer());
  const n = new DataView(z.buffer).getUint32(12, true);
  const j = JSON.parse(new TextDecoder().decode(z.subarray(20, 20 + n)));
  const o = 28 + n;
  const out = new Uint8Array(z.length);
  out.set(z.subarray(0, o));
  let i = o;
  for (const v of j.bufferViews) {
    const w = v.extras.word as number;
    for (let k = 0; k < w; k++) for (let c = 0, q = o + v.byteOffset + k; q < o + v.byteOffset + v.byteLength; q += w) out[q] = c = (c + z[i++]) & 255;
  }
  return out.buffer;
}
unpack($("model").textContent!.trim())
  .then((buffer) => new GLTFLoader().parseAsync(buffer, ""))
  .then((gltf) => {
    // Back to plain metres, as in the app's file: the tissue grain is measured in the mesh's own coordinates.
    gltf.scene.updateMatrixWorld(true);
    gltf.scene.traverse((o) => {
      const mesh = o as Mesh;
      if (!mesh.isMesh) return;
      const p = mesh.geometry.attributes.position;
      const metres = new Float32BufferAttribute(new Float32Array(p.count * 3), 3);
      const v = new Vector3();
      for (let i = 0; i < p.count; i++) metres.setXYZ(i, ...v.fromBufferAttribute(p, i).applyMatrix4(mesh.matrixWorld).toArray());
      mesh.geometry.setAttribute("position", metres);
      mesh.geometry.boundingBox = mesh.geometry.boundingSphere = null;
      mesh.position.set(0, 0, 0);
      mesh.scale.set(1, 1, 1);
    });
    return gltf;
  })
  .then((gltf) => (engine as unknown as { onLoaded(scene: unknown): Promise<void> }).onLoaded(gltf.scene))
  .catch((e) => ($("status").textContent = `The model could not be shown: ${e instanceof Error ? e.message : e}`));
