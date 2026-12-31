// Inverting what a 3D model shows. A structure shows when it is ticked and both
// its layer and its region are on; afterwards exactly the others show.

export type ShownPart = { listKey: string; layer: string; region: string };
export type Visibility = { layer: Record<string, boolean>; region: Record<string, boolean>; hiddenParts: Record<string, boolean> };

export function invertVisibility(parts: ShownPart[], now: Visibility): Visibility {
  const shown = new Set(parts.filter((p) => !now.hiddenParts[p.listKey] && now.layer[p.layer] !== false && now.region[p.region] !== false).map((p) => p.listKey));
  const wanted = parts.filter((p) => !shown.has(p.listKey));
  const layers = new Set(wanted.map((p) => p.layer));
  const regions = new Set(wanted.map((p) => p.region));
  const next: Visibility = { layer: {}, region: {}, hiddenParts: {} };
  // The ticks say what is on screen: a layer or region with nothing left to show goes off.
  // With nothing to show at all they stay on and every structure is unticked.
  for (const k of Object.keys(now.layer)) next.layer[k] = !wanted.length || layers.has(k);
  for (const k of Object.keys(now.region)) next.region[k] = !wanted.length || regions.has(k);
  for (const p of parts) if (shown.has(p.listKey) && next.layer[p.layer] !== false && next.region[p.region] !== false) next.hiddenParts[p.listKey] = true;
  return next;
}
