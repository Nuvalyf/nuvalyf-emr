"use server";

// Phases 2 and 3: admission request, estimate, deposit, bed reservation,
// admission from a reservation, nurse acceptance and manual bed status.
import { z } from "zod";
import { clinicAction } from "@/lib/auth/actions";
import { AppError } from "@/lib/errors";
import { checkbox, idField, optionalId, optionalInt, optionalText, requiredText, stringList } from "@/lib/validation";
import { isValidDateString, todayInTimeZone } from "@/lib/time";
import { atClinicTime, localDateTime, notFuture } from "./validation";
import {
  acceptEstimate,
  acceptPatient,
  admitFromRequest,
  cancelRequest,
  changeBedStatus,
  createAdmissionRequest,
  refundRequestDeposits,
  releaseReservation,
  reserveBed,
  saveEstimate,
  setPayerStatus,
  submitRequest,
  takeDeposit,
  waitlistRequest,
} from "./requests.service";

const MODULE = "hms_requests" as const;
const money = (label: string) => z.string({ message: `${label} is required` }).trim().regex(/^\d{1,9}(\.\d{1,2})?$/, `${label}: enter an amount like 500 or 500.50`);
const optionalMoney = z
  .union([z.literal(""), z.string().trim().regex(/^\d{1,9}(\.\d{1,2})?$/, "Enter an amount like 500")])
  .optional()
  .transform((v) => (v ? v : null));
const optionalDate = z
  .union([z.literal(""), z.string().refine(isValidDateString, "Enter a valid date")])
  .optional()
  .transform((v) => (v ? v : null));

export const createRequestAction = clinicAction(
  {
    name: "hospital.createRequest",
    permission: "inpatient:admit",
    module: MODULE,
    schema: z.object({
      patientId: idField,
      admissionType: z.enum(["emergency", "planned", "day_care", "maternity", "newborn", "transfer_in"], { message: "Choose the admission type" }),
      reason: requiredText(500, "Reason for admission"),
      diagnosis: optionalText(300),
      icdCode: optionalText(12),
      doctorId: idField,
      speciality: requiredText(60, "Speciality"),
      wardType: requiredText(40, "Ward type"),
      categoryId: optionalId,
      priority: z.enum(["immediate", "urgent", "routine"], { message: "Choose the priority" }),
      needs: stringList,
      isolationType: optionalText(15),
      expectedDate: optionalDate,
      expectedDays: optionalInt(1, 365, "Expected days"),
      payerType: z.enum(["self", "insurance", "government", "corporate"], { message: "Choose who pays" }),
      payerId: optionalId,
      submit: checkbox,
    }),
  },
  async ({ session, db, audit }, input) =>
    db(async (tx) => {
      const row = await createAdmissionRequest(tx, session.clinicId, input, session.userId, todayInTimeZone(session.timezone));
      await audit(tx, { action: "ADMISSION_REQUESTED", targetType: "admission_request", targetId: row.id, patientId: input.patientId, details: { type: input.admissionType, submitted: input.submit } });
      return row;
    }),
);

export const submitRequestAction = clinicAction(
  { name: "hospital.submitRequest", permission: "inpatient:admit", module: MODULE, schema: z.object({ id: idField }) },
  async ({ session, db, audit }, input) =>
    db(async (tx) => {
      await submitRequest(tx, session.clinicId, input.id, session.userId);
      await audit(tx, { action: "ADMISSION_REQUEST_SUBMITTED", targetType: "admission_request", targetId: input.id });
    }),
);

export const payerStatusAction = clinicAction(
  {
    name: "hospital.payerStatus",
    permission: "inpatient:admit",
    module: MODULE,
    schema: z.object({ id: idField, payerStatus: z.enum(["none", "checking", "eligible", "not_eligible", "preauth_pending", "approved", "query", "rejected"]) }),
  },
  async ({ session, db, audit }, input) =>
    db(async (tx) => {
      const r = await setPayerStatus(tx, session.clinicId, input.id, input.payerStatus, session.userId);
      await audit(tx, { action: "ADMISSION_PAYER_STATUS", targetType: "admission_request", targetId: input.id, patientId: r.patientId, details: { status: input.payerStatus } });
    }),
);

export const estimateAction = clinicAction(
  {
    name: "hospital.estimate",
    permission: "inpatient:bill",
    module: MODULE,
    schema: z.object({ id: idField, categoryId: idField, packageId: optionalId, days: z.coerce.number().int().min(1, "Enter the days").max(365), procedures: optionalMoney }),
  },
  async ({ session, db, audit }, input) =>
    db(async (tx) => {
      const est = await saveEstimate(tx, session.clinicId, input.id, input, session.userId, todayInTimeZone(session.timezone));
      await audit(tx, { action: "ADMISSION_ESTIMATE", targetType: "admission_request", targetId: input.id, details: { total: est.total } });
    }),
);

export const acceptEstimateAction = clinicAction(
  { name: "hospital.acceptEstimate", permission: "inpatient:bill", module: MODULE, schema: z.object({ id: idField }) },
  async ({ session, db, audit }, input) =>
    db(async (tx) => {
      await acceptEstimate(tx, session.clinicId, input.id, session.userId);
      await audit(tx, { action: "ADMISSION_ESTIMATE_ACCEPTED", targetType: "admission_request", targetId: input.id });
    }),
);

export const depositAction = clinicAction(
  {
    name: "hospital.deposit",
    permission: "inpatient:bill",
    module: MODULE,
    schema: z.object({ id: idField, amount: money("Amount"), method: z.enum(["cash", "upi", "card", "bank", "cheque"], { message: "Choose the payment mode" }), reference: optionalText(100), idempotencyKey: requiredText(64, "Key") }),
  },
  async ({ session, db, audit }, input) =>
    db(async (tx) => {
      const row = await takeDeposit(tx, session.clinicId, input.id, input, session.userId, todayInTimeZone(session.timezone));
      await audit(tx, { action: "ADMISSION_DEPOSIT", targetType: "admission_request", targetId: input.id, details: { amount: input.amount, method: input.method, receipt: row.receiptNumber } });
      return row;
    }),
);

export const refundDepositAction = clinicAction(
  { name: "hospital.refundDeposit", permission: "inpatient:bill", module: MODULE, schema: z.object({ id: idField }) },
  async ({ session, db, audit }, input) =>
    db(async (tx) => {
      const total = await refundRequestDeposits(tx, session.clinicId, input.id, session.userId);
      await audit(tx, { action: "ADMISSION_DEPOSIT_REFUNDED", targetType: "admission_request", targetId: input.id, details: { amount: total } });
    }),
);

export const reserveBedAction = clinicAction(
  {
    name: "hospital.reserveBed",
    permission: "bed:manage",
    module: MODULE,
    schema: z.object({ id: idField, bedId: idField, holdMinutes: optionalInt(15, 24 * 60, "Hold (minutes)"), overrideReason: optionalText(300) }),
  },
  async ({ session, db, audit }, input) =>
    db(async (tx) => {
      const res = await reserveBed(tx, session.clinicId, input.id, input, session.userId, todayInTimeZone(session.timezone));
      await audit(tx, { action: res.reserved ? "BED_RESERVED" : "BED_MISMATCH_APPROVAL_REQUESTED", targetType: "admission_request", targetId: input.id, details: { bedId: input.bedId, override: input.overrideReason } });
      return res;
    }),
);

export const waitlistAction = clinicAction(
  { name: "hospital.waitlist", permission: "bed:manage", module: MODULE, schema: z.object({ id: idField }) },
  async ({ session, db, audit }, input) =>
    db(async (tx) => {
      await waitlistRequest(tx, session.clinicId, input.id, session.userId);
      await audit(tx, { action: "ADMISSION_WAITLISTED", targetType: "admission_request", targetId: input.id });
    }),
);

export const releaseReservationAction = clinicAction(
  { name: "hospital.releaseReservation", permission: "bed:manage", module: MODULE, schema: z.object({ id: idField, reason: requiredText(300, "Reason") }) },
  async ({ session, db, audit }, input) =>
    db(async (tx) => {
      await releaseReservation(tx, session.clinicId, input.id, input.reason, session.userId);
      await audit(tx, { action: "BED_RESERVATION_RELEASED", targetType: "admission_request", targetId: input.id, details: { reason: input.reason } });
    }),
);

export const cancelRequestAction = clinicAction(
  { name: "hospital.cancelRequest", permission: "inpatient:admit", module: MODULE, schema: z.object({ id: idField, reason: requiredText(300, "Reason"), noShow: checkbox }) },
  async ({ session, db, audit }, input) =>
    db(async (tx) => {
      await cancelRequest(tx, session.clinicId, input.id, input, session.userId);
      await audit(tx, { action: input.noShow ? "ADMISSION_NO_SHOW" : "ADMISSION_REQUEST_CANCELLED", targetType: "admission_request", targetId: input.id, details: { reason: input.reason } });
    }),
);

export const admitFromRequestAction = clinicAction(
  {
    name: "hospital.admitFromRequest",
    permission: "inpatient:admit",
    module: MODULE,
    schema: z.object({
      id: idField,
      admittedAt: localDateTime("Admission time"),
      backdateReason: optionalText(300),
      attendantName: optionalText(120),
      attendantPhone: optionalText(20),
      attendantRelation: optionalText(15),
      idProofType: optionalText(20),
      idProofNumber: optionalText(40),
      abha: optionalText(20),
      policyNumber: optionalText(80),
      preauthReference: optionalText(80),
      consents: stringList,
      deferredConsents: stringList,
      depositWaiverReason: optionalText(300),
    }),
  },
  async ({ session, db, audit }, input) =>
    db(async (tx) => {
      const admittedAt = atClinicTime(input.admittedAt, session.timezone);
      const future = notFuture(admittedAt, "The admission time");
      if (future) throw new AppError(future);
      const row = await admitFromRequest(tx, session.clinicId, input.id, { ...input, admittedAt }, session.userId, todayInTimeZone(session.timezone));
      await audit(tx, { action: "PATIENT_ADMITTED", targetType: "admission", targetId: row.id, patientId: row.patientId, details: { request: input.id, backdated: !!input.backdateReason, waiver: input.depositWaiverReason } });
      return { id: row.id };
    }),
);

export const acceptPatientAction = clinicAction(
  {
    name: "hospital.acceptPatient",
    permission: "nursing:care",
    module: ["hms_beds", "hms_nursing"],
    schema: z.object({
      admissionId: idField,
      belongings: optionalText(1000),
      lines: optionalText(1000),
      fallRisk: checkbox,
      pressureRisk: checkbox,
      isolationConfirmed: checkbox,
      handoverFrom: optionalText(120),
      note: optionalText(1000),
    }),
  },
  async ({ session, db, audit }, input) =>
    db(async (tx) => {
      await acceptPatient(tx, session.clinicId, input.admissionId, input, session.userId);
      await audit(tx, { action: "PATIENT_ACCEPTED_ON_WARD", targetType: "admission", targetId: input.admissionId });
    }),
);

export const bedStatusAction = clinicAction(
  { name: "hospital.bedStatus", permission: "bed:manage", module: "hms_beds", schema: z.object({ bedId: idField, status: z.enum(["blocked", "vacant_ready"]), reason: optionalText(300) }) },
  async ({ session, db, audit }, input) =>
    db(async (tx) => {
      await changeBedStatus(tx, session.clinicId, input.bedId, input, session.userId);
      await audit(tx, { action: input.status === "blocked" ? "BED_BLOCKED" : "BED_UNBLOCKED", targetType: "bed", targetId: input.bedId, details: { reason: input.reason } });
    }),
);
