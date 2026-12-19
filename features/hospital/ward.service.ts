import "server-only";

// Phases 4 and 5: the ward side of a stay. The chart header, the nurse's shift
// (assigned patients and handover), the care team and consents, and bed
// transfers from request to acceptance on the new bed.
import { and, asc, desc, eq, inArray, isNull, lt, ne, sql } from "drizzle-orm";
import type { Tx } from "@/lib/db";
import {
  admissionDetails,
  admissions,
  allergies,
  bedCategories,
  bedTransfers,
  beds,
  bedStays,
  carePlanItems,
  clinicalAlerts,
  clinicalOrders,
  handovers,
  medicationDoses,
  nurseAssignments,
  patients,
  users,
  wardVitals,
} from "@/lib/db/schema";
import { AppError } from "@/lib/errors";
import { displayPatientName } from "@/features/patients/patient-rules";
import { dischargePatient, transferBed } from "@/features/inpatient/inpatient.service";
import { formatDateTime } from "@/lib/format";
import { assertTransition, bedMismatches, dayOfStay, doseState, TRANSFER_FLOW, TransitionError } from "./hospital-rules";
import { logEvent, notify, personName, setBedStatus } from "./common.service";
import { bedBoardData, ensureDetailsForAdmission, factsOf, type BoardBed } from "./requests.service";
import { labelOf, TRANSFER_REASONS, TRANSFER_TYPES, wardTypeOf, CRITICAL_WARD_TYPES } from "./lists";

function move(from: string, to: string) {
  try {
    assertTransition(TRANSFER_FLOW, from, to, "transfer");
  } catch (e) {
    if (e instanceof TransitionError) throw new AppError(e.message);
    throw e;
  }
}

async function requireInWard(tx: Tx, admissionId: string) {
  const [a] = await tx.select().from(admissions).where(eq(admissions.id, admissionId)).limit(1);
  if (!a) throw new AppError("Admission not found.");
  if (a.status !== "admitted") throw new AppError("The patient has been discharged.");
  return a;
}

// ---------------------------------------------------------------------------
// Chart header
// ---------------------------------------------------------------------------

export type CareTeamMember = { userId: string; role: string; name: string; at: string };
export type Consent = { type: string; status: "signed" | "uploaded" | "deferred"; at: string; by: string };

/** Everything the fixed chart header shows: bed, ward, flags, allergies, team. */
export async function wardHeader(tx: Tx, clinicId: string, admissionId: string, today: string, now = new Date()) {
  await ensureDetailsForAdmission(tx, clinicId, admissionId);
  const [row] = await tx.select({ a: admissions, d: admissionDetails }).from(admissions).innerJoin(admissionDetails, eq(admissionDetails.admissionId, admissions.id)).where(eq(admissions.id, admissionId)).limit(1);
  if (!row) return null;
  const [allergyRows, board, openTransfer, nurses] = await Promise.all([
    tx.select({ substance: allergies.substance, severity: allergies.severity, reaction: allergies.reaction }).from(allergies).where(and(eq(allergies.patientId, row.a.patientId), eq(allergies.status, "active"))),
    bedBoardData(tx, clinicId, today, now),
    tx.select().from(bedTransfers).where(and(eq(bedTransfers.admissionId, admissionId), inArray(bedTransfers.status, ["requested", "bed_reserved", "ready_to_move", "in_transit", "sent_out"]))).limit(1),
    tx.select({ id: users.id, firstName: users.firstName, lastName: users.lastName, title: users.title }).from(nurseAssignments).innerJoin(users, eq(users.id, nurseAssignments.nurseId)).where(and(eq(nurseAssignments.admissionId, admissionId), isNull(nurseAssignments.endedAt))),
  ]);
  const bed = board.find((b) => b.patient?.admissionId === admissionId) ?? null;
  const wardType = bed?.wardType ?? null;
  return {
    details: row.d,
    stage: row.d.stage,
    day: dayOfStay(row.a.admittedAt, now),
    allergies: allergyRows,
    bed,
    wardType,
    isIcu: !!wardType && CRITICAL_WARD_TYPES.includes(wardType),
    vitalsHours: wardTypeOf(wardType)?.vitalsHours ?? 6,
    careTeam: (row.d.careTeam as CareTeamMember[]) ?? [],
    consents: (row.d.consents as Consent[]) ?? [],
    openTransfer: openTransfer[0] ?? null,
    nurses: nurses.map((n) => ({ id: n.id, name: personName(n) })),
  };
}
export type WardHeader = NonNullable<Awaited<ReturnType<typeof wardHeader>>>;

export async function changeConsultant(tx: Tx, clinicId: string, admissionId: string, input: { doctorId: string; reason: string }, actorId: string) {
  const a = await requireInWard(tx, admissionId);
  if (a.doctorId === input.doctorId) throw new AppError("This doctor is already the consultant.");
  const [doc] = await tx.select().from(users).where(eq(users.id, input.doctorId)).limit(1);
  if (!doc) throw new AppError("Choose a doctor.");
  const [old] = await tx.select().from(users).where(eq(users.id, a.doctorId)).limit(1);
  await tx.update(admissions).set({ doctorId: input.doctorId, updatedAt: new Date() }).where(eq(admissions.id, admissionId));
  await logEvent(tx, clinicId, actorId, { subjectType: "admission", subjectId: admissionId, admissionId, kind: "consultant_changed", text: `Consultant changed from ${personName(old)} to ${personName(doc)}: ${input.reason}` });
  await notify(tx, clinicId, { userId: input.doctorId, priority: "normal", title: `You are now the consultant for ${a.number}`, href: `/inpatient/${admissionId}` });
}

export async function addCareTeam(tx: Tx, clinicId: string, admissionId: string, input: { userId: string; role: string }, actorId: string) {
  await requireInWard(tx, admissionId);
  await ensureDetailsForAdmission(tx, clinicId, admissionId);
  const [d] = await tx.select().from(admissionDetails).where(eq(admissionDetails.admissionId, admissionId)).for("update").limit(1);
  const [u] = await tx.select().from(users).where(eq(users.id, input.userId)).limit(1);
  if (!u) throw new AppError("Choose a team member.");
  const team = ((d.careTeam as CareTeamMember[]) ?? []).filter((m) => m.userId !== input.userId);
  team.push({ userId: input.userId, role: input.role, name: personName(u), at: new Date().toISOString() });
  await tx.update(admissionDetails).set({ careTeam: team, updatedAt: new Date() }).where(eq(admissionDetails.admissionId, admissionId));
  await logEvent(tx, clinicId, actorId, { subjectType: "admission", subjectId: admissionId, admissionId, kind: "care_team_added", text: `${personName(u)} added to the care team (${input.role})` });
}

export async function removeCareTeam(tx: Tx, clinicId: string, admissionId: string, userId: string, actorId: string) {
  const [d] = await tx.select().from(admissionDetails).where(eq(admissionDetails.admissionId, admissionId)).for("update").limit(1);
  if (!d) throw new AppError("Admission not found.");
  const team = (d.careTeam as CareTeamMember[]) ?? [];
  const member = team.find((m) => m.userId === userId);
  if (!member) throw new AppError("Not on the care team.");
  await tx.update(admissionDetails).set({ careTeam: team.filter((m) => m.userId !== userId), updatedAt: new Date() }).where(eq(admissionDetails.admissionId, admissionId));
  await logEvent(tx, clinicId, actorId, { subjectType: "admission", subjectId: admissionId, admissionId, kind: "care_team_removed", text: `${member.name} removed from the care team` });
}

/** A deferred consent signed later, or a new consent taken during the stay. */
export async function recordConsent(tx: Tx, clinicId: string, admissionId: string, input: { type: string; status: "signed" | "uploaded" }, actorId: string) {
  await ensureDetailsForAdmission(tx, clinicId, admissionId);
  const [d] = await tx.select().from(admissionDetails).where(eq(admissionDetails.admissionId, admissionId)).for("update").limit(1);
  const list = ((d.consents as Consent[]) ?? []).filter((c) => c.type !== input.type);
  list.push({ type: input.type, status: input.status, at: new Date().toISOString(), by: actorId });
  await tx.update(admissionDetails).set({ consents: list, updatedAt: new Date() }).where(eq(admissionDetails.admissionId, admissionId));
  await logEvent(tx, clinicId, actorId, { subjectType: "admission", subjectId: admissionId, admissionId, kind: "consent", text: `Consent ${input.type.replaceAll("_", " ")} ${input.status}` });
}

export async function updateWardFlags(tx: Tx, clinicId: string, admissionId: string, input: { fallRisk: boolean; isCritical: boolean; isolationType: string | null }, actorId: string) {
  await requireInWard(tx, admissionId);
  await ensureDetailsForAdmission(tx, clinicId, admissionId);
  await tx.update(admissionDetails).set({ fallRisk: input.fallRisk, isCritical: input.isCritical, isolationType: input.isolationType, updatedAt: new Date() }).where(eq(admissionDetails.admissionId, admissionId));
  const flags = [input.fallRisk && "fall risk", input.isCritical && "critical", input.isolationType && `${input.isolationType} isolation`].filter(Boolean).join(", ") || "none";
  await logEvent(tx, clinicId, actorId, { subjectType: "admission", subjectId: admissionId, admissionId, kind: "flags", text: `Flags set: ${flags}` });
}

// ---------------------------------------------------------------------------
// Nursing: patients on the ward, assignments and handover
// ---------------------------------------------------------------------------

/** Every patient in a bed, with what the nurse needs at a glance. */
export async function wardPatients(tx: Tx, clinicId: string, today: string, now = new Date()) {
  const board = (await bedBoardData(tx, clinicId, today, now)).filter((b): b is BoardBed & { patient: NonNullable<BoardBed["patient"]> } => !!b.patient);
  const ids = board.map((b) => b.patient.admissionId);
  if (ids.length === 0) return [];
  const [assign, alerts, doses, vitals, diag] = await Promise.all([
    tx.select({ admissionId: nurseAssignments.admissionId, nurseId: nurseAssignments.nurseId, firstName: users.firstName, lastName: users.lastName, title: users.title }).from(nurseAssignments).innerJoin(users, eq(users.id, nurseAssignments.nurseId)).where(and(inArray(nurseAssignments.admissionId, ids), isNull(nurseAssignments.endedAt))),
    tx.select({ admissionId: clinicalAlerts.admissionId, n: sql<number>`count(*)::int` }).from(clinicalAlerts).where(and(inArray(clinicalAlerts.admissionId, ids), ne(clinicalAlerts.status, "closed"))).groupBy(clinicalAlerts.admissionId),
    tx.select({ admissionId: medicationDoses.admissionId, dueAt: medicationDoses.dueAt, status: medicationDoses.status }).from(medicationDoses).where(and(inArray(medicationDoses.admissionId, ids), eq(medicationDoses.status, "scheduled"), lt(medicationDoses.dueAt, new Date(now.getTime() + 60 * 60_000)))),
    tx.select({ admissionId: wardVitals.admissionId, last: sql<Date>`max(${wardVitals.recordedAt})` }).from(wardVitals).where(and(inArray(wardVitals.admissionId, ids), eq(wardVitals.enteredInError, false))).groupBy(wardVitals.admissionId),
    tx.select({ admissionId: admissionDetails.admissionId, diagnosis: admissionDetails.diagnosis }).from(admissionDetails).where(inArray(admissionDetails.admissionId, ids)),
  ]);
  return board.map((b) => {
    const id = b.patient.admissionId;
    const lastRaw = vitals.find((v) => v.admissionId === id)?.last ?? null;
    const last = lastRaw ? new Date(lastRaw) : null;
    const hours = wardTypeOf(b.wardType)?.vitalsHours ?? 6;
    const due = doses.filter((d) => d.admissionId === id);
    return {
      ...b.patient,
      bedId: b.id,
      bedCode: b.code,
      ward: b.ward,
      wardType: b.wardType,
      diagnosis: diag.find((d) => d.admissionId === id)?.diagnosis ?? null,
      nurses: assign.filter((x) => x.admissionId === id).map((x) => ({ id: x.nurseId, name: personName(x) })),
      openAlerts: alerts.find((a) => a.admissionId === id)?.n ?? 0,
      dosesDue: due.length,
      dosesOverdue: due.filter((d) => doseState(d, now) === "overdue").length,
      lastVitals: last,
      vitalsDue: !last || now.getTime() - last.getTime() > hours * 3_600_000,
    };
  });
}
export type WardPatient = Awaited<ReturnType<typeof wardPatients>>[number];

export async function startShift(tx: Tx, clinicId: string, nurseId: string, admissionIds: string[]) {
  if (admissionIds.length === 0) throw new AppError("Tick the patients you are looking after.");
  const open = await tx.select({ id: admissions.id }).from(admissions).where(and(inArray(admissions.id, admissionIds), eq(admissions.status, "admitted")));
  if (open.length !== admissionIds.length) throw new AppError("One of the patients has been discharged; refresh the page.");
  await tx.insert(nurseAssignments).values(admissionIds.map((admissionId) => ({ clinicId, nurseId, admissionId }))).onConflictDoNothing();
  for (const admissionId of admissionIds) await logEvent(tx, clinicId, nurseId, { subjectType: "admission", subjectId: admissionId, admissionId, kind: "nurse_assigned", text: "Nurse took over care at shift start" });
}

export async function releasePatient(tx: Tx, nurseId: string, admissionId: string) {
  await tx.update(nurseAssignments).set({ endedAt: new Date() }).where(and(eq(nurseAssignments.nurseId, nurseId), eq(nurseAssignments.admissionId, admissionId), isNull(nurseAssignments.endedAt)));
}

export async function myAdmissionIds(tx: Tx, nurseId: string) {
  const rows = await tx.select({ id: nurseAssignments.admissionId }).from(nurseAssignments).innerJoin(admissions, eq(admissions.id, nurseAssignments.admissionId)).where(and(eq(nurseAssignments.nurseId, nurseId), isNull(nurseAssignments.endedAt), eq(admissions.status, "admitted")));
  return rows.map((r) => r.id);
}

type HandoverPatient = { admissionId: string; label: string; text: string };

/** Writes the shift summary for each of the nurse's patients. An unsigned draft is replaced. */
export async function generateHandover(tx: Tx, clinicId: string, nurseId: string, tz: string, today: string, now = new Date()) {
  const ids = await myAdmissionIds(tx, nurseId);
  if (ids.length === 0) throw new AppError("You have no patients assigned. Start your shift first.");
  const ward = (await wardPatients(tx, clinicId, today, now)).filter((p) => ids.includes(p.admissionId));
  const [vit, alerts, doses, orders, plan] = await Promise.all([
    tx.select().from(wardVitals).where(and(inArray(wardVitals.admissionId, ids), eq(wardVitals.enteredInError, false))).orderBy(desc(wardVitals.recordedAt)),
    tx.select().from(clinicalAlerts).where(and(inArray(clinicalAlerts.admissionId, ids), ne(clinicalAlerts.status, "closed"))),
    tx.select({ d: medicationDoses, item: clinicalOrders.item }).from(medicationDoses).innerJoin(clinicalOrders, eq(clinicalOrders.id, medicationDoses.orderId)).where(and(inArray(medicationDoses.admissionId, ids), eq(medicationDoses.status, "scheduled"), lt(medicationDoses.dueAt, new Date(now.getTime() + 8 * 3_600_000)))).orderBy(asc(medicationDoses.dueAt)),
    tx.select().from(clinicalOrders).where(and(inArray(clinicalOrders.admissionId, ids), ne(clinicalOrders.orderType, "medicine"), inArray(clinicalOrders.status, ["ordered", "acknowledged", "in_progress", "pending_countersign"]))),
    tx.select().from(carePlanItems).where(and(inArray(carePlanItems.admissionId, ids), eq(carePlanItems.status, "open"))),
  ]);
  const list: HandoverPatient[] = ward.map((p) => {
    const v = vit.find((x) => x.admissionId === p.admissionId && !x.unableReason);
    const lines = [
      `${p.diagnosis ?? "Diagnosis not recorded"} · day ${p.day}${p.critical ? " · CRITICAL" : ""}${p.isolation ? ` · ${p.isolation} isolation` : ""}${p.fallRisk ? " · fall risk" : ""}`,
      v ? `Last vitals ${formatDateTime(v.recordedAt, tz)}: T ${v.temperature ?? "–"}, P ${v.pulse ?? "–"}, BP ${v.systolic ?? "–"}/${v.diastolic ?? "–"}, RR ${v.respiratoryRate ?? "–"}, SpO2 ${v.spo2 ?? "–"}%${v.oxygenSupport ? ` on ${v.oxygenSupport.replaceAll("_", " ")}` : ""}` : "No vitals recorded",
    ];
    const al = alerts.filter((a) => a.admissionId === p.admissionId);
    if (al.length) lines.push(`Open alerts: ${al.map((a) => a.message).join("; ")}`);
    const ds = doses.filter((d) => d.d.admissionId === p.admissionId);
    if (ds.length) lines.push(`Medicines due: ${ds.map((d) => `${d.item} ${formatDateTime(d.d.dueAt, tz)}${doseState(d.d, now) === "overdue" ? " (OVERDUE)" : ""}`).join("; ")}`);
    const os = orders.filter((o) => o.admissionId === p.admissionId);
    if (os.length) lines.push(`Pending: ${os.map((o) => o.item).join("; ")}`);
    const pl = plan.filter((x) => x.admissionId === p.admissionId);
    if (pl.length) lines.push(`Care plan: ${pl.map((x) => x.goal).join("; ")}`);
    return { admissionId: p.admissionId, label: `${p.bedCode} · ${p.name} (${p.number})`, text: lines.join("\n") };
  });
  await tx.delete(handovers).where(and(eq(handovers.fromNurseId, nurseId), isNull(handovers.signedAt)));
  const [row] = await tx.insert(handovers).values({ clinicId, fromNurseId: nurseId, patients: list }).returning({ id: handovers.id });
  return row;
}

export async function signHandover(tx: Tx, clinicId: string, id: string, nurseId: string, input: { toNurseId: string; note?: string | null }) {
  const [h] = await tx.select().from(handovers).where(eq(handovers.id, id)).for("update").limit(1);
  if (!h) throw new AppError("Handover not found.");
  if (h.fromNurseId !== nurseId) throw new AppError("Only the nurse who wrote the handover can sign it.");
  if (h.signedAt) throw new AppError("The handover is already signed.");
  if (input.toNurseId === nurseId) throw new AppError("Hand over to the incoming nurse, not yourself.");
  await tx.update(handovers).set({ toNurseId: input.toNurseId, note: input.note ?? null, signedAt: new Date() }).where(eq(handovers.id, id));
  await notify(tx, clinicId, { userId: input.toNurseId, priority: "high", title: "Shift handover waiting for you", href: `/nursing?tab=handover` });
}

/** The incoming nurse takes over every patient on the handover. */
export async function receiveHandover(tx: Tx, clinicId: string, id: string, nurseId: string) {
  const [h] = await tx.select().from(handovers).where(eq(handovers.id, id)).for("update").limit(1);
  if (!h) throw new AppError("Handover not found.");
  if (!h.signedAt) throw new AppError("The handover is not signed yet.");
  if (h.toNurseId !== nurseId) throw new AppError("This handover is for another nurse.");
  if (h.receivedAt) throw new AppError("Already received.");
  const ids = (h.patients as HandoverPatient[]).map((p) => p.admissionId);
  await tx.update(handovers).set({ receivedAt: new Date() }).where(eq(handovers.id, id));
  if (ids.length) {
    await tx.update(nurseAssignments).set({ endedAt: new Date() }).where(and(eq(nurseAssignments.nurseId, h.fromNurseId), inArray(nurseAssignments.admissionId, ids), isNull(nurseAssignments.endedAt)));
    const open = await tx.select({ id: admissions.id }).from(admissions).where(and(inArray(admissions.id, ids), eq(admissions.status, "admitted")));
    if (open.length) await tx.insert(nurseAssignments).values(open.map((o) => ({ clinicId, nurseId, admissionId: o.id }))).onConflictDoNothing();
    for (const o of open) await logEvent(tx, clinicId, nurseId, { subjectType: "admission", subjectId: o.id, admissionId: o.id, kind: "handover_received", text: "Shift handover received; care passed to the incoming nurse" });
  }
}

export async function handoversFor(tx: Tx, nurseId: string) {
  const from = { firstName: users.firstName, lastName: users.lastName, title: users.title };
  const rows = await tx
    .select({ h: handovers, ...from })
    .from(handovers)
    .leftJoin(users, eq(users.id, handovers.fromNurseId))
    .where(sql`${handovers.fromNurseId} = ${nurseId} OR ${handovers.toNurseId} = ${nurseId}`)
    .orderBy(desc(handovers.createdAt))
    .limit(20);
  const toIds = [...new Set(rows.map((r) => r.h.toNurseId).filter((x): x is string => !!x))];
  const to = toIds.length ? await tx.select({ id: users.id, ...from }).from(users).where(inArray(users.id, toIds)) : [];
  return rows.map((r) => ({ ...r.h, patients: r.h.patients as HandoverPatient[], fromName: personName(r), toName: personName(to.find((t) => t.id === r.h.toNurseId)) }));
}

// ---------------------------------------------------------------------------
// Transfers
// ---------------------------------------------------------------------------

const OPEN_TRANSFER = ["requested", "bed_reserved", "ready_to_move", "in_transit", "sent_out"];
const LEAVES = ["inter_branch", "external"];

async function requireTransfer(tx: Tx, id: string) {
  const [t] = await tx.select().from(bedTransfers).where(eq(bedTransfers.id, id)).for("update").limit(1);
  if (!t) throw new AppError("Transfer not found.");
  return t;
}

async function currentBedId(tx: Tx, admissionId: string) {
  const [s] = await tx.select({ bedId: bedStays.bedId }).from(bedStays).where(and(eq(bedStays.admissionId, admissionId), isNull(bedStays.endedAt))).limit(1);
  return s?.bedId ?? null;
}

async function bedCode(tx: Tx, bedId: string | null) {
  if (!bedId) return "";
  const [b] = await tx.select({ code: beds.code }).from(beds).where(eq(beds.id, bedId)).limit(1);
  return b?.code ?? "";
}

export type TransferRequest = {
  transferType: string;
  reason: string;
  note?: string | null;
  wardType?: string | null;
  priority: "immediate" | "urgent" | "routine";
  destination?: { place?: string | null; ambulance?: string | null; summary?: string | null } | null;
};

export async function requestTransfer(tx: Tx, clinicId: string, admissionId: string, input: TransferRequest, actorId: string) {
  const a = await requireInWard(tx, admissionId);
  const [open] = await tx.select({ id: bedTransfers.id }).from(bedTransfers).where(and(eq(bedTransfers.admissionId, admissionId), inArray(bedTransfers.status, OPEN_TRANSFER))).limit(1);
  if (open) throw new AppError("A transfer is already in progress for this patient.");
  const needsWard = !LEAVES.includes(input.transferType) && input.transferType !== "temporary";
  if (needsWard && !input.wardType) throw new AppError("Choose the ward type the patient should move to.");
  if (LEAVES.includes(input.transferType) && !input.destination?.place) throw new AppError("Give the receiving branch or hospital.");
  if (input.transferType === "temporary" && !input.destination?.place) throw new AppError("Say where the patient is going (OT, scan, dialysis).");
  const fromBedId = await currentBedId(tx, admissionId);
  const [row] = await tx
    .insert(bedTransfers)
    .values({ clinicId, admissionId, transferType: input.transferType, reason: input.reason, note: input.note ?? null, wardType: needsWard ? (input.wardType ?? null) : null, priority: input.priority, fromBedId, destination: input.destination ?? null, requestedBy: actorId })
    .returning({ id: bedTransfers.id });
  await logEvent(tx, clinicId, actorId, { subjectType: "transfer", subjectId: row.id, admissionId, bedId: fromBedId, kind: "transfer_requested", text: `Transfer requested: ${labelOf(TRANSFER_TYPES, input.transferType)} · ${labelOf(TRANSFER_REASONS, input.reason)}${input.wardType && needsWard ? ` → ${wardTypeOf(input.wardType)?.label ?? input.wardType}` : ""}${input.destination?.place ? ` → ${input.destination.place}` : ""}` });
  if (needsWard) await notify(tx, clinicId, { permission: "bed:manage", priority: input.priority === "routine" ? "normal" : "high", title: `Transfer bed needed for ${a.number}`, href: `/transfers` });
  return row;
}

/** Vacant beds ranked for the transfer: rules the bed breaks are listed. */
export async function transferBedOptions(tx: Tx, clinicId: string, transferId: string, today: string) {
  const [t] = await tx.select({ t: bedTransfers, p: patients }).from(bedTransfers).innerJoin(admissions, eq(admissions.id, bedTransfers.admissionId)).innerJoin(patients, eq(patients.id, admissions.patientId)).where(eq(bedTransfers.id, transferId)).limit(1);
  if (!t) throw new AppError("Transfer not found.");
  const [d] = await tx.select().from(admissionDetails).where(eq(admissionDetails.admissionId, t.t.admissionId)).limit(1);
  const board = await bedBoardData(tx, clinicId, today);
  const current = board.find((b) => b.id === t.t.fromBedId);
  const facts = { sex: t.p.sex, age: null, wardType: t.t.wardType ?? current?.wardType ?? "general", needs: [], isolationType: d?.isolationType ?? null };
  return board
    .filter((b) => b.status === "vacant_ready")
    .map((b) => ({ ...b, mismatches: bedMismatches(factsOf(b), facts), rateChange: current ? current.dailyRate !== b.dailyRate : false, currentRate: current?.dailyRate ?? null }))
    .sort((a, b) => a.mismatches.length - b.mismatches.length || a.code.localeCompare(b.code));
}

export async function reserveTransferBed(tx: Tx, clinicId: string, id: string, input: { bedId: string; holdOldBed: boolean; tierConsent: boolean }, actorId: string) {
  const t = await requireTransfer(tx, id);
  move(t.status, "bed_reserved");
  if (LEAVES.includes(t.transferType) || t.transferType === "temporary") throw new AppError("This transfer does not need a bed here.");
  const [bed] = await tx.select({ b: beds, c: bedCategories }).from(beds).innerJoin(bedCategories, eq(bedCategories.id, beds.categoryId)).where(eq(beds.id, input.bedId)).limit(1);
  if (!bed) throw new AppError("Choose a bed.");
  const board = await bedBoardData(tx, clinicId, new Date().toISOString().slice(0, 10));
  const target = board.find((b) => b.id === input.bedId);
  if (!target || target.status !== "vacant_ready") throw new AppError(`Bed ${bed.b.code} is not vacant.`);
  const from = board.find((b) => b.id === t.fromBedId);
  const tierChange = !!from && from.dailyRate !== target.dailyRate;
  if (tierChange && !input.tierConsent) throw new AppError(`The rate changes from ${from!.dailyRate} to ${target.dailyRate} a day. Record the patient's consent to the new rate.`);
  if (input.holdOldBed && t.transferType !== "step_up") throw new AppError("Only a step-up to ICU can hold the ward bed.");
  const [a] = await tx.select({ number: admissions.number }).from(admissions).where(eq(admissions.id, t.admissionId)).limit(1);
  await setBedStatus(tx, clinicId, input.bedId, "reserved", actorId, { reason: `Transfer of ${a?.number ?? ""}`, reservedFor: t.admissionId });
  await tx.update(bedTransfers).set({ status: "bed_reserved", toBedId: input.bedId, holdOldBed: input.holdOldBed, tierConsentAt: tierChange ? new Date() : null, updatedAt: new Date() }).where(eq(bedTransfers.id, id));
  await logEvent(tx, clinicId, actorId, { subjectType: "transfer", subjectId: id, admissionId: t.admissionId, bedId: input.bedId, kind: "transfer_bed_reserved", text: `Bed ${bed.b.code} reserved for the transfer${tierChange ? ` (new rate ${target.dailyRate} a day, consent recorded)` : ""}${input.holdOldBed ? " · ward bed held" : ""}` });
  await notify(tx, clinicId, { permission: "nursing:care", priority: "normal", title: `Transfer to bed ${bed.b.code}: complete the handover`, href: `/inpatient/${t.admissionId}?tab=transfers` });
}

export async function transferHandover(tx: Tx, clinicId: string, id: string, input: { condition: string; lines?: string | null; medicines?: string | null; pending?: string | null }, actorId: string) {
  const t = await requireTransfer(tx, id);
  move(t.status, "ready_to_move");
  if (t.status === "requested" && !LEAVES.includes(t.transferType)) throw new AppError("Reserve the destination bed first.");
  await tx.update(bedTransfers).set({ status: "ready_to_move", handover: { ...input, by: actorId, at: new Date().toISOString() }, updatedAt: new Date() }).where(eq(bedTransfers.id, id));
  await logEvent(tx, clinicId, actorId, { subjectType: "transfer", subjectId: id, admissionId: t.admissionId, kind: "transfer_ready", text: `Handover done, ready to move: ${input.condition}` });
}

export async function startTransfer(tx: Tx, clinicId: string, id: string, input: { escorts: string[]; equipment: string[] }, actorId: string, now = new Date()) {
  const t = await requireTransfer(tx, id);
  move(t.status, "in_transit");
  if (input.escorts.length === 0) throw new AppError("Who is escorting the patient?");
  await tx.update(bedTransfers).set({ status: "in_transit", escort: input, movedAt: now, updatedAt: new Date() }).where(eq(bedTransfers.id, id));
  await logEvent(tx, clinicId, actorId, { subjectType: "transfer", subjectId: id, admissionId: t.admissionId, kind: "transfer_started", text: `Moving with ${input.escorts.join(", ")}${input.equipment.length ? ` · ${input.equipment.join(", ")}` : ""}` });
  if (t.toBedId) await notify(tx, clinicId, { permission: "nursing:care", priority: "high", title: `Patient on the way to bed ${await bedCode(tx, t.toBedId)}`, href: `/nursing` });
}

/** The receiving nurse checks the wristband and takes the patient. */
export async function acceptTransfer(tx: Tx, clinicId: string, id: string, input: { scannedMrn?: string | null; manualReason?: string | null; note?: string | null }, actorId: string, now = new Date()) {
  const t = await requireTransfer(tx, id);
  move(t.status, "completed");
  if (t.status !== "in_transit") throw new AppError("Use Mark returned for a temporary move.");
  const [a] = await tx.select({ a: admissions, mrn: patients.mrn }).from(admissions).innerJoin(patients, eq(patients.id, admissions.patientId)).where(eq(admissions.id, t.admissionId)).limit(1);
  if (input.scannedMrn) {
    if (input.scannedMrn.trim().toUpperCase() !== (a.mrn ?? "").toUpperCase()) throw new AppError("Wrong patient: the wristband does not match this transfer.");
  } else if (!input.manualReason) {
    throw new AppError("Scan the wristband, or give the reason for checking by hand.");
  }
  const oldBed = t.fromBedId ?? (await currentBedId(tx, t.admissionId));
  if (LEAVES.includes(t.transferType)) {
    await dischargePatient(tx, t.admissionId, now, actorId, now);
    await tx.update(admissionDetails).set({ stage: "discharged", dischargeType: t.transferType === "inter_branch" ? "branch" : "referred", updatedAt: new Date() }).where(eq(admissionDetails.admissionId, t.admissionId));
    if (oldBed) await setBedStatus(tx, clinicId, oldBed, "cleaning", actorId, { reason: `Patient transferred out (${a.a.number})` });
    await tx.update(nurseAssignments).set({ endedAt: new Date() }).where(and(eq(nurseAssignments.admissionId, t.admissionId), isNull(nurseAssignments.endedAt)));
  } else {
    if (!t.toBedId) throw new AppError("No destination bed is reserved.");
    await setBedStatus(tx, clinicId, t.toBedId, "vacant_ready", actorId, { text: "Reservation taken up by the transfer" });
    await transferBed(tx, clinicId, t.admissionId, t.toBedId, now, now);
    await setBedStatus(tx, clinicId, t.toBedId, "occupied", actorId, { text: `Bed ${await bedCode(tx, t.toBedId)} occupied: ${a.a.number} transferred in` });
    if (oldBed) {
      if (t.holdOldBed) await setBedStatus(tx, clinicId, oldBed, "reserved", actorId, { reason: `Held for ${a.a.number} (in ICU)`, reservedFor: t.admissionId });
      else await setBedStatus(tx, clinicId, oldBed, "cleaning", actorId, { reason: `Patient transferred (${a.a.number})` });
    }
    // Care passes to the receiving ward's nurse.
    await tx.update(nurseAssignments).set({ endedAt: new Date() }).where(and(eq(nurseAssignments.admissionId, t.admissionId), isNull(nurseAssignments.endedAt)));
    await tx.insert(nurseAssignments).values({ clinicId, nurseId: actorId, admissionId: t.admissionId }).onConflictDoNothing();
  }
  await tx.update(bedTransfers).set({ status: "completed", completedAt: now, completedBy: actorId, statusReason: input.manualReason ? `Checked by hand: ${input.manualReason}` : null, updatedAt: new Date() }).where(eq(bedTransfers.id, id));
  await logEvent(tx, clinicId, actorId, {
    subjectType: "transfer",
    subjectId: id,
    admissionId: t.admissionId,
    bedId: t.toBedId,
    kind: "transfer_completed",
    text: LEAVES.includes(t.transferType) ? `Transferred out to ${(t.destination as { place?: string } | null)?.place ?? ""}` : `Accepted in bed ${await bedCode(tx, t.toBedId)}; charges split at ${now.toISOString().slice(11, 16)} UTC${input.note ? ` · ${input.note}` : ""}`,
  });
  if (oldBed && !t.holdOldBed) await notify(tx, clinicId, { permission: "housekeeping:work", priority: "normal", title: `Clean bed ${await bedCode(tx, oldBed)}`, href: `/beds` });
}

export async function sendOut(tx: Tx, clinicId: string, id: string, actorId: string, now = new Date()) {
  const t = await requireTransfer(tx, id);
  if (t.transferType !== "temporary") throw new AppError("Only a temporary move is sent out.");
  move(t.status, "sent_out");
  await tx.update(bedTransfers).set({ status: "sent_out", movedAt: now, updatedAt: new Date() }).where(eq(bedTransfers.id, id));
  await logEvent(tx, clinicId, actorId, { subjectType: "transfer", subjectId: id, admissionId: t.admissionId, kind: "sent_out", text: `Sent out to ${(t.destination as { place?: string } | null)?.place ?? ""}; bed stays occupied` });
}

export async function markReturned(tx: Tx, clinicId: string, id: string, actorId: string, note: string | null, now = new Date()) {
  const t = await requireTransfer(tx, id);
  if (t.status !== "sent_out") throw new AppError("The patient was not sent out.");
  await tx.update(bedTransfers).set({ status: "completed", completedAt: now, completedBy: actorId, updatedAt: new Date() }).where(eq(bedTransfers.id, id));
  await logEvent(tx, clinicId, actorId, { subjectType: "transfer", subjectId: id, admissionId: t.admissionId, kind: "returned", text: `Back on the ward${note ? `: ${note}` : ""}` });
}

export async function stopTransfer(tx: Tx, clinicId: string, id: string, input: { to: "rejected" | "cancelled"; reason: string }, actorId: string) {
  const t = await requireTransfer(tx, id);
  move(t.status, input.to);
  if (t.toBedId && t.status !== "requested") await setBedStatus(tx, clinicId, t.toBedId, "vacant_ready", actorId, { reason: `Transfer ${input.to}` });
  await tx.update(bedTransfers).set({ status: input.to, statusReason: input.reason, updatedAt: new Date() }).where(eq(bedTransfers.id, id));
  await logEvent(tx, clinicId, actorId, { subjectType: "transfer", subjectId: id, admissionId: t.admissionId, kind: `transfer_${input.to}`, text: `Transfer ${input.to}: ${input.reason}` });
}

/** The ICU patient will not return: the held ward bed goes for cleaning. */
export async function releaseHeldBed(tx: Tx, clinicId: string, id: string, actorId: string) {
  const t = await requireTransfer(tx, id);
  if (t.status !== "completed" || !t.holdOldBed || !t.fromBedId) throw new AppError("No ward bed is held for this transfer.");
  await tx.update(bedTransfers).set({ holdOldBed: false, updatedAt: new Date() }).where(eq(bedTransfers.id, id));
  await setBedStatus(tx, clinicId, t.fromBedId, "cleaning", actorId, { reason: "Held bed released" });
}

const transferSelect = { t: bedTransfers, number: admissions.number, p: patients };

async function decorate(tx: Tx, rows: { t: typeof bedTransfers.$inferSelect; number: string; p: typeof patients.$inferSelect }[]) {
  const bedIds = [...new Set(rows.flatMap((r) => [r.t.fromBedId, r.t.toBedId]).filter((x): x is string => !!x))];
  const codes = bedIds.length ? await tx.select({ id: beds.id, code: beds.code }).from(beds).where(inArray(beds.id, bedIds)) : [];
  const code = (id: string | null) => codes.find((c) => c.id === id)?.code ?? null;
  return rows.map((r) => ({ ...r.t, number: r.number, name: displayPatientName(r.p), mrn: r.p.mrn, fromBed: code(r.t.fromBedId), toBed: code(r.t.toBedId) }));
}

export async function listTransfers(tx: Tx, statuses: string[], limit = 200) {
  const rows = await tx.select(transferSelect).from(bedTransfers).innerJoin(admissions, eq(admissions.id, bedTransfers.admissionId)).innerJoin(patients, eq(patients.id, admissions.patientId)).where(inArray(bedTransfers.status, statuses)).orderBy(sql`case ${bedTransfers.priority} when 'immediate' then 0 when 'urgent' then 1 else 2 end`, desc(bedTransfers.requestedAt)).limit(limit);
  return decorate(tx, rows);
}

export async function admissionTransfers(tx: Tx, admissionId: string) {
  const rows = await tx.select(transferSelect).from(bedTransfers).innerJoin(admissions, eq(admissions.id, bedTransfers.admissionId)).innerJoin(patients, eq(patients.id, admissions.patientId)).where(eq(bedTransfers.admissionId, admissionId)).orderBy(desc(bedTransfers.requestedAt));
  return decorate(tx, rows);
}

export async function heldBeds(tx: Tx) {
  const rows = await tx.select(transferSelect).from(bedTransfers).innerJoin(admissions, eq(admissions.id, bedTransfers.admissionId)).innerJoin(patients, eq(patients.id, admissions.patientId)).where(and(eq(bedTransfers.status, "completed"), eq(bedTransfers.holdOldBed, true))).orderBy(desc(bedTransfers.completedAt)).limit(50);
  return decorate(tx, rows);
}

export async function getTransfer(tx: Tx, id: string) {
  const rows = await tx.select(transferSelect).from(bedTransfers).innerJoin(admissions, eq(admissions.id, bedTransfers.admissionId)).innerJoin(patients, eq(patients.id, admissions.patientId)).where(eq(bedTransfers.id, id)).limit(1);
  return (await decorate(tx, rows))[0] ?? null;
}

export async function getHandover(tx: Tx, id: string) {
  const [h] = await tx.select().from(handovers).where(eq(handovers.id, id)).limit(1);
  if (!h) return null;
  const ids = [h.fromNurseId, h.toNurseId].filter((x): x is string => !!x);
  const people = await tx.select({ id: users.id, firstName: users.firstName, lastName: users.lastName, title: users.title }).from(users).where(inArray(users.id, ids));
  return { ...h, patients: h.patients as HandoverPatient[], fromName: personName(people.find((p) => p.id === h.fromNurseId)), toName: personName(people.find((p) => p.id === h.toNurseId)) };
}
