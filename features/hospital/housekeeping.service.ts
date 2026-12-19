import "server-only";

// Phase 8: housekeeping, maintenance, linen and biomedical waste.
// Pending → assigned → in progress → completed → verified (or rework). A bed
// in cleaning turns vacant-ready only when someone other than the cleaner
// verifies the task. Maintenance that blocks a bed takes it off the board
// until it is resolved.
import { and, asc, desc, eq, inArray, isNull, ne } from "drizzle-orm";
import type { Tx } from "@/lib/db";
import { bedDetails, beds, bedStays, hospitalLocations, housekeepingTasks, linenWasteLog, maintenanceTickets, users } from "@/lib/db/schema";
import { AppError } from "@/lib/errors";
import { ensureCleaningTask, logEvent, notify, personName, setBedStatus } from "./common.service";
import { assertTransition, HOUSEKEEPING_FLOW, TransitionError } from "./hospital-rules";
import { CLEANING_CHECKLIST, CLEANING_TASKS, REWORK_REASONS, TERMINAL_CHECKLIST, labelOf } from "./lists";

const OPEN = ["pending", "assigned", "in_progress", "completed", "rework"];

function flow(from: string, to: string) {
  try {
    assertTransition(HOUSEKEEPING_FLOW, from, to, "task");
  } catch (e) {
    if (e instanceof TransitionError) throw new AppError(e.message);
    throw e;
  }
}

async function task(tx: Tx, id: string) {
  const [t] = await tx.select().from(housekeepingTasks).where(eq(housekeepingTasks.id, id)).for("update").limit(1);
  if (!t) throw new AppError("Task not found.");
  return t;
}

async function set(tx: Tx, id: string, values: Partial<typeof housekeepingTasks.$inferInsert>) {
  await tx.update(housekeepingTasks).set({ ...values, updatedAt: new Date() }).where(eq(housekeepingTasks.id, id));
}

export async function createTask(tx: Tx, clinicId: string, input: { taskType: string; bedId?: string | null; locationId?: string | null; description?: string | null; isUrgent: boolean }, actorId: string) {
  if (!input.bedId && !input.locationId) throw new AppError("Choose the bed or the area.");
  if (input.bedId && (input.taskType === "turnover" || input.taskType === "terminal")) {
    const [d] = await tx.select({ status: bedDetails.status }).from(bedDetails).where(eq(bedDetails.bedId, input.bedId)).limit(1);
    const [stay] = await tx.select({ id: bedStays.id }).from(bedStays).where(and(eq(bedStays.bedId, input.bedId), isNull(bedStays.endedAt))).limit(1);
    if (stay) throw new AppError("The bed is occupied; raise a spill or daily-round task instead.");
    if (d?.status !== "cleaning") await setBedStatus(tx, clinicId, input.bedId, "cleaning", actorId, { reason: labelOf(CLEANING_TASKS, input.taskType), cleaning: input.taskType });
    else await ensureCleaningTask(tx, clinicId, input.bedId, input.taskType, actorId, input.description ?? null);
    return;
  }
  const minutes = input.isUrgent ? 30 : 120;
  await tx.insert(housekeepingTasks).values({
    clinicId,
    taskType: input.taskType,
    bedId: input.bedId ?? null,
    locationId: input.locationId ?? null,
    description: input.description ?? labelOf(CLEANING_TASKS, input.taskType),
    isUrgent: input.isUrgent,
    checklist: (input.taskType === "terminal" ? TERMINAL_CHECKLIST : input.taskType === "spill" ? ["Contain and clean the spill", "Disinfect the area", "Remove waste"] : CLEANING_CHECKLIST).map((item) => ({ item, done: false })),
    dueAt: new Date(Date.now() + minutes * 60_000),
    requestedBy: actorId,
  });
  await notify(tx, clinicId, { permission: "housekeeping:work", priority: input.isUrgent ? "high" : "normal", title: `${labelOf(CLEANING_TASKS, input.taskType)} requested`, href: "/housekeeping" });
}

export async function assignTask(tx: Tx, clinicId: string, id: string, userId: string, actorId: string) {
  const t = await task(tx, id);
  flow(t.status, "assigned");
  await set(tx, id, { status: "assigned", assignedTo: userId });
  if (userId !== actorId) await notify(tx, clinicId, { userId, priority: t.isUrgent ? "high" : "normal", title: "Cleaning task assigned to you", href: "/housekeeping?tab=mine" });
}

export async function startTask(tx: Tx, clinicId: string, id: string, actorId: string) {
  const t = await task(tx, id);
  flow(t.status, "in_progress");
  await set(tx, id, { status: "in_progress", assignedTo: t.assignedTo ?? actorId, startedAt: t.startedAt ?? new Date() });
  void clinicId;
}

export async function completeTask(tx: Tx, clinicId: string, id: string, input: { done: string[]; note?: string | null }, actorId: string) {
  const t = await task(tx, id);
  flow(t.status, "completed");
  const list = (t.checklist as { item: string; done: boolean }[]) ?? [];
  const missing = list.filter((c) => !input.done.includes(c.item));
  if (missing.length) throw new AppError(`Not done yet: ${missing.map((m) => m.item).join(", ")}.`);
  await set(tx, id, { status: "completed", checklist: list.map((c) => ({ ...c, done: true })), photoNote: input.note ?? null, completedAt: new Date() });
  await notify(tx, clinicId, { permission: "bed:manage", priority: "normal", title: "Cleaning done: verify the bed", href: "/housekeeping?tab=verify" });
  void actorId;
}

/** Verify (bed turns vacant-ready) or send back for rework. */
export async function verifyTask(tx: Tx, clinicId: string, id: string, input: { ok: boolean; reason?: string | null; note?: string | null }, actorId: string) {
  const t = await task(tx, id);
  if (t.assignedTo === actorId) throw new AppError("Someone other than the cleaner must verify.");
  if (input.ok) {
    flow(t.status, "verified");
    await set(tx, id, { status: "verified", verifiedAt: new Date(), verifiedBy: actorId });
    if (t.bedId) {
      const [d] = await tx.select({ status: bedDetails.status }).from(bedDetails).where(eq(bedDetails.bedId, t.bedId)).limit(1);
      const [stay] = await tx.select({ id: bedStays.id }).from(bedStays).where(and(eq(bedStays.bedId, t.bedId), isNull(bedStays.endedAt))).limit(1);
      const [blocking] = await tx.select({ id: maintenanceTickets.id }).from(maintenanceTickets).where(and(eq(maintenanceTickets.bedId, t.bedId), eq(maintenanceTickets.blocksBed, true), ne(maintenanceTickets.status, "resolved"))).limit(1);
      if (!stay && d?.status === "cleaning" && !blocking) {
        await setBedStatus(tx, clinicId, t.bedId, "vacant_ready", actorId, { text: undefined, reason: "Cleaning verified" });
        await notify(tx, clinicId, { permission: "bed:manage", priority: "normal", title: "Bed ready for the next patient", href: "/beds" });
      }
    }
  } else {
    if (!input.reason) throw new AppError("Choose what needs redoing.");
    flow(t.status, "rework");
    await set(tx, id, { status: "rework", reworkReason: input.reason, photoNote: input.note ?? t.photoNote, checklist: ((t.checklist as { item: string }[]) ?? []).map((c) => ({ item: c.item, done: false })) });
    if (t.assignedTo) await notify(tx, clinicId, { userId: t.assignedTo, priority: "high", title: `Rework: ${labelOf(REWORK_REASONS, input.reason)}`, href: "/housekeeping?tab=mine" });
  }
}

export async function listTasks(tx: Tx, statuses: string[] | null) {
  const rows = await tx
    .select({ t: housekeepingTasks, bedCode: beds.code, area: hospitalLocations.name, who: { title: users.title, firstName: users.firstName, lastName: users.lastName } })
    .from(housekeepingTasks)
    .leftJoin(beds, eq(beds.id, housekeepingTasks.bedId))
    .leftJoin(hospitalLocations, eq(hospitalLocations.id, housekeepingTasks.locationId))
    .leftJoin(users, eq(users.id, housekeepingTasks.assignedTo))
    .where(statuses ? inArray(housekeepingTasks.status, statuses) : undefined)
    .orderBy(desc(housekeepingTasks.isUrgent), asc(housekeepingTasks.dueAt))
    .limit(300);
  return rows.map((r) => ({ ...r.t, bedCode: r.bedCode, area: r.area, assigneeName: r.who?.firstName ? personName(r.who) : null, checklistItems: ((r.t.checklist as { item: string; done: boolean }[]) ?? []) }));
}

export { OPEN as OPEN_TASK_STATUSES };

// ---------------------------------------------------------------------------
// Maintenance
// ---------------------------------------------------------------------------

export async function raiseTicket(tx: Tx, clinicId: string, input: { bedId?: string | null; locationId?: string | null; issue: string; blocksBed: boolean }, actorId: string) {
  if (!input.bedId && !input.locationId) throw new AppError("Choose the bed or the area.");
  if (input.blocksBed && !input.bedId) throw new AppError("Only a bed can be blocked.");
  if (input.blocksBed && input.bedId) {
    const [stay] = await tx.select({ id: bedStays.id }).from(bedStays).where(and(eq(bedStays.bedId, input.bedId), isNull(bedStays.endedAt))).limit(1);
    if (stay) throw new AppError("The bed is occupied; move the patient before blocking it.");
  }
  const [row] = await tx.insert(maintenanceTickets).values({ clinicId, bedId: input.bedId ?? null, locationId: input.locationId ?? null, issue: input.issue, blocksBed: input.blocksBed, raisedBy: actorId }).returning({ id: maintenanceTickets.id });
  if (input.blocksBed && input.bedId) await setBedStatus(tx, clinicId, input.bedId, "blocked", actorId, { reason: `Maintenance: ${input.issue}`.slice(0, 200) });
  if (input.bedId) await logEvent(tx, clinicId, actorId, { subjectType: "bed", subjectId: input.bedId, kind: "maintenance", text: `Maintenance raised: ${input.issue}` });
  await notify(tx, clinicId, { permission: "bed:manage", priority: input.blocksBed ? "high" : "normal", title: "Maintenance ticket raised", href: "/housekeeping?tab=maintenance" });
  return row;
}

export async function updateTicket(tx: Tx, clinicId: string, id: string, input: { status: "in_progress" | "resolved"; resolution?: string | null }, actorId: string) {
  const [t] = await tx.select().from(maintenanceTickets).where(eq(maintenanceTickets.id, id)).for("update").limit(1);
  if (!t) throw new AppError("Ticket not found.");
  if (t.status === "resolved") throw new AppError("The ticket is already resolved.");
  if (input.status === "resolved" && !input.resolution) throw new AppError("Say what was done.");
  await tx.update(maintenanceTickets).set({ status: input.status, resolution: input.resolution ?? t.resolution, resolvedBy: input.status === "resolved" ? actorId : null, resolvedAt: input.status === "resolved" ? new Date() : null }).where(eq(maintenanceTickets.id, id));
  if (input.status === "resolved" && t.bedId) {
    await logEvent(tx, clinicId, actorId, { subjectType: "bed", subjectId: t.bedId, kind: "maintenance_done", text: `Maintenance resolved: ${input.resolution}` });
    // A repaired bed is cleaned before the next patient.
    if (t.blocksBed) {
      const [other] = await tx.select({ id: maintenanceTickets.id }).from(maintenanceTickets).where(and(eq(maintenanceTickets.bedId, t.bedId), eq(maintenanceTickets.blocksBed, true), ne(maintenanceTickets.status, "resolved"), ne(maintenanceTickets.id, id))).limit(1);
      const [d] = await tx.select({ status: bedDetails.status }).from(bedDetails).where(eq(bedDetails.bedId, t.bedId)).limit(1);
      if (!other && d?.status === "blocked") await setBedStatus(tx, clinicId, t.bedId, "cleaning", actorId, { reason: "After maintenance" });
    }
  }
}

export async function listTickets(tx: Tx, open: boolean) {
  const rows = await tx
    .select({ t: maintenanceTickets, bedCode: beds.code, area: hospitalLocations.name, by: { title: users.title, firstName: users.firstName, lastName: users.lastName } })
    .from(maintenanceTickets)
    .leftJoin(beds, eq(beds.id, maintenanceTickets.bedId))
    .leftJoin(hospitalLocations, eq(hospitalLocations.id, maintenanceTickets.locationId))
    .leftJoin(users, eq(users.id, maintenanceTickets.raisedBy))
    .where(open ? ne(maintenanceTickets.status, "resolved") : eq(maintenanceTickets.status, "resolved"))
    .orderBy(desc(maintenanceTickets.createdAt))
    .limit(200);
  return rows.map((r) => ({ ...r.t, bedCode: r.bedCode, area: r.area, byName: personName(r.by) }));
}

// ---------------------------------------------------------------------------
// Linen and waste
// ---------------------------------------------------------------------------

export async function logLinenWaste(tx: Tx, clinicId: string, input: { kind: "linen" | "waste"; locationId?: string | null; category: string; quantity: string; unit: string; handedTo?: string | null }, actorId: string) {
  if (input.kind === "waste" && !input.handedTo) throw new AppError("Enter who the waste was handed to.");
  await tx.insert(linenWasteLog).values({ clinicId, kind: input.kind, locationId: input.locationId ?? null, category: input.category, quantity: input.quantity, unit: input.unit, handedTo: input.handedTo ?? null, recordedBy: actorId });
}

export async function linenWasteEntries(tx: Tx, kind: "linen" | "waste") {
  const rows = await tx
    .select({ l: linenWasteLog, area: hospitalLocations.name, by: { title: users.title, firstName: users.firstName, lastName: users.lastName } })
    .from(linenWasteLog)
    .leftJoin(hospitalLocations, eq(hospitalLocations.id, linenWasteLog.locationId))
    .leftJoin(users, eq(users.id, linenWasteLog.recordedBy))
    .where(eq(linenWasteLog.kind, kind))
    .orderBy(desc(linenWasteLog.recordedAt))
    .limit(200);
  return rows.map((r) => ({ ...r.l, area: r.area, byName: personName(r.by) }));
}

/** Beds the board shows as cleaning that have no open task (older discharges). */
export async function bedsWithoutTask(tx: Tx, board: { id: string; code: string; status: string; ward: string }[]) {
  const cleaning = board.filter((b) => b.status === "cleaning");
  if (cleaning.length === 0) return [];
  const open = await tx.select({ bedId: housekeepingTasks.bedId }).from(housekeepingTasks).where(and(inArray(housekeepingTasks.bedId, cleaning.map((b) => b.id)), inArray(housekeepingTasks.status, OPEN)));
  return cleaning.filter((b) => !open.some((o) => o.bedId === b.id));
}
