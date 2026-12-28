import "server-only";

// Phases 2 and 3: the admission request, estimate and deposit, bed
// reservation (with mismatch approval), the live bed board, admission from a
// reservation and the nurse's acceptance on the ward.
import { and, asc, desc, eq, inArray, isNull, lt, ne, sql } from "drizzle-orm";
import type { Tx } from "@/lib/db";
import {
  admissionDetails,
  admissionRequests,
  admissions,
  bedCategories,
  bedDetails,
  beds,
  bedStays,
  erCharges,
  erVisits,
  hospitalEvents,
  hospitalLocations,
  patients,
  payers,
  requestDeposits,
  tariffPackages,
  users,
} from "@/lib/db/schema";
import { AppError } from "@/lib/errors";
import { fromMinor, toMinor } from "@/lib/money";
import { ageOn, displayPatientName } from "@/features/patients/patient-rules";
import { addCharge, admitPatient, recordAdmissionPayment } from "@/features/inpatient/inpatient.service";
import { ensureBedDetails, getHospitalSettings, hospitalNumber, logEvent, notify, personName, setBedStatus } from "./common.service";
import { approvalNeeded, assertTransition, bedMismatches, buildEstimate, dayOfStay, REQUEST_FLOW, STAGE_FLOW, TransitionError, type BedFacts, type Mismatch } from "./hospital-rules";
import { clinicModules } from "@/features/auth/clinic-modules.service";
import { applicableTariff } from "./setup.service";
import { approvedFor, onApproved, requestApproval } from "./approvals.service";
import { BED_STATUSES, type BedStatus } from "./lists";

function move(map: Record<string, readonly string[]>, from: string, to: string, label: string) {
  try {
    assertTransition(map, from, to, label);
  } catch (e) {
    if (e instanceof TransitionError) throw new AppError(e.message);
    throw e;
  }
}

async function requireRequest(tx: Tx, id: string) {
  const [r] = await tx.select().from(admissionRequests).where(eq(admissionRequests.id, id)).for("update").limit(1);
  if (!r) throw new AppError("Admission request not found.");
  return r;
}

// ---------------------------------------------------------------------------
// Phase 2: the request
// ---------------------------------------------------------------------------

export type RequestInput = {
  patientId: string;
  erVisitId?: string | null;
  admissionType: "emergency" | "planned" | "day_care" | "maternity" | "newborn" | "transfer_in";
  reason: string;
  diagnosis?: string | null;
  icdCode?: string | null;
  doctorId: string;
  speciality: string;
  wardType: string;
  categoryId?: string | null;
  priority: "immediate" | "urgent" | "routine";
  needs: string[];
  isolationType?: string | null;
  expectedDate?: string | null;
  expectedDays?: number | null;
  payerType: "self" | "insurance" | "government" | "corporate";
  payerId?: string | null;
  submit: boolean;
};

export async function createAdmissionRequest(tx: Tx, clinicId: string, input: RequestInput, actorId: string, today: string) {
  if (input.needs.includes("isolation") && !input.isolationType) throw new AppError("Choose the isolation type.");
  if (input.submit && input.admissionType === "planned" && (!input.expectedDate || !input.expectedDays)) throw new AppError("A planned admission needs the expected date and length of stay.");
  if (input.payerType !== "self" && !input.payerId && input.admissionType !== "emergency") throw new AppError("Choose the payer.");
  const [open] = await tx
    .select({ number: admissionRequests.number })
    .from(admissionRequests)
    .where(and(eq(admissionRequests.patientId, input.patientId), inArray(admissionRequests.status, ["requested", "awaiting_bed", "bed_reserved"])))
    .limit(1);
  if (open) throw new AppError(`This patient already has an open admission request (${open.number}).`);
  const number = await hospitalNumber(tx, clinicId, "request", today);
  const status = input.submit ? "requested" : "draft";
  const [row] = await tx
    .insert(admissionRequests)
    .values({
      clinicId,
      number,
      patientId: input.patientId,
      erVisitId: input.erVisitId ?? null,
      admissionType: input.admissionType,
      reason: input.reason,
      diagnosis: input.diagnosis ?? null,
      icdCode: input.icdCode ?? null,
      doctorId: input.doctorId,
      speciality: input.speciality,
      wardType: input.wardType,
      categoryId: input.categoryId ?? null,
      priority: input.priority,
      needs: input.needs,
      isolationType: input.isolationType ?? null,
      expectedDate: input.expectedDate ?? null,
      expectedDays: input.expectedDays ?? null,
      payerType: input.payerType,
      payerId: input.payerId ?? null,
      // Insurance starts the eligibility check; emergency care never waits for it.
      payerStatus: input.payerType === "self" ? "none" : "checking",
      status,
      createdBy: actorId,
    })
    .returning({ id: admissionRequests.id });
  await logEvent(tx, clinicId, actorId, { subjectType: "request", subjectId: row.id, erVisitId: input.erVisitId, kind: "request_created", text: `Admission request ${number} (${input.admissionType.replaceAll("_", " ")}, ${input.priority})` });
  if (input.submit) await notify(tx, clinicId, { permission: "bed:manage", priority: input.priority === "routine" ? "normal" : "high", title: `New admission request ${number}`, href: `/inpatient/requests/${row.id}` });
  if (input.payerType !== "self") await notify(tx, clinicId, { permission: "insurance:manage", priority: "normal", title: `Eligibility check needed: ${number}`, href: `/inpatient/requests/${row.id}` });
  return { id: row.id, number };
}

export async function submitRequest(tx: Tx, clinicId: string, id: string, actorId: string) {
  const r = await requireRequest(tx, id);
  move(REQUEST_FLOW, r.status, "requested", "request");
  if (r.admissionType === "planned" && (!r.expectedDate || !r.expectedDays)) throw new AppError("A planned admission needs the expected date and length of stay.");
  await tx.update(admissionRequests).set({ status: "requested", updatedAt: new Date() }).where(eq(admissionRequests.id, id));
  await logEvent(tx, clinicId, actorId, { subjectType: "request", subjectId: id, kind: "request_submitted", text: "Request submitted" });
  await notify(tx, clinicId, { permission: "bed:manage", priority: r.priority === "routine" ? "normal" : "high", title: `New admission request ${r.number}`, href: `/inpatient/requests/${id}` });
}

export async function setPayerStatus(tx: Tx, clinicId: string, id: string, payerStatus: string, actorId: string) {
  const r = await requireRequest(tx, id);
  await tx.update(admissionRequests).set({ payerStatus, updatedAt: new Date() }).where(eq(admissionRequests.id, id));
  await logEvent(tx, clinicId, actorId, { subjectType: "request", subjectId: id, kind: "request_payer", text: `Payer status: ${payerStatus.replaceAll("_", " ")}` });
  return r;
}

/** Bed, nursing and visits for the expected stay at the applicable tariff (or a package). */
export async function saveEstimate(tx: Tx, clinicId: string, id: string, input: { categoryId: string; packageId?: string | null; days: number; procedures?: string | null }, actorId: string, today: string) {
  const r = await requireRequest(tx, id);
  if (["admitted", "cancelled", "no_show"].includes(r.status)) throw new AppError("This request is closed.");
  const tariff = await applicableTariff(tx, { categoryId: input.categoryId, payerId: r.payerId, on: today });
  if (!tariff) throw new AppError("Choose a bed category.");
  const [category] = await tx.select({ name: bedCategories.name }).from(bedCategories).where(eq(bedCategories.id, input.categoryId)).limit(1);
  let packagePrice: number | null = null;
  let packageName: string | null = null;
  if (input.packageId) {
    const [p] = await tx.select().from(tariffPackages).where(eq(tariffPackages.id, input.packageId)).limit(1);
    if (!p) throw new AppError("Package not found.");
    packagePrice = toMinor(p.price);
    packageName = p.name;
  }
  const est = buildEstimate({
    days: input.days,
    dailyRate: toMinor(tariff.dailyRate),
    nursingFee: toMinor(tariff.nursingFee),
    visitFee: toMinor(tariff.visitFee),
    packagePrice,
    procedures: input.procedures ? toMinor(input.procedures) : 0,
  });
  const estimate = {
    categoryName: category?.name ?? "",
    packageName,
    days: input.days,
    source: tariff.source,
    lines: est.lines.map((l) => ({ label: l.label, amount: fromMinor(l.amount) })),
    total: fromMinor(est.total),
    deposit: tariff.depositAmount,
  };
  await tx.update(admissionRequests).set({ categoryId: input.categoryId, estimate, estimateAcceptedAt: null, expectedDays: r.expectedDays ?? input.days, updatedAt: new Date() }).where(eq(admissionRequests.id, id));
  await logEvent(tx, clinicId, actorId, { subjectType: "request", subjectId: id, kind: "request_estimate", text: `Estimate ${estimate.total} for ${input.days} day(s), ${estimate.categoryName}${packageName ? ` · ${packageName}` : ""}` });
  return estimate;
}

export async function acceptEstimate(tx: Tx, clinicId: string, id: string, actorId: string) {
  const r = await requireRequest(tx, id);
  if (!r.estimate) throw new AppError("Make the estimate first.");
  await tx.update(admissionRequests).set({ estimateAcceptedAt: new Date(), updatedAt: new Date() }).where(eq(admissionRequests.id, id));
  await logEvent(tx, clinicId, actorId, { subjectType: "request", subjectId: id, kind: "request_estimate_accepted", text: "Estimate accepted by the patient or family" });
}

export async function takeDeposit(tx: Tx, clinicId: string, id: string, input: { amount: string; method: string; reference?: string | null; idempotencyKey: string }, actorId: string, today: string) {
  const r = await requireRequest(tx, id);
  if (["admitted", "cancelled", "no_show"].includes(r.status)) throw new AppError("This request is closed; take payment on the admission.");
  const [replay] = await tx.select().from(requestDeposits).where(eq(requestDeposits.idempotencyKey, input.idempotencyKey)).limit(1);
  if (replay) return { id: replay.id, receiptNumber: replay.receiptNumber };
  if (toMinor(input.amount) <= 0) throw new AppError("Enter the amount.");
  const cfg = await getHospitalSettings(tx, clinicId);
  if (input.method === "cash" && toMinor(input.amount) > toMinor(String(cfg.rules.cashLimit))) throw new AppError(`Cash above ${cfg.rules.cashLimit} cannot be accepted; use another mode.`);
  if (["upi", "card", "bank", "cheque"].includes(input.method) && !input.reference) throw new AppError("Enter the transaction reference.");
  const receiptNumber = await hospitalNumber(tx, clinicId, "deposit", today);
  const [row] = await tx
    .insert(requestDeposits)
    .values({ clinicId, requestId: id, amount: input.amount, method: input.method, reference: input.reference ?? null, receiptNumber, idempotencyKey: input.idempotencyKey, receivedBy: actorId })
    .returning({ id: requestDeposits.id });
  await logEvent(tx, clinicId, actorId, { subjectType: "request", subjectId: id, kind: "request_deposit", text: `Deposit ${input.amount} (${input.method}) receipt ${receiptNumber}` });
  return { id: row.id, receiptNumber };
}

// ---------------------------------------------------------------------------
// Beds: facts, the board and reservation
// ---------------------------------------------------------------------------

type LocationRow = typeof hospitalLocations.$inferSelect;

function pathOf(byId: Map<string, LocationRow>, id: string | null) {
  const parts: LocationRow[] = [];
  let cur = id ? byId.get(id) : undefined;
  while (cur) {
    parts.unshift(cur);
    cur = cur.parentId ? byId.get(cur.parentId) : undefined;
  }
  return parts;
}

/** Without housekeeping, a bed nobody is in never waits for a cleaning (also when the plan changed meanwhile). */
async function releaseUncleanedBeds(tx: Tx, clinicId: string) {
  if ((await clinicModules(tx, clinicId)).has("hms_housekeeping")) return;
  await tx
    .update(bedDetails)
    .set({ status: "vacant_ready", statusReason: null, statusAt: new Date(), updatedAt: new Date() })
    .where(and(inArray(bedDetails.status, ["cleaning", "occupied", "discharge_planned"]), sql`not exists (select 1 from ${bedStays} s where s.bed_id = ${bedDetails.bedId} and s.ended_at is null)`));
}

/** Every bed with its place, status (occupancy from the stay is authoritative), patient and reservation. */
export async function bedBoardData(tx: Tx, clinicId: string, today: string, now = new Date()) {
  await expireReservations(tx, clinicId);
  await releaseUncleanedBeds(tx, clinicId);
  const [bedRows, locations, stays, reservations] = await Promise.all([
    tx
      .select({ bed: beds, category: bedCategories, d: bedDetails })
      .from(beds)
      .innerJoin(bedCategories, eq(bedCategories.id, beds.categoryId))
      .leftJoin(bedDetails, eq(bedDetails.bedId, beds.id))
      .orderBy(asc(beds.ward), asc(beds.code)),
    tx.select().from(hospitalLocations),
    tx
      .select({ stay: bedStays, a: admissions, p: patients, det: admissionDetails })
      .from(bedStays)
      .innerJoin(admissions, eq(admissions.id, bedStays.admissionId))
      .innerJoin(patients, eq(patients.id, admissions.patientId))
      .leftJoin(admissionDetails, eq(admissionDetails.admissionId, admissions.id))
      .where(isNull(bedStays.endedAt)),
    tx
      .select({ r: admissionRequests, p: patients })
      .from(admissionRequests)
      .innerJoin(patients, eq(patients.id, admissionRequests.patientId))
      .where(eq(admissionRequests.status, "bed_reserved")),
  ]);
  const byId = new Map(locations.map((l) => [l.id, l]));
  const stayByBed = new Map(stays.map((s) => [s.stay.bedId, s]));
  const resByBed = new Map(reservations.filter((r) => r.r.bedId).map((r) => [r.r.bedId!, r]));
  return bedRows.map(({ bed, category, d }) => {
    const path = pathOf(byId, d?.locationId ?? null);
    const ward = [...path].reverse().find((l) => l.kind === "ward") ?? null;
    const room = path.find((l) => l.kind === "room") ?? null;
    const stay = stayByBed.get(bed.id);
    const res = resByBed.get(bed.id);
    let status = (d?.status ?? "vacant_ready") as BedStatus;
    if (!bed.isActive) status = "retired";
    else if (stay) status = stay.det?.stage === "discharge_planned" || stay.det?.stage === "discharge_ordered" ? "discharge_planned" : "occupied";
    else if (status === "occupied" || status === "discharge_planned") status = "cleaning";
    return {
      id: bed.id,
      code: bed.code,
      category: category.name,
      categoryId: category.id,
      dailyRate: category.dailyRate,
      status,
      statusReason: d?.statusReason ?? null,
      statusAt: d?.statusAt ?? null,
      branch: path.find((l) => l.kind === "branch")?.name ?? null,
      block: path.find((l) => l.kind === "block")?.name ?? null,
      floor: path.find((l) => l.kind === "floor")?.name ?? null,
      wardId: ward?.id ?? null,
      ward: ward?.name ?? bed.ward ?? "Unassigned",
      wardType: ward?.wardType ?? null,
      room: room?.name ?? null,
      roomTier: room?.roomTier ?? null,
      genderRule: ward?.genderRule ?? null,
      ageGroup: ward?.ageGroup ?? null,
      careSetting: d?.careSetting ?? null,
      features: (d?.features as string[]) ?? [],
      patient: stay
        ? {
            admissionId: stay.a.id,
            number: stay.a.number,
            name: displayPatientName(stay.p),
            mrn: stay.p.mrn,
            sex: stay.p.sex,
            age: ageOn(stay.p, today),
            day: dayOfStay(stay.a.admittedAt, now),
            stage: stay.det?.stage ?? "in_ward",
            isolation: stay.det?.isolationType ?? null,
            critical: stay.det?.isCritical ?? false,
            fallRisk: stay.det?.fallRisk ?? false,
            mlc: stay.det?.isMlc ?? false,
            plannedDischarge: stay.det?.plannedDischargeDate ?? null,
          }
        : null,
      reservation: res ? { requestId: res.r.id, number: res.r.number, name: displayPatientName(res.p), until: res.r.reservedUntil } : null,
    };
  });
}
export type BoardBed = Awaited<ReturnType<typeof bedBoardData>>[number];

export function boardSummary(board: BoardBed[]) {
  const counts = Object.fromEntries(BED_STATUSES.map((s) => [s.value, 0])) as Record<BedStatus, number>;
  for (const b of board) counts[b.status]++;
  const usable = board.filter((b) => b.status !== "retired" && b.status !== "blocked").length;
  const occupied = counts.occupied + counts.discharge_planned;
  return { counts, usable, occupancy: usable ? Math.round((occupied / usable) * 100) : 0 };
}

export function factsOf(b: BoardBed): BedFacts {
  return { wardType: b.wardType, genderRule: b.genderRule, ageGroup: b.ageGroup, careSetting: b.careSetting, features: b.features, isolationRoom: b.wardType === "isolation" || b.roomTier === "isolation" };
}

/** Vacant beds ranked for a request: no mismatch first, then the requested category. */
export async function bedOptions(tx: Tx, clinicId: string, requestId: string, today: string) {
  const [r] = await tx.select({ r: admissionRequests, p: patients }).from(admissionRequests).innerJoin(patients, eq(patients.id, admissionRequests.patientId)).where(eq(admissionRequests.id, requestId)).limit(1);
  if (!r) throw new AppError("Admission request not found.");
  const board = await bedBoardData(tx, clinicId, today);
  const facts = { sex: r.p.sex, age: ageOn(r.p, today), wardType: r.r.wardType, needs: (r.r.needs as string[]) ?? [], isolationType: r.r.isolationType };
  return board
    .filter((b) => b.status === "vacant_ready")
    .map((b) => {
      const mismatches = bedMismatches(factsOf(b), facts);
      return { ...b, mismatches, approval: approvalNeeded(mismatches) };
    })
    .sort((a, b) => a.mismatches.length - b.mismatches.length || Number(b.categoryId === r.r.categoryId) - Number(a.categoryId === r.r.categoryId) || a.code.localeCompare(b.code));
}

export async function reserveBed(
  tx: Tx,
  clinicId: string,
  requestId: string,
  input: { bedId: string; holdMinutes?: number | null; overrideReason?: string | null },
  actorId: string,
  today: string,
): Promise<{ reserved: true } | { reserved: false; approvalId: string; mismatches: Mismatch[] }> {
  const r = await requireRequest(tx, requestId);
  move(REQUEST_FLOW, r.status === "draft" ? "requested" : r.status, "bed_reserved", "request");
  const option = (await bedOptions(tx, clinicId, requestId, today)).find((b) => b.id === input.bedId);
  if (!option) throw new AppError("That bed is not vacant and ready.");
  const approved = await approvedFor(tx, "bed_mismatch", requestId);
  const approvedBed = approved && (approved.payload as { bedId?: string }).bedId === input.bedId;
  if (option.approval !== "none" && !approvedBed) {
    // Emergencies can be placed now with a reason; anything else waits for approval.
    if (r.admissionType === "emergency" && input.overrideReason) {
      await logEvent(tx, clinicId, actorId, { subjectType: "request", subjectId: requestId, kind: "request_mismatch_override", text: `Emergency placement despite: ${option.mismatches.map((m) => m.text).join("; ")} (${input.overrideReason})` });
    } else {
      if (!input.overrideReason) throw new AppError(`This bed does not suit the patient (${option.mismatches.map((m) => m.text).join("; ")}). Give a reason to ask for approval.`);
      const a = await requestApproval(
        tx,
        clinicId,
        { kind: "bed_mismatch", subjectType: "request", subjectId: requestId, title: `Bed ${option.code} for ${r.number}`, reason: `${option.mismatches.map((m) => m.text).join("; ")}. ${input.overrideReason}`, payload: { bedId: input.bedId, approval: option.approval, holdMinutes: input.holdMinutes ?? null }, href: `/inpatient/requests/${requestId}` },
        actorId,
      );
      if (a.applied) {
        await tx.update(admissionRequests).set({ mismatch: { bedId: input.bedId, items: option.mismatches } }).where(eq(admissionRequests.id, requestId));
        return { reserved: true };
      }
      await tx.update(admissionRequests).set({ mismatch: { bedId: input.bedId, items: option.mismatches, approvalId: a.id }, updatedAt: new Date() }).where(eq(admissionRequests.id, requestId));
      return { reserved: false, approvalId: a.id, mismatches: option.mismatches };
    }
  }
  await placeReservation(tx, clinicId, r, input.bedId, option.code, input.holdMinutes ?? null, option.mismatches, actorId);
  return { reserved: true };
}

async function placeReservation(tx: Tx, clinicId: string, r: typeof admissionRequests.$inferSelect, bedId: string, code: string, holdMinutes: number | null, mismatches: Mismatch[], actorId: string) {
  const cfg = await getHospitalSettings(tx, clinicId);
  const until = new Date(Date.now() + (holdMinutes ?? cfg.rules.reservationHoldMinutes) * 60_000);
  const details = await ensureBedDetails(tx, clinicId, bedId);
  if (details.status !== "vacant_ready") throw new AppError(`Bed ${code} is no longer vacant.`);
  await setBedStatus(tx, clinicId, bedId, "reserved", actorId, { reservedFor: r.id, reservedUntil: until, text: `Bed ${code} reserved for ${r.number}` });
  await tx
    .update(admissionRequests)
    .set({ status: "bed_reserved", bedId, reservedUntil: until, waitlisted: false, mismatch: mismatches.length ? { bedId, items: mismatches } : null, updatedAt: new Date() })
    .where(eq(admissionRequests.id, r.id));
  await logEvent(tx, clinicId, actorId, { subjectType: "request", subjectId: r.id, erVisitId: r.erVisitId, kind: "request_reserved", text: `Bed ${code} reserved until ${until.toISOString().slice(11, 16)} UTC` });
  await notify(tx, clinicId, { permission: "nursing:care", priority: r.priority === "routine" ? "normal" : "high", title: `Bed ${code} reserved for ${r.number}`, href: `/inpatient/requests/${r.id}` });
}

onApproved("bed_mismatch", async (tx, clinicId, approval, actorId) => {
  const payload = approval.payload as { bedId: string; holdMinutes?: number | null };
  const r = await requireRequest(tx, approval.subjectId);
  if (!["requested", "awaiting_bed"].includes(r.status)) return;
  const [bed] = await tx.select({ code: beds.code }).from(beds).where(eq(beds.id, payload.bedId)).limit(1);
  const details = await ensureBedDetails(tx, clinicId, payload.bedId);
  if (details.status !== "vacant_ready") return; // Taken meanwhile: the desk picks again.
  await placeReservation(tx, clinicId, r, payload.bedId, bed?.code ?? "", payload.holdMinutes ?? null, ((r.mismatch as { items?: Mismatch[] })?.items ?? []) as Mismatch[], actorId);
});

export async function waitlistRequest(tx: Tx, clinicId: string, id: string, actorId: string) {
  const r = await requireRequest(tx, id);
  if (r.status !== "awaiting_bed") move(REQUEST_FLOW, r.status, "awaiting_bed", "request");
  await tx.update(admissionRequests).set({ status: "awaiting_bed", waitlisted: true, updatedAt: new Date() }).where(eq(admissionRequests.id, id));
  await logEvent(tx, clinicId, actorId, { subjectType: "request", subjectId: id, kind: "request_waitlisted", text: "No suitable bed: on the waitlist" });
}

export async function releaseReservation(tx: Tx, clinicId: string, id: string, reason: string, actorId: string | null) {
  const r = await requireRequest(tx, id);
  if (r.status !== "bed_reserved" || !r.bedId) throw new AppError("No bed is reserved.");
  await setBedStatus(tx, clinicId, r.bedId, "vacant_ready", actorId, { reason });
  await tx.update(admissionRequests).set({ status: "awaiting_bed", bedId: null, reservedUntil: null, updatedAt: new Date() }).where(eq(admissionRequests.id, id));
  await logEvent(tx, clinicId, actorId, { subjectType: "request", subjectId: id, kind: "request_released", text: `Reservation released: ${reason}` });
}

/** Reservations past their hold time go back to the pool. */
export async function expireReservations(tx: Tx, clinicId: string) {
  const expired = await tx.select({ id: admissionRequests.id }).from(admissionRequests).where(and(eq(admissionRequests.status, "bed_reserved"), lt(admissionRequests.reservedUntil, new Date())));
  for (const e of expired) await releaseReservation(tx, clinicId, e.id, "Hold time expired", null);
}

export async function cancelRequest(tx: Tx, clinicId: string, id: string, input: { reason: string; noShow: boolean }, actorId: string) {
  const r = await requireRequest(tx, id);
  const to = input.noShow ? "no_show" : "cancelled";
  move(REQUEST_FLOW, r.status, to, "request");
  if (r.status === "bed_reserved" && r.bedId) await setBedStatus(tx, clinicId, r.bedId, "vacant_ready", actorId, { reason: `Request ${to.replace("_", " ")}` });
  await tx.update(admissionRequests).set({ status: to, cancelReason: input.reason, bedId: null, reservedUntil: null, updatedAt: new Date() }).where(eq(admissionRequests.id, id));
  const deposits = await tx.select({ amount: requestDeposits.amount }).from(requestDeposits).where(and(eq(requestDeposits.requestId, id), isNull(requestDeposits.paymentId)));
  const held = deposits.reduce((s, d) => s + toMinor(d.amount), 0);
  if (held > 0) await notify(tx, clinicId, { permission: "billing:manage", priority: "high", title: `Refund deposit ${fromMinor(held)} for cancelled request ${r.number}`, href: `/inpatient/requests/${id}` });
  await logEvent(tx, clinicId, actorId, { subjectType: "request", subjectId: id, kind: `request_${to}`, text: `${input.noShow ? "No show" : "Cancelled"}: ${input.reason}${held ? ` · deposit ${fromMinor(held)} to refund` : ""}` });
}

/** Refund of a deposit on a cancelled request (recorded as a negative-free note; the cash leaves the desk). */
export async function refundRequestDeposits(tx: Tx, clinicId: string, id: string, actorId: string) {
  const r = await requireRequest(tx, id);
  if (!["cancelled", "no_show"].includes(r.status)) throw new AppError("Only a cancelled request's deposit is refunded here.");
  const open = await tx.select().from(requestDeposits).where(and(eq(requestDeposits.requestId, id), isNull(requestDeposits.paymentId)));
  if (!open.length) throw new AppError("Nothing to refund.");
  const [done] = await tx.select({ id: hospitalEvents.id }).from(hospitalEvents).where(and(eq(hospitalEvents.subjectId, id), eq(hospitalEvents.kind, "request_deposit_refunded"))).limit(1);
  if (done) throw new AppError("This deposit has already been refunded.");
  const total = open.reduce((s, d) => s + toMinor(d.amount), 0);
  await logEvent(tx, clinicId, actorId, { subjectType: "request", subjectId: id, kind: "request_deposit_refunded", text: `Deposit refunded: ${fromMinor(total)} (${open.map((d) => d.receiptNumber).join(", ")})` });
  return fromMinor(total);
}

export async function listRequests(tx: Tx, statuses: string[]) {
  const rows = await tx
    .select({ r: admissionRequests, p: patients, doc: { firstName: users.firstName, lastName: users.lastName, title: users.title }, bedCode: beds.code })
    .from(admissionRequests)
    .innerJoin(patients, eq(patients.id, admissionRequests.patientId))
    .leftJoin(users, eq(users.id, admissionRequests.doctorId))
    .leftJoin(beds, eq(beds.id, admissionRequests.bedId))
    .where(inArray(admissionRequests.status, statuses))
    .orderBy(sql`case ${admissionRequests.priority} when 'immediate' then 0 when 'urgent' then 1 else 2 end`, asc(admissionRequests.createdAt))
    .limit(300);
  return rows.map((x) => ({ ...x.r, name: displayPatientName(x.p), mrn: x.p.mrn, doctorName: personName(x.doc), bedCode: x.bedCode }));
}

export async function getRequest(tx: Tx, id: string, today: string) {
  const [x] = await tx
    .select({ r: admissionRequests, p: patients, doc: { firstName: users.firstName, lastName: users.lastName, title: users.title }, bedCode: beds.code, payerName: payers.name })
    .from(admissionRequests)
    .innerJoin(patients, eq(patients.id, admissionRequests.patientId))
    .leftJoin(users, eq(users.id, admissionRequests.doctorId))
    .leftJoin(beds, eq(beds.id, admissionRequests.bedId))
    .leftJoin(payers, eq(payers.id, admissionRequests.payerId))
    .where(eq(admissionRequests.id, id))
    .limit(1);
  if (!x) return null;
  const deposits = await tx.select().from(requestDeposits).where(eq(requestDeposits.requestId, id)).orderBy(asc(requestDeposits.receivedAt));
  const [refund] = await tx.select({ id: hospitalEvents.id }).from(hospitalEvents).where(and(eq(hospitalEvents.subjectId, id), eq(hospitalEvents.kind, "request_deposit_refunded"))).limit(1);
  return {
    ...x.r,
    patient: x.p,
    name: displayPatientName(x.p),
    age: ageOn(x.p, today),
    doctorName: personName(x.doc),
    bedCode: x.bedCode,
    payerName: x.payerName,
    deposits,
    depositTotal: fromMinor(deposits.reduce((s, d) => s + toMinor(d.amount), 0)),
    depositRefunded: Boolean(refund),
  };
}

// ---------------------------------------------------------------------------
// Phase 3: admission and acceptance
// ---------------------------------------------------------------------------

export type AdmitFromRequestInput = {
  admittedAt: Date;
  backdateReason?: string | null;
  attendantName?: string | null;
  attendantPhone?: string | null;
  attendantRelation?: string | null;
  idProofType?: string | null;
  idProofNumber?: string | null;
  abha?: string | null;
  policyNumber?: string | null;
  preauthReference?: string | null;
  consents: string[];
  deferredConsents: string[];
  depositWaiverReason?: string | null;
};

export async function admitFromRequest(tx: Tx, clinicId: string, requestId: string, input: AdmitFromRequestInput, actorId: string, today: string, now = new Date()) {
  const r = await requireRequest(tx, requestId);
  move(REQUEST_FLOW, r.status, "admitted", "request");
  if (!r.bedId) throw new AppError("Reserve a bed first.");
  const modules = await clinicModules(tx, clinicId);
  if (now.getTime() - input.admittedAt.getTime() > 3_600_000 && !input.backdateReason) throw new AppError("The admission time is more than an hour ago; give the reason for back-dating.");
  const emergency = r.admissionType === "emergency";
  if (!emergency) {
    if (!input.consents.includes("general") && !input.deferredConsents.includes("general")) throw new AppError("Record the general consent.");
    if (!input.idProofType && !input.depositWaiverReason) throw new AppError("Record the ID proof.");
    const required = toMinor(((r.estimate as { deposit?: string } | null)?.deposit ?? "0") || "0");
    const paid = (await tx.select({ amount: requestDeposits.amount }).from(requestDeposits).where(eq(requestDeposits.requestId, requestId))).reduce((s, d) => s + toMinor(d.amount), 0);
    if (r.payerType === "self" && required > paid && !input.depositWaiverReason) throw new AppError(`The deposit of ${fromMinor(required)} is not paid (paid ${fromMinor(paid)}). Take it, or give a waiver reason.`);
  }
  const [bed] = await tx.select({ code: beds.code }).from(beds).where(eq(beds.id, r.bedId)).limit(1);
  const admission = await admitPatient(
    tx,
    clinicId,
    { patientId: r.patientId, doctorId: r.doctorId, bedId: r.bedId, reason: r.diagnosis ? `${r.reason}` : r.reason, admittedAt: input.admittedAt, attendantName: input.attendantName ?? undefined, attendantPhone: input.attendantPhone ?? undefined },
    actorId,
    today,
    now,
  );
  if (!admission) throw new AppError("The admission could not be saved.");
  const at = new Date().toISOString();
  const [er] = r.erVisitId ? await tx.select().from(erVisits).where(eq(erVisits.id, r.erVisitId)).limit(1) : [];
  await tx.insert(admissionDetails).values({
    admissionId: admission.id,
    clinicId,
    requestId,
    erVisitId: r.erVisitId,
    admissionType: r.admissionType,
    // Received on the ward from the bed board or the nursing station; with neither, on admission.
    stage: modules.has("hms_beds") || modules.has("hms_nursing") ? "awaiting_arrival" : "in_ward",
    speciality: r.speciality,
    diagnosis: r.diagnosis,
    icdCode: r.icdCode,
    isMlc: er?.isMlc ?? false,
    isolationType: r.isolationType,
    fallRisk: ((r.needs as string[]) ?? []).includes("fall_risk"),
    isCritical: er?.isCritical ?? r.priority === "immediate",
    payerType: r.payerType,
    payerId: r.payerId,
    policyNumber: input.policyNumber ?? null,
    preauthReference: input.preauthReference ?? null,
    idProofType: input.idProofType ?? null,
    idProofNumber: input.idProofNumber ?? null,
    abha: input.abha ?? null,
    attendantRelation: input.attendantRelation ?? null,
    attendantPass: input.attendantName ? `AP-${admission.number.split("/").pop()}` : null,
    consents: [...input.consents.map((type) => ({ type, status: "signed", at, by: actorId })), ...input.deferredConsents.filter((t) => !input.consents.includes(t)).map((type) => ({ type, status: "deferred", at, by: actorId }))],
    backdateReason: input.backdateReason ?? null,
  });
  // Deposits move to the bill as advances.
  const deposits = await tx.select().from(requestDeposits).where(and(eq(requestDeposits.requestId, requestId), isNull(requestDeposits.paymentId)));
  for (const d of deposits) {
    const pay = await recordAdmissionPayment(tx, clinicId, admission.id, { kind: "advance", amount: d.amount, method: d.method, reference: d.reference ?? undefined, note: `Deposit ${d.receiptNumber}`, idempotencyKey: `deposit:${d.id}` }, actorId, today, now);
    await tx.update(requestDeposits).set({ paymentId: pay.id }).where(eq(requestDeposits.id, d.id));
  }
  // ER charges follow the patient.
  if (r.erVisitId) {
    const charges = await tx.select().from(erCharges).where(and(eq(erCharges.erVisitId, r.erVisitId), isNull(erCharges.voidedAt), isNull(erCharges.admissionChargeId)));
    for (const c of charges) {
      await addCharge(tx, clinicId, admission.id, { kind: c.kind, description: `ER: ${c.description}`, quantity: c.quantity, unitAmount: c.unitAmount }, actorId);
      await tx.update(erCharges).set({ admissionChargeId: admission.id }).where(eq(erCharges.id, c.id));
    }
    await tx.update(erVisits).set({ status: "admitted", exitedAt: input.admittedAt, updatedAt: new Date() }).where(eq(erVisits.id, r.erVisitId));
  }
  await setBedStatus(tx, clinicId, r.bedId, "occupied", actorId, { text: `Bed ${bed?.code ?? ""} occupied: ${admission.number}` });
  await tx.update(admissionRequests).set({ status: "admitted", admissionId: admission.id, updatedAt: new Date() }).where(eq(admissionRequests.id, requestId));
  await logEvent(tx, clinicId, actorId, { subjectType: "admission", subjectId: admission.id, admissionId: admission.id, erVisitId: r.erVisitId, bedId: r.bedId, kind: "admitted", text: `Admitted ${admission.number} to bed ${bed?.code ?? ""}${input.backdateReason ? ` (back-dated: ${input.backdateReason})` : ""}` });
  await notify(tx, clinicId, { permission: "nursing:care", priority: emergency ? "high" : "normal", title: `Incoming patient: bed ${bed?.code ?? ""} (${admission.number})`, href: `/nursing` });
  return { ...admission, patientId: r.patientId };
}

/** Admit a known patient directly to a vacant bed (an emergency without a prior request). */
export async function ensureDetailsForAdmission(tx: Tx, clinicId: string, admissionId: string) {
  await tx.insert(admissionDetails).values({ admissionId, clinicId, stage: "in_ward" }).onConflictDoNothing();
}

/** Before a direct admission or bed change (no request or transfer order): the bed must not be held, blocked or uncleaned. */
export async function assertBedUsable(tx: Tx, clinicId: string, bedId: string) {
  await expireReservations(tx, clinicId);
  await releaseUncleanedBeds(tx, clinicId);
  const d = await ensureBedDetails(tx, clinicId, bedId);
  if (d.status === "reserved") throw new AppError("That bed is reserved for another patient.");
  if (d.status === "blocked" || d.status === "retired") throw new AppError("That bed is blocked.");
  if (d.status === "cleaning") throw new AppError("That bed is still being cleaned.");
}

export async function acceptPatient(
  tx: Tx,
  clinicId: string,
  admissionId: string,
  input: { belongings?: string | null; lines?: string | null; fallRisk: boolean; pressureRisk: boolean; isolationConfirmed: boolean; handoverFrom?: string | null; note?: string | null },
  actorId: string,
) {
  await ensureDetailsForAdmission(tx, clinicId, admissionId);
  const [d] = await tx.select().from(admissionDetails).where(eq(admissionDetails.admissionId, admissionId)).for("update").limit(1);
  if (d.stage !== "awaiting_arrival") throw new AppError("The patient has already been accepted on the ward.");
  if (d.isolationType && !input.isolationConfirmed) throw new AppError(`Confirm the ${d.isolationType} isolation precautions are in place.`);
  move(STAGE_FLOW, d.stage, "in_ward", "admission");
  await tx
    .update(admissionDetails)
    .set({ stage: "in_ward", acceptedAt: new Date(), acceptedBy: actorId, fallRisk: input.fallRisk || d.fallRisk, arrival: { ...input, at: new Date().toISOString() }, updatedAt: new Date() })
    .where(eq(admissionDetails.admissionId, admissionId));
  await logEvent(tx, clinicId, actorId, { subjectType: "admission", subjectId: admissionId, admissionId, kind: "accepted", text: `Received on the ward${input.handoverFrom ? ` from ${input.handoverFrom}` : ""}${input.fallRisk ? " · FALL RISK" : ""}${input.pressureRisk ? " · pressure risk" : ""}` });
}

export async function incomingPatients(tx: Tx) {
  const rows = await tx
    .select({ d: admissionDetails, a: admissions, p: patients, bedCode: beds.code })
    .from(admissionDetails)
    .innerJoin(admissions, eq(admissions.id, admissionDetails.admissionId))
    .innerJoin(patients, eq(patients.id, admissions.patientId))
    .leftJoin(bedStays, and(eq(bedStays.admissionId, admissions.id), isNull(bedStays.endedAt)))
    .leftJoin(beds, eq(beds.id, bedStays.bedId))
    .where(and(eq(admissionDetails.stage, "awaiting_arrival"), eq(admissions.status, "admitted")))
    .orderBy(asc(admissions.admittedAt));
  return rows.map((x) => ({ admissionId: x.a.id, number: x.a.number, name: displayPatientName(x.p), mrn: x.p.mrn, bedCode: x.bedCode, admittedAt: x.a.admittedAt, type: x.d.admissionType, isolation: x.d.isolationType, critical: x.d.isCritical, erVisitId: x.d.erVisitId }));
}

/** Manual bed status: block for maintenance or release back to use. */
export async function changeBedStatus(tx: Tx, clinicId: string, bedId: string, input: { status: "blocked" | "vacant_ready"; reason?: string | null }, actorId: string) {
  const d = await ensureBedDetails(tx, clinicId, bedId);
  const [stay] = await tx.select({ id: bedStays.id }).from(bedStays).where(and(eq(bedStays.bedId, bedId), isNull(bedStays.endedAt))).limit(1);
  if (stay) throw new AppError("The bed is occupied.");
  if (d.status === "reserved") throw new AppError("The bed is reserved; release the reservation first.");
  if (d.status === "retired") throw new AppError("The bed is retired.");
  if (input.status === "blocked" && !input.reason) throw new AppError("Give the reason for blocking the bed.");
  if (input.status === "vacant_ready" && d.status === "cleaning") throw new AppError("Cleaning must be verified by housekeeping first.");
  await setBedStatus(tx, clinicId, bedId, input.status, actorId, { reason: input.reason ?? null });
}

export async function wardOptions(tx: Tx) {
  return tx.select({ id: hospitalLocations.id, name: hospitalLocations.name, wardType: hospitalLocations.wardType }).from(hospitalLocations).where(and(eq(hospitalLocations.kind, "ward"), eq(hospitalLocations.isActive, true), ne(hospitalLocations.name, ""))).orderBy(asc(hospitalLocations.name));
}

export async function patientRequests(tx: Tx, patientId: string) {
  return tx.select().from(admissionRequests).where(eq(admissionRequests.patientId, patientId)).orderBy(desc(admissionRequests.createdAt)).limit(20);
}
