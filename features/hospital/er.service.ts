import "server-only";

// Phase 1: the emergency department. Treatment starts before registration is
// complete: nothing here waits for a deposit, payer or ID.
import { and, asc, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import type { Tx } from "@/lib/db";
import { allergies, emergencyCodeEvents, erCharges, erVisits, patients, users } from "@/lib/db/schema";
import { AppError } from "@/lib/errors";
import { ageOn, displayPatientName } from "@/features/patients/patient-rules";
import { nextCounter, nextMrn } from "@/features/patients/patients.service";
import { fromMinor, toMinor } from "@/lib/money";
import { getHospitalSettings, hospitalNumber, logEvent, notify, patchHospitalSettings, personName } from "./common.service";
import { assertTransition, ER_FLOW, erTab, retriageDue, TransitionError, triageChangeNeedsReason } from "./hospital-rules";
import { recordVitals, type VitalsSave } from "./chart.service";
import { clinicModules } from "@/features/auth/clinic-modules.service";
import { createAdmissionRequest } from "./requests.service";
import { ER_OPEN_STATUSES, labelOf, SEXES } from "./lists";

function move(from: string, to: string) {
  try {
    assertTransition(ER_FLOW, from, to, "ER visit");
  } catch (e) {
    if (e instanceof TransitionError) throw new AppError(e.message);
    throw e;
  }
}

async function requireVisit(tx: Tx, id: string) {
  const [v] = await tx.select().from(erVisits).where(eq(erVisits.id, id)).for("update").limit(1);
  if (!v) throw new AppError("ER visit not found.");
  return v;
}

async function requireOpenVisit(tx: Tx, id: string) {
  const v = await requireVisit(tx, id);
  if (!ER_OPEN_STATUSES.includes(v.status)) throw new AppError("This ER visit is complete.");
  return v;
}

// ---------------------------------------------------------------------------
// Arrival
// ---------------------------------------------------------------------------

export type ArrivalInput = {
  patientId?: string | null;
  name?: string | null;
  unknown: boolean;
  approxAge?: number | null;
  sex: "female" | "male" | "other" | "unknown";
  arrivalMode: string;
  broughtBy?: string | null;
  arrivedAt: Date;
};

/**
 * Registers an arrival. A known patient is linked; anyone else gets a
 * placeholder record (completed later), so orders and charges have a home.
 */
export async function registerArrival(tx: Tx, clinicId: string, input: ArrivalInput, actorId: string, today: string) {
  const cfg = await getHospitalSettings(tx, clinicId);
  const number = await hospitalNumber(tx, clinicId, "er", today);
  let patientId = input.patientId ?? null;
  let tempName = input.name?.trim() || null;
  const mci = cfg.massCasualtySince ? `MCI-${String(await nextCounter(tx, clinicId, `mci:${cfg.massCasualtySince.toISOString()}`)).padStart(3, "0")}` : null;
  if (!patientId) {
    if (!tempName && !input.unknown) throw new AppError("Enter the name, or choose Unknown patient.");
    if (input.unknown || !tempName) tempName = `Unknown ${labelOf(SEXES, input.sex).toLowerCase()}${input.approxAge ? ` ~${input.approxAge}y` : ""} (${mci ?? number})`;
    const mrn = await nextMrn(tx, clinicId);
    const [p] = await tx
      .insert(patients)
      .values({ clinicId, mrn, isPlaceholder: true, emergencyLabel: tempName, sex: input.sex, statedAgeYears: input.approxAge ?? null, statedAgeOn: input.approxAge != null ? today : null, createdBy: actorId })
      .returning({ id: patients.id });
    patientId = p.id;
  }
  const [v] = await tx
    .insert(erVisits)
    .values({
      clinicId,
      number,
      patientId,
      tempName,
      isUnknown: input.unknown,
      approxAge: input.approxAge ?? null,
      sex: input.sex,
      arrivalMode: input.arrivalMode,
      broughtBy: input.broughtBy ?? null,
      arrivedAt: input.arrivedAt,
      massCasualtyTag: mci,
      createdBy: actorId,
    })
    .returning({ id: erVisits.id });
  await logEvent(tx, clinicId, actorId, { subjectType: "er", subjectId: v.id, kind: "er_arrived", text: `Arrived by ${input.arrivalMode.replaceAll("_", " ")}${input.broughtBy ? `, brought by ${input.broughtBy}` : ""}${mci ? ` · tag ${mci}` : ""}` });
  return { id: v.id, number, patientId };
}

// ---------------------------------------------------------------------------
// Triage, bay, assessment, observation
// ---------------------------------------------------------------------------

export type TriageInput = {
  complaint: string;
  level: number;
  reason?: string | null;
  pain?: number | null;
  consciousness?: string | null;
  allergies?: string | null;
  pregnancy?: string | null;
  infectionScreen?: string | null;
  vitals: VitalsSave | null;
  sendToResus: boolean;
};

export async function saveTriage(tx: Tx, clinicId: string, id: string, input: TriageInput, actorId: string, now = new Date()) {
  const v = await requireOpenVisit(tx, id);
  if (triageChangeNeedsReason(v.triageLevel, input.level) && !input.reason) throw new AppError("Lowering the priority needs a reason.");
  const cfg = await getHospitalSettings(tx, clinicId);
  if (input.vitals) await recordVitals(tx, clinicId, { erVisitId: id }, { ...input.vitals, consciousness: input.consciousness ?? input.vitals.consciousness, pain: input.pain ?? input.vitals.pain, confirmAbnormal: true }, cfg.clinical.alertLimits, actorId);
  const next = input.sendToResus ? "in_bay" : v.status === "arrived" ? "triaged" : v.status;
  move(v.status, next);
  await tx
    .update(erVisits)
    .set({
      complaint: input.complaint,
      triageLevel: input.level,
      triage: { pain: input.pain ?? null, consciousness: input.consciousness ?? null, allergies: input.allergies ?? null, pregnancy: input.pregnancy ?? null, infectionScreen: input.infectionScreen ?? null, reason: input.reason ?? null },
      triagedAt: now,
      triagedBy: actorId,
      retriageDueAt: retriageDue(input.level, now, cfg.triage),
      status: next,
      isCritical: input.level === 1 || v.isCritical,
      isolation: input.infectionScreen === "positive" || v.isolation,
      ...(input.sendToResus ? { zone: "resuscitation" } : {}),
      updatedAt: new Date(),
    })
    .where(eq(erVisits.id, id));
  const name = cfg.triage.find((l) => l.level === input.level)?.name ?? String(input.level);
  await logEvent(tx, clinicId, actorId, { subjectType: "er", subjectId: id, kind: v.triageLevel ? "er_retriaged" : "er_triaged", text: `${v.triageLevel ? "Re-triaged" : "Triaged"} level ${input.level} (${name})${input.reason ? `: ${input.reason}` : ""}${input.sendToResus ? " · sent to resuscitation" : ""}` });
  if (input.level <= 2) await notify(tx, clinicId, { permission: "er:treat", priority: input.level === 1 ? "critical" : "high", title: `ER level ${input.level} patient: ${v.number}`, href: `/emergency/${id}` });
  return { patientId: v.patientId };
}

export async function assignBay(tx: Tx, clinicId: string, id: string, input: { zone: string; bay: string; doctorId?: string | null; nurseId?: string | null }, actorId: string) {
  const v = await requireOpenVisit(tx, id);
  const next = ["arrived", "triaged"].includes(v.status) ? "in_bay" : v.status;
  move(v.status, next);
  await tx
    .update(erVisits)
    .set({ zone: input.zone, bay: input.bay, doctorId: input.doctorId ?? v.doctorId, nurseId: input.nurseId ?? v.nurseId, status: next, updatedAt: new Date() })
    .where(eq(erVisits.id, id));
  await logEvent(tx, clinicId, actorId, { subjectType: "er", subjectId: id, kind: "er_bay", text: `Zone ${input.zone.replaceAll("_", " ")}, bay ${input.bay}` });
  if (input.doctorId && input.doctorId !== v.doctorId) await notify(tx, clinicId, { userId: input.doctorId, priority: "high", title: `ER patient assigned to you: ${v.number}`, href: `/emergency/${id}` });
  return { patientId: v.patientId };
}

export async function saveAssessment(tx: Tx, clinicId: string, id: string, input: { history: string; examination: string; diagnosis: string; sign: boolean }, actorId: string) {
  const v = await requireOpenVisit(tx, id);
  if (v.assessment && (v.assessment as { signed?: boolean }).signed) throw new AppError("The assessment is signed. Add a note instead.");
  const next = ["arrived", "triaged", "in_bay"].includes(v.status) ? "under_treatment" : v.status;
  move(v.status, next);
  await tx
    .update(erVisits)
    .set({ assessment: { ...input, signed: input.sign, by: actorId }, assessedAt: v.assessedAt ?? new Date(), doctorId: v.doctorId ?? actorId, status: next, updatedAt: new Date() })
    .where(eq(erVisits.id, id));
  await logEvent(tx, clinicId, actorId, { subjectType: "er", subjectId: id, kind: input.sign ? "er_assessment_signed" : "er_assessment", text: input.sign ? `Assessment signed: ${input.diagnosis}` : "Assessment started" });
  return { patientId: v.patientId };
}

export async function moveToObservation(tx: Tx, clinicId: string, id: string, input: { reason: string; reviewAt: Date }, actorId: string) {
  const v = await requireOpenVisit(tx, id);
  move(v.status, "observation");
  await tx.update(erVisits).set({ status: "observation", zone: "observation", observation: { reason: input.reason, reviewAt: input.reviewAt.toISOString() }, updatedAt: new Date() }).where(eq(erVisits.id, id));
  await logEvent(tx, clinicId, actorId, { subjectType: "er", subjectId: id, kind: "er_observation", text: `Moved to observation: ${input.reason}` });
  return { patientId: v.patientId };
}

export async function setFlags(tx: Tx, clinicId: string, id: string, input: { isolation: boolean; critical: boolean }, actorId: string) {
  const v = await requireVisit(tx, id);
  await tx.update(erVisits).set({ isolation: input.isolation, isCritical: input.critical, updatedAt: new Date() }).where(eq(erVisits.id, id));
  await logEvent(tx, clinicId, actorId, { subjectType: "er", subjectId: id, kind: "er_flags", text: `Flags: ${[input.isolation && "ISOLATION", input.critical && "CRITICAL"].filter(Boolean).join(", ") || "none"}` });
  return { patientId: v.patientId };
}

export async function markMlc(tx: Tx, clinicId: string, id: string, input: { caseType: string; mlcNumber?: string | null; policeStation?: string | null; intimatedAt?: Date | null; officer?: string | null }, actorId: string) {
  const v = await requireVisit(tx, id);
  await tx
    .update(erVisits)
    .set({ isMlc: true, mlc: { ...input, intimatedAt: input.intimatedAt?.toISOString() ?? null }, updatedAt: new Date() })
    .where(eq(erVisits.id, id));
  await logEvent(tx, clinicId, actorId, { subjectType: "er", subjectId: id, kind: "er_mlc", text: `Marked MLC (${input.caseType.replaceAll("_", " ")})${input.mlcNumber ? ` no. ${input.mlcNumber}` : ""}${input.intimatedAt ? `, police intimated` : ""}` });
  return { patientId: v.patientId };
}

/** Link the visit to an existing patient record (the placeholder stays, unused). */
export async function linkPatient(tx: Tx, clinicId: string, id: string, mrn: string, actorId: string) {
  const v = await requireVisit(tx, id);
  const [p] = await tx.select().from(patients).where(sql`upper(${patients.mrn}) = ${mrn.trim().toUpperCase()}`).limit(1);
  if (!p) throw new AppError("No patient has that record number.");
  if (p.id === v.patientId) throw new AppError("The visit is already on this record.");
  const patientId = p.id;
  await tx.update(erVisits).set({ patientId, isUnknown: false, tempName: displayPatientName(p), updatedAt: new Date() }).where(eq(erVisits.id, id));
  await logEvent(tx, clinicId, actorId, { subjectType: "er", subjectId: id, kind: "er_linked", text: `Linked to patient record ${p.mrn}` });
  return { patientId, previous: v.patientId };
}

// ---------------------------------------------------------------------------
// Disposition and exit
// ---------------------------------------------------------------------------

export type DispositionInput = {
  decision: "admit" | "discharge" | "refer" | "ot" | "observe" | "lama" | "lwbs" | "death";
  diagnosis: string;
  condition?: string | null;
  instructions?: string | null;
  wardType?: string | null;
  priority?: string | null;
  isolationType?: string | null;
  speciality?: string | null;
  referTo?: string | null;
  deathAt?: Date | null;
  lamaFormSigned?: boolean;
};

export async function decideDisposition(tx: Tx, clinicId: string, id: string, input: DispositionInput, actorId: string, today: string) {
  const v = await requireOpenVisit(tx, id);
  if (input.decision === "observe") {
    await moveToObservation(tx, clinicId, id, { reason: input.instructions ?? input.diagnosis, reviewAt: new Date(Date.now() + 4 * 3_600_000) }, actorId);
    return { patientId: v.patientId, requestId: null };
  }
  if (input.decision === "lama" && !input.lamaFormSigned) throw new AppError("LAMA needs the signed form.");
  if (input.decision === "admit" && !(await clinicModules(tx, clinicId)).has("hms_requests")) throw new AppError("Admission requests are not in this clinic's plan. Complete the ER visit, then admit from Inpatients.");
  if (input.decision === "admit" && !input.wardType) throw new AppError("Pick the ward type for admission.");
  if (input.decision === "refer" && !input.referTo) throw new AppError("Enter the receiving hospital.");
  move(v.status, "disposition_decided");
  await tx
    .update(erVisits)
    .set({ status: "disposition_decided", disposition: input.decision, dispositionDetails: { ...input, deathAt: input.deathAt?.toISOString() ?? null }, decidedAt: new Date(), decidedBy: actorId, updatedAt: new Date() })
    .where(eq(erVisits.id, id));
  let requestId: string | null = null;
  if (input.decision === "admit") {
    const doctorId = v.doctorId ?? actorId;
    const req = await createAdmissionRequest(
      tx,
      clinicId,
      {
        patientId: v.patientId!,
        erVisitId: id,
        admissionType: "emergency",
        reason: v.complaint ? `${v.complaint.replaceAll("_", " ")}: ${input.diagnosis}` : input.diagnosis,
        diagnosis: input.diagnosis,
        doctorId,
        speciality: input.speciality ?? "general_medicine",
        wardType: input.wardType!,
        priority: (input.priority as "immediate" | "urgent" | "routine") ?? "urgent",
        needs: input.isolationType ? ["isolation"] : [],
        isolationType: input.isolationType ?? null,
        payerType: "self",
        submit: true,
      },
      actorId,
      today,
    );
    requestId = req.id;
    await tx.update(erVisits).set({ admissionRequestId: req.id }).where(eq(erVisits.id, id));
    await notify(tx, clinicId, { permission: "bed:manage", priority: "high", title: `ER admission waiting for a bed: ${v.number}`, href: `/inpatient/requests/${req.id}` });
  }
  // LWBS, LAMA and death end the visit straight away.
  if (input.decision === "lwbs" || input.decision === "lama" || input.decision === "death") {
    const status = input.decision === "death" ? "deceased" : input.decision;
    await tx.update(erVisits).set({ status, exitedAt: input.deathAt ?? new Date(), updatedAt: new Date() }).where(eq(erVisits.id, id));
  }
  await logEvent(tx, clinicId, actorId, { subjectType: "er", subjectId: id, kind: "er_disposition", text: `Disposition: ${input.decision}${input.diagnosis ? ` · ${input.diagnosis}` : ""}${input.referTo ? ` → ${input.referTo}` : ""}` });
  return { patientId: v.patientId, requestId };
}

/** Left without being seen: from the waiting area, before a doctor. */
export async function markLwbs(tx: Tx, clinicId: string, id: string, actorId: string) {
  const v = await requireOpenVisit(tx, id);
  if (v.assessedAt) throw new AppError("The patient has been seen; use disposition LAMA instead.");
  move(v.status, "lwbs");
  await tx.update(erVisits).set({ status: "lwbs", disposition: "lwbs", exitedAt: new Date(), updatedAt: new Date() }).where(eq(erVisits.id, id));
  await logEvent(tx, clinicId, actorId, { subjectType: "er", subjectId: id, kind: "er_lwbs", text: "Left without being seen" });
  return { patientId: v.patientId };
}

const EXIT_STATUS: Record<string, string> = { discharge: "discharged", refer: "referred", ot: "to_ot" };

export async function completeExit(tx: Tx, clinicId: string, id: string, input: { exitAt: Date; escort?: string | null; belongings?: string | null }, actorId: string) {
  const v = await requireVisit(tx, id);
  if (v.status !== "disposition_decided") throw new AppError("Decide the disposition first.");
  if (v.disposition === "admit") throw new AppError("An admitted patient leaves the ER when the ward accepts them (Handover to ward).");
  const status = EXIT_STATUS[v.disposition ?? ""];
  if (!status) throw new AppError("Nothing to complete.");
  move(v.status, status);
  await tx.update(erVisits).set({ status, exitedAt: input.exitAt, exitDetails: { escort: input.escort ?? null, belongings: input.belongings ?? null }, updatedAt: new Date() }).where(eq(erVisits.id, id));
  await logEvent(tx, clinicId, actorId, { subjectType: "er", subjectId: id, kind: "er_exit", text: `ER visit complete: ${status.replaceAll("_", " ")}` });
  return { patientId: v.patientId };
}

// ---------------------------------------------------------------------------
// ER charges
// ---------------------------------------------------------------------------

export async function addErCharge(tx: Tx, clinicId: string, id: string, input: { kind: string; description: string; quantity: number; unitAmount: string }, actorId: string) {
  const v = await requireVisit(tx, id);
  if (["discharged", "referred", "to_ot", "deceased", "lama", "lwbs", "admitted"].includes(v.status)) throw new AppError("This ER visit is closed for charges.");
  const amount = fromMinor(toMinor(input.unitAmount) * input.quantity);
  await tx.insert(erCharges).values({ clinicId, erVisitId: id, ...input, amount, createdBy: actorId });
  return { patientId: v.patientId };
}

export async function voidErCharge(tx: Tx, chargeId: string, reason: string) {
  const [row] = await tx.update(erCharges).set({ voidedAt: new Date(), voidReason: reason }).where(and(eq(erCharges.id, chargeId), isNull(erCharges.voidedAt), isNull(erCharges.admissionChargeId))).returning({ id: erCharges.id });
  if (!row) throw new AppError("This charge cannot be struck out (already struck out or moved to the admission).");
}

// ---------------------------------------------------------------------------
// The board
// ---------------------------------------------------------------------------

export async function erBoard(tx: Tx, clinicId: string, today: string, opts: { includeLeftToday?: boolean } = {}, now = new Date()) {
  const cfg = await getHospitalSettings(tx, clinicId);
  const rows = await tx
    .select({ v: erVisits, p: patients })
    .from(erVisits)
    .leftJoin(patients, eq(patients.id, erVisits.patientId))
    .where(
      opts.includeLeftToday
        ? sql`(${erVisits.status} IN ('arrived','triaged','in_bay','under_treatment','observation','disposition_decided') OR ${erVisits.exitedAt} >= now() - interval '24 hours' OR (${erVisits.status} = 'admitted' AND ${erVisits.updatedAt} >= now() - interval '24 hours'))`
        : inArray(erVisits.status, ER_OPEN_STATUSES),
    )
    .orderBy(asc(erVisits.triageLevel), asc(erVisits.arrivedAt))
    .limit(300);
  const staffIds = [...new Set(rows.flatMap((r) => [r.v.doctorId, r.v.nurseId]).filter(Boolean) as string[])];
  const staff = staffIds.length ? await tx.select({ id: users.id, firstName: users.firstName, lastName: users.lastName, title: users.title }).from(users).where(inArray(users.id, staffIds)) : [];
  const staffById = new Map(staff.map((s) => [s.id, personName(s)]));
  const patientIds = rows.map((r) => r.v.patientId).filter(Boolean) as string[];
  const allergic = patientIds.length ? await tx.selectDistinct({ patientId: allergies.patientId }).from(allergies).where(and(inArray(allergies.patientId, patientIds), eq(allergies.status, "active"))) : [];
  const allergySet = new Set(allergic.map((a) => a.patientId));
  return rows.map(({ v, p }) => {
    const level = cfg.triage.find((l) => l.level === v.triageLevel);
    return {
      ...v,
      name: p && !p.isPlaceholder ? displayPatientName(p) : (v.tempName ?? "Unknown"),
      mrn: p?.mrn ?? null,
      age: p ? (ageOn(p, today) ?? v.approxAge) : v.approxAge,
      levelName: level?.name ?? null,
      levelColour: level?.colour ?? "#a1a1aa",
      waitingMinutes: Math.max(0, Math.round(((v.exitedAt ?? now).getTime() - v.arrivedAt.getTime()) / 60_000)),
      retriageDue: !!(v.retriageDueAt && v.retriageDueAt.getTime() < now.getTime() && ER_OPEN_STATUSES.includes(v.status)),
      doctorName: v.doctorId ? (staffById.get(v.doctorId) ?? null) : null,
      nurseName: v.nurseId ? (staffById.get(v.nurseId) ?? null) : null,
      allergy: v.patientId ? allergySet.has(v.patientId) : false,
      tab: erTab(v),
    };
  });
}
export type ErCard = Awaited<ReturnType<typeof erBoard>>[number];

export async function getErVisit(tx: Tx, id: string, today: string) {
  const [row] = await tx.select({ v: erVisits, p: patients }).from(erVisits).leftJoin(patients, eq(patients.id, erVisits.patientId)).where(eq(erVisits.id, id)).limit(1);
  if (!row) return null;
  const charges = await tx.select().from(erCharges).where(eq(erCharges.erVisitId, id)).orderBy(asc(erCharges.createdAt));
  const staffIds = [row.v.doctorId, row.v.nurseId, row.v.triagedBy, row.v.createdBy].filter(Boolean) as string[];
  const staff = await tx.select({ id: users.id, firstName: users.firstName, lastName: users.lastName, title: users.title }).from(users).where(inArray(users.id, staffIds));
  const name = (uid: string | null) => (uid ? personName(staff.find((s) => s.id === uid)) : null);
  const allergyList = row.v.patientId ? await tx.select({ substance: allergies.substance, severity: allergies.severity }).from(allergies).where(and(eq(allergies.patientId, row.v.patientId), eq(allergies.status, "active"))) : [];
  return {
    ...row.v,
    patient: row.p,
    name: row.p && !row.p.isPlaceholder ? displayPatientName(row.p) : (row.v.tempName ?? "Unknown"),
    age: row.p ? (ageOn(row.p, today) ?? row.v.approxAge) : row.v.approxAge,
    doctorName: name(row.v.doctorId),
    nurseName: name(row.v.nurseId),
    charges,
    chargesTotal: fromMinor(charges.filter((c) => !c.voidedAt).reduce((s, c) => s + toMinor(c.amount), 0)),
    allergies: allergyList,
  };
}

export async function erHistory(tx: Tx, limit = 200) {
  const rows = await tx.select({ v: erVisits, p: patients }).from(erVisits).leftJoin(patients, eq(patients.id, erVisits.patientId)).orderBy(desc(erVisits.arrivedAt)).limit(limit);
  return rows.map(({ v, p }) => ({ ...v, name: p && !p.isPlaceholder ? displayPatientName(p) : (v.tempName ?? "Unknown"), mrn: p?.mrn ?? null }));
}

// ---------------------------------------------------------------------------
// Mass casualty and emergency codes
// ---------------------------------------------------------------------------

export async function setMassCasualty(tx: Tx, clinicId: string, active: boolean, actorId: string) {
  const cfg = await getHospitalSettings(tx, clinicId);
  if (active === !!cfg.massCasualtySince) throw new AppError(active ? "Mass casualty mode is already active." : "Mass casualty mode is not active.");
  let incomplete: { number: string; tag: string | null }[] = [];
  if (!active && cfg.massCasualtySince) {
    incomplete = (
      await tx
        .select({ number: erVisits.number, tag: erVisits.massCasualtyTag, isUnknown: erVisits.isUnknown, triageLevel: erVisits.triageLevel })
        .from(erVisits)
        .where(and(sql`${erVisits.massCasualtyTag} IS NOT NULL`, sql`${erVisits.arrivedAt} >= ${cfg.massCasualtySince}`))
    )
      .filter((r) => r.isUnknown || r.triageLevel === null)
      .map((r) => ({ number: r.number, tag: r.tag }));
  }
  await patchHospitalSettings(tx, clinicId, { massCasualtySince: active ? new Date() : null }, actorId);
  await notify(tx, clinicId, { permission: "er:read", priority: "critical", title: active ? "Mass casualty mode ACTIVATED" : "Mass casualty mode stood down", href: "/emergency" });
  return { incomplete };
}

export async function raiseCode(tx: Tx, clinicId: string, input: { codeKey: string; location: string; erVisitId?: string | null; admissionId?: string | null }, actorId: string) {
  const cfg = await getHospitalSettings(tx, clinicId);
  const code = cfg.codes.find((c) => c.key === input.codeKey);
  if (!code) throw new AppError("Choose a code.");
  const [row] = await tx
    .insert(emergencyCodeEvents)
    .values({ clinicId, codeKey: code.key, codeName: code.name, location: input.location, raisedBy: actorId, erVisitId: input.erVisitId ?? null, admissionId: input.admissionId ?? null })
    .returning({ id: emergencyCodeEvents.id });
  const responders = code.responders ?? [];
  // The first responder is paged; silence escalates down the list.
  if (responders[0]) await notify(tx, clinicId, { userId: responders[0], priority: "critical", title: `${code.name} at ${input.location}`, href: `/emergency/codes/${row.id}` });
  await notify(tx, clinicId, { permission: "er:treat", priority: "critical", title: `${code.name} at ${input.location}`, href: `/emergency/codes/${row.id}` });
  await notify(tx, clinicId, { permission: "nursing:care", priority: "critical", title: `${code.name} at ${input.location}`, href: `/emergency/codes/${row.id}` });
  await logEvent(tx, clinicId, actorId, { subjectType: "code", subjectId: row.id, erVisitId: input.erVisitId, admissionId: input.admissionId, kind: "code_raised", text: `${code.name} raised at ${input.location}` });
  return { id: row.id, name: code.name };
}

export async function respondToCode(tx: Tx, clinicId: string, id: string, state: "acknowledged" | "on_the_way", actor: { id: string; name: string }) {
  const [ev] = await tx.select().from(emergencyCodeEvents).where(eq(emergencyCodeEvents.id, id)).for("update").limit(1);
  if (!ev) throw new AppError("Code not found.");
  if (ev.status === "closed" || ev.status === "false_alarm") throw new AppError("This code is closed.");
  const responses = [...((ev.responses as { userId: string; name: string; state: string; at: string }[]) ?? []).filter((r) => r.userId !== actor.id), { userId: actor.id, name: actor.name, state, at: new Date().toISOString() }];
  await tx.update(emergencyCodeEvents).set({ responses, status: "acknowledged" }).where(eq(emergencyCodeEvents.id, id));
  await logEvent(tx, clinicId, actor.id, { subjectType: "code", subjectId: id, kind: "code_response", text: `${actor.name}: ${state.replaceAll("_", " ")}` });
}

/** Responders who have not answered within two minutes: page the next one on the list. */
export async function escalateCodes(tx: Tx, clinicId: string) {
  const cfg = await getHospitalSettings(tx, clinicId);
  const open = await tx.select().from(emergencyCodeEvents).where(and(eq(emergencyCodeEvents.status, "raised"), sql`${emergencyCodeEvents.raisedAt} < now() - interval '2 minutes'`));
  for (const ev of open) {
    const code = cfg.codes.find((c) => c.key === ev.codeKey);
    const step = Math.floor((Date.now() - ev.raisedAt.getTime()) / 120_000);
    const next = code?.responders?.[step];
    if (next) await notify(tx, clinicId, { userId: next, priority: "critical", title: `ESCALATED: ${ev.codeName} at ${ev.location}`, href: `/emergency/codes/${ev.id}` });
  }
}

export async function closeCode(tx: Tx, clinicId: string, id: string, input: { falseAlarm: boolean; reason?: string | null; actions?: string | null }, actorId: string) {
  const [ev] = await tx.select().from(emergencyCodeEvents).where(eq(emergencyCodeEvents.id, id)).for("update").limit(1);
  if (!ev) throw new AppError("Code not found.");
  if (ev.status === "closed" || ev.status === "false_alarm") throw new AppError("This code is already closed.");
  if (input.falseAlarm && !input.reason) throw new AppError("A false alarm needs a reason.");
  await tx
    .update(emergencyCodeEvents)
    .set({ status: input.falseAlarm ? "false_alarm" : "closed", closeReason: input.reason ?? null, actions: input.actions ?? ev.actions, closedBy: actorId, closedAt: new Date() })
    .where(eq(emergencyCodeEvents.id, id));
  await logEvent(tx, clinicId, actorId, { subjectType: "code", subjectId: id, erVisitId: ev.erVisitId, admissionId: ev.admissionId, kind: "code_closed", text: input.falseAlarm ? `${ev.codeName}: false alarm (${input.reason})` : `${ev.codeName} closed` });
  return ev;
}

export async function listCodes(tx: Tx, openOnly = false) {
  return tx
    .select()
    .from(emergencyCodeEvents)
    .where(openOnly ? inArray(emergencyCodeEvents.status, ["raised", "acknowledged"]) : undefined)
    .orderBy(desc(emergencyCodeEvents.raisedAt))
    .limit(100);
}

export async function getCode(tx: Tx, id: string) {
  const [ev] = await tx.select().from(emergencyCodeEvents).where(eq(emergencyCodeEvents.id, id)).limit(1);
  return ev ?? null;
}
