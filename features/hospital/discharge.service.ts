import "server-only";

// Phase 6: discharge. Plan → order → parallel clearances → signed summary →
// frozen and final bill → collect, refund or approved credit → patient leaves
// → bed to cleaning → stay closed. Money that needs a second person (discount
// above the limit, refund, reopen, charge cancellation, unpaid discharge)
// goes to the approvals inbox; what an approval does is registered here.
import { and, asc, eq, inArray, isNull, ne } from "drizzle-orm";
import type { Tx } from "@/lib/db";
import { admissionCharges, admissionDetails, admissions, bedStays, clinicalOrders, dischargeClearances, dischargeSummaries, nurseAssignments, patients } from "@/lib/db/schema";
import { AppError } from "@/lib/errors";
import { fromMinor, toMinor } from "@/lib/money";
import { displayPatientName } from "@/features/patients/patient-rules";
import { admissionBill, dischargePatient, recordAdmissionPayment, setAdmissionDiscount, voidCharge, voidSourceCharge, addSourceCharge } from "@/features/inpatient/inpatient.service";
import { assertTransition, clearanceDepartments, roomRentTax, STAGE_FLOW, TransitionError } from "./hospital-rules";
import { getHospitalSettings, logEvent, notify, setBedStatus } from "./common.service";
import { onApproved, requestApproval } from "./approvals.service";
import { bedBoardData, ensureDetailsForAdmission } from "./requests.service";
import { CLEARANCE_DEPARTMENTS, CRITICAL_WARD_TYPES, DISCHARGE_TYPES, labelOf } from "./lists";
import { PERMISSIONS, type Permission } from "@/lib/access/permissions";
import type { ModuleKey } from "@/lib/access/modules";
import { clinicModules } from "@/features/auth/clinic-modules.service";

const LOCKED = ["frozen", "finalised", "credit_approved"];

function move(from: string, to: string) {
  try {
    assertTransition(STAGE_FLOW, from, to, "stay");
  } catch (e) {
    if (e instanceof TransitionError) throw new AppError(e.message);
    throw e;
  }
}

async function details(tx: Tx, clinicId: string, admissionId: string) {
  await ensureDetailsForAdmission(tx, clinicId, admissionId);
  const [row] = await tx.select({ d: admissionDetails, a: admissions }).from(admissionDetails).innerJoin(admissions, eq(admissions.id, admissionDetails.admissionId)).where(eq(admissionDetails.admissionId, admissionId)).for("update").limit(1);
  if (!row) throw new AppError("Admission not found.");
  return row;
}

async function setDetails(tx: Tx, admissionId: string, values: Partial<typeof admissionDetails.$inferInsert>) {
  await tx.update(admissionDetails).set({ ...values, updatedAt: new Date() }).where(eq(admissionDetails.admissionId, admissionId));
}

/** Which permission clears each department's row. */
export const CLEARANCE_PERMISSION: Record<string, Permission> = {
  doctor: "discharge:sign",
  nursing: "nursing:care",
  pharmacy: "wardstock:manage",
  lab: "lab:result",
  billing: "inpatient:bill",
  insurance: "insurance:manage",
};

/** A department whose module the plan leaves out has nobody to clear it, so it is not waited for. */
function clears(department: string, modules: ReadonlySet<ModuleKey>) {
  const def = PERMISSIONS[CLEARANCE_PERMISSION[department]];
  return !("module" in def) || modules.has(def.module);
}

// ---------------------------------------------------------------------------
// Plan and order
// ---------------------------------------------------------------------------

export async function planDischarge(tx: Tx, clinicId: string, admissionId: string, input: { date: string; note?: string | null }, actorId: string) {
  const { d, a } = await details(tx, clinicId, admissionId);
  if (a.status !== "admitted") throw new AppError("The patient has already left.");
  move(d.stage, "discharge_planned");
  await setDetails(tx, admissionId, { stage: "discharge_planned", plannedDischargeDate: input.date });
  await logEvent(tx, clinicId, actorId, { subjectType: "admission", subjectId: admissionId, admissionId, kind: "discharge_planned", text: `Discharge planned for ${input.date}${input.note ? `: ${input.note}` : ""}` });
  await notify(tx, clinicId, { permission: "inpatient:bill", priority: "normal", title: `Discharge planned ${input.date}: ${a.number}`, href: `/inpatient/${admissionId}?tab=discharge` });
  if (d.payerType !== "self") await notify(tx, clinicId, { permission: "insurance:manage", priority: "normal", title: `Discharge planned ${input.date}: ${a.number} (send final claim papers)`, href: `/inpatient/${admissionId}?tab=discharge` });
}

/** Back to an ordinary stay: the plan or order is withdrawn and open clearances removed. */
export async function cancelDischarge(tx: Tx, clinicId: string, admissionId: string, reason: string, actorId: string) {
  const { d } = await details(tx, clinicId, admissionId);
  move(d.stage, "in_ward");
  if (LOCKED.includes(d.billStatus)) throw new AppError("The bill is frozen. Reopen it first.");
  await tx.delete(dischargeClearances).where(eq(dischargeClearances.admissionId, admissionId));
  await setDetails(tx, admissionId, { stage: "in_ward", plannedDischargeDate: null, dischargeType: null, dischargeOrderedAt: null, dischargeOrderedBy: null });
  await logEvent(tx, clinicId, actorId, { subjectType: "admission", subjectId: admissionId, admissionId, kind: "discharge_cancelled", text: `Discharge withdrawn: ${reason}` });
}

export async function orderDischarge(tx: Tx, clinicId: string, admissionId: string, input: { type: string; note?: string | null; lamaFormSigned: boolean }, actorId: string) {
  const { d, a } = await details(tx, clinicId, admissionId);
  if (a.status !== "admitted") throw new AppError("The patient has already left.");
  move(d.stage, "discharge_ordered");
  if (!DISCHARGE_TYPES.some((t) => t.value === input.type)) throw new AppError("Choose the discharge type.");
  if (input.type === "lama" && !input.lamaFormSigned) throw new AppError("LAMA needs the signed LAMA form.");
  const [pharmacy] = await tx.select({ id: clinicalOrders.id }).from(clinicalOrders).where(and(eq(clinicalOrders.admissionId, admissionId), eq(clinicalOrders.orderType, "medicine"))).limit(1);
  const [pharmacyCharge] = await tx.select({ id: admissionCharges.id }).from(admissionCharges).where(and(eq(admissionCharges.admissionId, admissionId), eq(admissionCharges.kind, "pharmacy"))).limit(1);
  const [lab] = await tx.select({ id: clinicalOrders.id }).from(clinicalOrders).where(and(eq(clinicalOrders.admissionId, admissionId), inArray(clinicalOrders.orderType, ["lab", "imaging"]))).limit(1);
  const departments = clearanceDepartments({ payerType: d.payerType, hasPharmacy: !!pharmacy || !!pharmacyCharge, hasLab: !!lab });
  const modules = await clinicModules(tx, clinicId);
  const [summary] = await tx.select({ status: dischargeSummaries.status }).from(dischargeSummaries).where(eq(dischargeSummaries.admissionId, admissionId)).limit(1);
  await tx
    .insert(dischargeClearances)
    .values(departments.filter((x) => clears(x, modules)).map((department) => ({ clinicId, admissionId, department, status: department === "doctor" && summary?.status === "signed" ? "cleared" : input.type === "absconded" && department === "doctor" ? "not_needed" : "pending", note: department === "doctor" && summary?.status === "signed" ? "Summary signed" : null })))
    .onConflictDoNothing();
  await setDetails(tx, admissionId, { stage: "discharge_ordered", dischargeType: input.type, dischargeOrderedAt: new Date(), dischargeOrderedBy: actorId });
  await logEvent(tx, clinicId, actorId, { subjectType: "admission", subjectId: admissionId, admissionId, kind: "discharge_ordered", text: `Discharge ordered: ${labelOf(DISCHARGE_TYPES, input.type)}${input.note ? ` (${input.note})` : ""}` });
  for (const dep of departments.filter((x) => clears(x, modules) && (x !== "doctor" || summary?.status !== "signed"))) {
    await notify(tx, clinicId, { permission: CLEARANCE_PERMISSION[dep], priority: "high", title: `Discharge clearance (${labelOf(CLEARANCE_DEPARTMENTS, dep)}): ${a.number}`, href: `/inpatient/${admissionId}?tab=discharge` });
  }
}

export async function updateClearance(tx: Tx, clinicId: string, admissionId: string, input: { department: string; status: "cleared" | "issue" | "not_needed"; note?: string | null }, actorId: string) {
  const { d } = await details(tx, clinicId, admissionId);
  if (d.stage !== "discharge_ordered") throw new AppError("The discharge has not been ordered.");
  const [row] = await tx.select().from(dischargeClearances).where(and(eq(dischargeClearances.admissionId, admissionId), eq(dischargeClearances.department, input.department))).limit(1);
  if (!row) throw new AppError("No clearance for that department.");
  if (input.status === "issue" && !input.note) throw new AppError("Describe the issue.");
  if (input.department === "doctor" && input.status === "cleared") {
    const [s] = await tx.select({ status: dischargeSummaries.status }).from(dischargeSummaries).where(eq(dischargeSummaries.admissionId, admissionId)).limit(1);
    if (s?.status !== "signed") throw new AppError("Sign the discharge summary first.");
  }
  if (input.department === "billing" && input.status === "cleared") await assertSettled(tx, admissionId, d.billStatus);
  await tx.update(dischargeClearances).set({ status: input.status, note: input.note ?? null, updatedBy: actorId, updatedAt: new Date() }).where(eq(dischargeClearances.id, row.id));
  await logEvent(tx, clinicId, actorId, { subjectType: "admission", subjectId: admissionId, admissionId, kind: "clearance", text: `${labelOf(CLEARANCE_DEPARTMENTS, input.department)}: ${input.status.replace("_", " ")}${input.note ? ` (${input.note})` : ""}` });
}

/** The summary being signed clears the doctor's row. */
export async function syncDoctorClearance(tx: Tx, admissionId: string, actorId: string) {
  await tx.update(dischargeClearances).set({ status: "cleared", note: "Summary signed", updatedBy: actorId, updatedAt: new Date() }).where(and(eq(dischargeClearances.admissionId, admissionId), eq(dischargeClearances.department, "doctor"), ne(dischargeClearances.status, "cleared")));
}

async function syncBillingClearance(tx: Tx, admissionId: string, actorId: string, note: string) {
  await tx.update(dischargeClearances).set({ status: "cleared", note, updatedBy: actorId, updatedAt: new Date() }).where(and(eq(dischargeClearances.admissionId, admissionId), eq(dischargeClearances.department, "billing")));
}

async function assertSettled(tx: Tx, admissionId: string, billStatus: string) {
  if (billStatus === "credit_approved") return;
  if (billStatus !== "finalised") throw new AppError("Finalise the bill first.");
  const bill = await admissionBill(tx, admissionId);
  if (bill && bill.balance > 0) throw new AppError(`Balance ${bill.totals.balance} is unpaid. Collect it, or request approval for an unpaid discharge.`);
}

// ---------------------------------------------------------------------------
// The bill
// ---------------------------------------------------------------------------

/** Room-rent GST for the stay, from each bed's own rate; ICU-type beds are excluded. */
async function roomRentGst(tx: Tx, clinicId: string, admissionId: string, today: string) {
  const cfg = await getHospitalSettings(tx, clinicId);
  const bill = await admissionBill(tx, admissionId);
  if (!bill) return 0;
  const board = await bedBoardData(tx, clinicId, today);
  const stays = await tx.select({ id: bedStays.id, bedId: bedStays.bedId }).from(bedStays).where(eq(bedStays.admissionId, admissionId));
  const critical = (bedId: string) => {
    const b = board.find((x) => x.id === bedId);
    return !!b && ((!!b.wardType && CRITICAL_WARD_TYPES.includes(b.wardType)) || b.careSetting === "icu");
  };
  return roomRentTax(
    bill.beds.map((l) => ({ dailyRate: toMinor(l.rate), amount: toMinor(l.amount), isCriticalCare: critical(stays.find((s) => s.id === l.id)?.bedId ?? "") })),
    { enabled: cfg.rules.gstEnabled, thresholdPerDay: cfg.rules.gstThreshold * 100, ratePercent: cfg.rules.gstRate },
  );
}

/** Stops the running bill: bed charges end now and room-rent GST is posted. */
export async function freezeBill(tx: Tx, clinicId: string, admissionId: string, actorId: string, today: string) {
  const { d, a } = await details(tx, clinicId, admissionId);
  if (LOCKED.includes(d.billStatus)) throw new AppError("The bill is already frozen.");
  if (a.status === "admitted" && d.stage !== "discharge_ordered") throw new AppError("Order the discharge before freezing the bill.");
  const at = new Date();
  // GST is worked out on room rent as it stands now; the bill then stops at `at`.
  const gst = await roomRentGst(tx, clinicId, admissionId, today);
  if (gst > 0) await addSourceCharge(tx, clinicId, admissionId, { kind: "tax", description: "GST on room rent (non-ICU, above the daily limit)", amount: fromMinor(gst), sourceType: "room_rent_gst", sourceId: admissionId }, actorId);
  await setDetails(tx, admissionId, { billStatus: "frozen", billFrozenAt: at });
  await logEvent(tx, clinicId, actorId, { subjectType: "admission", subjectId: admissionId, admissionId, kind: "bill_frozen", text: `Bill frozen${gst ? ` · room-rent GST ${fromMinor(gst)}` : ""}` });
}

export async function finaliseBill(tx: Tx, clinicId: string, admissionId: string, actorId: string) {
  const { d } = await details(tx, clinicId, admissionId);
  if (d.billStatus !== "frozen") throw new AppError("Freeze the bill first.");
  await setDetails(tx, admissionId, { billStatus: "finalised", billFinalisedAt: new Date() });
  const bill = await admissionBill(tx, admissionId);
  if (bill && bill.balance <= 0) await syncBillingClearance(tx, admissionId, actorId, bill.balance < 0 ? `Refund due ${bill.totals.balance.replace("-", "")}` : "Paid in full");
  await logEvent(tx, clinicId, actorId, { subjectType: "admission", subjectId: admissionId, admissionId, kind: "bill_finalised", text: `Final bill: ${bill?.totals.net ?? ""}, balance ${bill?.totals.balance ?? ""}` });
}

/** A final bill that has since been paid clears billing. */
export async function afterPayment(tx: Tx, admissionId: string, actorId: string) {
  const [d] = await tx.select().from(admissionDetails).where(eq(admissionDetails.admissionId, admissionId)).limit(1);
  if (d?.billStatus !== "finalised") return;
  const bill = await admissionBill(tx, admissionId);
  if (bill && bill.balance <= 0) await syncBillingClearance(tx, admissionId, actorId, "Paid in full");
}

export async function requestReopen(tx: Tx, clinicId: string, admissionId: string, reason: string, actorId: string) {
  const { d, a } = await details(tx, clinicId, admissionId);
  if (!LOCKED.includes(d.billStatus)) throw new AppError("The bill is not frozen.");
  return requestApproval(tx, clinicId, { kind: "bill_reopen", subjectType: "admission", subjectId: admissionId, title: `Reopen bill ${a.number}`, reason, href: `/inpatient/${admissionId}?tab=charges` }, actorId);
}

export async function requestDiscount(tx: Tx, clinicId: string, admissionId: string, input: { amount: string; reason: string; canApplyDirectly: boolean }, actorId: string) {
  const { d, a } = await details(tx, clinicId, admissionId);
  if (LOCKED.includes(d.billStatus)) throw new AppError("The bill is frozen. Reopen it to change the discount.");
  const bill = await admissionBill(tx, admissionId);
  if (bill && toMinor(input.amount) > toMinor(bill.totals.gross)) throw new AppError(`The discount is more than the bill (${bill.totals.gross}).`);
  const cfg = await getHospitalSettings(tx, clinicId);
  if (input.canApplyDirectly && toMinor(input.amount) <= cfg.rules.discountLimit * 100) {
    await setAdmissionDiscount(tx, admissionId, input.amount, input.reason, actorId);
    await logEvent(tx, clinicId, actorId, { subjectType: "admission", subjectId: admissionId, admissionId, kind: "discount", text: `Discount ${input.amount}: ${input.reason}` });
    return { applied: true };
  }
  const a2 = await requestApproval(tx, clinicId, { kind: "discount", subjectType: "admission", subjectId: admissionId, title: `Discount ${input.amount} on ${a.number}`, amount: input.amount, reason: input.reason, payload: { amount: input.amount, reason: input.reason }, href: `/inpatient/${admissionId}?tab=charges` }, actorId);
  return { applied: a2.applied };
}

export async function requestRefund(tx: Tx, clinicId: string, admissionId: string, input: { amount: string; method: string; reason: string }, actorId: string) {
  const { a } = await details(tx, clinicId, admissionId);
  const bill = await admissionBill(tx, admissionId);
  if (!bill) throw new AppError("Admission not found.");
  const excess = -bill.balance;
  if (excess <= 0) throw new AppError("Nothing is due back to the patient.");
  if (toMinor(input.amount) > excess) throw new AppError(`At most ${fromMinor(excess)} can be refunded.`);
  return requestApproval(tx, clinicId, { kind: "refund", subjectType: "admission", subjectId: admissionId, title: `Refund ${input.amount} to ${a.number}`, amount: input.amount, reason: input.reason, payload: input, href: `/inpatient/${admissionId}?tab=charges` }, actorId);
}

export async function requestChargeCancel(tx: Tx, clinicId: string, chargeId: string, reason: string, actorId: string) {
  const [c] = await tx.select({ c: admissionCharges, number: admissions.number }).from(admissionCharges).innerJoin(admissions, eq(admissions.id, admissionCharges.admissionId)).where(eq(admissionCharges.id, chargeId)).limit(1);
  if (!c) throw new AppError("Charge not found.");
  if (c.c.voidedAt) throw new AppError("The charge is already struck out.");
  return requestApproval(tx, clinicId, { kind: "charge_cancel", subjectType: "charge", subjectId: chargeId, title: `Cancel charge ${c.c.description} (${c.number})`, amount: c.c.amount, reason, payload: { admissionId: c.c.admissionId, reason }, href: `/inpatient/${c.c.admissionId}?tab=charges` }, actorId);
}

export async function requestUnpaidDischarge(tx: Tx, clinicId: string, admissionId: string, reason: string, actorId: string) {
  const { d, a } = await details(tx, clinicId, admissionId);
  if (d.billStatus !== "finalised") throw new AppError("Finalise the bill first.");
  const bill = await admissionBill(tx, admissionId);
  if (!bill || bill.balance <= 0) throw new AppError("Nothing is unpaid.");
  return requestApproval(tx, clinicId, { kind: "unpaid_discharge", subjectType: "admission", subjectId: admissionId, title: `Discharge ${a.number} with ${bill.totals.balance} unpaid`, amount: bill.totals.balance, reason, href: `/inpatient/${admissionId}?tab=discharge` }, actorId);
}

onApproved("bill_reopen", async (tx, clinicId, approval, actorId) => {
  await setDetails(tx, approval.subjectId, { billStatus: "reopened", billFrozenAt: null, billFinalisedAt: null });
  await voidSourceCharge(tx, "room_rent_gst", approval.subjectId, "Bill reopened", actorId);
  await tx.update(dischargeClearances).set({ status: "pending", note: "Bill reopened", updatedAt: new Date() }).where(and(eq(dischargeClearances.admissionId, approval.subjectId), eq(dischargeClearances.department, "billing")));
  await logEvent(tx, clinicId, actorId, { subjectType: "admission", subjectId: approval.subjectId, admissionId: approval.subjectId, kind: "bill_reopened", text: `Bill reopened: ${approval.reason}` });
});

onApproved("discount", async (tx, clinicId, approval, actorId) => {
  const p = approval.payload as { amount: string; reason: string };
  await setAdmissionDiscount(tx, approval.subjectId, p.amount, p.reason, actorId);
  await logEvent(tx, clinicId, actorId, { subjectType: "admission", subjectId: approval.subjectId, admissionId: approval.subjectId, kind: "discount", text: `Discount ${p.amount} approved: ${p.reason}` });
});

onApproved("refund", async (tx, clinicId, approval, actorId) => {
  const p = approval.payload as { amount: string; method: string; reason: string };
  const today = new Date().toISOString().slice(0, 10);
  await recordAdmissionPayment(tx, clinicId, approval.subjectId, { kind: "refund", amount: p.amount, method: p.method, note: `Refund: ${p.reason}`, idempotencyKey: `approval:${approval.id}` }, actorId, today);
});

onApproved("charge_cancel", async (tx, clinicId, approval, actorId) => {
  const p = approval.payload as { admissionId: string; reason: string };
  await voidCharge(tx, approval.subjectId, `Approved cancellation: ${p.reason}`, actorId);
});

onApproved("unpaid_discharge", async (tx, clinicId, approval, actorId) => {
  await setDetails(tx, approval.subjectId, { billStatus: "credit_approved" });
  await syncBillingClearance(tx, approval.subjectId, actorId, `Unpaid discharge approved: ${approval.reason}`);
});

// ---------------------------------------------------------------------------
// Leaving and closing
// ---------------------------------------------------------------------------

export async function markLeft(tx: Tx, clinicId: string, admissionId: string, input: { checklist: string[] }, actorId: string) {
  const { d, a } = await details(tx, clinicId, admissionId);
  move(d.stage, "discharged");
  await afterPayment(tx, admissionId, actorId);
  const clearances = await tx.select().from(dischargeClearances).where(eq(dischargeClearances.admissionId, admissionId));
  const modules = await clinicModules(tx, clinicId);
  const open = clearances.filter((c) => (c.status === "pending" || c.status === "issue") && clears(c.department, modules));
  if (open.length) throw new AppError(`Waiting for clearance: ${open.map((c) => labelOf(CLEARANCE_DEPARTMENTS, c.department)).join(", ")}.`);
  if (d.dischargeType !== "absconded") await assertSettled(tx, admissionId, d.billStatus);
  if (d.dischargeType !== "absconded" && d.dischargeType !== "death" && input.checklist.length < 3) throw new AppError("Complete the nursing checklist: lines removed, belongings returned, medicines and advice explained.");
  const at = d.billFrozenAt ?? new Date();
  const [stay] = await tx.select({ bedId: bedStays.bedId }).from(bedStays).where(and(eq(bedStays.admissionId, admissionId), isNull(bedStays.endedAt))).limit(1);
  await dischargePatient(tx, admissionId, at, actorId);
  const gatePass = `GP-${a.number.split("/").pop()}`;
  await setDetails(tx, admissionId, { stage: "discharged", leftAt: new Date(), gatePass });
  if (stay) await setBedStatus(tx, clinicId, stay.bedId, "cleaning", actorId, { reason: `Discharged (${a.number})`, cleaning: d.isolationType ? "terminal" : "turnover" });
  await tx.update(nurseAssignments).set({ endedAt: new Date() }).where(and(eq(nurseAssignments.admissionId, admissionId), isNull(nurseAssignments.endedAt)));
  await logEvent(tx, clinicId, actorId, { subjectType: "admission", subjectId: admissionId, admissionId, bedId: stay?.bedId, kind: "left", text: `Patient left (${labelOf(DISCHARGE_TYPES, d.dischargeType)}) · gate pass ${gatePass}${input.checklist.length ? ` · ${input.checklist.join(", ")}` : ""}` });
  return { gatePass };
}

export async function closeStay(tx: Tx, clinicId: string, admissionId: string, actorId: string) {
  const { d } = await details(tx, clinicId, admissionId);
  move(d.stage, "closed");
  const bill = await admissionBill(tx, admissionId);
  if (bill && bill.balance !== 0 && d.billStatus !== "credit_approved") throw new AppError(bill.balance > 0 ? "Money is still due." : "A refund is still due.");
  await setDetails(tx, admissionId, { stage: "closed", closedAt: new Date() });
  await logEvent(tx, clinicId, actorId, { subjectType: "admission", subjectId: admissionId, admissionId, kind: "closed", text: "Stay closed: payments and documents complete" });
}

// ---------------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------------

export async function dischargeView(tx: Tx, clinicId: string, admissionId: string) {
  await ensureDetailsForAdmission(tx, clinicId, admissionId);
  const [d] = await tx.select().from(admissionDetails).where(eq(admissionDetails.admissionId, admissionId)).limit(1);
  const clearances = await tx.select().from(dischargeClearances).where(eq(dischargeClearances.admissionId, admissionId)).orderBy(asc(dischargeClearances.department));
  const [summary] = await tx.select({ status: dischargeSummaries.status, signedAt: dischargeSummaries.signedAt, signedByName: dischargeSummaries.signedByName }).from(dischargeSummaries).where(eq(dischargeSummaries.admissionId, admissionId)).limit(1);
  return { details: d, clearances, summary: summary ?? null };
}

/** Billing → Running bills: every stay whose money is not closed. */
export async function runningBills(tx: Tx) {
  const rows = await tx
    .select({ a: admissions, d: admissionDetails, p: patients })
    .from(admissions)
    .innerJoin(patients, eq(patients.id, admissions.patientId))
    .leftJoin(admissionDetails, eq(admissionDetails.admissionId, admissions.id))
    .where(inArray(admissions.status, ["admitted", "discharged"]))
    .orderBy(asc(admissions.admittedAt))
    .limit(300);
  const out = [];
  for (const r of rows) {
    if (r.d?.stage === "closed" || (r.a.status === "discharged" && !r.d)) continue;
    const bill = await admissionBill(tx, r.a.id);
    if (!bill) continue;
    if (r.a.status === "discharged" && bill.balance === 0 && r.d?.stage !== "discharged") continue;
    out.push({ id: r.a.id, number: r.a.number, name: displayPatientName(r.p), mrn: r.p.mrn, status: r.a.status, stage: r.d?.stage ?? "in_ward", billStatus: r.d?.billStatus ?? "open", payerType: r.d?.payerType ?? "self", net: bill.totals.net, paid: bill.totals.paid, balance: bill.totals.balance, balanceMinor: bill.balance });
  }
  return out;
}
