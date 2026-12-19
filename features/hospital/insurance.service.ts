import "server-only";

// Phase 7: the insurance desk. One case per stay and payer, worked through
// eligibility → pre-auth → (queries, enhancements) → discharge claim →
// settlement, with disputes for deductions. Every step sent or received is
// kept in an append-only event list. The exchange itself (NHCX) is outside
// this app: the desk records what was sent and what came back, and a case can
// be switched to manual (portal, email or paper) at any time.
import { and, asc, desc, eq, inArray, isNotNull, isNull, ne, notInArray, or } from "drizzle-orm";
import type { Tx } from "@/lib/db";
import { admissionDetails, admissionRequests, admissions, dischargeClearances, insuranceCaseEvents, insuranceCases, patients, payers, users } from "@/lib/db/schema";
import { AppError } from "@/lib/errors";
import { fromMinor, toMinor } from "@/lib/money";
import { displayPatientName } from "@/features/patients/patient-rules";
import { hospitalNumber, logEvent, notify, personName } from "./common.service";
import { CASE_STATUS_LABELS, CLAIM_DOCUMENTS, DEDUCTION_REASONS, MANUAL_REASONS, QUERY_CATEGORIES, labelOf } from "./lists";

export type CaseRow = typeof insuranceCases.$inferSelect;

/** What the desk can do next, from where the case stands. */
export const CASE_STEPS: Record<string, { label: string; from: { stage: string[]; status: string[] } }> = {
  eligibility_result: { label: "Record eligibility", from: { stage: ["eligibility"], status: ["checking", "failed"] } },
  recheck: { label: "Check again", from: { stage: ["eligibility"], status: ["failed", "not_eligible"] } },
  submit_preauth: { label: "Send pre-auth", from: { stage: ["eligibility", "preauth"], status: ["eligible", "draft", "rejected"] } },
  preauth_decision: { label: "Record pre-auth reply", from: { stage: ["preauth", "enhancement"], status: ["submitted", "replied", "enhancement_sent"] } },
  raise_query: { label: "Record payer query", from: { stage: ["preauth", "enhancement", "discharge"], status: ["submitted", "enhancement_sent", "final_sent", "replied"] } },
  reply_query: { label: "Reply to query", from: { stage: ["preauth", "enhancement", "discharge", "query"], status: ["query_raised"] } },
  send_enhancement: { label: "Request enhancement", from: { stage: ["preauth", "enhancement"], status: ["approved", "partly_approved"] } },
  send_final: { label: "Send discharge claim", from: { stage: ["preauth", "enhancement", "discharge"], status: ["approved", "partly_approved", "rejected"] } },
  final_decision: { label: "Record claim reply", from: { stage: ["discharge"], status: ["final_sent", "replied"] } },
  settlement: { label: "Record settlement", from: { stage: ["discharge", "settlement", "dispute"], status: ["final_approved", "payment_pending", "partly_settled", "resubmitted"] } },
  dispute: { label: "Dispute deductions", from: { stage: ["settlement", "discharge"], status: ["partly_settled", "rejected"] } },
};

export function allowedSteps(c: Pick<CaseRow, "stage" | "status">): string[] {
  if (c.stage === "closed" || c.status === "cancelled") return [];
  return Object.entries(CASE_STEPS)
    .filter(([, s]) => s.from.stage.includes(c.stage) && s.from.status.includes(c.status))
    .map(([k]) => k);
}

/** Desk tab of a case. */
export function caseTab(c: Pick<CaseRow, "stage" | "status" | "mode">): string {
  if (c.status === "cancelled" || c.stage === "closed") return "closed";
  if (c.status === "rejected" || c.status === "not_eligible") return "rejected";
  if (c.status === "query_raised") return "queries";
  if (c.stage === "settlement" || c.stage === "dispute" || c.status === "final_approved" || c.status === "payment_pending") return "settlements";
  if (c.stage === "discharge") return "discharge";
  if (c.stage === "enhancement") return "enhancements";
  if (c.stage === "preauth") return "preauth";
  return "eligibility";
}

async function getCaseForUpdate(tx: Tx, id: string) {
  const [c] = await tx.select().from(insuranceCases).where(eq(insuranceCases.id, id)).for("update").limit(1);
  if (!c) throw new AppError("Case not found.");
  return c;
}

async function addEvent(tx: Tx, clinicId: string, c: { id: string }, e: { stage: string; status: string; direction: "out" | "in" | "note"; amount?: string | null; category?: string | null; note?: string | null }, actorId: string) {
  await tx.insert(insuranceCaseEvents).values({ clinicId, caseId: c.id, stage: e.stage, status: e.status, direction: e.direction, amount: e.amount ?? null, category: e.category ?? null, note: e.note ?? null, actorId });
}

/** Mirrors the case on the request and the stay, so other desks see it. */
async function mirror(tx: Tx, clinicId: string, c: CaseRow, actorId: string) {
  const requestStatus: Record<string, string> = {
    checking: "checking",
    eligible: "eligible",
    not_eligible: "not_eligible",
    failed: "checking",
    submitted: "preauth_pending",
    replied: "preauth_pending",
    enhancement_sent: "preauth_pending",
    approved: "approved",
    partly_approved: "approved",
    query_raised: "query",
    rejected: "rejected",
  };
  if (c.requestId && requestStatus[c.status]) await tx.update(admissionRequests).set({ payerStatus: requestStatus[c.status], updatedAt: new Date() }).where(eq(admissionRequests.id, c.requestId));
  if (c.admissionId) {
    await tx.update(admissionDetails).set({ preauthReference: c.exchangeReference ?? undefined, policyNumber: c.policyNumber ?? undefined, updatedAt: new Date() }).where(eq(admissionDetails.admissionId, c.admissionId));
    // The insurance clearance is done once the payer approved the final claim.
    if (["final_approved", "payment_pending", "settled", "partly_settled"].includes(c.status)) {
      await tx
        .update(dischargeClearances)
        .set({ status: "cleared", note: `Claim ${CASE_STATUS_LABELS[c.status]?.toLowerCase() ?? c.status} (${c.number})`, updatedBy: actorId, updatedAt: new Date() })
        .where(and(eq(dischargeClearances.admissionId, c.admissionId), eq(dischargeClearances.department, "insurance"), ne(dischargeClearances.status, "cleared")));
    }
  }
}

function dueFrom(hours: number) {
  return new Date(Date.now() + Math.max(1, hours) * 3600_000);
}

// ---------------------------------------------------------------------------
// Opening a case
// ---------------------------------------------------------------------------

export type OpenCaseInput = { requestId?: string | null; admissionId?: string | null; payerId?: string | null; policyNumber?: string | null; beneficiaryId?: string | null; amount?: string | null };

export async function openCase(tx: Tx, clinicId: string, input: OpenCaseInput, actorId: string, today: string) {
  let patientId: string | null = null;
  let payerId = input.payerId ?? null;
  let requestId = input.requestId ?? null;
  let admissionId = input.admissionId ?? null;
  let policyNumber = input.policyNumber ?? null;
  if (admissionId) {
    const [a] = await tx.select({ patientId: admissions.patientId, payerId: admissionDetails.payerId, payerType: admissionDetails.payerType, requestId: admissionDetails.requestId, policy: admissionDetails.policyNumber }).from(admissions).leftJoin(admissionDetails, eq(admissionDetails.admissionId, admissions.id)).where(eq(admissions.id, admissionId)).limit(1);
    if (!a) throw new AppError("Admission not found.");
    patientId = a.patientId;
    payerId ??= a.payerId;
    requestId ??= a.requestId;
    policyNumber ??= a.policy;
  } else if (requestId) {
    const [r] = await tx.select().from(admissionRequests).where(eq(admissionRequests.id, requestId)).limit(1);
    if (!r) throw new AppError("Request not found.");
    patientId = r.patientId;
    payerId ??= r.payerId;
    if (r.admissionId) admissionId = r.admissionId;
  }
  if (!patientId) throw new AppError("Choose the admission or request.");
  if (!payerId) throw new AppError("Choose the payer.");
  const open = await tx
    .select({ number: insuranceCases.number })
    .from(insuranceCases)
    .where(and(eq(insuranceCases.payerId, payerId), ne(insuranceCases.stage, "closed"), ne(insuranceCases.status, "cancelled"), or(admissionId ? eq(insuranceCases.admissionId, admissionId) : undefined, requestId ? eq(insuranceCases.requestId, requestId) : undefined)))
    .limit(1);
  if (open[0]) throw new AppError(`A case is already open with this payer (${open[0].number}).`);
  const [payer] = await tx.select().from(payers).where(eq(payers.id, payerId)).limit(1);
  if (!payer) throw new AppError("Payer not found.");
  const number = await hospitalNumber(tx, clinicId, "insurance", today);
  const mode = payer.onNhcx ? "nhcx" : "manual";
  const [row] = await tx
    .insert(insuranceCases)
    .values({
      clinicId,
      number,
      patientId,
      requestId,
      admissionId,
      payerId,
      policyNumber,
      beneficiaryId: input.beneficiaryId ?? null,
      stage: "eligibility",
      status: "checking",
      mode,
      manualReason: mode === "manual" ? "not_on_nhcx" : null,
      amountRequested: input.amount ?? "0",
      ownerId: actorId,
      dueAt: dueFrom(payer.turnaroundHours),
      createdBy: actorId,
    })
    .returning();
  await addEvent(tx, clinicId, row, { stage: "eligibility", status: "checking", direction: "out", note: mode === "nhcx" ? "Eligibility check sent" : "Payer not on the exchange: checking manually" }, actorId);
  await mirror(tx, clinicId, row, actorId);
  if (admissionId) await logEvent(tx, clinicId, actorId, { subjectType: "admission", subjectId: admissionId, kind: "insurance_case", text: `Insurance case ${number} opened with ${payer.name}` });
  if (requestId) await logEvent(tx, clinicId, actorId, { subjectType: "request", subjectId: requestId, kind: "insurance_case", text: `Insurance case ${number} opened with ${payer.name}` });
  return { id: row.id, number };
}

// ---------------------------------------------------------------------------
// Steps
// ---------------------------------------------------------------------------

export type StepInput = {
  step: string;
  result?: string | null;
  amount?: string | null;
  reference?: string | null;
  category?: string | null;
  note?: string | null;
  deductions?: { reason: string; amount: string }[];
};

export async function caseStep(tx: Tx, clinicId: string, id: string, input: StepInput, actorId: string) {
  const c = await getCaseForUpdate(tx, id);
  if (!allowedSteps(c).includes(input.step)) throw new AppError(`"${CASE_STEPS[input.step]?.label ?? input.step}" is not possible while the case is ${CASE_STATUS_LABELS[c.status]?.toLowerCase() ?? c.status}.`);
  const [payer] = await tx.select().from(payers).where(eq(payers.id, c.payerId)).limit(1);
  const due = dueFrom(payer?.turnaroundHours ?? 4);
  const amountMinor = toMinor(input.amount ?? "0");
  const set: Partial<typeof insuranceCases.$inferInsert> = { updatedAt: new Date() };
  let ev: { stage: string; status: string; direction: "out" | "in" | "note"; amount?: string | null; category?: string | null; note?: string | null };
  const need = (cond: unknown, msg: string) => {
    if (!cond) throw new AppError(msg);
  };
  switch (input.step) {
    case "eligibility_result": {
      need(["eligible", "not_eligible", "failed"].includes(input.result ?? ""), "Choose the result.");
      if (input.result === "not_eligible") need(input.note, "Say why the patient is not eligible.");
      Object.assign(set, { status: input.result, dueAt: input.result === "failed" ? due : null });
      ev = { stage: "eligibility", status: input.result!, direction: "in", note: input.note };
      break;
    }
    case "recheck":
      Object.assign(set, { status: "checking", dueAt: due });
      ev = { stage: "eligibility", status: "checking", direction: "out", note: input.note ?? "Checked again" };
      break;
    case "submit_preauth":
      need(amountMinor > 0, "Enter the amount asked for.");
      Object.assign(set, { stage: "preauth", status: "submitted", amountRequested: fromMinor(amountMinor), dueAt: due, exchangeReference: input.reference ?? c.exchangeReference });
      ev = { stage: "preauth", status: "submitted", direction: "out", amount: fromMinor(amountMinor), note: input.note };
      break;
    case "preauth_decision":
    case "final_decision": {
      const ok = input.step === "final_decision" ? ["final_approved", "query_raised", "rejected", "partly_approved"] : ["approved", "partly_approved", "query_raised", "rejected"];
      need(ok.includes(input.result ?? ""), "Choose the payer's reply.");
      let result = input.result!;
      if (input.step === "final_decision" && result === "partly_approved") result = "final_approved";
      if (result === "approved" || result === "partly_approved" || result === "final_approved") {
        need(amountMinor > 0, "Enter the approved amount.");
        const base = c.stage === "enhancement" ? toMinor(c.amountApproved) : 0;
        const approved = input.step === "final_decision" ? amountMinor : base + amountMinor;
        Object.assign(set, { amountApproved: fromMinor(approved), dueAt: null, exchangeReference: input.reference ?? c.exchangeReference });
        if (input.step === "final_decision") Object.assign(set, { status: "payment_pending", stage: "settlement" });
        else Object.assign(set, { status: approved >= toMinor(c.amountRequested) ? "approved" : "partly_approved" });
        result = (set.status as string) ?? result;
        if (input.step === "final_decision") result = "final_approved";
      } else {
        need(input.note, result === "rejected" ? "Give the payer's reason for rejection." : "Write the payer's question.");
        Object.assign(set, { status: result, dueAt: result === "query_raised" ? due : null });
      }
      ev = { stage: c.stage, status: result, direction: "in", amount: amountMinor > 0 ? fromMinor(amountMinor) : null, category: input.category, note: input.note };
      break;
    }
    case "raise_query":
      need(input.note, "Write the payer's question.");
      Object.assign(set, { status: "query_raised", dueAt: due });
      ev = { stage: c.stage, status: "query_raised", direction: "in", category: input.category, note: input.note };
      break;
    case "reply_query": {
      need(input.note, "Write the reply.");
      const back = c.stage === "discharge" ? "final_sent" : c.stage === "enhancement" ? "enhancement_sent" : "replied";
      Object.assign(set, { status: back, dueAt: due });
      ev = { stage: c.stage, status: "replied", direction: "out", category: input.category, note: input.note };
      break;
    }
    case "send_enhancement":
      need(amountMinor > 0, "Enter the extra amount asked for.");
      need(input.note, "Give the reason (longer stay, new procedure, ICU, implant).");
      Object.assign(set, { stage: "enhancement", status: "enhancement_sent", amountRequested: fromMinor(toMinor(c.amountRequested) + amountMinor), dueAt: due });
      ev = { stage: "enhancement", status: "enhancement_sent", direction: "out", amount: fromMinor(amountMinor), note: input.note };
      break;
    case "send_final":
      need(amountMinor > 0, "Enter the final claim amount.");
      Object.assign(set, { stage: "discharge", status: "final_sent", amountRequested: fromMinor(amountMinor), dueAt: due });
      ev = { stage: "discharge", status: "final_sent", direction: "out", amount: fromMinor(amountMinor), note: input.note };
      break;
    case "settlement": {
      need(amountMinor > 0, "Enter the amount paid.");
      need(input.reference, "Enter the payment reference (UTR).");
      const deductions = (input.deductions ?? []).filter((d) => toMinor(d.amount) > 0);
      const settled = toMinor(c.amountSettled) + amountMinor;
      const target = toMinor(c.amountApproved) || toMinor(c.amountRequested);
      if (settled < target) need(deductions.length > 0 || input.note, "Record the deductions or a note for the short payment.");
      const saved = Array.isArray(c.deductions) ? (c.deductions as { reason: string; amount: string }[]) : [];
      // Paid plus accepted deductions covering the approved amount closes the claim.
      const deducted = [...saved, ...deductions].reduce((s, d) => s + toMinor(d.amount), 0);
      const status = settled + deducted >= target ? "settled" : "partly_settled";
      Object.assign(set, {
        stage: status === "settled" ? "closed" : "settlement",
        status,
        amountSettled: fromMinor(settled),
        deductions: [...saved, ...deductions.map((d) => ({ ...d, label: labelOf(DEDUCTION_REASONS, d.reason) }))],
        exchangeReference: input.reference,
        dueAt: null,
      });
      ev = { stage: "settlement", status, direction: "in", amount: fromMinor(amountMinor), note: [input.reference ? `Ref ${input.reference}` : null, deductions.map((d) => `${labelOf(DEDUCTION_REASONS, d.reason)} ${d.amount}`).join(", ") || null, input.note].filter(Boolean).join(" · ") };
      break;
    }
    case "dispute":
      need(input.note, "Say what is disputed and why.");
      Object.assign(set, { stage: "dispute", status: "resubmitted", dueAt: due });
      ev = { stage: "dispute", status: "resubmitted", direction: "out", amount: amountMinor > 0 ? fromMinor(amountMinor) : null, note: input.note };
      break;
    default:
      throw new AppError("Unknown step.");
  }
  await tx.update(insuranceCases).set(set).where(eq(insuranceCases.id, id));
  await addEvent(tx, clinicId, c, ev, actorId);
  const after = { ...c, ...set } as CaseRow;
  await mirror(tx, clinicId, after, actorId);
  if (c.admissionId) await logEvent(tx, clinicId, actorId, { subjectType: "admission", subjectId: c.admissionId, kind: "insurance_step", text: `Insurance ${c.number}: ${CASE_STATUS_LABELS[ev.status] ?? ev.status}` });
  if (ev.direction === "in" && ["query_raised", "rejected", "not_eligible"].includes(ev.status)) {
    await notify(tx, clinicId, { userId: c.ownerId, permission: c.ownerId ? null : "insurance:manage", priority: "high", title: `Insurance ${c.number}: ${CASE_STATUS_LABELS[ev.status]}`, href: `/insurance/${c.id}` });
  }
  if (ev.status === "rejected" && c.admissionId) await notify(tx, clinicId, { permission: "inpatient:bill", priority: "high", title: `Claim ${c.number} rejected: talk to the family about payment`, href: `/inpatient/${c.admissionId}?tab=charges` });
  return after;
}

export async function assignCase(tx: Tx, clinicId: string, id: string, ownerId: string, actorId: string) {
  const c = await getCaseForUpdate(tx, id);
  await tx.update(insuranceCases).set({ ownerId, updatedAt: new Date() }).where(eq(insuranceCases.id, id));
  const [u] = await tx.select({ title: users.title, firstName: users.firstName, lastName: users.lastName }).from(users).where(eq(users.id, ownerId)).limit(1);
  await addEvent(tx, clinicId, c, { stage: c.stage, status: c.status, direction: "note", note: `Assigned to ${personName(u)}` }, actorId);
}

export async function addCaseDocument(tx: Tx, clinicId: string, id: string, input: { type: string; name?: string | null; note?: string | null }, actorId: string) {
  const c = await getCaseForUpdate(tx, id);
  const docs = Array.isArray(c.documents) ? (c.documents as Record<string, unknown>[]) : [];
  const label = labelOf(CLAIM_DOCUMENTS, input.type);
  await tx.update(insuranceCases).set({ documents: [...docs, { type: input.type, name: input.name || label, note: input.note ?? null, addedAt: new Date().toISOString(), addedBy: actorId }], updatedAt: new Date() }).where(eq(insuranceCases.id, id));
  await addEvent(tx, clinicId, c, { stage: c.stage, status: c.status, direction: "note", category: input.type, note: `Document added: ${input.name || label}${input.note ? ` (${input.note})` : ""}` }, actorId);
}

export async function switchToManual(tx: Tx, clinicId: string, id: string, input: { reason: string; note?: string | null }, actorId: string) {
  const c = await getCaseForUpdate(tx, id);
  if (c.mode === "manual") throw new AppError("The case is already manual.");
  await tx.update(insuranceCases).set({ mode: "manual", manualReason: input.reason, updatedAt: new Date() }).where(eq(insuranceCases.id, id));
  await addEvent(tx, clinicId, c, { stage: c.stage, status: c.status, direction: "note", category: input.reason, note: `Switched to manual: ${labelOf(MANUAL_REASONS, input.reason)}${input.note ? ` (${input.note})` : ""}` }, actorId);
}

export async function addCaseNote(tx: Tx, clinicId: string, id: string, note: string, actorId: string) {
  const c = await getCaseForUpdate(tx, id);
  await addEvent(tx, clinicId, c, { stage: c.stage, status: c.status, direction: "note", note }, actorId);
}

export async function cancelCase(tx: Tx, clinicId: string, id: string, reason: string, actorId: string) {
  const c = await getCaseForUpdate(tx, id);
  if (c.status === "cancelled" || c.stage === "closed") throw new AppError("The case is already closed.");
  if (toMinor(c.amountSettled) > 0) throw new AppError("Money has been received on this case; record a settlement instead.");
  await tx.update(insuranceCases).set({ status: "cancelled", stage: "closed", cancelReason: reason, dueAt: null, updatedAt: new Date() }).where(eq(insuranceCases.id, id));
  await addEvent(tx, clinicId, c, { stage: c.stage, status: "cancelled", direction: "note", note: reason }, actorId);
  if (c.requestId) await tx.update(admissionRequests).set({ payerStatus: "none", updatedAt: new Date() }).where(eq(admissionRequests.id, c.requestId));
}

// ---------------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------------

export async function listCases(tx: Tx) {
  const rows = await tx
    .select({ c: insuranceCases, p: { firstName: patients.firstName, lastName: patients.lastName, mrn: patients.mrn }, payerName: payers.name, ipNumber: admissions.number, requestNumber: admissionRequests.number, owner: { title: users.title, firstName: users.firstName, lastName: users.lastName } })
    .from(insuranceCases)
    .innerJoin(patients, eq(patients.id, insuranceCases.patientId))
    .innerJoin(payers, eq(payers.id, insuranceCases.payerId))
    .leftJoin(admissions, eq(admissions.id, insuranceCases.admissionId))
    .leftJoin(admissionRequests, eq(admissionRequests.id, insuranceCases.requestId))
    .leftJoin(users, eq(users.id, insuranceCases.ownerId))
    .orderBy(asc(insuranceCases.dueAt), desc(insuranceCases.updatedAt))
    .limit(500);
  return rows.map((r) => ({ ...r.c, patientName: displayPatientName(r.p), mrn: r.p.mrn, payerName: r.payerName, ipNumber: r.ipNumber, requestNumber: r.requestNumber, ownerName: r.owner?.firstName ? personName(r.owner) : null, tab: caseTab(r.c) }));
}

/** Requests and stays with a payer but no open case. */
export async function casesToOpen(tx: Tx) {
  // The subqueries drop nulls: NOT IN against a null matches nothing.
  const openCases = tx.select({ id: insuranceCases.admissionId }).from(insuranceCases).where(and(isNotNull(insuranceCases.admissionId), ne(insuranceCases.status, "cancelled")));
  const openReq = tx.select({ id: insuranceCases.requestId }).from(insuranceCases).where(and(isNotNull(insuranceCases.requestId), ne(insuranceCases.status, "cancelled")));
  const stays = await tx
    .select({ id: admissions.id, number: admissions.number, p: { firstName: patients.firstName, lastName: patients.lastName, mrn: patients.mrn }, payerId: admissionDetails.payerId, payerName: payers.name, payerType: admissionDetails.payerType })
    .from(admissionDetails)
    .innerJoin(admissions, eq(admissions.id, admissionDetails.admissionId))
    .innerJoin(patients, eq(patients.id, admissions.patientId))
    .leftJoin(payers, eq(payers.id, admissionDetails.payerId))
    .where(and(ne(admissionDetails.payerType, "self"), inArray(admissionDetails.stage, ["awaiting_arrival", "in_ward", "discharge_planned", "discharge_ordered"]), or(isNull(admissionDetails.requestId), notInArray(admissionDetails.requestId, openReq)), notInArray(admissions.id, openCases)));
  const requests = await tx
    .select({ id: admissionRequests.id, number: admissionRequests.number, p: { firstName: patients.firstName, lastName: patients.lastName, mrn: patients.mrn }, payerId: admissionRequests.payerId, payerName: payers.name })
    .from(admissionRequests)
    .innerJoin(patients, eq(patients.id, admissionRequests.patientId))
    .leftJoin(payers, eq(payers.id, admissionRequests.payerId))
    .where(and(ne(admissionRequests.payerType, "self"), inArray(admissionRequests.status, ["draft", "requested", "awaiting_bed", "bed_reserved"]), notInArray(admissionRequests.id, openReq)));
  return [
    ...stays.map((s) => ({ kind: "admission" as const, id: s.id, label: `${displayPatientName(s.p)} · ${s.p.mrn} · ${s.number}${s.payerName ? ` · ${s.payerName}` : ""}`, payerId: s.payerId })),
    ...requests.map((r) => ({ kind: "request" as const, id: r.id, label: `${displayPatientName(r.p)} · ${r.p.mrn} · ${r.number}${r.payerName ? ` · ${r.payerName}` : ""}`, payerId: r.payerId })),
  ];
}


export async function getCase(tx: Tx, id: string) {
  const [row] = await tx
    .select({ c: insuranceCases, p: patients, payer: payers, ipNumber: admissions.number, requestNumber: admissionRequests.number, owner: { title: users.title, firstName: users.firstName, lastName: users.lastName } })
    .from(insuranceCases)
    .innerJoin(patients, eq(patients.id, insuranceCases.patientId))
    .innerJoin(payers, eq(payers.id, insuranceCases.payerId))
    .leftJoin(admissions, eq(admissions.id, insuranceCases.admissionId))
    .leftJoin(admissionRequests, eq(admissionRequests.id, insuranceCases.requestId))
    .leftJoin(users, eq(users.id, insuranceCases.ownerId))
    .where(eq(insuranceCases.id, id))
    .limit(1);
  if (!row) return null;
  const events = await tx
    .select({ e: insuranceCaseEvents, actor: { title: users.title, firstName: users.firstName, lastName: users.lastName } })
    .from(insuranceCaseEvents)
    .leftJoin(users, eq(users.id, insuranceCaseEvents.actorId))
    .where(eq(insuranceCaseEvents.caseId, id))
    .orderBy(desc(insuranceCaseEvents.at));
  const docs = Array.isArray(row.c.documents) ? (row.c.documents as { type: string; name: string; note: string | null; addedAt: string }[]) : [];
  const required = Array.isArray(row.payer.documents) ? (row.payer.documents as string[]) : [];
  return {
    ...row.c,
    patient: row.p,
    patientName: displayPatientName(row.p),
    payer: row.payer,
    ipNumber: row.ipNumber,
    requestNumber: row.requestNumber,
    ownerName: row.owner?.firstName ? personName(row.owner) : null,
    docs,
    missingDocuments: required.filter((t) => !docs.some((d) => d.type === t)),
    steps: allowedSteps(row.c),
    events: events.map((e) => ({ ...e.e, actorName: personName(e.actor) })),
    tab: caseTab(row.c),
  };
}

export async function casesForAdmission(tx: Tx, admissionId: string) {
  return tx.select({ id: insuranceCases.id, number: insuranceCases.number, stage: insuranceCases.stage, status: insuranceCases.status, approved: insuranceCases.amountApproved, payerName: payers.name }).from(insuranceCases).innerJoin(payers, eq(payers.id, insuranceCases.payerId)).where(eq(insuranceCases.admissionId, admissionId)).orderBy(desc(insuranceCases.createdAt));
}

export const QUERY_OPTIONS = QUERY_CATEGORIES;
