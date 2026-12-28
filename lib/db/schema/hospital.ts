// Hospital IPD and Emergency (NuvaUnite IPD/ER module flow, phases 0 to 8).
// docs/HOSPITAL_IPD_ER.md describes the flows. Everything here belongs to the
// "inpatient" module and to one clinic (row-level security on clinic_id).
//
// Clinical rows (vitals, notes, orders, doses, alerts, stock used) carry an
// ER visit, an admission or both: when the ER admits a patient the admission
// id is added to the ER rows, so nothing is retyped at handover.
import { boolean, check, foreignKey, index, integer, jsonb, numeric, text, timestamp, unique, uniqueIndex, uuid, varchar, date } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { appSchema, clinicId, createdAt, id, updatedAt } from "./_shared";
import { clinics } from "./platform";
import { users } from "./identity";
import { patients } from "./frontdesk";
import { admissions, beds, bedCategories } from "./inpatient";

const money = (name: string) => numeric(name, { precision: 12, scale: 2 });
const ts = (name: string) => timestamp(name, { withTimezone: true });
const inList = (column: unknown, values: readonly string[]) => sql`${column} IN (${sql.raw(values.map((v) => `'${v}'`).join(", "))})`;

// ---------------------------------------------------------------------------
// Phase 0: hospital setup
// ---------------------------------------------------------------------------

/** Hospital-wide setup: modules, triage scale, timers, limits, publish state. */
export const hospitalSettings = appSchema.table("hospital_settings", {
  clinicId: uuid("clinic_id")
    .primaryKey()
    .references(() => clinics.id, { onDelete: "restrict" }),
  /** Profile: legal name, registration numbers, GSTIN, PAN, hospital type, formats. */
  profile: jsonb("profile").notNull().default({}),
  /** Module toggles: er, icu, hdu, maternity, daycare, insurance, nhcx, wardStock, housekeeping, codes. */
  features: jsonb("features").notNull().default({}),
  /** Triage scale: [{ level, name, colour, targetMinutes, retriageMinutes }]. Level numbers are fixed. */
  triage: jsonb("triage"),
  /** Emergency codes: [{ key, name, responders: userId[] }]. */
  emergencyCodes: jsonb("emergency_codes"),
  /** Vitals frequency (hours) per ward type, alert limits and named clinical reviewer. */
  clinical: jsonb("clinical").notNull().default({}),
  /** Hold time for a reserved bed, cancel window, cash limit, discount limit, GST rule. */
  rules: jsonb("rules").notNull().default({}),
  /** Hospital-defined extra options for drop-downs: { listKey: string[] }. */
  lists: jsonb("lists").notNull().default({}),
  /** NHCX participant details (no secrets). */
  nhcx: jsonb("nhcx").notNull().default({}),
  massCasualtySince: ts("mass_casualty_since"),
  publishedAt: ts("published_at"),
  publishedBy: uuid("published_by"),
  updatedBy: uuid("updated_by"),
  updatedAt: updatedAt(),
});

export const LOCATION_KINDS = ["branch", "block", "floor", "ward", "room"] as const;

/** Branch → block → floor → ward → room. */
export const hospitalLocations = appSchema.table(
  "hospital_locations",
  {
    id: id(),
    clinicId: clinicId().references(() => clinics.id, { onDelete: "restrict" }),
    parentId: uuid("parent_id"),
    kind: varchar("kind", { length: 10 }).notNull(),
    name: varchar("name", { length: 100 }).notNull(),
    code: varchar("code", { length: 20 }),
    /** Ward: one of WARD_TYPES or a hospital-defined type. */
    wardType: varchar("ward_type", { length: 40 }),
    /** Room: one of ROOM_TIERS. */
    roomTier: varchar("room_tier", { length: 20 }),
    specialities: jsonb("specialities").notNull().default([]),
    genderRule: varchar("gender_rule", { length: 10 }),
    ageGroup: varchar("age_group", { length: 10 }),
    nurseStation: varchar("nurse_station", { length: 60 }),
    phoneExtension: varchar("phone_extension", { length: 15 }),
    isActive: boolean("is_active").notNull().default(true),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique("hospital_locations_clinic_id_id_key").on(t.clinicId, t.id),
    foreignKey({ name: "hospital_locations_parent_fk", columns: [t.clinicId, t.parentId], foreignColumns: [t.clinicId, t.id] }),
    index("hospital_locations_parent_idx").on(t.clinicId, t.parentId),
    check("hospital_locations_kind_check", inList(t.kind, LOCATION_KINDS)),
    check("hospital_locations_parent_check", sql`(${t.kind} = 'branch') = (${t.parentId} IS NULL)`),
    check("hospital_locations_ward_check", sql`${t.kind} <> 'ward' OR ${t.wardType} IS NOT NULL`),
  ],
);

/** Bed details beyond the existing bed row (one row per bed). */
export const bedDetails = appSchema.table(
  "bed_details",
  {
    bedId: uuid("bed_id").primaryKey(),
    clinicId: clinicId(),
    /** The ward (or room) the bed is in. */
    locationId: uuid("location_id"),
    adjustment: varchar("adjustment", { length: 15 }),
    functionCount: integer("function_count"),
    careSetting: varchar("care_setting", { length: 20 }),
    features: jsonb("features").notNull().default([]),
    mattress: varchar("mattress", { length: 20 }),
    /** vacant_ready, reserved, occupied, discharge_planned, cleaning, blocked, retired. */
    status: varchar("status", { length: 20 }).notNull().default("vacant_ready"),
    statusReason: varchar("status_reason", { length: 300 }),
    statusAt: ts("status_at").notNull().defaultNow(),
    reservedFor: uuid("reserved_for"),
    reservedUntil: ts("reserved_until"),
    updatedAt: updatedAt(),
  },
  (t) => [
    foreignKey({ name: "bed_details_bed_fk", columns: [t.clinicId, t.bedId], foreignColumns: [beds.clinicId, beds.id] }),
    foreignKey({ name: "bed_details_location_fk", columns: [t.clinicId, t.locationId], foreignColumns: [hospitalLocations.clinicId, hospitalLocations.id] }),
    index("bed_details_status_idx").on(t.clinicId, t.status),
    check("bed_details_status_check", inList(t.status, ["vacant_ready", "reserved", "occupied", "discharge_planned", "cleaning", "blocked", "retired"])),
    check("bed_details_reserved_check", sql`${t.status} <> 'reserved' OR ${t.reservedFor} IS NOT NULL`),
  ],
);

/** Tariff rules for a bed category, versioned by effective date. */
export const tariffs = appSchema.table(
  "tariffs",
  {
    id: id(),
    clinicId: clinicId().references(() => clinics.id, { onDelete: "restrict" }),
    categoryId: uuid("category_id").notNull(),
    /** null: hospital tariff; otherwise the payer's own rate card. */
    payerId: uuid("payer_id"),
    /** null: every branch. */
    branchId: uuid("branch_id"),
    billingBasis: varchar("billing_basis", { length: 15 }).notNull().default("hourly"),
    dailyRate: money("daily_rate").notNull(),
    minimumHours: integer("minimum_hours").notNull().default(24),
    graceHours: integer("grace_hours").notNull().default(0),
    checkoutTime: varchar("checkout_time", { length: 5 }),
    nursingFee: money("nursing_fee").notNull().default("0"),
    visitFee: money("visit_fee").notNull().default("0"),
    depositAmount: money("deposit_amount").notNull().default("0"),
    isCriticalCare: boolean("is_critical_care").notNull().default(false),
    effectiveFrom: date("effective_from").notNull(),
    retiredAt: ts("retired_at"),
    createdBy: uuid("created_by").notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    unique("tariffs_clinic_id_id_key").on(t.clinicId, t.id),
    foreignKey({ name: "tariffs_category_fk", columns: [t.clinicId, t.categoryId], foreignColumns: [bedCategories.clinicId, bedCategories.id] }),
    index("tariffs_category_idx").on(t.clinicId, t.categoryId, t.effectiveFrom),
    check("tariffs_basis_check", inList(t.billingBasis, ["hourly", "cycle24", "calendar", "slab", "per_use", "package"])),
    check("tariffs_rate_check", sql`${t.dailyRate} >= 0 AND ${t.nursingFee} >= 0 AND ${t.visitFee} >= 0 AND ${t.depositAmount} >= 0`),
  ],
);

/** Fixed-price packages with inclusions. */
export const tariffPackages = appSchema.table(
  "tariff_packages",
  {
    id: id(),
    clinicId: clinicId().references(() => clinics.id, { onDelete: "restrict" }),
    name: varchar("name", { length: 120 }).notNull(),
    price: money("price").notNull(),
    days: integer("days").notNull(),
    inclusions: text("inclusions"),
    exclusions: text("exclusions"),
    overrunDailyRate: money("overrun_daily_rate").notNull().default("0"),
    isActive: boolean("is_active").notNull().default(true),
    createdAt: createdAt(),
  },
  (t) => [unique("tariff_packages_clinic_id_id_key").on(t.clinicId, t.id), check("tariff_packages_price_check", sql`${t.price} >= 0 AND ${t.days} > 0`)],
);

// ---------------------------------------------------------------------------
// Payers (Phase 7, used from Phase 2)
// ---------------------------------------------------------------------------

export const payers = appSchema.table(
  "payers",
  {
    id: id(),
    clinicId: clinicId().references(() => clinics.id, { onDelete: "restrict" }),
    name: varchar("name", { length: 120 }).notNull(),
    /** private_insurer, tpa, government, corporate */
    kind: varchar("kind", { length: 15 }).notNull(),
    nhcxParticipantId: varchar("nhcx_participant_id", { length: 80 }),
    onNhcx: boolean("on_nhcx").notNull().default(false),
    turnaroundHours: integer("turnaround_hours").notNull().default(4),
    documents: jsonb("documents").notNull().default([]),
    isActive: boolean("is_active").notNull().default(true),
    createdAt: createdAt(),
  },
  (t) => [
    unique("payers_clinic_id_id_key").on(t.clinicId, t.id),
    uniqueIndex("payers_name_idx").on(t.clinicId, t.name),
    check("payers_kind_check", inList(t.kind, ["private_insurer", "tpa", "government", "corporate"])),
  ],
);

// ---------------------------------------------------------------------------
// Phase 1: emergency
// ---------------------------------------------------------------------------

export const ER_STATUSES = ["arrived", "triaged", "in_bay", "under_treatment", "observation", "disposition_decided", "admitted", "discharged", "referred", "to_ot", "deceased", "lama", "lwbs"] as const;

export const erVisits = appSchema.table(
  "er_visits",
  {
    id: id(),
    clinicId: clinicId().references(() => clinics.id, { onDelete: "restrict" }),
    /** ER/2627/000001 */
    number: varchar("number", { length: 30 }).notNull(),
    /** Unknown patients have no record until linked. */
    patientId: uuid("patient_id"),
    tempName: varchar("temp_name", { length: 120 }),
    isUnknown: boolean("is_unknown").notNull().default(false),
    approxAge: integer("approx_age"),
    sex: varchar("sex", { length: 10 }),
    arrivalMode: varchar("arrival_mode", { length: 30 }).notNull(),
    broughtBy: varchar("brought_by", { length: 200 }),
    arrivedAt: ts("arrived_at").notNull(),
    massCasualtyTag: varchar("mass_casualty_tag", { length: 20 }),
    status: varchar("status", { length: 25 }).notNull().default("arrived"),
    complaint: varchar("complaint", { length: 200 }),
    triageLevel: integer("triage_level"),
    /** Vitals, pain, consciousness, allergies, pregnancy, infection screen. */
    triage: jsonb("triage"),
    triagedAt: ts("triaged_at"),
    triagedBy: uuid("triaged_by"),
    retriageDueAt: ts("retriage_due_at"),
    zone: varchar("zone", { length: 20 }),
    bay: varchar("bay", { length: 20 }),
    doctorId: uuid("doctor_id"),
    nurseId: uuid("nurse_id"),
    /** History, examination, provisional diagnosis. */
    assessment: jsonb("assessment"),
    assessedAt: ts("assessed_at"),
    observation: jsonb("observation"),
    isMlc: boolean("is_mlc").notNull().default(false),
    mlc: jsonb("mlc"),
    isolation: boolean("is_isolation").notNull().default(false),
    isCritical: boolean("is_critical").notNull().default(false),
    disposition: varchar("disposition", { length: 15 }),
    /** Decision form: diagnosis, condition, instructions, referral details. */
    dispositionDetails: jsonb("disposition_details"),
    decidedAt: ts("decided_at"),
    decidedBy: uuid("decided_by"),
    exitDetails: jsonb("exit_details"),
    exitedAt: ts("exited_at"),
    admissionRequestId: uuid("admission_request_id"),
    createdBy: uuid("created_by").notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique("er_visits_clinic_id_id_key").on(t.clinicId, t.id),
    uniqueIndex("er_visits_number_idx").on(t.clinicId, t.number),
    foreignKey({ name: "er_visits_patient_fk", columns: [t.clinicId, t.patientId], foreignColumns: [patients.clinicId, patients.id] }),
    foreignKey({ name: "er_visits_doctor_fk", columns: [t.clinicId, t.doctorId], foreignColumns: [users.clinicId, users.id] }),
    foreignKey({ name: "er_visits_nurse_fk", columns: [t.clinicId, t.nurseId], foreignColumns: [users.clinicId, users.id] }),
    index("er_visits_status_idx").on(t.clinicId, t.status, t.arrivedAt),
    check("er_visits_status_check", inList(t.status, ER_STATUSES)),
    check("er_visits_level_check", sql`${t.triageLevel} IS NULL OR ${t.triageLevel} BETWEEN 1 AND 5`),
    check("er_visits_identity_check", sql`${t.patientId} IS NOT NULL OR ${t.tempName} IS NOT NULL`),
  ],
);

/** Code blue and friends: raised, acknowledged by responders, closed. */
export const emergencyCodeEvents = appSchema.table(
  "emergency_code_events",
  {
    id: id(),
    clinicId: clinicId().references(() => clinics.id, { onDelete: "restrict" }),
    codeKey: varchar("code_key", { length: 40 }).notNull(),
    codeName: varchar("code_name", { length: 80 }).notNull(),
    location: varchar("location", { length: 200 }).notNull(),
    status: varchar("status", { length: 15 }).notNull().default("raised"),
    /** [{ userId, name, state: "acknowledged" | "on_the_way", at }] */
    responses: jsonb("responses").notNull().default([]),
    actions: text("actions"),
    closeReason: varchar("close_reason", { length: 300 }),
    raisedBy: uuid("raised_by").notNull(),
    raisedAt: ts("raised_at").notNull().defaultNow(),
    closedBy: uuid("closed_by"),
    closedAt: ts("closed_at"),
    erVisitId: uuid("er_visit_id"),
    admissionId: uuid("admission_id"),
  },
  (t) => [
    index("emergency_code_events_status_idx").on(t.clinicId, t.status, t.raisedAt),
    check("emergency_code_events_status_check", inList(t.status, ["raised", "acknowledged", "closed", "false_alarm"])),
    check("emergency_code_events_close_check", sql`${t.status} <> 'false_alarm' OR ${t.closeReason} IS NOT NULL`),
  ],
);

// ---------------------------------------------------------------------------
// Phases 2 and 3: admission requests and admission
// ---------------------------------------------------------------------------

export const REQUEST_STATUSES = ["draft", "requested", "awaiting_bed", "bed_reserved", "admitted", "cancelled", "no_show"] as const;

export const admissionRequests = appSchema.table(
  "admission_requests",
  {
    id: id(),
    clinicId: clinicId().references(() => clinics.id, { onDelete: "restrict" }),
    /** AR/2627/000001 */
    number: varchar("number", { length: 30 }).notNull(),
    patientId: uuid("patient_id").notNull(),
    erVisitId: uuid("er_visit_id"),
    admissionType: varchar("admission_type", { length: 15 }).notNull(),
    reason: varchar("reason", { length: 500 }).notNull(),
    diagnosis: varchar("diagnosis", { length: 300 }),
    icdCode: varchar("icd_code", { length: 12 }),
    doctorId: uuid("doctor_id").notNull(),
    speciality: varchar("speciality", { length: 60 }).notNull(),
    wardType: varchar("ward_type", { length: 40 }).notNull(),
    categoryId: uuid("category_id"),
    priority: varchar("priority", { length: 10 }).notNull().default("routine"),
    needs: jsonb("needs").notNull().default([]),
    isolationType: varchar("isolation_type", { length: 15 }),
    expectedDate: date("expected_date"),
    expectedDays: integer("expected_days"),
    payerType: varchar("payer_type", { length: 15 }).notNull().default("self"),
    payerId: uuid("payer_id"),
    /** none, checking, eligible, not_eligible, preauth_pending, approved, query, rejected */
    payerStatus: varchar("payer_status", { length: 20 }).notNull().default("none"),
    status: varchar("status", { length: 15 }).notNull().default("draft"),
    bedId: uuid("bed_id"),
    reservedUntil: ts("reserved_until"),
    waitlisted: boolean("waitlisted").notNull().default(false),
    mismatch: jsonb("mismatch"),
    /** [{ label, amount }] and total; accepted with time and by whom. */
    estimate: jsonb("estimate"),
    estimateAcceptedAt: ts("estimate_accepted_at"),
    cancelReason: varchar("cancel_reason", { length: 300 }),
    admissionId: uuid("admission_id"),
    createdBy: uuid("created_by").notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique("admission_requests_clinic_id_id_key").on(t.clinicId, t.id),
    uniqueIndex("admission_requests_number_idx").on(t.clinicId, t.number),
    foreignKey({ name: "admission_requests_patient_fk", columns: [t.clinicId, t.patientId], foreignColumns: [patients.clinicId, patients.id] }),
    foreignKey({ name: "admission_requests_doctor_fk", columns: [t.clinicId, t.doctorId], foreignColumns: [users.clinicId, users.id] }),
    foreignKey({ name: "admission_requests_er_fk", columns: [t.clinicId, t.erVisitId], foreignColumns: [erVisits.clinicId, erVisits.id] }),
    foreignKey({ name: "admission_requests_bed_fk", columns: [t.clinicId, t.bedId], foreignColumns: [beds.clinicId, beds.id] }),
    foreignKey({ name: "admission_requests_payer_fk", columns: [t.clinicId, t.payerId], foreignColumns: [payers.clinicId, payers.id] }),
    index("admission_requests_status_idx").on(t.clinicId, t.status),
    uniqueIndex("admission_requests_reserved_bed_idx").on(t.clinicId, t.bedId).where(sql`${t.status} = 'bed_reserved'`),
    check("admission_requests_status_check", inList(t.status, REQUEST_STATUSES)),
    check("admission_requests_type_check", inList(t.admissionType, ["emergency", "planned", "day_care", "maternity", "newborn", "transfer_in"])),
    check("admission_requests_priority_check", inList(t.priority, ["immediate", "urgent", "routine"])),
    check("admission_requests_payer_check", inList(t.payerType, ["self", "insurance", "government", "corporate"])),
    check("admission_requests_planned_check", sql`${t.admissionType} <> 'planned' OR ${t.status} = 'draft' OR (${t.expectedDate} IS NOT NULL AND ${t.expectedDays} IS NOT NULL)`),
    check("admission_requests_cancel_check", sql`${t.status} NOT IN ('cancelled', 'no_show') OR ${t.cancelReason} IS NOT NULL`),
  ],
);

/** Deposits taken before the patient is admitted; moved to the bill on admission. */
export const requestDeposits = appSchema.table(
  "request_deposits",
  {
    id: id(),
    clinicId: clinicId(),
    requestId: uuid("request_id").notNull(),
    amount: money("amount").notNull(),
    method: varchar("method", { length: 15 }).notNull(),
    reference: varchar("reference", { length: 100 }),
    receiptNumber: varchar("receipt_number", { length: 30 }).notNull(),
    idempotencyKey: varchar("idempotency_key", { length: 64 }).notNull(),
    paymentId: uuid("payment_id"),
    receivedBy: uuid("received_by").notNull(),
    receivedAt: ts("received_at").notNull().defaultNow(),
  },
  (t) => [
    foreignKey({ name: "request_deposits_request_fk", columns: [t.clinicId, t.requestId], foreignColumns: [admissionRequests.clinicId, admissionRequests.id] }),
    uniqueIndex("request_deposits_idempotency_idx").on(t.clinicId, t.idempotencyKey),
    check("request_deposits_amount_check", sql`${t.amount} > 0`),
  ],
);

/**
 * The hospital side of an admission: stage, payer, flags, nurse acceptance and
 * the discharge and bill workflow. One row per admission.
 */
export const admissionDetails = appSchema.table(
  "admission_details",
  {
    admissionId: uuid("admission_id").primaryKey(),
    clinicId: clinicId(),
    requestId: uuid("request_id"),
    erVisitId: uuid("er_visit_id"),
    admissionType: varchar("admission_type", { length: 15 }).notNull().default("planned"),
    /** awaiting_arrival, in_ward, discharge_planned, discharge_ordered, discharged, closed, cancelled */
    stage: varchar("stage", { length: 20 }).notNull().default("awaiting_arrival"),
    speciality: varchar("speciality", { length: 60 }),
    diagnosis: varchar("diagnosis", { length: 300 }),
    icdCode: varchar("icd_code", { length: 12 }),
    careTeam: jsonb("care_team").notNull().default([]),
    isMlc: boolean("is_mlc").notNull().default(false),
    isolationType: varchar("isolation_type", { length: 15 }),
    fallRisk: boolean("fall_risk").notNull().default(false),
    isCritical: boolean("is_critical").notNull().default(false),
    payerType: varchar("payer_type", { length: 15 }).notNull().default("self"),
    payerId: uuid("payer_id"),
    policyNumber: varchar("policy_number", { length: 80 }),
    preauthReference: varchar("preauth_reference", { length: 80 }),
    idProofType: varchar("id_proof_type", { length: 20 }),
    idProofNumber: varchar("id_proof_number", { length: 40 }),
    abha: varchar("abha", { length: 20 }),
    attendantRelation: varchar("attendant_relation", { length: 15 }),
    attendantPass: varchar("attendant_pass", { length: 20 }),
    /** [{ type, status: "signed" | "uploaded" | "deferred", at, by }] */
    consents: jsonb("consents").notNull().default([]),
    backdateReason: varchar("backdate_reason", { length: 300 }),
    acceptedAt: ts("accepted_at"),
    acceptedBy: uuid("accepted_by"),
    /** Belongings, lines and tubes, risk screens at arrival. */
    arrival: jsonb("arrival"),
    plannedDischargeDate: date("planned_discharge_date"),
    dischargeType: varchar("discharge_type", { length: 15 }),
    dischargeOrderedAt: ts("discharge_ordered_at"),
    dischargeOrderedBy: uuid("discharge_ordered_by"),
    /** open, interim, frozen, finalised, credit_approved, cancelled, reopened */
    billStatus: varchar("bill_status", { length: 20 }).notNull().default("open"),
    billFrozenAt: ts("bill_frozen_at"),
    billFinalisedAt: ts("bill_finalised_at"),
    leftAt: ts("left_at"),
    gatePass: varchar("gate_pass", { length: 20 }),
    closedAt: ts("closed_at"),
    cancelReason: varchar("cancel_reason", { length: 300 }),
    updatedAt: updatedAt(),
  },
  (t) => [
    foreignKey({ name: "admission_details_admission_fk", columns: [t.clinicId, t.admissionId], foreignColumns: [admissions.clinicId, admissions.id] }),
    foreignKey({ name: "admission_details_request_fk", columns: [t.clinicId, t.requestId], foreignColumns: [admissionRequests.clinicId, admissionRequests.id] }),
    index("admission_details_stage_idx").on(t.clinicId, t.stage),
    check("admission_details_stage_check", inList(t.stage, ["awaiting_arrival", "in_ward", "discharge_planned", "discharge_ordered", "discharged", "closed", "cancelled"])),
    check("admission_details_bill_check", inList(t.billStatus, ["open", "interim", "frozen", "finalised", "credit_approved", "cancelled", "reopened"])),
  ],
);

// ---------------------------------------------------------------------------
// Phases 4 and 5: chart, nursing and transfers
// ---------------------------------------------------------------------------

const context = () => ({
  erVisitId: uuid("er_visit_id"),
  admissionId: uuid("admission_id"),
  patientId: uuid("patient_id"),
});
const contextChecks = (name: string, t: { erVisitId: unknown; admissionId: unknown; clinicId: unknown }) => [
  check(`${name}_context_check`, sql`${t.erVisitId} IS NOT NULL OR ${t.admissionId} IS NOT NULL`),
  index(`${name}_admission_idx`).on(t.clinicId as never, t.admissionId as never),
  index(`${name}_er_idx`).on(t.clinicId as never, t.erVisitId as never),
];

export const wardVitals = appSchema.table(
  "ward_vitals",
  {
    id: id(),
    clinicId: clinicId(),
    ...context(),
    recordedAt: ts("recorded_at").notNull(),
    temperature: numeric("temperature", { precision: 4, scale: 1 }),
    pulse: integer("pulse"),
    systolic: integer("systolic"),
    diastolic: integer("diastolic"),
    respiratoryRate: integer("respiratory_rate"),
    spo2: integer("spo2"),
    oxygenSupport: varchar("oxygen_support", { length: 20 }),
    consciousness: varchar("consciousness", { length: 15 }),
    pain: integer("pain"),
    bloodSugar: integer("blood_sugar"),
    weight: numeric("weight", { precision: 5, scale: 1 }),
    unableReason: varchar("unable_reason", { length: 30 }),
    /** manual, device (ICU feed: unvalidated until a nurse validates) */
    source: varchar("source", { length: 10 }).notNull().default("manual"),
    validatedAt: ts("validated_at"),
    validatedBy: uuid("validated_by"),
    abnormal: jsonb("abnormal").notNull().default([]),
    enteredInError: boolean("entered_in_error").notNull().default(false),
    errorReason: varchar("error_reason", { length: 300 }),
    recordedBy: uuid("recorded_by").notNull(),
    createdAt: createdAt(),
  },
  (t) => [...contextChecks("ward_vitals", t), check("ward_vitals_error_check", sql`NOT ${t.enteredInError} OR ${t.errorReason} IS NOT NULL`)],
);

export const intakeOutput = appSchema.table(
  "intake_output",
  {
    id: id(),
    clinicId: clinicId(),
    ...context(),
    direction: varchar("direction", { length: 6 }).notNull(),
    kind: varchar("kind", { length: 30 }).notNull(),
    volumeMl: integer("volume_ml").notNull(),
    recordedAt: ts("recorded_at").notNull(),
    recordedBy: uuid("recorded_by").notNull(),
    enteredInError: boolean("entered_in_error").notNull().default(false),
    createdAt: createdAt(),
  },
  (t) => [...contextChecks("intake_output", t), check("intake_output_direction_check", inList(t.direction, ["intake", "output"])), check("intake_output_volume_check", sql`${t.volumeMl} > 0`)],
);

export const clinicalNotes = appSchema.table(
  "clinical_notes",
  {
    id: id(),
    clinicId: clinicId(),
    ...context(),
    noteType: varchar("note_type", { length: 20 }).notNull(),
    body: text("body").notNull(),
    status: varchar("status", { length: 10 }).notNull().default("draft"),
    addendumTo: uuid("addendum_to"),
    authorId: uuid("author_id").notNull(),
    signedAt: ts("signed_at"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    ...contextChecks("clinical_notes", t),
    check("clinical_notes_status_check", inList(t.status, ["draft", "signed"])),
    check("clinical_notes_type_check", inList(t.noteType, ["doctor", "nursing", "diet", "physio", "procedure", "addendum", "handover"])),
  ],
);

export const ORDER_STATUSES = ["draft", "ordered", "acknowledged", "in_progress", "completed", "on_hold", "cancelled", "discontinued", "pending_countersign"] as const;

export const clinicalOrders = appSchema.table(
  "clinical_orders",
  {
    id: id(),
    clinicId: clinicId(),
    ...context(),
    orderType: varchar("order_type", { length: 15 }).notNull(),
    item: varchar("item", { length: 200 }).notNull(),
    dose: varchar("dose", { length: 60 }),
    route: varchar("route", { length: 15 }),
    frequency: varchar("frequency", { length: 15 }),
    everyHours: integer("every_hours"),
    durationDays: integer("duration_days"),
    instructions: varchar("instructions", { length: 500 }),
    isHighAlert: boolean("is_high_alert").notNull().default(false),
    isVerbal: boolean("is_verbal").notNull().default(false),
    orderSet: varchar("order_set", { length: 40 }),
    status: varchar("status", { length: 20 }).notNull().default("ordered"),
    statusReason: varchar("status_reason", { length: 300 }),
    overrideReason: varchar("override_reason", { length: 300 }),
    orderedBy: uuid("ordered_by").notNull(),
    orderedAt: ts("ordered_at").notNull().defaultNow(),
    countersignedBy: uuid("countersigned_by"),
    countersignedAt: ts("countersigned_at"),
    acknowledgedBy: uuid("acknowledged_by"),
    completedAt: ts("completed_at"),
    startsAt: ts("starts_at").notNull().defaultNow(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique("clinical_orders_clinic_id_id_key").on(t.clinicId, t.id),
    ...contextChecks("clinical_orders", t),
    check("clinical_orders_status_check", inList(t.status, ORDER_STATUSES)),
    check("clinical_orders_type_check", inList(t.orderType, ["medicine", "lab", "imaging", "procedure", "diet", "physio", "blood", "nursing", "fluid"])),
  ],
);

/** The medication administration record: one row per scheduled dose. */
export const medicationDoses = appSchema.table(
  "medication_doses",
  {
    id: id(),
    clinicId: clinicId(),
    orderId: uuid("order_id").notNull(),
    ...context(),
    dueAt: ts("due_at").notNull(),
    status: varchar("status", { length: 10 }).notNull().default("scheduled"),
    reason: varchar("reason", { length: 300 }),
    manualReason: varchar("manual_reason", { length: 300 }),
    givenAt: ts("given_at"),
    givenBy: uuid("given_by"),
    verifiedBy: uuid("verified_by"),
    updatedAt: updatedAt(),
  },
  (t) => [
    foreignKey({ name: "medication_doses_order_fk", columns: [t.clinicId, t.orderId], foreignColumns: [clinicalOrders.clinicId, clinicalOrders.id] }),
    index("medication_doses_due_idx").on(t.clinicId, t.status, t.dueAt),
    index("medication_doses_order_idx").on(t.orderId),
    check("medication_doses_status_check", inList(t.status, ["scheduled", "given", "held", "refused", "missed"])),
    check("medication_doses_reason_check", sql`${t.status} NOT IN ('held', 'refused', 'missed') OR ${t.reason} IS NOT NULL`),
    check("medication_doses_given_check", sql`${t.status} <> 'given' OR (${t.givenAt} IS NOT NULL AND ${t.givenBy} IS NOT NULL)`),
  ],
);

export const clinicalAlerts = appSchema.table(
  "clinical_alerts",
  {
    id: id(),
    clinicId: clinicId(),
    ...context(),
    source: varchar("source", { length: 15 }).notNull(),
    severity: varchar("severity", { length: 10 }).notNull().default("high"),
    message: varchar("message", { length: 300 }).notNull(),
    status: varchar("status", { length: 15 }).notNull().default("new"),
    escalatedAt: ts("escalated_at"),
    actionNote: varchar("action_note", { length: 300 }),
    updatedBy: uuid("updated_by"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    ...contextChecks("clinical_alerts", t),
    index("clinical_alerts_status_idx").on(t.clinicId, t.status),
    check("clinical_alerts_status_check", inList(t.status, ["new", "acknowledged", "action_taken", "closed"])),
  ],
);

export const carePlanItems = appSchema.table(
  "care_plan_items",
  {
    id: id(),
    clinicId: clinicId(),
    ...context(),
    risk: varchar("risk", { length: 20 }),
    goal: varchar("goal", { length: 300 }).notNull(),
    interventions: text("interventions"),
    status: varchar("status", { length: 10 }).notNull().default("open"),
    reviewedAt: ts("reviewed_at"),
    reviewNote: varchar("review_note", { length: 300 }),
    createdBy: uuid("created_by").notNull(),
    createdAt: createdAt(),
  },
  (t) => [...contextChecks("care_plan_items", t), check("care_plan_items_status_check", inList(t.status, ["open", "closed"]))],
);

/** ICU flowsheet: ventilator, infusion, lines and tubes, severity scores. */
export const icuEntries = appSchema.table(
  "icu_entries",
  {
    id: id(),
    clinicId: clinicId(),
    ...context(),
    kind: varchar("kind", { length: 12 }).notNull(),
    label: varchar("label", { length: 120 }).notNull(),
    value: varchar("value", { length: 200 }),
    insertedOn: date("inserted_on"),
    source: varchar("source", { length: 10 }).notNull().default("manual"),
    validatedAt: ts("validated_at"),
    validatedBy: uuid("validated_by"),
    recordedAt: ts("recorded_at").notNull(),
    recordedBy: uuid("recorded_by").notNull(),
    removedAt: ts("removed_at"),
  },
  (t) => [...contextChecks("icu_entries", t), check("icu_entries_kind_check", inList(t.kind, ["ventilator", "infusion", "line", "score", "flowsheet"]))],
);

/** Which nurse looks after which admission on a shift. */
export const nurseAssignments = appSchema.table(
  "nurse_assignments",
  {
    id: id(),
    clinicId: clinicId(),
    nurseId: uuid("nurse_id").notNull(),
    admissionId: uuid("admission_id").notNull(),
    startedAt: ts("started_at").notNull().defaultNow(),
    endedAt: ts("ended_at"),
  },
  (t) => [
    foreignKey({ name: "nurse_assignments_admission_fk", columns: [t.clinicId, t.admissionId], foreignColumns: [admissions.clinicId, admissions.id] }),
    foreignKey({ name: "nurse_assignments_nurse_fk", columns: [t.clinicId, t.nurseId], foreignColumns: [users.clinicId, users.id] }),
    uniqueIndex("nurse_assignments_open_idx").on(t.clinicId, t.nurseId, t.admissionId).where(sql`${t.endedAt} IS NULL`),
  ],
);

export const handovers = appSchema.table(
  "handovers",
  {
    id: id(),
    clinicId: clinicId(),
    fromNurseId: uuid("from_nurse_id").notNull(),
    toNurseId: uuid("to_nurse_id"),
    /** Generated text per patient: [{ admissionId, label, text }] plus the nurse's own note. */
    patients: jsonb("patients").notNull().default([]),
    note: text("note"),
    signedAt: ts("signed_at"),
    receivedAt: ts("received_at"),
    createdAt: createdAt(),
  },
  (t) => [index("handovers_to_idx").on(t.clinicId, t.toNurseId, t.receivedAt)],
);

export const TRANSFER_STATUSES = ["requested", "bed_reserved", "ready_to_move", "in_transit", "completed", "rejected", "cancelled", "sent_out"] as const;

export const bedTransfers = appSchema.table(
  "bed_transfers",
  {
    id: id(),
    clinicId: clinicId(),
    admissionId: uuid("admission_id").notNull(),
    transferType: varchar("transfer_type", { length: 15 }).notNull(),
    reason: varchar("reason", { length: 30 }).notNull(),
    note: varchar("note", { length: 500 }),
    wardType: varchar("ward_type", { length: 40 }),
    priority: varchar("priority", { length: 10 }).notNull().default("routine"),
    status: varchar("status", { length: 15 }).notNull().default("requested"),
    fromBedId: uuid("from_bed_id"),
    toBedId: uuid("to_bed_id"),
    holdOldBed: boolean("hold_old_bed").notNull().default(false),
    tierConsentAt: ts("tier_consent_at"),
    handover: jsonb("handover"),
    escort: jsonb("escort"),
    /** Inter-branch or external referral: destination, ambulance. */
    destination: jsonb("destination"),
    statusReason: varchar("status_reason", { length: 300 }),
    requestedBy: uuid("requested_by").notNull(),
    requestedAt: ts("requested_at").notNull().defaultNow(),
    movedAt: ts("moved_at"),
    completedAt: ts("completed_at"),
    completedBy: uuid("completed_by"),
    updatedAt: updatedAt(),
  },
  (t) => [
    foreignKey({ name: "bed_transfers_admission_fk", columns: [t.clinicId, t.admissionId], foreignColumns: [admissions.clinicId, admissions.id] }),
    index("bed_transfers_status_idx").on(t.clinicId, t.status),
    uniqueIndex("bed_transfers_open_idx").on(t.clinicId, t.admissionId).where(sql`${t.status} IN ('requested', 'bed_reserved', 'ready_to_move', 'in_transit', 'sent_out')`),
    check("bed_transfers_status_check", inList(t.status, TRANSFER_STATUSES)),
    check("bed_transfers_type_check", inList(t.transferType, ["step_up", "step_down", "ward_change", "temporary", "inter_branch", "external"])),
    check("bed_transfers_reason_check", sql`${t.status} NOT IN ('rejected', 'cancelled') OR ${t.statusReason} IS NOT NULL`),
  ],
);

// ---------------------------------------------------------------------------
// Phase 6: discharge clearances and approvals
// ---------------------------------------------------------------------------

export const dischargeClearances = appSchema.table(
  "discharge_clearances",
  {
    id: id(),
    clinicId: clinicId(),
    admissionId: uuid("admission_id").notNull(),
    department: varchar("department", { length: 15 }).notNull(),
    status: varchar("status", { length: 10 }).notNull().default("pending"),
    note: varchar("note", { length: 300 }),
    updatedBy: uuid("updated_by"),
    updatedAt: updatedAt(),
  },
  (t) => [
    foreignKey({ name: "discharge_clearances_admission_fk", columns: [t.clinicId, t.admissionId], foreignColumns: [admissions.clinicId, admissions.id] }),
    uniqueIndex("discharge_clearances_dept_idx").on(t.clinicId, t.admissionId, t.department),
    check("discharge_clearances_status_check", inList(t.status, ["pending", "cleared", "issue", "not_needed"])),
    check("discharge_clearances_dept_check", inList(t.department, ["nursing", "pharmacy", "lab", "billing", "insurance", "doctor"])),
  ],
);

export const APPROVAL_KINDS = ["discount", "refund", "bill_reopen", "charge_cancel", "unpaid_discharge", "bed_mismatch", "stock_writeoff", "count_adjustment"] as const;

/** The admin's approvals inbox. The payload is applied when approved. */
export const approvals = appSchema.table(
  "approvals",
  {
    id: id(),
    clinicId: clinicId().references(() => clinics.id, { onDelete: "restrict" }),
    kind: varchar("kind", { length: 20 }).notNull(),
    subjectType: varchar("subject_type", { length: 20 }).notNull(),
    subjectId: uuid("subject_id").notNull(),
    title: varchar("title", { length: 200 }).notNull(),
    amount: money("amount"),
    reason: varchar("reason", { length: 300 }).notNull(),
    payload: jsonb("payload").notNull().default({}),
    status: varchar("status", { length: 10 }).notNull().default("pending"),
    requestedBy: uuid("requested_by").notNull(),
    requestedAt: ts("requested_at").notNull().defaultNow(),
    expiresAt: ts("expires_at"),
    decidedBy: uuid("decided_by"),
    decidedAt: ts("decided_at"),
    decisionNote: varchar("decision_note", { length: 300 }),
  },
  (t) => [
    index("approvals_status_idx").on(t.clinicId, t.status, t.requestedAt),
    check("approvals_status_check", inList(t.status, ["pending", "approved", "rejected", "expired"])),
    check("approvals_kind_check", inList(t.kind, APPROVAL_KINDS)),
  ],
);

export const approvalDelegations = appSchema.table(
  "approval_delegations",
  {
    id: id(),
    clinicId: clinicId(),
    delegateId: uuid("delegate_id").notNull(),
    amountLimit: money("amount_limit").notNull(),
    validUntil: ts("valid_until").notNull(),
    createdBy: uuid("created_by").notNull(),
    revokedAt: ts("revoked_at"),
    createdAt: createdAt(),
  },
  (t) => [foreignKey({ name: "approval_delegations_user_fk", columns: [t.clinicId, t.delegateId], foreignColumns: [users.clinicId, users.id] })],
);

// ---------------------------------------------------------------------------
// Phase 7: insurance cases
// ---------------------------------------------------------------------------

export const insuranceCases = appSchema.table(
  "insurance_cases",
  {
    id: id(),
    clinicId: clinicId().references(() => clinics.id, { onDelete: "restrict" }),
    /** IC/2627/000001 */
    number: varchar("number", { length: 30 }).notNull(),
    patientId: uuid("patient_id").notNull(),
    requestId: uuid("request_id"),
    admissionId: uuid("admission_id"),
    payerId: uuid("payer_id").notNull(),
    policyNumber: varchar("policy_number", { length: 80 }),
    beneficiaryId: varchar("beneficiary_id", { length: 80 }),
    /** eligibility, preauth, enhancement, query, discharge, settlement, dispute */
    stage: varchar("stage", { length: 15 }).notNull().default("eligibility"),
    status: varchar("status", { length: 20 }).notNull().default("checking"),
    mode: varchar("mode", { length: 6 }).notNull().default("nhcx"),
    manualReason: varchar("manual_reason", { length: 40 }),
    amountRequested: money("amount_requested").notNull().default("0"),
    amountApproved: money("amount_approved").notNull().default("0"),
    amountSettled: money("amount_settled").notNull().default("0"),
    deductions: jsonb("deductions").notNull().default([]),
    /** [{ type, name, addedAt, addedBy, note }] */
    documents: jsonb("documents").notNull().default([]),
    ownerId: uuid("owner_id"),
    dueAt: ts("due_at"),
    exchangeReference: varchar("exchange_reference", { length: 100 }),
    cancelReason: varchar("cancel_reason", { length: 300 }),
    createdBy: uuid("created_by").notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique("insurance_cases_clinic_id_id_key").on(t.clinicId, t.id),
    uniqueIndex("insurance_cases_number_idx").on(t.clinicId, t.number),
    foreignKey({ name: "insurance_cases_patient_fk", columns: [t.clinicId, t.patientId], foreignColumns: [patients.clinicId, patients.id] }),
    foreignKey({ name: "insurance_cases_payer_fk", columns: [t.clinicId, t.payerId], foreignColumns: [payers.clinicId, payers.id] }),
    index("insurance_cases_stage_idx").on(t.clinicId, t.stage, t.status),
    check("insurance_cases_mode_check", inList(t.mode, ["nhcx", "manual"])),
    check("insurance_cases_stage_check", inList(t.stage, ["eligibility", "preauth", "enhancement", "query", "discharge", "settlement", "dispute", "closed"])),
  ],
);

/** Every step of a case: what was sent, what came back. Append-only. */
export const insuranceCaseEvents = appSchema.table(
  "insurance_case_events",
  {
    id: id(),
    clinicId: clinicId(),
    caseId: uuid("case_id").notNull(),
    stage: varchar("stage", { length: 15 }).notNull(),
    status: varchar("status", { length: 20 }).notNull(),
    direction: varchar("direction", { length: 4 }).notNull(),
    amount: money("amount"),
    category: varchar("category", { length: 30 }),
    note: text("note"),
    actorId: uuid("actor_id").notNull(),
    at: ts("at").notNull().defaultNow(),
  },
  (t) => [
    foreignKey({ name: "insurance_case_events_case_fk", columns: [t.clinicId, t.caseId], foreignColumns: [insuranceCases.clinicId, insuranceCases.id] }),
    index("insurance_case_events_case_idx").on(t.caseId, t.at),
    check("insurance_case_events_direction_check", inList(t.direction, ["out", "in", "note"])),
  ],
);

// ---------------------------------------------------------------------------
// Phase 8: ward stock, housekeeping, maintenance
// ---------------------------------------------------------------------------

export const wardItems = appSchema.table(
  "ward_items",
  {
    id: id(),
    clinicId: clinicId().references(() => clinics.id, { onDelete: "restrict" }),
    name: varchar("name", { length: 150 }).notNull(),
    category: varchar("category", { length: 20 }).notNull(),
    unit: varchar("unit", { length: 20 }).notNull().default("unit"),
    price: money("price").notNull().default("0"),
    chargeable: boolean("chargeable").notNull().default(true),
    isControlled: boolean("is_controlled").notNull().default(false),
    isActive: boolean("is_active").notNull().default(true),
    createdAt: createdAt(),
  },
  (t) => [
    unique("ward_items_clinic_id_id_key").on(t.clinicId, t.id),
    uniqueIndex("ward_items_name_idx").on(t.clinicId, t.name),
    check("ward_items_category_check", inList(t.category, ["medicine", "consumable", "surgical", "linen", "equipment", "stationery", "controlled"])),
  ],
);

/** Par and reorder level of an item in one store (ward or branch store). */
export const wardItemLevels = appSchema.table(
  "ward_item_levels",
  {
    clinicId: clinicId(),
    itemId: uuid("item_id").notNull(),
    locationId: uuid("location_id").notNull(),
    parLevel: integer("par_level").notNull().default(0),
    reorderLevel: integer("reorder_level").notNull().default(0),
  },
  (t) => [
    uniqueIndex("ward_item_levels_pk").on(t.clinicId, t.itemId, t.locationId),
    foreignKey({ name: "ward_item_levels_item_fk", columns: [t.clinicId, t.itemId], foreignColumns: [wardItems.clinicId, wardItems.id] }),
    foreignKey({ name: "ward_item_levels_location_fk", columns: [t.clinicId, t.locationId], foreignColumns: [hospitalLocations.clinicId, hospitalLocations.id] }),
  ],
);

export const wardBatches = appSchema.table(
  "ward_batches",
  {
    id: id(),
    clinicId: clinicId(),
    itemId: uuid("item_id").notNull(),
    locationId: uuid("location_id").notNull(),
    batchNo: varchar("batch_no", { length: 40 }).notNull(),
    expiry: date("expiry"),
    quantity: integer("quantity").notNull().default(0),
    inTransit: integer("in_transit").notNull().default(0),
    isRecalled: boolean("is_recalled").notNull().default(false),
    createdAt: createdAt(),
  },
  (t) => [
    unique("ward_batches_clinic_id_id_key").on(t.clinicId, t.id),
    uniqueIndex("ward_batches_key_idx").on(t.clinicId, t.itemId, t.locationId, t.batchNo),
    foreignKey({ name: "ward_batches_item_fk", columns: [t.clinicId, t.itemId], foreignColumns: [wardItems.clinicId, wardItems.id] }),
    foreignKey({ name: "ward_batches_location_fk", columns: [t.clinicId, t.locationId], foreignColumns: [hospitalLocations.clinicId, hospitalLocations.id] }),
    check("ward_batches_quantity_check", sql`${t.quantity} >= 0 AND ${t.inTransit} >= 0`),
  ],
);

/** The stock ledger: every change to a batch. Append-only; a trigger keeps the batch in step. */
export const wardStockMoves = appSchema.table(
  "ward_stock_moves",
  {
    id: id(),
    clinicId: clinicId(),
    batchId: uuid("batch_id").notNull(),
    kind: varchar("kind", { length: 15 }).notNull(),
    delta: integer("delta").notNull(),
    reason: varchar("reason", { length: 30 }),
    note: varchar("note", { length: 300 }),
    erVisitId: uuid("er_visit_id"),
    admissionId: uuid("admission_id"),
    indentId: uuid("indent_id"),
    chargeId: uuid("charge_id"),
    actorId: uuid("actor_id").notNull(),
    witnessId: uuid("witness_id"),
    at: ts("at").notNull().defaultNow(),
  },
  (t) => [
    foreignKey({ name: "ward_stock_moves_batch_fk", columns: [t.clinicId, t.batchId], foreignColumns: [wardBatches.clinicId, wardBatches.id] }),
    index("ward_stock_moves_batch_idx").on(t.batchId, t.at),
    index("ward_stock_moves_admission_idx").on(t.clinicId, t.admissionId),
    check("ward_stock_moves_kind_check", inList(t.kind, ["receive", "use", "return", "adjust", "transfer_out", "transfer_in", "damage", "issue", "patient_return"])),
    check("ward_stock_moves_delta_check", sql`${t.delta} <> 0`),
  ],
);

export const INDENT_STATUSES = ["draft", "submitted", "approved", "rejected", "issued", "partly_issued", "received", "discrepancy", "closed", "cancelled"] as const;

/** Ward indents to the store, and branch-to-branch transfers (kind = branch). */
export const indents = appSchema.table(
  "indents",
  {
    id: id(),
    clinicId: clinicId().references(() => clinics.id, { onDelete: "restrict" }),
    number: varchar("number", { length: 30 }).notNull(),
    kind: varchar("kind", { length: 8 }).notNull().default("ward"),
    fromLocationId: uuid("from_location_id").notNull(),
    toLocationId: uuid("to_location_id").notNull(),
    priority: varchar("priority", { length: 10 }).notNull().default("routine"),
    status: varchar("status", { length: 15 }).notNull().default("draft"),
    /** [{ itemId, name, requested, approved, issued: [{batchId, batchNo, qty}], received }] */
    lines: jsonb("lines").notNull().default([]),
    note: varchar("note", { length: 300 }),
    statusReason: varchar("status_reason", { length: 300 }),
    autoRaised: boolean("auto_raised").notNull().default(false),
    createdBy: uuid("created_by").notNull(),
    approvedBy: uuid("approved_by"),
    issuedBy: uuid("issued_by"),
    receivedBy: uuid("received_by"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique("indents_clinic_id_id_key").on(t.clinicId, t.id),
    uniqueIndex("indents_number_idx").on(t.clinicId, t.number),
    index("indents_status_idx").on(t.clinicId, t.status),
    check("indents_status_check", inList(t.status, INDENT_STATUSES)),
    check("indents_kind_check", inList(t.kind, ["ward", "branch"])),
  ],
);

export const wardStockCounts = appSchema.table(
  "ward_stock_counts",
  {
    id: id(),
    clinicId: clinicId(),
    locationId: uuid("location_id").notNull(),
    status: varchar("status", { length: 12 }).notNull().default("open"),
    /** [{ batchId, label, system, counted, reason }] */
    lines: jsonb("lines").notNull().default([]),
    startedBy: uuid("started_by").notNull(),
    startedAt: ts("started_at").notNull().defaultNow(),
    submittedAt: ts("submitted_at"),
    approvalId: uuid("approval_id"),
  },
  (t) => [check("ward_stock_counts_status_check", inList(t.status, ["open", "submitted", "approved", "rejected"]))],
);

export const crashCarts = appSchema.table(
  "crash_carts",
  {
    id: id(),
    clinicId: clinicId().references(() => clinics.id, { onDelete: "restrict" }),
    name: varchar("name", { length: 80 }).notNull(),
    locationId: uuid("location_id"),
    sealNumber: varchar("seal_number", { length: 40 }),
    /** [{ item, quantity, expiry }] */
    checklist: jsonb("checklist").notNull().default([]),
    status: varchar("status", { length: 20 }).notNull().default("ready"),
    lastCheckAt: ts("last_check_at"),
    createdAt: createdAt(),
  },
  (t) => [check("crash_carts_status_check", inList(t.status, ["ready", "seal_broken", "restock_required"]))],
);

export const crashCartChecks = appSchema.table("crash_cart_checks", {
  id: id(),
  clinicId: clinicId(),
  cartId: uuid("cart_id").notNull(),
  kind: varchar("kind", { length: 15 }).notNull(),
  sealIntact: boolean("seal_intact"),
  sealNumber: varchar("seal_number", { length: 40 }),
  note: varchar("note", { length: 300 }),
  checkedBy: uuid("checked_by").notNull(),
  checkedAt: ts("checked_at").notNull().defaultNow(),
});

/** Ward medicine requests to the pharmacy. */
export const wardMedicineRequests = appSchema.table(
  "ward_medicine_requests",
  {
    id: id(),
    clinicId: clinicId(),
    admissionId: uuid("admission_id").notNull(),
    orderId: uuid("order_id"),
    medicine: varchar("medicine", { length: 200 }).notNull(),
    quantity: integer("quantity").notNull(),
    status: varchar("status", { length: 15 }).notNull().default("requested"),
    note: varchar("note", { length: 300 }),
    returnedQuantity: integer("returned_quantity").notNull().default(0),
    requestedBy: uuid("requested_by").notNull(),
    updatedBy: uuid("updated_by"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    foreignKey({ name: "ward_medicine_requests_admission_fk", columns: [t.clinicId, t.admissionId], foreignColumns: [admissions.clinicId, admissions.id] }),
    index("ward_medicine_requests_status_idx").on(t.clinicId, t.status),
    check("ward_medicine_requests_status_check", inList(t.status, ["requested", "issued", "not_available", "received", "returned", "closed"])),
    check("ward_medicine_requests_quantity_check", sql`${t.quantity} > 0`),
  ],
);

export const housekeepingTasks = appSchema.table(
  "housekeeping_tasks",
  {
    id: id(),
    clinicId: clinicId(),
    taskType: varchar("task_type", { length: 15 }).notNull(),
    bedId: uuid("bed_id"),
    locationId: uuid("location_id"),
    description: varchar("description", { length: 300 }),
    isUrgent: boolean("is_urgent").notNull().default(false),
    status: varchar("status", { length: 12 }).notNull().default("pending"),
    assignedTo: uuid("assigned_to"),
    /** [{ item, done }] */
    checklist: jsonb("checklist").notNull().default([]),
    photoNote: varchar("photo_note", { length: 300 }),
    reworkReason: varchar("rework_reason", { length: 30 }),
    dueAt: ts("due_at"),
    requestedBy: uuid("requested_by").notNull(),
    startedAt: ts("started_at"),
    completedAt: ts("completed_at"),
    verifiedAt: ts("verified_at"),
    verifiedBy: uuid("verified_by"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("housekeeping_tasks_status_idx").on(t.clinicId, t.status),
    foreignKey({ name: "housekeeping_tasks_bed_fk", columns: [t.clinicId, t.bedId], foreignColumns: [beds.clinicId, beds.id] }),
    check("housekeeping_tasks_status_check", inList(t.status, ["pending", "assigned", "in_progress", "completed", "verified", "rework"])),
    check("housekeeping_tasks_type_check", inList(t.taskType, ["turnover", "terminal", "daily_round", "spill", "urgent"])),
  ],
);

export const maintenanceTickets = appSchema.table(
  "maintenance_tickets",
  {
    id: id(),
    clinicId: clinicId(),
    bedId: uuid("bed_id"),
    locationId: uuid("location_id"),
    issue: varchar("issue", { length: 300 }).notNull(),
    blocksBed: boolean("blocks_bed").notNull().default(false),
    status: varchar("status", { length: 12 }).notNull().default("open"),
    resolution: varchar("resolution", { length: 300 }),
    raisedBy: uuid("raised_by").notNull(),
    resolvedBy: uuid("resolved_by"),
    createdAt: createdAt(),
    resolvedAt: ts("resolved_at"),
  },
  (t) => [index("maintenance_tickets_status_idx").on(t.clinicId, t.status), check("maintenance_tickets_status_check", inList(t.status, ["open", "in_progress", "resolved"]))],
);

/** Linen counts and biomedical waste handover. Append-only logs. */
export const linenWasteLog = appSchema.table(
  "linen_waste_log",
  {
    id: id(),
    clinicId: clinicId(),
    kind: varchar("kind", { length: 6 }).notNull(),
    locationId: uuid("location_id"),
    /** Linen: issued, soiled, sent, returned. Waste: yellow, red, white, blue. */
    category: varchar("category", { length: 10 }).notNull(),
    quantity: numeric("quantity", { precision: 8, scale: 2 }).notNull(),
    unit: varchar("unit", { length: 6 }).notNull(),
    handedTo: varchar("handed_to", { length: 120 }),
    recordedBy: uuid("recorded_by").notNull(),
    recordedAt: ts("recorded_at").notNull().defaultNow(),
  },
  (t) => [check("linen_waste_log_kind_check", inList(t.kind, ["linen", "waste"])), check("linen_waste_log_quantity_check", sql`${t.quantity} > 0`)],
);

// ---------------------------------------------------------------------------
// Across phases: timeline and in-app notifications
// ---------------------------------------------------------------------------

/** One timeline for ER visits, admissions, beds and requests. Append-only. */
export const hospitalEvents = appSchema.table(
  "hospital_events",
  {
    id: id(),
    clinicId: clinicId(),
    subjectType: varchar("subject_type", { length: 15 }).notNull(),
    subjectId: uuid("subject_id").notNull(),
    erVisitId: uuid("er_visit_id"),
    admissionId: uuid("admission_id"),
    bedId: uuid("bed_id"),
    kind: varchar("kind", { length: 40 }).notNull(),
    text: varchar("text", { length: 500 }).notNull(),
    details: jsonb("details"),
    actorId: uuid("actor_id"),
    at: ts("at").notNull().defaultNow(),
  },
  (t) => [
    index("hospital_events_subject_idx").on(t.clinicId, t.subjectType, t.subjectId, t.at),
    index("hospital_events_admission_idx").on(t.clinicId, t.admissionId, t.at),
    index("hospital_events_er_idx").on(t.clinicId, t.erVisitId, t.at),
    index("hospital_events_kind_idx").on(t.clinicId, t.kind, t.at),
  ],
);

/** In-app notifications, to a person or to everyone holding a permission. No clinical detail. */
export const notifications = appSchema.table(
  "notifications",
  {
    id: id(),
    clinicId: clinicId(),
    userId: uuid("user_id"),
    permission: varchar("permission", { length: 60 }),
    priority: varchar("priority", { length: 10 }).notNull().default("normal"),
    title: varchar("title", { length: 200 }).notNull(),
    body: varchar("body", { length: 500 }),
    href: varchar("href", { length: 300 }),
    createdAt: createdAt(),
  },
  (t) => [
    index("notifications_user_idx").on(t.clinicId, t.userId, t.createdAt),
    index("notifications_permission_idx").on(t.clinicId, t.permission, t.createdAt),
    check("notifications_target_check", sql`${t.userId} IS NOT NULL OR ${t.permission} IS NOT NULL`),
    check("notifications_priority_check", inList(t.priority, ["critical", "high", "normal"])),
  ],
);

export const notificationReads = appSchema.table(
  "notification_reads",
  {
    clinicId: clinicId(),
    notificationId: uuid("notification_id").notNull(),
    userId: uuid("user_id").notNull(),
    readAt: ts("read_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("notification_reads_pk").on(t.clinicId, t.notificationId, t.userId)],
);

/** Running ER charges; moved onto the admission bill when the patient is admitted. */
export const erCharges = appSchema.table(
  "er_charges",
  {
    id: id(),
    clinicId: clinicId(),
    erVisitId: uuid("er_visit_id").notNull(),
    kind: varchar("kind", { length: 15 }).notNull(),
    description: varchar("description", { length: 300 }).notNull(),
    quantity: integer("quantity").notNull().default(1),
    unitAmount: money("unit_amount").notNull(),
    amount: money("amount").notNull(),
    /** The admission charge it became, once admitted. */
    admissionChargeId: uuid("admission_charge_id"),
    createdBy: uuid("created_by").notNull(),
    createdAt: createdAt(),
    voidedAt: ts("voided_at"),
    voidReason: varchar("void_reason", { length: 300 }),
  },
  (t) => [
    foreignKey({ name: "er_charges_visit_fk", columns: [t.clinicId, t.erVisitId], foreignColumns: [erVisits.clinicId, erVisits.id] }),
    index("er_charges_visit_idx").on(t.erVisitId),
    check("er_charges_amount_check", sql`${t.amount} = ${t.unitAmount} * ${t.quantity} AND ${t.quantity} > 0`),
  ],
);
