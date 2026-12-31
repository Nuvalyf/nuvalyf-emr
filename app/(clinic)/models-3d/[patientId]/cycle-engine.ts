// Gives the menstrual cycle model (cycle-model/) the same tools, layers,
// sections, markers and findings as the shared viewer gives the other organs.
import type { OrganProfile } from "@/features/models3d/organ-profiles";
import { CYCLE_DAYS, cycleStructure, phaseOf } from "@/features/models3d/specialty-profiles";
import { escapeHtml, formatMm, type AnatomyEngine, type Axis, type EngineCallbacks, type EngineMarker, type EngineState, type PickHit, type SectionState, type Tool, type Vec3, type ViewPreset } from "./anatomy-engine";
import { mountCycle, type CycleOrgan } from "./cycle-model/model";

const SIDE = { L: "Left", R: "Right", M: "Midline" } as const;
const VIEW = { front: "Anterior", back: "Posterior", left: "Left", right: "Right", top: "Superior" } as const;
const LAYER: Record<string, CycleOrgan[]> = { uterus: ["uterus"], ovary: ["ovL", "ovR"], tube: ["tubes"], ligament: ["ligs"], vagina: ["vagina"], bone: ["pelvis"] };
const AXES: Axis[] = ["x", "y", "z"];
const scaled = (v: Vec3, k: number): Vec3 => ({ x: v.x * k, y: v.y * k, z: v.z * k });

type Marker = { m: EngineMarker; label: HTMLDivElement; dot: HTMLDivElement; at: { x: number; y: number } | null };

/** What the workspace asks of a viewer. */
export type ChartEngine = Pick<
  AnatomyEngine,
  | "load" | "dispose" | "setTool" | "reset" | "view" | "customView" | "setAutoRotate" | "setMarkers" | "focusPoint" | "snapshot" | "setOpacity" | "setPreset" | "setVariant"
  | "setLayer" | "setRegion" | "setAllRegions" | "setSide" | "setPartVisible" | "setAllParts" | "changeParts" | "isolatePart"
  | "setSection" | "centreSection" | "resetSections" | "setShowPlanes" | "selectPart" | "framePart" | "setPartMarks"
>;

export class CycleEngine implements ChartEngine {
  private model: ReturnType<typeof mountCycle> | null = null;
  private state: EngineState;
  private markers: Marker[] = [];
  private down: { x: number; y: number; b: number } | null = null;
  private lastMove = 0;

  constructor(
    private profile: OrganProfile,
    private stage: HTMLDivElement,
    private canvas: HTMLCanvasElement,
    private tip: HTMLDivElement,
    private labels: HTMLDivElement,
    private cb: EngineCallbacks,
  ) {
    this.state = this.initial();
  }

  /** As the model opens: everything shown, whole, on the chosen phase. */
  private initial(): EngineState {
    const range = this.model?.ranges() ?? [100, 100, 100];
    const section = (i: number, on: boolean): SectionState => ({ on, v: 0, flip: false, min: -range[i], max: range[i] });
    return {
      tool: this.state?.tool ?? "rotate",
      preset: null,
      layer: Object.fromEntries(this.profile.layers.map((l) => [l.key, l.def])),
      region: {},
      side: { L: true, R: true },
      hiddenParts: {},
      customView: null,
      variant: this.state?.variant ?? this.profile.variants!.options[0].key,
      opacity: 100,
      sections: { x: section(0, false), y: section(1, false), z: section(2, false) },
      showPlanes: false,
      autoRotate: false,
    };
  }

  load(url: string) {
    this.cb.onProgress("Downloading anatomy model…", 0);
    this.model = mountCycle(this.canvas, this.stage, {
      url,
      onProgress: (f) => this.cb.onProgress(f < 0.85 ? "Downloading anatomy model…" : "Preparing anatomy…", f),
      onReady: () => {
        this.canvas.addEventListener("pointermove", this.onMove);
        this.canvas.addEventListener("pointerleave", this.onLeave);
        this.canvas.addEventListener("pointerdown", this.onDown);
        this.canvas.addEventListener("pointerup", this.onUp);
        this.state = this.initial();
        this.cut(false);
        this.setTool("rotate");
        this.cb.onReady();
      },
      onError: this.cb.onError,
      onFrame: () => this.placeMarkers(),
    });
  }

  private emit() {
    this.cb.onState(structuredClone(this.state));
  }

  setTool(tool: Tool) {
    this.state.tool = tool;
    this.model?.pan(tool === "pan");
    this.canvas.style.cursor = this.cursor();
    this.emit();
  }

  private cursor() {
    return this.state.tool === "select" ? "crosshair" : this.state.tool === "pan" ? "move" : "grab";
  }

  reset() {
    this.state = this.initial();
    this.model?.rotate(false);
    this.show();
    this.model?.set({ boneA: 1 });
    this.cut(false);
    this.model?.view("Anterior");
  }

  view(v: ViewPreset) {
    if (v in VIEW) this.model?.view(VIEW[v as keyof typeof VIEW]);
  }

  setAutoRotate(on: boolean) {
    this.state.autoRotate = on;
    this.model?.rotate(on);
    this.model?.redraw();
    this.emit();
  }

  setOpacity(pct: number) {
    this.state.opacity = pct;
    this.model?.set({ boneA: pct / 100 });
    this.emit();
  }

  /** The phase of the cycle, as a typical day of it. */
  setVariant(key: string) {
    if (!(key in CYCLE_DAYS)) return;
    this.state.variant = key;
    this.model?.set({ day: CYCLE_DAYS[key] });
    this.emit();
  }

  /* ---- layers */

  setLayer(key: string, on: boolean) {
    this.state.layer[key] = on;
    this.show();
    this.emit();
  }

  private show() {
    this.model?.set({ vis: Object.fromEntries(Object.entries(LAYER).flatMap(([k, organs]) => organs.map((o) => [o, this.state.layer[k]]))) });
  }

  /* ---- sections */

  setSection(a: Axis, patch: Partial<Pick<SectionState, "on" | "v" | "flip">>) {
    Object.assign(this.state.sections[a], patch);
    this.cut(true);
  }

  centreSection(a: Axis) {
    this.setSection(a, { v: 0 });
  }

  resetSections() {
    for (const a of AXES) Object.assign(this.state.sections[a], { on: false, v: 0, flip: false });
    this.cut(false);
  }

  private cut(pelvis: boolean) {
    this.model?.set({ cutB: pelvis, cuts: AXES.map((a) => ({ on: this.state.sections[a].on, o: this.state.sections[a].v, f: this.state.sections[a].flip ? -1 : 1 })) });
    this.emit();
  }

  /* ---- findings */

  private hit(e: PointerEvent): PickHit | null {
    const spot = this.model?.pick(e);
    if (!spot) return null;
    const part = this.profile.classify(spot.organ, { structure: cycleStructure(spot.key), side: spot.side, variant: this.state.variant });
    if (!part) return null;
    return {
      meshName: spot.organ,
      label: part.label,
      structure: part.structure,
      side: SIDE[spot.side],
      region: "",
      regionKey: "",
      tissue: this.profile.layers.find((l) => l.key === part.layer)!.label,
      tissueKey: part.layer,
      partKey: part.partKey,
      onCutSurface: spot.cut,
      position: scaled(spot.mm, 1 / this.profile.mmPerUnit),
      normal: spot.normal,
      mm: spot.mm,
    };
  }

  setMarkers(list: EngineMarker[]) {
    for (const { label, dot } of this.markers) {
      label.remove();
      dot.remove();
    }
    this.markers = list.map((m) => {
      const color = `#${m.color.toString(16).padStart(6, "0")}`;
      const dot = document.createElement("div");
      dot.style.cssText = `position:absolute;display:none;width:10px;height:10px;margin:-5px 0 0 -5px;border-radius:50%;border:1.5px solid #fff;background:${color};box-shadow:0 0 0 ${m.selected ? "4px rgba(255,255,255,.4)" : "0"}, 0 1px 4px rgba(0,0,0,.6)`;
      const label = document.createElement("div");
      label.className = "msk-label";
      label.textContent = m.no;
      label.style.background = color;
      label.style.color = m.color === 0xffd400 || m.color === 0xf59e0b ? "#111" : "#fff";
      label.style.display = "none";
      if (m.selected) label.dataset.selected = "true";
      this.labels.append(dot, label);
      return { m, label, dot, at: null };
    });
    this.placeMarkers();
  }

  private placeMarkers() {
    for (const q of this.markers) {
      const phase = phaseOf(q.m.partKey);
      q.at = phase && phase !== this.state.variant ? null : this.model?.project(q.m.meshName ?? "uterus", scaled(q.m.position, this.profile.mmPerUnit), q.m.normal) ?? null;
      for (const el of [q.dot, q.label]) {
        el.style.display = q.at ? "block" : "none";
        if (q.at) {
          el.style.left = `${q.at.x}px`;
          el.style.top = `${q.at.y}px`;
        }
      }
    }
  }

  focusPoint(position: Vec3, normal: Vec3 | null, meshName: string | null) {
    const organ = meshName ?? "uterus";
    // A follicle or the lining is shown in the phase it was marked in.
    const phase = phaseOf(this.markers.find((q) => q.m.position.x === position.x && q.m.position.y === position.y && q.m.position.z === position.z)?.m.partKey);
    if (phase && phase !== this.state.variant) this.setVariant(phase);
    const layer = organ === "pelvis" ? "bone" : organ.startsWith("ov") ? "ovary" : organ.startsWith("tube") ? "tube" : organ;
    if (this.state.layer[layer] === false) this.setLayer(layer, true);
    this.model?.goTo(organ, scaled(position, this.profile.mmPerUnit), normal);
  }

  /** The current view with its numbered markers, for the PDF report. */
  snapshot(maxWidth = 1600): string {
    this.model?.draw();
    const scale = Math.min(1, maxWidth / this.canvas.width);
    const out = document.createElement("canvas");
    out.width = Math.round(this.canvas.width * scale);
    out.height = Math.round(this.canvas.height * scale);
    const g = out.getContext("2d")!;
    const bg = g.createRadialGradient(out.width / 2, out.height * 0.38, 0, out.width / 2, out.height * 0.38, Math.max(out.width, out.height) * 0.75);
    bg.addColorStop(0, "#2a3342");
    bg.addColorStop(0.55, "#141a24");
    bg.addColorStop(1, "#0a0d13");
    g.fillStyle = bg;
    g.fillRect(0, 0, out.width, out.height);
    g.drawImage(this.canvas, 0, 0, out.width, out.height);
    const k = out.width / this.stage.clientWidth;
    g.textAlign = "center";
    g.textBaseline = "middle";
    g.font = `700 ${11 * k}px system-ui, sans-serif`;
    g.lineWidth = 1.5 * k;
    g.strokeStyle = "#ffffff";
    for (const { m, label, at } of this.markers) {
      if (!at) continue;
      for (const [x, y, r] of [[at.x, at.y, 4.5], [at.x + 19, at.y - 15, 10]]) {
        g.beginPath();
        g.arc(x * k, y * k, r * k, 0, Math.PI * 2);
        g.fillStyle = label.style.background;
        g.fill();
        g.stroke();
      }
      g.fillStyle = label.style.color;
      g.fillText(m.no, (at.x + 19) * k, (at.y - 14.5) * k);
    }
    return out.toDataURL("image/jpeg", 0.9);
  }

  /* ---- pointer */

  private markerAt(e: PointerEvent): Marker | undefined {
    const r = this.stage.getBoundingClientRect();
    const [x, y] = [e.clientX - r.left, e.clientY - r.top];
    return this.markers.find(({ at }) => at && (Math.hypot(x - at.x, y - at.y) < 8 || Math.hypot(x - at.x - 19, y - at.y + 15) < 13));
  }

  private onMove = (e: PointerEvent) => {
    if (e.buttons) return this.onLeave();
    if (e.pointerType === "touch" || performance.now() - this.lastMove < 60) return;
    this.lastMove = performance.now();
    const marker = this.markerAt(e);
    if (marker) {
      this.model?.unmark();
      this.canvas.style.cursor = "pointer";
      return this.showTip(e, `<b>${marker.m.pending ? "New point (not saved)" : `Point ${escapeHtml(marker.m.no)}`}</b><span>Click to zoom in to this point</span>`);
    }
    this.canvas.style.cursor = this.cursor();
    const hit = this.hit(e);
    if (!hit) return this.onLeave();
    this.showTip(e, `<b>${escapeHtml(hit.label)}</b><span>${escapeHtml(hit.tissue)}${hit.onCutSurface ? " · cut surface" : ""}</span><span class="font-mono">${formatMm(hit.mm)}</span>`);
  };

  private showTip(e: PointerEvent, html: string) {
    this.tip.innerHTML = html;
    this.tip.style.display = "flex";
    const r = this.stage.getBoundingClientRect();
    let x = e.clientX - r.left + 14;
    let y = e.clientY - r.top + 14;
    if (x + this.tip.offsetWidth > r.width) x -= this.tip.offsetWidth + 28;
    if (y + this.tip.offsetHeight > r.height) y -= this.tip.offsetHeight + 28;
    this.tip.style.left = `${x}px`;
    this.tip.style.top = `${y}px`;
  }

  private onLeave = () => {
    this.tip.style.display = "none";
    this.model?.unmark();
  };

  private onDown = (e: PointerEvent) => {
    this.down = { x: e.clientX, y: e.clientY, b: e.button };
  };

  private onUp = (e: PointerEvent) => {
    const down = this.down;
    this.down = null;
    if (!down || down.b !== 0 || Math.hypot(e.clientX - down.x, e.clientY - down.y) > 5) return;
    const marker = this.markerAt(e);
    if (marker) return this.cb.onMarkerClick(marker.m.id);
    if (this.state.tool !== "select") return;
    const hit = this.hit(e);
    if (hit) this.cb.onPick(hit);
  };

  dispose() {
    this.setMarkers([]);
    this.canvas.removeEventListener("pointermove", this.onMove);
    this.canvas.removeEventListener("pointerleave", this.onLeave);
    this.canvas.removeEventListener("pointerdown", this.onDown);
    this.canvas.removeEventListener("pointerup", this.onUp);
    this.model?.dispose();
    this.model = null;
  }

  /* ---- not offered by this chart: it has no presets, regions or list of structures */
  customView() {}
  setPreset() {}
  setRegion() {}
  setAllRegions() {}
  setSide() {}
  setPartVisible() {}
  setAllParts() {}
  changeParts() {}
  isolatePart() {}
  setShowPlanes() {}
  selectPart() {}
  framePart() {}
  setPartMarks() {}
}
