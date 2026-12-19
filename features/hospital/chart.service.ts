import "server-only";

// The patient chart shared by the ER and the ward (phases 1, 4 and 5): vitals
// and alerts, intake/output, notes, orders and the medication record, care
// plan and ICU entries. A row belongs to an ER visit, an admission or both.
import { and, asc, desc, eq, inArray, isNull, lt, or, sql } from "drizzle-orm";
import type { Tx } from "@/lib/db";
import { allergies, admissions, carePlanItems, clinicalAlerts, clinicalNotes, clinicalOrders, erVisits, icuEntries, intakeOutput, medicationDoses, notifications, users, wardVitals } from "@/lib/db/schema";
import { AppError } from "@/lib/errors";
import { abnormalVitals, assertTransition, doseState, doseTimes, impossibleVitals, isCriticalVitals, ORDER_FLOW, TransitionError, type AlertLimits, type VitalsInput } from "./hospital-rules";
import { logEvent, notify, personName } from "./common.service";

export type ChartContext = { erVisitId?: string | null; admissionId?: string | null; patientId: string | null };

/** Rows for this ER visit or admission (an admitted ER patient sees both). */
function forContext<T extends { erVisitId: never; admissionId: never }>(table: { erVisitId: unknown; admissionId: unknown }, ctx: { erVisitId?: string | null; admissionId?: string | null }) {
  const parts = [ctx.admissionId ? eq(table.admissionId as never, ctx.admissionId) : undefined, ctx.erVisitId ? eq(table.erVisitId as never, ctx.erVisitId) : undefined].filter(Boolean);
  if (parts.length === 0) throw new AppError("Chart not found.");
  return or(...parts) as ReturnType<typeof or> & T;
}

/** Resolves and checks the chart a form refers to. ER rows move to the admission once admitted. */
export async function resolveChart(tx: Tx, input: { erVisitId?: string | null; admissionId?: string | null }): Promise<ChartContext & { label: string; doctorId: string | null; open: boolean }> {
  if (input.admissionId) {
    const [a] = await tx.select().from(admissions).where(eq(admissions.id, input.admissionId)).limit(1);
    if (!a) throw new AppError("Admission not found.");
    return { admissionId: a.id, erVisitId: null, patientId: a.patientId, label: a.number, doctorId: a.doctorId, open: a.status === "admitted" };
  }
  if (input.erVisitId) {
    const [v] = await tx.select().from(erVisits).where(eq(erVisits.id, input.erVisitId)).limit(1);
    if (!v) throw new AppError("ER visit not found.");
    const open = ["arrived", "triaged", "in_bay", "under_treatment", "observation", "disposition_decided"].includes(v.status);
    return { erVisitId: v.id, admissionId: null, patientId: v.patientId, label: v.number, doctorId: v.doctorId, open };
  }
  throw new AppError("Choose a patient.");
}

function requireOpen(chart: { open: boolean }) {
  if (!chart.open) throw new AppError("This record is closed; nothing more can be added.");
}

// ---------------------------------------------------------------------------
// Vitals and alerts
// ---------------------------------------------------------------------------

export type VitalsSave = VitalsInput & { oxygenSupport?: string | null; unableReason?: string | null; recordedAt: Date; confirmAbnormal?: boolean; source?: "manual" | "device" };

export async function recordVitals(tx: Tx, clinicId: string, chartRef: { erVisitId?: string | null; admissionId?: string | null }, input: VitalsSave, limits: AlertLimits, actorId: string) {
  const chart = await resolveChart(tx, chartRef);
  requireOpen(chart);
  const values = [input.temperature, input.pulse, input.systolic, input.diastolic, input.respiratoryRate, input.spo2, input.pain, input.bloodSugar, input.weight];
  if (!input.unableReason && values.every((v) => v === null || v === undefined) && !input.consciousness) throw new AppError("Enter at least one reading, or choose why it could not be recorded.");
  const impossible = impossibleVitals(input);
  if (impossible.length) throw new AppError(impossible.join(" "));
  const abnormal = input.unableReason ? [] : abnormalVitals(input, limits);
  if (abnormal.length && !input.confirmAbnormal && input.source !== "device") {
    throw new AppError(`Please confirm these readings: ${abnormal.join(", ")}. Tick "Readings checked" and save again.`);
  }
  const [row] = await tx
    .insert(wardVitals)
    .values({
      clinicId,
      erVisitId: chart.erVisitId ?? null,
      admissionId: chart.admissionId ?? null,
      patientId: chart.patientId,
      recordedAt: input.recordedAt,
      temperature: input.temperature == null ? null : String(input.temperature),
      pulse: input.pulse ?? null,
      systolic: input.systolic ?? null,
      diastolic: input.diastolic ?? null,
      respiratoryRate: input.respiratoryRate ?? null,
      spo2: input.spo2 ?? null,
      oxygenSupport: input.oxygenSupport ?? null,
      consciousness: input.consciousness ?? null,
      pain: input.pain ?? null,
      bloodSugar: input.bloodSugar ?? null,
      weight: input.weight == null ? null : String(input.weight),
      unableReason: input.unableReason ?? null,
      source: input.source ?? "manual",
      abnormal,
      recordedBy: actorId,
    })
    .returning({ id: wardVitals.id });

  if (abnormal.length) {
    const critical = isCriticalVitals(input);
    await tx.insert(clinicalAlerts).values({ clinicId, erVisitId: chart.erVisitId ?? null, admissionId: chart.admissionId ?? null, patientId: chart.patientId, source: "vitals", severity: critical ? "critical" : "high", message: abnormal.join(", ").slice(0, 300) });
    const href = chart.admissionId ? `/inpatient/${chart.admissionId}?tab=overview` : `/emergency/${chart.erVisitId}`;
    await notify(tx, clinicId, { title: critical ? `Critical vitals: ${chart.label}` : `Abnormal vitals: ${chart.label}`, href, priority: critical ? "critical" : "high", userId: chart.doctorId });
    await notify(tx, clinicId, { title: critical ? `Critical vitals: ${chart.label}` : `Abnormal vitals: ${chart.label}`, href, priority: critical ? "critical" : "high", permission: "nursing:care" });
  }
  await logEvent(tx, clinicId, actorId, { subjectType: chart.admissionId ? "admission" : "er", subjectId: (chart.admissionId ?? chart.erVisitId)!, erVisitId: chart.erVisitId, admissionId: chart.admissionId, kind: "vitals", text: input.unableReason ? `Vitals not recorded (${input.unableReason})` : `Vitals recorded${abnormal.length ? `: ${abnormal.join(", ")}` : ""}` });
  return { id: row.id, abnormal, patientId: chart.patientId };
}

export async function markVitalsInError(tx: Tx, id: string, reason: string) {
  const [row] = await tx.update(wardVitals).set({ enteredInError: true, errorReason: reason }).where(and(eq(wardVitals.id, id), eq(wardVitals.enteredInError, false))).returning({ id: wardVitals.id, patientId: wardVitals.patientId });
  if (!row) throw new AppError("That reading is already marked as entered in error.");
  return row;
}

export async function validateDeviceValue(tx: Tx, table: "vitals" | "icu", id: string, actorId: string) {
  if (table === "vitals") {
    const [row] = await tx.update(wardVitals).set({ validatedAt: new Date(), validatedBy: actorId }).where(and(eq(wardVitals.id, id), eq(wardVitals.source, "device"), isNull(wardVitals.validatedAt))).returning({ id: wardVitals.id });
    if (!row) throw new AppError("Nothing to validate.");
  } else {
    const [row] = await tx.update(icuEntries).set({ validatedAt: new Date(), validatedBy: actorId }).where(and(eq(icuEntries.id, id), isNull(icuEntries.validatedAt))).returning({ id: icuEntries.id });
    if (!row) throw new AppError("Nothing to validate.");
  }
}

const ALERT_FLOW: Record<string, readonly string[]> = { new: ["acknowledged", "action_taken", "closed"], acknowledged: ["action_taken", "closed"], action_taken: ["closed"] };

export async function updateAlert(tx: Tx, id: string, status: "acknowledged" | "action_taken" | "closed", note: string | undefined, actorId: string) {
  const [alert] = await tx.select().from(clinicalAlerts).where(eq(clinicalAlerts.id, id)).for("update").limit(1);
  if (!alert) throw new AppError("Alert not found.");
  try {
    assertTransition(ALERT_FLOW, alert.status, status, "alert");
  } catch (e) {
    if (e instanceof TransitionError) throw new AppError(e.message);
    throw e;
  }
  await tx.update(clinicalAlerts).set({ status, actionNote: note ?? alert.actionNote, updatedBy: actorId, updatedAt: new Date() }).where(eq(clinicalAlerts.id, id));
  return alert;
}

/** Unanswered alerts older than `minutes` go to the treating doctor. Called when boards load. */
export async function escalateAlerts(tx: Tx, clinicId: string, minutes = 15) {
  const stale = await tx
    .select()
    .from(clinicalAlerts)
    .where(and(eq(clinicalAlerts.status, "new"), isNull(clinicalAlerts.escalatedAt), sql`${clinicalAlerts.createdAt} < now() - make_interval(mins => ${minutes})`))
    .limit(50);
  for (const a of stale) {
    await tx.update(clinicalAlerts).set({ escalatedAt: new Date() }).where(eq(clinicalAlerts.id, a.id));
    const chart = await resolveChart(tx, { admissionId: a.admissionId, erVisitId: a.admissionId ? null : a.erVisitId }).catch(() => null);
    if (chart?.doctorId) await notify(tx, clinicId, { userId: chart.doctorId, priority: a.severity === "critical" ? "critical" : "high", title: `Unanswered alert escalated: ${chart.label}`, href: chart.admissionId ? `/inpatient/${chart.admissionId}` : `/emergency/${chart.erVisitId}` });
  }
  return stale.length;
}

// ---------------------------------------------------------------------------
// Intake / output
// ---------------------------------------------------------------------------

export async function recordIntakeOutput(tx: Tx, clinicId: string, chartRef: { erVisitId?: string | null; admissionId?: string | null }, input: { direction: "intake" | "output"; kind: string; volumeMl: number; recordedAt: Date }, actorId: string) {
  const chart = await resolveChart(tx, chartRef);
  requireOpen(chart);
  await tx.insert(intakeOutput).values({ clinicId, erVisitId: chart.erVisitId ?? null, admissionId: chart.admissionId ?? null, patientId: chart.patientId, ...input, recordedBy: actorId });
  return chart;
}

// ---------------------------------------------------------------------------
// Notes
// ---------------------------------------------------------------------------

export async function saveNote(tx: Tx, clinicId: string, chartRef: { erVisitId?: string | null; admissionId?: string | null }, input: { id?: string | null; noteType: string; body: string; sign: boolean; addendumTo?: string | null }, actorId: string) {
  const chart = await resolveChart(tx, chartRef);
  if (!input.addendumTo) requireOpen(chart);
  const values = { noteType: input.addendumTo ? "addendum" : input.noteType, body: input.body, status: input.sign ? "signed" : "draft", signedAt: input.sign ? new Date() : null, updatedAt: new Date() };
  if (input.id) {
    const [row] = await tx.update(clinicalNotes).set(values).where(and(eq(clinicalNotes.id, input.id), eq(clinicalNotes.authorId, actorId), eq(clinicalNotes.status, "draft"))).returning({ id: clinicalNotes.id });
    if (!row) throw new AppError("Only your own draft notes can be edited. A signed note takes an addendum.");
    return { id: row.id, chart };
  }
  const [row] = await tx
    .insert(clinicalNotes)
    .values({ clinicId, erVisitId: chart.erVisitId ?? null, admissionId: chart.admissionId ?? null, patientId: chart.patientId, addendumTo: input.addendumTo ?? null, authorId: actorId, ...values })
    .returning({ id: clinicalNotes.id });
  if (input.sign) await logEvent(tx, clinicId, actorId, { subjectType: chart.admissionId ? "admission" : "er", subjectId: (chart.admissionId ?? chart.erVisitId)!, erVisitId: chart.erVisitId, admissionId: chart.admissionId, kind: "note_signed", text: `${values.noteType === "addendum" ? "Addendum" : "Note"} signed (${values.noteType})` });
  return { id: row.id, chart };
}

// ---------------------------------------------------------------------------
// Orders and the medication record
// ---------------------------------------------------------------------------

export type OrderInput = {
  orderType: string;
  item: string;
  dose?: string | null;
  route?: string | null;
  frequency?: string | null;
  everyHours?: number | null;
  durationDays?: number | null;
  instructions?: string | null;
  isHighAlert?: boolean;
  isVerbal?: boolean;
  orderSet?: string | null;
  overrideReason?: string | null;
  startsAt?: Date;
};

/** Allergy and duplicate-medicine warnings; an override needs a reason. */
export async function orderWarnings(tx: Tx, chart: ChartContext, input: Pick<OrderInput, "orderType" | "item">) {
  if (input.orderType !== "medicine" && input.orderType !== "fluid") return [];
  const warnings: string[] = [];
  const needle = input.item.toLowerCase().split(/\s+/)[0];
  if (chart.patientId) {
    const list = await tx.select({ substance: allergies.substance }).from(allergies).where(and(eq(allergies.patientId, chart.patientId), eq(allergies.status, "active")));
    for (const a of list) {
      const allergen = a.substance.toLowerCase();
      if (allergen && (allergen.includes(needle) || needle.includes(allergen))) warnings.push(`Allergy recorded: ${allergen}`);
    }
  }
  const active = await tx
    .select({ item: clinicalOrders.item })
    .from(clinicalOrders)
    .where(and(forContext(clinicalOrders, chart), inArray(clinicalOrders.status, ["ordered", "acknowledged", "in_progress", "pending_countersign", "on_hold"])));
  if (active.some((o) => o.item.toLowerCase().split(/\s+/)[0] === needle)) warnings.push(`Duplicate: ${input.item} is already ordered`);
  return warnings;
}

export async function placeOrder(tx: Tx, clinicId: string, chartRef: { erVisitId?: string | null; admissionId?: string | null }, input: OrderInput, actorId: string, now = new Date()) {
  const chart = await resolveChart(tx, chartRef);
  requireOpen(chart);
  const warnings = await orderWarnings(tx, chart, input);
  if (warnings.length && !input.overrideReason) throw new AppError(`${warnings.join(". ")}. Enter an override reason to continue.`);
  const startsAt = input.startsAt ?? now;
  const [order] = await tx
    .insert(clinicalOrders)
    .values({
      clinicId,
      erVisitId: chart.erVisitId ?? null,
      admissionId: chart.admissionId ?? null,
      patientId: chart.patientId,
      orderType: input.orderType,
      item: input.item,
      dose: input.dose ?? null,
      route: input.route ?? null,
      frequency: input.frequency ?? null,
      everyHours: input.everyHours ?? null,
      durationDays: input.durationDays ?? null,
      instructions: input.instructions ?? null,
      isHighAlert: input.isHighAlert ?? false,
      isVerbal: input.isVerbal ?? false,
      orderSet: input.orderSet ?? null,
      overrideReason: warnings.length ? (input.overrideReason ?? null) : null,
      // A verbal order is acted on now and countersigned by the doctor later.
      status: input.isVerbal ? "pending_countersign" : "ordered",
      orderedBy: actorId,
      startsAt,
    })
    .returning({ id: clinicalOrders.id });

  if ((input.orderType === "medicine" || input.orderType === "fluid") && input.frequency) {
    const times = doseTimes(input.frequency, startsAt, input.durationDays ?? (input.frequency === "once" || input.frequency === "immediately" ? 1 : 3), input.everyHours);
    if (times.length) {
      await tx.insert(medicationDoses).values(times.map((dueAt) => ({ clinicId, orderId: order.id, erVisitId: chart.erVisitId ?? null, admissionId: chart.admissionId ?? null, patientId: chart.patientId, dueAt })));
    }
  }
  await logEvent(tx, clinicId, actorId, {
    subjectType: chart.admissionId ? "admission" : "er",
    subjectId: (chart.admissionId ?? chart.erVisitId)!,
    erVisitId: chart.erVisitId,
    admissionId: chart.admissionId,
    kind: "order",
    text: `${input.isVerbal ? "Verbal order" : "Order"}: ${input.item}${input.dose ? ` ${input.dose}` : ""}${warnings.length ? ` (override: ${input.overrideReason})` : ""}`,
  });
  return { id: order.id, warnings, chart };
}

export async function changeOrderStatus(tx: Tx, orderId: string, status: string, reason: string | null, actorId: string) {
  const [order] = await tx.select().from(clinicalOrders).where(eq(clinicalOrders.id, orderId)).for("update").limit(1);
  if (!order) throw new AppError("Order not found.");
  try {
    assertTransition(ORDER_FLOW, order.status, status, "order");
  } catch (e) {
    if (e instanceof TransitionError) throw new AppError(e.message);
    throw e;
  }
  if (["on_hold", "cancelled", "discontinued"].includes(status) && !reason) throw new AppError("Give a reason.");
  const set: Partial<typeof clinicalOrders.$inferInsert> = { status, statusReason: reason, updatedAt: new Date() };
  if (status === "acknowledged") set.acknowledgedBy = actorId;
  if (status === "completed") set.completedAt = new Date();
  if (order.status === "pending_countersign" && status === "ordered") Object.assign(set, { countersignedBy: actorId, countersignedAt: new Date() });
  await tx.update(clinicalOrders).set(set).where(eq(clinicalOrders.id, orderId));
  // Doses still to come stop with the order.
  if (["cancelled", "discontinued"].includes(status)) {
    await tx.update(medicationDoses).set({ status: "missed", reason: `Order ${status}`, updatedAt: new Date() }).where(and(eq(medicationDoses.orderId, orderId), eq(medicationDoses.status, "scheduled"), sql`${medicationDoses.dueAt} > now()`));
  }
  return order;
}

export type DoseAction = { status: "given" | "held" | "refused" | "missed"; reason?: string | null; scannedPatient?: string | null; scannedMedicine?: string | null; manualReason?: string | null; verifiedBy?: string | null };

/** Give, hold, refuse or miss a dose. A scan mismatch blocks Give; high-alert needs a second nurse. */
export async function recordDose(tx: Tx, clinicId: string, doseId: string, action: DoseAction, actorId: string, patientMrn: string | null) {
  const [dose] = await tx.select().from(medicationDoses).where(eq(medicationDoses.id, doseId)).for("update").limit(1);
  if (!dose) throw new AppError("Dose not found.");
  if (dose.status !== "scheduled") throw new AppError(`This dose is already ${dose.status}.`);
  const [order] = await tx.select().from(clinicalOrders).where(eq(clinicalOrders.id, dose.orderId)).limit(1);
  if (!order || ["cancelled", "discontinued"].includes(order.status)) throw new AppError("The order has been stopped.");
  if (order.status === "on_hold" && action.status === "given") throw new AppError("The order is on hold.");
  if (action.status !== "given" && !action.reason) throw new AppError("Choose a reason.");
  if (action.status === "given") {
    const scanned = action.scannedPatient?.trim();
    if (scanned) {
      if (patientMrn && scanned.toUpperCase() !== patientMrn.toUpperCase()) throw new AppError("Wristband scan does not match this patient. Do not give.");
      const med = action.scannedMedicine?.trim().toLowerCase();
      if (med && !order.item.toLowerCase().includes(med) && !med.includes(order.item.toLowerCase().split(/\s+/)[0])) throw new AppError("Medicine scan does not match the order. Do not give.");
    } else if (!action.manualReason) {
      throw new AppError("Scan the wristband and medicine, or give the reason for manual entry.");
    }
    if (order.isHighAlert) {
      if (!action.verifiedBy) throw new AppError("High-alert medicine: a second nurse must verify.");
      if (action.verifiedBy === actorId) throw new AppError("The second nurse must be someone else.");
    }
  }
  await tx
    .update(medicationDoses)
    .set({
      status: action.status,
      reason: action.reason ?? null,
      manualReason: action.manualReason ?? null,
      givenAt: action.status === "given" ? new Date() : null,
      givenBy: action.status === "given" ? actorId : null,
      verifiedBy: action.verifiedBy ?? null,
      updatedAt: new Date(),
    })
    .where(eq(medicationDoses.id, doseId));
  if (order.status === "ordered" || order.status === "acknowledged") await tx.update(clinicalOrders).set({ status: "in_progress", updatedAt: new Date() }).where(eq(clinicalOrders.id, order.id));
  await logEvent(tx, clinicId, actorId, {
    subjectType: dose.admissionId ? "admission" : "er",
    subjectId: (dose.admissionId ?? dose.erVisitId)!,
    erVisitId: dose.erVisitId,
    admissionId: dose.admissionId,
    kind: `dose_${action.status}`,
    text: `${order.item}${order.dose ? ` ${order.dose}` : ""}: ${action.status}${action.reason ? ` (${action.reason})` : ""}${action.manualReason ? ` [manual: ${action.manualReason}]` : ""}`,
  });
  return { dose, order };
}

/** Doses overdue by more than an hour: nurses are told once an hour per patient. */
export async function notifyOverdueDoses(tx: Tx, clinicId: string) {
  const rows = await tx
    .select({ erVisitId: medicationDoses.erVisitId, admissionId: medicationDoses.admissionId, count: sql<number>`count(*)::int` })
    .from(medicationDoses)
    .where(and(eq(medicationDoses.status, "scheduled"), sql`${medicationDoses.dueAt} < now() - interval '1 hour'`, sql`${medicationDoses.dueAt} > now() - interval '24 hours'`))
    .groupBy(medicationDoses.erVisitId, medicationDoses.admissionId)
    .limit(100);
  let sent = 0;
  for (const r of rows) {
    const href = r.admissionId ? `/inpatient/${r.admissionId}?tab=medicines` : `/emergency/${r.erVisitId}?tab=medicines`;
    const [recent] = await tx
      .select({ id: notifications.id })
      .from(notifications)
      .where(and(eq(notifications.href, href), sql`${notifications.title} LIKE 'Overdue medicines%'`, sql`${notifications.createdAt} > now() - interval '1 hour'`))
      .limit(1);
    if (recent) continue;
    await notify(tx, clinicId, { permission: "nursing:care", priority: "high", title: `Overdue medicines: ${r.count} dose(s)`, href });
    sent++;
  }
  return sent;
}

// ---------------------------------------------------------------------------
// Care plan and ICU
// ---------------------------------------------------------------------------

export async function addCarePlanItem(tx: Tx, clinicId: string, chartRef: { erVisitId?: string | null; admissionId?: string | null }, input: { risk?: string | null; goal: string; interventions?: string | null }, actorId: string) {
  const chart = await resolveChart(tx, chartRef);
  requireOpen(chart);
  await tx.insert(carePlanItems).values({ clinicId, erVisitId: chart.erVisitId ?? null, admissionId: chart.admissionId ?? null, patientId: chart.patientId, risk: input.risk ?? null, goal: input.goal, interventions: input.interventions ?? null, createdBy: actorId });
  return chart;
}

export async function reviewCarePlanItem(tx: Tx, id: string, input: { note: string; close: boolean }) {
  const [row] = await tx.update(carePlanItems).set({ reviewedAt: new Date(), reviewNote: input.note, status: input.close ? "closed" : "open" }).where(and(eq(carePlanItems.id, id), eq(carePlanItems.status, "open"))).returning({ id: carePlanItems.id });
  if (!row) throw new AppError("This goal is already closed.");
}

export async function addIcuEntry(tx: Tx, clinicId: string, chartRef: { erVisitId?: string | null; admissionId?: string | null }, input: { kind: string; label: string; value?: string | null; insertedOn?: string | null; source?: "manual" | "device"; recordedAt: Date }, actorId: string) {
  const chart = await resolveChart(tx, chartRef);
  requireOpen(chart);
  await tx.insert(icuEntries).values({
    clinicId,
    erVisitId: chart.erVisitId ?? null,
    admissionId: chart.admissionId ?? null,
    patientId: chart.patientId,
    kind: input.kind,
    label: input.label,
    value: input.value ?? null,
    insertedOn: input.insertedOn ?? null,
    source: input.source ?? "manual",
    // A nurse's own entry is validated as they enter it; device values wait.
    validatedAt: input.source === "device" ? null : new Date(),
    validatedBy: input.source === "device" ? null : actorId,
    recordedAt: input.recordedAt,
    recordedBy: actorId,
  });
  return chart;
}

export async function removeIcuLine(tx: Tx, id: string) {
  await tx.update(icuEntries).set({ removedAt: new Date() }).where(and(eq(icuEntries.id, id), isNull(icuEntries.removedAt)));
}

// ---------------------------------------------------------------------------
// Reading the chart
// ---------------------------------------------------------------------------

const author = { firstName: users.firstName, lastName: users.lastName, title: users.title };

export async function chartData(tx: Tx, ctx: { erVisitId?: string | null; admissionId?: string | null }, now = new Date()) {
  const [vitals, io, notes, orders, doses, alerts, plan, icu] = await Promise.all([
    tx.select({ v: wardVitals, ...author }).from(wardVitals).leftJoin(users, eq(users.id, wardVitals.recordedBy)).where(forContext(wardVitals, ctx)).orderBy(desc(wardVitals.recordedAt)).limit(200),
    tx.select().from(intakeOutput).where(forContext(intakeOutput, ctx)).orderBy(desc(intakeOutput.recordedAt)).limit(200),
    tx.select({ n: clinicalNotes, ...author }).from(clinicalNotes).leftJoin(users, eq(users.id, clinicalNotes.authorId)).where(forContext(clinicalNotes, ctx)).orderBy(desc(clinicalNotes.createdAt)).limit(200),
    tx.select({ o: clinicalOrders, ...author }).from(clinicalOrders).leftJoin(users, eq(users.id, clinicalOrders.orderedBy)).where(forContext(clinicalOrders, ctx)).orderBy(desc(clinicalOrders.orderedAt)).limit(300),
    tx.select().from(medicationDoses).where(forContext(medicationDoses, ctx)).orderBy(asc(medicationDoses.dueAt)).limit(1000),
    tx.select().from(clinicalAlerts).where(forContext(clinicalAlerts, ctx)).orderBy(desc(clinicalAlerts.createdAt)).limit(100),
    tx.select().from(carePlanItems).where(forContext(carePlanItems, ctx)).orderBy(desc(carePlanItems.createdAt)),
    tx.select().from(icuEntries).where(forContext(icuEntries, ctx)).orderBy(desc(icuEntries.recordedAt)).limit(300),
  ]);
  const orderById = new Map(orders.map((o) => [o.o.id, o.o]));
  return {
    vitals: vitals.map((r) => ({ ...r.v, by: personName(r) })),
    io,
    notes: notes.map((r) => ({ ...r.n, by: personName(r) })),
    orders: orders.map((r) => ({ ...r.o, by: personName(r) })),
    doses: doses.map((d) => ({ ...d, state: doseState(d, now), item: orderById.get(d.orderId)?.item ?? "", dose: orderById.get(d.orderId)?.dose ?? null, route: orderById.get(d.orderId)?.route ?? null, highAlert: orderById.get(d.orderId)?.isHighAlert ?? false })),
    alerts,
    plan,
    icu,
  };
}
export type ChartData = Awaited<ReturnType<typeof chartData>>;

/** Medicines due in the next hour or overdue, across the given admissions. */
export async function dueDoses(tx: Tx, admissionIds: string[], now = new Date()) {
  if (admissionIds.length === 0) return [];
  const rows = await tx
    .select({ d: medicationDoses, o: clinicalOrders })
    .from(medicationDoses)
    .innerJoin(clinicalOrders, eq(clinicalOrders.id, medicationDoses.orderId))
    .where(and(inArray(medicationDoses.admissionId, admissionIds), eq(medicationDoses.status, "scheduled"), lt(medicationDoses.dueAt, new Date(now.getTime() + 60 * 60_000))))
    .orderBy(asc(medicationDoses.dueAt))
    .limit(300);
  return rows.map((r) => ({ ...r.d, state: doseState(r.d, now), item: r.o.item, dose: r.o.dose, route: r.o.route, highAlert: r.o.isHighAlert }));
}
