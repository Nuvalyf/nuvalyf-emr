import { describe, expect, it } from "vitest";
import { changeSelection, isShown, matchesSearch, type Selection } from "@/features/models3d/layer-selection";
import { ORGAN_PROFILES } from "@/features/models3d/organ-profiles";

const items = [
  { key: "a1", group: "a" },
  { key: "a2", group: "a" },
  { key: "b1", group: "b" },
];
const shown = (s: Selection, list = items) => list.filter((i) => isShown(i, s)).map((i) => i.key);

describe("layer search", () => {
  it("matches every word in any order, ignoring case and accents", () => {
    expect(matchesSearch("NERVE median", "Median nerve", "Spinal & peripheral nerves")).toBe(true);
    expect(matchesSearch("  c5 ", "Vertebra C5")).toBe(true);
    expect(matchesSearch("meniere", "Ménière")).toBe(true);
    expect(matchesSearch("median artery", "Median nerve")).toBe(false);
  });
});

describe("layer selection", () => {
  const start: Selection = { layer: { a: true, b: false, empty: true }, hiddenParts: { a2: true } };

  it("inverts what is shown, and twice returns to the start", () => {
    const once = changeSelection(items, start, "invert");
    expect(shown(once)).toEqual(["a2", "b1"]);
    expect(once.layer).toEqual({ a: true, b: true, empty: true });
    expect(shown(changeSelection(items, once, "invert"))).toEqual(["a1"]);
    expect(start.hiddenParts).toEqual({ a2: true });
  });

  it("changes only the structures found by a search", () => {
    expect(shown(changeSelection(items, start, "invert", ["a1"]))).toEqual([]);
    expect(shown(changeSelection(items, start, "show", ["b1"]))).toEqual(["a1", "b1"]);
    expect(shown(changeSelection(items, start, "hide", ["b1"]))).toEqual(["a1"]);
  });

  it("shows one structure of a layer that was off without the rest of it", () => {
    const off: Selection = { layer: { a: false, b: true }, hiddenParts: {} };
    expect(shown(changeSelection(items, off, "show", ["a2"]))).toEqual(["a2", "b1"]);
  });

  it("turns an emptied layer off, ready to be shown whole", () => {
    const none = changeSelection(items, start, "hide");
    expect(none).toEqual({ layer: { a: false, b: false, empty: true }, hiddenParts: {} });
  });

  it("is offered for the brain only, whose structures are grouped by layer", () => {
    const searchable = Object.values(ORGAN_PROFILES).filter((p) => p.layerSearch);
    expect(searchable.map((p) => p.organKey)).toEqual(["neuro"]);
    const p = ORGAN_PROFILES.neuro;
    const list = p.structures!.items;
    const layers = p.layers.map((l) => l.key);
    for (const i of list) expect(layers).toContain(i.group);
    const s: Selection = { layer: Object.fromEntries(p.layers.map((l) => [l.key, l.def])), hiddenParts: {} };
    const once = changeSelection(list, s, "invert");
    expect(new Set(list.filter((i) => isShown(i, once)).map((i) => i.group))).toEqual(new Set(["skull", "meninges", "sulci", "nuclei"]));
    expect(shown(changeSelection(list, once, "invert"), list)).toEqual(shown(s, list));
  });
});
