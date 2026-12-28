"use server";

// Phase 8: housekeeping tasks, maintenance, linen and waste; in-app notifications.
import { z } from "zod";
import { clinicAction } from "@/lib/auth/actions";
import { can } from "@/lib/auth/clinic-session";
import { AppError } from "@/lib/errors";
import { checkbox, idField, optionalId, optionalText, requiredText, stringList } from "@/lib/validation";
import { markRead, myNotifications } from "./common.service";
import { assignTask, completeTask, createTask, logLinenWaste, raiseTicket, startTask, updateTicket, verifyTask } from "./housekeeping.service";

const MODULE = "hms_housekeeping" as const;
const anyOf = (session: Parameters<typeof can>[0], perms: Parameters<typeof can>[1][], message: string) => {
  if (!perms.some((p) => can(session, p))) throw new AppError(message);
};

export const createTaskAction = clinicAction(
  { name: "housekeeping.create", permission: null, module: MODULE, schema: z.object({ taskType: z.enum(["turnover", "terminal", "daily_round", "spill", "urgent"]), bedId: optionalId, locationId: optionalId, description: optionalText(300), isUrgent: checkbox }) },
  async ({ session, db, audit }, input) => {
    anyOf(session, ["housekeeping:work", "nursing:care", "bed:manage"], "You cannot raise housekeeping tasks.");
    return db(async (tx) => {
      await createTask(tx, session.clinicId, input, session.userId);
      await audit(tx, { action: "HOUSEKEEPING_TASK_CREATED", targetType: "bed", targetId: input.bedId ?? input.locationId ?? null, details: { type: input.taskType } });
    });
  },
);

export const assignTaskAction = clinicAction(
  { name: "housekeeping.assign", permission: "housekeeping:work", module: MODULE, schema: z.object({ id: idField, userId: optionalId }) },
  async ({ session, db }, input) => db((tx) => assignTask(tx, session.clinicId, input.id, input.userId ?? session.userId, session.userId)),
);

export const startTaskAction = clinicAction(
  { name: "housekeeping.start", permission: "housekeeping:work", module: MODULE, schema: z.object({ id: idField }) },
  async ({ session, db }, input) => db((tx) => startTask(tx, session.clinicId, input.id, session.userId)),
);

export const completeTaskAction = clinicAction(
  { name: "housekeeping.complete", permission: "housekeeping:work", module: MODULE, schema: z.object({ id: idField, done: stringList, note: optionalText(300) }) },
  async ({ session, db, audit }, input) =>
    db(async (tx) => {
      await completeTask(tx, session.clinicId, input.id, input, session.userId);
      await audit(tx, { action: "HOUSEKEEPING_TASK_COMPLETED", targetType: "housekeeping_task", targetId: input.id });
    }),
);

// A nurse in charge or the bed manager verifies; never the cleaner.
export const verifyTaskAction = clinicAction(
  { name: "housekeeping.verify", permission: null, module: MODULE, schema: z.object({ id: idField, ok: z.enum(["yes", "no"]), reason: optionalText(30), note: optionalText(300) }) },
  async ({ session, db, audit }, input) => {
    anyOf(session, ["nursing:care", "bed:manage"], "A nurse or the bed manager verifies cleaning.");
    return db(async (tx) => {
      await verifyTask(tx, session.clinicId, input.id, { ok: input.ok === "yes", reason: input.reason, note: input.note }, session.userId);
      await audit(tx, { action: input.ok === "yes" ? "HOUSEKEEPING_VERIFIED" : "HOUSEKEEPING_REWORK", targetType: "housekeeping_task", targetId: input.id, details: { reason: input.reason ?? null } });
    });
  },
);

export const raiseTicketAction = clinicAction(
  { name: "housekeeping.raiseTicket", permission: null, module: MODULE, schema: z.object({ bedId: optionalId, locationId: optionalId, issue: requiredText(300, "Issue"), blocksBed: checkbox }) },
  async ({ session, db, audit }, input) => {
    anyOf(session, ["housekeeping:work", "nursing:care", "bed:manage"], "You cannot raise maintenance tickets.");
    if (input.blocksBed && !can(session, "bed:manage") && !can(session, "nursing:care")) throw new AppError("Only nursing or the bed manager can block a bed.");
    return db(async (tx) => {
      const r = await raiseTicket(tx, session.clinicId, input, session.userId);
      await audit(tx, { action: "MAINTENANCE_RAISED", targetType: "maintenance_ticket", targetId: r.id, details: { blocksBed: input.blocksBed } });
    });
  },
);

export const updateTicketAction = clinicAction(
  { name: "housekeeping.updateTicket", permission: null, module: MODULE, schema: z.object({ id: idField, status: z.enum(["in_progress", "resolved"]), resolution: optionalText(300) }) },
  async ({ session, db, audit }, input) => {
    anyOf(session, ["housekeeping:work", "bed:manage"], "You cannot update maintenance tickets.");
    return db(async (tx) => {
      await updateTicket(tx, session.clinicId, input.id, input, session.userId);
      await audit(tx, { action: "MAINTENANCE_UPDATED", targetType: "maintenance_ticket", targetId: input.id, details: { status: input.status } });
    });
  },
);

export const linenWasteAction = clinicAction(
  {
    name: "housekeeping.linenWaste",
    permission: "housekeeping:work",
    module: MODULE,
    schema: z.object({ kind: z.enum(["linen", "waste"]), locationId: optionalId, category: requiredText(10, "Category"), quantity: z.string().trim().regex(/^\d{1,6}(\.\d{1,2})?$/, "Enter a quantity like 12 or 2.5"), unit: z.enum(["pcs", "kg"]), handedTo: optionalText(120) }),
  },
  async ({ session, db }, input) => db((tx) => logLinenWaste(tx, session.clinicId, input, session.userId)),
);

export const markNotificationsReadAction = clinicAction(
  { name: "notifications.markRead", permission: null, module: "hospital", schema: z.object({ id: optionalId, all: checkbox }) },
  async ({ session, db }, input) =>
    db(async (tx) => {
      const ids = input.all ? (await myNotifications(tx, session.userId, session.permissions, 200)).filter((n) => !n.read).map((n) => n.id) : input.id ? [input.id] : [];
      await markRead(tx, session.clinicId, session.userId, ids);
    }),
);
