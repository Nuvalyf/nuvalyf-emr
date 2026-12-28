"use server";

// The approvals inbox: decide, and delegate approval up to an amount.
import { z } from "zod";
import { clinicAction } from "@/lib/auth/actions";
import { can } from "@/lib/auth/clinic-session";
import { idField, optionalText, requiredText } from "@/lib/validation";
import { atClinicTime, localDateTime } from "./validation";
import { APPROVAL_EXECUTORS_LOADED } from "./approval-executors";
import { addDelegation, decideApproval, endDelegation } from "./approvals.service";

const MODULE = "hms_approvals" as const;
void APPROVAL_EXECUTORS_LOADED;

// Delegates may decide within their limit, so the check is in the service.
export const decideApprovalAction = clinicAction(
  { name: "hospital.decideApproval", permission: null, module: MODULE, schema: z.object({ id: idField, decision: z.enum(["approve", "reject"]), note: optionalText(300) }) },
  async ({ session, db, audit }, input) =>
    db(async (tx) => {
      const a = await decideApproval(tx, session.clinicId, input.id, { approve: input.decision === "approve", note: input.note }, { id: session.userId, hasPermission: can(session, "approval:decide") });
      await audit(tx, { action: input.decision === "approve" ? "APPROVAL_APPROVED" : "APPROVAL_REJECTED", targetType: "approval", targetId: input.id, details: { kind: a.kind, subject: a.subjectId, note: input.note } });
    }),
);

export const addDelegationAction = clinicAction(
  {
    name: "hospital.addDelegation",
    permission: "approval:decide",
    module: MODULE,
    schema: z.object({ delegateId: idField, amountLimit: requiredText(12, "Limit").regex(/^\d{1,9}(\.\d{1,2})?$/, "Enter an amount"), validUntil: localDateTime("Valid until") }),
  },
  async ({ session, db, audit }, input) =>
    db(async (tx) => {
      await addDelegation(tx, session.clinicId, { ...input, validUntil: atClinicTime(input.validUntil, session.timezone) }, session.userId);
      await audit(tx, { action: "APPROVAL_DELEGATED", targetType: "user", targetId: input.delegateId, details: { limit: input.amountLimit, until: input.validUntil } });
    }),
);

export const endDelegationAction = clinicAction(
  { name: "hospital.endDelegation", permission: "approval:decide", module: MODULE, schema: z.object({ id: idField }) },
  async ({ db, audit }, input) =>
    db(async (tx) => {
      await endDelegation(tx, input.id);
      await audit(tx, { action: "APPROVAL_DELEGATION_ENDED", targetType: "approval_delegation", targetId: input.id });
    }),
);
