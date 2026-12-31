import { readFileSync } from "fs";
import { describe, expect, it } from "vitest";
import { ORGAN_CATALOG, ORGAN_KEYS } from "@/features/models3d/organ-catalog";
import { ORGAN_PROFILES, structureWithSide } from "@/features/models3d/organ-profiles";
import { CYCLE_DAYS, cycleStructure } from "@/features/models3d/specialty-profiles";

/** Meshes of an installed model: name and glTF extras. */
function meshes(organKey: string) {
  const b = readFileSync(`public/3d-models/organs/${organKey}/model.glb`);
  const j = JSON.parse(b.subarray(20, 20 + b.readUInt32LE(12)).toString("utf8")) as { nodes: { name: string; mesh?: number; extras?: Record<string, unknown> }[] };
  return j.nodes.filter((n) => n.mesh !== undefined);
}

describe("organ profiles", () => {
  it("recognises every part of the kidney, eye, endocrine, neuro and specialty model files, and lists no part they lack", () => {
    for (const key of ["kidney", "eye", "endocrine", "neuro", "male-reproductive", "maxillofacial", "skin", "pregnancy"] as const) {
      const p = ORGAN_PROFILES[key];
      const found = new Set(meshes(key).map((n) => p.classify(n.name, n.extras ?? {})?.partKey ?? `unknown: ${n.name}`));
      expect([...found].sort()).toEqual([...new Set(p.structures!.items.map((i) => i.key))].sort());
      const known = new Set(found);
      for (const v of p.customViews!) for (const k of [...v.target, ...(v.hideParts ?? []), ...(v.showParts ?? [])]) expect(known, `${key} ${v.key}`).toContain(k);
    }
  });

  it("reads endocrine names, sides and conditions", () => {
    const { endocrine } = ORGAN_PROFILES;
    expect(endocrine.classify("x", { source: "Suprarenal gland.l" })).toMatchObject({ label: "Adrenal gland (Left)", layer: "adrenal" });
    expect(endocrine.classify("x", { source: "Right lobe of thymus" })).toMatchObject({ structure: "Lobe of thymus", side: "R" });
    expect(endocrine.variants!.forSex("female")).toBe("female");
    // Every structure offers its own conditions, not only the generic ones.
    for (const p of [endocrine]) for (const i of p.structures!.items) expect(p.conditions({ layer: i.group, region: "", partKey: i.key, structure: i.label }).length, i.key).toBeGreaterThan(4);
  });

  it("reads brain and nerve names, sides and conditions, and opens on the whole body", () => {
    const p = ORGAN_PROFILES.neuro;
    expect(p.classify("x", { source: "Median nerve", side: "R" })).toMatchObject({ label: "Median nerve (Right)", side: "R", layer: "nerve" });
    expect(p.classify("x", { source: "Lat_Fis-post", side: "L" })).toMatchObject({ structure: "Lateral fissure (posterior ramus)", layer: "sulci" });
    expect(p.classify("x", { source: "Anterior occipital sulcus*", side: "L" })).toMatchObject({ structure: "Anterior occipital sulcus" });
    expect(p.classify("x", { source: "Vagus nerve (X)", side: "L" })).toMatchObject({ layer: "cranial" });
    expect(p.classify("x", { source: "Not a structure" })).toBeNull();
    expect(p.presets.find((x) => x.key === p.defaultPreset)!.layers).toEqual(expect.arrayContaining(["cortex", "cord", "nerve", "spine"]));
    const keys = p.structures!.items.map((i) => i.key);
    for (const v of p.customViews!) for (const t of v.target) expect(keys, `${v.key}: ${t}`).toContain(t);
    for (const i of p.structures!.items) expect(p.conditions({ layer: i.group, region: "", partKey: i.key, structure: i.label }).length, i.key).toBeGreaterThan(8);
  });

  it("shows only the parts of the chosen week or body, and offers conditions for every part", () => {
    for (const key of ["pregnancy", "skin"] as const) {
      const p = ORGAN_PROFILES[key];
      const all = p.structures!.items.map((i) => i.key);
      for (const o of p.variants!.options) {
        const shown = all.filter((k) => !o.hideParts.includes(k));
        expect(shown.length, `${key} ${o.key}`).toBeGreaterThan(10);
        for (const k of shown) expect(k.split("__")[1] ?? o.key, k).toBe(o.key);
      }
      expect(p.variants!.options.map((o) => o.key)).toContain(p.variants!.forSex("female", 30));
    }
    for (const key of ["male-reproductive", "maxillofacial", "skin", "pregnancy"] as const) {
      const p = ORGAN_PROFILES[key];
      for (const i of p.structures!.items) {
        const list = p.conditions({ layer: i.group, region: "", partKey: i.key, structure: i.label });
        expect(list.length, `${key} ${i.key}`).toBeGreaterThan(4);
        expect(new Set(list).size, `${key} ${i.key}`).toBe(list.length);
      }
    }
    const face = ORGAN_PROFILES.maxillofacial;
    expect(face.conditions({ layer: "facial_bones", region: "", partKey: "", structure: "Mandible, condyle" })[0]).toBe("Intracapsular (condylar head) fracture");
    expect(ORGAN_PROFILES.pregnancy.classify("x", { structure: "Placenta", side: "M", variant: "w20" })).toMatchObject({ partKey: "placenta__w20", layer: "placenta" });
  });

  it("names everything the menstrual cycle model can report, and has its model file", () => {
    const p = ORGAN_PROFILES["menstrual-cycle"];
    expect(p.viewer).toBe("cycle");
    expect(ORGAN_CATALOG["menstrual-cycle"].modelFile).toBe("/3d-models/organs/menstrual-cycle/model.json");
    const model = JSON.parse(readFileSync("public/3d-models/organs/menstrual-cycle/model.json", "utf8"));
    expect(Object.keys(model)).toEqual(expect.arrayContaining(["uterus", "vagina", "tubeL", "tubeR", "ovL", "ovR", "bone", "marrow"]));
    const keys = ["Endometrium", "Myometrium", "Uterine cavity", "Cervical canal", "Cervix", "Fundus of uterus", "Body of uterus", "Vagina", "isthmus", "ampulla", "fimbriae", "Dominant follicle", "Growing follicle", "Egg in cumulus", "Antral follicle", "Ruptured follicle", "Corpus luteum", "Corpus albicans", "Ovarian tissue", "ovary", "Released egg", "olig", "ofim", "meso", "sacrum", "coccyx", "ilium", "ischium", "pubis"];
    for (const key of keys) {
      const part = p.classify("", { structure: cycleStructure(key), side: "L" })!;
      expect(part, key).not.toBeNull();
      const list = p.conditions({ layer: part.layer, region: "", partKey: part.partKey, structure: part.structure });
      expect(list.length, key).toBeGreaterThan(4);
      expect(new Set(list).size, key).toBe(list.length);
    }
    expect(p.variants!.options.map((o) => CYCLE_DAYS[o.key])).toEqual([2, 12.6, 14.4, 21]);
    const follicle = p.classify("", { structure: "Corpus luteum", side: "L", variant: "luteal" })!;
    expect(follicle.partKey).toBe("corpus_luteum__luteal");
    expect(p.conditions({ layer: follicle.layer, region: "", partKey: follicle.partKey, structure: follicle.structure })[0]).toBe("Corpus luteum cyst");
    expect(p.classify("", { structure: "Ovary", side: "L", variant: "luteal" })!.partKey).toBe("ovary");
    expect(p.classify("", { structure: cycleStructure("ampulla"), side: "R" })).toMatchObject({ label: "Fallopian tube, ampulla (Right)", layer: "tube" });
  });

  it("has one profile per organ, each with the shared viewer settings", () => {
    for (const key of ORGAN_KEYS) {
      const p = ORGAN_PROFILES[key];
      expect(p.organKey).toBe(key);
      expect(p.layers.length).toBeGreaterThan(0);
      expect(p.views.map((v) => v.key)).toEqual(expect.arrayContaining(["front", "back", "left", "right", "top"]));
      expect(p.mmPerUnit).toBeGreaterThan(0);
    }
  });

  it("opens the dental chart with the gums fully see-through, and the skeleton around the glands faint", () => {
    expect(ORGAN_PROFILES.dentistry.opacity).toMatchObject({ layer: "gum", min: 0, initial: 0 });
    for (const [key, p] of Object.entries(ORGAN_PROFILES)) if (!["dentistry", "endocrine", "neuro", "pregnancy"].includes(key)) expect(p.opacity?.initial).toBeUndefined();
    expect(ORGAN_PROFILES.endocrine.opacity).toMatchObject({ layer: "bone", initial: 14 });
  });

  it("reads musculoskeletal mesh names", () => {
    const info = ORGAN_PROFILES.msk.classify("B~Manubrium_of_sternum~M", {});
    expect(info).toMatchObject({ structure: "Manubrium of sternum", side: "M", layer: "bone", region: "thorax_abdomen" });
    expect(ORGAN_PROFILES.msk.classify("Camera", {})).toBeNull();
  });

  it("reads heart structures and offers matching conditions", () => {
    const lv = ORGAN_PROFILES.heart.classify("Left_ventricle", {})!;
    expect(lv).toMatchObject({ structure: "Left ventricle", layer: "chamber" });
    expect(ORGAN_PROFILES.heart.conditions({ layer: lv.layer, region: "", partKey: lv.partKey, structure: lv.structure })).toContain("Myocardial infarction / scar");
    const lad = ORGAN_PROFILES.heart.classify("Anterior_interventricular_artery", {})!;
    expect(ORGAN_PROFILES.heart.conditions({ layer: lad.layer, region: "", partKey: lad.partKey, structure: lad.structure })).toContain("Coronary artery stenosis");
    const rvPap = ORGAN_PROFILES.heart.classify("Anterior_papillary_muscle_of_right_ventricle", {})!;
    expect(ORGAN_PROFILES.heart.conditions({ layer: rvPap.layer, region: "", partKey: rvPap.partKey, structure: rvPap.structure })).not.toContain("Ischaemic mitral regurgitation");
    expect(ORGAN_PROFILES.heart.classify("Unknown_mesh", {})).toBeNull();
  });

  it("reads ENT parts from the model's extras", () => {
    const tonsil = ORGAN_PROFILES["nose-tongue"].classify("Palatine_tonsill001", { part: "palatine_tonsil", source: "Palatine tonsil.l", side: "left" })!;
    expect(tonsil).toMatchObject({ structure: "Palatine tonsil", label: "Palatine tonsil (Left)", side: "L", region: "throat", layer: "mucosa" });
    expect(ORGAN_PROFILES["nose-tongue"].conditions({ layer: "mucosa", region: "throat", partKey: "palatine_tonsil", structure: "Palatine tonsil" })[0]).toBe("Acute tonsillitis");
    const constrictor = ORGAN_PROFILES["nose-tongue"].classify("x", { part: "pharynx", source: "Superior pharyngeal constrictor.r", side: "right" })!;
    expect(constrictor).toMatchObject({ layer: "muscle", side: "R" });
    expect(ORGAN_PROFILES["nose-tongue"].classify("x", {})).toBeNull();
  });

  it("offers ENT side choices, a structure list and clinical views", () => {
    const ent = ORGAN_PROFILES["nose-tongue"];
    expect(ent.sideOptions!({ side: "L", partKey: "palatine_tonsil" })).toEqual(["Left", "Right", "Bilateral"]);
    expect(ent.sideOptions!({ side: "M", partKey: "septal_cartilage" })[0]).toBe("Midline");
    expect(ent.structures!.items).toHaveLength(18);
    expect(ent.customViews!.map((v) => v.key)).toEqual(["nasal", "midline", "oral", "laryngo"]);
    expect(ent.conditions({ layer: "cartilage", region: "nose", partKey: "septal_cartilage", structure: "Nasal septum" })).toContain("Septal spur");
  });

  it("reads eye structures with eye-specific sides and conditions", () => {
    const eye = ORGAN_PROFILES.eye;
    const macula = eye.classify("Macula", {})!;
    expect(macula).toMatchObject({ structure: "Macula & fovea", layer: "posterior", partKey: "macula" });
    expect(eye.conditions({ layer: macula.layer, region: "", partKey: macula.partKey, structure: macula.structure })).toContain("Wet age-related macular degeneration");
    const lr = eye.classify("Lateral_rectus", {})!;
    expect(eye.conditions({ layer: lr.layer, region: "", partKey: lr.partKey, structure: lr.structure })[0]).toBe("Sixth nerve palsy");
    expect(structureWithSide(eye, "Cornea", "Right")).toBe("Cornea (Right eye, OD)");
    expect(structureWithSide(ORGAN_PROFILES.heart, "Left ventricle", "Midline")).toBe("Left ventricle");
    expect(eye.structures!.items).toHaveLength(42);
    expect(eye.classify("Cornea_L", { part: "Cornea", side: "L" })).toMatchObject({ label: "Cornea (Left eye, OS)", side: "L", partKey: "cornea" });
    expect(eye.sideOptions!({ side: "L", partKey: "cornea" })[0]).toBe("Left");
    // Every structure offers its own conditions, not only the generic ones.
    for (const i of eye.structures!.items.filter((x) => x.group !== "nerve" && x.key !== "corrugator")) expect(eye.conditions({ layer: i.group, region: "", partKey: i.key, structure: i.label }).length, i.key).toBeGreaterThan(2);
    expect(eye.classify("Orbit_walls", {})).toBeNull();
  });

  it("reads kidney parts with sides and a male / female variant", () => {
    const k = ORGAN_PROFILES.kidney;
    expect(k.classify("Kidney_l", { source: "Kidney.l" })).toMatchObject({ structure: "Kidney", side: "L", layer: "kidney", partKey: "kidney" });
    expect(k.classify("Left_renal_vein", { source: "Left renal vein" })).toMatchObject({ side: "L", layer: "vein", partKey: "renal_vein" });
    expect(k.classify("x", { source: "Female urethra" })).toMatchObject({ partKey: "female_urethra", side: "M" });
    expect(k.conditions({ layer: "vein", region: "", partKey: "renal_vein", structure: "Renal vein" })[0]).toBe("Renal vein thrombosis");
    expect(k.classify("Renal_pyramid_1_l", { source: "Renal pyramid 1.l", apex: [0, 1, 0] })).toMatchObject({ partKey: "renal_pyramid", side: "L", layer: "medulla", tissue: { kind: "pyramid", origin: [0, 1, 0] } });
    expect(k.classify("x", { source: "Intrarenal veins of right kidney, arcuate and interlobular" })).toMatchObject({ partKey: "intrarenal_veins", side: "R" });
    expect(k.conditions({ layer: "medulla", region: "", partKey: "renal_pyramid", structure: "Renal pyramid (medulla)" })).toContain("Papillary necrosis");
    expect(k.variants!.forSex("female")).toBe("female");
    expect(k.variants!.options.find((o) => o.key === "female")!.hideParts).toContain("prostate");
  });

  it("reads ear parts from the model's extras", () => {
    const e = ORGAN_PROFILES.ear;
    const drum = e.classify("drum__Eardrum_pars_tensa_", { part: "drum", structure: "Eardrum (pars tensa)" })!;
    expect(drum).toMatchObject({ structure: "Eardrum (pars tensa)", layer: "middle", partKey: "drum" });
    expect(e.conditions({ layer: "middle", region: "", partKey: "incus", structure: "Incus (body)" })).toContain("Ossicular discontinuity");
    expect(e.classify("x", { part: "pinna", structure: "Helix" })!.label).toBe("Pinna – Helix");
    expect(structureWithSide(e, "Cochlea", "Bilateral")).toBe("Cochlea (Both ears)");
  });
});
