"use client";

// The Conditions tab of the condition models (Oncology, Hepatology, Infectious
// diseases, Pediatrics, Podiatry): choose a condition, step through its stages, compare
// with the healthy body and mark a finding on it. The pictures come from the
// model file; the wording from features/models3d/condition-models/.
import { useMemo, useState } from "react";
import { ArrowLeft, Crosshair, ExternalLink, HeartPulse, Scissors, Search } from "lucide-react";
import { buttonClass } from "@/components/app/buttons";
import { inputClass } from "@/components/app/styles";
import { cn } from "@/lib/utils";
import type { ConditionScene } from "@/features/models3d/condition-models";
import type { EngineState } from "./anatomy-engine";

export function ConditionsPanel({
  scenes,
  scene,
  ready,
  canWrite,
  marking,
  note,
  onShow,
  onHealthy,
  onCut,
  onMark,
}: {
  scenes: ConditionScene[];
  scene: EngineState["scene"];
  ready: boolean;
  canWrite: boolean;
  marking: boolean;
  /** A line about the body shown (pediatrics: the child's age). */
  note?: string;
  onShow: (key: string, stage: number) => void;
  onHealthy: () => void;
  onCut: (on: boolean) => void;
  onMark: () => void;
}) {
  const [query, setQuery] = useState("");
  const current = scenes.find((s) => s.key === scene?.key);
  const groups = useMemo(() => {
    const words = query.trim().toLowerCase();
    const found = scenes.filter((s) => !words || [s.name, s.group, ...s.conditions].some((t) => t.toLowerCase().includes(words)));
    return [...new Set(found.map((s) => s.group))].map((g) => ({ name: g, list: found.filter((s) => s.group === g) }));
  }, [scenes, query]);

  if (current && scene) {
    return (
      <div className="space-y-4">
        <button type="button" onClick={onHealthy} className="inline-flex items-center gap-1.5 text-sm font-medium text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200">
          <ArrowLeft className="h-4 w-4" /> All conditions · healthy model
        </button>
        <div>
          <h3 className="text-base font-semibold text-zinc-900 dark:text-zinc-100">{current.name}</h3>
          {current.usual && <p className="text-xs text-zinc-500">Usual age: {current.usual}</p>}
        </div>

        <div role="group" aria-label={current.word} className="space-y-1">
          {current.stages.map((s, i) => (
            <button
              key={i}
              type="button"
              aria-pressed={scene.stage === i + 1}
              onClick={() => onShow(current.key, i + 1)}
              className={cn(
                "flex w-full items-start gap-2.5 rounded-xl border px-3 py-2 text-left text-sm transition-colors",
                scene.stage === i + 1
                  ? "border-transparent bg-(--accent-soft) font-semibold text-(--accent-text)"
                  : "border-zinc-200 text-zinc-700 hover:bg-zinc-50 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-800",
              )}
            >
              <span className="shrink-0 text-xs leading-5 opacity-70">
                {current.word} {i + 1}
              </span>
              <span>{s.label}</span>
            </button>
          ))}
        </div>

        <div className="grid grid-cols-2 gap-2">
          <button type="button" aria-pressed={scene.cut} onClick={() => onCut(!scene.cut)} className={buttonClass("secondary", "md")} title="Cut through the diseased area to see inside">
            <Scissors className="h-4 w-4" /> {scene.cut ? "Close the cut" : "Cut open"}
          </button>
          <button type="button" onClick={onHealthy} className={buttonClass("secondary", "md")}>
            <HeartPulse className="h-4 w-4" /> Healthy
          </button>
          {canWrite && (
            <button type="button" disabled={marking} onClick={onMark} className={buttonClass("primary", "md", "col-span-2")}>
              <Crosshair className="h-4 w-4" /> {marking ? "Click the exact site on the model" : "Mark a finding on this picture"}
            </button>
          )}
        </div>

        <Text title="About">{current.about}</Text>
        {current.note && <Text title="Note">{current.note}</Text>}
        <Text title="In plain words, for the patient">{current.stages[scene.stage - 1].plain ?? current.plain[1]}</Text>
        {current.help && !current.stages[scene.stage - 1].normal && (
          <section>
            <h4 className="mb-1 text-xs font-semibold uppercase tracking-wider text-zinc-500">What usually helps</h4>
            <ul className="list-disc space-y-1 pl-5 text-sm leading-6 text-zinc-700 dark:text-zinc-300">
              {current.help.map((h) => (
                <li key={h}>{h}</li>
              ))}
            </ul>
          </section>
        )}
        <p className="border-t border-zinc-100 pt-3 text-xs text-zinc-400 dark:border-zinc-800">
          Illustration of a typical course, not the patient&apos;s own scan.
          {current.url && (
            <>
              {" "}
              <a href={current.url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 underline">
                Source <ExternalLink className="h-3 w-3" />
              </a>
            </>
          )}
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <label className="relative block">
        <span className="sr-only">Search conditions</span>
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-400" />
        <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search a condition or diagnosis" className={cn(inputClass, "h-10 pl-9")} />
      </label>
      {note && <p className="text-xs text-zinc-500">{note}</p>}
      {groups.map((g) => (
        <section key={g.name}>
          <h3 className="mb-1 text-xs font-semibold uppercase tracking-wider text-zinc-500">{g.name}</h3>
          <ul>
            {g.list.map((s) => (
              <li key={s.key}>
                <button
                  type="button"
                  disabled={!ready}
                  onClick={() => onShow(s.key, s.start)}
                  className="w-full rounded-lg px-2 py-1.5 text-left text-sm text-zinc-800 hover:bg-zinc-100 disabled:opacity-50 dark:text-zinc-200 dark:hover:bg-zinc-800"
                >
                  {s.name}
                </button>
              </li>
            ))}
          </ul>
        </section>
      ))}
      {groups.length === 0 && <p className="py-6 text-center text-sm text-zinc-500">No condition matches this search.</p>}
    </div>
  );
}

function Text({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section>
      <h4 className="mb-1 text-xs font-semibold uppercase tracking-wider text-zinc-500">{title}</h4>
      <p className="text-sm leading-6 text-zinc-700 dark:text-zinc-300">{children}</p>
    </section>
  );
}
