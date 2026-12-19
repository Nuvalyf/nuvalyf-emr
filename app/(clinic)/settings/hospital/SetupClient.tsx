"use client";

// Editors on the hospital setup page that collect structured values
// (triage scale, alert limits, emergency codes) before saving them.
import { useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { ActionForm, Field, SubmitButton, TextInput } from "@/components/app/form";
import { ActionButton } from "@/components/app/action-button";
import { buttonClass } from "@/components/app/buttons";
import { inputClass } from "@/components/app/styles";
import { cn } from "@/lib/utils";
import { publishSetupAction, runTestAdmissionAction, saveCodesAction, saveTriageAction, testNhcxAction } from "@/features/hospital/setup.actions";
import type { TriageLevel } from "@/features/hospital/lists";
import type { AlertLimits } from "@/features/hospital/hospital-rules";
import { toast } from "sonner";

const LIMIT_LABELS: Record<string, string> = {
  temperature: "Temperature °C",
  pulse: "Pulse",
  systolic: "Systolic BP",
  diastolic: "Diastolic BP",
  respiratoryRate: "Respiratory rate",
  spo2: "SpO2 %",
  pain: "Pain (0–10)",
  bloodSugar: "Blood sugar mg/dL",
};

export function ClinicalEditor({
  triage,
  limits,
  vitalsHours,
  wardTypes,
  reviewer,
}: {
  triage: TriageLevel[];
  limits: AlertLimits;
  vitalsHours: Record<string, number>;
  wardTypes: { value: string; label: string; vitalsHours: number }[];
  reviewer: string;
}) {
  const [levels, setLevels] = useState(triage);
  const [lim, setLim] = useState<AlertLimits>(limits);
  const [hours, setHours] = useState<Record<string, number>>(vitalsHours);
  const setLevel = (i: number, patch: Partial<TriageLevel>) => setLevels((all) => all.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  const num = (v: string) => (v === "" ? undefined : Number(v));

  return (
    <ActionForm action={saveTriageAction} successMessage="Clinical templates saved">
      <input type="hidden" name="levels" value={JSON.stringify(levels)} />
      <input type="hidden" name="alertLimits" value={JSON.stringify(lim)} />
      <input type="hidden" name="vitalsHours" value={JSON.stringify(hours)} />
      <div>
        <p className="mb-2 text-sm font-semibold">Triage scale</p>
        <p className="mb-3 text-xs text-zinc-500">Level numbers 1 to 5 are fixed so reports stay comparable. Names, colours, targets and re-triage timers are yours.</p>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-left text-xs uppercase tracking-wider text-zinc-500">
              <tr>
                <th className="py-2 pr-2">Level</th>
                <th className="pr-2">Name</th>
                <th className="pr-2">Meaning</th>
                <th className="pr-2">Colour</th>
                <th className="pr-2">See doctor within (min)</th>
                <th>Re-triage every (min)</th>
              </tr>
            </thead>
            <tbody>
              {levels.map((l, i) => (
                <tr key={l.level}>
                  <td className="py-1.5 pr-2 font-mono font-bold">{l.level}</td>
                  <td className="pr-2">
                    <input aria-label={`Level ${l.level} name`} className={cn(inputClass, "h-9")} value={l.name} onChange={(e) => setLevel(i, { name: e.target.value })} />
                  </td>
                  <td className="pr-2">
                    <input aria-label={`Level ${l.level} meaning`} className={cn(inputClass, "h-9")} value={l.meaning} onChange={(e) => setLevel(i, { meaning: e.target.value })} />
                  </td>
                  <td className="pr-2">
                    <input aria-label={`Level ${l.level} colour`} type="color" className="h-9 w-14 rounded" value={l.colour} onChange={(e) => setLevel(i, { colour: e.target.value })} />
                  </td>
                  <td className="pr-2">
                    <input aria-label={`Level ${l.level} target`} type="number" min={0} className={cn(inputClass, "h-9 w-24")} value={l.targetMinutes} onChange={(e) => setLevel(i, { targetMinutes: Number(e.target.value) })} />
                  </td>
                  <td>
                    <input aria-label={`Level ${l.level} re-triage`} type="number" min={1} className={cn(inputClass, "h-9 w-24")} value={l.retriageMinutes} onChange={(e) => setLevel(i, { retriageMinutes: Number(e.target.value) })} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div>
        <p className="mb-2 text-sm font-semibold">Alert limits</p>
        <p className="mb-3 text-xs text-zinc-500">A reading outside these asks the nurse to confirm and raises an alert. Unanswered alerts go to the doctor.</p>
        <div className="grid gap-3 sm:grid-cols-2">
          {Object.entries(LIMIT_LABELS).map(([key, label]) => {
            const v = lim[key as keyof AlertLimits] ?? {};
            return (
              <div key={key} className="flex items-center gap-2">
                <span className="w-40 text-sm">{label}</span>
                <input aria-label={`${label} low`} placeholder="low" type="number" step="any" className={cn(inputClass, "h-9 w-24")} value={v.low ?? ""} onChange={(e) => setLim((all) => ({ ...all, [key]: { ...v, low: num(e.target.value) } }))} />
                <input aria-label={`${label} high`} placeholder="high" type="number" step="any" className={cn(inputClass, "h-9 w-24")} value={v.high ?? ""} onChange={(e) => setLim((all) => ({ ...all, [key]: { ...v, high: num(e.target.value) } }))} />
              </div>
            );
          })}
        </div>
      </div>

      <div>
        <p className="mb-2 text-sm font-semibold">Vitals frequency by ward type (hours)</p>
        <div className="grid gap-2 sm:grid-cols-3">
          {wardTypes.map((w) => (
            <label key={w.value} className="flex items-center justify-between gap-2 text-sm">
              <span className="truncate">{w.label}</span>
              <input type="number" min={1} max={24} className={cn(inputClass, "h-9 w-20")} value={hours[w.value] ?? w.vitalsHours} onChange={(e) => setHours((h) => ({ ...h, [w.value]: Number(e.target.value) }))} />
            </label>
          ))}
        </div>
      </div>

      <Field label="Clinical reviewer of these limits" name="reviewer" required hint="The doctor who approved the alert limits. Setup cannot be published without one.">
        <TextInput name="reviewer" defaultValue={reviewer} placeholder="e.g. Dr. A. Rao, Head of Medicine" />
      </Field>
      <div className="flex justify-end">
        <SubmitButton>Save clinical templates</SubmitButton>
      </div>
    </ActionForm>
  );
}

type Code = { key: string; name: string; responders: string[] };

export function CodesEditor({ codes, staff }: { codes: Code[]; staff: { value: string; label: string }[] }) {
  const [list, setList] = useState<Code[]>(codes);
  const update = (i: number, patch: Partial<Code>) => setList((all) => all.map((c, j) => (j === i ? { ...c, ...patch } : c)));
  return (
    <ActionForm action={saveCodesAction} successMessage="Emergency codes saved">
      <input type="hidden" name="codes" value={JSON.stringify(list)} />
      <div className="space-y-4">
        {list.map((c, i) => (
          <div key={i} className="rounded-xl border border-zinc-200 p-3 dark:border-zinc-800">
            <div className="flex gap-2">
              <input aria-label="Code name" className={cn(inputClass, "h-10")} value={c.name} onChange={(e) => update(i, { name: e.target.value, key: c.key || e.target.value.toLowerCase().replace(/[^a-z0-9]+/g, "_") })} />
              <button type="button" className={buttonClass("ghost", "sm")} aria-label={`Remove ${c.name}`} onClick={() => setList((all) => all.filter((_, j) => j !== i))}>
                <Trash2 className="h-4 w-4" />
              </button>
            </div>
            <p className="mt-2 text-xs text-zinc-500">Responders (in escalation order)</p>
            <div className="mt-1 flex flex-wrap gap-2">
              {staff.map((s) => {
                const on = c.responders.includes(s.value);
                return (
                  <button
                    type="button"
                    key={s.value}
                    aria-pressed={on}
                    onClick={() => update(i, { responders: on ? c.responders.filter((r) => r !== s.value) : [...c.responders, s.value] })}
                    className={cn("rounded-full border px-3 py-1 text-xs", on ? "border-(--accent-soft-border) bg-(--accent-soft) font-semibold" : "border-zinc-200 dark:border-zinc-700")}
                  >
                    {on ? `${c.responders.indexOf(s.value) + 1}. ` : ""}
                    {s.label}
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </div>
      <div className="flex justify-between">
        <button type="button" className={buttonClass("secondary", "sm")} onClick={() => setList((all) => [...all, { key: `custom_${all.length + 1}`, name: "New code", responders: [] }])}>
          <Plus className="h-4 w-4" /> Add code
        </button>
        <SubmitButton>Save codes</SubmitButton>
      </div>
    </ActionForm>
  );
}

export function NhcxTestButton() {
  return (
    <ActionButton action={testNhcxAction} input={{}} variant="secondary" successMessage="Connection test passed">
      Test connection
    </ActionButton>
  );
}

export function ReviewButtons({ canPublish }: { canPublish: boolean }) {
  const [result, setResult] = useState<{ ok: boolean; steps: { text: string; ok: boolean }[] } | null>(null);
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          className={buttonClass("secondary", "md")}
          onClick={async () => {
            const r = await runTestAdmissionAction({});
            if (r.ok) setResult(r.data);
            else toast.error(r.error);
          }}
        >
          Run test admission
        </button>
        <ActionButton action={publishSetupAction} input={{}} variant="primary" size="md" successMessage="Published: the module is LIVE">
          {canPublish ? "Approve and publish" : "Approve and publish (fix blocking items first)"}
        </ActionButton>
      </div>
      {result && (
        <ul className="space-y-1 text-sm">
          {result.steps.map((s) => (
            <li key={s.text} className={s.ok ? "text-emerald-700 dark:text-emerald-400" : "text-red-700 dark:text-red-400"}>
              {s.ok ? "✓" : "✗"} {s.text}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
