"use server";

// Marking points on the shared organ models. The points live in one private
// JSON file per patient (point-store.service.ts); every change is audited in
// the database first, and the file is written only once that succeeded.
import { z } from "zod";
import { clinicAction } from "@/lib/auth/actions";
import { AppError } from "@/lib/errors";
import { todayInTimeZone } from "@/lib/time";
import { idField, optionalText, requiredText } from "@/lib/validation";
import { SHOWN_ORGAN_KEYS, type OrganKey } from "./organ-catalog";
import { COORDINATE_LIMIT, MESH_NAME_PATTERN, anatomySchema, POINT_STATUSES, SEVERITIES, addPoint, removePoint, updatePoint } from "./point-rules";
import { changePoints } from "./point-store.service";
import { patientSnapshot } from "./models3d.service";

const MODULE = "models_3d" as const;

const coordinate = (axis: string) =>
  z.coerce
    .number({ message: `${axis} must be a number` })
    .refine(Number.isFinite, `${axis} must be a number`)
    .refine((v) => Math.abs(v) <= COORDINATE_LIMIT, `${axis} is outside the model`);

const pointId = z.string({ message: "Choose a point" }).regex(/^P[1-9][0-9]*$/, "Choose a point");

const details = {
  condition: requiredText(200, "The condition"),
  severity: z.enum(SEVERITIES, { message: "Choose the severity" }),
  status: z.enum(POINT_STATUSES, { message: "Choose the status" }),
  notes: optionalText(2000).transform((v) => v ?? ""),
};

export const addModelPointAction = clinicAction(
  {
    name: "models3d.addPoint",
    permission: "model3d:write",
    module: MODULE,
    schema: z.object({
      patientId: idField,
      modelKey: z.enum(SHOWN_ORGAN_KEYS as [OrganKey, ...OrganKey[]], { message: "Choose an organ model" }),
      x: coordinate("X"),
      y: coordinate("Y"),
      z: coordinate("Z"),
      meshName: z
        .string()
        .trim()
        .regex(MESH_NAME_PATTERN, "Unrecognised model part")
        .optional()
        .or(z.literal(""))
        .transform((v) => v || null),
      anatomy: anatomySchema.nullable().optional(),
      ...details,
    }),
  },
  async ({ session, db, audit }, { patientId, modelKey, x, y, z: zCoord, meshName, anatomy, ...input }) =>
    db(async (tx) => {
      const patient = await patientSnapshot(tx, patientId, todayInTimeZone(session.timezone));
      return changePoints(session.clinicId, patientId, async (doc) => {
        const change = { actorId: session.userId, at: new Date().toISOString(), patient };
        const { doc: next, point } = addPoint(doc, { ...input, modelKey, meshName, anatomy: anatomy ?? null, position: { x, y, z: zCoord } }, change);
        await audit(tx, {
          action: "MODEL_POINT_ADDED",
          targetType: "model_point",
          targetId: point.id,
          patientId,
          details: { modelKey, pointId: point.id, severity: point.severity, status: point.status },
        });
        return { doc: next, result: { id: point.id } };
      });
    }),
);

export const updateModelPointAction = clinicAction(
  {
    name: "models3d.updatePoint",
    permission: "model3d:write",
    module: MODULE,
    schema: z.object({ patientId: idField, pointId, ...details }),
  },
  async ({ session, db, audit }, { patientId, pointId: id, ...input }) =>
    db(async (tx) => {
      const patient = await patientSnapshot(tx, patientId, todayInTimeZone(session.timezone));
      await changePoints(session.clinicId, patientId, async (doc) => {
        const updated = updatePoint(doc, id, input, { actorId: session.userId, at: new Date().toISOString(), patient });
        if (!updated) throw new AppError("That point no longer exists. Refresh the page.");
        await audit(tx, {
          action: updated.before.status !== updated.point.status ? `MODEL_POINT_${updated.point.status.toUpperCase()}` : "MODEL_POINT_UPDATED",
          targetType: "model_point",
          targetId: id,
          patientId,
          details: { modelKey: updated.point.modelKey, pointId: id, severity: updated.point.severity, status: updated.point.status },
        });
        return { doc: updated.doc, result: undefined };
      });
    }),
);

/** Resolve or reopen a point without opening the edit form. */
export const setModelPointStatusAction = clinicAction(
  {
    name: "models3d.setPointStatus",
    permission: "model3d:write",
    module: MODULE,
    schema: z.object({ patientId: idField, pointId, status: details.status }),
  },
  async ({ session, db, audit }, { patientId, pointId: id, status }) =>
    db(async (tx) => {
      const patient = await patientSnapshot(tx, patientId, todayInTimeZone(session.timezone));
      await changePoints(session.clinicId, patientId, async (doc) => {
        const current = doc.points.find((p) => p.id === id);
        if (!current) throw new AppError("That point no longer exists. Refresh the page.");
        if (current.status === status) return { doc: null, result: undefined };
        const updated = updatePoint(doc, id, { condition: current.condition, severity: current.severity, notes: current.notes, status }, { actorId: session.userId, at: new Date().toISOString(), patient });
        await audit(tx, {
          action: `MODEL_POINT_${status.toUpperCase()}`,
          targetType: "model_point",
          targetId: id,
          patientId,
          details: { modelKey: current.modelKey, pointId: id, status },
        });
        return { doc: updated!.doc, result: undefined };
      });
    }),
);

export const deleteModelPointAction = clinicAction(
  {
    name: "models3d.deletePoint",
    permission: "model3d:write",
    module: MODULE,
    schema: z.object({ patientId: idField, pointId }),
  },
  async ({ session, db, audit }, { patientId, pointId: id }) =>
    db(async (tx) => {
      const patient = await patientSnapshot(tx, patientId, todayInTimeZone(session.timezone));
      await changePoints(session.clinicId, patientId, async (doc) => {
        const removed = removePoint(doc, id, { actorId: session.userId, at: new Date().toISOString(), patient });
        if (!removed) throw new AppError("That point no longer exists. Refresh the page.");
        await audit(tx, {
          action: "MODEL_POINT_DELETED",
          targetType: "model_point",
          targetId: id,
          patientId,
          severity: "warning",
          // No free text: the audit trail is read by people who never see clinical notes.
          details: { modelKey: removed.removed.modelKey, pointId: id, severity: removed.removed.severity, status: removed.removed.status },
        });
        return { doc: removed.doc, result: undefined };
      });
    }),
);
