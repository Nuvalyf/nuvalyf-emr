// The shared 3D anatomy scene used for every organ model: loading, layers,
// regions, cross-sections, picking, markers and camera moves. Framework-free;
// AnatomyWorkspace drives it and mirrors its state through onState(). What
// differs between organs (mesh naming, layers, regions, units) comes from the
// organ's profile in features/models3d/organ-profiles.ts.
//
// Coordinates: stored positions are the model's own coordinates (the model is
// added without any transform). The patient-oriented millimetre readout
// (+X left, +Y superior, +Z anterior) is derived from them with the profile's
// units and orientation.
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { DRACOLoader } from "three/addons/loaders/DRACOLoader.js";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { acceleratedRaycast, computeBoundsTree, disposeBoundsTree } from "three-mesh-bvh";
import type { CustomView, OrganProfile, PartInfo, Side, ViewKey } from "@/features/models3d/organ-profiles";
import { RIGHT, type SceneStage } from "@/features/models3d/condition-models";
import { childShape, type ChildShape } from "@/features/models3d/child-shape";
import { TISSUE_GLSL, TISSUE_KIND } from "./tissue-shader";

THREE.BufferGeometry.prototype.computeBoundsTree = computeBoundsTree;
THREE.BufferGeometry.prototype.disposeBoundsTree = disposeBoundsTree;
THREE.Mesh.prototype.raycast = acceleratedRaycast;

export type Tool = "rotate" | "select" | "pan";
export type Axis = "x" | "y" | "z";
export type ViewPreset = ViewKey;
export type Vec3 = { x: number; y: number; z: number };

export type SectionState = { on: boolean; v: number; flip: boolean; min: number; max: number };
export type EngineState = {
  tool: Tool;
  preset: string | null;
  layer: Record<string, boolean>;
  region: Record<string, boolean>;
  side: { L: boolean; R: boolean };
  /** Part keys hidden from the Structures list. */
  hiddenParts: Record<string, boolean>;
  /** The clinical view last applied, until the doctor changes something. */
  customView: string | null;
  /** Body variant (kidney: male / female), or null when the model has none. */
  variant: string | null;
  /** The condition shown, its stage (1-based) and whether it is cut open; null shows the healthy body. */
  scene: { key: string; stage: number; cut: boolean } | null;
  opacity: number;
  sections: Record<Axis, SectionState>;
  showPlanes: boolean;
  autoRotate: boolean;
};

export type PickHit = {
  meshName: string;
  label: string;
  structure: string;
  side: "Left" | "Right" | "Midline";
  region: string;
  regionKey: string;
  tissue: string;
  tissueKey: string;
  partKey: string;
  onCutSurface: boolean;
  position: Vec3;
  normal: Vec3;
  mm: Vec3;
};

export type EngineMarker = { id: string; no: string; position: Vec3; normal: Vec3 | null; color: number; selected: boolean; pending?: boolean; partKey?: string | null };

/** How the chart wants some parts drawn (teeth: missing, replaced by an implant). */
export type PartMarks = {
  /** Drawn faded, with the layers of profile.absent.hide left out. */
  absent: string[];
  /** Only the layers of profile.absent.hide are left out. */
  replaced: string[];
  /** Parts whose profile.onRequestLayers are shown. */
  requested: string[];
};

export type EngineCallbacks = {
  onProgress: (text: string, fraction: number) => void;
  onReady: () => void;
  onError: (message: string) => void;
  onState: (state: EngineState) => void;
  onPick: (hit: PickHit) => void;
  onMarkerClick: (id: string) => void;
  /** A part was clicked outside the Mark tool (profiles with selectParts). */
  onPartClick?: (partKey: string) => void;
  onNotice?: (text: string) => void;
};

type Part = {
  mesh: THREE.Mesh;
  name: string;
  label: string;
  base: string;
  side: Side;
  partKey: string;
  layer: string;
  region: string;
  noRegion: boolean;
  center: THREE.Vector3;
  hl: { value: number };
  /** Invisible pick target (eye: optic disc and macula patches over the retina); shown only while hovered. */
  ghost: boolean;
  /** A tube or sac: a cut opens it instead of showing filled tissue. */
  hollow: boolean;
  /** Belongs to a disease (condition models). */
  lesion: boolean;
  scenes: Record<string, number> | null;
  /** Current opacity, 0 to 1 (condition models only). */
  drawn: number;
};

const AXES: Axis[] = ["x", "y", "z"];
const AXIS_COLOUR: Record<Axis, number> = { x: 0xff6b6b, y: 0x4dc8ff, z: 0x7dffa0 };

const vec = (a: [number, number, number]): Vec3 => ({ x: a[0], y: a[1], z: a[2] });

function hash(s: string) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export class AnatomyEngine {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(32, 1, 0.01, 60);
  private MM: number;
  private center = new THREE.Vector3();
  private layerLabel: Record<string, string>;
  private regionLabel: Record<string, string>;
  private controls: OrbitControls;
  private root = new THREE.Group();
  private markerRoot = new THREE.Group();
  private helperRoot = new THREE.Group();
  private clipPlanes: THREE.Plane[] = [];
  private parts: Part[] = [];
  private byName = new Map<string, Part>();
  private pickables: THREE.Mesh[] = [];
  /** An oblique cut of the current clinical view, besides the x / y / z sections. */
  private viewPlane: THREE.Plane | null = null;
  private raycaster = new THREE.Raycaster();
  private bounds = new THREE.Box3();
  private H = 1.75;
  private AX = { left: 1, ant: 1 };
  private home = { pos: new THREE.Vector3(), tgt: new THREE.Vector3() };
  private tween: { t0: number; dur: number; p0: THREE.Vector3; t0v: THREE.Vector3; p1: THREE.Vector3; t1: THREE.Vector3 } | null = null;
  private hover: Part | null = null;
  private helpers: Partial<Record<Axis, THREE.Group>> = {};
  private markers: { m: EngineMarker; obj: THREE.Group; core: THREE.Mesh; label: HTMLDivElement; pos: THREE.Vector3; normal: THREE.Vector3 | null }[] = [];
  private markerHover: string | null = null;
  private marks = { absent: new Set<string>(), replaced: new Set<string>(), requested: new Set<string>() };
  private selectedPart: string | null = null;
  /** Parts of the other variants, when variants share nothing. */
  private offVariant = new Set<string>();
  private frame = 0;
  private disposed = false;
  private loaded = false;
  private resizeObserver: ResizeObserver;
  private down: { x: number; y: number; b: number } | null = null;
  private moveQueued = false;
  private lastMove: PointerEvent | null = null;
  /** The child's body (pediatrics); null where the model is used as it is. */
  private shape: ChildShape | null = null;

  readonly state: EngineState;

  constructor(
    private profile: OrganProfile,
    private stage: HTMLDivElement,
    private canvas: HTMLCanvasElement,
    private tip: HTMLDivElement,
    private labels: HTMLDivElement,
    private cb: EngineCallbacks,
    patient?: { sex: string; age: number | null },
  ) {
    this.MM = profile.mmPerUnit;
    if (profile.childShape) this.shape = childShape(patient?.sex ?? "", patient?.age);
    this.layerLabel = Object.fromEntries(profile.layers.map((l) => [l.key, l.label]));
    this.regionLabel = Object.fromEntries(profile.regions.map((r) => [r.key, r.label]));
    if (profile.orientation !== "detect") this.AX = { ...profile.orientation };
    this.state = {
      tool: "rotate",
      preset: profile.defaultPreset,
      layer: Object.fromEntries(profile.layers.map((l) => [l.key, l.def])),
      region: Object.fromEntries(profile.regions.map((r) => [r.key, true])),
      side: { L: true, R: true },
      hiddenParts: this.defaultHidden(),
      customView: null,
      variant: profile.variants ? profile.variants.options[0].key : null,
      scene: null,
      opacity: profile.opacity?.initial ?? 100,
      sections: {
        x: { on: false, v: 0, flip: false, min: -100, max: 100 },
        y: { on: false, v: 0, flip: false, min: -100, max: 100 },
        z: { on: false, v: 0, flip: false, min: -100, max: 100 },
      },
      showPlanes: true,
      autoRotate: false,
    };
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: "high-performance" });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    // Neutral keeps tissue colours true; ACES washed light tissue out to white.
    this.renderer.toneMapping = THREE.NeutralToneMapping;
    this.renderer.toneMappingExposure = 1;
    this.renderer.localClippingEnabled = true;

    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.035).texture;
    // One main light with soft fill: shape comes from shading, not from glare.
    this.scene.environmentIntensity = 0.42;
    this.scene.add(new THREE.HemisphereLight(0xe6ecf5, 0x4a3a34, 0.35));
    const key = new THREE.DirectionalLight(0xfff6ec, 1.35);
    key.position.set(1.8, 3.2, 2.6);
    const fill = new THREE.DirectionalLight(0xd5e0f5, 0.4);
    fill.position.set(-2.4, 1.0, 2.0);
    const rim = new THREE.DirectionalLight(0xffffff, 0.45);
    rim.position.set(0, 2.2, -3);
    this.scene.add(key, fill, rim, this.root, this.markerRoot, this.helperRoot);

    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.screenSpacePanning = true;
    this.controls.minDistance = 0.04;
    this.controls.maxDistance = 9;
    this.controls.rotateSpeed = 0.8;
    this.controls.addEventListener("start", () => (this.tween = null));

    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(stage);
    this.resize();

    canvas.addEventListener("pointermove", this.onPointerMove);
    canvas.addEventListener("pointerleave", this.onPointerLeave);
    canvas.addEventListener("pointerdown", this.onPointerDown);
    canvas.addEventListener("pointerup", this.onPointerUp);
    canvas.addEventListener("dblclick", this.onDoubleClick);

    this.setTool("rotate");
    this.animate();
  }

  private defaultHidden(): Record<string, boolean> {
    return Object.fromEntries((this.profile.defaultHidden ?? []).map((k) => [k, true]));
  }

  /** Part keys the current body variant leaves out (they are never shown or listed). */
  private variantHidden(): string[] {
    const v = this.profile.variants?.options.find((o) => o.key === this.state.variant);
    return v ? v.hideParts : [];
  }

  /** The variant shown is the mirror image of the one the profile describes (right foot). */
  private get mirrored() {
    return !!this.profile.variants?.options.find((o) => o.key === this.state.variant)?.mirror;
  }

  /** Camera and cut of a stage, for the side on screen. */
  private stageView(st: SceneStage) {
    if (!this.mirrored) return { ...st.view, cut: st.cut };
    const [x, y, z] = st.view.at;
    const [a, b, c] = st.view.dir;
    return { at: [-x, y, z], size: st.view.size, dir: [-a, b, c], cut: st.cut.x === undefined ? st.cut : { ...st.cut, x: -st.cut.x } };
  }

  /** Size and middle of the body; of the side shown, where the model holds a mirrored pair. */
  private measure() {
    const pair = this.profile.variants?.options.some((o) => o.mirror);
    this.bounds = new THREE.Box3();
    for (const p of this.parts) if (!p.lesion && !(pair && this.offVariant.has(p.partKey))) this.bounds.expandByObject(p.mesh);
    this.bounds.getCenter(this.center);
  }

  setVariant(key: string) {
    if (!this.profile.variants?.options.some((o) => o.key === key)) return;
    const wasMirrored = this.mirrored;
    const turned = this.state.variant !== key;
    this.state.variant = key;
    if (turned && this.parts.length && this.mirrored !== wasMirrored) return this.showOtherSide();
    const scene = this.profile.scenes?.find((s) => s.key === this.state.scene?.key);
    if (scene?.sex && scene.sex !== key) return this.clearScene();
    if (this.profile.variants.exclusive) this.offVariant = new Set(this.variantHidden());
    this.applyVisibility();
  }

  /** Changes to the other foot: the same picture, hidden parts, cuts and view, mirrored. */
  private showOtherSide() {
    this.offVariant = new Set(this.variantHidden());
    this.state.hiddenParts = Object.fromEntries(Object.entries(this.state.hiddenParts).map(([k, v]) => [k.startsWith(RIGHT) ? k.slice(RIGHT.length) : RIGHT + k, v]));
    this.measure();
    const cuts = AXES.map((a) => ({ a, ...this.state.sections[a] }));
    this.initSectionRanges();
    for (const { a, on, v, flip } of cuts) Object.assign(this.state.sections[a], a === "x" ? { on, v: -v, flip: !flip } : { on, v, flip });
    this.placeHome(false);
    const pos = this.tween?.p1 ?? this.camera.position;
    const target = this.tween?.t1 ?? this.controls.target;
    this.camera.position.set(-pos.x, pos.y, pos.z);
    this.controls.target.set(-target.x, target.y, target.z);
    this.tween = null;
    this.controls.update();
    this.updateClip();
    this.applyVisibility();
  }

  setPartMarks(marks: PartMarks) {
    this.marks = { absent: new Set(marks.absent), replaced: new Set(marks.replaced), requested: new Set(marks.requested) };
    if (this.parts.length) this.applyMarks();
  }

  private applyMarks() {
    const fade = this.profile.absent?.fade;
    if (fade) {
      for (const p of this.parts) {
        if (!fade.includes(p.layer)) continue;
        const faded = this.marks.absent.has(p.partKey);
        for (const m of mats(p.mesh)) {
          if (m.transparent === faded) continue;
          m.transparent = faded;
          m.opacity = faded ? 0.22 : 1;
          m.depthWrite = !faded;
          // One layer of glass: the far wall and the cut-surface colour stay out of it.
          m.side = faded ? THREE.FrontSide : THREE.DoubleSide;
          m.needsUpdate = true;
        }
      }
    }
    this.applyVisibility();
  }

  /** Keeps one part tinted (the tooth being charted). */
  selectPart(partKey: string | null) {
    if (partKey === this.selectedPart) return;
    const before = this.selectedPart;
    this.selectedPart = partKey;
    for (const p of this.parts) if (p.partKey === before || p.partKey === partKey) this.setHL(p, this.hover === p);
  }

  /** Turns the camera to one part from outside the model, without hiding anything else. */
  framePart(partKey: string) {
    const mine = this.parts.filter((p) => p.partKey === partKey);
    if (!mine.length) return;
    if (this.offVariant.has(partKey)) this.showVariantOf(partKey);
    let changed = false;
    for (const p of mine) {
      if (this.profile.regions.length && this.state.region[p.region] === false) changed = this.state.region[p.region] = true;
      if (this.profile.sides && p.side !== "M" && !this.state.side[p.side]) changed = this.state.side[p.side] = true;
    }
    if (this.state.hiddenParts[partKey]) {
      delete this.state.hiddenParts[partKey];
      changed = true;
    }
    if (changed) this.applyVisibility();
    const box = new THREE.Box3().setFromObject(mine[0].mesh);
    const c = box.getCenter(new THREE.Vector3());
    const dir = c.clone().sub(this.center).setY(0).normalize();
    dir.y = c.y > this.center.y ? -0.3 : 0.3;
    this.frameBox(box, dir.normalize(), 2.6);
  }

  private showVariantOf(partKey: string): string | null {
    const o = this.profile.variants?.options.find((x) => !x.hideParts.includes(partKey));
    if (!o) return null;
    this.setVariant(o.key);
    return o.label;
  }

  /* ------------------------------------------------------------ loading */

  load(url: string, dracoPath: string) {
    const loader = new GLTFLoader();
    const draco = this.profile.draco ? new DRACOLoader() : null;
    if (draco) {
      draco.setDecoderPath(dracoPath);
      loader.setDRACOLoader(draco);
    }
    this.cb.onProgress("Downloading anatomy model…", 0);
    loader.load(
      url,
      (gltf) => {
        draco?.dispose();
        if (!this.disposed) void this.onLoaded(gltf.scene);
      },
      (x) => {
        if (x.total) this.cb.onProgress(`Downloading anatomy model… ${Math.round((100 * x.loaded) / x.total)}%`, (0.6 * x.loaded) / x.total);
        else this.cb.onProgress(`Downloading anatomy model… ${(x.loaded / 1e6).toFixed(1)} MB`, 0.3);
      },
      (e) => {
        draco?.dispose();
        const message = e instanceof Error ? e.message : String(e);
        this.cb.onError(/404|not found|Unexpected token|JSON/i.test(message) ? "missing" : message);
      },
    );
  }

  private async onLoaded(gltfScene: THREE.Object3D) {
    this.cb.onProgress("Preparing anatomy…", 0.65);
    const meshes: THREE.Mesh[] = [];
    gltfScene.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) meshes.push(o as THREE.Mesh);
    });
    const pending: Part[] = [];
    if (this.shape) reshapeBody(meshes, this.shape);
    gltfScene.updateMatrixWorld(true);
    const seen = new Set<string>();
    for (const o of meshes) {
      let nm = o.name;
      let info = this.profile.classify(nm, o.userData ?? {});
      if (!info && o.parent) {
        nm = o.parent.name;
        info = this.profile.classify(nm, o.parent.userData ?? {});
      }
      if (!info || !nm) continue;
      // Keep names unique: stored points find their structure by name.
      let unique = nm;
      for (let i = 2; seen.has(unique); i++) unique = `${nm}_${i}`;
      seen.add(unique);
      const box = new THREE.Box3().setFromObject(o);
      const center = box.getCenter(new THREE.Vector3());
      const hl = { value: 0 };
      let ghost = false;
      if (this.profile.keepMaterials) {
        const own = this.adoptMaterial(o, info, hl);
        o.material = own.material;
        ghost = own.ghost;
      } else o.material = this.makeMaterial(info, unique, hl, o);
      o.matrixAutoUpdate = false;
      o.updateMatrix();
      const fallbackRegion = this.profile.regions[0]?.key ?? "";
      const part: Part = {
        mesh: o,
        name: unique,
        label: info.label,
        base: info.structure,
        side: info.side,
        partKey: info.partKey,
        layer: this.layerLabel[info.layer] ? info.layer : this.profile.layers[0].key,
        region: info.region ?? fallbackRegion,
        noRegion: !info.region,
        center,
        hl,
        ghost,
        hollow: !!info.hollow,
        lesion: !!info.lesion,
        scenes: info.scenes ?? null,
        drawn: 1,
      };
      o.userData.part = part;
      pending.push(part);
    }
    if (!pending.length) return this.cb.onError("The model loaded but no anatomical structures were recognised.");
    this.parts = pending;
    for (const p of pending) this.byName.set(p.name, p);
    this.root.add(gltfScene);
    this.root.updateMatrixWorld(true);
    if (this.profile.variants?.exclusive) this.offVariant = new Set(this.variantHidden());
    this.measure();
    const size = this.bounds.getSize(new THREE.Vector3());
    const H = Math.max(size.x, size.y, size.z);
    this.H = H;
    this.camera.near = H / 500;
    this.camera.far = H * 60;
    this.camera.updateProjectionMatrix();
    this.controls.minDistance = H * 0.02;
    this.controls.maxDistance = H * 6;
    if (this.profile.ground) this.addGround();

    // Musculoskeletal model: which raw axis is the patient's left, which is
    // anterior, and a region by position for names the rules do not know.
    if (this.profile.orientation === "detect") {
      const mean = (arr: Part[], f: (p: Part) => number) => arr.reduce((a, p) => a + f(p), 0) / Math.max(1, arr.length);
      const bl = pending.filter((p) => p.partKey === "B" && p.side === "L");
      const br = pending.filter((p) => p.partKey === "B" && p.side === "R");
      if (bl.length && br.length) this.AX.left = mean(bl, (p) => p.center.x) - mean(br, (p) => p.center.x) >= 0 ? 1 : -1;
      const f = pending.filter((p) => p.partKey === "B" && /^(femur|tibia)$/i.test(p.base) && p.side === "L");
      const pa = pending.find((p) => /^patella$/i.test(p.base) && p.side === "L");
      if (pa && f.length) this.AX.ant = pa.center.z - mean(f, (p) => p.center.z) >= 0 ? 1 : -1;
    }
    for (const p of pending) {
      if (!p.noRegion || this.profile.organKey !== "msk") continue;
      const fy = p.center.y / H;
      const ax = Math.abs(p.center.x) / H;
      p.region =
        fy > 0.82 ? "head_neck" : ax > 0.105 && fy > 0.36 ? (fy > 0.66 ? "shoulder" : "forearm_hand") : fy > 0.54 ? "thorax_abdomen" : fy > 0.46 ? "pelvis_hip" : fy > 0.27 ? "thigh" : fy > 0.045 ? "knee_leg" : "ankle_foot";
    }

    this.buildSectionHelpers();
    this.initSectionRanges();
    if (this.profile.opacity?.initial !== undefined) this.setOpacity(this.profile.opacity.initial);
    if (this.profile.defaultPreset) this.setPreset(this.profile.defaultPreset);
    else this.applyMarks();
    this.placeHome();

    // The stages of a disease get their index when they are first shown.
    const indexed = pending.filter((p) => !p.lesion);
    const total = indexed.length;
    let i = 0;
    while (i < total && !this.disposed) {
      const t0 = performance.now();
      while (i < total && performance.now() - t0 < 30) {
        // The two eyes share their geometry.
        if (!indexed[i].mesh.geometry.boundsTree) indexed[i].mesh.geometry.computeBoundsTree();
        i++;
      }
      this.cb.onProgress(`Building picking index… ${Math.round((100 * i) / total)}%`, 0.7 + (0.3 * i) / total);
      await new Promise((r) => setTimeout(r, 0));
    }
    if (this.disposed) return;
    this.loaded = true;
    this.syncMarkerObjects();
    this.cb.onReady();
  }

  private makeMaterial(info: PartInfo, name: string, hl: { value: number }, mesh: THREE.Mesh) {
    const { layer, color: own } = info;
    const def = this.profile.layers.find((l) => l.key === layer) ?? this.profile.layers[0];
    const c = new THREE.Color(own ?? def.color);
    const h = hash(name);
    const hsl = { h: 0, s: 0, l: 0 };
    c.getHSL(hsl);
    c.setHSL(
      hsl.h + (((h % 100) - 50) / 100) * 0.012,
      THREE.MathUtils.clamp(hsl.s * (0.9 + (((h >> 8) % 100) / 100) * 0.2), 0, 1),
      THREE.MathUtils.clamp(hsl.l + ((((h >> 16) % 100) - 50) / 100) * 0.07, 0, 1),
    );
    const mus = layer === "muscle" || layer === "chamber";
    const m = new THREE.MeshPhysicalMaterial({
      color: c,
      roughness: mus ? 0.4 : 0.56,
      metalness: 0,
      side: THREE.DoubleSide,
      clearcoat: mus ? 0.3 : 0.1,
      clearcoatRoughness: mus ? 0.3 : 0.55,
      sheen: mus ? 0.2 : 0.08,
      sheenRoughness: 0.5,
      sheenColor: new THREE.Color(mus ? 0xff9a8a : 0xfff0d0),
      envMapIntensity: mus ? 0.95 : 1.0,
      clippingPlanes: this.clipPlanes,
    });
    if (this.profile.solidCut && (!info.hollow || info.tissue)) this.applyTissue(m, info.hollow ? null : (info.cap ?? def.cap), hl, info.tissue, mesh);
    return m;
  }

  /** Keeps the model's own material(s) (textures, transparency), made clippable and private to this mesh. */
  private adoptMaterial(o: THREE.Mesh, info: PartInfo, hl: { value: number }): { material: THREE.Material | THREE.Material[]; ghost: boolean } {
    if (Array.isArray(o.material)) {
      const list = o.material.map((src) => this.adoptOne(src as THREE.MeshStandardMaterial, info, hl, o));
      return { material: list.map((x) => x.material), ghost: false };
    }
    return this.adoptOne(o.material as THREE.MeshStandardMaterial, info, hl, o);
  }

  private adoptOne(src: THREE.MeshStandardMaterial, info: PartInfo, hl: { value: number }, mesh: THREE.Mesh) {
    const m = src.clone();
    m.clippingPlanes = this.clipPlanes;
    m.side = THREE.DoubleSide;
    const ghost = m.transparent && m.opacity < 0.02;
    if (ghost) m.userData.ghost = true;
    if (!m.transparent && this.profile.solidCut && (!info.hollow || info.tissue)) {
      const def = this.profile.layers.find((l) => l.key === info.layer) ?? this.profile.layers[0];
      this.applyTissue(m, info.hollow ? null : (info.cap ?? def.cap), hl, info.tissue, mesh);
    }
    return { material: m, ghost };
  }

  /**
   * Back faces (seen through a cut) are drawn as a flat "cap" colour, so a
   * cross-section reads as solid tissue. A part with a tissue pattern (kidney
   * cortex, pyramids, sclera, iris) also gets its grain, on the surface and on
   * the cut face.
   */
  private applyTissue(m: THREE.MeshStandardMaterial, capColour: string | null, hl: { value: number }, tissue: PartInfo["tissue"], mesh: THREE.Mesh) {
    const cap = new THREE.Color(capColour ?? 0).convertLinearToSRGB();
    const kind = tissue ? TISSUE_KIND[tissue.kind] : 0;
    m.onBeforeCompile = (sh) => {
      sh.uniforms.capColor = { value: cap };
      sh.uniforms.uHL = hl;
      let head = "uniform vec3 capColor;\nuniform float uHL;\n";
      let capExpr = "capColor";
      if (tissue) {
        sh.uniforms.uOrigin = { value: new THREE.Vector3(...(tissue.origin ?? [0, 0, 0])) };
        sh.uniforms.uAxis = { value: new THREE.Vector3(...(tissue.axis ?? [0, 0, 1])) };
        sh.uniforms.uMM = { value: this.MM };
        sh.uniforms.uToLocal = { value: mesh.matrixWorld.clone().invert() };
        head += TISSUE_GLSL;
        capExpr = "tissueCap(capColor)";
        sh.vertexShader = sh.vertexShader.replace("void main() {", "varying vec3 vTissue;\nvoid main() {").replace("#include <begin_vertex>", "#include <begin_vertex>\n vTissue = position;");
        sh.fragmentShader = sh.fragmentShader.replace("#include <color_fragment>", "#include <color_fragment>\n diffuseColor.rgb = tissueSurface(diffuseColor.rgb);");
      }
      sh.fragmentShader = sh.fragmentShader
        // After the clipping uniforms, which the cut face needs.
        .replace("void main() {", `${head}void main() {`);
      if (capColour !== null) sh.fragmentShader = sh.fragmentShader.replace("#include <dithering_fragment>", `#include <dithering_fragment>\n if(!gl_FrontFacing){ gl_FragColor = vec4(mix(${capExpr}, vec3(1.0,0.8,0.35), uHL*0.85), 1.0); }`);
    };
    if (kind) {
      const own = m as THREE.Material & { defines?: Record<string, unknown> };
      own.defines = { ...own.defines, TISSUE: kind };
    }
    m.customProgramCacheKey = () => `msk-cap-v2-${kind}-${capColour !== null}`;
  }

  private addGround() {
    const cv = document.createElement("canvas");
    cv.width = cv.height = 256;
    const g = cv.getContext("2d")!;
    const gr = g.createRadialGradient(128, 128, 10, 128, 128, 126);
    gr.addColorStop(0, "rgba(120,160,220,.30)");
    gr.addColorStop(0.6, "rgba(70,100,150,.12)");
    gr.addColorStop(1, "rgba(0,0,0,0)");
    g.fillStyle = gr;
    g.fillRect(0, 0, 256, 256);
    const m = new THREE.Mesh(new THREE.CircleGeometry(this.H * 0.63, 64), new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(cv), transparent: true, depthWrite: false }));
    m.rotation.x = -Math.PI / 2;
    m.position.set(this.center.x, this.bounds.min.y - this.H * 0.002, this.center.z);
    this.scene.add(m);
  }

  /* ------------------------------------------------------------ state */

  private emit() {
    this.cb.onState(structuredClone(this.state));
  }

  setTool(t: Tool) {
    this.state.tool = t;
    const M = THREE.MOUSE;
    const T = THREE.TOUCH;
    const none = -1 as unknown as THREE.MOUSE;
    if (t === "rotate") {
      this.controls.mouseButtons = { LEFT: M.ROTATE, MIDDLE: M.DOLLY, RIGHT: M.PAN };
      this.controls.touches = { ONE: T.ROTATE, TWO: T.DOLLY_PAN };
    } else if (t === "pan") {
      this.controls.mouseButtons = { LEFT: M.PAN, MIDDLE: M.DOLLY, RIGHT: M.ROTATE };
      this.controls.touches = { ONE: T.PAN, TWO: T.DOLLY_ROTATE };
    } else {
      this.controls.mouseButtons = { LEFT: none, MIDDLE: M.DOLLY, RIGHT: M.ROTATE };
      this.controls.touches = { ONE: -1 as unknown as THREE.TOUCH, TWO: T.DOLLY_PAN };
    }
    this.canvas.style.cursor = t === "select" ? "crosshair" : t === "pan" ? "move" : "grab";
    this.emit();
  }

  setPreset(key: string) {
    const preset = this.profile.presets.find((p) => p.key === key);
    if (!preset) return;
    this.state.preset = key;
    for (const l of this.profile.layers) this.state.layer[l.key] = preset.layers.includes(l.key);
    this.applyVisibility();
  }

  setLayer(k: string, on: boolean) {
    this.state.customView = null;
    this.state.layer[k] = on;
    this.state.preset = null;
    this.applyVisibility();
  }

  setRegion(k: string, on: boolean) {
    this.state.region[k] = on;
    this.applyVisibility();
  }

  setAllRegions(on: boolean) {
    for (const r of this.profile.regions) this.state.region[r.key] = on;
    this.applyVisibility();
  }

  setSide(side: "L" | "R", on: boolean) {
    this.state.side[side] = on;
    this.applyVisibility();
  }

  /** Shows or hides one structure (every mesh with this part key). */
  setPartVisible(key: string, on: boolean) {
    this.state.customView = null;
    if (on) delete this.state.hiddenParts[key];
    else this.state.hiddenParts[key] = true;
    this.applyVisibility();
  }

  setAllParts(on: boolean) {
    this.state.customView = null;
    this.state.hiddenParts = {};
    if (!on) for (const p of this.parts) this.state.hiddenParts[p.partKey] = true;
    this.applyVisibility();
  }

  /** Shows only this structure (its layer, region and side turned on) and frames it. */
  isolatePart(key: string) {
    const mine = this.parts.filter((p) => p.partKey === key);
    if (!mine.length) return;
    this.state.scene = null;
    this.state.customView = null;
    this.state.hiddenParts = {};
    for (const p of this.parts) if (p.partKey !== key) this.state.hiddenParts[p.partKey] = true;
    for (const p of mine) {
      this.state.layer[p.layer] = true;
      if (this.profile.regions.length) this.state.region[p.region] = true;
    }
    this.state.side = { L: true, R: true };
    this.state.preset = null;
    this.viewPlane = null;
    for (const a of AXES) this.state.sections[a].on = false;
    this.updateClip();
    this.applyVisibility();
    const box = new THREE.Box3();
    for (const p of mine) box.expandByObject(p.mesh);
    this.frameBox(box, this.camera.position.clone().sub(this.controls.target).normalize(), 1);
  }

  /** Applies a clinical view from the profile: visibility, an optional cut, and the camera. */
  customView(key: string) {
    const v = this.profile.customViews?.find((x) => x.key === key);
    if (!v || !this.parts.length) return;
    this.state.scene = null;
    this.state.hiddenParts = this.defaultHidden();
    for (const k of v.showParts ?? []) delete this.state.hiddenParts[k];
    for (const k of v.hideParts ?? []) this.state.hiddenParts[k] = true;
    for (const r of this.profile.regions) this.state.region[r.key] = !(v.hideRegions ?? []).includes(r.key);
    this.state.side = { L: v.side !== "R", R: v.side !== "L" };
    if (this.profile.defaultPreset) {
      const preset = this.profile.presets.find((p) => p.key === this.profile.defaultPreset);
      for (const l of this.profile.layers) this.state.layer[l.key] = preset ? preset.layers.includes(l.key) : l.def;
      this.state.preset = this.profile.defaultPreset;
    } else for (const l of this.profile.layers) this.state.layer[l.key] = l.def;
    for (const k of v.hideLayers ?? []) this.state.layer[k] = false;
    for (const k of v.showLayers ?? []) this.state.layer[k] = true;
    for (const a of AXES) this.state.sections[a].on = false;
    this.viewPlane = v.plane
      ? new THREE.Plane().setFromNormalAndCoplanarPoint(this.fromCanon(vec(v.plane.keep)).normalize(), this.fromCanon(vec(v.plane.point)))
      : null;
    // The cut itself is the view: no tinted plane over it.
    if (v.section) this.state.showPlanes = false;
    if (v.section) {
      const sec = this.state.sections[v.section.axis];
      const value = v.section.v === "centre" ? Math.round(this.toCanon(this.center)[v.section.axis]) : v.section.v;
      sec.on = true;
      sec.v = THREE.MathUtils.clamp(value, sec.min, sec.max);
      sec.flip = v.section.keep === "below";
    }
    this.updateClip();
    this.applyVisibility();
    this.state.customView = key;
    this.emit();
    this.frameView(v);
  }

  /* ------------------------------------------------------------ conditions */

  /** Shows one stage of a condition: its parts and opacities, the cut it needs, and the camera. */
  showScene(key: string, stage: number, move = true) {
    const s = this.profile.scenes?.find((x) => x.key === key);
    const st = s?.stages[stage - 1];
    if (!s || !st || !this.parts.length) return;
    const before = this.state.scene;
    const same = before?.key === key ? s.stages[before.stage - 1] : null;
    if (s.sex && this.profile.variants && this.state.variant !== s.sex) this.state.variant = s.sex;
    // Between stages the doctor's own choice (cut open or not, hidden parts) stays.
    const cut = same && !!same.opens === !!st.opens ? before!.cut : !!st.opens;
    this.state.scene = { key, stage, cut };
    this.state.customView = null;
    if (!same) {
      this.state.hiddenParts = {};
      this.state.side = { L: true, R: true };
      for (const l of this.profile.layers) this.state.layer[l.key] = true;
      if (this.state.opacity !== 100) this.state.opacity = 100;
    }
    this.applySceneCut();
    this.applyVisibility();
    const sameView = same && JSON.stringify(same.view) === JSON.stringify(st.view);
    const v = this.stageView(st);
    if (move && !sameView) this.frameBox(this.sceneBox(v.at, v.size), new THREE.Vector3(...(v.dir as [number, number, number])).normalize(), 0.9);
  }

  /** Back to the healthy body. */
  clearScene() {
    if (!this.state.scene) return;
    this.state.scene = null;
    this.state.hiddenParts = this.defaultHidden();
    for (const l of this.profile.layers) this.state.layer[l.key] = l.def;
    for (const a of AXES) this.state.sections[a].on = false;
    this.updateClip();
    this.applyVisibility();
    this.tweenTo(this.home.pos.clone(), this.home.tgt.clone());
  }

  setSceneCut(on: boolean) {
    if (!this.state.scene) return;
    this.state.scene.cut = on;
    this.applySceneCut();
  }

  private applySceneCut() {
    const now = this.state.scene;
    const st = this.profile.scenes?.find((x) => x.key === now?.key)?.stages[now!.stage - 1];
    if (!now || !st) return;
    this.viewPlane = null;
    const view = this.stageView(st);
    for (const a of AXES) {
      const sec = this.state.sections[a];
      const at = view.cut[a];
      sec.on = now.cut && at !== undefined;
      if (at === undefined || !sec.on) continue;
      const [x, y, z] = view.at;
      const p = this.toCanon(this.toWorld({ x: (a === "x" ? at : x) / 1000, y: (a === "y" ? at : y) / 1000, z: (a === "z" ? at : z) / 1000 }));
      sec.v = THREE.MathUtils.clamp(Math.round(p[a] * 10) / 10, sec.min, sec.max);
      // The half facing the camera is taken away.
      sec.flip = view.dir["xyz".indexOf(a)] >= -0.2;
    }
    if (now.cut) this.state.showPlanes = false;
    this.updateClip();
  }

  /** A box given in model millimetres, on the body as it is drawn. */
  private sceneBox(at: number[], size: number[]) {
    const box = new THREE.Box3();
    for (let i = 0; i < 8; i++) {
      const c = at.map((v, k) => (v + ((i >> k) & 1 ? 0.5 : -0.5) * size[k]) / 1000);
      box.expandByPoint(this.toWorld({ x: c[0], y: c[1], z: c[2] }));
    }
    return box;
  }

  /** Opacity of a part in the picture shown now, 0 to 1. */
  private sceneOpacity(p: Part) {
    const now = this.state.scene;
    if (!now) return p.lesion ? 0 : 1;
    return (p.scenes?.[`${now.key}/${now.stage}`] ?? p.scenes?.[now.key] ?? 0) / 100;
  }

  /** Draws every part with the opacity of the current picture (condition models). */
  private applySceneOpacity() {
    for (const p of this.parts) {
      const one = mats(p.mesh)[0];
      // A material that is see-through by design (pleura) keeps its own opacity on the healthy body.
      const own = (one.userData.ownOpacity ??= one.opacity) as number;
      p.drawn = this.state.scene ? this.sceneOpacity(p) : p.lesion ? 0 : own;
      if (p.layer === this.profile.opacity?.layer) p.drawn *= this.state.opacity / 100;
      if (!p.drawn) continue;
      for (const m of mats(p.mesh)) {
        const clear = p.drawn < 0.995;
        if (m.transparent !== clear) {
          m.transparent = clear;
          // One layer of glass: the far wall and the cut-surface colour stay out of it.
          m.side = clear ? THREE.FrontSide : THREE.DoubleSide;
          m.needsUpdate = true;
        }
        m.opacity = p.drawn;
        m.depthWrite = p.drawn > 0.6;
      }
      p.mesh.renderOrder = p.drawn < 0.995 ? (p.lesion ? 1 : 2) : 0;
    }
  }

  private frameView(v: CustomView) {
    const targets = this.parts.filter((p) => (!v.target.length || v.target.includes(p.partKey)) && (!v.side || p.side === v.side) && !this.offVariant.has(p.partKey));
    const box = new THREE.Box3();
    for (const p of targets) box.expandByObject(p.mesh);
    if (box.isEmpty()) box.copy(this.bounds);
    if (v.point) {
      const c = this.fromCanon({ x: v.point[0], y: v.point[1], z: v.point[2] });
      const half = box.getSize(new THREE.Vector3()).multiplyScalar(0.5);
      box.set(c.clone().sub(half), c.clone().add(half));
    }
    const dir = new THREE.Vector3(v.dir[0] * this.AX.left * (this.mirrored ? -1 : 1), v.dir[1], v.dir[2] * this.AX.ant).normalize();
    this.frameBox(box, dir, v.zoom ?? 1);
  }

  private frameBox(box: THREE.Box3, dir: THREE.Vector3, zoom: number) {
    const c = box.getCenter(new THREE.Vector3());
    const size = box.getSize(new THREE.Vector3());
    const m = Math.max(size.x, size.y, size.z, this.H * 0.02);
    const d = ((m * 0.62) / Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2)) / Math.min(1, this.camera.aspect) + m * 0.5) * zoom;
    this.tweenTo(c.clone().addScaledVector(dir, Math.max(d, this.controls.minDistance * 1.05)), c, 650);
  }

  setOpacity(pct: number) {
    this.state.opacity = pct;
    if (this.profile.scenes) return this.applyVisibility();
    const o = pct / 100;
    const layer = this.profile.opacity?.layer;
    for (const p of this.parts) {
      if (p.layer !== layer) continue;
      for (const m of mats(p.mesh)) {
        // Materials that are see-through by design (eardrum) keep their own opacity at 100%.
        const base = (m.userData.baseOpacity ??= m.transparent ? m.opacity : 1) as number;
        const tr = o < 0.995 || base < 1;
        if (m.transparent !== tr) {
          m.transparent = tr;
          m.needsUpdate = true;
        }
        m.opacity = base * o;
        m.depthWrite = !tr;
      }
    }
    this.emit();
  }

  setAutoRotate(on: boolean) {
    this.state.autoRotate = on;
    this.controls.autoRotate = on;
    this.controls.autoRotateSpeed = 1.2;
    this.emit();
  }

  private applyVisibility() {
    this.pickables.length = 0;
    const { layer, region, side } = this.state;
    const useRegions = this.profile.regions.length > 0;
    const variantOff = this.variantHidden();
    if (this.profile.scenes) this.applySceneOpacity();
    for (const p of this.parts) {
      const sideOK = !this.profile.sides || (p.side === "M" ? side.L || side.R : side[p.side]);
      const v = layer[p.layer] !== false && (!useRegions || region[p.region] !== false) && sideOK && !this.state.hiddenParts[p.partKey] && !variantOff.includes(p.partKey);
      p.mesh.visible = v && this.markedVisible(p) && (!this.profile.scenes || p.drawn > 0);
      if (p.mesh.visible && p.lesion && !p.mesh.geometry.boundsTree) p.mesh.geometry.computeBoundsTree();
      if (p.mesh.visible) this.pickables.push(p.mesh);
    }
    if (this.hover && !this.hover.mesh.visible) this.clearHover();
    this.emit();
  }

  private markedVisible(p: Part) {
    if (this.profile.onRequestLayers?.includes(p.layer)) return this.marks.requested.has(p.partKey);
    return !(this.profile.absent?.hide.includes(p.layer) && (this.marks.absent.has(p.partKey) || this.marks.replaced.has(p.partKey)));
  }

  reset() {
    this.tweenTo(this.home.pos.clone(), this.home.tgt.clone());
    this.state.side = { L: true, R: true };
    this.state.hiddenParts = this.defaultHidden();
    this.state.customView = null;
    this.state.scene = null;
    for (const r of this.profile.regions) this.state.region[r.key] = true;
    this.setOpacity(this.profile.opacity?.initial ?? 100);
    this.resetSections();
    if (this.profile.defaultPreset) this.setPreset(this.profile.defaultPreset);
    else {
      for (const l of this.profile.layers) this.state.layer[l.key] = l.def;
      this.applyVisibility();
    }
    this.setTool("rotate");
    this.hideTip();
  }

  /* ------------------------------------------------------------ sections */

  private sgn(a: Axis) {
    return a === "x" ? this.AX.left : a === "z" ? this.AX.ant : 1;
  }

  private initSectionRanges() {
    this.viewPlane = null;
    const b = this.bounds;
    const R = {} as Record<Axis, [number, number]>;
    for (const a of AXES) {
      const lo = this.sgn(a) * b.min[a] * this.MM;
      const hi = this.sgn(a) * b.max[a] * this.MM;
      R[a] = [Math.floor(Math.min(lo, hi)), Math.ceil(Math.max(lo, hi))];
    }
    for (const a of AXES) {
      const s = this.state.sections[a];
      s.min = R[a][0];
      s.max = R[a][1];
      s.v = Math.round((R[a][0] + R[a][1]) / 2);
      s.on = false;
      s.flip = false;
    }
    this.updateClip();
  }

  setSection(a: Axis, patch: Partial<Pick<SectionState, "on" | "v" | "flip">>) {
    this.viewPlane = null;
    Object.assign(this.state.sections[a], patch);
    this.updateClip();
  }

  centreSection(a: Axis) {
    const s = this.state.sections[a];
    this.setSection(a, { v: Math.round((s.min + s.max) / 2) });
  }

  resetSections() {
    if (!this.parts.length) return;
    this.initSectionRanges();
  }

  setShowPlanes(on: boolean) {
    this.state.showPlanes = on;
    this.updateClip();
  }

  private buildSectionHelpers() {
    const size = new THREE.Vector3();
    this.bounds.getSize(size);
    const dims: Record<Axis, [number, number]> = { x: [size.z * 1.25, size.y * 1.12], y: [size.x * 1.25, size.z * 1.25], z: [size.x * 1.25, size.y * 1.12] };
    for (const a of AXES) {
      const g = new THREE.PlaneGeometry(dims[a][0], dims[a][1]);
      const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: AXIS_COLOUR[a], transparent: true, opacity: 0.18, side: THREE.DoubleSide, depthWrite: false }));
      const e = new THREE.LineSegments(new THREE.EdgesGeometry(g), new THREE.LineBasicMaterial({ color: AXIS_COLOUR[a], transparent: true, opacity: 0.9 }));
      const grp = new THREE.Group();
      grp.add(m, e);
      m.renderOrder = 10;
      if (a === "x") grp.rotation.y = Math.PI / 2;
      if (a === "y") grp.rotation.x = -Math.PI / 2;
      grp.visible = false;
      this.helperRoot.add(grp);
      this.helpers[a] = grp;
    }
  }

  private updateClip() {
    this.clipPlanes.length = 0;
    if (this.viewPlane) this.clipPlanes.push(this.viewPlane);
    for (const a of AXES) {
      const sec = this.state.sections[a];
      const s = this.sgn(a);
      const v = sec.v / this.MM;
      const e = new THREE.Vector3(a === "x" ? 1 : 0, a === "y" ? 1 : 0, a === "z" ? 1 : 0);
      const h = this.helpers[a];
      if (sec.on) {
        const n = e.clone().multiplyScalar(sec.flip ? -s : s);
        this.clipPlanes.push(new THREE.Plane(n, sec.flip ? v : -v));
        if (h) {
          h.visible = this.state.showPlanes;
          const c = this.center;
          if (a === "x") h.position.set(s * v, c.y, c.z);
          if (a === "y") h.position.set(c.x, v, c.z);
          if (a === "z") h.position.set(c.x, c.y, s * v);
        }
      } else if (h) h.visible = false;
    }
    this.emit();
  }

  private isClipped(p: THREE.Vector3) {
    return this.clipPlanes.some((pl) => pl.distanceToPoint(p) < -1e-6);
  }

  /* ------------------------------------------------------------ camera */

  private placeHome(move = true) {
    const size = this.bounds.getSize(new THREE.Vector3());
    const tall = Math.max(size.y, size.x / Math.max(0.3, this.camera.aspect));
    const d = (tall * 0.62) / Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2)) * Math.max(1, 1.15 / Math.min(1, this.camera.aspect)) + size.z * 0.5;
    const c = this.center;
    this.home.tgt.copy(c);
    this.home.pos.set(c.x, c.y + size.y * 0.04, c.z + this.AX.ant * d);
    const from = this.profile.homeDir;
    if (from) this.home.pos.set(from[0] * this.AX.left * (this.mirrored ? -1 : 1), from[1], from[2] * this.AX.ant).setLength(d).add(c);
    if (!move) return;
    this.camera.position.copy(this.home.pos);
    this.controls.target.copy(this.home.tgt);
    this.controls.update();
  }

  private tweenTo(pos: THREE.Vector3, tgt: THREE.Vector3, dur = 550) {
    this.tween = { t0: performance.now(), dur, p0: this.camera.position.clone(), t0v: this.controls.target.clone(), p1: pos, t1: tgt };
  }

  view(v: ViewPreset) {
    this.state.customView = null;
    this.emit();
    const b = this.bounds;
    if (v === "face") {
      const y = b.min.y + (b.max.y - b.min.y) * 0.925;
      const ht = new THREE.Vector3(this.center.x, y, this.center.z);
      this.tweenTo(new THREE.Vector3(this.center.x, y, this.center.z + this.AX.ant * this.H * 0.3), ht);
      return;
    }
    // With a condition open, turn around what is on screen.
    const scene = !!this.state.scene;
    const t = scene ? this.controls.target.clone() : this.center.clone();
    const d = scene ? this.camera.position.distanceTo(this.controls.target) : Math.max(this.home.pos.distanceTo(this.home.tgt), this.camera.position.distanceTo(this.controls.target) * 0.5) || this.H * 2;
    const p = t.clone();
    if (v === "front") p.z += this.AX.ant * d;
    if (v === "back") p.z -= this.AX.ant * d;
    if (v === "left") p.x += this.AX.left * d;
    if (v === "right") p.x -= this.AX.left * d;
    if (v === "top" || v === "bottom") {
      p.y += v === "top" ? d : -d;
      p.z += this.AX.ant * this.H * 0.001;
    }
    this.tweenTo(p, t);
  }

  /**
   * Zooms the camera onto one exact point. Makes its structure visible,
   * opens any cross-section that hides it, looks along the surface normal it
   * was marked from, and hides other tissue layers that would cover it.
   */
  focusPoint(position: Vec3, normal: Vec3 | null, meshName: string | null, sceneRef?: string | null) {
    const point = this.toWorld(position);
    const part = meshName ? this.byName.get(meshName) : undefined;
    const notes: string[] = [];
    if (this.profile.scenes) this.openSceneOf(part, sceneRef ?? null);
    if (part && this.offVariant.has(part.partKey)) {
      const label = this.showVariantOf(part.partKey);
      const title = this.profile.variants!.title.toLowerCase();
      if (label) notes.push(`switched to ${label.toLowerCase().replace(` ${title}`, "")} ${title}`);
    }
    if (part) {
      let changed = false;
      if (this.state.hiddenParts[part.partKey]) {
        delete this.state.hiddenParts[part.partKey];
        changed = true;
      }
      // A finding on tissue that is fully see-through: bring the tissue back.
      if (part.layer === this.profile.opacity?.layer && this.state.opacity === 0) {
        this.setOpacity(100);
        notes.push(`${this.profile.opacity.label.toLowerCase()} set to 100%`);
      }
      if (this.state.layer[part.layer] === false) {
        this.state.layer[part.layer] = true;
        this.state.preset = null;
        changed = true;
      }
      if (this.profile.regions.length && this.state.region[part.region] === false) {
        this.state.region[part.region] = true;
        changed = true;
      }
      if (this.profile.sides && part.side !== "M" && !this.state.side[part.side]) {
        this.state.side[part.side] = true;
        changed = true;
      }
      if (changed) {
        this.applyVisibility();
        notes.push(`showing ${part.label}`);
      }
    }
    if (this.isClipped(point)) {
      this.viewPlane = null;
      for (const a of AXES) this.state.sections[a].on = false;
      this.updateClip();
      notes.push("cross-sections turned off");
    }

    const curDir = this.camera.position.clone().sub(this.controls.target).normalize();
    const dir = normal ? new THREE.Vector3(normal.x, normal.y, normal.z).normalize().multiplyScalar(0.8).add(curDir.clone().multiplyScalar(0.2)).normalize() : curDir;
    const open = this.profile.scenes?.find((s) => s.key === this.state.scene?.key)?.stages[this.state.scene!.stage - 1];
    const dist = open ? Math.min(this.H * 0.28, Math.max(this.H * 0.06, this.sceneBox(this.stageView(open).at, open.view.size).getSize(new THREE.Vector3()).length() * 0.9)) : this.H * 0.28;
    const camPos = point.clone().addScaledVector(dir, dist);

    // Anything of another tissue between the camera and the point?
    if (part) {
      this.root.updateMatrixWorld();
      this.raycaster.set(camPos, point.clone().sub(camPos).normalize());
      this.raycaster.firstHitOnly = false;
      const hits = this.raycaster.intersectObjects(this.pickables, false);
      const target = camPos.distanceTo(point);
      const hide = new Set<string>();
      const seeThrough = this.profile.opacity && this.state.opacity < 60 ? this.profile.opacity.layer : null;
      for (const h of hits) {
        if (h.distance >= target - this.H * 0.001) break;
        const other = h.object.userData.part as Part | undefined;
        if (other && other !== part && other.layer !== part.layer && other.layer !== seeThrough && other.drawn >= 0.5 && !this.isClipped(h.point)) hide.add(other.layer);
      }
      if (hide.size) {
        for (const k of hide) this.state.layer[k] = false;
        this.state.preset = null;
        this.applyVisibility();
        notes.push(`${[...hide].map((k) => (this.layerLabel[k] ?? k).toLowerCase()).join(", ")} hidden so the point can be seen`);
      }
    }
    this.tweenTo(camPos, point, 700);
    if (notes.length && this.cb.onNotice) this.cb.onNotice(notes.join(" · "));
  }

  /* ------------------------------------------------------------ picking */

  /** Stored model position → position in the scene (the child's body). */
  private toWorld(p: Vec3) {
    const q = this.shape ? this.shape.toBody(p) : p;
    return new THREE.Vector3(q.x, q.y, q.z);
  }

  private toStored(p: THREE.Vector3): Vec3 {
    return this.shape ? this.shape.toModel(p) : { x: p.x, y: p.y, z: p.z };
  }

  /** Shows the picture a finding was marked on, or the healthy body. */
  private openSceneOf(part: Part | undefined, ref: string | null) {
    const now = this.state.scene;
    const keys = Object.keys(part?.scenes ?? {}).filter((k) => part!.scenes![k] > 0);
    const wanted = ref && this.profile.scenes!.some((s) => ref.startsWith(`${s.key}/`)) ? ref : null;
    if (!part?.lesion) {
      if (wanted) this.showScene(wanted.split("/")[0], Number(wanted.split("/")[1]), false);
      else if (now) this.clearScene();
      return;
    }
    const target = wanted ?? (now && keys.includes(`${now.key}/${now.stage}`) ? null : keys[0]);
    if (target) this.showScene(target.split("/")[0], Number(target.split("/")[1]), false);
  }

  private toCanon(p: THREE.Vector3): Vec3 {
    return { x: this.AX.left * p.x * this.MM, y: p.y * this.MM, z: this.AX.ant * p.z * this.MM };
  }

  private fromCanon(c: Vec3) {
    return new THREE.Vector3((this.AX.left * c.x) / this.MM, c.y / this.MM, (this.AX.ant * c.z) / this.MM);
  }

  private ndcFor(ev: { clientX: number; clientY: number }) {
    const r = this.canvas.getBoundingClientRect();
    return new THREE.Vector2(((ev.clientX - r.left) / r.width) * 2 - 1, -((ev.clientY - r.top) / r.height) * 2 + 1);
  }

  private pickMarker(ev: { clientX: number; clientY: number }): string | null {
    if (!this.markers.length) return null;
    this.raycaster.setFromCamera(this.ndcFor(ev), this.camera);
    this.raycaster.firstHitOnly = false;
    const visible = this.markers.filter((m) => m.obj.visible).map((m) => m.core);
    const hit = this.raycaster.intersectObjects(visible, false)[0];
    if (hit) return (hit.object.userData.markerId as string) ?? null;
    // Labels are easier targets than the small spheres.
    for (const m of this.markers) {
      if (m.label.style.display === "none") continue;
      const r = m.label.getBoundingClientRect();
      if (ev.clientX >= r.left - 2 && ev.clientX <= r.right + 2 && ev.clientY >= r.top - 2 && ev.clientY <= r.bottom + 2) return m.m.id;
    }
    return null;
  }

  private pick(ev: { clientX: number; clientY: number }): PickHit | null {
    this.raycaster.setFromCamera(this.ndcFor(ev), this.camera);
    this.raycaster.firstHitOnly = this.clipPlanes.length === 0;
    let hits = this.raycaster.intersectObjects(this.pickables, false);
    // With a see-through layer (thin heart walls, faded muscles), pick what lies inside it.
    const seeThrough = this.profile.opacity && this.state.opacity < 60 ? this.profile.opacity.layer : null;
    if (seeThrough) {
      const inner = hits.filter((h) => (h.object.userData.part as Part | undefined)?.layer !== seeThrough);
      // At 0% the layer cannot be seen, so it cannot be hovered or marked either.
      if (this.state.opacity === 0 || inner.some((h) => !this.isClipped(h.point))) hits = inner;
    }
    // Condition models: a see-through organ does not get in the way of what lies inside it.
    if (this.profile.scenes) {
      const solid = hits.filter((h) => (h.object.userData.part as Part).drawn >= 0.5);
      if (solid.some((h) => !this.isClipped(h.point))) hits = solid;
    }
    const ray = this.raycaster.ray;
    const skipped = new Set<THREE.Object3D>();
    for (const h of hits) {
      if (this.isClipped(h.point)) {
        skipped.add(h.object);
        continue;
      }
      const part = h.object.userData.part as Part;
      if (!part || !h.face) continue;
      let point = h.point.clone();
      let normal = h.face.normal.clone().transformDirection(h.object.matrixWorld);
      const back = normal.dot(ray.direction) > 0;
      let cut = false;
      if (back && this.profile.solidCut && !part.hollow && skipped.has(h.object)) {
        // Looking into a cut: the point is on the cutting plane.
        let t = -Infinity;
        let pn: THREE.Vector3 | null = null;
        for (const pl of this.clipPlanes) {
          const dn = pl.normal.dot(ray.direction);
          if (dn > 1e-9) {
            const tt = -(pl.normal.dot(ray.origin) + pl.constant) / dn;
            if (tt > t) {
              t = tt;
              pn = pl.normal;
            }
          }
        }
        if (pn && t > 0 && t < h.distance) {
          point = ray.origin.clone().addScaledVector(ray.direction, t);
          normal = pn.clone().negate();
          cut = true;
        }
      } else if (back) normal.negate();
      const shown = this.state.scene;
      const scene = shown ? this.profile.scenes?.find((s) => s.key === shown.key) : undefined;
      return {
        meshName: part.name,
        label: part.label,
        structure: part.base,
        side: part.side === "L" ? "Left" : part.side === "R" ? "Right" : "Midline",
        region: scene && part.lesion ? `${scene.name} · ${scene.word} ${shown!.stage}`.slice(0, 60) : (this.regionLabel[part.region] ?? ""),
        // Remembers the picture, so opening the finding shows it again.
        regionKey: scene ? `${scene.key}/${shown!.stage}` : part.region,
        tissue: this.layerLabel[part.layer] ?? part.layer,
        tissueKey: part.layer,
        partKey: part.partKey,
        onCutSurface: cut,
        position: this.toStored(point),
        normal: { x: normal.x, y: normal.y, z: normal.z },
        mm: this.toCanon(point),
      };
    }
    return null;
  }

  private setHL(p: Part, on: boolean) {
    for (const m of mats(p.mesh)) this.setHLOne(p, m, on);
    p.hl.value = on ? 1 : 0;
  }

  private setHLOne(p: Part, m: THREE.MeshPhysicalMaterial, on: boolean) {
    if (p.ghost) {
      m.opacity = on ? 0.45 : 0;
      m.color.setHex(on ? 0xffd27a : 0xffffff);
    }
    const chosen = !on && p.partKey === this.selectedPart && p.layer !== this.profile.opacity?.layer;
    m.emissive.setHex(on ? 0xff7a00 : chosen ? 0x1677d2 : 0x000000);
    m.emissiveIntensity = on ? 0.6 : chosen ? 0.45 : 0;
    p.hl.value = on ? 1 : 0;
  }

  private clearHover() {
    if (this.hover) this.setHL(this.hover, false);
    this.hover = null;
  }

  private hideTip() {
    this.tip.style.display = "none";
    this.clearHover();
  }

  private onPointerMove = (ev: PointerEvent) => {
    if (ev.buttons) {
      this.tip.style.display = "none";
      return;
    }
    this.lastMove = ev;
    if (this.moveQueued) return;
    this.moveQueued = true;
    requestAnimationFrame(() => {
      this.moveQueued = false;
      const e = this.lastMove;
      this.lastMove = null;
      if (!e || !this.loaded) return;
      const markerId = this.pickMarker(e);
      if (markerId !== this.markerHover) {
        this.markerHover = markerId;
        this.syncMarkerScale();
      }
      if (markerId) {
        this.clearHover();
        this.canvas.style.cursor = "pointer";
        const m = this.markers.find((x) => x.m.id === markerId)!;
        this.showTip(e, `<b>${m.m.pending ? "New point (not saved)" : `Point ${m.m.no}`}</b><span>Click to zoom in to this point</span>`);
        return;
      }
      this.canvas.style.cursor = this.state.tool === "select" ? "crosshair" : this.state.tool === "pan" ? "move" : "grab";
      const hit = this.pick(e);
      if (!hit) return this.hideTip();
      const part = this.byName.get(hit.meshName)!;
      if (this.hover !== part) {
        this.clearHover();
        this.hover = part;
        this.setHL(part, true);
      }
      this.showTip(
        e,
        `<b>${escapeHtml(hit.label)}</b><span>${escapeHtml([hit.region, hit.tissue].filter(Boolean).join(" · "))}${hit.onCutSurface ? " · cut surface" : ""}</span><span class="font-mono">${formatMm(hit.mm)}</span>`,
      );
    });
  };

  private showTip(e: PointerEvent, html: string) {
    this.tip.innerHTML = html;
    const r = this.stage.getBoundingClientRect();
    let x = e.clientX - r.left + 14;
    let y = e.clientY - r.top + 14;
    this.tip.style.display = "flex";
    if (x + this.tip.offsetWidth > r.width) x -= this.tip.offsetWidth + 28;
    if (y + this.tip.offsetHeight > r.height) y -= this.tip.offsetHeight + 28;
    this.tip.style.left = `${x}px`;
    this.tip.style.top = `${y}px`;
  }

  private onPointerLeave = () => this.hideTip();

  private onPointerDown = (e: PointerEvent) => {
    this.down = { x: e.clientX, y: e.clientY, b: e.button };
  };

  private onPointerUp = (e: PointerEvent) => {
    if (!this.down || !this.loaded) return;
    const moved = Math.hypot(e.clientX - this.down.x, e.clientY - this.down.y);
    const b = this.down.b;
    this.down = null;
    if (moved > 5 || b !== 0) return;
    // A marker click always zooms to it, whatever the tool.
    const markerId = this.pickMarker(e);
    if (markerId) return this.cb.onMarkerClick(markerId);
    if (this.state.tool !== "select") {
      const part = this.profile.selectParts && this.cb.onPartClick ? this.pick(e) : null;
      if (part) this.cb.onPartClick!(part.partKey);
      return;
    }
    const hit = this.pick(e);
    if (hit) this.cb.onPick(hit);
  };

  private onDoubleClick = (e: MouseEvent) => {
    if (this.state.tool === "select") return;
    const hit = this.pick(e);
    if (!hit) return;
    const p = this.toWorld(hit.position);
    const off = this.camera.position.clone().sub(this.controls.target);
    if (off.length() < this.H * 0.06) off.setLength(this.H * 0.06 / 0.55);
    this.tweenTo(p.clone().add(off.multiplyScalar(0.55)), p);
  };

  /* ------------------------------------------------------------ markers */

  setMarkers(list: EngineMarker[]) {
    for (const m of this.markers) {
      m.obj.traverse((o) => {
        const mesh = o as THREE.Mesh;
        if (mesh.isMesh) {
          mesh.geometry.dispose();
          (mesh.material as THREE.Material).dispose();
        }
      });
      m.label.remove();
    }
    this.markerRoot.clear();
    this.markers = list.map((m) => {
      const g = new THREE.Group();
      const core = new THREE.Mesh(new THREE.SphereGeometry(1, 24, 16), new THREE.MeshBasicMaterial({ color: m.color, toneMapped: false, depthTest: true }));
      const halo = new THREE.Mesh(new THREE.SphereGeometry(1.8, 20, 12), new THREE.MeshBasicMaterial({ color: m.color, transparent: true, opacity: m.selected ? 0.45 : 0.25, depthWrite: false, toneMapped: false }));
      core.userData.markerId = m.id;
      g.add(core, halo);
      if (m.selected) {
        const ring = new THREE.Mesh(new THREE.RingGeometry(2.4, 2.9, 40), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.9, side: THREE.DoubleSide, toneMapped: false, depthTest: false }));
        ring.userData.ring = true;
        g.add(ring);
      }
      const pos = this.toWorld(m.position);
      g.position.copy(pos);
      this.markerRoot.add(g);
      const label = document.createElement("div");
      label.className = "msk-label";
      label.textContent = m.no;
      label.style.background = `#${m.color.toString(16).padStart(6, "0")}`;
      label.style.color = m.color === 0xffd400 || m.color === 0xf59e0b ? "#111" : "#fff";
      if (m.selected) label.dataset.selected = "true";
      this.labels.appendChild(label);
      return { m, obj: g, core, label, pos, normal: m.normal ? new THREE.Vector3(m.normal.x, m.normal.y, m.normal.z) : null };
    });
    this.syncMarkerObjects();
  }

  private syncMarkerObjects() {
    this.markerRoot.visible = this.loaded;
    this.labels.style.display = this.loaded ? "block" : "none";
  }

  private syncMarkerScale() {
    // applied in animate()
  }

  /* ------------------------------------------------------------ loop */

  private resize() {
    const w = this.stage.clientWidth;
    const h = this.stage.clientHeight;
    if (!w || !h) return;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  private animate = () => {
    if (this.disposed) return;
    this.frame = requestAnimationFrame(this.animate);
    if (this.tween) {
      const k = Math.min(1, (performance.now() - this.tween.t0) / this.tween.dur);
      const e = k < 0.5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2;
      this.camera.position.lerpVectors(this.tween.p0, this.tween.p1, e);
      this.controls.target.lerpVectors(this.tween.t0v, this.tween.t1, e);
      if (k >= 1) this.tween = null;
    }
    this.controls.update();
    const w = this.stage.clientWidth;
    const h = this.stage.clientHeight;
    const v3 = new THREE.Vector3();
    const t = performance.now() / 1000;
    for (const m of this.markers) {
      const d = this.camera.position.distanceTo(m.pos);
      const s = Math.max(this.H * 0.001, d * 0.0085);
      const big = m.m.selected || this.markerHover === m.m.id;
      m.obj.scale.setScalar(s * (big ? 1.45 : 1));
      for (const c of m.obj.children) {
        if (c.userData.ring) {
          c.quaternion.copy(this.camera.quaternion);
          c.scale.setScalar(1 + 0.15 * Math.sin(t * 4));
        }
      }
      // Out of sight: cut away, or on a variant that is not shown.
      const clipped = this.isClipped(m.pos) || (!!m.m.partKey && this.offVariant.has(m.m.partKey));
      m.obj.visible = !clipped;
      v3.copy(m.pos).project(this.camera);
      const facing = !m.normal || m.normal.dot(this.camera.position.clone().sub(m.pos)) > -0.02 * d;
      m.label.style.display = !clipped && v3.z < 1 && facing ? "block" : "none";
      m.label.style.left = `${(v3.x * 0.5 + 0.5) * w}px`;
      m.label.style.top = `${(-v3.y * 0.5 + 0.5) * h}px`;
    }
    this.renderer.render(this.scene, this.camera);
  };

  /**
   * A picture of the current view for the PDF report: the rendered model on
   * the stage background, with the numbered marker badges drawn on top.
   */
  snapshot(maxWidth = 1600): string {
    this.renderer.render(this.scene, this.camera);
    const src = this.renderer.domElement;
    const scale = Math.min(1, maxWidth / src.width);
    const out = document.createElement("canvas");
    out.width = Math.round(src.width * scale);
    out.height = Math.round(src.height * scale);
    const g = out.getContext("2d")!;
    const bg = g.createRadialGradient(out.width / 2, out.height * 0.38, 0, out.width / 2, out.height * 0.38, Math.max(out.width, out.height) * 0.75);
    bg.addColorStop(0, "#2a3342");
    bg.addColorStop(0.55, "#141a24");
    bg.addColorStop(1, "#0a0d13");
    g.fillStyle = bg;
    g.fillRect(0, 0, out.width, out.height);
    g.drawImage(src, 0, 0, out.width, out.height);
    const k = out.width / this.stage.clientWidth;
    for (const m of this.markers) {
      if (m.label.style.display === "none") continue;
      const x = (parseFloat(m.label.style.left) + 9 + 10) * k;
      const y = (parseFloat(m.label.style.top) - 24 + 9) * k;
      const r = 10 * k;
      g.beginPath();
      g.arc(x, y, r, 0, Math.PI * 2);
      g.fillStyle = m.label.style.background || "#ffd400";
      g.fill();
      g.lineWidth = 1.5 * k;
      g.strokeStyle = "#ffffff";
      g.stroke();
      g.fillStyle = m.label.style.color || "#111";
      g.font = `700 ${11 * k}px system-ui, sans-serif`;
      g.textAlign = "center";
      g.textBaseline = "middle";
      g.fillText(m.m.no, x, y + 0.5 * k);
    }
    return out.toDataURL("image/jpeg", 0.9);
  }

  dispose() {
    this.disposed = true;
    cancelAnimationFrame(this.frame);
    this.resizeObserver.disconnect();
    this.canvas.removeEventListener("pointermove", this.onPointerMove);
    this.canvas.removeEventListener("pointerleave", this.onPointerLeave);
    this.canvas.removeEventListener("pointerdown", this.onPointerDown);
    this.canvas.removeEventListener("pointerup", this.onPointerUp);
    this.canvas.removeEventListener("dblclick", this.onDoubleClick);
    this.controls.dispose();
    for (const p of this.parts) {
      p.mesh.geometry.disposeBoundsTree?.();
      p.mesh.geometry.dispose();
      for (const m of mats(p.mesh)) m.dispose();
    }
    this.labels.innerHTML = "";
    this.renderer.dispose();
  }
}

function mats(mesh: THREE.Mesh): THREE.MeshPhysicalMaterial[] {
  return (Array.isArray(mesh.material) ? mesh.material : [mesh.material]) as THREE.MeshPhysicalMaterial[];
}

export function formatMm(c: Vec3) {
  return `x ${c.x.toFixed(1)} · y ${c.y.toFixed(1)} · z ${c.z.toFixed(1)} mm`;
}

/** Gives every mesh the body of the child; the normals are carried along with the surface. */
function reshapeBody(meshes: THREE.Mesh[], shape: ChildShape) {
  const step = 0.0004;
  const a = new THREE.Vector3();
  const n = new THREE.Vector3();
  const t = new THREE.Vector3();
  const b = new THREE.Vector3();
  const u = new THREE.Vector3();
  const v = new THREE.Vector3();
  const seen = new Set<THREE.BufferGeometry>();
  for (const { geometry } of meshes) {
    if (seen.has(geometry)) continue;
    seen.add(geometry);
    const pos = geometry.attributes.position;
    const nor = geometry.attributes.normal;
    for (let i = 0; i < pos.count; i++) {
      a.fromBufferAttribute(pos, i);
      const p = shape.toBody(a);
      if (nor) {
        n.fromBufferAttribute(nor, i).normalize();
        t.set(Math.abs(n.x) < 0.8 ? 1 : 0, Math.abs(n.x) < 0.8 ? 0 : 1, 0).cross(n).normalize();
        b.crossVectors(n, t);
        const q = shape.toBody(u.copy(a).addScaledVector(t, step));
        const r = shape.toBody(v.copy(a).addScaledVector(b, step));
        u.set(q.x - p.x, q.y - p.y, q.z - p.z);
        v.set(r.x - p.x, r.y - p.y, r.z - p.z);
        u.cross(v).normalize();
        if (u.lengthSq() > 0.5) nor.setXYZ(i, u.x, u.y, u.z);
      }
      pos.setXYZ(i, p.x, p.y, p.z);
    }
    pos.needsUpdate = true;
    if (nor) nor.needsUpdate = true;
    geometry.computeBoundingBox();
    geometry.computeBoundingSphere();
  }
}

function escapeHtml(s: string) {
  return s.replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]!);
}
