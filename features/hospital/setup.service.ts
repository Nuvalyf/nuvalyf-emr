import "server-only";

// Phase 0: hospital setup. Locations (branch → block → floor → ward → room),
// bed details, tariffs and packages, payers, and the validation report that
// must pass before the module is published.
import { and, asc, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import type { Tx } from "@/lib/db";
import { bedCategories, bedDetails, beds, bedStays, hospitalLocations, payers, tariffPackages, tariffs, users, userRoles, roles, wardItems, wardItemLevels } from "@/lib/db/schema";
import { AppError, pgError } from "@/lib/errors";
import { getHospitalSettings, logEvent, patchHospitalSettings } from "./common.service";
import { bedSuitsWard } from "./hospital-rules";
import { FEATURE_MODULE, wardTypeOf } from "./lists";
import { clinicModules } from "@/features/auth/clinic-modules.service";
import type { ModuleKey } from "@/lib/access/modules";
import { LOCATION_KINDS } from "@/lib/db/schema";

const CHILD_KIND: Record<string, string> = { branch: "block", block: "floor", floor: "ward", ward: "room" };

function duplicate(error: unknown, message: string): never {
  if (pgError(error)?.code === "23505") throw new AppError(message);
  throw error;
}

// ---------------------------------------------------------------------------
// Locations
// ---------------------------------------------------------------------------

export async function listLocations(tx: Tx) {
  return tx.select().from(hospitalLocations).orderBy(asc(hospitalLocations.kind), asc(hospitalLocations.name));
}

export type LocationNode = typeof hospitalLocations.$inferSelect & { children: LocationNode[]; path: string };

/** The location tree with a "Branch / Block / Floor / Ward" path on each node. */
export function locationTree(rows: (typeof hospitalLocations.$inferSelect)[]): { roots: LocationNode[]; byId: Map<string, LocationNode> } {
  const byId = new Map<string, LocationNode>(rows.map((r) => [r.id, { ...r, children: [], path: r.name }]));
  const roots: LocationNode[] = [];
  for (const node of byId.values()) {
    const parent = node.parentId ? byId.get(node.parentId) : undefined;
    if (parent) parent.children.push(node);
    else roots.push(node);
  }
  const order = (a: LocationNode, b: LocationNode) => a.name.localeCompare(b.name, undefined, { numeric: true });
  const walk = (n: LocationNode, prefix: string) => {
    n.path = prefix ? `${prefix} / ${n.name}` : n.name;
    n.children.sort(order).forEach((c) => walk(c, n.path));
  };
  roots.sort(order).forEach((r) => walk(r, ""));
  return { roots, byId };
}

export type LocationInput = {
  parentId: string | null;
  kind: string;
  name: string;
  code?: string | null;
  wardType?: string | null;
  roomTier?: string | null;
  specialities?: string[];
  genderRule?: string | null;
  ageGroup?: string | null;
  nurseStation?: string | null;
  phoneExtension?: string | null;
};

export async function saveLocation(tx: Tx, clinicId: string, id: string | null, input: LocationInput) {
  if (!(LOCATION_KINDS as readonly string[]).includes(input.kind)) throw new AppError("Choose what this is.");
  if (input.parentId) {
    const [parent] = await tx.select().from(hospitalLocations).where(eq(hospitalLocations.id, input.parentId)).limit(1);
    if (!parent) throw new AppError("The parent location was not found.");
    if (CHILD_KIND[parent.kind] !== input.kind) throw new AppError(`A ${parent.kind} holds ${CHILD_KIND[parent.kind] ?? "nothing"}s, not ${input.kind}s.`);
  } else if (input.kind !== "branch") {
    throw new AppError("Only a branch sits at the top.");
  }
  if (input.kind === "ward" && !input.wardType) throw new AppError("Pick the ward type.");
  if (input.kind === "ward" && !input.nurseStation) throw new AppError("Name the nurse station for this ward.");
  const values = {
    parentId: input.parentId,
    kind: input.kind,
    name: input.name,
    code: input.code ?? null,
    wardType: input.kind === "ward" ? input.wardType! : null,
    roomTier: input.kind === "room" ? (input.roomTier ?? "general") : null,
    specialities: input.specialities ?? [],
    genderRule: input.genderRule ?? null,
    ageGroup: input.ageGroup ?? null,
    nurseStation: input.nurseStation ?? null,
    phoneExtension: input.phoneExtension ?? null,
    updatedAt: new Date(),
  };
  if (id) {
    const [row] = await tx.update(hospitalLocations).set(values).where(eq(hospitalLocations.id, id)).returning({ id: hospitalLocations.id });
    if (!row) throw new AppError("Location not found.");
    return row;
  }
  const [row] = await tx.insert(hospitalLocations).values({ clinicId, ...values }).returning({ id: hospitalLocations.id });
  return row;
}

export async function setLocationActive(tx: Tx, id: string, isActive: boolean) {
  if (!isActive) {
    const [occupied] = await tx
      .select({ n: sql<number>`count(*)::int` })
      .from(bedDetails)
      .innerJoin(bedStays, and(eq(bedStays.bedId, bedDetails.bedId), isNull(bedStays.endedAt)))
      .where(eq(bedDetails.locationId, id));
    if ((occupied?.n ?? 0) > 0) throw new AppError("A patient is in a bed here. Move them first.");
  }
  await tx.update(hospitalLocations).set({ isActive, updatedAt: new Date() }).where(eq(hospitalLocations.id, id));
}

/** Copies a floor with its wards and rooms (not the beds) under the same block. */
export async function duplicateFloor(tx: Tx, clinicId: string, floorId: string, name: string) {
  const all = await listLocations(tx);
  const { byId } = locationTree(all);
  const floor = byId.get(floorId);
  if (!floor || floor.kind !== "floor") throw new AppError("Choose a floor to duplicate.");
  const copy = async (node: LocationNode, parentId: string, newName?: string) => {
    const { id: _id, children, path: _p, createdAt: _c, updatedAt: _u, clinicId: _cl, ...rest } = node;
    void _id;
    void _p;
    void _c;
    void _u;
    void _cl;
    const [row] = await tx.insert(hospitalLocations).values({ ...rest, clinicId, parentId, name: newName ?? node.name }).returning({ id: hospitalLocations.id });
    for (const child of children) await copy(child, row.id);
    return row.id;
  };
  return copy(floor, floor.parentId!, name);
}

// ---------------------------------------------------------------------------
// Beds
// ---------------------------------------------------------------------------

export type BedSetupInput = {
  categoryId: string;
  locationId: string;
  code: string;
  adjustment?: string | null;
  functionCount?: number | null;
  careSetting?: string | null;
  features?: string[];
  mattress?: string | null;
  initialStatus?: "vacant_ready" | "blocked";
};

async function wardOf(tx: Tx, locationId: string) {
  const [loc] = await tx.select().from(hospitalLocations).where(eq(hospitalLocations.id, locationId)).limit(1);
  if (!loc) throw new AppError("Choose the ward or room.");
  if (loc.kind === "ward") return { ward: loc, room: null };
  if (loc.kind === "room") {
    const [ward] = await tx.select().from(hospitalLocations).where(eq(hospitalLocations.id, loc.parentId!)).limit(1);
    return { ward: ward!, room: loc };
  }
  throw new AppError("A bed goes in a ward or a room.");
}

/** Saves a bed with its hospital details. Returns a warning when the bed type does not suit the ward. */
export async function saveBedWithDetails(tx: Tx, clinicId: string, id: string | null, input: BedSetupInput) {
  const { ward, room } = await wardOf(tx, input.locationId);
  const wardLabel = room ? `${ward.name} ${room.name}` : ward.name;
  let bedId = id;
  try {
    if (id) {
      const [row] = await tx.update(beds).set({ categoryId: input.categoryId, ward: wardLabel, code: input.code }).where(eq(beds.id, id)).returning({ id: beds.id });
      if (!row) throw new AppError("Bed not found.");
    } else {
      const [row] = await tx.insert(beds).values({ clinicId, categoryId: input.categoryId, ward: wardLabel, code: input.code }).returning({ id: beds.id });
      bedId = row.id;
    }
  } catch (error) {
    duplicate(error, `There is already a bed ${input.code}.`);
  }
  const details = {
    locationId: input.locationId,
    adjustment: input.adjustment ?? null,
    functionCount: input.functionCount ?? null,
    careSetting: input.careSetting ?? "standard",
    features: input.features ?? [],
    mattress: input.mattress ?? null,
    updatedAt: new Date(),
  };
  await tx
    .insert(bedDetails)
    .values({ bedId: bedId!, clinicId, ...details, status: input.initialStatus ?? "vacant_ready" })
    .onConflictDoUpdate({ target: bedDetails.bedId, set: details });
  const warning = bedSuitsWard(details.careSetting, ward.wardType) ? null : `${details.careSetting} beds do not usually suit a ${wardTypeOf(ward.wardType)?.label ?? ward.wardType} ward.`;
  return { id: bedId!, warning };
}

/** Bulk create: prefix + number range, e.g. GW-1 … GW-20. */
export async function bulkCreateBeds(tx: Tx, clinicId: string, input: Omit<BedSetupInput, "code"> & { prefix: string; from: number; to: number }) {
  if (input.to < input.from) throw new AppError("The last number must not be below the first.");
  if (input.to - input.from > 199) throw new AppError("Create at most 200 beds at a time.");
  const made: string[] = [];
  for (let n = input.from; n <= input.to; n++) {
    const code = `${input.prefix}${n}`;
    await saveBedWithDetails(tx, clinicId, null, { ...input, code });
    made.push(code);
  }
  return made;
}

export async function bedSetupList(tx: Tx) {
  const rows = await tx
    .select({ bed: beds, category: bedCategories, details: bedDetails })
    .from(beds)
    .innerJoin(bedCategories, eq(bedCategories.id, beds.categoryId))
    .leftJoin(bedDetails, eq(bedDetails.bedId, beds.id))
    .orderBy(asc(beds.ward), asc(beds.code));
  return rows;
}

export async function moveBed(tx: Tx, bedId: string, locationId: string) {
  const { ward, room } = await wardOf(tx, locationId);
  await tx.update(beds).set({ ward: room ? `${ward.name} ${room.name}` : ward.name }).where(eq(beds.id, bedId));
  await tx.update(bedDetails).set({ locationId, updatedAt: new Date() }).where(eq(bedDetails.bedId, bedId));
}

// ---------------------------------------------------------------------------
// Tariffs, packages, payers
// ---------------------------------------------------------------------------

export type TariffInput = {
  categoryId: string;
  payerId?: string | null;
  branchId?: string | null;
  billingBasis: string;
  dailyRate: string;
  minimumHours: number;
  graceHours: number;
  checkoutTime?: string | null;
  nursingFee: string;
  visitFee: string;
  depositAmount: string;
  isCriticalCare: boolean;
  effectiveFrom: string;
};

/** A tariff is never edited in place: "Edit as new version" adds a row from a date. */
export async function addTariff(tx: Tx, clinicId: string, input: TariffInput, actorId: string) {
  const [row] = await tx.insert(tariffs).values({ clinicId, ...input, payerId: input.payerId ?? null, branchId: input.branchId ?? null, checkoutTime: input.checkoutTime ?? null, createdBy: actorId }).returning({ id: tariffs.id });
  // The hospital rate today also becomes the bed category's rate, which the running bill uses.
  if (!input.payerId && !input.branchId) await tx.update(bedCategories).set({ dailyRate: input.dailyRate }).where(eq(bedCategories.id, input.categoryId));
  return row;
}

export async function retireTariff(tx: Tx, id: string) {
  await tx.update(tariffs).set({ retiredAt: new Date() }).where(and(eq(tariffs.id, id), isNull(tariffs.retiredAt)));
}

export async function listTariffs(tx: Tx) {
  return tx
    .select({ tariff: tariffs, categoryName: bedCategories.name, payerName: payers.name })
    .from(tariffs)
    .innerJoin(bedCategories, eq(bedCategories.id, tariffs.categoryId))
    .leftJoin(payers, eq(payers.id, tariffs.payerId))
    .orderBy(asc(bedCategories.name), desc(tariffs.effectiveFrom));
}

/**
 * The rate that applies: package, then payer tariff, then branch tariff, then
 * hospital tariff (latest effective, not retired), then the category rate.
 */
export async function applicableTariff(tx: Tx, input: { categoryId: string; payerId?: string | null; branchId?: string | null; on: string }) {
  const rows = await tx
    .select()
    .from(tariffs)
    .where(and(eq(tariffs.categoryId, input.categoryId), isNull(tariffs.retiredAt), sql`${tariffs.effectiveFrom} <= ${input.on}`))
    .orderBy(desc(tariffs.effectiveFrom));
  const pick =
    (input.payerId && rows.find((t) => t.payerId === input.payerId)) ||
    (input.branchId && rows.find((t) => !t.payerId && t.branchId === input.branchId)) ||
    rows.find((t) => !t.payerId && !t.branchId) ||
    null;
  if (pick) return { ...pick, source: pick.payerId ? "payer tariff" : pick.branchId ? "branch tariff" : "hospital tariff" };
  const [category] = await tx.select().from(bedCategories).where(eq(bedCategories.id, input.categoryId)).limit(1);
  if (!category) return null;
  return { id: null, categoryId: category.id, billingBasis: "hourly", dailyRate: category.dailyRate, minimumHours: 24, graceHours: 0, nursingFee: "0", visitFee: "0", depositAmount: "0", isCriticalCare: false, source: "category rate" };
}

export async function savePackage(tx: Tx, clinicId: string, id: string | null, input: { name: string; price: string; days: number; inclusions?: string | null; exclusions?: string | null; overrunDailyRate: string; isActive?: boolean }) {
  const values = { ...input, inclusions: input.inclusions ?? null, exclusions: input.exclusions ?? null, isActive: input.isActive ?? true };
  if (id) {
    await tx.update(tariffPackages).set(values).where(eq(tariffPackages.id, id));
    return { id };
  }
  const [row] = await tx.insert(tariffPackages).values({ clinicId, ...values }).returning({ id: tariffPackages.id });
  return row;
}

export const listPackages = (tx: Tx) => tx.select().from(tariffPackages).orderBy(asc(tariffPackages.name));

export async function savePayer(tx: Tx, clinicId: string, id: string | null, input: { name: string; kind: string; nhcxParticipantId?: string | null; onNhcx: boolean; turnaroundHours: number; documents: string[]; isActive?: boolean }) {
  const values = { ...input, nhcxParticipantId: input.nhcxParticipantId ?? null, isActive: input.isActive ?? true };
  try {
    if (id) {
      await tx.update(payers).set(values).where(eq(payers.id, id));
      return { id };
    }
    const [row] = await tx.insert(payers).values({ clinicId, ...values }).returning({ id: payers.id });
    return row;
  } catch (error) {
    duplicate(error, `There is already a payer called ${input.name}.`);
  }
}

export const listPayers = (tx: Tx) => tx.select().from(payers).orderBy(sql`${payers.isActive} desc`, asc(payers.name));

// ---------------------------------------------------------------------------
// Review and publish
// ---------------------------------------------------------------------------

export type Check = { step: string; ok: boolean; blocking: boolean; text: string; href: string };

/** The clinic's own switches, limited to what its plan includes. */
export function planFeatures(features: Record<string, boolean>, modules: ReadonlySet<ModuleKey>): Record<string, boolean> {
  return Object.fromEntries(Object.entries(features).map(([key, on]) => [key, on && (!FEATURE_MODULE[key] || modules.has(FEATURE_MODULE[key]))]));
}

/** The validation report: every "Cannot continue if" rule of the setup. */
export async function setupChecks(tx: Tx, clinicId: string): Promise<Check[]> {
  const cfg = await getHospitalSettings(tx, clinicId);
  const locations = await listLocations(tx);
  const wards = locations.filter((l) => l.kind === "ward" && l.isActive);
  const categories = await tx.select().from(bedCategories).where(eq(bedCategories.isActive, true));
  const tariffRows = await tx.select({ categoryId: tariffs.categoryId }).from(tariffs).where(isNull(tariffs.retiredAt));
  const bedRows = await bedSetupList(tx);
  const staffRoles = await tx
    .select({ key: roles.key, n: sql<number>`count(*)::int` })
    .from(userRoles)
    .innerJoin(roles, eq(roles.id, userRoles.roleId))
    .innerJoin(users, eq(users.id, userRoles.userId))
    .where(eq(users.status, "active"))
    .groupBy(roles.key);
  const items = await tx.select({ id: wardItems.id }).from(wardItems).where(eq(wardItems.isActive, true)).limit(1);
  const levels = await tx.select({ locationId: wardItemLevels.locationId }).from(wardItemLevels);
  const payerRows = await tx.select().from(payers).where(eq(payers.isActive, true));
  const roleCount = (k: string) => staffRoles.find((r) => r.key === k)?.n ?? 0;
  const f = planFeatures(cfg.features, await clinicModules(tx, clinicId));
  const p = cfg.profile;

  const checks: Check[] = [];
  const add = (step: string, ok: boolean, text: string, href: string, blocking = true) => checks.push({ step, ok, blocking, text, href });
  const base = "/settings/hospital";

  add("1. Hospital profile", !!(p.legalName && p.registrationNumber && p.uhidFormat && p.ipFormat), "Legal name, registration number and UHID/IP number formats", `${base}?step=profile`);
  for (const [key, deps] of Object.entries({ nhcx: ["insurance"], hdu: ["icu"] })) {
    if (f[key]) for (const d of deps) add("2. Modules", !!f[d], `${key.toUpperCase()} is on, so ${d} must be on too`, `${base}?step=modules`);
  }
  add("3. Branches and locations", locations.some((l) => l.kind === "branch" && l.isActive), "At least one branch", `${base}?step=locations`);
  add("3. Branches and locations", wards.length > 0, "At least one ward", `${base}?step=locations`);
  for (const w of wards) add("3. Branches and locations", !!(w.wardType && w.nurseStation), `Ward ${w.name} has a type and a nurse station`, `${base}?step=locations`);
  const activeBeds = bedRows.filter((b) => b.bed.isActive);
  add("4. Beds", activeBeds.length > 0, "At least one bed", `${base}?step=beds`);
  add("4. Beds", activeBeds.every((b) => b.details?.locationId), "Every bed is placed in a ward or room", `${base}?step=beds`);
  for (const b of activeBeds) {
    const loc = locations.find((l) => l.id === b.details?.locationId);
    const ward = loc?.kind === "room" ? locations.find((l) => l.id === loc.parentId) : loc;
    if (b.details && !bedSuitsWard(b.details.careSetting, ward?.wardType ?? null)) add("4. Beds", false, `Bed ${b.bed.code}: ${b.details.careSetting} bed in a ${ward?.wardType} ward`, `${base}?step=beds`, false);
  }
  for (const c of categories) add("5. Tariffs", tariffRows.some((t) => t.categoryId === c.id) || Number(c.dailyRate) > 0, `Bed category ${c.name} has a rate`, `${base}?step=tariffs`);
  add("6. Clinical templates", !!cfg.clinical.reviewer, "Alert limits have a named clinical reviewer", `${base}?step=clinical`);
  add("7. Discharge summary", true, "Summary sections and signer role (Doctor, discharge:sign)", "/settings/inpatient");
  if (f.wardStock) {
    add("8. Inventory", items.length > 0, "Ward stock is on: at least one item", "/ward-stock?tab=setup");
    add("8. Inventory", levels.length > 0, "Par and reorder levels set for a store", "/ward-stock?tab=setup", false);
  }
  if (f.nhcx) add("9. Insurance and NHCX", !!cfg.nhcx.testPassedAt, "NHCX is on: connection test passed", `${base}?step=insurance`);
  if (f.insurance) add("9. Insurance and NHCX", payerRows.length > 0, "At least one payer", `${base}?step=insurance`, false);
  if (f.codes) for (const c of cfg.codes) add("10. Operations", (c.responders ?? []).length > 0, `Emergency code ${c.name} has a responder`, `${base}?step=operations`);
  add("11. Staff and access", roleCount("doctor") > 0, "A doctor", "/settings/users");
  add("11. Staff and access", roleCount("nurse") > 0, "A nurse", "/settings/users");
  if (f.housekeeping) add("11. Staff and access", roleCount("housekeeping") + roleCount("nurse") > 0, "Someone for housekeeping tasks", "/settings/users", false);
  if (f.insurance) add("11. Staff and access", roleCount("insurance_officer") + roleCount("clinic_admin") > 0, "Someone for the insurance desk", "/settings/users", false);
  return checks;
}

export async function publishSetup(tx: Tx, clinicId: string, actorId: string) {
  const checks = await setupChecks(tx, clinicId);
  const blocking = checks.filter((c) => !c.ok && c.blocking);
  if (blocking.length) throw new AppError(`Fix ${blocking.length} blocking item(s) first: ${blocking.slice(0, 3).map((c) => c.text).join("; ")}${blocking.length > 3 ? "…" : ""}`);
  await patchHospitalSettings(tx, clinicId, { publishedAt: new Date(), publishedBy: actorId }, actorId);
  await logEvent(tx, clinicId, actorId, { subjectType: "task", subjectId: clinicId, kind: "setup_published", text: "Hospital setup approved and published: module LIVE" });
}

/** A dry run of an admission: is there a doctor, a free bed with a rate, and a nurse to accept? */
export async function testAdmission(tx: Tx) {
  const free = await tx
    .select({ code: beds.code, rate: bedCategories.dailyRate })
    .from(beds)
    .innerJoin(bedCategories, eq(bedCategories.id, beds.categoryId))
    .leftJoin(bedDetails, eq(bedDetails.bedId, beds.id))
    .where(and(eq(beds.isActive, true), sql`coalesce(${bedDetails.status}, 'vacant_ready') = 'vacant_ready'`))
    .limit(1);
  const doctors = await tx.select({ id: users.id }).from(users).innerJoin(userRoles, eq(userRoles.userId, users.id)).innerJoin(roles, eq(roles.id, userRoles.roleId)).where(and(eq(roles.key, "doctor"), eq(users.status, "active"))).limit(1);
  const nurses = await tx.select({ id: users.id }).from(users).innerJoin(userRoles, eq(userRoles.userId, users.id)).innerJoin(roles, eq(roles.id, userRoles.roleId)).where(and(inArray(roles.key, ["nurse"]), eq(users.status, "active"))).limit(1);
  const steps = [
    { text: "A consultant can be chosen", ok: doctors.length > 0 },
    { text: free.length ? `Bed ${free[0].code} is free with a rate` : "A free bed with a rate", ok: free.length > 0 && Number(free[0].rate) > 0 },
    { text: "A nurse can accept the patient", ok: nurses.length > 0 },
  ];
  return { ok: steps.every((s) => s.ok), steps };
}
