// The patient points file (3D model specification v2, section 13): its shape
// and the pure rules that change it. Reading and writing the file lives in
// point-store.service.ts; nothing here touches the disk.
import { z } from "zod";
import { ORGAN_CATALOG, ORGAN_KEYS, type OrganKey } from "./organ-catalog";
import { dentalChartSchema, type DentalChart } from "./dental-rules";

export const SCHEMA_VERSION = 2;

export const SEVERITIES = ["Low", "Moderate", "High"] as const;
export type Severity = (typeof SEVERITIES)[number];

export const POINT_STATUSES = ["Active", "Resolved"] as const;
export type PointStatus = (typeof POINT_STATUSES)[number];

/** Model units are metres and organs are centred on the origin: 5 m is far outside any model. */
export const COORDINATE_LIMIT = 5;

const coordinate = z.number().min(-COORDINATE_LIMIT).max(COORDINATE_LIMIT);

export const positionSchema = z.object({ x: coordinate, y: coordinate, z: coordinate });
export type Position = z.infer<typeof positionSchema>;

/** Mesh names are technical identifiers from the GLB (e.g. kidney_left). */
export const MESH_NAME_PATTERN = /^[A-Za-z0-9_.\-: ~(),']{1,120}$/;

const mm = z.number().min(-COORDINATE_LIMIT * 1000).max(COORDINATE_LIMIT * 1000);

/**
 * What was clicked, for models whose meshes are named anatomy (the
 * musculoskeletal model). Display text only; the position is authoritative.
 */
export const anatomySchema = z.object({
  structure: z.string().max(150),
  side: z.enum(["Left", "Right", "Midline", "Bilateral"]),
  region: z.string().max(60),
  regionKey: z.string().max(40),
  tissue: z.string().max(60),
  tissueKey: z.string().max(40),
  onCutSurface: z.boolean(),
  /** Finer structure key the organ's condition list uses (ENT part, heart structure). */
  partKey: z.string().max(120).optional(),
  /** Patient-oriented millimetres (+X left, +Y superior, +Z anterior); the origin depends on the organ model. */
  coordinatesMm: z.object({ x: mm, y: mm, z: mm }),
  /** Surface normal at the point (model coordinates), used to frame the camera on it. */
  normal: z.object({ x: z.number().min(-1.01).max(1.01), y: z.number().min(-1.01).max(1.01), z: z.number().min(-1.01).max(1.01) }),
});
export type PointAnatomy = z.infer<typeof anatomySchema>;

export const pointSchema = z.object({
  id: z.string().regex(/^P[1-9][0-9]*$/),
  modelKey: z.enum(ORGAN_KEYS),
  organ: z.string().max(100),
  /** The named mesh the point was placed on, when the model names it. */
  meshName: z.string().regex(MESH_NAME_PATTERN).nullable().default(null),
  condition: z.string().max(200),
  severity: z.enum(SEVERITIES),
  status: z.enum(POINT_STATUSES),
  position: positionSchema,
  notes: z.string().max(2000),
  recordedBy: z.string(),
  recordedAt: z.string(),
  updatedBy: z.string().nullable().default(null),
  updatedAt: z.string().nullable().default(null),
  resolvedAt: z.string().nullable().default(null),
  anatomy: anatomySchema.nullable().default(null),
});
export type ModelPoint = z.infer<typeof pointSchema>;

/** Who the file is about, copied from the patient record at every save. */
export const patientSnapshotSchema = z.object({
  name: z.string(),
  mrn: z.string(),
  age: z.number().int().nullable(),
  sex: z.string(),
});
export type PatientSnapshot = z.infer<typeof patientSnapshotSchema>;

export const pointsDocumentSchema = z.object({
  schemaVersion: z.literal(SCHEMA_VERSION),
  clinicId: z.string(),
  patientId: z.string(),
  patient: patientSnapshotSchema.nullable().default(null),
  updatedAt: z.string().nullable().default(null),
  updatedBy: z.string().nullable().default(null),
  points: z.array(pointSchema),
  /** Dental chart (gum measurements, bite, plan, ...); null until something is charted. */
  dental: dentalChartSchema.nullable().default(null),
});
export type PointsDocument = z.infer<typeof pointsDocumentSchema>;

export function emptyDocument(clinicId: string, patientId: string): PointsDocument {
  return { schemaVersion: SCHEMA_VERSION, clinicId, patientId, patient: null, updatedAt: null, updatedBy: null, points: [], dental: null };
}

/** P1, P2, ... Ids are never reused, so a deleted point's id stays retired. */
export function nextPointId(points: readonly ModelPoint[]): string {
  const highest = points.reduce((max, p) => Math.max(max, Number(p.id.slice(1))), 0);
  return `P${highest + 1}`;
}

export type PointDetails = {
  condition: string;
  severity: Severity;
  status: PointStatus;
  notes: string;
};

export type Change = { actorId: string; at: string; patient: PatientSnapshot };

function stamp(doc: PointsDocument, change: Change, points: ModelPoint[]): PointsDocument {
  return { ...doc, patient: change.patient, updatedAt: change.at, updatedBy: change.actorId, points };
}

export function withDental(doc: PointsDocument, dental: DentalChart, change: Change): PointsDocument {
  return { ...stamp(doc, change, doc.points), dental };
}

export function addPoint(
  doc: PointsDocument,
  input: PointDetails & { modelKey: OrganKey; position: Position; meshName: string | null; anatomy?: PointAnatomy | null },
  change: Change,
): { doc: PointsDocument; point: ModelPoint } {
  const point: ModelPoint = {
    id: nextPointId(doc.points),
    modelKey: input.modelKey,
    organ: ORGAN_CATALOG[input.modelKey].displayName,
    meshName: input.meshName,
    condition: input.condition,
    severity: input.severity,
    status: input.status,
    position: input.position,
    notes: input.notes,
    recordedBy: change.actorId,
    recordedAt: change.at,
    updatedBy: null,
    updatedAt: null,
    resolvedAt: input.status === "Resolved" ? change.at : null,
    anatomy: input.anatomy ?? null,
  };
  return { doc: stamp(doc, change, [...doc.points, point]), point };
}

export function updatePoint(
  doc: PointsDocument,
  id: string,
  input: PointDetails,
  change: Change,
): { doc: PointsDocument; before: ModelPoint; point: ModelPoint } | null {
  const before = doc.points.find((p) => p.id === id);
  if (!before) return null;
  const resolvedAt =
    input.status === "Resolved" ? (before.status === "Resolved" ? before.resolvedAt : change.at) : null;
  const point: ModelPoint = { ...before, ...input, resolvedAt, updatedBy: change.actorId, updatedAt: change.at };
  return { doc: stamp(doc, change, doc.points.map((p) => (p.id === id ? point : p))), before, point };
}

export function removePoint(
  doc: PointsDocument,
  id: string,
  change: Change,
): { doc: PointsDocument; removed: ModelPoint } | null {
  const removed = doc.points.find((p) => p.id === id);
  if (!removed) return null;
  return { doc: stamp(doc, change, doc.points.filter((p) => p.id !== id)), removed };
}

/** The file may hold points on several organs; the viewer loads one organ at a time. */
export function countByModel(points: readonly ModelPoint[]): Record<string, { active: number; total: number }> {
  const counts: Record<string, { active: number; total: number }> = {};
  for (const p of points) {
    const c = (counts[p.modelKey] ??= { active: 0, total: 0 });
    c.total += 1;
    if (p.status === "Active") c.active += 1;
  }
  return counts;
}
