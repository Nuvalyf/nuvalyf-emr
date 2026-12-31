import os from "os";
import path from "path";
import { promises as fs } from "fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ORGAN_CATALOG, ORGAN_KEYS, isOrganKey } from "@/features/models3d/organ-catalog";
import {
  addPoint,
  countByModel,
  emptyDocument,
  nextPointId,
  pointsDocumentSchema,
  removePoint,
  updatePoint,
  type Change,
} from "@/features/models3d/point-rules";

const CLINIC = "00000000-0000-4000-8000-000000000001";
const PATIENT = "00000000-0000-4000-8000-000000000002";
const DOCTOR = "00000000-0000-4000-8000-000000000003";

const change = (at: string): Change => ({ actorId: DOCTOR, at, patient: { name: "Asha Rao", mrn: "P-000001", age: 42, sex: "female" } });
const details = { condition: "Mitral regurgitation", severity: "High" as const, status: "Active" as const, notes: "" };
const origin = { x: 0.01, y: -0.02, z: 0.03 };

describe("organ catalog", () => {
  it("has the initial keys with the specified paths", () => {
    expect(ORGAN_KEYS).toEqual(["msk", "heart", "dentistry", "ear", "nose-tongue", "eye", "kidney", "endocrine", "neuro", "male-reproductive", "menstrual-cycle", "maxillofacial", "skin", "pregnancy"]);
    expect(ORGAN_CATALOG.heart.modelFile).toBe("/3d-models/organs/heart/model.glb");
    expect(ORGAN_CATALOG["nose-tongue"].metadataFile).toBe("/3d-models/organs/nose-tongue/model-metadata.txt");
    expect(isOrganKey("liver")).toBe(false);
  });
});

describe("point rules", () => {
  it("numbers points P1, P2 ... and never reuses a deleted id", () => {
    let doc = emptyDocument(CLINIC, PATIENT);
    doc = addPoint(doc, { ...details, modelKey: "heart", position: origin, meshName: "heart_left_ventricle" }, change("2026-12-15T10:00:00Z")).doc;
    doc = addPoint(doc, { ...details, modelKey: "ear", position: origin, meshName: null }, change("2026-12-15T10:01:00Z")).doc;
    expect(doc.points.map((p) => p.id)).toEqual(["P1", "P2"]);
    doc = removePoint(doc, "P2", change("2026-12-15T10:02:00Z"))!.doc;
    expect(nextPointId(doc.points)).toBe("P2");
    doc = removePoint(doc, "P1", change("2026-12-15T10:03:00Z"))!.doc;
    expect(nextPointId(doc.points)).toBe("P1");
  });

  it("records the patient, organ, coordinates and who marked the point", () => {
    const { doc, point } = addPoint(emptyDocument(CLINIC, PATIENT), { ...details, modelKey: "heart", position: origin, meshName: null }, change("2026-12-15T10:00:00Z"));
    expect(doc).toMatchObject({ schemaVersion: 2, clinicId: CLINIC, patientId: PATIENT, patient: { name: "Asha Rao", age: 42, sex: "female" } });
    expect(point).toMatchObject({ id: "P1", modelKey: "heart", organ: "Heart", position: origin, status: "Active", recordedBy: DOCTOR, resolvedAt: null });
    expect(pointsDocumentSchema.parse(JSON.parse(JSON.stringify(doc)))).toEqual(doc);
  });

  it("stamps resolvedAt when a point is resolved and clears it when reopened", () => {
    let doc = addPoint(emptyDocument(CLINIC, PATIENT), { ...details, modelKey: "msk", position: origin, meshName: null }, change("2026-12-15T10:00:00Z")).doc;
    doc = updatePoint(doc, "P1", { ...details, status: "Resolved" }, change("2026-12-16T09:00:00Z"))!.doc;
    expect(doc.points[0]).toMatchObject({ status: "Resolved", resolvedAt: "2026-12-16T09:00:00Z", updatedBy: DOCTOR });
    // Editing the notes of a resolved point keeps the original resolution time.
    doc = updatePoint(doc, "P1", { ...details, status: "Resolved", notes: "Follow-up clear" }, change("2026-12-17T09:00:00Z"))!.doc;
    expect(doc.points[0].resolvedAt).toBe("2026-12-16T09:00:00Z");
    doc = updatePoint(doc, "P1", { ...details, status: "Active" }, change("2026-12-18T09:00:00Z"))!.doc;
    expect(doc.points[0].resolvedAt).toBeNull();
    expect(updatePoint(doc, "P9", details, change("2026-12-18T09:00:00Z"))).toBeNull();
  });

  it("counts active points per organ model", () => {
    let doc = emptyDocument(CLINIC, PATIENT);
    for (const modelKey of ["heart", "heart", "ear"] as const) {
      doc = addPoint(doc, { ...details, modelKey, position: origin, meshName: null }, change("2026-12-15T10:00:00Z")).doc;
    }
    doc = updatePoint(doc, "P2", { ...details, status: "Resolved" }, change("2026-12-15T11:00:00Z"))!.doc;
    expect(countByModel(doc.points)).toEqual({ heart: { active: 1, total: 2 }, ear: { active: 1, total: 1 } });
  });

  it("refuses coordinates outside the model and unknown organ keys", () => {
    const doc = addPoint(emptyDocument(CLINIC, PATIENT), { ...details, modelKey: "heart", position: origin, meshName: null }, change("2026-12-15T10:00:00Z")).doc;
    const bad = JSON.parse(JSON.stringify(doc));
    bad.points[0].position.x = 12;
    expect(pointsDocumentSchema.safeParse(bad).success).toBe(false);
    bad.points[0].position.x = 0;
    bad.points[0].modelKey = "liver";
    expect(pointsDocumentSchema.safeParse(bad).success).toBe(false);
  });
});

describe("point store", () => {
  let dir: string;
  let store: typeof import("@/features/models3d/point-store.service");

  beforeAll(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), "nuvalyf-points-"));
    process.env.MODEL_POINTS_DIR = dir;
    store = await import("@/features/models3d/point-store.service");
  });
  afterAll(async () => {
    delete process.env.MODEL_POINTS_DIR;
    await fs.rm(dir, { recursive: true, force: true });
  });

  it("reads an empty document before anything is marked", async () => {
    expect((await store.readPoints(CLINIC, PATIENT)).points).toEqual([]);
  });

  it("writes <clinicId>/<patientId>.json and serialises concurrent changes", async () => {
    await Promise.all(
      [0, 1, 2, 3, 4].map((i) =>
        store.changePoints(CLINIC, PATIENT, async (doc) => ({
          doc: addPoint(doc, { ...details, modelKey: "heart", position: { x: i / 100, y: 0, z: 0 }, meshName: null }, change("2026-12-15T10:00:00Z")).doc,
          result: undefined,
        })),
      ),
    );
    const file = path.join(dir, CLINIC, `${PATIENT}.json`);
    const saved = JSON.parse(await fs.readFile(file, "utf8"));
    expect(saved.points.map((p: { id: string }) => p.id)).toEqual(["P1", "P2", "P3", "P4", "P5"]);
    expect((await fs.readdir(path.join(dir, CLINIC))).filter((f) => f.endsWith(".tmp"))).toEqual([]);
  });

  it("leaves the file alone when the change fails", async () => {
    await expect(
      store.changePoints(CLINIC, PATIENT, async () => {
        throw new Error("audit failed");
      }),
    ).rejects.toThrow("audit failed");
    expect((await store.readPoints(CLINIC, PATIENT)).points).toHaveLength(5);
  });

  it("refuses ids that are not UUIDs and files that belong to another patient", async () => {
    await expect(store.readPoints(CLINIC, "../../etc/passwd")).rejects.toThrow();
    const other = "00000000-0000-4000-8000-000000000009";
    await fs.copyFile(path.join(dir, CLINIC, `${PATIENT}.json`), path.join(dir, CLINIC, `${other}.json`));
    await expect(store.readPoints(CLINIC, other)).rejects.toThrow(/another record/);
  });
});
