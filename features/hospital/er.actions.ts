"use server";

// Phase 1: emergency department actions.
import { z } from "zod";
import { clinicAction } from "@/lib/auth/actions";
import { can } from "@/lib/auth/clinic-session";
import { AppError } from "@/lib/errors";
import { checkbox, idField, optionalId, optionalInt, optionalText, requiredText } from "@/lib/validation";
import { todayInTimeZone } from "@/lib/time";
import { atClinicTime, localDateTime, notFuture, optionalLocalDateTime, vitalsFields } from "./validation";
import {
  addErCharge,
  assignBay,
  closeCode,
  completeExit,
  decideDisposition,
  linkPatient,
  markLwbs,
  markMlc,
  moveToObservation,
  raiseCode,
  registerArrival,
  respondToCode,
  saveAssessment,
  saveTriage,
  setFlags,
  setMassCasualty,
  voidErCharge,
} from "./er.service";

const MODULE = "hms_emergency" as const;
const money = (label: string) => z.string({ message: `${label} is required` }).trim().regex(/^\d{1,9}(\.\d{1,2})?$/, `${label}: enter an amount like 500 or 500.50`);
const sexField = z.enum(["female", "male", "other", "unknown"], { message: "Choose the sex" });


export const registerArrivalAction = clinicAction(
  {
    name: "er.register",
    permission: "er:register",
    module: MODULE,
    schema: z.object({
      patientId: optionalId,
      name: optionalText(120),
      unknown: checkbox,
      approxAge: optionalInt(0, 120, "Age"),
      sex: sexField,
      arrivalMode: requiredText(30, "Arrival mode"),
      broughtBy: optionalText(200),
      arrivedAt: localDateTime("Arrival time"),
    }),
  },
  async ({ session, db, audit }, input) =>
    db(async (tx) => {
      const arrivedAt = atClinicTime(input.arrivedAt, session.timezone);
      const future = notFuture(arrivedAt, "The arrival time");
      if (future) throw new AppError(future);
      const row = await registerArrival(tx, session.clinicId, { ...input, arrivedAt }, session.userId, todayInTimeZone(session.timezone));
      await audit(tx, { action: "ER_ARRIVAL_REGISTERED", targetType: "er_visit", targetId: row.id, patientId: row.patientId });
      return row;
    }),
);

export const saveTriageAction = clinicAction(
  {
    name: "er.triage",
    permission: "er:read",
    module: MODULE,
    schema: z.object({
      id: idField,
      complaint: requiredText(200, "Chief complaint"),
      level: z.coerce.number().int().min(1, "Choose the triage level").max(5),
      reason: optionalText(300),
      pain: optionalInt(0, 10, "Pain"),
      consciousness: optionalText(20),
      allergies: optionalText(300),
      pregnancy: optionalText(20),
      infectionScreen: optionalText(20),
      oxygenSupport: optionalText(20),
      sendToResus: checkbox,
      ...vitalsFields,
    }),
  },
  async ({ session, db, audit }, input) =>
    db(async (tx) => {
      if (!can(session, "nursing:care") && !can(session, "er:treat")) throw new AppError("Triage is done by a nurse or doctor.");
      const { temperature, pulse, systolic, diastolic, respiratoryRate, spo2, bloodSugar, weight, oxygenSupport } = input;
      const anyVital = [temperature, pulse, systolic, diastolic, respiratoryRate, spo2, bloodSugar, weight].some((v) => v !== null);
      const res = await saveTriage(
        tx,
        session.clinicId,
        input.id,
        { ...input, vitals: anyVital ? { temperature, pulse, systolic, diastolic, respiratoryRate, spo2, bloodSugar, weight, oxygenSupport, recordedAt: new Date() } : null },
        session.userId,
      );
      await audit(tx, { action: "ER_TRIAGED", targetType: "er_visit", targetId: input.id, patientId: res.patientId });
    }),
);

export const assignBayAction = clinicAction(
  {
    name: "er.assignBay",
    permission: "er:read",
    module: MODULE,
    schema: z.object({ id: idField, zone: requiredText(20, "Zone"), bay: requiredText(20, "Bay"), doctorId: optionalId, nurseId: optionalId }),
  },
  async ({ session, db, audit }, input) =>
    db(async (tx) => {
      const res = await assignBay(tx, session.clinicId, input.id, input, session.userId);
      await audit(tx, { action: "ER_BAY_ASSIGNED", targetType: "er_visit", targetId: input.id, patientId: res.patientId });
    }),
);

export const saveAssessmentAction = clinicAction(
  {
    name: "er.assessment",
    permission: "er:treat",
    module: MODULE,
    schema: z.object({ id: idField, history: requiredText(4000, "History"), examination: requiredText(4000, "Examination"), diagnosis: requiredText(300, "Provisional diagnosis"), sign: checkbox }),
  },
  async ({ session, db, audit }, input) =>
    db(async (tx) => {
      const res = await saveAssessment(tx, session.clinicId, input.id, input, session.userId);
      await audit(tx, { action: input.sign ? "ER_ASSESSMENT_SIGNED" : "ER_ASSESSMENT_SAVED", targetType: "er_visit", targetId: input.id, patientId: res.patientId });
    }),
);

export const observationAction = clinicAction(
  { name: "er.observation", permission: "er:treat", module: MODULE, schema: z.object({ id: idField, reason: requiredText(300, "Reason"), reviewAt: localDateTime("Review time") }) },
  async ({ session, db, audit }, input) =>
    db(async (tx) => {
      const res = await moveToObservation(tx, session.clinicId, input.id, { reason: input.reason, reviewAt: atClinicTime(input.reviewAt, session.timezone) }, session.userId);
      await audit(tx, { action: "ER_OBSERVATION", targetType: "er_visit", targetId: input.id, patientId: res.patientId });
    }),
);

export const setFlagsAction = clinicAction(
  { name: "er.flags", permission: "er:read", module: MODULE, schema: z.object({ id: idField, isolation: checkbox, critical: checkbox }) },
  async ({ session, db, audit }, input) =>
    db(async (tx) => {
      const res = await setFlags(tx, session.clinicId, input.id, input, session.userId);
      await audit(tx, { action: "ER_FLAGS_SET", targetType: "er_visit", targetId: input.id, patientId: res.patientId });
    }),
);

export const markMlcAction = clinicAction(
  {
    name: "er.mlc",
    permission: "er:treat",
    module: MODULE,
    schema: z.object({ id: idField, caseType: requiredText(30, "Case type"), mlcNumber: optionalText(40), policeStation: optionalText(120), intimatedAt: optionalLocalDateTime, officer: optionalText(120) }),
  },
  async ({ session, db, audit }, input) =>
    db(async (tx) => {
      const res = await markMlc(tx, session.clinicId, input.id, { ...input, intimatedAt: input.intimatedAt ? atClinicTime(input.intimatedAt, session.timezone) : null }, session.userId);
      await audit(tx, { action: "ER_MLC_MARKED", targetType: "er_visit", targetId: input.id, patientId: res.patientId });
    }),
);

export const linkPatientAction = clinicAction(
  { name: "er.linkPatient", permission: "er:register", module: MODULE, schema: z.object({ id: idField, mrn: requiredText(30, "Record number") }) },
  async ({ session, db, audit }, input) =>
    db(async (tx) => {
      const res = await linkPatient(tx, session.clinicId, input.id, input.mrn, session.userId);
      await audit(tx, { action: "ER_PATIENT_LINKED", targetType: "er_visit", targetId: input.id, patientId: res.patientId, details: { previous: res.previous } });
    }),
);

export const dispositionAction = clinicAction(
  {
    name: "er.disposition",
    permission: "er:treat",
    module: MODULE,
    schema: z.object({
      id: idField,
      decision: z.enum(["admit", "discharge", "refer", "ot", "observe", "lama", "lwbs", "death"], { message: "Choose the decision" }),
      diagnosis: requiredText(300, "Diagnosis"),
      condition: optionalText(40),
      instructions: optionalText(2000),
      wardType: optionalText(40),
      priority: optionalText(10),
      isolationType: optionalText(15),
      speciality: optionalText(60),
      referTo: optionalText(200),
      deathAt: optionalLocalDateTime,
      lamaFormSigned: checkbox,
    }),
  },
  async ({ session, db, audit }, input) =>
    db(async (tx) => {
      const res = await decideDisposition(
        tx,
        session.clinicId,
        input.id,
        { ...input, deathAt: input.deathAt ? atClinicTime(input.deathAt, session.timezone) : null },
        session.userId,
        todayInTimeZone(session.timezone),
      );
      await audit(tx, { action: "ER_DISPOSITION", targetType: "er_visit", targetId: input.id, patientId: res.patientId, details: { decision: input.decision } });
      return { requestId: res.requestId };
    }),
);

export const lwbsAction = clinicAction(
  { name: "er.lwbs", permission: "er:read", module: MODULE, schema: z.object({ id: idField }) },
  async ({ session, db, audit }, input) =>
    db(async (tx) => {
      const res = await markLwbs(tx, session.clinicId, input.id, session.userId);
      await audit(tx, { action: "ER_LWBS", targetType: "er_visit", targetId: input.id, patientId: res.patientId });
    }),
);

export const completeExitAction = clinicAction(
  { name: "er.exit", permission: "er:read", module: MODULE, schema: z.object({ id: idField, exitAt: localDateTime("Exit time"), escort: optionalText(120), belongings: optionalText(500) }) },
  async ({ session, db, audit }, input) =>
    db(async (tx) => {
      const exitAt = atClinicTime(input.exitAt, session.timezone);
      const future = notFuture(exitAt, "The exit time");
      if (future) throw new AppError(future);
      const res = await completeExit(tx, session.clinicId, input.id, { ...input, exitAt }, session.userId);
      await audit(tx, { action: "ER_EXIT", targetType: "er_visit", targetId: input.id, patientId: res.patientId });
    }),
);

export const addErChargeAction = clinicAction(
  {
    name: "er.addCharge",
    permission: "er:read",
    module: MODULE,
    schema: z.object({ id: idField, kind: requiredText(15, "Charge type"), description: requiredText(300, "Description"), quantity: z.coerce.number().int().min(1).max(1000), unitAmount: money("Rate") }),
  },
  async ({ session, db, audit }, input) =>
    db(async (tx) => {
      const res = await addErCharge(tx, session.clinicId, input.id, input, session.userId);
      await audit(tx, { action: "ER_CHARGE_ADDED", targetType: "er_visit", targetId: input.id, patientId: res.patientId, details: { kind: input.kind, amount: input.unitAmount, quantity: input.quantity } });
    }),
);

export const voidErChargeAction = clinicAction(
  { name: "er.voidCharge", permission: "billing:manage", module: MODULE, schema: z.object({ chargeId: idField, reason: requiredText(300, "Reason") }) },
  async ({ db, audit }, input) =>
    db(async (tx) => {
      await voidErCharge(tx, input.chargeId, input.reason);
      await audit(tx, { action: "ER_CHARGE_VOIDED", targetType: "er_charge", targetId: input.chargeId, details: { reason: input.reason } });
    }),
);

export const massCasualtyAction = clinicAction(
  { name: "er.massCasualty", permission: "er:treat", module: MODULE, schema: z.object({ active: checkbox }) },
  async ({ session, db, audit }, input) =>
    db(async (tx) => {
      const res = await setMassCasualty(tx, session.clinicId, input.active, session.userId);
      await audit(tx, { action: input.active ? "MASS_CASUALTY_ON" : "MASS_CASUALTY_OFF", targetType: "clinic", targetId: session.clinicId });
      return res;
    }),
);

// Emergency codes: anyone signed in can raise one.
export const raiseCodeAction = clinicAction(
  { name: "er.raiseCode", permission: null, module: MODULE, schema: z.object({ codeKey: requiredText(40, "Code"), location: requiredText(200, "Location"), erVisitId: optionalId, admissionId: optionalId }) },
  async ({ session, db, audit }, input) =>
    db(async (tx) => {
      const res = await raiseCode(tx, session.clinicId, input, session.userId);
      await audit(tx, { action: "EMERGENCY_CODE_RAISED", targetType: "emergency_code", targetId: res.id, details: { code: input.codeKey, location: input.location } });
      return res;
    }),
);

export const respondCodeAction = clinicAction(
  { name: "er.respondCode", permission: null, module: MODULE, schema: z.object({ id: idField, state: z.enum(["acknowledged", "on_the_way"]) }) },
  async ({ session, db }, input) =>
    db(async (tx) => {
      await respondToCode(tx, session.clinicId, input.id, input.state, { id: session.userId, name: session.displayName });
    }),
);

export const closeCodeAction = clinicAction(
  { name: "er.closeCode", permission: "er:read", module: MODULE, schema: z.object({ id: idField, falseAlarm: checkbox, reason: optionalText(300), actions: optionalText(2000) }) },
  async ({ session, db, audit }, input) =>
    db(async (tx) => {
      await closeCode(tx, session.clinicId, input.id, input, session.userId);
      await audit(tx, { action: input.falseAlarm ? "EMERGENCY_CODE_FALSE_ALARM" : "EMERGENCY_CODE_CLOSED", targetType: "emergency_code", targetId: input.id });
    }),
);
