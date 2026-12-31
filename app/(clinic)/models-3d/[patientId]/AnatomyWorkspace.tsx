"use client";

// The 3D chart for one patient and one organ model: the anatomy viewer with
// its tools, and the findings panel. The same workspace serves every organ
// (musculoskeletal, heart, ENT, ...) so the controls are identical
// everywhere; the organ's profile supplies its layers, regions and conditions. Saved findings live in the patient's points
// file through the models3d actions; clicking a finding (in the list or on
// the model) zooms the camera onto that exact point.
import { useCallback, useEffect, useMemo, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import {
  CheckCircle2,
  Contrast,
  Crosshair,
  Download,
  Eye,
  FileText,
  Focus,
  Hand,
  Layers,
  ListTree,
  Loader2,
  LocateFixed,
  MapPin,
  Move3d,
  RotateCcw,
  Rotate3d,
  Scissors,
  Search,
  Smile,
  Stethoscope,
  Trash2,
  X,
} from "lucide-react";
import { buttonClass } from "@/components/app/buttons";
import { ConfirmAction } from "@/components/app/dialogs";
import { StatusBadge, type BadgeTone } from "@/components/app/status-badge";
import { inputClass } from "@/components/app/styles";
import { cn } from "@/lib/utils";
import { ORGAN_CATALOG, type OrganKey } from "@/features/models3d/organ-catalog";
import { isShown, matchesSearch } from "@/features/models3d/layer-selection";
import { ORGAN_PROFILES, structureWithSide, sideText, type OrganProfile, type SideChoice } from "@/features/models3d/organ-profiles";
import { addModelPointAction, deleteModelPointAction, setModelPointStatusAction, updateModelPointAction } from "@/features/models3d/models3d.actions";
import type { PointAnatomy } from "@/features/models3d/point-rules";
import { DENTITIONS, dentalPartKey, dentitionWith, toothOfPart, type Dentition } from "@/features/models3d/dental-anatomy";
import { hasDentalData, toothStates, type DentalChart, type ToothState } from "@/features/models3d/dental-rules";
import { DentalPanel } from "./DentalPanels";
import type { ChartEngine } from "./cycle-engine";
import type { Axis, EngineMarker, EngineState, PickHit, Tool } from "./anatomy-engine";

export type AnatomyPoint = {
  id: string;
  meshName: string | null;
  condition: string;
  severity: "Low" | "Moderate" | "High";
  status: "Active" | "Resolved";
  position: { x: number; y: number; z: number };
  notes: string;
  anatomy: PointAnatomy | null;
  recordedByName: string;
  recordedAt: string;
  updatedAt: string | null;
};

type Severity = AnatomyPoint["severity"];
type Status = AnatomyPoint["status"];

type PanelKey = "findings" | "layers" | "sections" | "dental";

const SEVERITIES: Severity[] = ["Low", "Moderate", "High"];
const SEVERITY_TONE: Record<Severity, BadgeTone> = { Low: "info", Moderate: "warning", High: "danger" };
const SEVERITY_COLOUR: Record<Severity, number> = { Low: 0x0ea5e9, Moderate: 0xf59e0b, High: 0xdc2626 };
const SEVERITY_DOT: Record<Severity, string> = { Low: "bg-sky-500", Moderate: "bg-amber-500", High: "bg-red-600" };
const RESOLVED_COLOUR = 0x9ca3af;
const PENDING_COLOUR = 0xffd400;
const AXIS_INFO: Record<Axis, { name: string; dot: string }> = {
  x: { name: "Sagittal", dot: "bg-[#ff6b6b]" },
  z: { name: "Coronal", dot: "bg-[#7dffa0]" },
  y: { name: "Axial", dot: "bg-[#4dc8ff]" },
};

const pointNo = (id: string) => id.replace(/^P/, "");
const fmtMm = (c: { x: number; y: number; z: number }) => `x ${c.x.toFixed(1)} · y ${c.y.toFixed(1)} · z ${c.z.toFixed(1)} mm`;

export function AnatomyWorkspace({
  organKey,
  patientId,
  modelUrl,
  points,
  canWrite,
  patientSex,
  patientAge,
  dental,
}: {
  organKey: OrganKey;
  patientId: string;
  modelUrl: string;
  points: AnatomyPoint[];
  canWrite: boolean;
  /** Sex and age pick the model's variant when the chart opens (kidney: male / female, teeth: adult / mixed / primary). */
  patientSex: string;
  patientAge: number | null;
  /** The dental chart, on the dentistry model only. */
  dental: DentalChart | null;
}) {
  const router = useRouter();
  const [, startTransition] = useTransition();
  const stageRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const tipRef = useRef<HTMLDivElement>(null);
  const labelsRef = useRef<HTMLDivElement>(null);
  const engineRef = useRef<ChartEngine | null>(null);
  const profile = ORGAN_PROFILES[organKey];
  const organName = ORGAN_CATALOG[organKey].displayName;
  const listRef = useRef<HTMLDivElement>(null);

  const [load, setLoad] = useState<{ text: string; fraction: number; error?: string; missing?: boolean } | null>({ text: "Loading anatomy model…", fraction: 0 });
  const [engineState, setEngineState] = useState<EngineState | null>(null);
  const [tab, setTab] = useState<PanelKey>("findings");
  const [pending, setPending] = useState<PickHit | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [filter, setFilter] = useState<"all" | Status>("all");

  const ready = load === null;
  const [layerQuery, setLayerQuery] = useState("");
  const [tooth, setTooth] = useState<number | null>(null);
  const shown = useMemo(
    () => points.filter((p) => filter === "all" || p.status === filter),
    [points, filter],
  );
  const selected = points.find((p) => p.id === selectedId) ?? null;
  const activeCount = points.filter((p) => p.status === "Active").length;
  /** Findings per structure (part key), for the badges in the Structures list. */
  const countByPart = useMemo(() => {
    const m: Record<string, number> = {};
    for (const p of points) {
      const k = p.anatomy?.partKey;
      if (k) m[k] = (m[k] ?? 0) + 1;
    }
    return m;
  }, [points]);

  const pointsRef = useRef(points);
  useEffect(() => {
    pointsRef.current = points;
  }, [points]);

  const focus = useCallback((id: string) => {
    const engine = engineRef.current;
    if (id === "pending") return;
    const p = pointsRef.current.find((x) => x.id === id);
    if (!p || !engine) return;
    setSelectedId(id);
    setTab("findings");
    setTooth(toothOfPart(p.anatomy?.partKey));
    engine.focusPoint(p.position, p.anatomy?.normal ?? null, p.meshName);
    requestAnimationFrame(() => listRef.current?.querySelector(`[data-point="${id}"]`)?.scrollIntoView({ block: "nearest", behavior: "smooth" }));
  }, []);

  /** Selects a tooth; a finding selected on another tooth is let go. */
  const chooseTooth = useCallback((t: number | null) => {
    setTooth(t);
    setSelectedId((id) => (toothOfPart(pointsRef.current.find((p) => p.id === id)?.anatomy?.partKey) === t ? id : null));
  }, []);

  // Create the 3D engine once.
  useEffect(() => {
    let engine: ChartEngine | null = null;
    let cancelled = false;
    // The menstrual cycle model is drawn by its own code; the tools are the same.
    const viewer = ORGAN_PROFILES[organKey].viewer === "cycle" ? import("./cycle-engine").then((m) => m.CycleEngine) : import("./anatomy-engine").then((m) => m.AnatomyEngine);
    void viewer.then((Engine) => {
      if (cancelled || !stageRef.current || !canvasRef.current || !tipRef.current || !labelsRef.current) return;
      engine = new Engine(ORGAN_PROFILES[organKey], stageRef.current, canvasRef.current, tipRef.current, labelsRef.current, {
        onProgress: (text, fraction) => setLoad({ text, fraction }),
        onReady: () => {
          const variants = ORGAN_PROFILES[organKey].variants;
          if (variants) engine?.setVariant(variants.forSex(patientSex, patientAge));
          setLoad(null);
        },
        onError: (message) =>
          setLoad(
            message === "missing"
              ? { text: `The ${ORGAN_CATALOG[organKey].displayName} model has not been added yet.`, fraction: 0, error: "Saved findings are still listed on the right. Marking opens once the model file is installed.", missing: true }
              : { text: "The anatomy model could not be loaded.", fraction: 0, error: message },
          ),
        onState: setEngineState,
        onPick: (hit) => {
          setPending(hit);
          setSelectedId(null);
          setTab("findings");
          setTooth(toothOfPart(hit.partKey));
        },
        onPartClick: (partKey) => chooseTooth(toothOfPart(partKey)),
        onMarkerClick: (id) => focus(id),
        onNotice: (text) => toast.info(text.charAt(0).toUpperCase() + text.slice(1)),
      });
      engineRef.current = engine;
      engine.load(modelUrl, "/3d-models/draco/");
    });
    return () => {
      cancelled = true;
      engineRef.current?.dispose();
      engineRef.current = null;
    };
  }, [organKey, modelUrl, focus]); // eslint-disable-line react-hooks/exhaustive-deps

  // Push markers to the scene whenever the findings or the selection change.
  useEffect(() => {
    const engine = engineRef.current;
    if (!engine) return;
    const list: EngineMarker[] = shown.map((p) => ({
      id: p.id,
      no: pointNo(p.id),
      position: p.position,
      normal: p.anatomy?.normal ?? null,
      color: p.status === "Resolved" ? RESOLVED_COLOUR : SEVERITY_COLOUR[p.severity],
      selected: p.id === selectedId,
      partKey: p.anatomy?.partKey ?? null,
      meshName: p.meshName,
    }));
    if (pending) list.push({ id: "pending", no: "+", position: pending.position, normal: pending.normal, color: PENDING_COLOUR, selected: true, pending: true, meshName: pending.meshName });
    engine.setMarkers(list);
  }, [shown, selectedId, pending, engineState === null]); // eslint-disable-line react-hooks/exhaustive-deps

  const st = engineState;

  /* ---- dental chart */
  const chart = dental;
  const dentition = (st?.variant ?? "adult") as Dentition;
  const teeth = useMemo(() => (chart ? toothStates(chart, points) : null), [chart, points]);

  // Missing teeth, and implants planned or in place, are drawn on the model.
  useEffect(() => {
    if (!teeth) return;
    const parts = (test: (s: ToothState) => boolean) => Object.entries(teeth).flatMap(([t, s]) => (test(s) ? DENTITIONS.map((d) => dentalPartKey(d, Number(t))) : []));
    engineRef.current?.setPartMarks({
      absent: parts((s) => s.implant === "planned" || (s.missing && !s.implant)),
      replaced: parts((s) => s.implant === "placed"),
      requested: parts((s) => s.implant !== null),
    });
  }, [teeth, engineState === null]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (chart) engineRef.current?.selectPart(tooth ? dentalPartKey(dentition, tooth) : null);
  }, [chart, tooth, dentition]);

  /** From the tooth chart and the lists: select the tooth and turn the model to it. */
  const goToTooth = (t: number) => {
    chooseTooth(t);
    engineRef.current?.framePart(dentalPartKey(dentitionWith(t, dentition), t));
  };

  /** What a searchable Layers tab lists. A structure is also found by the name of its layer. */
  const searching = !!profile.layerSearch && layerQuery.trim() !== "";
  const layerName = Object.fromEntries(profile.layers.map((l) => [l.key, l.label]));
  const foundLayers = profile.layers.filter((l) => !searching || matchesSearch(layerQuery.trim(), l.label));
  const foundItems = (profile.structures?.items ?? []).filter((i) => !searching || matchesSearch(layerQuery.trim(), i.label, layerName[i.group] ?? ""));
  const foundKeys = searching ? foundItems.map((i) => i.key) : undefined;

  function setAllParts(on: boolean) {
    if (profile.layerSearch) engineRef.current?.changeParts(on ? "show" : "hide", foundKeys);
    else engineRef.current?.setAllParts(on);
  }

  function setPartVisible(key: string, on: boolean) {
    if (profile.layerSearch) engineRef.current?.changeParts(on ? "show" : "hide", [key]);
    else engineRef.current?.setPartVisible(key, on);
  }

  function setTool(t: Tool) {
    engineRef.current?.setTool(t);
    if (t !== "select") setPending(null);
  }

  const [pdfBusy, setPdfBusy] = useState(false);
  /** Downloads the findings report with a picture of the current 3D view. */
  async function downloadPdf() {
    setPdfBusy(true);
    try {
      let image: string | undefined;
      try {
        image = ready ? engineRef.current?.snapshot() : undefined;
      } catch {
        image = undefined;
      }
      const res = await fetch(`/models-3d/${patientId}/pdf`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ organ: organKey, image }),
      });
      if (!res.ok) throw new Error(await res.text());
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const name = /filename="([^"]+)"/.exec(res.headers.get("Content-Disposition") ?? "")?.[1] ?? "3d-findings.pdf";
      const a = document.createElement("a");
      a.href = url;
      a.download = name;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.open(url, "_blank", "noopener");
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
      toast.success("PDF report ready");
    } catch (error) {
      toast.error(error instanceof Error && error.message ? error.message : "The PDF could not be made.");
    } finally {
      setPdfBusy(false);
    }
  }

  async function toggleStatus(point: AnatomyPoint) {
    const result = await setModelPointStatusAction({ patientId, pointId: point.id, status: point.status === "Active" ? "Resolved" : "Active" });
    if (!result.ok) return toast.error(result.error);
    toast.success(point.status === "Active" ? `Point ${pointNo(point.id)} marked resolved` : `Point ${pointNo(point.id)} reopened`);
    startTransition(() => router.refresh());
  }

  return (
    <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_400px]">
      {/* ------------------------------------------------ viewer */}
      <div
        ref={stageRef}
        className="relative h-[calc(100vh-14rem)] min-h-[560px] overflow-hidden rounded-2xl border border-zinc-800 shadow-xl"
        style={{ background: "radial-gradient(ellipse at 50% 38%, #2a3342 0%, #141a24 55%, #0a0d13 100%)" }}
      >
        <canvas ref={canvasRef} tabIndex={0} className="absolute inset-0 block h-full w-full outline-none" />
        <div ref={labelsRef} className="pointer-events-none absolute inset-0 overflow-hidden" />
        <div
          ref={tipRef}
          className="pointer-events-none absolute z-20 hidden max-w-[300px] flex-col gap-0.5 rounded-lg border border-white/15 bg-zinc-950/90 px-3 py-2 text-xs text-zinc-300 shadow-lg [&_b]:text-[13px] [&_b]:font-semibold [&_b]:text-white"
        />

        {/* tools */}
        <div className="absolute left-3 top-3 z-10 flex flex-wrap gap-2">
          <Segmented>
            <ToolButton active={st?.tool === "rotate"} onClick={() => setTool("rotate")} icon={Rotate3d} label="Rotate" title="Left-drag rotates, right-drag pans, scroll zooms" />
            <ToolButton active={st?.tool === "pan"} onClick={() => setTool("pan")} icon={Hand} label="Pan" title="Left-drag moves the model" />
            {canWrite && (
              <ToolButton active={st?.tool === "select"} onClick={() => setTool("select")} icon={Crosshair} label="Mark" title="Click the exact problem site to mark it" accent />
            )}
          </Segmented>
          <OverlayButton onClick={() => { engineRef.current?.reset(); setPending(null); }} title="Reset view, layers and sections (findings are kept)">
            <RotateCcw className="h-3.5 w-3.5" /> Reset
          </OverlayButton>
        </div>

        {/* One row, so a chart with both keeps them side by side. */}
        <div className="absolute right-3 top-3 z-10 flex gap-2">
          {profile.variants && (
            <div title={profile.variants.chosenFrom === null ? `${profile.variants.title}: choose what the model shows` : `${profile.variants.title}: set from the patient's ${profile.variants.chosenFrom ?? "sex"}, change if needed`}>
              <Segmented>
                {profile.variants.options.map((o) => (
                  <ToolButton key={o.key} active={st?.variant === o.key} onClick={() => engineRef.current?.setVariant(o.key)} label={o.label} />
                ))}
              </Segmented>
            </div>
          )}
          {profile.presets.length > 0 && (
            <Segmented>
              {profile.presets.map((p) => (
                <ToolButton key={p.key} active={st?.preset === p.key} onClick={() => engineRef.current?.setPreset(p.key)} label={p.label} />
              ))}
            </Segmented>
          )}
        </div>
        {profile.opacity && (
          <label
            className={cn("absolute right-3 z-10 hidden items-center gap-2 rounded-xl border border-white/15 bg-zinc-900/80 px-3 py-1.5 text-xs font-medium text-zinc-200 backdrop-blur sm:flex", profile.presets.length || profile.variants ? "top-14" : "top-3")}
            title={`Lower to see inside ${profile.subject}`}
          >
            {profile.opacity.label}
            <input type="range" min={profile.opacity.min ?? 10} max={100} value={st?.opacity ?? profile.opacity.initial ?? 100} disabled={!st} onChange={(e) => engineRef.current?.setOpacity(+e.target.value)} className="w-24 accent-teal-500" />
            <span className="w-8 text-right font-mono text-[11px] text-zinc-400">{st?.opacity ?? profile.opacity.initial ?? 100}%</span>
          </label>
        )}

        <div className="absolute bottom-3 left-3 z-10 flex max-w-[calc(100%-1.5rem)] flex-wrap items-center gap-1.5 lg:max-w-[calc(100%-17rem)]">
          {profile.customViews?.map((v) => (
            <button
              key={v.key}
              type="button"
              title={v.title}
              onClick={() => engineRef.current?.customView(v.key)}
              className={cn(
                "inline-flex h-7 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-semibold backdrop-blur",
                st?.customView === v.key ? "border-teal-400 bg-teal-600 text-white" : "border-teal-500/40 bg-teal-950/70 text-teal-100 hover:bg-teal-900",
              )}
            >
              <Focus className="h-3 w-3" /> {v.label}
            </button>
          ))}
          {profile.customViews?.length ? <span className="mx-0.5 h-5 w-px bg-white/20" aria-hidden /> : null}
          {profile.views.map((v) => (
            <OverlayButton key={v.key} small onClick={() => engineRef.current?.view(v.key)}>
              {v.label}
            </OverlayButton>
          ))}
          <label className="inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-lg border border-white/15 bg-zinc-900/75 px-2.5 text-xs font-medium text-zinc-200 backdrop-blur">
            <input type="checkbox" checked={!!st?.autoRotate} onChange={(e) => engineRef.current?.setAutoRotate(e.target.checked)} className="accent-teal-500" /> Auto-rotate
          </label>
        </div>

        {/* The dental model is pale and reaches behind this text when zoomed in. */}
        <div className={cn("pointer-events-none absolute bottom-3 right-3 z-10 hidden max-w-[16rem] text-right text-[11px] leading-4 text-zinc-400 lg:block", chart && "rounded-lg bg-zinc-950/70 px-2 py-1 text-zinc-300")}>
          Coordinates in mm · origin: {profile.coordinateNote}
          <br />
          +X patient left · +Y superior · +Z anterior
          {profile.credit && (
            <>
              <br />
              <span className={chart ? "text-zinc-400" : "text-zinc-600"}>{profile.credit}</span>
            </>
          )}
        </div>

        {st?.tool === "select" && ready && (
          <div className={cn("pointer-events-none absolute left-1/2 z-10 -translate-x-1/2 rounded-full bg-amber-400 px-4 py-1.5 text-xs font-semibold text-zinc-950 shadow-lg", profile.opacity && (profile.presets.length || profile.variants) ? "top-28" : "top-16")}>
            Marking: click the exact problem site · right-drag to rotate
          </div>
        )}

        {load && (
          <div className="absolute inset-0 z-30 flex flex-col items-center justify-center gap-3 bg-zinc-950/90 text-sm text-zinc-200">
            {load.error ? (
              <>
                {load.missing && <MapPin className="h-6 w-6 text-zinc-500" />}
                <p className="font-semibold">{load.text}</p>
                <p className="max-w-md text-center text-xs text-zinc-400">{load.error}</p>
              </>
            ) : (
              <>
                <Loader2 className="h-6 w-6 animate-spin text-teal-400" />
                <p>{load.text}</p>
                <div className="h-1.5 w-72 overflow-hidden rounded-full bg-zinc-800">
                  <div className="h-full rounded-full bg-teal-500 transition-[width] duration-200" style={{ width: `${Math.round(load.fraction * 100)}%` }} />
                </div>
              </>
            )}
          </div>
        )}
      </div>

      {/* ------------------------------------------------ side panel */}
      <div className="flex min-h-0 flex-col rounded-2xl border border-zinc-200 bg-white shadow-sm dark:border-zinc-800 dark:bg-zinc-900 xl:h-[calc(100vh-14rem)] xl:min-h-[560px]">
        <div className="flex gap-1 border-b border-zinc-100 p-2 dark:border-zinc-800">
          <PanelTab fit={!!chart} active={tab === "findings"} onClick={() => setTab("findings")} icon={Stethoscope} label="Findings" badge={activeCount || undefined} />
          <PanelTab fit={!!chart} active={tab === "layers"} onClick={() => setTab("layers")} icon={Layers} label="Layers" />
          <PanelTab fit={!!chart} active={tab === "sections"} onClick={() => setTab("sections")} icon={Scissors} label="Sections" badge={st ? (["x", "y", "z"] as Axis[]).filter((a) => st.sections[a].on).length || undefined : undefined} />
          {chart && <PanelTab fit={!!chart} active={tab === "dental"} onClick={() => setTab("dental")} icon={Smile} label="Dental" alert={chart.alerts.length > 0 || !!chart.alertNotes} />}
        </div>

        <div ref={listRef} className="min-h-0 flex-1 overflow-y-auto p-4">
          {chart && teeth && tab === "dental" && (
            <DentalPanel patientId={patientId} chart={chart} canWrite={canWrite} tooth={tooth} onTooth={goToTooth} dentition={dentition} states={teeth} />
          )}
          {tab === "findings" && (
            <div className="space-y-4">
              {canWrite && !pending && (
                st?.tool === "select" ? (
                  <div className="flex items-start gap-3 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
                    <Crosshair className="mt-0.5 h-4 w-4 shrink-0" />
                    <span className="flex-1">Click the exact problem site on the model. Hover first to check the structure name.</span>
                    <button type="button" onClick={() => setTool("rotate")} className="text-xs font-semibold underline">
                      Stop
                    </button>
                  </div>
                ) : (
                  <button type="button" disabled={!ready} onClick={() => setTool("select")} className={buttonClass("primary", "md", "w-full")} title={ready ? undefined : "Available once the model has loaded"}>
                    <Crosshair className="h-4 w-4" /> Mark a new finding
                  </button>
                )
              )}

              {pending && canWrite && (
                <NewFindingCard
                  key={`${pending.position.x}-${pending.position.y}-${pending.position.z}`}
                  hit={pending}
                  profile={profile}
                  patientId={patientId}
                  onCancel={() => setPending(null)}
                  onSaved={(id) => {
                    setPending(null);
                    setSelectedId(id);
                    startTransition(() => router.refresh());
                  }}
                />
              )}

              <div>
                <div className="mb-2 flex items-center justify-between gap-2">
                  <p className="text-xs font-semibold uppercase tracking-wider text-zinc-500">
                    {organName} findings · {points.length}
                  </p>
                  <div className="flex gap-0.5">
                    {(["all", "Active", "Resolved"] as const).map((f) => (
                      <button
                        key={f}
                        type="button"
                        onClick={() => setFilter(f)}
                        className={cn("rounded-md px-2 py-1 text-xs font-medium", filter === f ? "bg-(--accent-soft) text-(--accent-text)" : "text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-800")}
                      >
                        {f === "all" ? "All" : f}
                      </button>
                    ))}
                  </div>
                </div>

                {shown.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-zinc-200 px-4 py-8 text-center text-sm text-zinc-500 dark:border-zinc-700">
                    {points.length === 0 ? "No findings marked on this patient yet." : "No findings match this filter."}
                  </div>
                ) : (
                  <ul className="space-y-2">
                    {shown.map((p) => (
                      <li key={p.id} data-point={p.id}>
                        <FindingCard
                          point={p}
                          profile={profile}
                          selected={p.id === selectedId}
                          canWrite={canWrite}
                          patientId={patientId}
                          onFocus={() => focus(p.id)}
                          onClose={() => setSelectedId(null)}
                          onToggleStatus={() => toggleStatus(p)}
                          onDeleted={() => setSelectedId(null)}
                        />
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-zinc-100 pt-3 text-xs text-zinc-500 dark:border-zinc-800">
                <Legend colour="bg-sky-500" label="Low" />
                <Legend colour="bg-amber-500" label="Moderate" />
                <Legend colour="bg-red-600" label="High" />
                <Legend colour="bg-zinc-400" label="Resolved" />
                <Legend colour="bg-yellow-400" label="Unsaved" />
              </div>
              <div className="grid grid-cols-[1fr_auto] gap-2">
                <button type="button" disabled={(!ready && !load?.missing) || pdfBusy || (points.length === 0 && !hasDentalData(chart))} onClick={downloadPdf} className={buttonClass("primary", "md")} title="PDF on the clinic letterhead with a picture of the current 3D view and every finding">
                  {pdfBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <FileText className="h-4 w-4" />} Download PDF report
                </button>
                <a href={`/models-3d/${patientId}/json`} className={buttonClass("secondary", "md")} title="Raw data (JSON)">
                  <Download className="h-4 w-4" /> JSON
                </a>
              </div>
              {points.length > 0 && <p className="-mt-2 text-xs text-zinc-400">The PDF includes the 3D view exactly as it is on screen now: turn and zoom first if needed.</p>}
              {selected === null && points.length > 0 && <p className="text-xs text-zinc-400">Tip: click a finding here or its numbered marker on the model to zoom in to it.</p>}
            </div>
          )}

          {tab === "layers" && st && (
            <div className="space-y-6">
              {profile.layerSearch && <div className="sticky -top-4 z-10 -mx-4 -mt-4 border-b border-zinc-100 bg-white px-4 py-3 dark:border-zinc-800 dark:bg-zinc-900">
                <div className="flex items-center gap-2">
                  <div className="relative min-w-0 flex-1">
                    <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-400" />
                    <input
                      type="text"
                      value={layerQuery}
                      onChange={(e) => setLayerQuery(e.target.value)}
                      onKeyDown={(e) => e.key === "Escape" && setLayerQuery("")}
                      placeholder="Search structures…"
                      aria-label="Search layers and structures"
                      autoComplete="off"
                      className={cn(inputClass, "h-10 pl-9 pr-9")}
                    />
                    {layerQuery && (
                      <button type="button" onClick={() => setLayerQuery("")} aria-label="Clear search" className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded-md p-1.5 text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200">
                        <X className="h-4 w-4" />
                      </button>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => engineRef.current?.changeParts("invert", foundKeys)}
                    disabled={foundItems.length === 0}
                    aria-label={searching ? "Invert the found items" : "Invert selection"}
                    title={searching ? "Invert the found items: hide the shown ones and show the hidden ones" : "Invert selection: hide what is shown and show what is hidden"}
                    className={buttonClass("secondary", "sm", "h-10 w-10 shrink-0 p-0")}
                  >
                    <Contrast className="h-4 w-4" />
                  </button>
                </div>
                {searching && (
                  <p role="status" className="mt-2 text-xs text-zinc-500">
                    {foundItems.length === 0 ? `Nothing found for “${layerQuery.trim()}”.` : `${foundItems.length} found. All, None and invert change only these.`}
                  </p>
                )}
              </div>}
              {foundLayers.length > 0 && <section>
                <SectionTitle icon={Eye}>{profile.layersTitle}</SectionTitle>
                <div className="space-y-1">
                  {foundLayers.map((l) => (
                    <CheckRow key={l.key} checked={st.layer[l.key] !== false} onChange={(v) => engineRef.current?.setLayer(l.key, v)}>
                      <span className="h-3 w-3 rounded-sm border border-black/10" style={{ background: l.color }} /> {l.label}
                    </CheckRow>
                  ))}
                </div>
                {profile.opacity && !searching && (
                  <div className="mt-3 flex items-center gap-3 text-sm">
                    <span className="w-28 shrink-0 text-zinc-600 dark:text-zinc-400">{profile.opacity.label}</span>
                    <input type="range" min={profile.opacity.min ?? 10} max={100} value={st.opacity} onChange={(e) => engineRef.current?.setOpacity(+e.target.value)} className="flex-1 accent-teal-600" />
                    <span className="w-10 text-right font-mono text-xs text-zinc-500">{st.opacity}%</span>
                  </div>
                )}
                {profile.opacity && !searching && <p className="mt-1 text-xs text-zinc-400">{profile.opacity.min === 0 ? "Below 60% you can mark structures inside. Raise it to 60% or more to mark the layer itself." : "Below 60% you can mark structures inside."}</p>}
              </section>}
              {!searching && (profile.regions.length > 0 || profile.sides) && (
                <section>
                  <SectionTitle icon={Move3d}>{profile.regions.length > 0 ? profile.regionsTitle : "Side"}</SectionTitle>
                  {profile.regions.length > 0 && (
                    <div className="grid grid-cols-2 gap-x-2 gap-y-1">
                      {profile.regions.map((r) => (
                        <CheckRow key={r.key} checked={st.region[r.key] !== false} onChange={(v) => engineRef.current?.setRegion(r.key, v)}>
                          {r.label}
                        </CheckRow>
                      ))}
                    </div>
                  )}
                  <div className="mt-3 flex flex-wrap items-center gap-2 text-sm">
                    {profile.sides && (
                      <>
                        <span className="text-zinc-500">Side</span>
                        <CheckRow inline checked={st.side.L} onChange={(v) => engineRef.current?.setSide("L", v)}>
                          Left
                        </CheckRow>
                        <CheckRow inline checked={st.side.R} onChange={(v) => engineRef.current?.setSide("R", v)}>
                          Right
                        </CheckRow>
                      </>
                    )}
                    {profile.regions.length > 0 && (
                      <span className="ml-auto flex gap-1">
                        <button type="button" onClick={() => engineRef.current?.setAllRegions(true)} className={buttonClass("secondary", "sm", "h-8")}>
                          All
                        </button>
                        <button type="button" onClick={() => engineRef.current?.setAllRegions(false)} className={buttonClass("secondary", "sm", "h-8")}>
                          None
                        </button>
                      </span>
                    )}
                  </div>
                </section>
              )}
              {profile.structures && foundItems.length > 0 && (
                <section>
                  <div className="mb-2 flex items-center justify-between gap-2">
                    <SectionTitle icon={ListTree}>{profile.structures.title}</SectionTitle>
                    <span className="-mt-2 flex gap-1">
                      <button type="button" onClick={() => setAllParts(true)} className={buttonClass("secondary", "sm", "h-7 px-2 text-xs")}>
                        All
                      </button>
                      <button type="button" onClick={() => setAllParts(false)} className={buttonClass("secondary", "sm", "h-7 px-2 text-xs")}>
                        None
                      </button>
                    </span>
                  </div>
                  <p className="mb-2 text-xs text-zinc-400">Tick to show or hide. Click a name to show only that structure and zoom to it.</p>
                  {profile.structures.groups.map((g) => {
                    const variantOff = profile.variants?.options.find((o) => o.key === st.variant)?.hideParts ?? [];
                    const items = foundItems.filter((i) => i.group === g.key && !variantOff.includes(i.key));
                    if (!items.length) return null;
                    return (
                      <div key={g.key} className="mb-3">
                        <p className="mb-1 px-2 text-[11px] font-semibold uppercase tracking-wider text-zinc-400">{g.label}</p>
                        {items.map((i) => (
                          <div key={i.key} className="flex items-center gap-2 rounded-lg px-2 py-1 text-sm hover:bg-zinc-50 dark:hover:bg-zinc-800">
                            <input
                              type="checkbox"
                              aria-label={`Show ${i.label}`}
                              checked={profile.layerSearch ? isShown(i, st) : !st.hiddenParts[i.key]}
                              onChange={(e) => setPartVisible(i.key, e.target.checked)}
                              className="h-4 w-4 accent-teal-600"
                            />
                            <span className="h-3 w-3 shrink-0 rounded-sm border border-black/10" style={{ background: i.color ?? profile.layers.find((l) => l.key === i.group)?.color ?? "#ccc" }} />
                            <button type="button" onClick={() => engineRef.current?.isolatePart(i.key)} className="min-w-0 flex-1 truncate text-left text-zinc-700 hover:text-(--accent-text) dark:text-zinc-300" title={`Show only ${i.label} and zoom to it`}>
                              {i.label}
                            </button>
                            {countByPart[i.key] ? (
                              <span className="rounded-full bg-amber-100 px-1.5 text-[11px] font-semibold text-amber-800 dark:bg-amber-950 dark:text-amber-300" title="Findings on this structure">
                                {countByPart[i.key]}
                              </span>
                            ) : null}
                          </div>
                        ))}
                      </div>
                    );
                  })}
                </section>
              )}
            </div>
          )}

          {tab === "sections" && st && (
            <div className="space-y-4">
              <p className="text-sm text-zinc-500">Cut through {profile.subject} to see deep structures. You can mark points on the cut surface.</p>
              {(["x", "z", "y"] as Axis[]).map((a) => {
                const s = st.sections[a];
                return (
                  <div key={a} className={cn("rounded-xl border p-3", s.on ? "border-(--accent-soft-border) bg-(--accent-soft)/30" : "border-zinc-200 dark:border-zinc-800")}>
                    <div className="flex items-center justify-between gap-2">
                      <label className="flex cursor-pointer items-center gap-2 text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                        <input type="checkbox" checked={s.on} onChange={(e) => engineRef.current?.setSection(a, { on: e.target.checked })} className="h-4 w-4 accent-teal-600" />
                        <span className={cn("h-2.5 w-2.5 rounded-full", AXIS_INFO[a].dot)} />
                        {AXIS_INFO[a].name}
                        <span className="font-normal text-zinc-500">({profile.sectionHints[a]})</span>
                      </label>
                      <span className="font-mono text-xs text-zinc-500">{s.on ? `${s.v} mm` : "off"}</span>
                    </div>
                    <input type="range" min={s.min} max={s.max} step={1} value={s.v} disabled={!s.on} onChange={(e) => engineRef.current?.setSection(a, { v: +e.target.value })} className="mt-3 w-full accent-teal-600 disabled:opacity-40" />
                    <div className="mt-2 flex gap-2">
                      <button type="button" disabled={!s.on} onClick={() => engineRef.current?.setSection(a, { flip: !s.flip })} className={buttonClass("secondary", "sm", "h-8")}>
                        Flip side
                      </button>
                      <button type="button" disabled={!s.on} onClick={() => engineRef.current?.centreSection(a)} className={buttonClass("secondary", "sm", "h-8")}>
                        Centre
                      </button>
                    </div>
                  </div>
                );
              })}
              <div className="flex items-center justify-between">
                {profile.viewer !== "cycle" ? (
                  <CheckRow inline checked={st.showPlanes} onChange={(v) => engineRef.current?.setShowPlanes(v)}>
                    Show cutting planes
                  </CheckRow>
                ) : <span />}
                <button type="button" onClick={() => engineRef.current?.resetSections()} className={buttonClass("secondary", "sm", "h-8")}>
                  Turn all off
                </button>
              </div>
            </div>
          )}
          {(tab === "layers" || tab === "sections") && !st && <p className="text-sm text-zinc-500">Available once the model has loaded.</p>}
        </div>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------ new finding */

function NewFindingCard({ hit, profile, patientId, onCancel, onSaved }: { hit: PickHit; profile: OrganProfile; patientId: string; onCancel: () => void; onSaved: (id: string) => void }) {
  const options = profile.conditions({ layer: hit.tissueKey, region: hit.regionKey, partKey: hit.partKey, structure: hit.structure });
  const sideOptions = profile.sideOptions?.({ side: hit.side === "Left" ? "L" : hit.side === "Right" ? "R" : "M", partKey: hit.partKey }) ?? null;
  const [side, setSide] = useState<SideChoice>(sideOptions?.[0] ?? hit.side);
  const [condition, setCondition] = useState("");
  const [custom, setCustom] = useState("");
  const [severity, setSeverity] = useState<Severity>("Moderate");
  const [notes, setNotes] = useState("");
  const [saving, setSaving] = useState(false);
  const isOther = condition === "__other";
  const finalCondition = isOther ? custom.trim() : condition;

  async function save() {
    if (!finalCondition) return toast.error("Choose the condition first.");
    setSaving(true);
    const anatomy: PointAnatomy = {
      structure: hit.structure,
      side,
      region: hit.region,
      regionKey: hit.regionKey,
      tissue: hit.tissue,
      tissueKey: hit.tissueKey,
      partKey: hit.partKey,
      onCutSurface: hit.onCutSurface,
      coordinatesMm: hit.mm,
      normal: hit.normal,
    };
    const result = await addModelPointAction({
      patientId,
      modelKey: profile.organKey,
      x: hit.position.x,
      y: hit.position.y,
      z: hit.position.z,
      meshName: hit.meshName,
      anatomy,
      condition: finalCondition,
      severity,
      status: "Active",
      notes,
    });
    setSaving(false);
    if (!result.ok) return toast.error(result.error);
    toast.success("Finding saved");
    onSaved(result.data.id);
  }

  return (
    <div className="overflow-hidden rounded-xl border-2 border-yellow-400 bg-yellow-50/60 shadow-sm dark:bg-yellow-950/20">
      <div className="flex items-start gap-3 bg-zinc-950 px-4 py-3 font-mono text-xs text-yellow-300">
        <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-yellow-400 font-sans text-xs font-bold text-zinc-950">+</span>
        <div className="min-w-0 flex-1">
          <p className="font-sans text-sm font-semibold text-white">{sideOptions ? structureWithSide(profile, hit.structure, side) : hit.label}</p>
          <p className="font-sans text-yellow-200/80">
            {[hit.region, hit.tissue].filter(Boolean).join(" · ")}
            {hit.onCutSurface && " · cut surface"}
          </p>
          <p className="mt-0.5">{fmtMm(hit.mm)}</p>
        </div>
        <button type="button" onClick={onCancel} aria-label="Discard" className="rounded-md p-1 text-zinc-400 hover:bg-white/10 hover:text-white">
          <X className="h-4 w-4" />
        </button>
      </div>
      <div className="space-y-3 p-4">
        <p className="text-xs text-zinc-500">Not saved yet. Click the model again to move the point.</p>
        {sideOptions && (
          <div className="space-y-1.5">
            <span className="text-xs font-semibold text-zinc-700 dark:text-zinc-300">Side</span>
            <div className="flex gap-1 rounded-xl bg-zinc-100 p-1 dark:bg-zinc-800">
              {sideOptions.map((o) => (
                <button
                  key={o}
                  type="button"
                  onClick={() => setSide(o)}
                  className={cn(
                    "flex-1 rounded-lg px-2 py-1.5 text-xs font-semibold transition-colors",
                    side === o ? "bg-white text-zinc-900 shadow-sm dark:bg-zinc-950 dark:text-zinc-100" : "text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200",
                  )}
                >
                  {sideText(profile, o) || o}
                </button>
              ))}
            </div>
          </div>
        )}
        <FieldLabel label="Condition">
          <select value={condition} onChange={(e) => setCondition(e.target.value)} className={cn(inputClass, "h-10")} autoFocus>
            <option value="">— Select condition —</option>
            {options.map((o) => (
              <option key={o} value={o}>
                {o}
              </option>
            ))}
            <option value="__other">Other (type below)…</option>
          </select>
        </FieldLabel>
        {isOther && <input value={custom} onChange={(e) => setCustom(e.target.value)} maxLength={200} placeholder="Type the condition" className={cn(inputClass, "h-10")} />}
        <FieldLabel label="Severity">
          <SeverityPicker value={severity} onChange={setSeverity} />
        </FieldLabel>
        <FieldLabel label="Notes (optional)">
          <textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} maxLength={2000} className={cn(inputClass, "py-2")} placeholder="Findings, laterality, plan…" />
        </FieldLabel>
        <div className="flex gap-2">
          <button type="button" disabled={saving || !finalCondition} onClick={save} className={buttonClass("primary", "md", "flex-1")}>
            {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <MapPin className="h-4 w-4" />} Save finding
          </button>
          <button type="button" onClick={onCancel} className={buttonClass("secondary", "md")}>
            Discard
          </button>
        </div>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------ saved finding */

function FindingCard({
  point,
  profile,
  selected,
  canWrite,
  patientId,
  onFocus,
  onClose,
  onToggleStatus,
  onDeleted,
}: {
  point: AnatomyPoint;
  profile: OrganProfile;
  selected: boolean;
  canWrite: boolean;
  patientId: string;
  onFocus: () => void;
  onClose: () => void;
  onToggleStatus: () => void;
  onDeleted: () => void;
}) {
  const a = point.anatomy;
  const resolved = point.status === "Resolved";
  return (
    <div
      className={cn(
        "rounded-xl border bg-white transition-shadow dark:bg-zinc-900",
        selected ? "border-(--accent-solid) shadow-md ring-2 ring-(--accent-soft)" : "border-zinc-200 hover:border-zinc-300 hover:shadow-sm dark:border-zinc-800",
        resolved && !selected && "opacity-75",
      )}
    >
      <button type="button" onClick={onFocus} className="flex w-full items-start gap-3 p-3 text-left" title="Zoom in to this point">
        <span
          className={cn("mt-0.5 flex h-6 min-w-6 shrink-0 items-center justify-center rounded-full px-1.5 text-xs font-bold", resolved ? "bg-zinc-400 text-white" : SEVERITY_DOT[point.severity], point.severity === "Moderate" && !resolved ? "text-zinc-950" : "text-white")}
        >
          {pointNo(point.id)}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-semibold text-zinc-900 dark:text-zinc-100">{point.condition}</span>
          <span className="block truncate text-xs text-zinc-500">
            {a ? [structureWithSide(profile, a.structure, a.side), a.region].filter(Boolean).join(" · ") : (point.meshName?.replace(/_/g, " ") ?? "Point")}
          </span>
          <span className="mt-1.5 flex flex-wrap gap-1.5">
            <StatusBadge tone={SEVERITY_TONE[point.severity]}>{point.severity}</StatusBadge>
            <StatusBadge tone={resolved ? "neutral" : "accent"}>{point.status}</StatusBadge>
            {a?.onCutSurface && <StatusBadge tone="neutral">Cut surface</StatusBadge>}
          </span>
        </span>
        <LocateFixed className={cn("mt-1 h-4 w-4 shrink-0", selected ? "text-(--accent-text)" : "text-zinc-400")} />
      </button>

      {selected && (
        <div className="space-y-3 border-t border-zinc-100 px-3 pb-3 pt-3 dark:border-zinc-800">
          <dl className="grid grid-cols-[84px_1fr] gap-x-2 gap-y-1 text-xs">
            {a && (
              <>
                <dt className="text-zinc-500">Layer</dt>
                <dd className="text-zinc-800 dark:text-zinc-200">{a.tissue}</dd>
                <dt className="text-zinc-500">Position</dt>
                <dd className="font-mono text-zinc-800 dark:text-zinc-200">{fmtMm(a.coordinatesMm)}</dd>
              </>
            )}
            <dt className="text-zinc-500">Recorded</dt>
            <dd className="text-zinc-800 dark:text-zinc-200">
              {point.recordedByName} · {new Date(point.recordedAt).toLocaleString()}
            </dd>
          </dl>
          {canWrite ? (
            <EditFinding key={`${point.id}-${point.updatedAt ?? ""}`} point={point} profile={profile} patientId={patientId} />
          ) : (
            point.notes && <p className="whitespace-pre-wrap text-sm text-zinc-700 dark:text-zinc-300">{point.notes}</p>
          )}
          <div className="flex flex-wrap gap-2">
            {canWrite && (
              <button type="button" onClick={onToggleStatus} className={buttonClass("secondary", "sm", "h-8")}>
                {resolved ? <RotateCcw className="h-3.5 w-3.5" /> : <CheckCircle2 className="h-3.5 w-3.5" />} {resolved ? "Reopen" : "Mark resolved"}
              </button>
            )}
            {canWrite && (
              <ConfirmAction
                action={deleteModelPointAction}
                input={{ patientId, pointId: point.id }}
                trigger={
                  <>
                    <Trash2 className="h-3.5 w-3.5" /> Delete
                  </>
                }
                title={`Delete finding ${pointNo(point.id)}?`}
                description="The point is removed from this patient's file. Mark it resolved instead to keep its history."
                confirmLabel="Delete finding"
                successMessage="Finding deleted"
                onSuccess={onDeleted}
                destructive
              />
            )}
            <button type="button" onClick={onClose} className={buttonClass("ghost", "sm", "ml-auto h-8")}>
              Close
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

function EditFinding({ point, profile, patientId }: { point: AnatomyPoint; profile: OrganProfile; patientId: string }) {
  const router = useRouter();
  const a = point.anatomy;
  const options = a ? profile.conditions({ layer: a.tissueKey, region: a.regionKey, partKey: a.partKey ?? "", structure: a.structure }) : [];
  const inList = options.includes(point.condition);
  const [condition, setCondition] = useState(inList ? point.condition : "__other");
  const [custom, setCustom] = useState(inList ? "" : point.condition);
  const [severity, setSeverity] = useState<Severity>(point.severity);
  const [notes, setNotes] = useState(point.notes);
  const [saving, setSaving] = useState(false);
  const finalCondition = condition === "__other" ? custom.trim() : condition;
  const dirty = finalCondition !== point.condition || severity !== point.severity || notes !== point.notes;

  async function save() {
    if (!finalCondition) return toast.error("Choose the condition first.");
    setSaving(true);
    const result = await updateModelPointAction({ patientId, pointId: point.id, condition: finalCondition, severity, status: point.status, notes });
    setSaving(false);
    if (!result.ok) return toast.error(result.error);
    toast.success("Finding updated");
    router.refresh();
  }

  return (
    <div className="space-y-2.5">
      {options.length > 0 && (
        <select value={condition} onChange={(e) => setCondition(e.target.value)} className={cn(inputClass, "h-9")}>
          {options.map((o) => (
            <option key={o} value={o}>
              {o}
            </option>
          ))}
          <option value="__other">Other (type below)…</option>
        </select>
      )}
      {condition === "__other" && <input value={custom} onChange={(e) => setCustom(e.target.value)} maxLength={200} placeholder="Condition" className={cn(inputClass, "h-9")} />}
      <SeverityPicker value={severity} onChange={setSeverity} />
      <textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} maxLength={2000} placeholder="Notes (optional)" className={cn(inputClass, "py-2")} />
      {dirty && (
        <button type="button" disabled={saving || !finalCondition} onClick={save} className={buttonClass("primary", "sm", "w-full")}>
          {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />} Save changes
        </button>
      )}
    </div>
  );
}

/* ------------------------------------------------------------ small parts */

function SeverityPicker({ value, onChange }: { value: Severity; onChange: (v: Severity) => void }) {
  return (
    <div className="grid grid-cols-3 gap-1 rounded-xl bg-zinc-100 p-1 dark:bg-zinc-800">
      {SEVERITIES.map((s) => (
        <button
          key={s}
          type="button"
          onClick={() => onChange(s)}
          className={cn(
            "flex items-center justify-center gap-1.5 rounded-lg py-1.5 text-xs font-semibold transition-colors",
            value === s ? "bg-white text-zinc-900 shadow-sm dark:bg-zinc-950 dark:text-zinc-100" : "text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200",
          )}
        >
          <span className={cn("h-2 w-2 rounded-full", SEVERITY_DOT[s])} /> {s}
        </button>
      ))}
    </div>
  );
}

function FieldLabel({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block space-y-1.5">
      <span className="text-xs font-semibold text-zinc-700 dark:text-zinc-300">{label}</span>
      {children}
    </label>
  );
}

function Segmented({ children }: { children: React.ReactNode }) {
  return <div className="flex gap-0.5 rounded-xl border border-white/15 bg-zinc-900/80 p-1 backdrop-blur">{children}</div>;
}

function ToolButton({
  active,
  onClick,
  icon: Icon,
  label,
  title,
  accent,
}: {
  active?: boolean;
  onClick: () => void;
  icon?: React.ComponentType<{ className?: string }>;
  label: string;
  title?: string;
  accent?: boolean;
}) {
  return (
    <button
      type="button"
      title={title}
      onClick={onClick}
      className={cn(
        "inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-xs font-semibold transition-colors",
        active ? (accent ? "bg-amber-400 text-zinc-950" : "bg-teal-600 text-white") : "text-zinc-300 hover:bg-white/10 hover:text-white",
      )}
    >
      {Icon && <Icon className="h-3.5 w-3.5" />} {label}
    </button>
  );
}

function OverlayButton({ children, onClick, title, small }: { children: React.ReactNode; onClick: () => void; title?: string; small?: boolean }) {
  return (
    <button
      type="button"
      title={title}
      onClick={onClick}
      className={cn(
        "inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-zinc-900/75 font-medium text-zinc-200 backdrop-blur hover:bg-zinc-800 hover:text-white",
        small ? "h-7 px-2.5 text-xs" : "h-10 px-3 text-xs font-semibold",
      )}
    >
      {children}
    </button>
  );
}

function PanelTab({ active, onClick, icon: Icon, label, badge, alert, fit }: { /** Four tabs: share the width by content, so no label or icon is squeezed. */ fit?: boolean; alert?: boolean; active: boolean; onClick: () => void; icon: React.ComponentType<{ className?: string }>; label: string; badge?: number }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "flex min-w-0 items-center justify-center gap-1.5 rounded-lg py-2 text-sm font-semibold transition-colors",
        fit ? "flex-auto" : "flex-1",
        active ? "bg-(--accent-soft) text-(--accent-text)" : "text-zinc-500 hover:bg-zinc-50 hover:text-zinc-800 dark:hover:bg-zinc-800",
      )}
    >
      <Icon className="h-4 w-4 shrink-0" /> {label}
      {badge ? <span className="rounded-full bg-(--accent-solid) px-1.5 text-[11px] text-white">{badge}</span> : null}
      {alert && (
        <span className="rounded-full bg-red-600 px-1.5 text-[11px] text-white" title="Medical alerts recorded" aria-label="medical alerts recorded">
          !
        </span>
      )}
    </button>
  );
}

function SectionTitle({ icon: Icon, children }: { icon: React.ComponentType<{ className?: string }>; children: React.ReactNode }) {
  return (
    <h3 className="mb-2 flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-zinc-500">
      <Icon className="h-3.5 w-3.5" /> {children}
    </h3>
  );
}

function CheckRow({ checked, onChange, children, inline }: { checked: boolean; onChange: (v: boolean) => void; children: React.ReactNode; inline?: boolean }) {
  return (
    <label className={cn("flex cursor-pointer items-center gap-2 rounded-lg text-sm text-zinc-700 hover:bg-zinc-50 dark:text-zinc-300 dark:hover:bg-zinc-800", inline ? "px-1.5 py-1" : "px-2 py-1.5")}>
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className="h-4 w-4 accent-teal-600" />
      {children}
    </label>
  );
}

function Legend({ colour, label }: { colour: string; label: string }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <span className={cn("h-2.5 w-2.5 rounded-full", colour)} aria-hidden /> {label}
    </span>
  );
}
