import "server-only";

// Phase 8: ward stock. Items live in batches per store (a ward, or the branch
// store); every change is a row in the append-only stock ledger and a trigger
// keeps the batch quantity in step. Use is first-expiry-first-out and never
// touches expired or recalled batches. Indents move stock from a store to a
// ward (or branch to branch); write-offs and count differences need an admin
// approval before the ledger changes. Crash carts and ward medicine requests
// to the pharmacy live here too.
import { and, asc, desc, eq, gt, inArray, ne, sql } from "drizzle-orm";
import type { Tx } from "@/lib/db";
import { admissions, crashCartChecks, crashCarts, hospitalLocations, indents, patients, users, wardBatches, wardItemLevels, wardItems, wardMedicineRequests, wardStockCounts, wardStockMoves } from "@/lib/db/schema";
import { AppError, pgError } from "@/lib/errors";
import { fromMinor, toMinor } from "@/lib/money";
import { displayPatientName } from "@/features/patients/patient-rules";
import { addSourceCharge } from "@/features/inpatient/inpatient.service";
import { assertTransition, INDENT_FLOW, pickFefo, stockFlag, TransitionError, type StockFlag } from "./hospital-rules";
import { hospitalNumber, logEvent, notify, personName } from "./common.service";
import { onApproved, requestApproval } from "./approvals.service";
import { COUNT_REASONS, INDENT_STATUS_LABELS, RETURN_REASONS, labelOf } from "./lists";

type MoveKind = "receive" | "use" | "return" | "adjust" | "transfer_out" | "transfer_in" | "damage" | "issue" | "patient_return";

function flow(from: string, to: string) {
  try {
    assertTransition(INDENT_FLOW, from, to, "indent");
  } catch (e) {
    if (e instanceof TransitionError) throw new AppError(e.message);
    throw e;
  }
}

async function addMove(tx: Tx, clinicId: string, m: { batchId: string; kind: MoveKind; delta: number; reason?: string | null; note?: string | null; admissionId?: string | null; erVisitId?: string | null; indentId?: string | null; witnessId?: string | null }, actorId: string) {
  try {
    const [row] = await tx
      .insert(wardStockMoves)
      .values({ clinicId, batchId: m.batchId, kind: m.kind, delta: m.delta, reason: m.reason ?? null, note: m.note ?? null, admissionId: m.admissionId ?? null, erVisitId: m.erVisitId ?? null, indentId: m.indentId ?? null, witnessId: m.witnessId ?? null, actorId })
      .returning({ id: wardStockMoves.id });
    return row.id;
  } catch (e) {
    if (pgError(e)?.code === "23514") throw new AppError("Not enough stock in that batch.");
    throw e;
  }
}

async function batchFor(tx: Tx, clinicId: string, input: { itemId: string; locationId: string; batchNo: string; expiry?: string | null }) {
  await tx.insert(wardBatches).values({ clinicId, itemId: input.itemId, locationId: input.locationId, batchNo: input.batchNo, expiry: input.expiry ?? null }).onConflictDoNothing();
  const [b] = await tx
    .select()
    .from(wardBatches)
    .where(and(eq(wardBatches.itemId, input.itemId), eq(wardBatches.locationId, input.locationId), eq(wardBatches.batchNo, input.batchNo)))
    .limit(1);
  if (!b) throw new AppError("Batch not found.");
  return b;
}

async function item(tx: Tx, id: string) {
  const [i] = await tx.select().from(wardItems).where(eq(wardItems.id, id)).limit(1);
  if (!i) throw new AppError("Item not found.");
  return i;
}

// ---------------------------------------------------------------------------
// Items, stores and levels
// ---------------------------------------------------------------------------

/** Stores: wards and branches (the branch store). */
export async function stores(tx: Tx) {
  const rows = await tx.select({ id: hospitalLocations.id, name: hospitalLocations.name, kind: hospitalLocations.kind }).from(hospitalLocations).where(and(inArray(hospitalLocations.kind, ["ward", "branch"]), eq(hospitalLocations.isActive, true))).orderBy(asc(hospitalLocations.kind), asc(hospitalLocations.name));
  return rows.map((r) => ({ ...r, label: r.kind === "branch" ? `${r.name} store` : r.name }));
}

export async function listItems(tx: Tx) {
  return tx.select().from(wardItems).orderBy(asc(wardItems.name));
}

export async function saveItem(tx: Tx, clinicId: string, input: { name: string; category: string; unit: string; price: string; chargeable: boolean; isControlled: boolean }) {
  try {
    const [row] = await tx.insert(wardItems).values({ clinicId, ...input, isControlled: input.isControlled || input.category === "controlled" }).returning({ id: wardItems.id });
    return row;
  } catch (e) {
    if (pgError(e)?.code === "23505") throw new AppError("An item with this name already exists.");
    throw e;
  }
}

export async function setLevel(tx: Tx, clinicId: string, input: { itemId: string; locationId: string; parLevel: number; reorderLevel: number }) {
  if (input.reorderLevel > input.parLevel) throw new AppError("The reorder level cannot be above the par level.");
  await tx
    .insert(wardItemLevels)
    .values({ clinicId, ...input })
    .onConflictDoUpdate({ target: [wardItemLevels.clinicId, wardItemLevels.itemId, wardItemLevels.locationId], set: { parLevel: input.parLevel, reorderLevel: input.reorderLevel } });
}

// ---------------------------------------------------------------------------
// Stock on hand
// ---------------------------------------------------------------------------

const FLAG_ORDER: StockFlag[] = ["recalled", "expired", "out", "low", "near_expiry", "in_stock"];

export async function stockOnHand(tx: Tx, locationId: string | null, today: string) {
  const batches = await tx
    .select({ b: wardBatches, itemName: wardItems.name, category: wardItems.category, unit: wardItems.unit, price: wardItems.price, isControlled: wardItems.isControlled, store: hospitalLocations.name })
    .from(wardBatches)
    .innerJoin(wardItems, eq(wardItems.id, wardBatches.itemId))
    .innerJoin(hospitalLocations, eq(hospitalLocations.id, wardBatches.locationId))
    .where(locationId ? eq(wardBatches.locationId, locationId) : undefined)
    .orderBy(asc(wardItems.name), asc(wardBatches.expiry));
  const levels = await tx.select().from(wardItemLevels).where(locationId ? eq(wardItemLevels.locationId, locationId) : undefined);
  const items = await tx.select().from(wardItems).where(eq(wardItems.isActive, true));
  const key = (itemId: string, loc: string) => `${itemId}:${loc}`;
  const groups = new Map<string, { itemId: string; locationId: string; name: string; category: string; unit: string; price: string; isControlled: boolean; store: string; batches: (typeof wardBatches.$inferSelect & { flag: StockFlag })[]; par: number; reorder: number }>();
  for (const r of batches) {
    const k = key(r.b.itemId, r.b.locationId);
    const lvl = levels.find((l) => l.itemId === r.b.itemId && l.locationId === r.b.locationId);
    if (!groups.has(k)) groups.set(k, { itemId: r.b.itemId, locationId: r.b.locationId, name: r.itemName, category: r.category, unit: r.unit, price: r.price, isControlled: r.isControlled, store: r.store, batches: [], par: lvl?.parLevel ?? 0, reorder: lvl?.reorderLevel ?? 0 });
    groups.get(k)!.batches.push({ ...r.b, flag: stockFlag(r.b, 0, today) });
  }
  // Items with a level but no batch yet are "out".
  const storeNames = new Map((await stores(tx)).map((s) => [s.id, s.name]));
  for (const l of levels) {
    const k = key(l.itemId, l.locationId);
    const it = items.find((i) => i.id === l.itemId);
    if (!groups.has(k) && it) groups.set(k, { itemId: it.id, locationId: l.locationId, name: it.name, category: it.category, unit: it.unit, price: it.price, isControlled: it.isControlled, store: storeNames.get(l.locationId) ?? "—", batches: [], par: l.parLevel, reorder: l.reorderLevel });
  }
  return [...groups.values()].map((g) => {
    const usable = g.batches.filter((b) => b.flag !== "expired" && b.flag !== "recalled");
    const onHand = usable.reduce((s, b) => s + b.quantity, 0);
    const flags = new Set<StockFlag>(g.batches.filter((b) => b.quantity > 0).map((b) => b.flag).filter((f) => f !== "in_stock" && f !== "out"));
    if (onHand <= 0) flags.add("out");
    else if (onHand <= g.reorder) flags.add("low");
    const flag = FLAG_ORDER.find((f) => flags.has(f)) ?? "in_stock";
    const nextExpiry = usable.filter((b) => b.quantity > 0 && b.expiry).map((b) => b.expiry!).sort()[0] ?? null;
    return { ...g, onHand, flag, flags: [...flags], nextExpiry, toOrder: Math.max(0, g.par - onHand) };
  });
}

/** Batches expiring within `days`, or expired / recalled with stock left. */
export async function expiryList(tx: Tx, today: string, days = 60) {
  const until = new Date(`${today}T00:00:00Z`);
  until.setUTCDate(until.getUTCDate() + days);
  const rows = await tx
    .select({ b: wardBatches, itemName: wardItems.name, unit: wardItems.unit, store: hospitalLocations.name })
    .from(wardBatches)
    .innerJoin(wardItems, eq(wardItems.id, wardBatches.itemId))
    .innerJoin(hospitalLocations, eq(hospitalLocations.id, wardBatches.locationId))
    .where(and(gt(wardBatches.quantity, 0), sql`(${wardBatches.expiry} <= ${until.toISOString().slice(0, 10)} OR ${wardBatches.isRecalled})`))
    .orderBy(asc(wardBatches.expiry));
  return rows.map((r) => ({ ...r.b, itemName: r.itemName, unit: r.unit, store: r.store, flag: stockFlag(r.b, 0, today, days) }));
}

export async function batchesAt(tx: Tx, locationId: string | null) {
  return tx
    .select({ id: wardBatches.id, label: sql<string>`${wardItems.name} || ' · ' || ${wardBatches.batchNo} || coalesce(' · exp ' || ${wardBatches.expiry}::text, '') || ' · ' || ${wardBatches.quantity} || ' ' || ${wardItems.unit} || ' · ' || ${hospitalLocations.name}` })
    .from(wardBatches)
    .innerJoin(wardItems, eq(wardItems.id, wardBatches.itemId))
    .innerJoin(hospitalLocations, eq(hospitalLocations.id, wardBatches.locationId))
    .where(and(gt(wardBatches.quantity, 0), locationId ? eq(wardBatches.locationId, locationId) : undefined))
    .orderBy(asc(wardItems.name), asc(wardBatches.expiry));
}

export async function recentMoves(tx: Tx, kinds: MoveKind[], limit = 100) {
  const rows = await tx
    .select({ m: wardStockMoves, itemName: wardItems.name, batchNo: wardBatches.batchNo, store: hospitalLocations.name, actor: { title: users.title, firstName: users.firstName, lastName: users.lastName } })
    .from(wardStockMoves)
    .innerJoin(wardBatches, eq(wardBatches.id, wardStockMoves.batchId))
    .innerJoin(wardItems, eq(wardItems.id, wardBatches.itemId))
    .innerJoin(hospitalLocations, eq(hospitalLocations.id, wardBatches.locationId))
    .leftJoin(users, eq(users.id, wardStockMoves.actorId))
    .where(inArray(wardStockMoves.kind, kinds))
    .orderBy(desc(wardStockMoves.at))
    .limit(limit);
  return rows.map((r) => ({ ...r.m, itemName: r.itemName, batchNo: r.batchNo, store: r.store, actorName: personName(r.actor) }));
}

// ---------------------------------------------------------------------------
// Receive, use, return, damage, recall
// ---------------------------------------------------------------------------

export async function receiveStock(tx: Tx, clinicId: string, input: { itemId: string; locationId: string; batchNo: string; expiry?: string | null; quantity: number; note?: string | null }, actorId: string, today: string) {
  if (input.expiry && input.expiry < today) throw new AppError("This batch has already expired; do not receive it.");
  const b = await batchFor(tx, clinicId, input);
  if (b.expiry && input.expiry && b.expiry !== input.expiry) throw new AppError(`Batch ${input.batchNo} is on record with expiry ${b.expiry}.`);
  await addMove(tx, clinicId, { batchId: b.id, kind: "receive", delta: input.quantity, note: input.note }, actorId);
}

/** Use on a patient or the ward: FEFO across batches; charged to the stay when the item is chargeable. */
export async function useItem(tx: Tx, clinicId: string, input: { itemId: string; locationId: string; quantity: number; admissionId?: string | null; note?: string | null; witnessId?: string | null }, actorId: string, today: string) {
  const it = await item(tx, input.itemId);
  if (it.isControlled && !input.witnessId) throw new AppError("A controlled item needs a witness.");
  if (input.witnessId && input.witnessId === actorId) throw new AppError("The witness must be someone else.");
  const batches = await tx.select().from(wardBatches).where(and(eq(wardBatches.itemId, input.itemId), eq(wardBatches.locationId, input.locationId))).for("update");
  const picks = pickFefo(batches, input.quantity, today);
  const got = picks.reduce((s, p) => s + p.take, 0);
  if (got < input.quantity) throw new AppError(`Only ${got} ${it.unit} of ${it.name} can be used here (expired and recalled stock is never issued).`);
  let firstMove: string | null = null;
  for (const p of picks) {
    const id = await addMove(tx, clinicId, { batchId: p.batch.id, kind: "use", delta: -p.take, admissionId: input.admissionId, note: input.note, witnessId: input.witnessId }, actorId);
    firstMove ??= id;
  }
  if (input.admissionId && it.chargeable && toMinor(it.price) > 0 && firstMove) {
    await addSourceCharge(tx, clinicId, input.admissionId, { kind: it.category === "medicine" || it.category === "controlled" ? "pharmacy" : it.category === "equipment" ? "equipment" : "consumable", description: `${it.name} × ${input.quantity}`, amount: fromMinor(toMinor(it.price) * input.quantity), sourceType: "ward_stock", sourceId: firstMove }, actorId);
  }
  if (input.admissionId) await logEvent(tx, clinicId, actorId, { subjectType: "admission", subjectId: input.admissionId, kind: "stock_used", text: `${it.name} × ${input.quantity} used${input.witnessId ? " (witnessed)" : ""}` });
  await autoIndent(tx, clinicId, input.locationId, input.itemId, actorId, today);
}

export async function returnStock(tx: Tx, clinicId: string, input: { batchId: string; quantity: number; reason: string; toLocationId?: string | null; note?: string | null }, actorId: string) {
  const [b] = await tx.select().from(wardBatches).where(eq(wardBatches.id, input.batchId)).for("update").limit(1);
  if (!b) throw new AppError("Batch not found.");
  if (b.quantity < input.quantity) throw new AppError(`Only ${b.quantity} left in this batch.`);
  const note = [labelOf(RETURN_REASONS, input.reason), input.note].filter(Boolean).join(": ");
  await addMove(tx, clinicId, { batchId: b.id, kind: "return", delta: -input.quantity, reason: input.reason, note }, actorId);
  // Usable stock goes back on the store's shelf; expired, damaged or recalled stock does not.
  if (input.toLocationId && ["unused", "wrong_item", "short"].includes(input.reason)) {
    const to = await batchFor(tx, clinicId, { itemId: b.itemId, locationId: input.toLocationId, batchNo: b.batchNo, expiry: b.expiry });
    await addMove(tx, clinicId, { batchId: to.id, kind: "transfer_in", delta: input.quantity, reason: input.reason, note: "Returned from ward" }, actorId);
  }
}

export async function reportDamage(tx: Tx, clinicId: string, input: { batchId: string; quantity: number; reason: string; note?: string | null }, actorId: string) {
  const [row] = await tx.select({ b: wardBatches, name: wardItems.name, price: wardItems.price }).from(wardBatches).innerJoin(wardItems, eq(wardItems.id, wardBatches.itemId)).where(eq(wardBatches.id, input.batchId)).limit(1);
  if (!row) throw new AppError("Batch not found.");
  if (row.b.quantity < input.quantity) throw new AppError(`Only ${row.b.quantity} left in this batch.`);
  return requestApproval(
    tx,
    clinicId,
    {
      kind: "stock_writeoff",
      subjectType: "ward_batch",
      subjectId: row.b.id,
      title: `Write off ${input.quantity} × ${row.name} (batch ${row.b.batchNo})`,
      amount: fromMinor(toMinor(row.price) * input.quantity),
      reason: [labelOf(COUNT_REASONS, input.reason), input.note].filter(Boolean).join(": "),
      payload: { quantity: input.quantity, reason: input.reason },
      href: "/ward-stock?tab=expiry",
    },
    actorId,
  );
}

onApproved("stock_writeoff", async (tx, clinicId, approval, actorId) => {
  const p = approval.payload as { quantity: number; reason: string };
  const [b] = await tx.select().from(wardBatches).where(eq(wardBatches.id, approval.subjectId)).for("update").limit(1);
  if (!b) throw new AppError("Batch not found.");
  const qty = Math.min(p.quantity, b.quantity);
  if (qty > 0) await addMove(tx, clinicId, { batchId: b.id, kind: "damage", delta: -qty, reason: p.reason, note: approval.reason }, actorId);
});

export async function recallBatch(tx: Tx, clinicId: string, batchId: string, actorId: string) {
  const [b] = await tx.select({ b: wardBatches, name: wardItems.name }).from(wardBatches).innerJoin(wardItems, eq(wardItems.id, wardBatches.itemId)).where(eq(wardBatches.id, batchId)).limit(1);
  if (!b) throw new AppError("Batch not found.");
  // Every store's batch with the same number is recalled.
  await tx.update(wardBatches).set({ isRecalled: true }).where(and(eq(wardBatches.itemId, b.b.itemId), eq(wardBatches.batchNo, b.b.batchNo)));
  await notify(tx, clinicId, { permission: "wardstock:use", priority: "high", title: `Recall: ${b.name} batch ${b.b.batchNo}. Do not use; return it to the store.`, href: "/ward-stock?tab=expiry" });
  await logEvent(tx, clinicId, actorId, { subjectType: "batch", subjectId: batchId, kind: "batch_recalled", text: `${b.name} batch ${b.b.batchNo} recalled` });
}

// ---------------------------------------------------------------------------
// Indents and branch transfers
// ---------------------------------------------------------------------------

export type IndentLine = { itemId: string; name: string; requested: number; approved?: number; issued?: { batchId: string; batchNo: string; expiry: string | null; qty: number }[]; received?: number };

export async function raiseIndent(tx: Tx, clinicId: string, input: { kind: "ward" | "branch"; fromLocationId: string; toLocationId: string; priority: string; lines: { itemId: string; quantity: number }[]; note?: string | null; submit: boolean; autoRaised?: boolean }, actorId: string, today: string) {
  if (input.fromLocationId === input.toLocationId) throw new AppError("Choose two different stores.");
  const lines = input.lines.filter((l) => l.quantity > 0);
  if (lines.length === 0) throw new AppError("Add at least one item.");
  const names = await tx.select({ id: wardItems.id, name: wardItems.name }).from(wardItems).where(inArray(wardItems.id, lines.map((l) => l.itemId)));
  const number = await hospitalNumber(tx, clinicId, "indent", today);
  const [row] = await tx
    .insert(indents)
    .values({
      clinicId,
      number,
      kind: input.kind,
      fromLocationId: input.fromLocationId,
      toLocationId: input.toLocationId,
      priority: input.priority,
      status: input.submit ? "submitted" : "draft",
      lines: lines.map((l): IndentLine => ({ itemId: l.itemId, name: names.find((n) => n.id === l.itemId)?.name ?? "Item", requested: l.quantity })),
      note: input.note ?? null,
      autoRaised: input.autoRaised ?? false,
      createdBy: actorId,
    })
    .returning({ id: indents.id });
  if (input.submit) await notify(tx, clinicId, { permission: "wardstock:manage", priority: input.priority === "routine" ? "normal" : "high", title: `${input.kind === "branch" ? "Branch transfer" : "Indent"} ${number} (${input.priority})`, href: `/ward-stock?tab=${input.kind === "branch" ? "transfers" : "indents"}` });
  return { id: row.id, number };
}

/** Below the reorder level with no open indent: raise one up to par from the branch store. */
async function autoIndent(tx: Tx, clinicId: string, locationId: string, itemId: string, actorId: string, today: string) {
  const [lvl] = await tx.select().from(wardItemLevels).where(and(eq(wardItemLevels.itemId, itemId), eq(wardItemLevels.locationId, locationId))).limit(1);
  if (!lvl || lvl.parLevel <= 0) return;
  const batches = await tx.select().from(wardBatches).where(and(eq(wardBatches.itemId, itemId), eq(wardBatches.locationId, locationId)));
  const onHand = batches.filter((b) => !b.isRecalled && !(b.expiry && b.expiry < today)).reduce((s, b) => s + b.quantity, 0);
  if (onHand > lvl.reorderLevel) return;
  const open = await tx.select({ lines: indents.lines }).from(indents).where(and(eq(indents.fromLocationId, locationId), inArray(indents.status, ["draft", "submitted", "approved", "partly_issued", "issued"])));
  if (open.some((o) => (o.lines as IndentLine[]).some((l) => l.itemId === itemId))) return;
  const [loc] = await tx.select({ parentId: hospitalLocations.parentId }).from(hospitalLocations).where(eq(hospitalLocations.id, locationId)).limit(1);
  const branch = await branchOf(tx, loc?.parentId ?? null);
  if (!branch) return;
  await raiseIndent(tx, clinicId, { kind: "ward", fromLocationId: locationId, toLocationId: branch, priority: onHand <= 0 ? "urgent" : "routine", lines: [{ itemId, quantity: lvl.parLevel - onHand }], note: "Raised automatically: below reorder level", submit: true, autoRaised: true }, actorId, today);
}

async function branchOf(tx: Tx, id: string | null): Promise<string | null> {
  let cur = id;
  for (let i = 0; i < 6 && cur; i++) {
    const [l] = await tx.select({ id: hospitalLocations.id, kind: hospitalLocations.kind, parentId: hospitalLocations.parentId }).from(hospitalLocations).where(eq(hospitalLocations.id, cur)).limit(1);
    if (!l) return null;
    if (l.kind === "branch") return l.id;
    cur = l.parentId;
  }
  return null;
}

async function indentForUpdate(tx: Tx, id: string) {
  const [i] = await tx.select().from(indents).where(eq(indents.id, id)).for("update").limit(1);
  if (!i) throw new AppError("Indent not found.");
  return { ...i, lines: (i.lines as IndentLine[]) ?? [] };
}

export async function submitIndent(tx: Tx, clinicId: string, id: string, actorId: string) {
  const i = await indentForUpdate(tx, id);
  flow(i.status, "submitted");
  await tx.update(indents).set({ status: "submitted", updatedAt: new Date() }).where(eq(indents.id, id));
  await notify(tx, clinicId, { permission: "wardstock:manage", priority: i.priority === "routine" ? "normal" : "high", title: `Indent ${i.number} submitted`, href: "/ward-stock?tab=indents" });
  void actorId;
}

export async function decideIndent(tx: Tx, clinicId: string, id: string, input: { approve: boolean; reason?: string | null; quantities?: Record<string, number> }, actorId: string) {
  const i = await indentForUpdate(tx, id);
  const to = input.approve ? "approved" : "rejected";
  flow(i.status, to);
  if (!input.approve && !input.reason) throw new AppError("Give the reason for rejecting.");
  const lines = i.lines.map((l) => ({ ...l, approved: input.approve ? Math.max(0, input.quantities?.[l.itemId] ?? l.requested) : 0 }));
  await tx.update(indents).set({ status: to, lines, statusReason: input.reason ?? null, approvedBy: actorId, updatedAt: new Date() }).where(eq(indents.id, id));
  await notify(tx, clinicId, { userId: i.createdBy, priority: "normal", title: `Indent ${i.number} ${to}`, href: "/ward-stock?tab=indents" });
}

/** The store issues FEFO: stock leaves the store now and is in transit until the ward receives it. */
export async function issueIndent(tx: Tx, clinicId: string, id: string, actorId: string, today: string) {
  const i = await indentForUpdate(tx, id);
  const lines: IndentLine[] = [];
  let short = false;
  let any = false;
  for (const l of i.lines) {
    const want = (l.approved ?? l.requested) - (l.issued ?? []).reduce((s, x) => s + x.qty, 0);
    const issued = [...(l.issued ?? [])];
    if (want > 0) {
      const batches = await tx.select().from(wardBatches).where(and(eq(wardBatches.itemId, l.itemId), eq(wardBatches.locationId, i.toLocationId))).for("update");
      const picks = pickFefo(batches, want, today);
      for (const p of picks) {
        await addMove(tx, clinicId, { batchId: p.batch.id, kind: "transfer_out", delta: -p.take, indentId: id, note: `Indent ${i.number}` }, actorId);
        issued.push({ batchId: p.batch.id, batchNo: p.batch.batchNo, expiry: p.batch.expiry, qty: p.take });
        any = true;
      }
      if (picks.reduce((s, p) => s + p.take, 0) < want) short = true;
    }
    lines.push({ ...l, issued });
  }
  if (!any) throw new AppError("The store has no usable stock for this indent.");
  const status = short ? "partly_issued" : "issued";
  flow(i.status, status);
  await tx.update(indents).set({ status, lines, issuedBy: actorId, updatedAt: new Date() }).where(eq(indents.id, id));
  await notify(tx, clinicId, { userId: i.createdBy, permission: i.kind === "branch" ? "wardstock:manage" : null, priority: "normal", title: `Indent ${i.number} ${short ? "partly issued" : "issued"}: receive it on the ward`, href: "/ward-stock?tab=indents" });
}

/** The ward counts what arrived. Short receipt is a discrepancy for the store to look into. */
export async function receiveIndent(tx: Tx, clinicId: string, id: string, input: { received: Record<string, number>; note?: string | null }, actorId: string) {
  const i = await indentForUpdate(tx, id);
  if (!["issued", "partly_issued"].includes(i.status)) throw new AppError("Nothing has been issued on this indent.");
  let shortAll = false;
  const lines: IndentLine[] = [];
  for (const l of i.lines) {
    const sent = (l.issued ?? []).reduce((s, x) => s + x.qty, 0);
    const already = l.received ?? 0;
    const pending = sent - already;
    const got = Math.min(pending, Math.max(0, input.received[l.itemId] ?? pending));
    if (got < pending) shortAll = true;
    // Put the received quantity into ward batches, batch by batch, in issue order.
    let left = got;
    let skip = already;
    for (const x of l.issued ?? []) {
      let q = x.qty;
      const s = Math.min(skip, q);
      skip -= s;
      q -= s;
      const take = Math.min(q, left);
      if (take > 0) {
        const b = await batchFor(tx, clinicId, { itemId: l.itemId, locationId: i.fromLocationId, batchNo: x.batchNo, expiry: x.expiry });
        await addMove(tx, clinicId, { batchId: b.id, kind: "transfer_in", delta: take, indentId: id, note: `Indent ${i.number}` }, actorId);
        left -= take;
      }
    }
    lines.push({ ...l, received: already + got });
  }
  const status = shortAll ? "discrepancy" : "received";
  flow(i.status, status);
  await tx.update(indents).set({ status, lines, receivedBy: actorId, statusReason: input.note ?? (shortAll ? "Received less than issued" : null), updatedAt: new Date() }).where(eq(indents.id, id));
  if (shortAll) await notify(tx, clinicId, { permission: "wardstock:manage", priority: "high", title: `Indent ${i.number}: received less than issued`, href: "/ward-stock?tab=indents" });
}

export async function closeIndent(tx: Tx, clinicId: string, id: string, input: { status: "closed" | "cancelled"; reason?: string | null }, actorId: string) {
  const i = await indentForUpdate(tx, id);
  flow(i.status, input.status);
  if (i.status === "discrepancy" && !input.reason) throw new AppError("Say how the discrepancy was resolved.");
  await tx.update(indents).set({ status: input.status, statusReason: input.reason ?? i.statusReason, updatedAt: new Date() }).where(eq(indents.id, id));
  void clinicId;
  void actorId;
}

export async function listIndents(tx: Tx, kind: "ward" | "branch") {
  const from = sql<string>`(select name from app.hospital_locations l where l.id = ${indents.fromLocationId})`;
  const to = sql<string>`(select name from app.hospital_locations l where l.id = ${indents.toLocationId})`;
  const rows = await tx.select({ i: indents, fromName: from, toName: to, by: { title: users.title, firstName: users.firstName, lastName: users.lastName } }).from(indents).leftJoin(users, eq(users.id, indents.createdBy)).where(eq(indents.kind, kind)).orderBy(desc(indents.createdAt)).limit(200);
  return rows.map((r) => ({ ...r.i, lines: (r.i.lines as IndentLine[]) ?? [], fromName: r.fromName, toName: r.toName, byName: personName(r.by), statusLabel: INDENT_STATUS_LABELS[r.i.status] ?? r.i.status }));
}

// ---------------------------------------------------------------------------
// Counts
// ---------------------------------------------------------------------------

type CountLine = { batchId: string; label: string; system: number; counted: number | null; reason: string | null };

export async function startCount(tx: Tx, clinicId: string, locationId: string, actorId: string) {
  const [open] = await tx.select({ id: wardStockCounts.id }).from(wardStockCounts).where(and(eq(wardStockCounts.locationId, locationId), inArray(wardStockCounts.status, ["open", "submitted"]))).limit(1);
  if (open) throw new AppError("A count is already open for this store.");
  const batches = await tx
    .select({ id: wardBatches.id, qty: wardBatches.quantity, label: sql<string>`${wardItems.name} || ' · ' || ${wardBatches.batchNo}` })
    .from(wardBatches)
    .innerJoin(wardItems, eq(wardItems.id, wardBatches.itemId))
    .where(and(eq(wardBatches.locationId, locationId), gt(wardBatches.quantity, 0)))
    .orderBy(asc(wardItems.name));
  if (batches.length === 0) throw new AppError("There is no stock in this store to count.");
  const lines: CountLine[] = batches.map((b) => ({ batchId: b.id, label: b.label, system: b.qty, counted: null, reason: null }));
  const [row] = await tx.insert(wardStockCounts).values({ clinicId, locationId, lines, startedBy: actorId }).returning({ id: wardStockCounts.id });
  return row;
}

export async function submitCount(tx: Tx, clinicId: string, id: string, input: { counted: Record<string, number>; reasons: Record<string, string> }, actorId: string) {
  const [c] = await tx.select().from(wardStockCounts).where(eq(wardStockCounts.id, id)).for("update").limit(1);
  if (!c || c.status !== "open") throw new AppError("This count is not open.");
  const lines = (c.lines as CountLine[]).map((l) => ({ ...l, counted: input.counted[l.batchId] ?? l.system, reason: input.reasons[l.batchId] || null }));
  const diffs = lines.filter((l) => l.counted !== l.system);
  const missing = diffs.find((l) => !l.reason);
  if (missing) throw new AppError(`Give a reason for the difference on ${missing.label}.`);
  if (diffs.length === 0) {
    await tx.update(wardStockCounts).set({ status: "approved", lines, submittedAt: new Date() }).where(eq(wardStockCounts.id, id));
    return { approval: false };
  }
  // Saved first: applying the adjustment reads the counted lines back.
  await tx.update(wardStockCounts).set({ status: "submitted", lines, submittedAt: new Date() }).where(eq(wardStockCounts.id, id));
  const a = await requestApproval(tx, clinicId, { kind: "count_adjustment", subjectType: "stock_count", subjectId: id, title: `Stock count: ${diffs.length} difference(s)`, reason: diffs.map((d) => `${d.label}: ${d.system} → ${d.counted} (${labelOf(COUNT_REASONS, d.reason!)})`).join("; ").slice(0, 300), href: "/ward-stock?tab=counts" }, actorId);
  await tx.update(wardStockCounts).set({ approvalId: a.id }).where(eq(wardStockCounts.id, id));
  return { approval: !a.applied };
}

onApproved("count_adjustment", async (tx, clinicId, approval, actorId) => {
  const [c] = await tx.select().from(wardStockCounts).where(eq(wardStockCounts.id, approval.subjectId)).for("update").limit(1);
  if (!c) throw new AppError("Count not found.");
  for (const l of c.lines as CountLine[]) {
    if (l.counted === null || l.counted === l.system) continue;
    const [b] = await tx.select({ quantity: wardBatches.quantity }).from(wardBatches).where(eq(wardBatches.id, l.batchId)).limit(1);
    // Adjust from what the batch holds now, so moves since the count are kept.
    const delta = l.counted - l.system;
    const safe = b ? Math.max(delta, -b.quantity) : 0;
    if (safe !== 0) await addMove(tx, clinicId, { batchId: l.batchId, kind: "adjust", delta: safe, reason: l.reason, note: "Stock count" }, actorId);
  }
  await tx.update(wardStockCounts).set({ status: "approved" }).where(eq(wardStockCounts.id, c.id));
});

export async function listCounts(tx: Tx) {
  const rows = await tx.select({ c: wardStockCounts, store: hospitalLocations.name, by: { title: users.title, firstName: users.firstName, lastName: users.lastName } }).from(wardStockCounts).innerJoin(hospitalLocations, eq(hospitalLocations.id, wardStockCounts.locationId)).leftJoin(users, eq(users.id, wardStockCounts.startedBy)).orderBy(desc(wardStockCounts.startedAt)).limit(50);
  return rows.map((r) => ({ ...r.c, lines: (r.c.lines as CountLine[]) ?? [], store: r.store, byName: personName(r.by) }));
}

// ---------------------------------------------------------------------------
// Crash carts
// ---------------------------------------------------------------------------

export async function listCarts(tx: Tx) {
  const rows = await tx.select({ c: crashCarts, store: hospitalLocations.name }).from(crashCarts).leftJoin(hospitalLocations, eq(hospitalLocations.id, crashCarts.locationId)).orderBy(asc(crashCarts.name));
  const checks = await tx.select({ k: crashCartChecks, by: { title: users.title, firstName: users.firstName, lastName: users.lastName } }).from(crashCartChecks).leftJoin(users, eq(users.id, crashCartChecks.checkedBy)).orderBy(desc(crashCartChecks.checkedAt)).limit(200);
  return rows.map((r) => ({ ...r.c, store: r.store, checks: checks.filter((k) => k.k.cartId === r.c.id).slice(0, 5).map((k) => ({ ...k.k, byName: personName(k.by) })) }));
}

export async function saveCart(tx: Tx, clinicId: string, input: { name: string; locationId?: string | null; sealNumber?: string | null; checklist: string[] }) {
  const [row] = await tx.insert(crashCarts).values({ clinicId, name: input.name, locationId: input.locationId ?? null, sealNumber: input.sealNumber ?? null, checklist: input.checklist.map((item) => ({ item })) }).returning({ id: crashCarts.id });
  return row;
}

/** kind: check (daily), used (opened at a code), restocked (refilled and sealed again). */
export async function cartCheck(tx: Tx, clinicId: string, cartId: string, input: { kind: "check" | "used" | "restocked"; sealIntact?: boolean; sealNumber?: string | null; note?: string | null }, actorId: string) {
  const [cart] = await tx.select().from(crashCarts).where(eq(crashCarts.id, cartId)).for("update").limit(1);
  if (!cart) throw new AppError("Crash cart not found.");
  if (input.kind === "restocked" && !input.sealNumber) throw new AppError("Enter the new seal number.");
  if (input.kind === "check" && input.sealIntact === false && !input.note) throw new AppError("Say what was found.");
  const status = input.kind === "used" ? "restock_required" : input.kind === "restocked" ? "ready" : input.sealIntact === false ? "seal_broken" : cart.status === "restock_required" ? "restock_required" : "ready";
  await tx.insert(crashCartChecks).values({ clinicId, cartId, kind: input.kind, sealIntact: input.kind === "check" ? (input.sealIntact ?? true) : null, sealNumber: input.sealNumber ?? cart.sealNumber, note: input.note ?? null, checkedBy: actorId });
  await tx.update(crashCarts).set({ status, sealNumber: input.sealNumber ?? cart.sealNumber, lastCheckAt: new Date() }).where(eq(crashCarts.id, cartId));
  if (status !== "ready") await notify(tx, clinicId, { permission: "wardstock:manage", priority: "high", title: `Crash cart ${cart.name}: ${status === "restock_required" ? "restock required" : "seal broken"}`, href: "/ward-stock?tab=carts" });
}

// ---------------------------------------------------------------------------
// Ward medicine requests (ward → pharmacy)
// ---------------------------------------------------------------------------

const MED_FLOW: Record<string, string[]> = { requested: ["issued", "not_available", "closed"], issued: ["received"], received: ["returned", "closed"], not_available: ["closed"], returned: ["closed"] };

export async function requestMedicine(tx: Tx, clinicId: string, input: { admissionId: string; medicine: string; quantity: number; note?: string | null }, actorId: string) {
  const [a] = await tx.select({ status: admissions.status, number: admissions.number }).from(admissions).where(eq(admissions.id, input.admissionId)).limit(1);
  if (!a || a.status !== "admitted") throw new AppError("The patient is not admitted.");
  await tx.insert(wardMedicineRequests).values({ clinicId, admissionId: input.admissionId, medicine: input.medicine, quantity: input.quantity, note: input.note ?? null, requestedBy: actorId });
  await notify(tx, clinicId, { permission: "wardstock:manage", priority: "normal", title: `Ward medicine request for ${a.number}`, href: "/ward-stock?tab=medicines" });
}

export async function updateMedicineRequest(tx: Tx, clinicId: string, id: string, input: { status: string; returnedQuantity?: number | null; note?: string | null }, actorId: string) {
  const [r] = await tx.select().from(wardMedicineRequests).where(eq(wardMedicineRequests.id, id)).for("update").limit(1);
  if (!r) throw new AppError("Request not found.");
  if (!(MED_FLOW[r.status] ?? []).includes(input.status)) throw new AppError(`A ${r.status.replace("_", " ")} request cannot be marked ${input.status.replace("_", " ")}.`);
  if (input.status === "returned" && (!input.returnedQuantity || input.returnedQuantity > r.quantity)) throw new AppError(`Enter how many were returned (up to ${r.quantity}).`);
  await tx
    .update(wardMedicineRequests)
    .set({ status: input.status, returnedQuantity: input.status === "returned" ? input.returnedQuantity! : r.returnedQuantity, note: input.note ?? r.note, updatedBy: actorId, updatedAt: new Date() })
    .where(eq(wardMedicineRequests.id, id));
  if (input.status === "issued" || input.status === "not_available") await notify(tx, clinicId, { userId: r.requestedBy, priority: input.status === "not_available" ? "high" : "normal", title: `Medicine request ${input.status === "issued" ? "issued: receive it on the ward" : "not available"}`, href: "/ward-stock?tab=medicines" });
}

export async function listMedicineRequests(tx: Tx, openOnly: boolean) {
  const rows = await tx
    .select({ r: wardMedicineRequests, number: admissions.number, p: { firstName: patients.firstName, lastName: patients.lastName, mrn: patients.mrn }, by: { title: users.title, firstName: users.firstName, lastName: users.lastName } })
    .from(wardMedicineRequests)
    .innerJoin(admissions, eq(admissions.id, wardMedicineRequests.admissionId))
    .innerJoin(patients, eq(patients.id, admissions.patientId))
    .leftJoin(users, eq(users.id, wardMedicineRequests.requestedBy))
    .where(openOnly ? ne(wardMedicineRequests.status, "closed") : undefined)
    .orderBy(desc(wardMedicineRequests.createdAt))
    .limit(200);
  return rows.map((r) => ({ ...r.r, admissionNumber: r.number, patientName: displayPatientName(r.p), mrn: r.p.mrn, byName: personName(r.by) }));
}

export async function admittedOptions(tx: Tx) {
  const rows = await tx.select({ id: admissions.id, number: admissions.number, p: { firstName: patients.firstName, lastName: patients.lastName } }).from(admissions).innerJoin(patients, eq(patients.id, admissions.patientId)).where(eq(admissions.status, "admitted")).orderBy(asc(admissions.number));
  return rows.map((r) => ({ value: r.id, label: `${displayPatientName(r.p)} · ${r.number}` }));
}

export async function stockValueAt(tx: Tx) {
  const rows = await tx.select({ cat: wardItems.category, v: sql<string>`sum(${wardBatches.quantity} * ${wardItems.price})::text` }).from(wardBatches).innerJoin(wardItems, eq(wardItems.id, wardBatches.itemId)).where(and(gt(wardBatches.quantity, 0), eq(wardBatches.isRecalled, false))).groupBy(wardItems.category);
  return rows;
}
