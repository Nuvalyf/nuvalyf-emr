import { readFileSync } from "fs";
import { describe, expect, it } from "vitest";
import { ageText, childShape } from "@/features/models3d/child-shape";
import { sceneText } from "@/features/models3d/condition-models";
import { ORGAN_PROFILES } from "@/features/models3d/organ-profiles";
import { MESH_NAME_PATTERN } from "@/features/models3d/point-rules";

const KEYS = ["oncology", "hepatology", "infectious-diseases", "pediatrics", "podiatry"] as const;

/** Meshes of an installed model: name and glTF extras. */
function meshes(organKey: string) {
  const b = readFileSync(`public/3d-models/organs/${organKey}/model.glb`);
  const j = JSON.parse(b.subarray(20, 20 + b.readUInt32LE(12)).toString("utf8")) as { nodes: { name: string; mesh?: number; extras?: Record<string, unknown> }[] };
  return j.nodes.filter((n) => n.mesh !== undefined);
}

describe.each(KEYS)("%s model", (key) => {
  const profile = ORGAN_PROFILES[key];
  const scenes = profile.scenes!;
  const parts = meshes(key).map((n) => ({ name: n.name, info: profile.classify(n.name, n.extras ?? {}) }));
  const pictures = scenes.flatMap((s) => s.stages.map((st, i) => ({ scene: s, normal: st.normal, id: `${s.key}/${i + 1}` })));
  const opacity = (shown: Record<string, number> | undefined, id: string) => shown?.[id] ?? shown?.[id.split("/")[0]] ?? 0;

  it("recognises every mesh, with a name a finding can be stored under", () => {
    for (const p of parts) {
      expect(p.info, p.name).not.toBeNull();
      expect(p.name).toMatch(MESH_NAME_PATTERN);
      expect(profile.layers.map((l) => l.key)).toContain(p.info!.layer);
    }
    expect(new Set(parts.map((p) => p.name)).size).toBe(parts.length);
  });

  it("lists every healthy structure, and no structure or view the file lacks", () => {
    const healthy = new Set(parts.filter((p) => !p.info!.lesion).map((p) => p.info!.partKey));
    expect(profile.structures!.items.map((i) => i.key).sort()).toEqual([...healthy].sort());
    for (const v of profile.customViews!) for (const k of [...v.target, ...(v.hideParts ?? [])]) expect(healthy, `${v.key}`).toContain(k);
  });

  it("shows the disease in every stage of every condition, for the sex it needs", () => {
    const known = new Set([...scenes.map((s) => s.key), ...pictures.map((p) => p.id)]);
    for (const p of parts) for (const k of Object.keys(p.info!.scenes ?? {})) expect(known, p.name).toContain(k);
    for (const { scene, normal, id } of pictures) {
      const sex = scene.sex ?? "male";
      const hidden = profile.variants?.options.find((o) => o.key === sex)?.hideParts ?? [];
      const visible = parts.filter((p) => opacity(p.info!.scenes, id) > 0 && !hidden.includes(p.info!.partKey));
      expect(visible.length, id).toBeGreaterThan(0);
      expect(visible.some((p) => p.info!.lesion), id).toBe(!normal);
    }
  });

  it("has complete wording, a camera and a cut for every stage", () => {
    expect(new Set(scenes.map((s) => s.key)).size).toBe(scenes.length);
    for (const s of scenes) {
      expect(`${s.key}/${s.stages.length}`.length).toBeLessThanOrEqual(40);
      expect(s.about.length, s.key).toBeGreaterThan(10);
      expect(s.plain[1].length, s.key).toBeGreaterThan(30);
      expect(s.conditions.length, s.key).toBeGreaterThan(0);
      expect(s.stages[s.start - 1], s.key).toBeDefined();
      for (const st of s.stages) {
        expect(st.label.length).toBeGreaterThan(0);
        for (const v of [...st.view.at, ...st.view.size, ...st.view.dir, ...Object.values(st.cut)]) expect(Number.isFinite(v), `${s.key} ${st.label}`).toBe(true);
        expect(Object.keys(st.cut).length).toBeGreaterThan(0);
      }
    }
  });

  it("offers the diagnoses of a condition on its lesions", () => {
    for (const s of scenes) {
      const p = parts.find((x) => x.info!.partKey === `disease_${s.key}`);
      if (p) expect(profile.conditions({ layer: "disease", region: "", partKey: p.info!.partKey, structure: "" })).toEqual(expect.arrayContaining(s.conditions));
    }
  });
});

describe("condition models", () => {
  it("puts the diagnoses of the picture on screen first, only where they fit", () => {
    const list = (region: string, partKey: string) => ORGAN_PROFILES.pediatrics.conditions({ layer: "frame", region, partKey, structure: "" });
    expect(list("fracture/2", "arm_bones")[0]).toBe("Buckle (torus) fracture");
    expect(list("fracture/2", "arm_bones").some((c) => /hydrocephalus/i.test(c))).toBe(false);
    expect(list("fracture/2", "liver")).not.toContain("Greenstick fracture");
  });

  it("chooses the body from the patient's sex", () => {
    const v = ORGAN_PROFILES.oncology.variants!;
    expect(v.forSex("female")).toBe("female");
    expect(v.options.find((o) => o.key === "male")!.hideParts).toEqual(expect.arrayContaining(["uterus_cervix", "breasts"]));
    // The atlas has one skin: it stays for both.
    for (const o of v.options) expect(o.hideParts).not.toContain("skin");
  });

  it("describes the picture for the PDF", () => {
    const scenes = ORGAN_PROFILES.pediatrics.scenes;
    expect(sceneText(scenes, "fracture", 2)!.caption).toBe("Broken forearm · Type 2: Greenstick: bent, not snapped");
    expect(sceneText(scenes, "fracture", 9)).toBeNull();
    expect(sceneText(scenes, "nothing", 1)).toBeNull();
    expect(sceneText(undefined, "fracture", 1)).toBeNull();
  });
});

describe("podiatry", () => {
  const profile = ORGAN_PROFILES.podiatry;
  const hidden = (key: string) => new Set(profile.variants!.options.find((o) => o.key === key)!.hideParts);

  it("shows one foot at a time, and both hold the same", () => {
    const parts = meshes("podiatry").map((n) => profile.classify(n.name, n.extras ?? {})!);
    const left = parts.filter((p) => !hidden("left").has(p.partKey));
    const right = parts.filter((p) => !hidden("right").has(p.partKey));
    expect(left.length + right.length).toBe(parts.length);
    expect(left.every((p) => p.side === "L") && right.every((p) => p.side === "R")).toBe(true);
    expect(right.map((p) => p.structure).sort()).toEqual(left.map((p) => p.structure).sort());
    expect(profile.variants!.forSex("female", 40)).toBe("left");
  });

  it("records a finding on the foot it was marked on", () => {
    expect(profile.sideOptions!({ side: "L", partKey: "talus" })).toEqual(["Left", "Bilateral"]);
    expect(profile.sideOptions!({ side: "R", partKey: "right_talus" })).toEqual(["Right", "Bilateral"]);
  });

  it("offers the diagnosis of the stage on screen first, on either foot", () => {
    const first = (region: string, partKey: string) => profile.conditions({ layer: "bone", region, partKey, structure: "" })[0];
    expect(first("anklefx/3", "fibula")).toBe("Fibula fracture above the ankle joint (Weber C)");
    expect(first("anklefx/3", "right_fibula")).toBe("Fibula fracture above the ankle joint (Weber C)");
    expect(first("ulcer/1", "skin")).toBe("Pre-ulcerative callus");
    for (const s of profile.scenes!) for (const st of s.stages) if (!st.normal) expect(s.conditions, `${s.key} ${st.label}`).toContain(st.dx);
  });

  it("explains the stage on screen to the patient, not the condition in general", () => {
    expect(sceneText(profile.scenes, "ulcer", 1)!.plain).toMatch(/This is a warning/);
    expect(sceneText(profile.scenes, "ulcer", 2)!.plain).toMatch(/worn a hole/);
    expect(sceneText(profile.scenes, "bunion", 1)!.help).toBeUndefined();
    expect(sceneText(profile.scenes, "bunion", 3)!.help!.length).toBeGreaterThan(0);
  });
});

describe("child shape", () => {
  it("stands on the soles at the median height of the age", () => {
    const s = childShape("male", 5);
    expect(s.heightMm).toBe(1089);
    expect(s.toBody({ x: 0, y: 0, z: 0 }).y).toBeCloseTo(0, 6);
    expect(s.toBody({ x: 0, y: 1.713, z: 0 }).y).toBeCloseTo(1.089, 4);
  });

  it("matches the approved prototype", () => {
    // growth.js of the prototype, boy of 5: atlas (30, 700, 50) → (26.196, 474.777, 43.659) from its own origin.
    const s = childShape("male", 5);
    const a = s.toBody({ x: 0.03, y: 1.555, z: 0.05 });
    const b = s.toBody({ x: -0.2, y: 0.955, z: -0.02 });
    // Heights are kept in whole millimetres here, so allow a twentieth of a millimetre.
    expect(a.x).toBeCloseTo(0.026196, 4);
    expect(a.z).toBeCloseTo(0.043659, 4);
    expect(a.y - b.y).toBeCloseTo((474.777 - 68.955) / 1000, 4);
  });

  it("returns every point to where it was stored, at every age", () => {
    for (let age = 0; age <= 18; age++)
      for (const sex of ["male", "female", "other"]) {
        const s = childShape(sex, age);
        for (const p of [{ x: 0.03, y: 1.555, z: 0.05 }, { x: -0.25, y: 0.99, z: -0.013 }, { x: 0.02, y: 1.05, z: 0.1 }, { x: 0.1, y: 0.05, z: 0.08 }]) {
          const q = s.toModel(s.toBody(p));
          for (const k of ["x", "y", "z"] as const) expect(q[k], `${sex} ${age}`).toBeCloseTo(p[k], 5);
        }
      }
  });

  it("copes with unknown and adult ages", () => {
    expect(childShape("male", null).age).toBe(5);
    expect(childShape("female", 45).age).toBe(18);
    expect([ageText(0), ageText(1), ageText(7)]).toEqual(["newborn", "1 year", "7 years"]);
  });
});
