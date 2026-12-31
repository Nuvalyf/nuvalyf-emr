"use client";

// The Layers tab, the same for every organ: a search bar with an Invert button
// on top, then the layers, regions and sides, and the list of single
// structures. While something is typed, only what matches is listed, and "Only
// these", "Show" and "Hide" act on the matches; Invert always swaps the whole
// view, so "Only these" and then Invert shows everything else.
import { useMemo, useState } from "react";
import { ArrowLeftRight, ChevronRight, Eye, EyeOff, Focus, ListTree, Move3d, Search, X } from "lucide-react";
import { buttonClass } from "@/components/app/buttons";
import { inputClass } from "@/components/app/styles";
import { cn } from "@/lib/utils";
import type { OrganProfile, StructureDef } from "@/features/models3d/organ-profiles";
import { matchesSearch, normalise, searchStructures } from "@/features/models3d/structure-search";
import type { AnatomyEngine, EngineState } from "./anatomy-engine";

/** Longer lists open with their groups folded. */
const FOLD_FROM = 60;

export function LayersPanel({
  profile,
  st,
  engine,
  items,
  countByPart,
  query,
  onQuery,
}: {
  profile: OrganProfile;
  st: EngineState;
  /** Reads the engine when a control is used, never while rendering. */
  engine: () => AnatomyEngine | null;
  items: StructureDef[];
  /** Findings per structure of the list. */
  countByPart: Record<string, number>;
  query: string;
  onQuery: (q: string) => void;
}) {
  const structures = profile.structures;
  const variantOff = useMemo(() => new Set(profile.variants?.options.find((o) => o.key === st.variant)?.hideParts ?? []), [profile, st.variant]);
  const listed = useMemo(() => items.filter((i) => !variantOff.has(i.key)), [items, variantOff]);
  const searching = normalise(query) !== "";
  const matches = useMemo(() => {
    const label = (list: { key: string; label: string }[] | undefined) => (key: string) => list?.find((x) => x.key === key)?.label ?? "";
    return searchStructures(listed, query, { group: label(structures?.groups), layer: label(profile.layers) });
  }, [listed, query, structures, profile]);
  const layerMatches = searching ? profile.layers.filter((l) => matchesSearch(l.label, query)) : profile.layers;
  const regionMatches = searching ? profile.regions.filter((r) => matchesSearch(r.label, query)) : profile.regions;
  const keys = matches.map((i) => i.key);
  const shownCount = matches.filter((i) => !st.hiddenParts[i.key]).length;

  return (
    <div className="space-y-6">
      <div className="sticky -top-4 z-10 -mx-4 -mt-4 space-y-2 border-b border-zinc-100 bg-white px-4 pb-3 pt-4 dark:border-zinc-800 dark:bg-zinc-900">
        <div className="flex gap-2">
          <div className="relative min-w-0 flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-400" aria-hidden />
            <input
              type="text"
              role="searchbox"
              value={query}
              onChange={(e) => onQuery(e.target.value)}
              aria-label="Search layers and structures"
              placeholder="Search layers…"
              autoComplete="off"
              spellCheck={false}
              className={cn(inputClass, "h-10 pl-9 pr-9")}
            />
            {query && (
              <button type="button" onClick={() => onQuery("")} aria-label="Clear search" className="absolute right-2 top-1/2 -translate-y-1/2 rounded-md p-1 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700 dark:hover:bg-zinc-800">
                <X className="h-4 w-4" />
              </button>
            )}
          </div>
          <button
            type="button"
            onClick={() => engine()?.invertView()}
            title="Swap shown and hidden: what you see is hidden, and what was hidden is shown"
            className={buttonClass("secondary", "sm", "h-10 shrink-0")}
          >
            <ArrowLeftRight className="h-4 w-4" /> Invert
          </button>
        </div>
        {searching && (
          <div className="flex flex-wrap items-center gap-1.5">
            <p className="mr-auto text-xs text-zinc-500" aria-live="polite">
              {matches.length === 0 ? "No structures found" : `${matches.length} structure${matches.length === 1 ? "" : "s"} · ${shownCount} ticked`}
            </p>
            {matches.length > 0 && (
              <>
                <SmallButton onClick={() => engine()?.isolateParts(keys)} title="Show only the structures found and zoom to them">
                  <Focus className="h-3.5 w-3.5" /> Only these
                </SmallButton>
                <SmallButton onClick={() => engine()?.setPartsVisible(keys, true)} title="Show the structures found">
                  <Eye className="h-3.5 w-3.5" /> Show
                </SmallButton>
                <SmallButton onClick={() => engine()?.setPartsVisible(keys, false)} title="Hide the structures found">
                  <EyeOff className="h-3.5 w-3.5" /> Hide
                </SmallButton>
              </>
            )}
          </div>
        )}
      </div>

      {searching && !matches.length && !layerMatches.length && !regionMatches.length && (
        <p className="rounded-xl border border-dashed border-zinc-200 px-4 py-8 text-center text-sm text-zinc-500 dark:border-zinc-700">Nothing in this model is called “{query.trim()}”. Try a shorter word.</p>
      )}

      {layerMatches.length > 0 && (
        <section>
          <SectionHead icon={Eye} title={searching ? "Layers" : profile.layersTitle}>
            {!searching && <AllNoneInvert onAll={(on) => engine()?.setAllLayers(on)} onInvert={() => engine()?.invertLayers()} what="layers" />}
          </SectionHead>
          <div className="space-y-1">
            {layerMatches.map((l) => (
              <CheckRow key={l.key} checked={st.layer[l.key] !== false} onChange={(v) => engine()?.setLayer(l.key, v)}>
                <span className="h-3 w-3 shrink-0 rounded-sm border border-black/10" style={{ background: l.color }} /> {l.label}
              </CheckRow>
            ))}
          </div>
          {profile.opacity && !searching && (
            <>
              <div className="mt-3 flex items-center gap-3 text-sm">
                <span className="w-28 shrink-0 text-zinc-600 dark:text-zinc-400">{profile.opacity.label}</span>
                <input type="range" aria-label={profile.opacity.label} min={profile.opacity.min ?? 10} max={100} value={st.opacity} onChange={(e) => engine()?.setOpacity(+e.target.value)} className="flex-1 accent-teal-600" />
                <span className="w-10 text-right font-mono text-xs text-zinc-500">{st.opacity}%</span>
              </div>
              <p className="mt-1 text-xs text-zinc-400">{profile.opacity.min === 0 ? "Below 60% you can mark structures inside. Raise it to 60% or more to mark the layer itself." : "Below 60% you can mark structures inside."}</p>
            </>
          )}
        </section>
      )}

      {(regionMatches.length > 0 || (profile.sides && !searching)) && (
        <section>
          <SectionHead icon={Move3d} title={profile.regions.length > 0 ? (searching ? "Regions" : profile.regionsTitle) : "Side"}>
            {!searching && profile.regions.length > 0 && <AllNoneInvert onAll={(on) => engine()?.setAllRegions(on)} onInvert={() => engine()?.invertRegions()} what="regions" />}
          </SectionHead>
          {regionMatches.length > 0 && (
            <div className="grid grid-cols-2 gap-x-2 gap-y-1">
              {regionMatches.map((r) => (
                <CheckRow key={r.key} checked={st.region[r.key] !== false} onChange={(v) => engine()?.setRegion(r.key, v)}>
                  {r.label}
                </CheckRow>
              ))}
            </div>
          )}
          {profile.sides && !searching && (
            <div className="mt-3 flex flex-wrap items-center gap-2 text-sm">
              <span className="text-zinc-500">Side</span>
              <CheckRow inline checked={st.side.L} onChange={(v) => engine()?.setSide("L", v)}>
                Left
              </CheckRow>
              <CheckRow inline checked={st.side.R} onChange={(v) => engine()?.setSide("R", v)}>
                Right
              </CheckRow>
            </div>
          )}
        </section>
      )}

      {structures && matches.length > 0 && (
        <section>
          <SectionHead icon={ListTree} title={`${structures.title} · ${matches.length}`}>
            {!searching && <AllNoneInvert onAll={(on) => engine()?.setAllParts(on)} onInvert={() => engine()?.invertParts(keys)} what="structures" />}
          </SectionHead>
          <p className="mb-2 text-xs text-zinc-400">Tick to show or hide. Click a name to show only that structure and zoom to it.</p>
          {structures.groups.map((g) => {
            const mine = matches.filter((i) => i.group === g.key);
            return mine.length ? <Group key={g.key} label={g.label} items={mine} profile={profile} st={st} engine={engine} countByPart={countByPart} startOpen={listed.length < FOLD_FROM} forceOpen={searching} /> : null;
          })}
        </section>
      )}
    </div>
  );
}

function Group({ label, items, profile, st, engine, countByPart, startOpen, forceOpen }: { label: string; items: StructureDef[]; profile: OrganProfile; st: EngineState; engine: () => AnatomyEngine | null; countByPart: Record<string, number>; startOpen: boolean; forceOpen: boolean }) {
  const [opened, setOpened] = useState(startOpen);
  const open = opened || forceOpen;
  const on = items.filter((i) => !st.hiddenParts[i.key]).length;
  return (
    <div className="mb-2">
      <div className="flex items-center gap-2 rounded-lg px-2 py-1 hover:bg-zinc-50 dark:hover:bg-zinc-800">
        <input
          type="checkbox"
          aria-label={`Show all of ${label}`}
          checked={on === items.length}
          ref={(el) => {
            if (el) el.indeterminate = on > 0 && on < items.length;
          }}
          onChange={() => engine()?.setPartsVisible(items.map((i) => i.key), on < items.length)}
          className="h-4 w-4 shrink-0 accent-teal-600"
        />
        <button type="button" disabled={forceOpen} aria-expanded={open} onClick={() => setOpened(!opened)} className="flex min-w-0 flex-1 items-center gap-1 text-left text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
          <span className="min-w-0 flex-1 truncate">{label}</span>
          <span className="font-mono text-[11px] font-normal text-zinc-400">
            {on}/{items.length}
          </span>
          {!forceOpen && <ChevronRight className={cn("h-3.5 w-3.5 shrink-0 transition-transform", open && "rotate-90")} aria-hidden />}
        </button>
      </div>
      {open &&
        items.map((i) => {
          const layer = profile.layers.find((l) => l.key === (i.layer ?? i.group));
          return (
            <div key={i.key} className="flex items-center gap-2 rounded-lg py-1 pl-5 pr-2 text-sm hover:bg-zinc-50 dark:hover:bg-zinc-800">
              <input type="checkbox" aria-label={`Show ${i.label}`} checked={!st.hiddenParts[i.key]} onChange={(e) => engine()?.setPartsVisible([i.key], e.target.checked)} className="h-4 w-4 shrink-0 accent-teal-600" />
              <span className="h-3 w-3 shrink-0 rounded-sm border border-black/10" style={{ background: i.color ?? layer?.color ?? "#ccc" }} />
              <button type="button" onClick={() => engine()?.isolateParts([i.key])} className="min-w-0 flex-1 truncate text-left text-zinc-700 hover:text-(--accent-text) dark:text-zinc-300" title={`Show only ${i.label} and zoom to it`}>
                {i.label}
              </button>
              {layer && st.layer[layer.key] === false && (
                <span className="shrink-0 rounded-full bg-zinc-100 px-1.5 text-[11px] text-zinc-500 dark:bg-zinc-800" title={`The layer “${layer.label}” is turned off above`}>
                  layer off
                </span>
              )}
              {countByPart[i.key] ? (
                <span className="rounded-full bg-amber-100 px-1.5 text-[11px] font-semibold text-amber-800 dark:bg-amber-950 dark:text-amber-300" title="Findings on this structure">
                  {countByPart[i.key]}
                </span>
              ) : null}
            </div>
          );
        })}
    </div>
  );
}

function SmallButton({ onClick, title, children }: { onClick: () => void; title: string; children: React.ReactNode }) {
  return (
    <button type="button" onClick={onClick} title={title} className={buttonClass("secondary", "sm", "h-7 px-2 text-xs")}>
      {children}
    </button>
  );
}

function AllNoneInvert({ onAll, onInvert, what }: { onAll: (on: boolean) => void; onInvert: () => void; what: string }) {
  return (
    <span className="flex gap-1">
      <SmallButton onClick={() => onAll(true)} title={`Show all ${what}`}>
        All
      </SmallButton>
      <SmallButton onClick={() => onAll(false)} title={`Hide all ${what}`}>
        None
      </SmallButton>
      <SmallButton onClick={onInvert} title={`Swap shown and hidden ${what}`}>
        Invert
      </SmallButton>
    </span>
  );
}

function SectionHead({ icon: Icon, title, children }: { icon: React.ComponentType<{ className?: string }>; title: string; children?: React.ReactNode }) {
  return (
    <div className="mb-2 flex min-h-7 items-center justify-between gap-2">
      <SectionTitle icon={Icon}>{title}</SectionTitle>
      {children}
    </div>
  );
}

function SectionTitle({ icon: Icon, children }: { icon: React.ComponentType<{ className?: string }>; children: React.ReactNode }) {
  return (
    <h3 className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-zinc-500">
      <Icon className="h-3.5 w-3.5" /> {children}
    </h3>
  );
}

export function CheckRow({ checked, onChange, children, inline }: { checked: boolean; onChange: (v: boolean) => void; children: React.ReactNode; inline?: boolean }) {
  return (
    <label className={cn("flex cursor-pointer items-center gap-2 rounded-lg text-sm text-zinc-700 hover:bg-zinc-50 dark:text-zinc-300 dark:hover:bg-zinc-800", inline ? "px-1.5 py-1" : "px-2 py-1.5")}>
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className="h-4 w-4 accent-teal-600" />
      {children}
    </label>
  );
}
