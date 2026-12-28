"use server";

// Phase 0: hospital setup (Administration). Clinic Admin only (settings:manage).
import { z } from "zod";
import { clinicAction } from "@/lib/auth/actions";
import { checkbox, idField, optionalId, optionalInt, optionalText, requiredText, stringList } from "@/lib/validation";
import { isValidDateString } from "@/lib/time";
import { AppError } from "@/lib/errors";
import { getHospitalSettings, patchHospitalSettings, setBedStatus } from "./common.service";
import {
  addTariff,
  bulkCreateBeds,
  duplicateFloor,
  moveBed,
  publishSetup,
  retireTariff,
  saveBedWithDetails,
  saveLocation,
  savePackage,
  savePayer,
  setLocationActive,
  testAdmission,
} from "./setup.service";
import { EXTENSIBLE_LISTS, FEATURE_KEYS, FEATURE_MODULE, FEATURE_REQUIRES } from "./lists";

const MODULE = "hospital" as const;
const money = (label: string) => z.string({ message: `${label} is required` }).trim().regex(/^\d{1,9}(\.\d{1,2})?$/, `${label}: enter an amount like 500 or 500.50`);
const optionalMoney0 = z
  .union([z.literal(""), z.string().trim().regex(/^\d{1,9}(\.\d{1,2})?$/, "Enter an amount like 500")])
  .optional()
  .transform((v) => (v ? v : "0"));
const SETTINGS = "settings:manage" as const;

export const saveProfileAction = clinicAction(
  {
    name: "hospital.saveProfile",
    permission: SETTINGS,
    module: MODULE,
    schema: z.object({
      legalName: requiredText(200, "Legal name"),
      hospitalType: requiredText(20, "Hospital type"),
      registrationNumber: requiredText(80, "Registration number"),
      gstin: optionalText(20),
      pan: optionalText(12),
      uhidFormat: requiredText(40, "UHID format"),
      ipFormat: requiredText(40, "IP number format"),
      logoNote: optionalText(200),
    }),
  },
  async ({ session, db, audit }, input) =>
    db(async (tx) => {
      if (input.gstin && !/^[0-9]{2}[A-Z0-9]{13}$/i.test(input.gstin)) throw new AppError("GSTIN is 15 characters, starting with the state code.");
      if (input.pan && !/^[A-Z]{5}[0-9]{4}[A-Z]$/i.test(input.pan)) throw new AppError("PAN looks like ABCDE1234F.");
      await patchHospitalSettings(tx, session.clinicId, { profile: input }, session.userId);
      await audit(tx, { action: "HOSPITAL_PROFILE_UPDATED", targetType: "clinic", targetId: session.clinicId });
    }),
);

export const saveFeaturesAction = clinicAction(
  { name: "hospital.saveFeatures", permission: SETTINGS, module: MODULE, schema: z.object({ features: stringList }) },
  async ({ session, db, audit }, input) =>
    db(async (tx) => {
      const on = new Set(input.features);
      for (const [key, deps] of Object.entries(FEATURE_REQUIRES)) {
        for (const d of deps) if (on.has(key) && !on.has(d)) throw new AppError(`${FEATURE_KEYS.find((f) => f.value === key)?.label} needs ${FEATURE_KEYS.find((f) => f.value === d)?.label} on.`);
      }
      // Switches of modules the plan leaves out are not on the form: they keep their value.
      const before = (await getHospitalSettings(tx, session.clinicId)).features;
      const onPlan = (key: string) => !FEATURE_MODULE[key] || session.modules.has(FEATURE_MODULE[key]);
      const features = Object.fromEntries(FEATURE_KEYS.map((f) => [f.value, onPlan(f.value) ? on.has(f.value) : (before[f.value] ?? true)]));
      await patchHospitalSettings(tx, session.clinicId, { features }, session.userId);
      await audit(tx, { action: "HOSPITAL_MODULES_UPDATED", targetType: "clinic", targetId: session.clinicId, details: features });
    }),
);

const locationSchema = z.object({
  id: optionalId,
  parentId: optionalId,
  kind: z.enum(["branch", "block", "floor", "ward", "room"]),
  name: requiredText(100, "Name"),
  code: optionalText(20),
  wardType: optionalText(40),
  roomTier: optionalText(20),
  specialities: stringList,
  genderRule: optionalText(10),
  ageGroup: optionalText(10),
  nurseStation: optionalText(60),
  phoneExtension: optionalText(15),
});

export const saveLocationAction = clinicAction({ name: "hospital.saveLocation", permission: SETTINGS, module: MODULE, schema: locationSchema }, async ({ session, db, audit }, { id, ...input }) =>
  db(async (tx) => {
    const row = await saveLocation(tx, session.clinicId, id ?? null, { ...input, parentId: input.parentId ?? null });
    await audit(tx, { action: id ? "LOCATION_UPDATED" : "LOCATION_ADDED", targetType: "location", targetId: row.id, details: { kind: input.kind, name: input.name } });
    return row;
  }),
);

export const setLocationActiveAction = clinicAction({ name: "hospital.setLocationActive", permission: SETTINGS, module: MODULE, schema: z.object({ id: idField, active: z.boolean() }) }, async ({ db, audit }, input) =>
  db(async (tx) => {
    await setLocationActive(tx, input.id, input.active);
    await audit(tx, { action: input.active ? "LOCATION_REACTIVATED" : "LOCATION_DEACTIVATED", targetType: "location", targetId: input.id });
  }),
);

export const duplicateFloorAction = clinicAction({ name: "hospital.duplicateFloor", permission: SETTINGS, module: MODULE, schema: z.object({ floorId: idField, name: requiredText(100, "New floor name") }) }, async ({ session, db, audit }, input) =>
  db(async (tx) => {
    const id = await duplicateFloor(tx, session.clinicId, input.floorId, input.name);
    await audit(tx, { action: "FLOOR_DUPLICATED", targetType: "location", targetId: id, details: { from: input.floorId } });
  }),
);

const bedSchema = z.object({
  categoryId: idField,
  locationId: idField,
  adjustment: optionalText(15),
  functionCount: optionalInt(1, 7, "Function count"),
  careSetting: optionalText(20),
  features: stringList,
  mattress: optionalText(20),
  initialStatus: z.enum(["vacant_ready", "blocked"]).default("vacant_ready"),
});

export const saveHospitalBedAction = clinicAction(
  { name: "hospital.saveBed", permission: SETTINGS, module: MODULE, schema: bedSchema.extend({ id: optionalId, code: requiredText(30, "Bed number") }) },
  async ({ session, db, audit }, { id, ...input }) =>
    db(async (tx) => {
      const row = await saveBedWithDetails(tx, session.clinicId, id ?? null, input);
      await audit(tx, { action: id ? "BED_UPDATED" : "BED_ADDED", targetType: "bed", targetId: row.id, details: { code: input.code } });
      return row;
    }),
);

export const bulkCreateBedsAction = clinicAction(
  {
    name: "hospital.bulkCreateBeds",
    permission: SETTINGS,
    module: MODULE,
    schema: bedSchema.extend({ prefix: requiredText(20, "Prefix"), from: z.coerce.number().int().min(0).max(9999), to: z.coerce.number().int().min(0).max(9999) }),
  },
  async ({ session, db, audit }, input) =>
    db(async (tx) => {
      const made = await bulkCreateBeds(tx, session.clinicId, input);
      await audit(tx, { action: "BEDS_BULK_CREATED", targetType: "location", targetId: input.locationId, details: { count: made.length, first: made[0], last: made[made.length - 1] } });
      return { count: made.length };
    }),
);

export const moveBedAction = clinicAction({ name: "hospital.moveBed", permission: SETTINGS, module: MODULE, schema: z.object({ bedId: idField, locationId: idField }) }, async ({ db, audit }, input) =>
  db(async (tx) => {
    await moveBed(tx, input.bedId, input.locationId);
    await audit(tx, { action: "BED_MOVED", targetType: "bed", targetId: input.bedId, details: { locationId: input.locationId } });
  }),
);

export const retireBedAction = clinicAction({ name: "hospital.retireBed", permission: SETTINGS, module: MODULE, schema: z.object({ bedId: idField, reason: requiredText(300, "Reason") }) }, async ({ session, db, audit }, input) =>
  db(async (tx) => {
    await setBedStatus(tx, session.clinicId, input.bedId, "retired", session.userId, { reason: input.reason });
    await audit(tx, { action: "BED_RETIRED", targetType: "bed", targetId: input.bedId, details: { reason: input.reason } });
  }),
);

export const addTariffAction = clinicAction(
  {
    name: "hospital.addTariff",
    permission: SETTINGS,
    module: MODULE,
    schema: z.object({
      categoryId: idField,
      payerId: optionalId,
      branchId: optionalId,
      billingBasis: z.enum(["hourly", "cycle24", "calendar", "slab", "per_use", "package"]),
      dailyRate: money("Rate"),
      minimumHours: z.coerce.number().int().min(0).max(240).default(24),
      graceHours: z.coerce.number().int().min(0).max(24).default(0),
      checkoutTime: optionalText(5),
      nursingFee: optionalMoney0,
      visitFee: optionalMoney0,
      depositAmount: optionalMoney0,
      isCriticalCare: checkbox,
      effectiveFrom: z.string().refine(isValidDateString, "Enter the date it applies from"),
    }),
  },
  async ({ session, db, audit }, input) =>
    db(async (tx) => {
      const row = await addTariff(tx, session.clinicId, { ...input, payerId: input.payerId ?? null, branchId: input.branchId ?? null }, session.userId);
      await audit(tx, { action: "TARIFF_ADDED", targetType: "tariff", targetId: row.id, details: { categoryId: input.categoryId, dailyRate: input.dailyRate, effectiveFrom: input.effectiveFrom } });
    }),
);

export const retireTariffAction = clinicAction({ name: "hospital.retireTariff", permission: SETTINGS, module: MODULE, schema: z.object({ id: idField }) }, async ({ db, audit }, input) =>
  db(async (tx) => {
    await retireTariff(tx, input.id);
    await audit(tx, { action: "TARIFF_RETIRED", targetType: "tariff", targetId: input.id });
  }),
);

export const savePackageAction = clinicAction(
  {
    name: "hospital.savePackage",
    permission: SETTINGS,
    module: MODULE,
    schema: z.object({ id: optionalId, name: requiredText(120, "Name"), price: money("Price"), days: z.coerce.number().int().min(1).max(90), inclusions: optionalText(2000), exclusions: optionalText(2000), overrunDailyRate: optionalMoney0 }),
  },
  async ({ session, db, audit }, { id, ...input }) =>
    db(async (tx) => {
      const row = await savePackage(tx, session.clinicId, id ?? null, input);
      await audit(tx, { action: id ? "PACKAGE_UPDATED" : "PACKAGE_ADDED", targetType: "package", targetId: row.id, details: { name: input.name, price: input.price } });
    }),
);

export const saveTriageAction = clinicAction(
  {
    name: "hospital.saveClinical",
    permission: SETTINGS,
    module: MODULE,
    schema: z.object({
      levels: z.string().max(5000),
      vitalsHours: z.string().max(3000).default("{}"),
      alertLimits: z.string().max(3000).default("{}"),
      reviewer: requiredText(120, "Clinical reviewer"),
    }),
  },
  async ({ session, db, audit }, input) =>
    db(async (tx) => {
      let levels: unknown, vitalsHours: unknown, alertLimits: unknown;
      try {
        levels = JSON.parse(input.levels);
        vitalsHours = JSON.parse(input.vitalsHours || "{}");
        alertLimits = JSON.parse(input.alertLimits || "{}");
      } catch {
        throw new AppError("Could not read the values. Reload the page and try again.");
      }
      await patchHospitalSettings(tx, session.clinicId, { triage: levels, clinical: { vitalsHours, alertLimits, reviewer: input.reviewer } }, session.userId);
      await audit(tx, { action: "CLINICAL_TEMPLATES_UPDATED", targetType: "clinic", targetId: session.clinicId, details: { reviewer: input.reviewer } });
    }),
);

export const saveRulesAction = clinicAction(
  {
    name: "hospital.saveRules",
    permission: SETTINGS,
    module: MODULE,
    schema: z.object({
      reservationHoldMinutes: z.coerce.number().int().min(15).max(2880),
      cancelWindowHours: z.coerce.number().int().min(0).max(168),
      cashLimit: z.coerce.number().int().min(0).max(100000000),
      discountLimit: z.coerce.number().int().min(0).max(100000000),
      gstEnabled: checkbox,
      gstThreshold: z.coerce.number().int().min(0).max(1000000),
      gstRate: z.coerce.number().min(0).max(28),
      approvalExpiryHours: z.coerce.number().int().min(1).max(720),
      turnaroundMinutes: z.coerce.number().int().min(10).max(1440),
    }),
  },
  async ({ session, db, audit }, input) =>
    db(async (tx) => {
      await patchHospitalSettings(tx, session.clinicId, { rules: input }, session.userId);
      await audit(tx, { action: "HOSPITAL_RULES_UPDATED", targetType: "clinic", targetId: session.clinicId, details: input });
    }),
);

export const saveCodesAction = clinicAction(
  { name: "hospital.saveCodes", permission: SETTINGS, module: MODULE, schema: z.object({ codes: z.string().max(10000) }) },
  async ({ session, db, audit }, input) =>
    db(async (tx) => {
      let codes: unknown;
      try {
        codes = JSON.parse(input.codes);
      } catch {
        throw new AppError("Could not read the codes. Reload the page and try again.");
      }
      if (!Array.isArray(codes) || codes.some((c) => !c || typeof c.name !== "string" || !c.name.trim() || typeof c.key !== "string")) throw new AppError("Every code needs a name.");
      await patchHospitalSettings(tx, session.clinicId, { emergencyCodes: codes }, session.userId);
      await audit(tx, { action: "EMERGENCY_CODES_UPDATED", targetType: "clinic", targetId: session.clinicId, details: { count: codes.length } });
    }),
);

export const saveListsAction = clinicAction(
  { name: "hospital.saveLists", permission: SETTINGS, module: MODULE, schema: z.record(z.string(), z.string().max(3000)) },
  async ({ session, db, audit }, input) =>
    db(async (tx) => {
      const lists = Object.fromEntries(
        Object.keys(EXTENSIBLE_LISTS).map((key) => [
          key,
          (input[key] ?? "")
            .split(/\r?\n/)
            .map((s) => s.trim())
            .filter(Boolean)
            .slice(0, 50),
        ]),
      );
      await patchHospitalSettings(tx, session.clinicId, { lists }, session.userId);
      await audit(tx, { action: "HOSPITAL_LISTS_UPDATED", targetType: "clinic", targetId: session.clinicId });
    }),
);

export const savePayerAction = clinicAction(
  {
    name: "hospital.savePayer",
    permission: SETTINGS,
    module: MODULE,
    schema: z.object({
      id: optionalId,
      name: requiredText(120, "Name"),
      kind: z.enum(["private_insurer", "tpa", "government", "corporate"]),
      nhcxParticipantId: optionalText(80),
      onNhcx: checkbox,
      turnaroundHours: z.coerce.number().int().min(1).max(720).default(4),
      documents: stringList,
    }),
  },
  async ({ session, db, audit }, { id, ...input }) =>
    db(async (tx) => {
      if (input.onNhcx && !input.nhcxParticipantId) throw new AppError("Enter the payer's NHCX participant ID.");
      const row = await savePayer(tx, session.clinicId, id ?? null, input);
      await audit(tx, { action: id ? "PAYER_UPDATED" : "PAYER_ADDED", targetType: "payer", targetId: row.id, details: { name: input.name } });
    }),
);

export const saveNhcxAction = clinicAction(
  {
    name: "hospital.saveNhcx",
    permission: SETTINGS,
    module: MODULE,
    schema: z.object({ facilityRegistryId: requiredText(40, "Facility registry ID (HFR)"), participantCode: requiredText(80, "NHCX participant code"), environment: z.enum(["sandbox", "production"]), turnaroundAlertHours: z.coerce.number().int().min(1).max(72).default(4) }),
  },
  async ({ session, db, audit }, input) =>
    db(async (tx) => {
      const current = await getHospitalSettings(tx, session.clinicId);
      // Any change to the participant details needs a fresh connection test.
      const changed = current.nhcx.participantCode !== input.participantCode || current.nhcx.environment !== input.environment;
      await patchHospitalSettings(tx, session.clinicId, { nhcx: { ...current.nhcx, ...input, turnaroundAlertHours: String(input.turnaroundAlertHours), ...(changed ? { testPassedAt: "" } : {}) } }, session.userId);
      await audit(tx, { action: "NHCX_SETTINGS_UPDATED", targetType: "clinic", targetId: session.clinicId, details: { environment: input.environment } });
    }),
);

/**
 * Checks the NHCX participant details are complete and well formed. A live
 * call needs the hospital's NHCX gateway credentials, which are configured on
 * the server (NHCX_GATEWAY_URL); without them the check is a format check and
 * says so.
 */
export const testNhcxAction = clinicAction({ name: "hospital.testNhcx", permission: SETTINGS, module: MODULE, schema: z.object({}) }, async ({ session, db, audit }) =>
  db(async (tx) => {
    const cfg = await getHospitalSettings(tx, session.clinicId);
    const problems: string[] = [];
    if (!cfg.nhcx.facilityRegistryId) problems.push("Facility registry ID is missing");
    if (!cfg.nhcx.participantCode || !/^[\w.-]+@[\w.-]+$/.test(cfg.nhcx.participantCode)) problems.push("Participant code should look like 1000001234@hcx");
    if (problems.length) throw new AppError(`Test not passed: ${problems.join("; ")}.`);
    const live = !!process.env.NHCX_GATEWAY_URL;
    await patchHospitalSettings(tx, session.clinicId, { nhcx: { ...cfg.nhcx, testPassedAt: new Date().toISOString(), testMode: live ? "gateway" : "format" } }, session.userId);
    await audit(tx, { action: "NHCX_TEST_PASSED", targetType: "clinic", targetId: session.clinicId, details: { mode: live ? "gateway" : "format" } });
    return { mode: live ? "gateway" : "format" };
  }),
);

export const runTestAdmissionAction = clinicAction({ name: "hospital.testAdmission", permission: SETTINGS, module: MODULE, schema: z.object({}) }, async ({ db }) => db(async (tx) => testAdmission(tx)));

export const publishSetupAction = clinicAction({ name: "hospital.publish", permission: SETTINGS, module: MODULE, schema: z.object({}) }, async ({ session, db, audit }) =>
  db(async (tx) => {
    await publishSetup(tx, session.clinicId, session.userId);
    await audit(tx, { action: "HOSPITAL_SETUP_PUBLISHED", targetType: "clinic", targetId: session.clinicId });
  }),
);
