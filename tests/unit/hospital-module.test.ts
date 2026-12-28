// The hospital modules are sold one by one. Each shows and works only when the
// clinic's plan ticks it, and the HMS Inpatient replaces the CMS one.
import fs from "fs";
import path from "path";
import { describe, expect, it } from "vitest";
import { MODULES, OFFERED_MODULE_KEYS, effectiveModules, validateModuleSelection, withDependents, withRequired, type ModuleKey } from "@/lib/access/modules";
import { resolvePermissions } from "@/lib/access/permissions";
import { SYSTEM_ROLES, homeForRoles, roleOffered } from "@/lib/access/roles";
import { clinicNav } from "@/lib/navigation";
import type { ClinicContext } from "@/features/auth/clinic-context.service";

const root = path.resolve(__dirname, "../..");
const HMS = OFFERED_MODULE_KEYS.filter((k) => MODULES[k].group === "hms");
const nav = (role: keyof typeof SYSTEM_ROLES, ticked: ModuleKey[]) => {
  const modules = effectiveModules(ticked);
  return clinicNav({ modules, permissions: resolvePermissions(SYSTEM_ROLES[role].permissions, modules) } as unknown as ClinicContext).map((i) => i.href);
};
const PAGE: [ModuleKey, string][] = [
  ["hms_emergency", "/emergency"],
  ["hms_beds", "/beds"],
  ["hms_requests", "/inpatient/requests"],
  ["hms_nursing", "/nursing"],
  ["hms_transfers", "/transfers"],
  ["hms_insurance", "/insurance"],
  ["hms_stock", "/ward-stock"],
  ["hms_housekeeping", "/housekeeping"],
  ["hms_approvals", "/approvals"],
];

describe("plan modules in two sections", () => {
  it("offers the clinic modules under CMS and ten hospital modules under HMS", () => {
    expect(OFFERED_MODULE_KEYS.filter((k) => MODULES[k].group === "cms")).toEqual(["pharmacy", "lab", "inpatient", "whatsapp", "reports", "analytics", "models_3d"]);
    expect(HMS).toHaveLength(10);
  });

  it("gives HMS Inpatient priority when both are ticked, and works with either alone", () => {
    expect([...effectiveModules(["inpatient"])]).toEqual(["inpatient"]);
    for (const ticked of [["inpatient", "hms_inpatient"], ["hms_inpatient"]]) {
      const on = effectiveModules(ticked);
      expect(on.has("hms_inpatient") && on.has("inpatient") && on.has("hospital")).toBe(true);
    }
    // Other hospital modules do not change a clinic's plain inpatient.
    expect(effectiveModules(["inpatient", "hms_stock"]).has("hms_inpatient")).toBe(false);
  });

  it("ticks what a module needs, and unticks what needs it", () => {
    expect(withRequired("hms_nursing")).toEqual(["hms_nursing", "hms_inpatient"]);
    expect(withDependents("hms_inpatient").sort()).toEqual(["hms_beds", "hms_inpatient", "hms_insurance", "hms_nursing", "hms_requests", "hms_transfers"]);
    for (const key of OFFERED_MODULE_KEYS) expect(validateModuleSelection(withRequired(key)), key).toBeNull();
    expect(validateModuleSelection(["hms_beds"])).toBe("Bed board requires Inpatient (hospital)");
    expect(validateModuleSelection(["hospital"])).toMatch(/not available/);
    expect(effectiveModules(["hms_beds"]).size).toBe(0);
  });
});

describe("sidebar", () => {
  it("lists each hospital page only with its own module", () => {
    for (const [key, href] of PAGE) {
      expect(nav("clinic_admin", withRequired(key)).includes(href) || nav("nurse", withRequired(key)).includes(href), `${href} on`).toBe(true);
      const without = HMS.filter((k) => !withDependents(key).includes(k));
      for (const role of ["clinic_admin", "nurse", "doctor"] as const) expect(nav(role, without), `${href} off`).not.toContain(href);
    }
  });

  it("shows no hospital entry on a CMS-only plan, and Inpatients exactly once on any", () => {
    const cms = nav("clinic_admin", OFFERED_MODULE_KEYS.filter((k) => MODULES[k].group === "cms"));
    for (const href of [...PAGE.map(([, h]) => h), "/notifications", "/settings/hospital", "/hospital-reports", "/inpatient/bills"]) expect(cms).not.toContain(href);
    for (const ticked of [["inpatient"], ["hms_inpatient"], ["inpatient", "hms_inpatient"]] as ModuleKey[][]) expect(nav("clinic_admin", ticked).filter((h) => h === "/inpatient")).toHaveLength(1);
    expect(nav("clinic_admin", ["hms_stock"])).not.toContain("/inpatient");
  });
});

describe("roles", () => {
  it("offers a hospital role only with a module it works in", () => {
    const offered = (key: string, ticked: ModuleKey[]) => roleOffered(key, effectiveModules(ticked));
    expect(offered("housekeeping", ["hms_housekeeping"])).toBe(true);
    expect(offered("housekeeping", ["hms_stock"])).toBe(false);
    expect(offered("bed_manager", ["hms_inpatient"])).toBe(false);
    expect(offered("bed_manager", ["hms_inpatient", "hms_transfers"])).toBe(true);
    expect(offered("ward_store", ["inpatient"])).toBe(false);
    expect(offered("doctor", [])).toBe(true);
    expect(homeForRoles(["insurance_officer"], effectiveModules(["inpatient"]))).toBe("/today");
  });
});

describe("page checks", () => {
  it("every page and route built on hospital features checks a module", () => {
    const walk = (dir: string): string[] => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]));
    const open = walk(path.join(root, "app"))
      .filter((f) => /[\\/](page|route|layout)\.tsx?$/.test(f))
      .filter((f) => {
        const src = fs.readFileSync(f, "utf8");
        return /@\/(features|components)\/hospital\//.test(src) && !/module: ("hms_\w+"|"hospital"|REPORT_MODULES)|hasModule\(ctx, "(hms_inpatient|hospital)"\)/.test(src);
      });
    expect(open.map((f) => path.relative(root, f))).toEqual([]);
  });
});
