import { readFileSync } from "fs";
import { describe, expect, it } from "vitest";
import type { OrganKey } from "@/features/models3d/organ-catalog";
import { ORGAN_PROFILES, type PartInfo, type StructureDef } from "@/features/models3d/organ-profiles";
import { MESH_NAME_PATTERN, anatomySchema } from "@/features/models3d/point-rules";
import { SEARCH_ALIASES, matchesSearch, searchStructures } from "@/features/models3d/structure-search";

type Node = { name: string; mesh?: number; extras?: Record<string, unknown> };
type Gltf = { nodes: Node[]; meshes: { primitives: { attributes: { POSITION: number } }[] }[]; accessors: { min: number[]; max: number[] }[] };

function parts(organ: OrganKey) {
  const b = readFileSync(`public/3d-models/organs/${organ}/model.glb`);
  const j = JSON.parse(b.subarray(20, 20 + b.readUInt32LE(12)).toString("utf8")) as Gltf;
  return j.nodes
    .filter((n) => n.mesh !== undefined)
    .map((n) => {
      const box = j.accessors[j.meshes[n.mesh!].primitives[0].attributes.POSITION];
      return { node: n, info: ORGAN_PROFILES[organ].classify(n.name, n.extras ?? {}), centre: box.min.map((v, k) => (v + box.max[k]) / 2) };
    });
}
const NEW = ["hematology", "rheumatology", "immunology"] as const;
const models = Object.fromEntries(NEW.map((k) => [k, parts(k)])) as Record<(typeof NEW)[number], ReturnType<typeof parts>>;
const named = (organ: (typeof NEW)[number], name: string): PartInfo => models[organ].find((p) => p.info?.structure === name)!.info!;
const ask = (organ: (typeof NEW)[number], name: string) => {
  const i = named(organ, name);
  return ORGAN_PROFILES[organ].conditions({ layer: i.layer, region: i.region ?? "", partKey: i.partKey, structure: i.structure });
};

describe.each(NEW)("%s model", (organ) => {
  const p = ORGAN_PROFILES[organ];
  const all = models[organ];

  it("has every part of the approved page, each in a known layer, region and list group", () => {
    expect(all).toHaveLength({ hematology: 228, rheumatology: 890, immunology: 242 }[organ]);
    const layers = p.layers.map((l) => l.key);
    const regions = p.regions.map((r) => r.key);
    const groups = p.structures!.groups.map((g) => g.key);
    for (const { node, info } of all) {
      expect(info, node.name).not.toBeNull();
      expect(layers, node.name).toContain(info!.layer);
      expect(regions, node.name).toContain(info!.region);
      expect(groups, node.name).toContain(info!.group ?? (p.structures!.fromModel === "layer" ? info!.layer : info!.region));
    }
    expect([...new Set(all.map((x) => x.info!.layer))].sort()).toEqual([...layers].sort());
  });

  it("names the side each part really lies on (+X is the patient's left)", () => {
    for (const { node, info, centre } of all) if (info!.side !== "M") expect(info!.side, node.name).toBe(centre[0] > 0 ? "L" : "R");
  });

  it("has mesh names and structures a finding can be saved with", () => {
    expect(new Set(all.map((x) => x.node.name)).size).toBe(all.length);
    for (const { node, info } of all) {
      expect(node.name).toMatch(MESH_NAME_PATTERN);
      const zero = { x: 0, y: 0, z: 0 };
      const layer = p.layers.find((l) => l.key === info!.layer)!;
      const region = p.regions.find((r) => r.key === info!.region)!;
      expect(anatomySchema.safeParse({ structure: info!.structure, side: "Left", region: region.label, regionKey: region.key, tissue: layer.label, tissueKey: layer.key, partKey: info!.partKey, onCutSurface: false, coordinatesMm: zero, normal: zero }).success, node.name).toBe(true);
    }
  });

  it("offers its own conditions for every structure, without repeats", () => {
    for (const { info } of all) {
      const list = p.conditions({ layer: info!.layer, region: info!.region!, partKey: info!.partKey, structure: info!.structure });
      expect(list.length, info!.structure).toBeGreaterThan(3);
      expect(new Set(list).size, info!.structure).toBe(list.length);
    }
  });

  it("points its clinical views, presets and opacity at parts that show in them", () => {
    const layers = p.layers.map((l) => l.key);
    for (const x of p.presets) for (const l of x.layers) expect(layers).toContain(l);
    for (const l of [p.opacity!.layer, ...(p.opacity!.also ?? [])]) expect(layers).toContain(l);
    const open = p.presets.find((x) => x.key === p.defaultPreset)!.layers;
    for (const v of p.customViews!) {
      for (const l of v.hideLayers ?? []) expect(layers, v.key).toContain(l);
      for (const t of v.target) {
        const mine = all.filter((x) => x.info!.partKey === t && (!v.side || x.info!.side === v.side));
        expect(mine.length, `${v.key}: ${t}`).toBeGreaterThan(0);
        for (const { info } of mine) {
          expect(open.includes(info!.layer) && !(v.hideLayers ?? []).includes(info!.layer), `${v.key} hides the layer of ${t}`).toBe(true);
          expect((v.hideRegions ?? []).includes(info!.region!), `${v.key} hides the region of ${t}`).toBe(false);
        }
      }
    }
    expect(new Set(p.customViews!.map((v) => v.key)).size).toBe(p.customViews!.length);
    const labels = [...p.presets, ...p.customViews!].map((x) => x.label);
    expect(new Set(labels).size).toBe(labels.length);
  });
});

describe("clinical content", () => {
  it("files structures where a doctor expects them", () => {
    expect(named("rheumatology", "Tensor fasciae latae").layer).toBe("muscle");
    expect(named("rheumatology", "Nucleus pulposus L4-L5")).toMatchObject({ layer: "cartilage", region: "spine" });
    expect(named("rheumatology", "Crural fascia").layer).toBe("fascia");
    // An enveloping fascia in any other layer would hide the bones and joints under it.
    for (const { info } of models.rheumatology) if (/\bfascia\b/i.test(info!.structure)) expect(info!.layer, info!.structure).toBe("fascia");
    expect(named("rheumatology", "Palmar aponeurosis").layer).toBe("fascia");
    expect(named("rheumatology", "Plantar aponeurosis").layer).toBe("tendon");
    expect(named("rheumatology", "Calcaneal tendon").region).toBe("ankle_foot");
    expect(named("hematology", "Subaortic nodes").region).toBe("pelvis_groin");
    expect(named("hematology", "Lateral aortic nodes").region).toBe("abdomen");
    expect(named("immunology", "Costal cartilage of first rib").layer).toBe("cartilage");
    expect(named("immunology", "Meso-appendix").layer).toBe("appendix");
  });

  it("offers conditions that fit the structure", () => {
    expect(ask("hematology", "Hip bone")[0]).toMatch(/iliac crest/);
    expect(ask("hematology", "Spleen")).toContain("Splenic infarct");
    expect(ask("hematology", "Hepatic portal vein")[0]).toBe("Portal or splenic vein thrombosis");
    expect(ask("hematology", "Supraclavicular nodes")[0]).toMatch(/Virchow/);
    expect(ask("rheumatology", "Sacrum")).toContain("Sacroiliitis");
    expect(ask("rheumatology", "First metatarsal bone")).toContain("Podagra (gout of the great toe)");
    expect(ask("rheumatology", "Upper canine")).not.toContain("Rheumatoid arthritis");
    expect(ask("rheumatology", "Medial meniscus")).toContain("Meniscal degeneration");
    expect(ask("immunology", "Left lobe of thymus")).toContain("Myasthenia gravis-associated change");
    expect(ask("immunology", "Vermiform appendix")).toContain("Acute appendicitis");
  });
});

describe("structure search", () => {
  const list = (organ: OrganKey): StructureDef[] => {
    const p = ORGAN_PROFILES[organ];
    if (!p.structures!.fromModel) return p.structures!.items;
    return parts(organ).flatMap(({ info }) => (info ? [{ key: p.listKey?.(info) ?? info.partKey, label: info.structure, group: info.group ?? info.region ?? "", layer: info.layer }] : []));
  };
  const find = (organ: OrganKey, q: string) => {
    const p = ORGAN_PROFILES[organ];
    const label = (l: { key: string; label: string }[]) => (k: string) => l.find((x) => x.key === k)?.label ?? "";
    return new Set(searchStructures(list(organ), q, { group: label(p.structures!.groups), layer: label(p.layers) }).map((i) => i.label));
  };

  it("finds abbreviations, either spelling, and words in any order", () => {
    expect([...find("rheumatology", "ACL")]).toEqual(["Anterior cruciate ligament"]);
    expect(find("hematology", "celiac")).toContain("Coeliac nodes");
    expect(find("hematology", "SVC")).toContain("Superior vena cava");
    expect(find("rheumatology", "sacroiliac")).toContain("Posterior sacro-iliac ligament");
    expect([...find("rheumatology", "disc l4-l5")]).toContain("Intervertebral disc L4-L5");
    expect(find("heart", "mitral")).toContain("Posterior leaflet of left atrioventricular valve");
    expect(find("msk", "biceps")).toContain("Long head of biceps brachii");
    expect(matchesSearch("Femur", "")).toBe(true);
    expect(find("immunology", "zzz").size).toBe(0);
  });

  it("finds everything in a layer or region by its name", () => {
    expect(find("rheumatology", "bursae")).toContain("Suprapatellar bursa");
    expect(find("hematology", "groin")).toContain("Obturator nodes");
  });

  it("has no alias that leads nowhere", () => {
    const names = (["msk", "rheumatology", "hematology", "immunology", "heart", "lungs", "nose-tongue", "kidney"] as const).flatMap((o) => list(o).map((i) => i.label));
    for (const alias of Object.keys(SEARCH_ALIASES)) expect(names.some((n) => matchesSearch(n, alias)), alias).toBe(true);
  });

  it("gives every organ a searchable list", () => {
    for (const p of Object.values(ORGAN_PROFILES)) expect(p.structures && (p.structures.fromModel || p.structures.items.length > 0), p.organKey).toBeTruthy();
  });
});
