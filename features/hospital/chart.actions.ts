"use server";

// The shared patient chart (ER and ward): vitals, I/O, notes, orders, MAR,
// alerts, care plan and ICU entries.
import { z } from "zod";
import { clinicAction } from "@/lib/auth/actions";
import { can, type ClinicContext } from "@/lib/auth/clinic-session";
import { AppError } from "@/lib/errors";
import { checkbox, idField, optionalId, optionalInt, optionalText, requiredText } from "@/lib/validation";
import { getHospitalSettings } from "./common.service";
import {
  addCarePlanItem,
  addIcuEntry,
  changeOrderStatus,
  markVitalsInError,
  placeOrder,
  recordDose,
  recordIntakeOutput,
  recordVitals,
  removeIcuLine,
  reviewCarePlanItem,
  saveNote,
  updateAlert,
  validateDeviceValue,
} from "./chart.service";
import { ORDER_SETS } from "./lists";
import { atClinicTime, localDateTime, notFuture, optionalLocalDateTime, vitalsFields } from "./validation";
import { eq } from "drizzle-orm";
import { patients } from "@/lib/db/schema";

const MODULE = ["hms_inpatient", "hms_emergency"] as const;
const chartRef = { erVisitId: optionalId, admissionId: optionalId };

function clinician(session: ClinicContext) {
  if (!can(session, "nursing:care") && !can(session, "order:write") && !can(session, "er:treat")) throw new AppError("Only clinical staff can write in the chart.");
}
function at(value: string, tz: string, label: string) {
  const d = atClinicTime(value, tz);
  const f = notFuture(d, label);
  if (f) throw new AppError(f);
  return d;
}

export const recordVitalsAction = clinicAction(
  {
    name: "chart.vitals",
    permission: "nursing:care",
    module: MODULE,
    schema: z.object({
      ...chartRef,
      ...vitalsFields,
      pain: optionalInt(0, 10, "Pain"),
      consciousness: optionalText(20),
      oxygenSupport: optionalText(20),
      unableReason: optionalText(30),
      recordedAt: localDateTime("Time"),
      confirmAbnormal: checkbox,
    }),
  },
  async ({ session, db, audit }, input) =>
    db(async (tx) => {
      const cfg = await getHospitalSettings(tx, session.clinicId);
      const res = await recordVitals(tx, session.clinicId, input, { ...input, recordedAt: at(input.recordedAt, session.timezone, "The time") }, cfg.clinical.alertLimits, session.userId);
      await audit(tx, { action: "VITALS_RECORDED", targetType: "ward_vitals", targetId: res.id, patientId: res.patientId });
      return { abnormal: res.abnormal };
    }),
);

export const vitalsInErrorAction = clinicAction(
  { name: "chart.vitalsInError", permission: "nursing:care", module: MODULE, schema: z.object({ id: idField, reason: requiredText(300, "Reason") }) },
  async ({ db, audit }, input) =>
    db(async (tx) => {
      const row = await markVitalsInError(tx, input.id, input.reason);
      await audit(tx, { action: "VITALS_ENTERED_IN_ERROR", targetType: "ward_vitals", targetId: input.id, patientId: row.patientId, details: { reason: input.reason } });
    }),
);

export const validateDeviceAction = clinicAction(
  { name: "chart.validateDevice", permission: "nursing:care", module: MODULE, schema: z.object({ id: idField, table: z.enum(["vitals", "icu"]) }) },
  async ({ session, db, audit }, input) =>
    db(async (tx) => {
      await validateDeviceValue(tx, input.table, input.id, session.userId);
      await audit(tx, { action: "DEVICE_VALUE_VALIDATED", targetType: input.table, targetId: input.id });
    }),
);

export const intakeOutputAction = clinicAction(
  {
    name: "chart.io",
    permission: "nursing:care",
    module: MODULE,
    schema: z.object({ ...chartRef, direction: z.enum(["intake", "output"]), kind: requiredText(20, "Type"), volumeMl: z.coerce.number().int().min(1, "Enter the volume").max(10000), recordedAt: localDateTime("Time") }),
  },
  async ({ session, db, audit }, input) =>
    db(async (tx) => {
      const chart = await recordIntakeOutput(tx, session.clinicId, input, { ...input, recordedAt: at(input.recordedAt, session.timezone, "The time") }, session.userId);
      await audit(tx, { action: "INTAKE_OUTPUT_RECORDED", targetType: "chart", targetId: chart.admissionId ?? chart.erVisitId, patientId: chart.patientId });
    }),
);

export const saveNoteAction = clinicAction(
  { name: "chart.note", permission: null, module: MODULE, schema: z.object({ ...chartRef, id: optionalId, noteType: requiredText(20, "Note type"), body: requiredText(8000, "Note"), sign: checkbox, addendumTo: optionalId }) },
  async ({ session, db, audit }, input) =>
    db(async (tx) => {
      clinician(session);
      const res = await saveNote(tx, session.clinicId, input, input, session.userId);
      await audit(tx, { action: input.sign ? "NOTE_SIGNED" : "NOTE_SAVED", targetType: "clinical_note", targetId: res.id, patientId: res.chart.patientId });
      return { id: res.id };
    }),
);

const orderSchema = z.object({
  ...chartRef,
  orderType: requiredText(20, "Order type"),
  item: requiredText(200, "Item"),
  dose: optionalText(60),
  route: optionalText(20),
  frequency: optionalText(20),
  everyHours: optionalInt(1, 48, "Every (hours)"),
  durationDays: optionalInt(1, 90, "Days"),
  instructions: optionalText(1000),
  isHighAlert: checkbox,
  isVerbal: checkbox,
  overrideReason: optionalText(300),
  startsAt: optionalLocalDateTime,
});

export const placeOrderAction = clinicAction({ name: "chart.order", permission: null, module: MODULE, schema: orderSchema }, async ({ session, db, audit }, input) =>
  db(async (tx) => {
    // Doctors order; a nurse may enter a verbal order for the doctor to countersign.
    if (!can(session, "order:write") && !(input.isVerbal && can(session, "nursing:care"))) throw new AppError("Only a doctor can place orders. A nurse can enter a verbal order.");
    const res = await placeOrder(tx, session.clinicId, input, { ...input, startsAt: input.startsAt ? atClinicTime(input.startsAt, session.timezone) : undefined }, session.userId);
    await audit(tx, { action: input.isVerbal ? "VERBAL_ORDER_ENTERED" : "ORDER_PLACED", targetType: "clinical_order", targetId: res.id, patientId: res.chart.patientId, details: { item: input.item, warnings: res.warnings } });
    return { id: res.id };
  }),
);

export const orderSetAction = clinicAction(
  { name: "chart.orderSet", permission: "order:write", module: MODULE, schema: z.object({ ...chartRef, orderSet: requiredText(40, "Order set"), overrideReason: optionalText(300) }) },
  async ({ session, db, audit }, input) =>
    db(async (tx) => {
      const set = ORDER_SETS.find((s) => s.value === input.orderSet);
      if (!set) throw new AppError("Choose an order set.");
      let patientId: string | null = null;
      for (const o of set.orders) {
        const res = await placeOrder(tx, session.clinicId, input, { ...o, orderSet: set.value, overrideReason: input.overrideReason }, session.userId);
        patientId = res.chart.patientId;
      }
      await audit(tx, { action: "ORDER_SET_PLACED", targetType: "chart", targetId: input.admissionId ?? input.erVisitId, patientId, details: { orderSet: set.value } });
      return { count: set.orders.length };
    }),
);

const DOCTOR_STATUSES = ["ordered", "on_hold", "cancelled", "discontinued"];

export const orderStatusAction = clinicAction(
  { name: "chart.orderStatus", permission: null, module: MODULE, schema: z.object({ id: idField, status: requiredText(25, "Status"), reason: optionalText(300) }) },
  async ({ session, db, audit }, input) =>
    db(async (tx) => {
      clinician(session);
      if (DOCTOR_STATUSES.includes(input.status) && !can(session, "order:write")) throw new AppError("Only a doctor can countersign, hold or stop an order.");
      const order = await changeOrderStatus(tx, input.id, input.status, input.reason ?? null, session.userId);
      await audit(tx, { action: "ORDER_STATUS_CHANGED", targetType: "clinical_order", targetId: input.id, patientId: order.patientId, details: { from: order.status, to: input.status, reason: input.reason } });
    }),
);

export const recordDoseAction = clinicAction(
  {
    name: "chart.dose",
    permission: "nursing:care",
    module: MODULE,
    schema: z.object({
      id: idField,
      status: z.enum(["given", "held", "refused", "missed"]),
      reason: optionalText(300),
      scannedPatient: optionalText(60),
      scannedMedicine: optionalText(120),
      manualReason: optionalText(300),
      verifiedBy: optionalId,
    }),
  },
  async ({ session, db, audit }, input) =>
    db(async (tx) => {
      // The patient's MRN is what the wristband barcode carries.
      const { medicationDoses } = await import("@/lib/db/schema");
      const [dose] = await tx.select({ patientId: medicationDoses.patientId }).from(medicationDoses).where(eq(medicationDoses.id, input.id)).limit(1);
      const [p] = dose?.patientId ? await tx.select({ mrn: patients.mrn }).from(patients).where(eq(patients.id, dose.patientId)).limit(1) : [];
      await recordDose(tx, session.clinicId, input.id, input, session.userId, p?.mrn ?? null);
      await audit(tx, { action: `DOSE_${input.status.toUpperCase()}`, targetType: "medication_dose", targetId: input.id, patientId: dose?.patientId ?? null, details: { reason: input.reason, manual: !!input.manualReason } });
    }),
);

export const updateAlertAction = clinicAction(
  { name: "chart.alert", permission: null, module: MODULE, schema: z.object({ id: idField, status: z.enum(["acknowledged", "action_taken", "closed"]), note: optionalText(300) }) },
  async ({ session, db, audit }, input) =>
    db(async (tx) => {
      clinician(session);
      if (input.status === "action_taken" && !input.note) throw new AppError("Say what was done.");
      const alert = await updateAlert(tx, input.id, input.status, input.note ?? undefined, session.userId);
      await audit(tx, { action: "ALERT_UPDATED", targetType: "clinical_alert", targetId: input.id, patientId: alert.patientId, details: { status: input.status } });
    }),
);

export const addCarePlanAction = clinicAction(
  { name: "chart.carePlan", permission: null, module: MODULE, schema: z.object({ ...chartRef, risk: optionalText(30), goal: requiredText(300, "Goal"), interventions: optionalText(1000) }) },
  async ({ session, db, audit }, input) =>
    db(async (tx) => {
      clinician(session);
      const chart = await addCarePlanItem(tx, session.clinicId, input, input, session.userId);
      await audit(tx, { action: "CARE_PLAN_ADDED", targetType: "chart", targetId: chart.admissionId ?? chart.erVisitId, patientId: chart.patientId });
    }),
);

export const reviewCarePlanAction = clinicAction(
  { name: "chart.carePlanReview", permission: null, module: MODULE, schema: z.object({ id: idField, note: requiredText(300, "Review note"), close: checkbox }) },
  async ({ session, db, audit }, input) =>
    db(async (tx) => {
      clinician(session);
      await reviewCarePlanItem(tx, input.id, input);
      await audit(tx, { action: "CARE_PLAN_REVIEWED", targetType: "care_plan_item", targetId: input.id });
    }),
);

export const addIcuEntryAction = clinicAction(
  {
    name: "chart.icu",
    permission: "nursing:care",
    module: MODULE,
    schema: z.object({ ...chartRef, kind: requiredText(20, "Type"), label: requiredText(120, "Label"), value: optionalText(200), insertedOn: optionalText(10), recordedAt: localDateTime("Time") }),
  },
  async ({ session, db, audit }, input) =>
    db(async (tx) => {
      const chart = await addIcuEntry(tx, session.clinicId, input, { ...input, recordedAt: at(input.recordedAt, session.timezone, "The time") }, session.userId);
      await audit(tx, { action: "ICU_ENTRY_ADDED", targetType: "chart", targetId: chart.admissionId ?? chart.erVisitId, patientId: chart.patientId, details: { kind: input.kind } });
    }),
);

export const removeIcuLineAction = clinicAction(
  { name: "chart.icuRemove", permission: "nursing:care", module: MODULE, schema: z.object({ id: idField }) },
  async ({ db, audit }, input) =>
    db(async (tx) => {
      await removeIcuLine(tx, input.id);
      await audit(tx, { action: "ICU_LINE_REMOVED", targetType: "icu_entry", targetId: input.id });
    }),
);
