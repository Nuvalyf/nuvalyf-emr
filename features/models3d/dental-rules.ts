// The dental part of a patient's points file: gum (periodontal) measurements,
// the bite, dental alerts, the treatment plan, images and saved visits. Its
// shape and the pure rules that change it. Tooth findings themselves are
// ordinary points (point-rules.ts), like on every other organ model.
import { z } from "zod";
import { DENTAL_GROUPS, IMPLANT_IN_SITU, MISSING_TOOTH, dentalGroupOf, isTooth, toothOfPart, type DentalGroup } from "./dental-anatomy";

export const toothSchema = z.number().int().refine(isTooth, "Choose a tooth");

/* ------------------------------------------------------------ shapes */

/** Order of the six probing depths. */
export const PERIO_SITES = ["Buccal distal", "Buccal mid", "Buccal mesial", "Lingual distal", "Lingual mid", "Lingual mesial"] as const;
/** A pocket this deep (mm) counts as a concern; from DEEP_POCKET_MM on it is shown as deep. */
export const POCKET_MM = 4;
export const DEEP_POCKET_MM = 6;

const depth = z.number().int().min(0).max(15);
export const perioSchema = z.object({
  /** Millimetres, in the order of PERIO_SITES; 0 = not probed. */
  depths: z.array(depth).length(6),
  bleeding: z.boolean(),
  mobility: z.number().int().min(0).max(3),
  recession: z.number().int().min(0).max(15),
  recordedBy: z.string(),
  recordedAt: z.string(),
});
export type PerioRecord = z.infer<typeof perioSchema>;
export type PerioInput = Pick<PerioRecord, "depths" | "bleeding" | "mobility" | "recession">;

export const MOLAR_CLASSES = ["Class I", "Class II div 1", "Class II div 2", "Class III"] as const;
export const MIDLINES = ["Centred", "Shifted right", "Shifted left"] as const;
export const occlusionSchema = z.object({
  molar: z.enum(MOLAR_CLASSES),
  overbite: z.number().min(-20).max(20).nullable(),
  overjet: z.number().min(-20).max(20).nullable(),
  midline: z.enum(MIDLINES),
  notes: z.string().max(2000),
  recordedBy: z.string(),
  recordedAt: z.string(),
});
export type OcclusionRecord = z.infer<typeof occlusionSchema>;
export type OcclusionInput = Omit<OcclusionRecord, "recordedBy" | "recordedAt">;

/** Allergies are not here: they belong to the patient's allergy record. */
export const DENTAL_ALERTS = ["Anticoagulant therapy", "Antibiotic prophylaxis needed", "Cardiac condition", "Diabetes", "Pregnancy", "Bisphosphonate / antiresorptive therapy"] as const;
export type DentalAlert = (typeof DENTAL_ALERTS)[number];

export const PLAN_STATUSES = ["Proposed", "Planned", "Completed"] as const;
export type PlanStatus = (typeof PLAN_STATUSES)[number];

export const PROCEDURES: { group: string; items: string[] }[] = [
  { group: "Restorative", items: ["Filling", "Crown", "Inlay / onlay"] },
  { group: "Endodontics", items: ["Root canal treatment", "Pulpotomy", "Root canal retreatment"] },
  { group: "Periodontics", items: ["Scaling and root planing", "Gum graft"] },
  { group: "Oral surgery", items: ["Extraction", "Wisdom tooth removal"] },
  { group: "Prosthodontics", items: ["Implant", "Bridge"] },
  { group: "Orthodontics", items: ["Braces / aligners", "Retainer"] },
];
export const PROCEDURE_NAMES = PROCEDURES.flatMap((g) => g.items);
/** Planned for a whole arch, not one tooth. */
export const ARCH_PROCEDURES = ["Braces / aligners", "Retainer"];
export const procedureGroup = (procedure: string) => PROCEDURES.find((g) => g.items.includes(procedure))?.group ?? "";

/** One line for the patient about what the treatment does. */
export const PROCEDURE_PLAIN: Record<string, string> = {
  Filling: "Removes decay and rebuilds the tooth with filling material.",
  Crown: "Covers the tooth with a custom cap to protect it.",
  "Inlay / onlay": "Repairs the biting surface with a custom-made piece.",
  "Root canal treatment": "Cleans and seals the inside of the tooth and its canals.",
  Pulpotomy: "Removes the inflamed part of the nerve and keeps the rest of the tooth.",
  "Root canal retreatment": "Cleans and seals a treated root canal again.",
  "Scaling and root planing": "Deep cleaning below the gum line.",
  "Gum graft": "Covers an exposed root with gum tissue.",
  Extraction: "Removes the tooth; replacement options can follow.",
  "Wisdom tooth removal": "Removes the third molar.",
  Implant: "Replaces a missing tooth with a post anchored in the jaw bone.",
  Bridge: "Replaces a missing tooth using the teeth beside it as support.",
  "Braces / aligners": "Gradually moves teeth into a better position.",
  Retainer: "Holds the teeth in place after they were moved.",
};

export const planItemSchema = z.object({
  id: z.string().regex(/^T[1-9][0-9]*$/),
  tooth: toothSchema.nullable(),
  arch: z.enum(["Upper", "Lower"]).nullable(),
  procedure: z.string().max(100),
  detail: z.string().max(200),
  status: z.enum(PLAN_STATUSES),
  addedBy: z.string(),
  addedAt: z.string(),
  updatedBy: z.string().nullable(),
  updatedAt: z.string().nullable(),
});
export type PlanItem = z.infer<typeof planItemSchema>;
export type PlanInput = Pick<PlanItem, "tooth" | "arch" | "procedure" | "detail" | "status">;

export const IMAGE_TYPES = ["Bitewing", "Periapical", "Panoramic", "CBCT slice", "Intraoral photo"] as const;
export const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
export const MAX_DENTAL_IMAGES = 60;
export const dentalImageSchema = z.object({
  id: z.uuid(),
  tooth: toothSchema,
  type: z.enum(IMAGE_TYPES),
  contentType: z.enum(["image/jpeg", "image/png"]),
  sizeBytes: z.number().int().positive(),
  addedBy: z.string(),
  addedAt: z.string(),
});
export type DentalImage = z.infer<typeof dentalImageSchema>;

const snapshotSchema = z.object({
  findings: z.array(z.object({ tooth: toothSchema.nullable(), condition: z.string().max(200) })),
  depths: z.record(z.string(), z.array(depth).length(6)),
  plan: z.array(z.object({ id: z.string(), tooth: toothSchema.nullable(), arch: z.string().nullable(), procedure: z.string(), status: z.enum(PLAN_STATUSES) })),
});
export type VisitSnapshot = z.infer<typeof snapshotSchema>;

export const dentalVisitSchema = z.object({
  id: z.string().regex(/^V[1-9][0-9]*$/),
  label: z.string().max(100),
  savedBy: z.string(),
  savedAt: z.string(),
  snapshot: snapshotSchema,
});
export type DentalVisit = z.infer<typeof dentalVisitSchema>;

export const dentalChartSchema = z.object({
  /** By FDI tooth number. */
  perio: z.record(z.string().regex(/^[1-8][1-8]$/), perioSchema),
  occlusion: occlusionSchema.nullable(),
  alerts: z.array(z.enum(DENTAL_ALERTS)),
  alertNotes: z.string().max(2000),
  plan: z.array(planItemSchema),
  images: z.array(dentalImageSchema),
  visits: z.array(dentalVisitSchema),
});
export type DentalChart = z.infer<typeof dentalChartSchema>;

export function emptyChart(): DentalChart {
  return { perio: {}, occlusion: null, alerts: [], alertNotes: "", plan: [], images: [], visits: [] };
}

/** Whether anything has been charted. */
export function hasDentalData(c: DentalChart | null): c is DentalChart {
  return !!c && (Object.keys(c.perio).length > 0 || !!c.occlusion || c.alerts.length > 0 || !!c.alertNotes || c.plan.length > 0 || c.images.length > 0 || c.visits.length > 0);
}

/* ------------------------------------------------------------ changes */

export type By = { actorId: string; at: string };

const nextId = (prefix: string, list: readonly { id: string }[]) => `${prefix}${list.reduce((max, x) => Math.max(max, Number(x.id.slice(1))), 0) + 1}`;

/** Saves one tooth's gum measurements; null clears them. */
export function setPerio(c: DentalChart, tooth: number, input: PerioInput | null, by: By): DentalChart {
  const perio = { ...c.perio };
  if (input) perio[tooth] = { ...input, recordedBy: by.actorId, recordedAt: by.at };
  else delete perio[tooth];
  return { ...c, perio };
}

export function setOcclusion(c: DentalChart, input: OcclusionInput, by: By): DentalChart {
  return { ...c, occlusion: { ...input, recordedBy: by.actorId, recordedAt: by.at } };
}

export function setAlerts(c: DentalChart, alerts: DentalAlert[], alertNotes: string): DentalChart {
  return { ...c, alerts: DENTAL_ALERTS.filter((a) => alerts.includes(a)), alertNotes };
}

export function addPlanItem(c: DentalChart, input: PlanInput, by: By): { chart: DentalChart; item: PlanItem } {
  const item: PlanItem = { ...input, id: nextId("T", c.plan), addedBy: by.actorId, addedAt: by.at, updatedBy: null, updatedAt: null };
  return { chart: { ...c, plan: [...c.plan, item] }, item };
}

export function setPlanStatus(c: DentalChart, id: string, status: PlanStatus, by: By): { chart: DentalChart; item: PlanItem } | null {
  const before = c.plan.find((p) => p.id === id);
  if (!before) return null;
  const item: PlanItem = { ...before, status, updatedBy: by.actorId, updatedAt: by.at };
  return { chart: { ...c, plan: c.plan.map((p) => (p.id === id ? item : p)) }, item };
}

export function removePlanItem(c: DentalChart, id: string): { chart: DentalChart; removed: PlanItem } | null {
  const removed = c.plan.find((p) => p.id === id);
  return removed ? { chart: { ...c, plan: c.plan.filter((p) => p.id !== id) }, removed } : null;
}

/** A finding as the dental summaries need it. */
export type DentalFinding = { condition: string; status: "Active" | "Resolved"; anatomy: { partKey?: string } | null };

export function takeSnapshot(c: DentalChart, findings: readonly DentalFinding[]): VisitSnapshot {
  return {
    findings: findings.filter((f) => f.status === "Active").map((f) => ({ tooth: toothOfPart(f.anatomy?.partKey), condition: f.condition })),
    depths: Object.fromEntries(Object.entries(c.perio).map(([tooth, p]) => [tooth, p.depths])),
    plan: c.plan.map(({ id, tooth, arch, procedure, status }) => ({ id, tooth, arch, procedure, status })),
  };
}

export function saveVisit(c: DentalChart, label: string, findings: readonly DentalFinding[], by: By): { chart: DentalChart; visit: DentalVisit } {
  const id = nextId("V", c.visits);
  const visit: DentalVisit = { id, label: label || `Visit ${id.slice(1)}`, savedBy: by.actorId, savedAt: by.at, snapshot: takeSnapshot(c, findings) };
  return { chart: { ...c, visits: [...c.visits, visit] }, visit };
}

/* ------------------------------------------------------------ reading */

export function perioStats(depths: readonly (readonly number[])[]) {
  // 0 means the site was not probed.
  const all = depths.flat().filter((d) => d > 0);
  return { average: all.length ? all.reduce((a, b) => a + b, 0) / all.length : null, pockets: all.filter((d) => d >= POCKET_MM).length };
}

export const deepest = (p: Pick<PerioRecord, "depths"> | undefined) => (p ? Math.max(...p.depths) : 0);

export const planTarget = (p: Pick<PlanItem, "tooth" | "arch">) => (p.tooth ? `Tooth ${p.tooth}` : p.arch ? `${p.arch} arch` : "Whole mouth");

/** What changed between a saved visit and now, one line each. */
export function compareVisits(before: VisitSnapshot, now: VisitSnapshot): string[] {
  const lines: string[] = [];
  const place = (f: { tooth: number | null; condition: string }) => (f.tooth ? `${f.condition}, tooth ${f.tooth}` : f.condition);
  const then = new Set(before.findings.map(place));
  const current = new Set(now.findings.map(place));
  for (const f of current) if (!then.has(f)) lines.push(`New finding: ${f}`);
  for (const f of then) if (!current.has(f)) lines.push(`No longer active: ${f}`);
  const a = perioStats(Object.values(before.depths));
  const b = perioStats(Object.values(now.depths));
  if (a.average !== null && b.average !== null && JSON.stringify(before.depths) !== JSON.stringify(now.depths)) {
    lines.push(`Average pocket depth ${a.average.toFixed(1)} → ${b.average.toFixed(1)} mm; sites of ${POCKET_MM} mm or more ${a.pockets} → ${b.pockets}`);
  } else if (a.average === null && b.average !== null) lines.push(`Gum measurements added (average ${b.average.toFixed(1)} mm)`);
  for (const p of now.plan) {
    const old = before.plan.find((x) => x.id === p.id && x.procedure === p.procedure);
    if (!old) lines.push(`Added to plan: ${p.procedure}, ${planTarget(p as PlanItem).toLowerCase()}`);
    else if (old.status !== p.status) lines.push(`${p.procedure}, ${planTarget(p as PlanItem).toLowerCase()}: ${old.status} → ${p.status}`);
  }
  for (const p of before.plan) if (!now.plan.some((x) => x.id === p.id && x.procedure === p.procedure)) lines.push(`Removed from plan: ${p.procedure}, ${planTarget(p as PlanItem).toLowerCase()}`);
  return lines;
}

/** Plain-language findings for the patient, one line per tooth. */
export function plainFindings(findings: readonly DentalFinding[]): { tooth: number; text: string }[] {
  const byTooth = new Map<number, Set<string>>();
  for (const f of findings) {
    const tooth = toothOfPart(f.anatomy?.partKey);
    if (f.status !== "Active" || !tooth) continue;
    const set = byTooth.get(tooth) ?? new Set<string>();
    set.add(DENTAL_GROUPS[dentalGroupOf(f.condition)].plain);
    byTooth.set(tooth, set);
  }
  return [...byTooth].sort(([a], [b]) => a - b).map(([tooth, set]) => ({ tooth, text: [...set].join(", ") }));
}

export type ToothState = {
  /** Groups of the active findings, for the coloured dots. */
  groups: DentalGroup[];
  findings: number;
  missing: boolean;
  implant: "planned" | "placed" | null;
  /** Deepest pocket in mm. */
  pocket: number;
  openPlan: number;
};

/** Everything the tooth chart and the 3D model show about each tooth. */
export function toothStates(c: DentalChart | null, findings: readonly DentalFinding[]): Record<number, ToothState> {
  const out: Record<number, ToothState> = {};
  const at = (tooth: number) => (out[tooth] ??= { groups: [], findings: 0, missing: false, implant: null, pocket: 0, openPlan: 0 });
  for (const f of findings) {
    const tooth = toothOfPart(f.anatomy?.partKey);
    if (!tooth || f.status !== "Active") continue;
    const s = at(tooth);
    const group = dentalGroupOf(f.condition);
    s.findings += 1;
    if (!s.groups.includes(group)) s.groups.push(group);
    if (f.condition === MISSING_TOOTH) s.missing = true;
    if (f.condition === IMPLANT_IN_SITU) s.implant = "placed";
  }
  for (const [tooth, p] of Object.entries(c?.perio ?? {})) at(Number(tooth)).pocket = deepest(p);
  for (const p of c?.plan ?? []) {
    if (!p.tooth) continue;
    const s = at(p.tooth);
    if (p.status !== "Completed") s.openPlan += 1;
    if (p.procedure === "Implant") s.implant = p.status === "Completed" || s.implant === "placed" ? "placed" : "planned";
    if (p.status === "Completed" && (p.procedure === "Extraction" || p.procedure === "Wisdom tooth removal")) s.missing = true;
  }
  return out;
}
