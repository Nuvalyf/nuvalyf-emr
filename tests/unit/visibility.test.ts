import { describe, expect, it } from "vitest";
import { invertVisibility, type ShownPart, type Visibility } from "@/features/models3d/visibility";

const parts: ShownPart[] = [
  { listKey: "femur", layer: "bone", region: "thigh" },
  { listKey: "tibia", layer: "bone", region: "knee" },
  { listKey: "acl", layer: "ligament", region: "knee" },
  { listKey: "acl", layer: "ligament", region: "knee" }, // the other side
  { listKey: "fascia_lata", layer: "fascia", region: "thigh" },
];
const all = (): Visibility => ({ layer: { bone: true, ligament: true, fascia: true }, region: { thigh: true, knee: true }, hiddenParts: {} });
const shown = (v: Visibility) => [...new Set(parts.filter((p) => !v.hiddenParts[p.listKey] && v.layer[p.layer] && v.region[p.region]).map((p) => p.listKey))].sort();

describe("invertVisibility", () => {
  it("after showing only one structure, shows everything but that one", () => {
    const only = { ...all(), hiddenParts: { femur: true, tibia: true, fascia_lata: true } };
    expect(shown(only)).toEqual(["acl"]);
    expect(shown(invertVisibility(parts, only))).toEqual(["fascia_lata", "femur", "tibia"]);
  });

  it("shows only the layer that was switched off, with only that layer ticked", () => {
    const v = invertVisibility(parts, { ...all(), layer: { bone: false, ligament: true, fascia: true } });
    expect(shown(v)).toEqual(["femur", "tibia"]);
    expect(v.layer).toEqual({ bone: true, ligament: false, fascia: false });
  });

  it("goes back to the same picture when used twice, whatever was hidden", () => {
    for (let bits = 0; bits < 512; bits++) {
      const on = (i: number) => !(bits & (1 << i));
      const v: Visibility = { layer: { bone: on(0), ligament: on(1), fascia: on(2) }, region: { thigh: on(3), knee: on(4) }, hiddenParts: {} };
      ["femur", "tibia", "acl", "fascia_lata"].forEach((k, i) => !on(5 + i) && (v.hiddenParts[k] = true));
      const once = invertVisibility(parts, v);
      expect([...shown(v), ...shown(once)].sort()).toEqual(["acl", "fascia_lata", "femur", "tibia"]);
      expect(shown(invertVisibility(parts, once))).toEqual(shown(v));
    }
  });
});
