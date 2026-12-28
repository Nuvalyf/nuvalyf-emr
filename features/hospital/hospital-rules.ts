// Pure rules for the hospital IPD and ER flow (unit tested in
// tests/unit/hospital-rules.test.ts). No database and no session here.
import { DEFAULT_TRIAGE, FREQUENCIES, wardTypeOf, type TriageLevel } from "./lists";

// ---------------------------------------------------------------------------
// Status transitions
// ---------------------------------------------------------------------------

export class TransitionError extends Error {}

/** Allowed next statuses per current status. */
export function assertTransition(map: Record<string, readonly string[]>, from: string, to: string, label = "record") {
  if (!(map[from] ?? []).includes(to)) {
    throw new TransitionError(`This ${label} is ${from.replaceAll("_", " ")}; it cannot move to ${to.replaceAll("_", " ")}.`);
  }
}

export const ER_FLOW: Record<string, readonly string[]> = {
  arrived: ["triaged", "in_bay", "under_treatment", "disposition_decided", "lwbs", "lama", "deceased"],
  triaged: ["triaged", "in_bay", "under_treatment", "disposition_decided", "lwbs", "lama", "deceased"],
  in_bay: ["in_bay", "under_treatment", "observation", "disposition_decided", "lama", "deceased"],
  under_treatment: ["under_treatment", "in_bay", "observation", "disposition_decided", "lama", "deceased"],
  observation: ["observation", "under_treatment", "disposition_decided", "lama", "deceased"],
  disposition_decided: ["disposition_decided", "under_treatment", "admitted", "discharged", "referred", "to_ot", "deceased", "lama"],
};

export const REQUEST_FLOW: Record<string, readonly string[]> = {
  draft: ["requested", "awaiting_bed", "cancelled"],
  requested: ["awaiting_bed", "bed_reserved", "cancelled", "no_show"],
  awaiting_bed: ["bed_reserved", "cancelled", "no_show"],
  bed_reserved: ["admitted", "awaiting_bed", "cancelled", "no_show"],
};

export const STAGE_FLOW: Record<string, readonly string[]> = {
  awaiting_arrival: ["in_ward", "discharge_planned", "cancelled"],
  in_ward: ["discharge_planned", "discharge_ordered", "cancelled"],
  discharge_planned: ["in_ward", "discharge_ordered"],
  discharge_ordered: ["in_ward", "discharged"],
  discharged: ["closed"],
};

export const TRANSFER_FLOW: Record<string, readonly string[]> = {
  requested: ["bed_reserved", "ready_to_move", "rejected", "cancelled", "sent_out"],
  bed_reserved: ["ready_to_move", "requested", "rejected", "cancelled"],
  ready_to_move: ["in_transit", "cancelled"],
  in_transit: ["completed"],
  sent_out: ["completed"],
};

export const ORDER_FLOW: Record<string, readonly string[]> = {
  draft: ["ordered", "pending_countersign", "cancelled"],
  pending_countersign: ["ordered", "cancelled"],
  ordered: ["acknowledged", "in_progress", "completed", "on_hold", "cancelled", "discontinued"],
  acknowledged: ["in_progress", "completed", "on_hold", "discontinued"],
  in_progress: ["completed", "on_hold", "discontinued"],
  on_hold: ["ordered", "discontinued", "cancelled"],
};

export const HOUSEKEEPING_FLOW: Record<string, readonly string[]> = {
  pending: ["assigned", "in_progress"],
  assigned: ["in_progress", "pending"],
  in_progress: ["completed"],
  completed: ["verified", "rework"],
  rework: ["in_progress", "assigned"],
};

export const INDENT_FLOW: Record<string, readonly string[]> = {
  draft: ["submitted", "cancelled"],
  submitted: ["approved", "rejected", "cancelled"],
  approved: ["issued", "partly_issued", "cancelled"],
  partly_issued: ["issued", "partly_issued", "received", "discrepancy", "closed"],
  issued: ["received", "discrepancy"],
  discrepancy: ["closed"],
  received: ["closed"],
};

// ---------------------------------------------------------------------------
// Triage
// ---------------------------------------------------------------------------

export function triageScale(saved: unknown): TriageLevel[] {
  if (!Array.isArray(saved)) return DEFAULT_TRIAGE;
  return DEFAULT_TRIAGE.map((d) => {
    const s = saved.find((x) => x && typeof x === "object" && (x as { level?: number }).level === d.level) as Partial<TriageLevel> | undefined;
    return {
      level: d.level,
      name: typeof s?.name === "string" && s.name.trim() ? s.name : d.name,
      meaning: typeof s?.meaning === "string" && s.meaning.trim() ? s.meaning : d.meaning,
      colour: typeof s?.colour === "string" && /^#[0-9a-f]{6}$/i.test(s.colour) ? s.colour : d.colour,
      targetMinutes: Number.isInteger(s?.targetMinutes) ? (s!.targetMinutes as number) : d.targetMinutes,
      retriageMinutes: Number.isInteger(s?.retriageMinutes) && (s!.retriageMinutes as number) > 0 ? (s!.retriageMinutes as number) : d.retriageMinutes,
    };
  });
}

/** Lowering priority (a higher level number) needs a reason. */
export function triageChangeNeedsReason(previous: number | null, next: number): boolean {
  return previous !== null && next > previous;
}

export function retriageDue(level: number, at: Date, scale: TriageLevel[] = DEFAULT_TRIAGE): Date {
  const minutes = scale.find((l) => l.level === level)?.retriageMinutes ?? 60;
  return new Date(at.getTime() + minutes * 60_000);
}

/** The ER board tab a card belongs to. */
export function erTab(v: { status: string; zone: string | null; triageLevel: number | null; disposition: string | null }): string {
  if (["admitted", "discharged", "referred", "to_ot", "deceased", "lama", "lwbs"].includes(v.status)) return "left";
  if (v.status === "disposition_decided" && v.disposition === "admit") return "awaiting_bed";
  if (v.status === "arrived" || v.triageLevel === null) return "waiting";
  if (v.status === "observation" || v.zone === "observation") return "observation";
  if (v.zone === "resuscitation" || v.triageLevel === 1) return "resuscitation";
  if (v.zone === "fast_track" || (v.triageLevel !== null && v.triageLevel >= 4 && !v.zone)) return "fast_track";
  return "acute";
}

// ---------------------------------------------------------------------------
// Vitals
// ---------------------------------------------------------------------------

export type VitalsInput = {
  temperature?: number | null;
  pulse?: number | null;
  systolic?: number | null;
  diastolic?: number | null;
  respiratoryRate?: number | null;
  spo2?: number | null;
  pain?: number | null;
  bloodSugar?: number | null;
  weight?: number | null;
  consciousness?: string | null;
};

/** Values no living patient can have: rejected outright. */
const POSSIBLE: Record<string, [number, number, string]> = {
  temperature: [25, 45, "Temperature (°C)"],
  pulse: [20, 250, "Pulse"],
  systolic: [40, 300, "Systolic BP"],
  diastolic: [20, 200, "Diastolic BP"],
  respiratoryRate: [4, 80, "Respiratory rate"],
  spo2: [40, 100, "SpO2"],
  pain: [0, 10, "Pain score"],
  bloodSugar: [10, 1000, "Blood sugar"],
  weight: [0.3, 400, "Weight"],
};

export type AlertLimits = Partial<Record<keyof typeof POSSIBLE, { low?: number; high?: number }>>;

/** Default limits that ask the nurse to confirm and raise an alert. */
export const DEFAULT_ALERT_LIMITS: AlertLimits = {
  temperature: { low: 35, high: 38.5 },
  pulse: { low: 50, high: 120 },
  systolic: { low: 90, high: 180 },
  diastolic: { low: 50, high: 110 },
  respiratoryRate: { low: 10, high: 25 },
  spo2: { low: 92 },
  pain: { high: 7 },
  bloodSugar: { low: 70, high: 300 },
};

export function impossibleVitals(v: VitalsInput): string[] {
  const problems: string[] = [];
  for (const [key, [min, max, label]] of Object.entries(POSSIBLE)) {
    const value = v[key as keyof VitalsInput];
    if (typeof value === "number" && (value < min || value > max)) problems.push(`${label} ${value} is not possible (${min}–${max}).`);
  }
  if (typeof v.systolic === "number" && typeof v.diastolic === "number" && v.diastolic >= v.systolic) problems.push("Diastolic must be below systolic.");
  return problems;
}

export function abnormalVitals(v: VitalsInput, limits: AlertLimits = DEFAULT_ALERT_LIMITS): string[] {
  const out: string[] = [];
  for (const [key, limit] of Object.entries(limits)) {
    const value = v[key as keyof VitalsInput];
    if (typeof value !== "number" || !limit) continue;
    const label = POSSIBLE[key]?.[2] ?? key;
    if (limit.low !== undefined && value < limit.low) out.push(`${label} low (${value})`);
    if (limit.high !== undefined && value > limit.high) out.push(`${label} high (${value})`);
  }
  if (v.consciousness && v.consciousness !== "alert") out.push(`Consciousness: ${v.consciousness}`);
  return out;
}

/** Critical: an emergency, not just abnormal. */
export function isCriticalVitals(v: VitalsInput): boolean {
  return (
    (typeof v.spo2 === "number" && v.spo2 < 88) ||
    (typeof v.systolic === "number" && v.systolic < 80) ||
    (typeof v.pulse === "number" && (v.pulse < 40 || v.pulse > 140)) ||
    (typeof v.respiratoryRate === "number" && (v.respiratoryRate < 8 || v.respiratoryRate > 30)) ||
    v.consciousness === "unresponsive"
  );
}

export function vitalsHoursFor(wardType: string | null | undefined, saved?: Record<string, number>): number {
  if (wardType && saved && Number.isFinite(saved[wardType]) && saved[wardType] > 0) return saved[wardType];
  return wardTypeOf(wardType)?.vitalsHours ?? 6;
}

// ---------------------------------------------------------------------------
// Beds and allocation
// ---------------------------------------------------------------------------

export type BedFacts = {
  wardType: string | null;
  genderRule: string | null;
  ageGroup: string | null;
  careSetting: string | null;
  features: string[];
  isolationRoom: boolean;
};
export type PatientFacts = { sex: string | null; age: number | null; wardType: string; needs: string[]; isolationType: string | null };

export type Mismatch = { kind: "ward_type" | "gender" | "age" | "isolation" | "feature"; text: string; approval: "none" | "admin" | "clinical" };

const AGE_RANGES: Record<string, [number, number]> = { newborn: [0, 0], child: [0, 17], adult: [18, 200], senior: [60, 200], all: [0, 200] };

/** Reasons a bed does not suit a patient; gender and age need admin approval, isolation needs clinical. */
export function bedMismatches(bed: BedFacts, p: PatientFacts): Mismatch[] {
  const out: Mismatch[] = [];
  if (bed.wardType && bed.wardType !== p.wardType) out.push({ kind: "ward_type", text: `Ward type is ${wardTypeOf(bed.wardType)?.label ?? bed.wardType}, request is ${wardTypeOf(p.wardType)?.label ?? p.wardType}`, approval: "none" });
  if (bed.genderRule && (bed.genderRule === "male" || bed.genderRule === "female") && p.sex && p.sex !== "unknown" && p.sex !== bed.genderRule) {
    out.push({ kind: "gender", text: `${bed.genderRule === "male" ? "Male" : "Female"} ward`, approval: "admin" });
  }
  if (bed.ageGroup && bed.ageGroup !== "all" && p.age !== null) {
    const [min, max] = AGE_RANGES[bed.ageGroup] ?? [0, 200];
    if (p.age < min || p.age > max) out.push({ kind: "age", text: `Ward is for ${bed.ageGroup} patients`, approval: "admin" });
  }
  if (p.isolationType && !bed.isolationRoom) out.push({ kind: "isolation", text: `Needs ${p.isolationType} isolation; bed is not in an isolation ward`, approval: "clinical" });
  const featureFor: Record<string, string> = { oxygen: "oxygen", ventilator: "ventilator", monitor: "monitor" };
  for (const need of p.needs) {
    const feature = featureFor[need];
    if (feature && !bed.features.includes(feature)) out.push({ kind: "feature", text: `No ${feature} at this bed`, approval: "none" });
  }
  if (p.needs.includes("bariatric") && bed.careSetting !== "bariatric") out.push({ kind: "feature", text: "Not a bariatric bed", approval: "none" });
  if (p.needs.includes("fall_risk") && bed.careSetting !== "low" && !bed.features.includes("alarm")) out.push({ kind: "feature", text: "Not a low bed and no bed alarm (fall risk)", approval: "none" });
  return out;
}

export function approvalNeeded(mismatches: Mismatch[]): "none" | "admin" | "clinical" {
  if (mismatches.some((m) => m.approval === "clinical")) return "clinical";
  if (mismatches.some((m) => m.approval === "admin")) return "admin";
  return "none";
}

/** Setup check: a bed type that does not suit the ward type. */
export function bedSuitsWard(careSetting: string | null, wardType: string | null): boolean {
  if (!careSetting || !wardType) return true;
  const ward = wardTypeOf(wardType);
  return !ward || (ward.beds as readonly string[]).includes(careSetting);
}

// ---------------------------------------------------------------------------
// Estimates and tax
// ---------------------------------------------------------------------------

export type EstimateLine = { label: string; amount: number };

/** Bed, nursing, visit and package costs for the expected stay (minor units). */
export function buildEstimate(input: { days: number; dailyRate: number; nursingFee: number; visitFee: number; visitsPerDay?: number; packagePrice?: number | null; procedures?: number }): { lines: EstimateLine[]; total: number } {
  const days = Math.max(1, Math.round(input.days));
  const lines: EstimateLine[] = [];
  if (input.packagePrice) lines.push({ label: "Package", amount: input.packagePrice });
  else {
    lines.push({ label: `Bed: ${days} day(s)`, amount: input.dailyRate * days });
    if (input.nursingFee) lines.push({ label: `Nursing: ${days} day(s)`, amount: input.nursingFee * days });
    if (input.visitFee) lines.push({ label: `Doctor visits: ${days * (input.visitsPerDay ?? 1)}`, amount: input.visitFee * days * (input.visitsPerDay ?? 1) });
  }
  if (input.procedures) lines.push({ label: "Procedures and consumables (estimated)", amount: input.procedures });
  return { lines, total: lines.reduce((s, l) => s + l.amount, 0) };
}

/**
 * GST on room rent: non-ICU room rent above the threshold per patient per day
 * attracts the rate (5 %, no input credit). Configurable; the accountant confirms.
 * All amounts in minor units.
 */
export function roomRentTax(lines: { dailyRate: number; amount: number; isCriticalCare: boolean }[], rule: { enabled: boolean; thresholdPerDay: number; ratePercent: number }): number {
  if (!rule.enabled) return 0;
  return lines.filter((l) => !l.isCriticalCare && l.dailyRate > rule.thresholdPerDay).reduce((s, l) => s + Math.round((l.amount * rule.ratePercent) / 100), 0);
}

// ---------------------------------------------------------------------------
// Medication schedule
// ---------------------------------------------------------------------------

/** Dose times for an order, starting at `start`, for `days` days (default 1). */
export function doseTimes(frequency: string, start: Date, days = 1, everyHours?: number | null): Date[] {
  const f = FREQUENCIES.find((x) => x.value === frequency);
  if (!f) return [];
  if (f.value === "as_needed") return [];
  if (f.value === "once" || f.value === "immediately") return [start];
  const interval = f.value === "every_n" ? Math.max(1, everyHours ?? 0) : 24 / f.perDay;
  if (!Number.isFinite(interval) || interval <= 0) return [];
  const count = Math.min(200, Math.floor((Math.max(1, days) * 24) / interval));
  return Array.from({ length: count }, (_, i) => new Date(start.getTime() + i * interval * 3_600_000));
}

/** SCHEDULED, DUE (within the hour), OVERDUE, or the recorded outcome. */
export function doseState(d: { status: string; dueAt: Date }, now = new Date()): "scheduled" | "due" | "overdue" | "given" | "held" | "refused" | "missed" {
  if (d.status !== "scheduled") return d.status as "given" | "held" | "refused" | "missed";
  const diff = d.dueAt.getTime() - now.getTime();
  if (diff < -60 * 60_000) return "overdue";
  if (diff <= 60 * 60_000) return "due";
  return "scheduled";
}

// ---------------------------------------------------------------------------
// Ward stock
// ---------------------------------------------------------------------------

export type StockFlag = "in_stock" | "low" | "out" | "near_expiry" | "expired" | "recalled";

export function stockFlag(b: { quantity: number; expiry: string | null; isRecalled: boolean }, reorderLevel: number, today: string, nearDays = 60): StockFlag {
  if (b.isRecalled) return "recalled";
  if (b.expiry && b.expiry < today) return "expired";
  if (b.quantity <= 0) return "out";
  if (b.expiry) {
    const near = new Date(`${today}T00:00:00Z`);
    near.setUTCDate(near.getUTCDate() + nearDays);
    if (b.expiry <= near.toISOString().slice(0, 10)) return "near_expiry";
  }
  if (b.quantity <= reorderLevel) return "low";
  return "in_stock";
}

/** First expiry first out: which batches to take `quantity` from. */
export function pickFefo<B extends { id: string; quantity: number; expiry: string | null; isRecalled: boolean }>(batches: B[], quantity: number, today: string): { batch: B; take: number }[] {
  const usable = batches
    .filter((b) => b.quantity > 0 && !b.isRecalled && !(b.expiry && b.expiry < today))
    .sort((a, b) => (a.expiry ?? "9999-12-31").localeCompare(b.expiry ?? "9999-12-31"));
  const picks: { batch: B; take: number }[] = [];
  let left = quantity;
  for (const batch of usable) {
    if (left <= 0) break;
    const take = Math.min(batch.quantity, left);
    picks.push({ batch, take });
    left -= take;
  }
  return picks;
}

// ---------------------------------------------------------------------------
// Discharge
// ---------------------------------------------------------------------------

export const MANDATORY_SUMMARY_KEYS = ["diagnosis", "course", "condition", "medications", "advice", "followUp"];

/** Departments that must clear before the patient leaves. */
export function clearanceDepartments(input: { payerType: string; hasPharmacy: boolean; hasLab: boolean }): string[] {
  const out = ["doctor", "nursing", "billing"];
  if (input.hasPharmacy) out.push("pharmacy");
  if (input.hasLab) out.push("lab");
  if (input.payerType !== "self") out.push("insurance");
  return out;
}

/** Day of stay, counting the admission day as day 1. */
export function dayOfStay(admittedAt: Date, now = new Date()): number {
  return Math.max(1, Math.floor((now.getTime() - admittedAt.getTime()) / 86_400_000) + 1);
}
