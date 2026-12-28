// Default system roles, copied into every clinic at onboarding. Derived from
// the role flow diagrams: each role holds only what its job needs.
import { hasAnyModule, type ModuleKey, type ModuleRequirement } from "./modules";
import type { Permission } from "./permissions";

export type SystemRoleKey =
  | "clinic_admin"
  | "receptionist"
  | "nurse"
  | "doctor"
  | "pharmacist"
  | "lab_tech"
  | "analyst"
  | "auditor"
  | "bed_manager"
  | "insurance_officer"
  | "housekeeping"
  | "ward_store";

type RoleTemplate = {
  name: string;
  description: string;
  /** Panel the role lands in after sign-in. */
  home: string;
  /** The home only exists with this module; otherwise the role lands on /today. */
  homeModule?: ModuleKey;
  /** The role only does something with this module (or one of these): it is not offered without it. */
  module?: ModuleRequirement;
  permissions: Permission[];
};

export const SYSTEM_ROLES: Record<SystemRoleKey, RoleTemplate> = {
  clinic_admin: {
    name: "Clinic Admin",
    description: "Runs the practice. Reads the clinical record but cannot author it.",
    home: "/today",
    permissions: [
      "er:read",
      "er:register",
      "bed:manage",
      "insurance:manage",
      "wardstock:use",
      "wardstock:manage",
      "housekeeping:work",
      "approval:decide",
      "hospital:reports",
      "patient:read",
      "patient:write",
      "emergency:admit",
      "appointment:read",
      "appointment:manage",
      "queue:read",
      "queue:checkin",
      "encounter:read",
      "model3d:read",
      "billing:read",
      "billing:manage",
      "settings:manage",
      "staff:manage",
      "catalog:manage",
      "medicine:manage",
      "purchase:approve",
      "pharmacy:return",
      "pharmacy:cancel",
      "pharmacy:reports",
      "accounts:manage",
      "inpatient:read",
      "inpatient:admit",
      "inpatient:bill",
      "inpatient:adjust",
      "import:run",
      "broadcast:send",
      "reports:read",
      "audit:read",
    ],
  },
  receptionist: {
    name: "Receptionist",
    description: "Registers, books, checks in and takes payment. No clinical notes.",
    home: "/today",
    permissions: [
      "er:read",
      "er:register",
      "bed:manage",
      "patient:read",
      "patient:write",
      "emergency:admit",
      "appointment:read",
      "appointment:manage",
      "queue:read",
      "queue:checkin",
      "billing:read",
      "billing:manage",
      "inpatient:read",
      "inpatient:admit",
      "inpatient:bill",
    ],
  },
  nurse: {
    name: "Nurse",
    description: "Triage: vitals, allergies, chief complaint and nursing notes before the consultation.",
    home: "/today",
    permissions: [
      "er:read",
      "er:register",
      "nursing:care",
      "wardstock:use",
      "housekeeping:work",
      "patient:read",
      "patient:contact",
      "emergency:admit",
      "appointment:read",
      "queue:read",
      "queue:call",
      "encounter:read",
      "vitals:write",
      "allergy:write",
      "model3d:read",
      "model3d:write",
      "inpatient:read",
      "inpatient:admit",
    ],
  },
  doctor: {
    name: "Doctor",
    description: "Consults and prescribes. Signing needs a registration number.",
    home: "/today",
    permissions: [
      "er:read",
      "er:treat",
      "order:write",
      "nursing:care",
      "patient:read",
      "inpatient:read",
      "inpatient:admit",
      "discharge:sign",
      "emergency:admit",
      "appointment:read",
      "schedule:own",
      "queue:read",
      "queue:call",
      "encounter:read",
      "encounter:write",
      "encounter:finalize",
      "vitals:write",
      "allergy:write",
      "prescription:sign",
      "lab:order",
      "model3d:read",
      "model3d:write",
      "analytics:read",
    ],
  },
  pharmacist: {
    name: "Pharmacist",
    description: "Dispenses finalised prescriptions and runs the stock.",
    home: "/pharmacy",
    homeModule: "pharmacy",
    permissions: [
      "wardstock:use",
      "wardstock:manage",
      "pharmacy:dispense",
      "pharmacy:sell",
      "stock:manage",
      "purchase:create",
      "medicine:manage",
      "pharmacy:return",
      "pharmacy:reports",
      "accounts:manage",
    ],
  },
  lab_tech: {
    name: "Lab Technician",
    description: "Enters lab results for ordered tests.",
    home: "/lab",
    homeModule: "lab",
    permissions: ["lab:result"],
  },
  analyst: {
    name: "Analyst",
    description: "De-identified analytics only. No access to patient records.",
    home: "/analytics",
    homeModule: "analytics",
    permissions: ["analytics:read", "analytics:manage"],
  },
  auditor: {
    name: "Auditor",
    description: "Reviews who did what and when. Never sees clinical content.",
    home: "/audit",
    permissions: ["audit:read"],
  },
  bed_manager: {
    name: "Bed Manager",
    description: "Runs the bed board: allocation, reservations, transfers and blocked beds.",
    home: "/inpatient",
    homeModule: "hms_inpatient",
    module: ["hms_beds", "hms_requests", "hms_transfers"],
    permissions: ["patient:read", "inpatient:read", "inpatient:admit", "bed:manage", "er:read", "housekeeping:work"],
  },
  insurance_officer: {
    name: "Insurance Desk",
    description: "Eligibility, pre-auth, queries, discharge claims and settlements.",
    home: "/insurance",
    homeModule: "hms_insurance",
    module: "hms_insurance",
    permissions: ["patient:read", "inpatient:read", "insurance:manage"],
  },
  housekeeping: {
    name: "Housekeeping",
    description: "Cleaning tasks, maintenance tickets, linen and waste.",
    home: "/housekeeping",
    homeModule: "hms_housekeeping",
    module: "hms_housekeeping",
    permissions: ["housekeeping:work"],
  },
  ward_store: {
    name: "Ward Stores",
    description: "Issues indents, receives stock, runs counts and crash carts.",
    home: "/ward-stock",
    homeModule: "hms_stock",
    module: "hms_stock",
    permissions: ["wardstock:use", "wardstock:manage"],
  },
};

export const SYSTEM_ROLE_KEYS = Object.keys(SYSTEM_ROLES) as SystemRoleKey[];

export function isSystemRoleKey(value: string): value is SystemRoleKey {
  return value in SYSTEM_ROLES;
}

/** Whether a role is offered to a clinic with these modules. A clinic's own roles always are. */
export function roleOffered(key: string, modules: ReadonlySet<ModuleKey>): boolean {
  const required = isSystemRoleKey(key) ? SYSTEM_ROLES[key].module : undefined;
  return !required || hasAnyModule(modules, required);
}

/** Landing page for a user holding these roles (first match in priority order). */
export function homeForRoles(roleKeys: readonly string[], modules: ReadonlySet<ModuleKey> = new Set()): string {
  const priority: SystemRoleKey[] = [
    "clinic_admin",
    "doctor",
    "nurse",
    "receptionist",
    "pharmacist",
    "lab_tech",
    "bed_manager",
    "insurance_officer",
    "ward_store",
    "housekeeping",
    "analyst",
    "auditor",
  ];
  for (const key of priority) {
    if (!roleKeys.includes(key)) continue;
    const role = SYSTEM_ROLES[key];
    return role.homeModule && !modules.has(role.homeModule) ? "/today" : role.home;
  }
  return "/today";
}
