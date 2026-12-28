import "server-only";

// Shared by every hospital service: settings, the timeline, in-app
// notifications, document numbers and bed status changes.
import { and, desc, eq, inArray, isNull, or, sql } from "drizzle-orm";
import type { Tx } from "@/lib/db";
import { bedDetails, beds, hospitalEvents, hospitalSettings, housekeepingTasks, notificationReads, notifications, users } from "@/lib/db/schema";
import { AppError } from "@/lib/errors";
import { clinicModules } from "@/features/auth/clinic-modules.service";
import type { ModuleKey } from "@/lib/access/modules";
import { nextCounter } from "@/features/patients/patients.service";
import { fiscalYear } from "@/features/pharmacy/numbering";
import { CLEANING_CHECKLIST, DEFAULT_EMERGENCY_CODES, FEATURE_KEYS, TERMINAL_CHECKLIST, type BedStatus } from "./lists";
import { DEFAULT_ALERT_LIMITS, triageScale, type AlertLimits } from "./hospital-rules";
import type { Permission } from "@/lib/access/permissions";

// ---------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------

export type HospitalRules = {
  reservationHoldMinutes: number;
  cancelWindowHours: number;
  cashLimit: number;
  discountLimit: number;
  gstEnabled: boolean;
  gstThreshold: number;
  gstRate: number;
  approvalExpiryHours: number;
  turnaroundMinutes: number;
};
const DEFAULT_RULES: HospitalRules = {
  reservationHoldMinutes: 120,
  cancelWindowHours: 24,
  cashLimit: 199999,
  discountLimit: 1000,
  gstEnabled: true,
  gstThreshold: 5000,
  gstRate: 5,
  approvalExpiryHours: 48,
  turnaroundMinutes: 60,
};

export async function getHospitalSettings(tx: Tx, clinicId: string) {
  const [row] = await tx.select().from(hospitalSettings).where(eq(hospitalSettings.clinicId, clinicId)).limit(1);
  const features = (row?.features ?? {}) as Record<string, boolean>;
  const clinical = (row?.clinical ?? {}) as { vitalsHours?: Record<string, number>; alertLimits?: AlertLimits; reviewer?: string };
  const codes = Array.isArray(row?.emergencyCodes) ? (row!.emergencyCodes as { key: string; name: string; responders?: string[] }[]) : DEFAULT_EMERGENCY_CODES.map((c) => ({ ...c, responders: [] as string[] }));
  return {
    exists: !!row,
    profile: (row?.profile ?? {}) as Record<string, string>,
    // Every module is on until the admin switches one off.
    features: Object.fromEntries(FEATURE_KEYS.map((f) => [f.value, features[f.value] ?? true])) as Record<string, boolean>,
    triage: triageScale(row?.triage),
    codes,
    clinical: { vitalsHours: clinical.vitalsHours ?? {}, alertLimits: { ...DEFAULT_ALERT_LIMITS, ...(clinical.alertLimits ?? {}) }, reviewer: clinical.reviewer ?? "" },
    rules: { ...DEFAULT_RULES, ...((row?.rules ?? {}) as Partial<HospitalRules>) },
    lists: (row?.lists ?? {}) as Record<string, string[]>,
    nhcx: (row?.nhcx ?? {}) as Record<string, string>,
    massCasualtySince: row?.massCasualtySince ?? null,
    publishedAt: row?.publishedAt ?? null,
  };
}
export type HospitalConfig = Awaited<ReturnType<typeof getHospitalSettings>>;

/** Upsert one part of the settings row. */
export async function patchHospitalSettings(tx: Tx, clinicId: string, values: Partial<typeof hospitalSettings.$inferInsert>, actorId: string) {
  const set = { ...values, updatedBy: actorId, updatedAt: new Date() };
  await tx.insert(hospitalSettings).values({ clinicId, ...set }).onConflictDoUpdate({ target: hospitalSettings.clinicId, set });
}

// ---------------------------------------------------------------------------
// Numbers: ER/2627/000001 and friends
// ---------------------------------------------------------------------------

const PREFIX = { er: "ER", request: "AR", insurance: "IC", indent: "IN", deposit: "DP", gatePass: "GP", pass: "AP" } as const;

export async function hospitalNumber(tx: Tx, clinicId: string, kind: keyof typeof PREFIX, today: string) {
  const fy = fiscalYear(today);
  const n = await nextCounter(tx, clinicId, `${kind}:${fy}`);
  return `${PREFIX[kind]}/${fy.slice(2, 4)}${fy.slice(5, 7)}/${String(n).padStart(6, "0")}`;
}

// ---------------------------------------------------------------------------
// Timeline
// ---------------------------------------------------------------------------

export type EventInput = {
  subjectType: string;
  subjectId: string;
  kind: string;
  text: string;
  erVisitId?: string | null;
  admissionId?: string | null;
  bedId?: string | null;
  details?: Record<string, unknown>;
};

export async function logEvent(tx: Tx, clinicId: string, actorId: string | null, e: EventInput) {
  await tx.insert(hospitalEvents).values({
    clinicId,
    subjectType: e.subjectType,
    subjectId: e.subjectId,
    erVisitId: e.erVisitId ?? (e.subjectType === "er" ? e.subjectId : null),
    admissionId: e.admissionId ?? (e.subjectType === "admission" ? e.subjectId : null),
    bedId: e.bedId ?? (e.subjectType === "bed" ? e.subjectId : null),
    kind: e.kind,
    text: e.text,
    details: e.details ?? null,
    actorId,
  });
}

export async function timeline(tx: Tx, filter: { erVisitId?: string; admissionId?: string; bedId?: string; subjectId?: string }, limit = 200) {
  const conditions = [
    filter.subjectId ? eq(hospitalEvents.subjectId, filter.subjectId) : undefined,
    filter.erVisitId ? eq(hospitalEvents.erVisitId, filter.erVisitId) : undefined,
    filter.admissionId ? eq(hospitalEvents.admissionId, filter.admissionId) : undefined,
    filter.bedId ? eq(hospitalEvents.bedId, filter.bedId) : undefined,
  ].filter(Boolean);
  if (conditions.length === 0) return [];
  const rows = await tx
    .select({ event: hospitalEvents, firstName: users.firstName, lastName: users.lastName })
    .from(hospitalEvents)
    .leftJoin(users, eq(users.id, hospitalEvents.actorId))
    .where(or(...conditions))
    .orderBy(desc(hospitalEvents.at))
    .limit(limit);
  return rows.map((r) => ({ ...r.event, actorName: r.firstName ? `${r.firstName} ${r.lastName ?? ""}`.trim() : null }));
}

// ---------------------------------------------------------------------------
// Notifications: in-app always, never clinical detail in the text.
// ---------------------------------------------------------------------------

export type NotifyInput = { title: string; body?: string; href?: string; priority?: "critical" | "high" | "normal"; userId?: string | null; permission?: Permission | null };

/** The module each linked page belongs to, longest path first. */
const LINK_MODULES: [string, ModuleKey][] = [
  ["/inpatient/requests", "hms_requests"],
  ["/approvals", "hms_approvals"],
  ["/beds", "hms_beds"],
  ["/emergency", "hms_emergency"],
  ["/housekeeping", "hms_housekeeping"],
  ["/insurance", "hms_insurance"],
  ["/nursing", "hms_nursing"],
  ["/transfers", "hms_transfers"],
  ["/ward-stock", "hms_stock"],
];

export async function notify(tx: Tx, clinicId: string, n: NotifyInput) {
  if (!n.userId && !n.permission) return;
  const needs = n.href ? LINK_MODULES.find(([path]) => n.href!.startsWith(path))?.[1] : undefined;
  // Told all the same, but never sent to a page the plan leaves out.
  const href = needs && !(await clinicModules(tx, clinicId)).has(needs) ? null : (n.href ?? null);
  await tx.insert(notifications).values({ clinicId, userId: n.userId ?? null, permission: n.permission ?? null, title: n.title, body: n.body ?? null, href, priority: n.priority ?? "normal" });
}

/** Notifications for a person: their own plus those for a permission they hold. */
export async function myNotifications(tx: Tx, userId: string, permissions: Iterable<string>, limit = 50) {
  const perms = [...permissions];
  const rows = await tx
    .select({ n: notifications, readAt: notificationReads.readAt })
    .from(notifications)
    .leftJoin(notificationReads, and(eq(notificationReads.notificationId, notifications.id), eq(notificationReads.userId, userId)))
    .where(and(or(eq(notifications.userId, userId), perms.length ? inArray(notifications.permission, perms) : undefined), sql`${notifications.createdAt} > now() - interval '14 days'`))
    .orderBy(desc(notifications.createdAt))
    .limit(limit);
  return rows.map((r) => ({ ...r.n, read: !!r.readAt }));
}

export async function unreadCount(tx: Tx, userId: string, permissions: Iterable<string>) {
  const perms = [...permissions];
  const [row] = await tx
    .select({ n: sql<number>`count(*)::int` })
    .from(notifications)
    .leftJoin(notificationReads, and(eq(notificationReads.notificationId, notifications.id), eq(notificationReads.userId, userId)))
    .where(and(isNull(notificationReads.readAt), or(eq(notifications.userId, userId), perms.length ? inArray(notifications.permission, perms) : undefined), sql`${notifications.createdAt} > now() - interval '14 days'`));
  return row?.n ?? 0;
}

export async function markRead(tx: Tx, clinicId: string, userId: string, ids: string[]) {
  if (ids.length === 0) return;
  await tx
    .insert(notificationReads)
    .values(ids.map((notificationId) => ({ clinicId, notificationId, userId })))
    .onConflictDoNothing();
}

// ---------------------------------------------------------------------------
// Bed status
// ---------------------------------------------------------------------------

/** Makes sure a bed has its details row (beds added before this module). */
export async function ensureBedDetails(tx: Tx, clinicId: string, bedId: string) {
  await tx.insert(bedDetails).values({ bedId, clinicId }).onConflictDoNothing();
  const [row] = await tx.select().from(bedDetails).where(eq(bedDetails.bedId, bedId)).for("update").limit(1);
  if (!row) throw new AppError("Bed not found.");
  return row;
}

export async function setBedStatus(
  tx: Tx,
  clinicId: string,
  bedId: string,
  status: BedStatus,
  actorId: string | null,
  extra: { reason?: string | null; reservedFor?: string | null; reservedUntil?: Date | null; text?: string; cleaning?: "turnover" | "terminal" } = {},
) {
  // Without housekeeping nobody verifies a cleaning, so the bed is ready at once.
  if (status === "cleaning" && !(await clinicModules(tx, clinicId)).has("hms_housekeeping")) status = "vacant_ready";
  const before = await ensureBedDetails(tx, clinicId, bedId);
  await tx
    .update(bedDetails)
    .set({
      status,
      statusReason: extra.reason ?? null,
      statusAt: new Date(),
      reservedFor: status === "reserved" ? (extra.reservedFor ?? null) : null,
      reservedUntil: status === "reserved" ? (extra.reservedUntil ?? null) : null,
      updatedAt: new Date(),
    })
    .where(eq(bedDetails.bedId, bedId));
  const [bed] = await tx.select({ code: beds.code }).from(beds).where(eq(beds.id, bedId)).limit(1);
  await logEvent(tx, clinicId, actorId, { subjectType: "bed", subjectId: bedId, kind: `bed_${status}`, text: extra.text ?? `Bed ${bed?.code ?? ""} ${before.status.replaceAll("_", " ")} → ${status.replaceAll("_", " ")}${extra.reason ? ` (${extra.reason})` : ""}` });
  // A bed going to cleaning gets its housekeeping task (Phase 8); it turns vacant only once a supervisor verifies.
  if (status === "cleaning") await ensureCleaningTask(tx, clinicId, bedId, extra.cleaning ?? "turnover", actorId, extra.reason ?? null);
}

export async function ensureCleaningTask(tx: Tx, clinicId: string, bedId: string, taskType: "turnover" | "terminal", actorId: string | null, note: string | null) {
  const [open] = await tx
    .select({ id: housekeepingTasks.id })
    .from(housekeepingTasks)
    .where(and(eq(housekeepingTasks.bedId, bedId), inArray(housekeepingTasks.status, ["pending", "assigned", "in_progress", "completed", "rework"])))
    .limit(1);
  if (open) return open.id;
  const [bed] = await tx.select({ code: beds.code }).from(beds).where(eq(beds.id, bedId)).limit(1);
  const [d] = await tx.select({ locationId: bedDetails.locationId }).from(bedDetails).where(eq(bedDetails.bedId, bedId)).limit(1);
  const minutes = taskType === "terminal" ? 90 : 45;
  const [row] = await tx
    .insert(housekeepingTasks)
    .values({
      clinicId,
      taskType,
      bedId,
      locationId: d?.locationId ?? null,
      description: `${taskType === "terminal" ? "Terminal disinfection" : "Turnover clean"} of bed ${bed?.code ?? ""}${note ? ` · ${note}` : ""}`.slice(0, 300),
      isUrgent: true,
      checklist: (taskType === "terminal" ? TERMINAL_CHECKLIST : CLEANING_CHECKLIST).map((item) => ({ item, done: false })),
      dueAt: new Date(Date.now() + minutes * 60_000),
      requestedBy: actorId ?? (await anyUser(tx)),
    })
    .returning({ id: housekeepingTasks.id });
  await notify(tx, clinicId, { permission: "housekeeping:work", priority: "high", title: `Clean bed ${bed?.code ?? ""}`, href: "/housekeeping" });
  return row.id;
}

async function anyUser(tx: Tx) {
  const [u] = await tx.select({ id: users.id }).from(users).limit(1);
  if (!u) throw new AppError("No staff to record the task against.");
  return u.id;
}

/** Display name for a staff row. */
export function personName(u: { title?: string | null; firstName: string | null; lastName: string | null } | null | undefined): string {
  if (!u || !u.firstName) return "—";
  return [u.title, u.firstName, u.lastName].filter(Boolean).join(" ");
}
