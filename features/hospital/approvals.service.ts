import "server-only";

// The approvals inbox (phase 6, used from phase 2 on): requests that need a
// person with approval:decide, with expiry and delegation by amount.
import { and, desc, eq, gt, inArray, lt, sql } from "drizzle-orm";
import type { Tx } from "@/lib/db";
import type { ModuleKey } from "@/lib/access/modules";
import type { Permission } from "@/lib/access/permissions";
import { approvalDelegations, approvals, users } from "@/lib/db/schema";
import type { APPROVAL_KINDS } from "@/lib/db/schema";
import { AppError } from "@/lib/errors";
import { toMinor } from "@/lib/money";
import { clinicModules } from "@/features/auth/clinic-modules.service";
import { getHospitalSettings, logEvent, notify, personName } from "./common.service";

export type ApprovalKind = (typeof APPROVAL_KINDS)[number];

export type ApprovalRequest = {
  kind: ApprovalKind;
  subjectType: string;
  subjectId: string;
  title: string;
  amount?: string | null;
  reason: string;
  payload?: Record<string, unknown>;
  href?: string;
};

/**
 * Without the approvals module there is no inbox to wait in: the change is made
 * now, by someone allowed to change bills (or stock) themselves. Actions call
 * this before asking for an approval.
 */
export function requireApprovalRoute(session: { modules: ReadonlySet<ModuleKey>; permissions: ReadonlySet<Permission> }, direct: Permission) {
  if (!session.modules.has("hms_approvals") && !session.permissions.has(direct)) throw new AppError("You cannot make this change yourself. Ask someone who can adjust bills or stock.");
}

/** `applied`: the plan has no approvals inbox, so it was done straight away. */
export async function requestApproval(tx: Tx, clinicId: string, input: ApprovalRequest, actorId: string) {
  if (!(await clinicModules(tx, clinicId)).has("hms_approvals")) return applyDirectly(tx, clinicId, input, actorId);
  const cfg = await getHospitalSettings(tx, clinicId);
  const [dup] = await tx
    .select({ id: approvals.id })
    .from(approvals)
    .where(and(eq(approvals.kind, input.kind), eq(approvals.subjectId, input.subjectId), eq(approvals.status, "pending")))
    .limit(1);
  if (dup) throw new AppError("An approval for this is already waiting in the approvals inbox.");
  const [row] = await tx
    .insert(approvals)
    .values({
      clinicId,
      kind: input.kind,
      subjectType: input.subjectType,
      subjectId: input.subjectId,
      title: input.title,
      amount: input.amount ?? null,
      reason: input.reason,
      payload: { ...(input.payload ?? {}), href: input.href ?? null },
      requestedBy: actorId,
      expiresAt: new Date(Date.now() + cfg.rules.approvalExpiryHours * 3_600_000),
    })
    .returning({ id: approvals.id });
  await notify(tx, clinicId, { permission: "approval:decide", priority: "high", title: `Approval needed: ${input.title}`, body: input.reason, href: "/approvals" });
  // Delegates whose limit covers the amount hear about it too.
  if (input.amount) {
    const delegates = await tx
      .select({ delegateId: approvalDelegations.delegateId })
      .from(approvalDelegations)
      .where(and(gt(approvalDelegations.validUntil, new Date()), sql`${approvalDelegations.amountLimit} >= ${input.amount}`));
    for (const d of delegates) await notify(tx, clinicId, { userId: d.delegateId, priority: "high", title: `Approval needed (delegated): ${input.title}`, href: "/approvals" });
  }
  await logEvent(tx, clinicId, actorId, { subjectType: input.subjectType, subjectId: input.subjectId, kind: "approval_requested", text: `Approval requested: ${input.title} (${input.reason})` });
  return { id: row.id, applied: false };
}

async function applyDirectly(tx: Tx, clinicId: string, input: ApprovalRequest, actorId: string) {
  // Kept as a decided approval, so the change and who made it stay on record.
  const [row] = await tx
    .insert(approvals)
    .values({
      clinicId,
      kind: input.kind,
      subjectType: input.subjectType,
      subjectId: input.subjectId,
      title: input.title,
      amount: input.amount ?? null,
      reason: input.reason,
      payload: { ...(input.payload ?? {}), href: input.href ?? null },
      requestedBy: actorId,
      status: "approved",
      decidedBy: actorId,
      decidedAt: new Date(),
      decisionNote: "Applied directly: no approvals inbox on this plan",
    })
    .returning();
  const run = executors.get(input.kind);
  if (!run) throw new AppError("This change cannot be made right now.");
  await run(tx, clinicId, row, actorId);
  await logEvent(tx, clinicId, actorId, { subjectType: input.subjectType, subjectId: input.subjectId, kind: "applied_directly", text: `${input.title} (${input.reason})`.slice(0, 500) });
  return { id: row.id, applied: true };
}

/** Who may decide: anyone with approval:decide, or a delegate within their limit. */
export async function canDecide(tx: Tx, userId: string, hasPermission: boolean, amount: string | null) {
  if (hasPermission) return true;
  const [d] = await tx
    .select()
    .from(approvalDelegations)
    .where(and(eq(approvalDelegations.delegateId, userId), gt(approvalDelegations.validUntil, new Date())))
    .orderBy(desc(approvalDelegations.amountLimit))
    .limit(1);
  if (!d) return false;
  return amount === null || toMinor(amount) <= toMinor(d.amountLimit);
}

export type Executor = (tx: Tx, clinicId: string, approval: typeof approvals.$inferSelect, actorId: string) => Promise<void>;
const executors = new Map<string, Executor>();
/** Each service registers what an approved request does. */
export function onApproved(kind: ApprovalKind, run: Executor) {
  executors.set(kind, run);
}

export async function decideApproval(tx: Tx, clinicId: string, id: string, input: { approve: boolean; note?: string | null }, actor: { id: string; hasPermission: boolean }) {
  const [a] = await tx.select().from(approvals).where(eq(approvals.id, id)).for("update").limit(1);
  if (!a) throw new AppError("Approval not found.");
  if (a.status !== "pending") throw new AppError(`This request is already ${a.status}.`);
  if (a.expiresAt && a.expiresAt.getTime() < Date.now()) {
    await tx.update(approvals).set({ status: "expired" }).where(eq(approvals.id, id));
    throw new AppError("This request has expired; ask for it again.");
  }
  if (a.requestedBy === actor.id) throw new AppError("You cannot approve your own request.");
  if (!(await canDecide(tx, actor.id, actor.hasPermission, a.amount))) throw new AppError("This is above your approval limit.");
  if (!input.approve && !input.note) throw new AppError("Give a reason for the rejection.");
  await tx
    .update(approvals)
    .set({ status: input.approve ? "approved" : "rejected", decidedBy: actor.id, decidedAt: new Date(), decisionNote: input.note ?? null })
    .where(eq(approvals.id, id));
  if (input.approve) {
    const run = executors.get(a.kind);
    if (run) await run(tx, clinicId, a, actor.id);
  }
  await notify(tx, clinicId, { userId: a.requestedBy, priority: "normal", title: `${input.approve ? "Approved" : "Rejected"}: ${a.title}`, body: input.note ?? undefined, href: ((a.payload as { href?: string }).href ?? "/approvals") || "/approvals" });
  await logEvent(tx, clinicId, actor.id, { subjectType: a.subjectType, subjectId: a.subjectId, kind: input.approve ? "approval_approved" : "approval_rejected", text: `${input.approve ? "Approved" : "Rejected"}: ${a.title}${input.note ? ` (${input.note})` : ""}` });
  return a;
}

export async function expireApprovals(tx: Tx) {
  await tx.update(approvals).set({ status: "expired" }).where(and(eq(approvals.status, "pending"), lt(approvals.expiresAt, new Date())));
}

/** An approved, unused approval for this subject (for actions that re-check). */
export async function approvedFor(tx: Tx, kind: ApprovalKind, subjectId: string) {
  const [a] = await tx
    .select()
    .from(approvals)
    .where(and(eq(approvals.kind, kind), eq(approvals.subjectId, subjectId), eq(approvals.status, "approved")))
    .orderBy(desc(approvals.decidedAt))
    .limit(1);
  return a ?? null;
}

export async function listApprovals(tx: Tx, status: "pending" | "decided") {
  await expireApprovals(tx);
  const rows = await tx
    .select({ a: approvals, by: { firstName: users.firstName, lastName: users.lastName, title: users.title } })
    .from(approvals)
    .leftJoin(users, eq(users.id, approvals.requestedBy))
    .where(status === "pending" ? eq(approvals.status, "pending") : inArray(approvals.status, ["approved", "rejected", "expired"]))
    .orderBy(desc(approvals.requestedAt))
    .limit(200);
  return rows.map((r) => ({ ...r.a, requestedByName: personName(r.by) }));
}

export async function addDelegation(tx: Tx, clinicId: string, input: { delegateId: string; amountLimit: string; validUntil: Date }, actorId: string) {
  if (input.validUntil.getTime() <= Date.now()) throw new AppError("The end date must be in the future.");
  await tx.insert(approvalDelegations).values({ clinicId, ...input, createdBy: actorId });
}

export async function listDelegations(tx: Tx) {
  const rows = await tx
    .select({ d: approvalDelegations, u: { firstName: users.firstName, lastName: users.lastName, title: users.title } })
    .from(approvalDelegations)
    .leftJoin(users, eq(users.id, approvalDelegations.delegateId))
    .where(gt(approvalDelegations.validUntil, new Date()))
    .orderBy(desc(approvalDelegations.validUntil));
  return rows.map((r) => ({ ...r.d, name: personName(r.u) }));
}

export async function endDelegation(tx: Tx, id: string) {
  await tx.update(approvalDelegations).set({ validUntil: new Date() }).where(eq(approvalDelegations.id, id));
}
