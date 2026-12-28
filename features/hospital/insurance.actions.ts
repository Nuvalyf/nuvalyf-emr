"use server";

// Phase 7: the insurance desk.
import { z } from "zod";
import { clinicAction } from "@/lib/auth/actions";
import { AppError } from "@/lib/errors";
import { idField, optionalId, optionalMoney, optionalText, requiredText } from "@/lib/validation";
import { todayInTimeZone } from "@/lib/time";
import { addCaseDocument, addCaseNote, assignCase, cancelCase, caseStep, CASE_STEPS, openCase, switchToManual } from "./insurance.service";

const MODULE = "hms_insurance" as const;
const PERM = "insurance:manage" as const;

export const openCaseAction = clinicAction(
  {
    name: "insurance.open",
    permission: PERM,
    module: MODULE,
    schema: z.object({ source: optionalText(80), requestId: optionalId, admissionId: optionalId, payerId: optionalId, policyNumber: optionalText(80), beneficiaryId: optionalText(80), amount: optionalMoney }),
  },
  async ({ session, db, audit }, input) =>
    db(async (tx) => {
      // The desk picks "admission:<id>" or "request:<id>" from one list.
      let { requestId, admissionId } = input;
      if (input.source) {
        const [kind, id] = input.source.split(":");
        if (!z.uuid().safeParse(id).success) throw new AppError("Choose the admission or request.");
        if (kind === "admission") admissionId = id;
        else if (kind === "request") requestId = id;
      }
      const r = await openCase(tx, session.clinicId, { ...input, requestId, admissionId }, session.userId, todayInTimeZone(session.timezone));
      await audit(tx, { action: "INSURANCE_CASE_OPENED", targetType: "insurance_case", targetId: r.id, details: { number: r.number } });
      return r;
    }),
);

export const caseStepAction = clinicAction(
  {
    name: "insurance.step",
    permission: PERM,
    module: MODULE,
    schema: z.object({
      id: idField,
      step: z.string().refine((s) => s in CASE_STEPS, "Unknown step"),
      result: optionalText(30),
      amount: optionalMoney,
      reference: optionalText(100),
      category: optionalText(30),
      note: optionalText(1000),
      deductionReason: optionalText(30),
      deductionAmount: optionalMoney,
      deductionReason2: optionalText(30),
      deductionAmount2: optionalMoney,
    }),
  },
  async ({ session, db, audit }, input) =>
    db(async (tx) => {
      const deductions = [
        { reason: input.deductionReason, amount: input.deductionAmount },
        { reason: input.deductionReason2, amount: input.deductionAmount2 },
      ].filter((d): d is { reason: string; amount: string } => !!d.reason && !!d.amount);
      const c = await caseStep(tx, session.clinicId, input.id, { ...input, deductions }, session.userId);
      await audit(tx, { action: "INSURANCE_CASE_STEP", targetType: "insurance_case", targetId: input.id, patientId: c.patientId, details: { step: input.step, status: c.status, amount: input.amount ?? null } });
    }),
);

export const assignCaseAction = clinicAction(
  { name: "insurance.assign", permission: PERM, module: MODULE, schema: z.object({ id: idField, ownerId: optionalId }) },
  async ({ session, db, audit }, input) =>
    db(async (tx) => {
      const owner = input.ownerId ?? session.userId;
      await assignCase(tx, session.clinicId, input.id, owner, session.userId);
      await audit(tx, { action: "INSURANCE_CASE_ASSIGNED", targetType: "insurance_case", targetId: input.id, details: { ownerId: owner } });
    }),
);

export const caseDocumentAction = clinicAction(
  { name: "insurance.document", permission: PERM, module: MODULE, schema: z.object({ id: idField, type: requiredText(30, "Document"), name: optionalText(120), note: optionalText(300) }) },
  async ({ session, db, audit }, input) =>
    db(async (tx) => {
      await addCaseDocument(tx, session.clinicId, input.id, input, session.userId);
      await audit(tx, { action: "INSURANCE_DOCUMENT_ADDED", targetType: "insurance_case", targetId: input.id, details: { type: input.type } });
    }),
);

export const caseManualAction = clinicAction(
  { name: "insurance.manual", permission: PERM, module: MODULE, schema: z.object({ id: idField, reason: requiredText(40, "Reason"), note: optionalText(300) }) },
  async ({ session, db, audit }, input) =>
    db(async (tx) => {
      await switchToManual(tx, session.clinicId, input.id, input, session.userId);
      await audit(tx, { action: "INSURANCE_CASE_MANUAL", targetType: "insurance_case", targetId: input.id, details: { reason: input.reason } });
    }),
);

export const caseNoteAction = clinicAction(
  { name: "insurance.note", permission: PERM, module: MODULE, schema: z.object({ id: idField, note: requiredText(1000, "Note") }) },
  async ({ session, db }, input) => db((tx) => addCaseNote(tx, session.clinicId, input.id, input.note, session.userId)),
);

export const cancelCaseAction = clinicAction(
  { name: "insurance.cancel", permission: PERM, module: MODULE, schema: z.object({ id: idField, reason: requiredText(300, "Reason") }) },
  async ({ session, db, audit }, input) =>
    db(async (tx) => {
      await cancelCase(tx, session.clinicId, input.id, input.reason, session.userId);
      await audit(tx, { action: "INSURANCE_CASE_CANCELLED", targetType: "insurance_case", targetId: input.id, details: { reason: input.reason } });
    }),
);
