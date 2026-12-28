// Optional product modules, in two groups. A clinic's plan decides which are on.
// CMS: the clinic modules. HMS: the hospital modules, each sold separately.
// Core features (patients, appointments, queue, consultations, prescriptions,
// billing, audit) are always available and are not listed here.

export const MODULE_KEYS = [
  "pharmacy",
  "lab",
  "inpatient",
  "whatsapp",
  "reports",
  "analytics",
  "models_3d",
  "patient_portal",
  "hms_inpatient",
  "hms_emergency",
  "hms_beds",
  "hms_requests",
  "hms_nursing",
  "hms_transfers",
  "hms_insurance",
  "hms_stock",
  "hms_housekeeping",
  "hms_approvals",
  "hospital",
] as const;
export type ModuleKey = (typeof MODULE_KEYS)[number];
export type ModuleGroup = "cms" | "hms";

/** One module, or a list of which any one is enough. */
export type ModuleRequirement = ModuleKey | readonly ModuleKey[];

export const MODULE_GROUPS: { key: ModuleGroup; name: string; description: string }[] = [
  { key: "cms", name: "CMS", description: "Clinic management. Patients, appointments, queue, consultations, billing and audit are always included." },
  { key: "hms", name: "HMS", description: "Hospital management. Tick only what this hospital uses." },
];

type ModuleDef = {
  name: string;
  description: string;
  group: ModuleGroup;
  /** Modules that must also be on. */
  requires: ModuleKey[];
  /** False = not assignable to any plan (e.g. the hidden patient portal). */
  offered: boolean;
};

export const MODULES: Record<ModuleKey, ModuleDef> = {
  pharmacy: { group: "cms", name: "Pharmacy", description: "Prescription queue, dispensing, stock, purchase orders", requires: [], offered: true },
  lab: { group: "cms", name: "Lab", description: "Lab orders and results, Lab Technician role", requires: [], offered: true },
  inpatient: { group: "cms", name: "Inpatient", description: "Beds, admissions, running bills with part payments, discharge summaries", requires: [], offered: true },
  whatsapp: { group: "cms", name: "WhatsApp messaging", description: "Appointment reminders and consent-gated broadcasts", requires: [], offered: true },
  reports: { group: "cms", name: "Reports", description: "Collections, outstanding payments, visit volume", requires: [], offered: true },
  analytics: { group: "cms", name: "Analytics", description: "De-identified cohorts, data quality and exports", requires: ["reports"], offered: true },
  models_3d: { group: "cms", name: "3D organ models", description: "Mark conditions on shared organ models, one private points file per patient", requires: [], offered: true },
  // Decision D1: kept hidden. Not assignable to any plan until re-enabled.
  patient_portal: { group: "cms", name: "Patient portal", description: "Patient sign-in and self-booking (not available yet)", requires: [], offered: false },

  hms_inpatient: { group: "hms", name: "Inpatient (hospital)", description: "Ward chart, orders, medicines, care team, clearances, final bill and gate pass. Used instead of the CMS Inpatient when both are ticked", requires: [], offered: true },
  hms_emergency: { group: "hms", name: "Emergency", description: "ER arrivals, triage, bays, disposition and emergency codes", requires: [], offered: true },
  hms_beds: { group: "hms", name: "Bed board", description: "Live status of every bed, blocked beds, receiving patients", requires: ["hms_inpatient"], offered: true },
  hms_requests: { group: "hms", name: "Admission requests", description: "Requests, estimates, deposits, bed reservation and waitlist", requires: ["hms_inpatient"], offered: true },
  hms_nursing: { group: "hms", name: "Nursing", description: "Nursing station, shifts, due medicines and handover", requires: ["hms_inpatient"], offered: true },
  hms_transfers: { group: "hms", name: "Transfers", description: "Transfer orders with bed reservation, handover and acceptance", requires: ["hms_inpatient"], offered: true },
  hms_insurance: { group: "hms", name: "Insurance desk", description: "Eligibility, pre-auth, queries, claims and settlements", requires: ["hms_inpatient"], offered: true },
  hms_stock: { group: "hms", name: "Ward stock", description: "Ward stores, indents, counts and crash carts", requires: [], offered: true },
  hms_housekeeping: { group: "hms", name: "Housekeeping", description: "Cleaning tasks, maintenance, linen and waste", requires: [], offered: true },
  hms_approvals: { group: "hms", name: "Approvals", description: "Approvals inbox for discounts, refunds, reopened bills and write-offs", requires: [], offered: true },
  // Never ticked or stored: on while any HMS module is (setup, notifications).
  hospital: { group: "hms", name: "Hospital management", description: "Shared parts of the hospital modules", requires: [], offered: false },
};
export const OFFERED_MODULE_KEYS = MODULE_KEYS.filter((key) => MODULES[key].offered);

export function isModuleKey(value: string): value is ModuleKey {
  return (MODULE_KEYS as readonly string[]).includes(value);
}

/**
 * What a plan's ticks switch on. HMS Inpatient takes the place of the CMS one:
 * it turns "inpatient" on by itself, and pages that have both versions show
 * the hospital's when "hms_inpatient" is on. "hospital" is on with any HMS module.
 */
export function effectiveModules(stored: Iterable<string>): Set<ModuleKey> {
  const on = new Set<ModuleKey>([...stored].filter((m): m is ModuleKey => isModuleKey(m) && MODULES[m].offered));
  // A module whose requirement is missing stays off (a plan cannot be saved like that).
  for (const key of [...on]) if (MODULES[key].requires.some((r) => !on.has(r))) on.delete(key);
  if ([...on].some((key) => MODULES[key].group === "hms")) on.add("hospital");
  if (on.has("hms_inpatient")) on.add("inpatient");
  return on;
}

export function hasAnyModule(modules: ReadonlySet<ModuleKey>, required: ModuleRequirement): boolean {
  return typeof required === "string" ? modules.has(required) : required.some((key) => modules.has(key));
}

/** Modules to tick along with this one, itself included. */
export function withRequired(key: ModuleKey): ModuleKey[] {
  return [key, ...MODULES[key].requires.flatMap(withRequired)];
}

/** Modules that stop working without this one, itself included. */
export function withDependents(key: ModuleKey): ModuleKey[] {
  return [key, ...MODULE_KEYS.filter((k) => MODULES[k].requires.includes(key)).flatMap(withDependents)];
}

/**
 * Validates a plan's module selection. Returns a user-facing problem, or null.
 */
export function validateModuleSelection(selected: readonly string[]): string | null {
  for (const key of selected) {
    if (!isModuleKey(key)) return `Unknown module "${key}"`;
    if (!MODULES[key].offered) return `${MODULES[key].name} is not available yet`;
    for (const dependency of MODULES[key].requires) {
      if (!selected.includes(dependency)) {
        return `${MODULES[key].name} requires ${MODULES[dependency].name}`;
      }
    }
  }
  return null;
}
