"use server";

// Phases 4 and 5: the ward chart header, nursing shift and handover, and transfers.
import { z } from "zod";
import { clinicAction } from "@/lib/auth/actions";
import { can } from "@/lib/auth/clinic-session";
import { AppError } from "@/lib/errors";
import { checkbox, idField, optionalText, requiredText, stringList } from "@/lib/validation";
import { todayInTimeZone } from "@/lib/time";
import {
  acceptTransfer,
  addCareTeam,
  changeConsultant,
  generateHandover,
  markReturned,
  receiveHandover,
  recordConsent,
  releaseHeldBed,
  releasePatient,
  removeCareTeam,
  requestTransfer,
  reserveTransferBed,
  sendOut,
  signHandover,
  startShift,
  startTransfer,
  stopTransfer,
  transferHandover,
  updateWardFlags,
} from "./ward.service";

const MODULE = "hms_inpatient" as const;

export const changeConsultantAction = clinicAction(
  { name: "ward.changeConsultant", permission: "inpatient:admit", module: MODULE, schema: z.object({ admissionId: idField, doctorId: idField, reason: requiredText(300, "Reason") }) },
  async ({ session, db, audit }, input) =>
    db(async (tx) => {
      await changeConsultant(tx, session.clinicId, input.admissionId, input, session.userId);
      await audit(tx, { action: "CONSULTANT_CHANGED", targetType: "admission", targetId: input.admissionId, details: { doctorId: input.doctorId, reason: input.reason } });
    }),
);

export const addCareTeamAction = clinicAction(
  { name: "ward.addCareTeam", permission: "inpatient:admit", module: MODULE, schema: z.object({ admissionId: idField, userId: idField, role: requiredText(40, "Role") }) },
  async ({ session, db, audit }, input) =>
    db(async (tx) => {
      await addCareTeam(tx, session.clinicId, input.admissionId, input, session.userId);
      await audit(tx, { action: "CARE_TEAM_ADDED", targetType: "admission", targetId: input.admissionId, details: { userId: input.userId, role: input.role } });
    }),
);

export const removeCareTeamAction = clinicAction(
  { name: "ward.removeCareTeam", permission: "inpatient:admit", module: MODULE, schema: z.object({ admissionId: idField, userId: idField }) },
  async ({ session, db, audit }, input) =>
    db(async (tx) => {
      await removeCareTeam(tx, session.clinicId, input.admissionId, input.userId, session.userId);
      await audit(tx, { action: "CARE_TEAM_REMOVED", targetType: "admission", targetId: input.admissionId, details: { userId: input.userId } });
    }),
);

export const recordConsentAction = clinicAction(
  { name: "ward.consent", permission: "inpatient:admit", module: MODULE, schema: z.object({ admissionId: idField, type: requiredText(30, "Consent"), status: z.enum(["signed", "uploaded"]) }) },
  async ({ session, db, audit }, input) =>
    db(async (tx) => {
      await recordConsent(tx, session.clinicId, input.admissionId, input, session.userId);
      await audit(tx, { action: "CONSENT_RECORDED", targetType: "admission", targetId: input.admissionId, details: { type: input.type, status: input.status } });
    }),
);

export const wardFlagsAction = clinicAction(
  { name: "ward.flags", permission: "nursing:care", module: MODULE, schema: z.object({ admissionId: idField, fallRisk: checkbox, isCritical: checkbox, isolationType: optionalText(15) }) },
  async ({ session, db, audit }, input) =>
    db(async (tx) => {
      await updateWardFlags(tx, session.clinicId, input.admissionId, { fallRisk: input.fallRisk, isCritical: input.isCritical, isolationType: input.isolationType ?? null }, session.userId);
      await audit(tx, { action: "WARD_FLAGS_SET", targetType: "admission", targetId: input.admissionId, details: input });
    }),
);

// ---------------------------------------------------------------------------
// Nursing
// ---------------------------------------------------------------------------

export const startShiftAction = clinicAction(
  { name: "ward.startShift", permission: "nursing:care", module: "hms_nursing", schema: z.object({ admissionIds: stringList.pipe(z.array(z.uuid())) }) },
  async ({ session, db, audit }, input) =>
    db(async (tx) => {
      await startShift(tx, session.clinicId, session.userId, input.admissionIds);
      await audit(tx, { action: "SHIFT_STARTED", targetType: "user", targetId: session.userId, details: { patients: input.admissionIds.length } });
    }),
);

export const releasePatientAction = clinicAction(
  { name: "ward.releasePatient", permission: "nursing:care", module: "hms_nursing", schema: z.object({ admissionId: idField }) },
  async ({ session, db }, input) => db(async (tx) => releasePatient(tx, session.userId, input.admissionId)),
);

export const generateHandoverAction = clinicAction(
  { name: "ward.generateHandover", permission: "nursing:care", module: "hms_nursing", schema: z.object({}) },
  async ({ session, db, audit }) =>
    db(async (tx) => {
      const row = await generateHandover(tx, session.clinicId, session.userId, session.timezone, todayInTimeZone(session.timezone));
      await audit(tx, { action: "HANDOVER_GENERATED", targetType: "handover", targetId: row.id });
      return row;
    }),
);

export const signHandoverAction = clinicAction(
  { name: "ward.signHandover", permission: "nursing:care", module: "hms_nursing", schema: z.object({ id: idField, toNurseId: idField, note: optionalText(2000) }) },
  async ({ session, db, audit }, input) =>
    db(async (tx) => {
      await signHandover(tx, session.clinicId, input.id, session.userId, input);
      await audit(tx, { action: "HANDOVER_SIGNED", targetType: "handover", targetId: input.id, details: { to: input.toNurseId } });
    }),
);

export const receiveHandoverAction = clinicAction(
  { name: "ward.receiveHandover", permission: "nursing:care", module: "hms_nursing", schema: z.object({ id: idField }) },
  async ({ session, db, audit }, input) =>
    db(async (tx) => {
      await receiveHandover(tx, session.clinicId, input.id, session.userId);
      await audit(tx, { action: "HANDOVER_RECEIVED", targetType: "handover", targetId: input.id });
    }),
);

// ---------------------------------------------------------------------------
// Transfers
// ---------------------------------------------------------------------------

export const requestTransferAction = clinicAction(
  {
    name: "ward.requestTransfer",
    permission: "order:write",
    module: "hms_transfers",
    schema: z.object({
      admissionId: idField,
      transferType: z.enum(["step_up", "step_down", "ward_change", "temporary", "inter_branch", "external"], { message: "Choose the transfer type" }),
      reason: requiredText(30, "Reason"),
      note: optionalText(500),
      wardType: optionalText(40),
      priority: z.enum(["immediate", "urgent", "routine"], { message: "Choose the priority" }),
      place: optionalText(200),
      ambulance: optionalText(100),
      summary: optionalText(2000),
    }),
  },
  async ({ session, db, audit }, input) =>
    db(async (tx) => {
      const row = await requestTransfer(tx, session.clinicId, input.admissionId, { ...input, destination: input.place ? { place: input.place, ambulance: input.ambulance ?? null, summary: input.summary ?? null } : null }, session.userId);
      await audit(tx, { action: "TRANSFER_REQUESTED", targetType: "transfer", targetId: row.id, details: { type: input.transferType, reason: input.reason } });
      return row;
    }),
);

export const reserveTransferBedAction = clinicAction(
  { name: "ward.reserveTransferBed", permission: "bed:manage", module: "hms_transfers", schema: z.object({ id: idField, bedId: idField, holdOldBed: checkbox, tierConsent: checkbox }) },
  async ({ session, db, audit }, input) =>
    db(async (tx) => {
      await reserveTransferBed(tx, session.clinicId, input.id, input, session.userId);
      await audit(tx, { action: "TRANSFER_BED_RESERVED", targetType: "transfer", targetId: input.id, details: { bedId: input.bedId, hold: input.holdOldBed } });
    }),
);

export const transferHandoverAction = clinicAction(
  { name: "ward.transferHandover", permission: "nursing:care", module: "hms_transfers", schema: z.object({ id: idField, condition: requiredText(300, "Condition"), lines: optionalText(500), medicines: optionalText(1000), pending: optionalText(1000) }) },
  async ({ session, db, audit }, input) =>
    db(async (tx) => {
      await transferHandover(tx, session.clinicId, input.id, input, session.userId);
      await audit(tx, { action: "TRANSFER_HANDOVER", targetType: "transfer", targetId: input.id });
    }),
);

export const startTransferAction = clinicAction(
  { name: "ward.startTransfer", permission: "nursing:care", module: "hms_transfers", schema: z.object({ id: idField, escorts: stringList, equipment: stringList }) },
  async ({ session, db, audit }, input) =>
    db(async (tx) => {
      await startTransfer(tx, session.clinicId, input.id, input, session.userId);
      await audit(tx, { action: "TRANSFER_STARTED", targetType: "transfer", targetId: input.id, details: { escorts: input.escorts, equipment: input.equipment } });
    }),
);

export const acceptTransferAction = clinicAction(
  { name: "ward.acceptTransfer", permission: "nursing:care", module: "hms_transfers", schema: z.object({ id: idField, scannedMrn: optionalText(40), manualReason: optionalText(200), note: optionalText(500) }) },
  async ({ session, db, audit }, input) =>
    db(async (tx) => {
      await acceptTransfer(tx, session.clinicId, input.id, input, session.userId);
      await audit(tx, { action: "TRANSFER_ACCEPTED", targetType: "transfer", targetId: input.id, details: { manual: !!input.manualReason } });
    }),
);

export const sendOutAction = clinicAction(
  { name: "ward.sendOut", permission: "nursing:care", module: "hms_transfers", schema: z.object({ id: idField }) },
  async ({ session, db, audit }, input) =>
    db(async (tx) => {
      await sendOut(tx, session.clinicId, input.id, session.userId);
      await audit(tx, { action: "PATIENT_SENT_OUT", targetType: "transfer", targetId: input.id });
    }),
);

export const markReturnedAction = clinicAction(
  { name: "ward.markReturned", permission: "nursing:care", module: "hms_transfers", schema: z.object({ id: idField, note: optionalText(300) }) },
  async ({ session, db, audit }, input) =>
    db(async (tx) => {
      await markReturned(tx, session.clinicId, input.id, session.userId, input.note ?? null);
      await audit(tx, { action: "PATIENT_RETURNED", targetType: "transfer", targetId: input.id });
    }),
);

// The doctor cancels their own order; bed management rejects when no bed can be found.
export const stopTransferAction = clinicAction(
  { name: "ward.stopTransfer", permission: null, module: "hms_transfers", schema: z.object({ id: idField, to: z.enum(["rejected", "cancelled"]), reason: requiredText(300, "Reason") }) },
  async ({ session, db, audit }, input) => {
    if (input.to === "rejected" && !can(session, "bed:manage")) throw new AppError("Only bed management can reject a transfer.");
    if (input.to === "cancelled" && !can(session, "order:write") && !can(session, "bed:manage")) throw new AppError("You cannot cancel a transfer.");
    return db(async (tx) => {
      await stopTransfer(tx, session.clinicId, input.id, input, session.userId);
      await audit(tx, { action: input.to === "rejected" ? "TRANSFER_REJECTED" : "TRANSFER_CANCELLED", targetType: "transfer", targetId: input.id, details: { reason: input.reason } });
    });
  },
);

export const releaseHeldBedAction = clinicAction(
  { name: "ward.releaseHeldBed", permission: "bed:manage", module: "hms_transfers", schema: z.object({ id: idField }) },
  async ({ session, db, audit }, input) =>
    db(async (tx) => {
      await releaseHeldBed(tx, session.clinicId, input.id, session.userId);
      await audit(tx, { action: "HELD_BED_RELEASED", targetType: "transfer", targetId: input.id });
    }),
);
