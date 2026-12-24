"use client";

// The Dental tab of the 3D chart's side panel, the one tab the dental chart
// adds to the shared Findings, Layers and Sections: medical alerts, the tooth
// chart, and the treatment plan, gum measurements and X-rays per tooth.
// Everything saves to the patient's points file through dental.actions.ts.
import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { HeartPulse, ImagePlus, Loader2, Pencil, Plus, Save, Trash2 } from "lucide-react";
import type { ActionResult } from "@/lib/action-result";
import { buttonClass } from "@/components/app/buttons";
import { ConfirmAction } from "@/components/app/dialogs";
import { StatusBadge, type BadgeTone } from "@/components/app/status-badge";
import { inputClass } from "@/components/app/styles";
import { cn } from "@/lib/utils";
import { DENTAL_GROUPS, DENTITION_TEETH, toothLabel, type DentalGroup, type Dentition } from "@/features/models3d/dental-anatomy";
import {
  ARCH_PROCEDURES,
  DEEP_POCKET_MM,
  DENTAL_ALERTS,
  IMAGE_TYPES,
  MAX_IMAGE_BYTES,
  PLAN_STATUSES,
  POCKET_MM,
  PROCEDURES,
  PROCEDURE_PLAIN,
  deepest,
  perioStats,
  planTarget,
  procedureGroup,
  type DentalAlert,
  type DentalChart,
  type PlanStatus,
  type ToothState,
} from "@/features/models3d/dental-rules";
import {
  addDentalImageAction,
  addPlanItemAction,
  removeDentalImageAction,
  removePlanItemAction,
  saveDentalAlertsAction,
  savePerioAction,
  setPlanStatusAction,
} from "@/features/models3d/dental.actions";

type Shared = { patientId: string; chart: DentalChart; canWrite: boolean };
type ToothProps = Shared & { tooth: number | null; onTooth: (tooth: number) => void };

const PLAN_TONE: Record<PlanStatus, BadgeTone> = { Proposed: "warning", Planned: "info", Completed: "success" };
const field = cn(inputClass, "h-9 px-3");
const pocketTone = (mm: number) => (mm >= DEEP_POCKET_MM ? "text-red-600 dark:text-red-400" : mm >= POCKET_MM ? "text-amber-600 dark:text-amber-400" : "text-zinc-700 dark:text-zinc-300");

/** Runs an action, reports the outcome and refreshes the chart. */
function useSave() {
  const router = useRouter();
  const [saving, setSaving] = useState(false);
  async function save<R>(run: () => Promise<ActionResult<R>>, success: string): Promise<boolean> {
    setSaving(true);
    try {
      const result = await run();
      if (!result.ok) {
        toast.error((result.fieldErrors && Object.values(result.fieldErrors)[0]) || result.error);
        return false;
      }
      toast.success(success);
      router.refresh();
      return true;
    } catch {
      toast.error("Not saved. Check the connection and try again.");
      return false;
    } finally {
      setSaving(false);
    }
  }
  return { saving, save };
}

/* ------------------------------------------------------------ the tab */

const PARTS = [
  { key: "plan", label: "Treatment plan" },
  { key: "gums", label: "Gums" },
  { key: "images", label: "X-rays" },
] as const;

export function DentalPanel({ dentition, states, ...props }: ToothProps & { dentition: Dentition; states: Record<number, ToothState> }) {
  const [part, setPart] = useState<(typeof PARTS)[number]["key"]>("plan");
  return (
    <div className="space-y-4">
      <DentalAlerts patientId={props.patientId} chart={props.chart} canWrite={props.canWrite} />
      <ToothChart dentition={dentition} states={states} selected={props.tooth} onSelect={props.onTooth} />
      <div className="flex gap-1 rounded-xl bg-zinc-100 p-1 dark:bg-zinc-800">
        {PARTS.map((p) => (
          <button
            key={p.key}
            type="button"
            aria-pressed={part === p.key}
            onClick={() => setPart(p.key)}
            className={cn(
              "flex-1 rounded-lg px-2 py-1.5 text-xs font-semibold transition-colors",
              part === p.key ? "bg-white text-zinc-900 shadow-sm dark:bg-zinc-950 dark:text-zinc-100" : "text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200",
            )}
          >
            {p.label}
          </button>
        ))}
      </div>
      {part === "plan" && <PlanPanel {...props} />}
      {part === "gums" && <GumsPanel {...props} />}
      {part === "images" && <ImagesPanel {...props} />}
    </div>
  );
}

/* ------------------------------------------------------------ tooth chart */

function ToothChart({ dentition, states, selected, onSelect }: { dentition: Dentition; states: Record<number, ToothState>; selected: number | null; onSelect: (tooth: number) => void }) {
  const { upper, lower } = DENTITION_TEETH[dentition];
  const present = (Object.keys(DENTAL_GROUPS) as DentalGroup[]).filter((g) => Object.values(states).some((s) => s.groups.includes(g)));
  const pockets = Object.values(states).some((s) => s.pocket >= POCKET_MM);
  const plans = Object.values(states).some((s) => s.openPlan > 0);

  const row = (teeth: number[], isUpper: boolean) => (
    <div className="flex" role="group" aria-label={isUpper ? "Upper teeth" : "Lower teeth"}>
      {teeth.map((t, i) => {
        const s = states[t];
        const dots = (
          <span className="flex h-1.5 items-center justify-center gap-px">
            {s?.groups.slice(0, 3).map((g) => <span key={g} className="h-1.5 w-1.5 rounded-full" style={{ background: DENTAL_GROUPS[g].color }} />)}
          </span>
        );
        const about = [
          toothLabel(t),
          s?.findings ? `${s.findings} active finding${s.findings === 1 ? "" : "s"}` : "",
          s && s.pocket >= POCKET_MM ? `${s.pocket} mm pocket` : "",
          s?.openPlan ? `${s.openPlan} planned treatment${s.openPlan === 1 ? "" : "s"}` : "",
          s?.implant ? `implant ${s.implant}` : "",
        ].filter(Boolean);
        return (
          <button
            key={t}
            type="button"
            onClick={() => onSelect(t)}
            title={about.join(" · ")}
            aria-label={about.join(", ")}
            aria-pressed={selected === t}
            className={cn(
              "flex min-w-0 flex-1 flex-col items-center gap-0.5 rounded-md border py-1 text-[11px] font-semibold tabular-nums transition-colors",
              i === teeth.length / 2 && "ml-1.5",
              selected === t ? "border-(--accent-solid) bg-(--accent-soft) text-(--accent-text)" : "border-transparent text-zinc-700 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800",
              s?.missing && !s.implant && "text-zinc-400 line-through dark:text-zinc-500",
            )}
          >
            {isUpper && dots}
            <span className={cn("border-b-2 leading-4", s?.openPlan ? "border-blue-500" : "border-transparent", s && s.pocket >= POCKET_MM && selected !== t && pocketTone(s.pocket))}>{t}</span>
            {!isUpper && dots}
          </button>
        );
      })}
    </div>
  );

  return (
    <div>
      <div className="flex justify-between text-[10px] font-medium uppercase tracking-wider text-zinc-400">
        <span>Patient&apos;s right</span>
        <span>Patient&apos;s left</span>
      </div>
      {row(upper, true)}
      <div className="my-0.5 border-t border-zinc-200 dark:border-zinc-700" />
      {row(lower, false)}
      {(present.length > 0 || pockets || plans) && (
        <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-0.5 text-[11px] text-zinc-500">
          {present.map((g) => (
            <span key={g} className="inline-flex items-center gap-1">
              <span className="h-2 w-2 rounded-full" style={{ background: DENTAL_GROUPS[g].color }} /> {DENTAL_GROUPS[g].label}
            </span>
          ))}
          {pockets && <span className="font-semibold text-amber-600 dark:text-amber-400">Orange / red number: pocket {POCKET_MM} mm+</span>}
          {plans && <span className="border-b-2 border-blue-500 leading-4">Treatment planned</span>}
        </div>
      )}
    </div>
  );
}

/* ------------------------------------------------------------ alerts */

function DentalAlerts({ patientId, chart, canWrite }: Shared) {
  const { saving, save } = useSave();
  const [open, setOpen] = useState(false);
  const [alerts, setAlerts] = useState<DentalAlert[]>(chart.alerts);
  const [notes, setNotes] = useState(chart.alertNotes);
  const any = chart.alerts.length > 0 || !!chart.alertNotes;

  if (!open) {
    if (!any && !canWrite) return null;
    return (
      <div className={cn("flex items-start gap-2 rounded-lg px-2.5 py-1.5 text-xs", any ? "bg-red-50 text-red-800 dark:bg-red-950/50 dark:text-red-300" : "text-zinc-500")}>
        <HeartPulse className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
        <span className="min-w-0 flex-1">
          {any ? (
            <>
              <b>{chart.alerts.join(" · ")}</b>
              {chart.alertNotes && <span className="block whitespace-pre-wrap">{chart.alertNotes}</span>}
            </>
          ) : (
            "No medical alerts for dental care"
          )}
        </span>
        {canWrite && (
          <button
            type="button"
            onClick={() => {
              setAlerts(chart.alerts);
              setNotes(chart.alertNotes);
              setOpen(true);
            }}
            className="inline-flex items-center gap-1 font-semibold underline-offset-2 hover:underline"
          >
            <Pencil className="h-3 w-3" /> {any ? "Edit" : "Add"}
          </button>
        )}
      </div>
    );
  }
  return (
    <div className="space-y-2 rounded-xl border border-zinc-200 p-3 dark:border-zinc-700">
      <p className="text-xs font-semibold text-zinc-700 dark:text-zinc-300">Medical alerts for dental care</p>
      <div className="grid gap-x-3 sm:grid-cols-2">
        {DENTAL_ALERTS.map((a) => (
          <label key={a} className="flex cursor-pointer items-start gap-2 py-1 text-xs text-zinc-700 dark:text-zinc-300">
            <input type="checkbox" checked={alerts.includes(a)} onChange={(e) => setAlerts((v) => (e.target.checked ? [...v, a] : v.filter((x) => x !== a)))} className="h-4 w-4 accent-teal-600" />
            {a}
          </label>
        ))}
      </div>
      <textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} maxLength={2000} aria-label="Alert details" placeholder="Details (drug, dose, last INR…)" className={cn(inputClass, "px-3 py-2")} />
      <p className="text-xs text-zinc-400">Allergies are kept in the patient record.</p>
      <div className="flex gap-2">
        <button type="button" disabled={saving} onClick={async () => (await save(() => saveDentalAlertsAction({ patientId, alerts, notes }), "Alerts saved")) && setOpen(false)} className={buttonClass("primary", "sm")}>
          {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />} Save alerts
        </button>
        <button type="button" onClick={() => setOpen(false)} className={buttonClass("ghost", "sm")}>
          Cancel
        </button>
      </div>
    </div>
  );
}

function ToothHeading({ tooth, prompt }: { tooth: number | null; prompt: string }) {
  return tooth ? (
    <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">{toothLabel(tooth)}</h3>
  ) : (
    <p className="rounded-xl border border-dashed border-zinc-200 px-4 py-6 text-center text-sm text-zinc-500 dark:border-zinc-700">{prompt}</p>
  );
}

const Label = ({ label, children, className }: { label: string; children: React.ReactNode; className?: string }) => (
  <label className={cn("block space-y-1", className)}>
    <span className="text-xs font-semibold text-zinc-700 dark:text-zinc-300">{label}</span>
    {children}
  </label>
);

const ListTitle = ({ children }: { children: React.ReactNode }) => <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-zinc-500">{children}</p>;

/* ------------------------------------------------------------ gums */

function GumsPanel(props: ToothProps) {
  const { chart, tooth, onTooth } = props;
  const recorded = Object.entries(chart.perio)
    .map(([t, p]) => ({ tooth: Number(t), p }))
    .sort((a, b) => deepest(b.p) - deepest(a.p) || a.tooth - b.tooth);
  const stats = perioStats(recorded.map((r) => r.p.depths));
  const saved = tooth ? chart.perio[tooth] : undefined;
  return (
    <div className="space-y-5">
      <ToothHeading tooth={tooth} prompt="Choose a tooth above, or click one on the model, to record its gum measurements." />
      {tooth && <PerioForm key={`${tooth}-${saved?.recordedAt ?? ""}`} {...props} tooth={tooth} />}
      <div>
        <ListTitle>Recorded teeth · {recorded.length}</ListTitle>
        {stats.average !== null && (
          <p className="mb-2 text-xs text-zinc-500">
            Average pocket {stats.average.toFixed(1)} mm · {stats.pockets} site{stats.pockets === 1 ? "" : "s"} of {POCKET_MM} mm or more
          </p>
        )}
        {recorded.length === 0 ? (
          <p className="text-sm text-zinc-500">No gum measurements yet.</p>
        ) : (
          <ul className="divide-y divide-zinc-100 dark:divide-zinc-800">
            {recorded.map(({ tooth: t, p }) => (
              <li key={t}>
                <button type="button" onClick={() => onTooth(t)} className={cn("flex w-full items-center gap-3 rounded-lg px-2 py-2 text-left text-sm hover:bg-zinc-50 dark:hover:bg-zinc-800", t === tooth && "bg-(--accent-soft)/40")}>
                  <span className="w-7 font-semibold tabular-nums">{t}</span>
                  <span className="flex-1 font-mono text-xs">
                    {[p.depths.slice(0, 3), p.depths.slice(3)].map((side, i) => (
                      <span key={i}>
                        {i > 0 && <span className="text-zinc-400"> / </span>}
                        {side.map((d, j) => (
                          <span key={j} className={cn("mr-1", d >= POCKET_MM && "font-bold", pocketTone(d))}>
                            {d || "–"}
                          </span>
                        ))}
                      </span>
                    ))}
                  </span>
                  <span className="text-xs text-zinc-500">{[p.bleeding && "bleeding", p.mobility > 0 && `mobility ${p.mobility}`, p.recession > 0 && `recession ${p.recession} mm`].filter(Boolean).join(" · ")}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

function PerioForm({ patientId, chart, canWrite, tooth }: ToothProps & { tooth: number }) {
  const { saving, save } = useSave();
  const saved = chart.perio[tooth];
  const [depths, setDepths] = useState<string[]>(() => (saved?.depths ?? [0, 0, 0, 0, 0, 0]).map((d) => (d ? String(d) : "")));
  const [bleeding, setBleeding] = useState(saved?.bleeding ?? false);
  const [mobility, setMobility] = useState(saved?.mobility ?? 0);
  const [recession, setRecession] = useState(saved?.recession ? String(saved.recession) : "");

  return (
    <fieldset disabled={!canWrite || saving} className="space-y-3">
      <div>
        <p className="mb-1 text-xs font-semibold text-zinc-700 dark:text-zinc-300">
          Probing depth (mm) <span className="font-normal text-zinc-400">· leave empty if not probed</span>
        </p>
        <div className="grid grid-cols-[5.5rem_1fr_1fr_1fr] items-center gap-1.5 text-xs text-zinc-500">
          <span />
          {["Distal", "Mid", "Mesial"].map((s) => (
            <span key={s} className="text-center">
              {s}
            </span>
          ))}
          {["Buccal", "Lingual"].map((side, r) => [
            <span key={side}>{side}</span>,
            ...["distal", "mid", "mesial"].map((site, c) => {
              const i = r * 3 + c;
              return (
                <input
                  key={site}
                  type="number"
                  inputMode="numeric"
                  min={0}
                  max={15}
                  step={1}
                  aria-label={`${side} ${site} depth`}
                  value={depths[i]}
                  onChange={(e) => setDepths((d) => d.map((x, j) => (j === i ? e.target.value : x)))}
                  className={cn(field, "px-1 text-center font-semibold", pocketTone(Number(depths[i])))}
                />
              );
            }),
          ])}
        </div>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <Label label="Mobility">
          <select value={mobility} onChange={(e) => setMobility(Number(e.target.value))} className={field}>
            <option value={0}>0 · Normal</option>
            <option value={1}>1 · Slight</option>
            <option value={2}>2 · Moderate</option>
            <option value={3}>3 · Severe</option>
          </select>
        </Label>
        <Label label="Recession (mm)">
          <input type="number" inputMode="numeric" min={0} max={15} step={1} value={recession} onChange={(e) => setRecession(e.target.value)} className={field} />
        </Label>
      </div>
      <label className="flex cursor-pointer items-center gap-2 text-sm text-zinc-700 dark:text-zinc-300">
        <input type="checkbox" checked={bleeding} onChange={(e) => setBleeding(e.target.checked)} className="h-4 w-4 accent-teal-600" /> Bleeding on probing
      </label>
      {canWrite && (
        <div className="flex gap-2">
          <button type="button" onClick={() => save(() => savePerioAction({ patientId, tooth, record: { depths: depths.map(Number), bleeding, mobility, recession: Number(recession) } }), `Tooth ${tooth} measurements saved`)} className={buttonClass("primary", "sm", "flex-1")}>
            {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />} Save tooth {tooth}
          </button>
          {saved && (
            <ConfirmAction
              action={savePerioAction}
              input={{ patientId, tooth, record: null }}
              trigger="Clear"
              title={`Clear the measurements of tooth ${tooth}?`}
              description="Saved visits keep the depths they were saved with."
              confirmLabel="Clear measurements"
              successMessage="Measurements cleared"
              destructive
            />
          )}
        </div>
      )}
    </fieldset>
  );
}

/* ------------------------------------------------------------ plan */

function PlanPanel({ patientId, chart, canWrite, tooth, onTooth }: ToothProps) {
  const { saving, save } = useSave();
  const [procedure, setProcedure] = useState("");
  const [status, setStatus] = useState<PlanStatus>("Proposed");
  const [arch, setArch] = useState<"Upper" | "Lower">("Upper");
  const [diameter, setDiameter] = useState("4.1");
  const [length, setLength] = useState("10");
  const [months, setMonths] = useState("12");
  const [detail, setDetail] = useState("");
  const wholeArch = ARCH_PROCEDURES.includes(procedure);

  async function add() {
    const size = procedure === "Implant" ? `${diameter} × ${length} mm` : procedure === "Braces / aligners" && Number(months) > 0 ? `${months} months` : "";
    const ok = await save(
      () => addPlanItemAction({ patientId, tooth: wholeArch ? null : tooth, arch: wholeArch ? arch : null, procedure, status, detail: [size, detail.trim()].filter(Boolean).join(" · ") }),
      "Added to the treatment plan",
    );
    if (ok) {
      setProcedure("");
      setDetail("");
    }
  }

  return (
    <div className="space-y-5">
      {canWrite && (
        <div className="space-y-3 rounded-xl border border-zinc-200 p-3 dark:border-zinc-700">
          <ToothHeading tooth={tooth} prompt="Choose a tooth above to plan its treatment. Braces and retainers are planned for a whole arch." />
          <Label label="Procedure">
            <select value={procedure} onChange={(e) => setProcedure(e.target.value)} className={field}>
              <option value="">— Select procedure —</option>
              {PROCEDURES.map((g) => (
                <optgroup key={g.group} label={g.group}>
                  {g.items.map((p) => (
                    <option key={p}>{p}</option>
                  ))}
                </optgroup>
              ))}
            </select>
          </Label>
          {procedure && <p className="-mt-1 text-xs text-zinc-500">{PROCEDURE_PLAIN[procedure]}</p>}
          <div className="grid grid-cols-2 gap-3">
            {wholeArch && (
              <Label label="Arch">
                <select value={arch} onChange={(e) => setArch(e.target.value as "Upper" | "Lower")} className={field}>
                  <option>Upper</option>
                  <option>Lower</option>
                </select>
              </Label>
            )}
            {procedure === "Braces / aligners" && (
              <Label label="Duration (months)">
                <input type="number" min={1} max={60} value={months} onChange={(e) => setMonths(e.target.value)} className={field} />
              </Label>
            )}
            {procedure === "Implant" && (
              <>
                <Label label="Diameter (mm)">
                  <select value={diameter} onChange={(e) => setDiameter(e.target.value)} className={field}>
                    {["3.5", "4.1", "4.8"].map((x) => (
                      <option key={x}>{x}</option>
                    ))}
                  </select>
                </Label>
                <Label label="Length (mm)">
                  <select value={length} onChange={(e) => setLength(e.target.value)} className={field}>
                    {["8", "10", "12"].map((x) => (
                      <option key={x}>{x}</option>
                    ))}
                  </select>
                </Label>
              </>
            )}
            <Label label="Status">
              <select value={status} onChange={(e) => setStatus(e.target.value as PlanStatus)} className={field}>
                {PLAN_STATUSES.map((s) => (
                  <option key={s}>{s}</option>
                ))}
              </select>
            </Label>
            <Label label="Detail (optional)" className={wholeArch || procedure === "Implant" ? "col-span-2" : undefined}>
              <input value={detail} onChange={(e) => setDetail(e.target.value)} maxLength={150} placeholder="Material, surface…" className={field} />
            </Label>
          </div>
          <button type="button" disabled={saving || !procedure || (!wholeArch && !tooth)} onClick={add} className={buttonClass("primary", "sm", "w-full")}>
            {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Plus className="h-3.5 w-3.5" />} Add to plan
          </button>
        </div>
      )}
      <div>
        <ListTitle>Treatment plan · {chart.plan.length}</ListTitle>
        {chart.plan.length === 0 ? (
          <p className="text-sm text-zinc-500">No treatment planned yet.</p>
        ) : (
          <ul className="space-y-2">
            {chart.plan.map((p) => (
              <li key={p.id} className="rounded-xl border border-zinc-200 p-3 dark:border-zinc-800">
                <div className="flex items-start gap-2">
                  <button type="button" disabled={!p.tooth} onClick={() => p.tooth && onTooth(p.tooth)} className="min-w-0 flex-1 text-left">
                    <span className="block text-sm font-semibold text-zinc-900 dark:text-zinc-100">{p.procedure}</span>
                    <span className="block text-xs text-zinc-500">{[planTarget(p), procedureGroup(p.procedure), p.detail].filter(Boolean).join(" · ")}</span>
                  </button>
                  {canWrite ? (
                    <select
                      aria-label={`Status of ${p.procedure}, ${planTarget(p)}`}
                      value={p.status}
                      disabled={saving}
                      onChange={(e) => save(() => setPlanStatusAction({ patientId, planId: p.id, status: e.target.value }), "Plan updated")}
                      className={cn(inputClass, "h-8 w-28 px-2 text-xs font-semibold")}
                    >
                      {PLAN_STATUSES.map((s) => (
                        <option key={s}>{s}</option>
                      ))}
                    </select>
                  ) : (
                    <StatusBadge tone={PLAN_TONE[p.status]}>{p.status}</StatusBadge>
                  )}
                </div>
                {canWrite && (
                  <div className="mt-2">
                    <ConfirmAction
                      action={removePlanItemAction}
                      input={{ patientId, planId: p.id }}
                      trigger={
                        <>
                          <Trash2 className="h-3.5 w-3.5" /> Remove
                        </>
                      }
                      variant="ghost"
                      title={`Remove ${p.procedure.toLowerCase()} from the plan?`}
                      description="Mark it completed instead if the treatment was done."
                      confirmLabel="Remove from plan"
                      successMessage="Removed from the plan"
                      destructive
                    />
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------ images */

function ImagesPanel({ patientId, chart, canWrite, tooth, onTooth }: ToothProps) {
  const { saving, save } = useSave();
  const input = useRef<HTMLInputElement>(null);
  const [type, setType] = useState<string>(IMAGE_TYPES[0]);
  const [only, setOnly] = useState(false);
  const list = [...chart.images].reverse().filter((i) => !only || i.tooth === tooth);

  async function upload(file: File | undefined) {
    if (!file || !tooth) return;
    if (file.size > MAX_IMAGE_BYTES) toast.error("That image is larger than 10 MB.");
    else {
      const form = new FormData();
      form.set("patientId", patientId);
      form.set("tooth", String(tooth));
      form.set("type", type);
      form.set("file", file);
      await save(() => addDentalImageAction(form), "Image attached");
    }
    if (input.current) input.current.value = "";
  }

  return (
    <div className="space-y-5">
      {canWrite && (
        <div className="space-y-3 rounded-xl border border-zinc-200 p-3 dark:border-zinc-700">
          <ToothHeading tooth={tooth} prompt="Choose a tooth above to attach an X-ray or photo to it." />
          {tooth && (
            <>
              <Label label="Kind of image">
                <select value={type} onChange={(e) => setType(e.target.value)} className={field}>
                  {IMAGE_TYPES.map((t) => (
                    <option key={t}>{t}</option>
                  ))}
                </select>
              </Label>
              <input ref={input} type="file" accept="image/jpeg,image/png" aria-label="Image file" className="sr-only" tabIndex={-1} onChange={(e) => void upload(e.target.files?.[0])} />
              <button type="button" disabled={saving} onClick={() => input.current?.click()} className={buttonClass("primary", "sm", "w-full")}>
                {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <ImagePlus className="h-3.5 w-3.5" />} Attach image
              </button>
              <p className="text-xs text-zinc-400">JPG or PNG, up to 10 MB. DICOM files are not supported.</p>
            </>
          )}
        </div>
      )}
      <div>
        <div className="flex items-start justify-between">
          <ListTitle>Images · {list.length}</ListTitle>
          {tooth && chart.images.length > 0 && (
            <label className="flex cursor-pointer items-center gap-1.5 text-xs text-zinc-500">
              <input type="checkbox" checked={only} onChange={(e) => setOnly(e.target.checked)} className="accent-teal-600" /> Tooth {tooth} only
            </label>
          )}
        </div>
        {list.length === 0 ? (
          <p className="text-sm text-zinc-500">No images attached.</p>
        ) : (
          <ul className="grid grid-cols-2 gap-3">
            {list.map((i) => {
              const src = `/models-3d/${patientId}/images/${i.id}`;
              return (
                <li key={i.id} className="overflow-hidden rounded-xl border border-zinc-200 dark:border-zinc-800">
                  <a href={src} target="_blank" rel="noopener" title="Open full size">
                    {/* Private, permission-checked file: not for the image optimiser. */}
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={`${src}?thumb`} alt={`${i.type}, tooth ${i.tooth}`} loading="lazy" className="h-28 w-full bg-zinc-950 object-contain" />
                  </a>
                  <div className="flex items-center gap-1 p-2 text-xs">
                    <button type="button" onClick={() => onTooth(i.tooth)} className="min-w-0 flex-1 text-left">
                      <span className="block font-semibold text-zinc-800 dark:text-zinc-200">{i.type}</span>
                      <span className="text-zinc-500">
                        Tooth {i.tooth} · {new Date(i.addedAt).toLocaleDateString()}
                      </span>
                    </button>
                    {canWrite && (
                      <ConfirmAction
                        action={removeDentalImageAction}
                        input={{ patientId, imageId: i.id }}
                        trigger={<Trash2 className="h-3.5 w-3.5" aria-label="Delete image" />}
                        variant="ghost"
                        title="Delete this image?"
                        description="The file is deleted from the patient's chart and cannot be brought back."
                        confirmLabel="Delete image"
                        successMessage="Image deleted"
                        destructive
                      />
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}

