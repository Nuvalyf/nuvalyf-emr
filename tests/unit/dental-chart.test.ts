import { promises as fs } from "fs";
import { describe, expect, it } from "vitest";
import { DENTITIONS, DENTITION_TEETH, dentalConditions, dentalGroupOf, dentitionForAge, dentitionWith, isTooth, toothLabel, toothOfPart, toothSide } from "@/features/models3d/dental-anatomy";
import {
  PROCEDURE_NAMES,
  PROCEDURE_PLAIN,
  addPlanItem,
  compareVisits,
  dentalChartSchema,
  emptyChart,
  hasDentalData,
  perioStats,
  plainFindings,
  removePlanItem,
  saveVisit,
  setAlerts,
  setPerio,
  setPlanStatus,
  takeSnapshot,
  toothStates,
  type DentalFinding,
  type PlanInput,
} from "@/features/models3d/dental-rules";
import { ORGAN_PROFILES } from "@/features/models3d/organ-profiles";
import { emptyDocument, pointsDocumentSchema, withDental } from "@/features/models3d/point-rules";

const by = { actorId: "00000000-0000-4000-8000-000000000003", at: "2026-12-24T10:00:00Z" };
const finding = (partKey: string, condition: string, status: DentalFinding["status"] = "Active"): DentalFinding => ({ condition, status, anatomy: { partKey } });
const plan = (procedure: string, tooth: number | null, status: PlanInput["status"] = "Proposed"): PlanInput => ({ procedure, tooth, arch: tooth ? null : "Upper", detail: "", status });
const gums = (depths: number[]) => ({ depths, bleeding: false, mobility: 0, recession: 0 });

/** The mesh names in the shipped model file. */
async function meshNames(): Promise<string[]> {
  const glb = await fs.readFile("public/3d-models/organs/dentistry/model.glb");
  const json = JSON.parse(glb.subarray(20, 20 + glb.readUInt32LE(12)).toString("utf8")) as { nodes: { name: string; mesh?: number }[] };
  return json.nodes.filter((n) => n.mesh !== undefined).map((n) => n.name);
}

describe("teeth", () => {
  it("numbers teeth the FDI way, with the patient's own sides", () => {
    expect(toothLabel(16)).toBe("Tooth 16, upper right first molar");
    expect(toothLabel(75)).toBe("Tooth 75, lower left primary second molar");
    expect([16, 46, 55, 85].map(toothSide)).toEqual(["R", "R", "R", "R"]);
    expect([26, 36, 65, 75].map(toothSide)).toEqual(["L", "L", "L", "L"]);
    expect([19, 56, 90, 0, 11.5].some(isTooth)).toBe(false);
    expect(toothOfPart("adult_36")).toBe(36);
    expect(toothOfPart("kidney")).toBeNull();
  });

  it("opens the dentition for the patient's age and keeps it when it has the tooth", () => {
    expect([3, 5, 6, 12, 13, 67, null].map(dentitionForAge)).toEqual(["primary", "primary", "mixed", "mixed", "adult", "adult", "adult"]);
    expect(dentitionWith(16, "mixed")).toBe("mixed");
    expect(dentitionWith(18, "primary")).toBe("adult");
    expect(dentitionWith(55, "adult")).toBe("primary");
  });

  it("gives every listed condition a colour group", () => {
    const listed = new Set(["crown", "root", "pulp", "gum", "implant"].flatMap((l) => [18, 36, 55].flatMap((t) => dentalConditions(l, t))));
    const other = [...listed].filter((c) => dentalGroupOf(c) === "other").sort();
    expect(other).toEqual(["Impacted / unerupted tooth", "Loose implant", "Retained root", "Tooth discolouration", "Tooth sensitivity", "Ulcer / soft-tissue lesion"]);
  });
});

describe("dentistry profile", () => {
  const p = ORGAN_PROFILES.dentistry;

  it("reads every mesh of the model file, and the model has every tooth", async () => {
    const names = await meshNames();
    expect(names.filter((n) => !p.classify(n, {}))).toEqual([]);
    for (const d of DENTITIONS)
      for (const t of [...DENTITION_TEETH[d].upper, ...DENTITION_TEETH[d].lower])
        for (const layer of ["crown", "root", "pulp", "gum"]) expect(names).toContain(`${d}_${t}_${layer}`);
  });

  it("names the tooth and offers conditions of the tissue", () => {
    expect(p.classify("adult_36_crown", {})).toMatchObject({ structure: "Tooth 36 – lower first molar", side: "L", layer: "crown", region: "lower", partKey: "adult_36" });
    expect(p.classify("Camera", {})).toBeNull();
    expect(p.conditions({ layer: "gum", region: "lower", partKey: "adult_48", structure: "" })[0]).toBe("Pericoronitis");
    expect(p.conditions({ layer: "crown", region: "upper", partKey: "primary_55", structure: "" })).not.toContain("Implant in situ");
  });
});

describe("dental chart rules", () => {
  it("still reads points files written before the dental chart", () => {
    const old: Record<string, unknown> = { ...emptyDocument("00000000-0000-4000-8000-000000000001", "00000000-0000-4000-8000-000000000002") };
    delete old.dental;
    expect(pointsDocumentSchema.parse(old).dental).toBeNull();
  });

  it("stores the chart in the points file unchanged", () => {
    const chart = addPlanItem(setPerio(emptyChart(), 36, gums([3, 2, 6, 3, 4, 3]), by), plan("Filling", 36), by).chart;
    const doc = withDental(emptyDocument("00000000-0000-4000-8000-000000000001", "00000000-0000-4000-8000-000000000002"), chart, { ...by, patient: { name: "Asha Rao", mrn: "P-000001", age: 42, sex: "female" } });
    expect(pointsDocumentSchema.parse(JSON.parse(JSON.stringify(doc))).dental).toEqual(chart);
    expect(hasDentalData(chart)).toBe(true);
    expect(hasDentalData(emptyChart())).toBe(false);
  });

  it("refuses impossible measurements", () => {
    const bad = { ...emptyChart(), perio: { 36: { ...gums([3, 2, 16, 3, 4, 3]), recordedBy: "x", recordedAt: "x" } } };
    expect(dentalChartSchema.safeParse(bad).success).toBe(false);
    expect(dentalChartSchema.safeParse({ ...emptyChart(), perio: { 99: { ...gums([1, 1, 1, 1, 1, 1]), recordedBy: "x", recordedAt: "x" } } }).success).toBe(false);
  });

  it("averages only probed sites and counts pockets from 4 mm", () => {
    expect(perioStats([[3, 0, 6, 0, 4, 3]])).toEqual({ average: 4, pockets: 2 });
    expect(perioStats([[0, 0, 0, 0, 0, 0]])).toEqual({ average: null, pockets: 0 });
    expect(setPerio(setPerio(emptyChart(), 36, gums([3, 3, 3, 3, 3, 3]), by), 36, null, by).perio).toEqual({});
  });

  it("numbers, updates and removes planned treatments", () => {
    let c = addPlanItem(emptyChart(), plan("Filling", 36), by).chart;
    c = addPlanItem(c, plan("Retainer", null), by).chart;
    expect(c.plan.map((x) => x.id)).toEqual(["T1", "T2"]);
    expect(setPlanStatus(c, "T1", "Completed", by)!.item).toMatchObject({ status: "Completed", updatedBy: by.actorId });
    expect(removePlanItem(c, "T1")!.chart.plan).toHaveLength(1);
    expect(setPlanStatus(c, "T9", "Planned", by)).toBeNull();
    expect(PROCEDURE_NAMES.filter((n) => !PROCEDURE_PLAIN[n])).toEqual([]);
    expect(setAlerts(c, ["Diabetes", "Anticoagulant therapy"], "").alerts).toEqual(["Anticoagulant therapy", "Diabetes"]);
  });

  it("lists what changed since a saved visit", () => {
    const before = [finding("adult_36", "Dental caries (dentine)")];
    let c = addPlanItem(setPerio(emptyChart(), 36, gums([5, 5, 5, 5, 5, 5]), by), plan("Filling", 36), by).chart;
    c = saveVisit(c, "", before, by).chart;
    expect(c.visits[0]).toMatchObject({ id: "V1", label: "Visit 1" });
    expect(compareVisits(c.visits[0].snapshot, takeSnapshot(c, before))).toEqual([]);
    c = setPlanStatus(setPerio(c, 36, gums([3, 3, 3, 3, 3, 3]), by), "T1", "Completed", by)!.chart;
    const after = [finding("adult_36", "Dental caries (dentine)", "Resolved"), finding("adult_11", "Crown fracture")];
    expect(compareVisits(c.visits[0].snapshot, takeSnapshot(c, after))).toEqual([
      "New finding: Crown fracture, tooth 11",
      "No longer active: Dental caries (dentine), tooth 36",
      "Average pocket depth 5.0 → 3.0 mm; sites of 4 mm or more 6 → 0",
      "Filling, tooth 36: Proposed → Completed",
    ]);
  });

  it("shows missing teeth and implants, planned and placed", () => {
    const planned = addPlanItem(addPlanItem(emptyChart(), plan("Extraction", 46, "Completed"), by).chart, plan("Implant", 46, "Planned"), by).chart;
    expect(toothStates(planned, [])[46]).toMatchObject({ missing: true, implant: "planned", openPlan: 1 });
    expect(toothStates(setPlanStatus(planned, "T2", "Completed", by)!.chart, [])[46]).toMatchObject({ implant: "placed", openPlan: 0 });
    expect(toothStates(null, [finding("adult_11", "Missing tooth")])[11]).toMatchObject({ missing: true, implant: null });
    expect(toothStates(null, [finding("adult_11", "Missing tooth", "Resolved")])[11]).toBeUndefined();
  });

  it("puts active findings in plain words, one line per tooth", () => {
    const list = [finding("adult_36", "Dental caries (dentine)"), finding("adult_36", "Recurrent caries"), finding("adult_36", "Gingivitis"), finding("adult_11", "Crown fracture", "Resolved")];
    expect(plainFindings(list)).toEqual([{ tooth: 36, text: "a cavity (decay), inflamed or unhealthy gum" }]);
  });
});
