"use server";

// The dental chart around the marked teeth: gum measurements, the bite,
// alerts, the treatment plan, images and saved visits. Stored in the patient's
// points file; like every point, each change is audited in the database first
// and the file is written only once that succeeded. Audit details never carry
// free text.
import { randomUUID } from "crypto";
import { z } from "zod";
import { clinicAction, type ClinicActionContext } from "@/lib/auth/actions";
import { AppError } from "@/lib/errors";
import { todayInTimeZone } from "@/lib/time";
import { idField, optionalText } from "@/lib/validation";
import { sniffDocumentType } from "@/features/clinical/lab-document-rules";
import {
  ARCH_PROCEDURES,
  DENTAL_ALERTS,
  IMAGE_TYPES,
  MAX_DENTAL_IMAGES,
  MAX_IMAGE_BYTES,
  MIDLINES,
  MOLAR_CLASSES,
  PLAN_STATUSES,
  PROCEDURE_NAMES,
  addPlanItem,
  emptyChart,
  removePlanItem,
  saveVisit,
  setAlerts,
  setOcclusion,
  setPerio,
  setPlanStatus,
  toothSchema,
  type DentalChart,
} from "./dental-rules";
import { patientSnapshot } from "./models3d.service";
import { withDental, type PointsDocument } from "./point-rules";
import { changePoints, deleteImage, writeImage } from "./point-store.service";

const base = { permission: "model3d:write", module: "models_3d" } as const;
const text = (max: number) => optionalText(max).transform((v) => v ?? "");
const wholeMm = (label: string, max = 15) => z.number({ message: `${label} must be a number` }).int(`${label} must be whole millimetres`).min(0, `${label} cannot be negative`).max(max, `${label} is too large`);
const signedMm = (label: string) => z.number({ message: `${label} must be a number` }).min(-20, `${label} is out of range`).max(20, `${label} is out of range`).nullable();

type Event = { action: string; targetId: string; severity?: "warning"; details?: Record<string, unknown> };

/** One audited change to a patient's dental chart. */
function changeChart<R>(
  { session, db, audit }: ClinicActionContext,
  patientId: string,
  change: (chart: DentalChart, by: { actorId: string; at: string }, doc: PointsDocument) => { chart: DentalChart; result: R; event: Event },
  /** Runs after the audit event, before the chart is written. */
  before?: () => Promise<void>,
): Promise<R> {
  return db(async (tx) => {
    const patient = await patientSnapshot(tx, patientId, todayInTimeZone(session.timezone));
    return changePoints(session.clinicId, patientId, async (doc) => {
      const by = { actorId: session.userId, at: new Date().toISOString() };
      const { chart, result, event } = change(doc.dental ?? emptyChart(), by, doc);
      await audit(tx, { targetType: "dental_chart", patientId, ...event });
      await before?.();
      return { doc: withDental(doc, chart, { ...by, patient }), result };
    });
  });
}

export const savePerioAction = clinicAction(
  {
    ...base,
    name: "models3d.dentalPerio",
    schema: z.object({
      patientId: idField,
      tooth: toothSchema,
      /** null clears the tooth's measurements. */
      record: z
        .object({ depths: z.array(wholeMm("Probing depth")).length(6), bleeding: z.boolean(), mobility: wholeMm("Mobility", 3), recession: wholeMm("Recession") })
        .nullable(),
    }),
  },
  (ctx, { patientId, tooth, record }) =>
    changeChart(ctx, patientId, (chart, by) => ({
      chart: setPerio(chart, tooth, record, by),
      result: undefined,
      event: { action: record ? "DENTAL_PERIO_SAVED" : "DENTAL_PERIO_CLEARED", targetId: String(tooth), details: { tooth } },
    })),
);

export const saveOcclusionAction = clinicAction(
  {
    ...base,
    name: "models3d.dentalOcclusion",
    schema: z.object({ patientId: idField, molar: z.enum(MOLAR_CLASSES), overbite: signedMm("Overbite"), overjet: signedMm("Overjet"), midline: z.enum(MIDLINES), notes: text(2000) }),
  },
  (ctx, { patientId, ...input }) =>
    changeChart(ctx, patientId, (chart, by) => ({ chart: setOcclusion(chart, input, by), result: undefined, event: { action: "DENTAL_BITE_SAVED", targetId: patientId } })),
);

export const saveDentalAlertsAction = clinicAction(
  { ...base, name: "models3d.dentalAlerts", schema: z.object({ patientId: idField, alerts: z.array(z.enum(DENTAL_ALERTS)), notes: text(2000) }) },
  (ctx, { patientId, alerts, notes }) =>
    changeChart(ctx, patientId, (chart) => ({ chart: setAlerts(chart, alerts, notes), result: undefined, event: { action: "DENTAL_ALERTS_SAVED", targetId: patientId, details: { alerts: alerts.length } } })),
);

export const addPlanItemAction = clinicAction(
  {
    ...base,
    name: "models3d.dentalPlanAdd",
    schema: z
      .object({
        patientId: idField,
        tooth: toothSchema.nullable(),
        arch: z.enum(["Upper", "Lower"]).nullable(),
        procedure: z.string().refine((p) => PROCEDURE_NAMES.includes(p), "Choose the procedure"),
        detail: text(200),
        status: z.enum(PLAN_STATUSES),
      })
      .refine((v) => (ARCH_PROCEDURES.includes(v.procedure) ? v.arch !== null && v.tooth === null : v.tooth !== null && v.arch === null), "Choose the tooth or arch"),
  },
  (ctx, { patientId, ...input }) =>
    changeChart(ctx, patientId, (chart, by) => {
      const { chart: next, item } = addPlanItem(chart, input, by);
      return { chart: next, result: { id: item.id }, event: { action: "DENTAL_PLAN_ADDED", targetId: item.id, details: { tooth: item.tooth, procedure: item.procedure, status: item.status } } };
    }),
);

const planId = z.string().regex(/^T[1-9][0-9]*$/, "Choose a plan item");

export const setPlanStatusAction = clinicAction(
  { ...base, name: "models3d.dentalPlanStatus", schema: z.object({ patientId: idField, planId, status: z.enum(PLAN_STATUSES) }) },
  (ctx, { patientId, planId: id, status }) =>
    changeChart(ctx, patientId, (chart, by) => {
      const updated = setPlanStatus(chart, id, status, by);
      if (!updated) throw new AppError("That plan item no longer exists. Refresh the page.");
      return { chart: updated.chart, result: undefined, event: { action: "DENTAL_PLAN_UPDATED", targetId: id, details: { tooth: updated.item.tooth, procedure: updated.item.procedure, status } } };
    }),
);

export const removePlanItemAction = clinicAction(
  { ...base, name: "models3d.dentalPlanRemove", schema: z.object({ patientId: idField, planId }) },
  (ctx, { patientId, planId: id }) =>
    changeChart(ctx, patientId, (chart) => {
      const out = removePlanItem(chart, id);
      if (!out) throw new AppError("That plan item no longer exists. Refresh the page.");
      return { chart: out.chart, result: undefined, event: { action: "DENTAL_PLAN_REMOVED", targetId: id, severity: "warning", details: { tooth: out.removed.tooth, procedure: out.removed.procedure, status: out.removed.status } } };
    }),
);

export const addDentalImageAction = clinicAction(
  {
    ...base,
    name: "models3d.dentalImageAdd",
    schema: z.object({ patientId: idField, tooth: z.coerce.number().pipe(toothSchema), type: z.enum(IMAGE_TYPES, { message: "Choose the kind of image" }), file: z.instanceof(File, { error: "Choose a file." }) }),
  },
  async (ctx, { patientId, tooth, type, file }) => {
    if (file.size > MAX_IMAGE_BYTES) throw new AppError("That image is larger than 10 MB.");
    const bytes = new Uint8Array(await file.arrayBuffer());
    // What the file is comes from its first bytes, never from its name.
    const contentType = sniffDocumentType(bytes);
    if (contentType !== "image/jpeg" && contentType !== "image/png") throw new AppError("Choose a JPG or PNG image.");
    const id = randomUUID();
    const { clinicId } = ctx.session;
    try {
      return await changeChart(
        ctx,
        patientId,
        (chart, by) => {
          if (chart.images.length >= MAX_DENTAL_IMAGES) throw new AppError(`A dental chart can have up to ${MAX_DENTAL_IMAGES} images.`);
          const image = { id, tooth, type, contentType, sizeBytes: bytes.length, addedBy: by.actorId, addedAt: by.at };
          return { chart: { ...chart, images: [...chart.images, image] }, result: { id }, event: { action: "DENTAL_IMAGE_ADDED", targetId: id, details: { tooth, type, bytes: bytes.length } } };
        },
        () => writeImage(clinicId, patientId, id, bytes),
      );
    } catch (error) {
      await deleteImage(clinicId, patientId, id).catch(() => undefined);
      throw error;
    }
  },
);

export const removeDentalImageAction = clinicAction(
  { ...base, name: "models3d.dentalImageRemove", schema: z.object({ patientId: idField, imageId: z.uuid() }) },
  async (ctx, { patientId, imageId }) => {
    await changeChart(ctx, patientId, (chart) => {
      const image = chart.images.find((i) => i.id === imageId);
      if (!image) throw new AppError("That image no longer exists. Refresh the page.");
      return { chart: { ...chart, images: chart.images.filter((i) => i.id !== imageId) }, result: undefined, event: { action: "DENTAL_IMAGE_REMOVED", targetId: imageId, severity: "warning", details: { tooth: image.tooth, type: image.type } } };
    });
    await deleteImage(ctx.session.clinicId, patientId, imageId);
  },
);

export const saveDentalVisitAction = clinicAction(
  { ...base, name: "models3d.dentalVisitSave", schema: z.object({ patientId: idField, label: text(100) }) },
  (ctx, { patientId, label }) =>
    changeChart(ctx, patientId, (chart, by, doc) => {
      const { chart: next, visit } = saveVisit(chart, label, doc.points.filter((p) => p.modelKey === "dentistry"), by);
      return { chart: next, result: { id: visit.id }, event: { action: "DENTAL_VISIT_SAVED", targetId: visit.id } };
    }),
);
