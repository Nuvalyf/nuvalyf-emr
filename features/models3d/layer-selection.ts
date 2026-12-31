// Search and bulk changes in a searchable Layers tab (Brain & nerves), where
// structures are grouped by layer. Pure functions, shared by the viewer and its tests.

export type SelectionChange = "show" | "hide" | "invert";
export type Selection = { layer: Record<string, boolean>; hiddenParts: Record<string, boolean> };
type Item = { key: string; group: string };

/** Every word of the query occurs in one of the texts, in any order, ignoring case and accents. */
export function matchesSearch(query: string, ...texts: string[]): boolean {
  const plain = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  const text = plain(texts.join(" "));
  return plain(query).split(/\s+/).every((word) => text.includes(word));
}

export function isShown(item: Item, s: Selection): boolean {
  return !s.hiddenParts[item.key] && s.layer[item.group] !== false;
}

/**
 * Shows, hides or inverts structures (keys: only these). items are all
 * structures of the list. A structure counts as shown only while its layer is
 * on: showing one turns its layer on without the rest of it, and a layer with
 * nothing left to show is turned off.
 */
export function changeSelection(items: Item[], s: Selection, change: SelectionChange, keys?: string[]): Selection {
  const chosen = keys && new Set(keys);
  const layer = { ...s.layer };
  const hiddenParts = { ...s.hiddenParts };
  const shown = new Map(
    items.map((i) => {
      const now = isShown(i, s);
      return [i.key, chosen && !chosen.has(i.key) ? now : change === "invert" ? !now : change === "show"];
    }),
  );
  for (const i of items) {
    if (shown.get(i.key)) delete hiddenParts[i.key];
    else hiddenParts[i.key] = true;
  }
  for (const group of new Set(items.map((i) => i.group))) {
    const mine = items.filter((i) => i.group === group);
    layer[group] = mine.some((i) => shown.get(i.key));
    // An empty layer is simply off, so turning it on shows all of it again.
    if (!layer[group]) for (const i of mine) delete hiddenParts[i.key];
  }
  return { layer, hiddenParts };
}
