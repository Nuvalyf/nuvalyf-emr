"use server";

// Phase 8: ward stock, indents, counts, crash carts and ward medicine requests.
import { z } from "zod";
import { clinicAction } from "@/lib/auth/actions";
import { can } from "@/lib/auth/clinic-session";
import { AppError } from "@/lib/errors";
import { checkbox, idField, optionalId, optionalText, requiredText } from "@/lib/validation";
import { isValidDateString, todayInTimeZone } from "@/lib/time";
import { requireApprovalRoute } from "./approvals.service";
import { APPROVAL_EXECUTORS_LOADED } from "./approval-executors";
import {
  cartCheck,
  closeIndent,
  decideIndent,
  issueIndent,
  raiseIndent,
  recallBatch,
  receiveIndent,
  receiveStock,
  reportDamage,
  requestMedicine,
  returnStock,
  saveCart,
  saveItem,
  setLevel,
  startCount,
  submitCount,
  submitIndent,
  updateMedicineRequest,
  useItem,
} from "./stock.service";

const MODULE = "hms_stock" as const;
void APPROVAL_EXECUTORS_LOADED;
const qty = (label = "Quantity") => z.coerce.number({ message: `${label} is required` }).int(`${label}: whole numbers only`).min(1, `${label} must be at least 1`).max(100000);
const price = z.string().trim().regex(/^\d{1,8}(\.\d{1,2})?$/, "Enter a price like 12 or 12.50");
const optionalDate = z
  .string()
  .optional()
  .refine((v) => !v || isValidDateString(v), "Enter a valid date");
const numbersFrom = (input: Record<string, unknown>, prefix: string) => {
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(input)) {
    if (!k.startsWith(prefix) || v === undefined || v === null || v === "") continue;
    const n = Number(v);
    if (!Number.isInteger(n) || n < 0) throw new AppError("Quantities must be whole numbers, 0 or more.");
    out[k.slice(prefix.length)] = n;
  }
  return out;
};
const textsFrom = (input: Record<string, unknown>, prefix: string) => {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(input)) if (k.startsWith(prefix) && typeof v === "string" && v.trim()) out[k.slice(prefix.length)] = v.trim();
  return out;
};

export const saveItemAction = clinicAction(
  { name: "stock.saveItem", permission: "wardstock:manage", module: MODULE, schema: z.object({ name: requiredText(150, "Name"), category: requiredText(20, "Category"), unit: requiredText(20, "Unit"), price, chargeable: checkbox, isControlled: checkbox }) },
  async ({ session, db, audit }, input) =>
    db(async (tx) => {
      const r = await saveItem(tx, session.clinicId, input);
      await audit(tx, { action: "WARD_ITEM_CREATED", targetType: "ward_item", targetId: r.id, details: { name: input.name } });
      return r;
    }),
);

export const setLevelAction = clinicAction(
  { name: "stock.setLevel", permission: "wardstock:manage", module: MODULE, schema: z.object({ itemId: idField, locationId: idField, parLevel: z.coerce.number().int().min(0).max(100000), reorderLevel: z.coerce.number().int().min(0).max(100000) }) },
  async ({ session, db }, input) => db((tx) => setLevel(tx, session.clinicId, input)),
);

export const receiveStockAction = clinicAction(
  { name: "stock.receive", permission: "wardstock:manage", module: MODULE, schema: z.object({ itemId: idField, locationId: idField, batchNo: requiredText(40, "Batch"), expiry: optionalDate, quantity: qty(), note: optionalText(300) }) },
  async ({ session, db, audit }, input) =>
    db(async (tx) => {
      await receiveStock(tx, session.clinicId, input, session.userId, todayInTimeZone(session.timezone));
      await audit(tx, { action: "WARD_STOCK_RECEIVED", targetType: "ward_item", targetId: input.itemId, details: { batch: input.batchNo, quantity: input.quantity } });
    }),
);

export const useItemAction = clinicAction(
  { name: "stock.use", permission: "wardstock:use", module: MODULE, schema: z.object({ itemId: idField, locationId: idField, quantity: qty(), admissionId: optionalId, witnessId: optionalId, note: optionalText(300) }) },
  async ({ session, db, audit }, input) =>
    db(async (tx) => {
      await useItem(tx, session.clinicId, input, session.userId, todayInTimeZone(session.timezone));
      await audit(tx, { action: "WARD_STOCK_USED", targetType: "ward_item", targetId: input.itemId, details: { quantity: input.quantity, admissionId: input.admissionId ?? null } });
    }),
);

export const returnStockAction = clinicAction(
  { name: "stock.return", permission: "wardstock:use", module: MODULE, schema: z.object({ batchId: idField, quantity: qty(), reason: requiredText(30, "Reason"), toLocationId: optionalId, note: optionalText(300) }) },
  async ({ session, db, audit }, input) =>
    db(async (tx) => {
      await returnStock(tx, session.clinicId, input, session.userId);
      await audit(tx, { action: "WARD_STOCK_RETURNED", targetType: "ward_batch", targetId: input.batchId, details: { quantity: input.quantity, reason: input.reason } });
    }),
);

export const damageAction = clinicAction(
  { name: "stock.damage", permission: "wardstock:use", module: MODULE, schema: z.object({ batchId: idField, quantity: qty(), reason: requiredText(30, "Reason"), note: optionalText(300) }) },
  async ({ session, db, audit }, input) =>
    db(async (tx) => {
      requireApprovalRoute(session, "wardstock:manage");
      const a = await reportDamage(tx, session.clinicId, input, session.userId);
      await audit(tx, { action: "WARD_STOCK_WRITEOFF_REQUESTED", targetType: "approval", targetId: a.id, details: { batchId: input.batchId, quantity: input.quantity } });
    }),
);

export const recallAction = clinicAction(
  { name: "stock.recall", permission: "wardstock:manage", module: MODULE, schema: z.object({ batchId: idField }) },
  async ({ session, db, audit }, input) =>
    db(async (tx) => {
      await recallBatch(tx, session.clinicId, input.batchId, session.userId);
      await audit(tx, { action: "WARD_BATCH_RECALLED", targetType: "ward_batch", targetId: input.batchId });
    }),
);

export const raiseIndentAction = clinicAction(
  {
    name: "stock.raiseIndent",
    permission: "wardstock:use",
    module: MODULE,
    schema: z.object({ kind: z.enum(["ward", "branch"]), fromLocationId: idField, toLocationId: idField, priority: z.enum(["routine", "urgent", "emergency"]), note: optionalText(300), draft: checkbox }).catchall(z.unknown()),
  },
  async ({ session, db, audit }, input) => {
    if (input.kind === "branch" && !can(session, "wardstock:manage")) throw new AppError("Branch transfers are raised by the store.");
    const quantities = numbersFrom(input, "qty");
    const lines = [1, 2, 3, 4, 5]
      .map((n) => ({ itemId: input[`item${n}`], quantity: quantities[String(n)] ?? 0 }))
      .filter((l): l is { itemId: string; quantity: number } => typeof l.itemId === "string" && z.uuid().safeParse(l.itemId).success && l.quantity > 0);
    return db(async (tx) => {
      const r = await raiseIndent(tx, session.clinicId, { kind: input.kind, fromLocationId: input.fromLocationId, toLocationId: input.toLocationId, priority: input.priority, note: input.note, lines, submit: !input.draft }, session.userId, todayInTimeZone(session.timezone));
      await audit(tx, { action: "INDENT_RAISED", targetType: "indent", targetId: r.id, details: { number: r.number, kind: input.kind } });
      return r;
    });
  },
);

export const submitIndentAction = clinicAction(
  { name: "stock.submitIndent", permission: "wardstock:use", module: MODULE, schema: z.object({ id: idField }) },
  async ({ session, db }, input) => db((tx) => submitIndent(tx, session.clinicId, input.id, session.userId)),
);

export const decideIndentAction = clinicAction(
  { name: "stock.decideIndent", permission: "wardstock:manage", module: MODULE, schema: z.object({ id: idField, approve: z.enum(["yes", "no"]), reason: optionalText(300) }).catchall(z.unknown()) },
  async ({ session, db, audit }, input) =>
    db(async (tx) => {
      await decideIndent(tx, session.clinicId, input.id, { approve: input.approve === "yes", reason: input.reason, quantities: numbersFrom(input, "q_") }, session.userId);
      await audit(tx, { action: input.approve === "yes" ? "INDENT_APPROVED" : "INDENT_REJECTED", targetType: "indent", targetId: input.id });
    }),
);

export const issueIndentAction = clinicAction(
  { name: "stock.issueIndent", permission: "wardstock:manage", module: MODULE, schema: z.object({ id: idField }) },
  async ({ session, db, audit }, input) =>
    db(async (tx) => {
      await issueIndent(tx, session.clinicId, input.id, session.userId, todayInTimeZone(session.timezone));
      await audit(tx, { action: "INDENT_ISSUED", targetType: "indent", targetId: input.id });
    }),
);

export const receiveIndentAction = clinicAction(
  { name: "stock.receiveIndent", permission: "wardstock:use", module: MODULE, schema: z.object({ id: idField, note: optionalText(300) }).catchall(z.unknown()) },
  async ({ session, db, audit }, input) =>
    db(async (tx) => {
      await receiveIndent(tx, session.clinicId, input.id, { received: numbersFrom(input, "r_"), note: input.note }, session.userId);
      await audit(tx, { action: "INDENT_RECEIVED", targetType: "indent", targetId: input.id });
    }),
);

export const closeIndentAction = clinicAction(
  { name: "stock.closeIndent", permission: "wardstock:use", module: MODULE, schema: z.object({ id: idField, status: z.enum(["closed", "cancelled"]), reason: optionalText(300) }) },
  async ({ session, db, audit }, input) =>
    db(async (tx) => {
      await closeIndent(tx, session.clinicId, input.id, input, session.userId);
      await audit(tx, { action: input.status === "closed" ? "INDENT_CLOSED" : "INDENT_CANCELLED", targetType: "indent", targetId: input.id });
    }),
);

export const startCountAction = clinicAction(
  { name: "stock.startCount", permission: "wardstock:use", module: MODULE, schema: z.object({ locationId: idField }) },
  async ({ session, db }, input) => db((tx) => startCount(tx, session.clinicId, input.locationId, session.userId)),
);

export const submitCountAction = clinicAction(
  { name: "stock.submitCount", permission: "wardstock:use", module: MODULE, schema: z.object({ id: idField }).catchall(z.unknown()) },
  async ({ session, db, audit }, input) =>
    db(async (tx) => {
      requireApprovalRoute(session, "wardstock:manage");
      const r = await submitCount(tx, session.clinicId, input.id, { counted: numbersFrom(input, "c_"), reasons: textsFrom(input, "why_") }, session.userId);
      await audit(tx, { action: "STOCK_COUNT_SUBMITTED", targetType: "stock_count", targetId: input.id, details: { needsApproval: r.approval } });
      return r;
    }),
);

export const saveCartAction = clinicAction(
  { name: "stock.saveCart", permission: "wardstock:manage", module: MODULE, schema: z.object({ name: requiredText(80, "Name"), locationId: optionalId, sealNumber: optionalText(40), checklist: requiredText(2000, "Checklist") }) },
  async ({ session, db }, input) =>
    db((tx) =>
      saveCart(tx, session.clinicId, {
        ...input,
        checklist: input.checklist
          .split(/\r?\n/)
          .map((s) => s.trim())
          .filter(Boolean),
      }),
    ),
);

export const cartCheckAction = clinicAction(
  { name: "stock.cartCheck", permission: "wardstock:use", module: MODULE, schema: z.object({ id: idField, kind: z.enum(["check", "used", "restocked"]), sealIntact: z.enum(["yes", "no"]).optional(), sealNumber: optionalText(40), note: optionalText(300) }) },
  async ({ session, db, audit }, input) =>
    db(async (tx) => {
      await cartCheck(tx, session.clinicId, input.id, { ...input, sealIntact: input.sealIntact ? input.sealIntact === "yes" : undefined }, session.userId);
      await audit(tx, { action: "CRASH_CART_CHECK", targetType: "crash_cart", targetId: input.id, details: { kind: input.kind } });
    }),
);

export const requestMedicineAction = clinicAction(
  { name: "stock.requestMedicine", permission: "nursing:care", module: MODULE, schema: z.object({ admissionId: idField, medicine: requiredText(200, "Medicine"), quantity: qty(), note: optionalText(300) }) },
  async ({ session, db, audit }, input) =>
    db(async (tx) => {
      await requestMedicine(tx, session.clinicId, input, session.userId);
      await audit(tx, { action: "WARD_MEDICINE_REQUESTED", targetType: "admission", targetId: input.admissionId, details: { medicine: input.medicine, quantity: input.quantity } });
    }),
);

// The pharmacy issues; the ward receives and returns.
export const medicineStatusAction = clinicAction(
  { name: "stock.medicineStatus", permission: null, module: MODULE, schema: z.object({ id: idField, status: z.enum(["issued", "not_available", "received", "returned", "closed"]), returnedQuantity: z.coerce.number().int().min(1).optional(), note: optionalText(300) }) },
  async ({ session, db, audit }, input) => {
    const pharmacy = input.status === "issued" || input.status === "not_available";
    if (pharmacy ? !can(session, "wardstock:manage") : !can(session, "nursing:care") && !can(session, "wardstock:manage")) throw new AppError(pharmacy ? "Only the pharmacy or store issues medicines." : "Only the ward receives or returns medicines.");
    return db(async (tx) => {
      await updateMedicineRequest(tx, session.clinicId, input.id, input, session.userId);
      await audit(tx, { action: "WARD_MEDICINE_STATUS", targetType: "ward_medicine_request", targetId: input.id, details: { status: input.status } });
    });
  },
);

