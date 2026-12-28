"use server";

// Phase 6: discharge, clearances, bill freeze and final bill, money approvals.
import { z } from "zod";
import { clinicAction } from "@/lib/auth/actions";
import { can } from "@/lib/auth/clinic-session";
import { AppError } from "@/lib/errors";
import { checkbox, idField, optionalText, requiredText, stringList } from "@/lib/validation";
import { isValidDateString, todayInTimeZone } from "@/lib/time";
import { requireApprovalRoute } from "./approvals.service";
import { APPROVAL_EXECUTORS_LOADED } from "./approval-executors";
import {
  CLEARANCE_PERMISSION,
  cancelDischarge,
  closeStay,
  finaliseBill,
  freezeBill,
  markLeft,
  orderDischarge,
  planDischarge,
  requestChargeCancel,
  requestDiscount,
  requestRefund,
  requestReopen,
  requestUnpaidDischarge,
  updateClearance,
} from "./discharge.service";
import { DISCOUNT_REASONS, REFUND_REASONS, labelOf } from "./lists";

const reasonText = (list: { value: string; label: string }[], v: string) => (list.some((o) => o.value === v) ? labelOf(list, v) : v);

const MODULE = "hms_inpatient" as const;
void APPROVAL_EXECUTORS_LOADED;
const amount = (label: string) => z.string({ message: `${label} is required` }).trim().regex(/^\d{1,9}(\.\d{1,2})?$/, `${label}: enter an amount like 500 or 500.50`);
const target = z.object({ admissionId: idField });

export const planDischargeAction = clinicAction(
  { name: "discharge.plan", permission: "discharge:sign", module: MODULE, schema: z.object({ admissionId: idField, date: z.string().refine(isValidDateString, "Enter the planned date"), note: optionalText(300) }) },
  async ({ session, db, audit }, input) =>
    db(async (tx) => {
      if (input.date < todayInTimeZone(session.timezone)) throw new AppError("The planned date cannot be in the past.");
      await planDischarge(tx, session.clinicId, input.admissionId, input, session.userId);
      await audit(tx, { action: "DISCHARGE_PLANNED", targetType: "admission", targetId: input.admissionId, details: { date: input.date } });
    }),
);

export const cancelDischargeAction = clinicAction(
  { name: "discharge.cancel", permission: "discharge:sign", module: MODULE, schema: z.object({ admissionId: idField, reason: requiredText(300, "Reason") }) },
  async ({ session, db, audit }, input) =>
    db(async (tx) => {
      await cancelDischarge(tx, session.clinicId, input.admissionId, input.reason, session.userId);
      await audit(tx, { action: "DISCHARGE_CANCELLED", targetType: "admission", targetId: input.admissionId, details: { reason: input.reason } });
    }),
);

export const orderDischargeAction = clinicAction(
  { name: "discharge.order", permission: "discharge:sign", module: MODULE, schema: z.object({ admissionId: idField, type: requiredText(15, "Discharge type"), note: optionalText(300), lamaFormSigned: checkbox }) },
  async ({ session, db, audit }, input) =>
    db(async (tx) => {
      await orderDischarge(tx, session.clinicId, input.admissionId, input, session.userId);
      await audit(tx, { action: "DISCHARGE_ORDERED", targetType: "admission", targetId: input.admissionId, details: { type: input.type } });
    }),
);

// Each department clears its own row; the permission depends on the row.
export const clearanceAction = clinicAction(
  {
    name: "discharge.clearance",
    permission: null,
    module: MODULE,
    schema: z.object({ admissionId: idField, department: z.enum(["doctor", "nursing", "pharmacy", "lab", "billing", "insurance"]), status: z.enum(["cleared", "issue", "not_needed"]), note: optionalText(300) }),
  },
  async ({ session, db, audit }, input) => {
    const needed = CLEARANCE_PERMISSION[input.department];
    if (!can(session, needed) && !can(session, "approval:decide")) throw new AppError("This clearance belongs to another department.");
    return db(async (tx) => {
      await updateClearance(tx, session.clinicId, input.admissionId, input, session.userId);
      await audit(tx, { action: "DISCHARGE_CLEARANCE", targetType: "admission", targetId: input.admissionId, details: { department: input.department, status: input.status } });
    });
  },
);

export const freezeBillAction = clinicAction(
  { name: "discharge.freezeBill", permission: "inpatient:bill", module: MODULE, schema: target },
  async ({ session, db, audit }, input) =>
    db(async (tx) => {
      await freezeBill(tx, session.clinicId, input.admissionId, session.userId, todayInTimeZone(session.timezone));
      await audit(tx, { action: "BILL_FROZEN", targetType: "admission", targetId: input.admissionId });
    }),
);

export const finaliseBillAction = clinicAction(
  { name: "discharge.finaliseBill", permission: "inpatient:bill", module: MODULE, schema: target },
  async ({ session, db, audit }, input) =>
    db(async (tx) => {
      await finaliseBill(tx, session.clinicId, input.admissionId, session.userId);
      await audit(tx, { action: "BILL_FINALISED", targetType: "admission", targetId: input.admissionId });
    }),
);

export const reopenBillAction = clinicAction(
  { name: "discharge.reopenBill", permission: "inpatient:bill", module: MODULE, schema: z.object({ admissionId: idField, reason: requiredText(300, "Reason") }) },
  async ({ session, db, audit }, input) =>
    db(async (tx) => {
      requireApprovalRoute(session, "inpatient:adjust");
      const a = await requestReopen(tx, session.clinicId, input.admissionId, reasonText(REFUND_REASONS, input.reason), session.userId);
      await audit(tx, { action: "BILL_REOPEN_REQUESTED", targetType: "approval", targetId: a.id, details: { admissionId: input.admissionId, reason: input.reason } });
    }),
);

export const discountRequestAction = clinicAction(
  { name: "discharge.discount", permission: "inpatient:bill", module: MODULE, schema: z.object({ admissionId: idField, amount: amount("Discount"), reason: requiredText(300, "Reason") }) },
  async ({ session, db, audit }, input) =>
    db(async (tx) => {
      requireApprovalRoute(session, "inpatient:adjust");
      const r = await requestDiscount(tx, session.clinicId, input.admissionId, { ...input, reason: reasonText(DISCOUNT_REASONS, input.reason), canApplyDirectly: can(session, "inpatient:adjust") }, session.userId);
      await audit(tx, { action: r.applied ? "DISCOUNT_APPLIED" : "DISCOUNT_REQUESTED", targetType: "admission", targetId: input.admissionId, details: { amount: input.amount, reason: input.reason } });
      return r;
    }),
);

export const refundRequestAction = clinicAction(
  { name: "discharge.refund", permission: "inpatient:bill", module: MODULE, schema: z.object({ admissionId: idField, amount: amount("Refund"), method: z.enum(["cash", "upi", "card", "bank", "cheque"], { message: "Choose how the money goes back" }), reason: requiredText(300, "Reason") }) },
  async ({ session, db, audit }, input) =>
    db(async (tx) => {
      requireApprovalRoute(session, "inpatient:bill");
      const a = await requestRefund(tx, session.clinicId, input.admissionId, { ...input, reason: reasonText(REFUND_REASONS, input.reason) }, session.userId);
      await audit(tx, { action: "REFUND_REQUESTED", targetType: "approval", targetId: a.id, details: { admissionId: input.admissionId, amount: input.amount } });
    }),
);

export const chargeCancelRequestAction = clinicAction(
  { name: "discharge.chargeCancel", permission: "inpatient:bill", module: MODULE, schema: z.object({ chargeId: idField, reason: requiredText(300, "Reason") }) },
  async ({ session, db, audit }, input) =>
    db(async (tx) => {
      requireApprovalRoute(session, "inpatient:adjust");
      const a = await requestChargeCancel(tx, session.clinicId, input.chargeId, reasonText(REFUND_REASONS, input.reason), session.userId);
      await audit(tx, { action: "CHARGE_CANCEL_REQUESTED", targetType: "approval", targetId: a.id, details: { chargeId: input.chargeId } });
    }),
);

export const unpaidDischargeAction = clinicAction(
  { name: "discharge.unpaid", permission: "inpatient:bill", module: MODULE, schema: z.object({ admissionId: idField, reason: requiredText(300, "Reason") }) },
  async ({ session, db, audit }, input) =>
    db(async (tx) => {
      requireApprovalRoute(session, "inpatient:adjust");
      const a = await requestUnpaidDischarge(tx, session.clinicId, input.admissionId, input.reason, session.userId);
      await audit(tx, { action: "UNPAID_DISCHARGE_REQUESTED", targetType: "approval", targetId: a.id, details: { admissionId: input.admissionId } });
    }),
);

export const markLeftAction = clinicAction(
  { name: "discharge.left", permission: "nursing:care", module: MODULE, schema: z.object({ admissionId: idField, checklist: stringList }) },
  async ({ session, db, audit }, input) =>
    db(async (tx) => {
      const r = await markLeft(tx, session.clinicId, input.admissionId, input, session.userId);
      await audit(tx, { action: "PATIENT_LEFT", targetType: "admission", targetId: input.admissionId, details: { gatePass: r.gatePass } });
      return r;
    }),
);

export const closeStayAction = clinicAction(
  { name: "discharge.close", permission: "inpatient:bill", module: MODULE, schema: target },
  async ({ session, db, audit }, input) =>
    db(async (tx) => {
      await closeStay(tx, session.clinicId, input.admissionId, session.userId);
      await audit(tx, { action: "STAY_CLOSED", targetType: "admission", targetId: input.admissionId });
    }),
);
