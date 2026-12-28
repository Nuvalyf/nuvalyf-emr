import Link from "next/link";
import { Building2, CheckCircle2, CircleAlert, Plus, QrCode, XCircle } from "lucide-react";
import { EmptyState, PageHeader, PageShell, Panel } from "@/components/app/page";
import { DataTable } from "@/components/app/data-table";
import { StatusBadge } from "@/components/app/status-badge";
import { TabNav } from "@/components/app/tabs";
import { ConfirmAction } from "@/components/app/dialogs";
import { buttonClass } from "@/components/app/buttons";
import { SpecDialog, SpecForm, type FieldSpec } from "@/components/hospital/spec-form";
import { requireClinic } from "@/lib/auth/clinic-session";
import { withClinic } from "@/lib/db";
import { hasAnyModule, type ModuleRequirement } from "@/lib/access/modules";
import { formatDate, formatDateTime } from "@/lib/format";
import { formatMoney } from "@/lib/money";
import { todayInTimeZone } from "@/lib/time";
import { cn } from "@/lib/utils";
import { getClinicSettings } from "@/features/settings/settings.service";
import { listBedCategories } from "@/features/inpatient/inpatient.service";
import { listStaff } from "@/features/staff/staff.service";
import { getHospitalSettings } from "@/features/hospital/common.service";
import { bedSetupList, listLocations, listPackages, listPayers, listTariffs, locationTree, setupChecks, type LocationNode } from "@/features/hospital/setup.service";
import {
  addTariffAction,
  bulkCreateBedsAction,
  duplicateFloorAction,
  retireBedAction,
  retireTariffAction,
  saveFeaturesAction,
  saveHospitalBedAction,
  saveListsAction,
  saveLocationAction,
  saveNhcxAction,
  savePackageAction,
  savePayerAction,
  saveProfileAction,
  saveRulesAction,
  setLocationActiveAction,
} from "@/features/hospital/setup.actions";
import { saveBedCategoryAction } from "@/features/inpatient/inpatient.actions";
import {
  ADJUSTMENT_TYPES,
  AGE_GROUPS,
  BED_FEATURES,
  BILLING_BASES,
  CARE_SETTINGS,
  CLAIM_DOCUMENTS,
  EXTENSIBLE_LISTS,
  FEATURE_KEYS,
  FEATURE_MODULE,
  FUNCTION_COUNTS,
  GENDER_RULES,
  HOSPITAL_TYPES,
  MATTRESSES,
  PAYER_KINDS,
  ROOM_TIERS,
  SPECIALITIES,
  WARD_TYPES,
  WARD_TYPE_OPTIONS,
  bedStatusOf,
  labelOf,
  wardTypeOf,
} from "@/features/hospital/lists";
import { CodesEditor, ClinicalEditor, NhcxTestButton, ReviewButtons } from "./SetupClient";

export const metadata = { title: "Hospital setup" };

const STEPS = [
  ["profile", "1. Profile"],
  ["modules", "2. Modules"],
  ["locations", "3. Locations"],
  ["beds", "4. Beds"],
  ["tariffs", "5. Tariffs"],
  ["clinical", "6. Clinical"],
  ["discharge", "7. Discharge"],
  ["inventory", "8. Inventory"],
  ["insurance", "9. Insurance"],
  ["operations", "10. Operations"],
  ["staff", "11. Staff"],
  ["lists", "Lists"],
  ["review", "12. Review"],
] as const;
type Step = (typeof STEPS)[number][0];
/** Steps that only matter with one of these modules. */
const STEP_MODULES: Partial<Record<Step, ModuleRequirement>> = {
  tariffs: ["hms_inpatient", "hms_requests"],
  clinical: ["hms_inpatient", "hms_emergency"],
  discharge: "hms_inpatient",
  inventory: "hms_stock",
  insurance: ["hms_insurance", "hms_requests"],
};

export default async function HospitalSetupPage({ searchParams }: { searchParams: Promise<{ step?: string }> }) {
  const ctx = await requireClinic({ permission: "settings:manage", module: "hospital" });
  const { step: raw } = await searchParams;
  const steps = STEPS.filter(([k]) => !STEP_MODULES[k] || hasAnyModule(ctx.modules, STEP_MODULES[k]!));
  const step: Step = (steps.find(([k]) => k === raw)?.[0] ?? "profile") as Step;
  const today = todayInTimeZone(ctx.timezone);
  const data = await withClinic({ clinicId: ctx.clinicId, userId: ctx.userId }, async (tx) => ({
    cfg: await getHospitalSettings(tx, ctx.clinicId),
    locations: await listLocations(tx),
    categories: await listBedCategories(tx),
    beds: step === "beds" ? await bedSetupList(tx) : [],
    tariffs: step === "tariffs" ? await listTariffs(tx) : [],
    packages: step === "tariffs" ? await listPackages(tx) : [],
    payers: await listPayers(tx),
    staff: step === "operations" || step === "staff" ? await listStaff(tx) : [],
    checks: step === "review" ? await setupChecks(tx, ctx.clinicId) : [],
    currency: (await getClinicSettings(tx, ctx.clinicId)).currency,
  }));
  const { cfg } = data;
  const planSwitches = FEATURE_KEYS.filter((f) => !FEATURE_MODULE[f.value] || ctx.modules.has(FEATURE_MODULE[f.value]));
  const tree = locationTree(data.locations);
  const money = (v: string) => formatMoney(v, data.currency);
  const placeOptions = [...tree.byId.values()].filter((l) => (l.kind === "ward" || l.kind === "room") && l.isActive).map((l) => ({ value: l.id, label: l.path }));
  const branchOptions = [...tree.byId.values()].filter((l) => l.kind === "branch").map((l) => ({ value: l.id, label: l.name }));
  const categoryOptions = data.categories.filter((c) => c.isActive).map((c) => ({ value: c.id, label: c.name }));

  return (
    <PageShell width="wide">
      <PageHeader
        icon={Building2}
        eyebrow="Administration"
        title="Hospital setup"
        description="Set up the hospital once, check it, then publish. Wards, beds, tariffs, clinical templates, insurance and operations."
        actions={cfg.publishedAt ? <StatusBadge tone="success">Live since {formatDate(cfg.publishedAt, ctx.timezone)}</StatusBadge> : <StatusBadge tone="warning">Not published</StatusBadge>}
      />
      <TabNav label="Setup steps" active={step} tabs={steps.map(([key, label]) => ({ key, label, href: `/settings/hospital?step=${key}` }))} />

      {step === "profile" && (
        <Panel title="Hospital profile" description="Cannot continue if the name, registration or number formats are missing.">
          <SpecForm
            action={saveProfileAction}
            submitLabel="Save and continue"
            navigateTo="/settings/hospital?step=modules"
            fields={[
              { name: "legalName", label: "Legal name", required: true, defaultValue: cfg.profile.legalName ?? ctx.clinicName },
              { name: "hospitalType", label: "Hospital type", type: "select", options: HOSPITAL_TYPES, required: true, defaultValue: cfg.profile.hospitalType, half: true },
              { name: "registrationNumber", label: "Registration number", required: true, defaultValue: cfg.profile.registrationNumber, half: true },
              { name: "gstin", label: "GSTIN", defaultValue: cfg.profile.gstin, half: true },
              { name: "pan", label: "PAN", defaultValue: cfg.profile.pan, half: true },
              { name: "uhidFormat", label: "UHID format", required: true, defaultValue: cfg.profile.uhidFormat ?? "P-000000", hint: "Patients keep their record number; this is printed on wristbands.", half: true },
              { name: "ipFormat", label: "IP number format", required: true, defaultValue: cfg.profile.ipFormat ?? "IP/YYYY/000000", half: true },
              { name: "logoNote", label: "Logo", defaultValue: cfg.profile.logoNote, hint: "The letterhead logo comes from Clinic settings.", placeholder: "Uses the clinic letterhead" },
            ]}
          />
        </Panel>
      )}

      {step === "modules" && (
        <Panel title="Modules" description="Your plan decides which modules you have. Switch off what this hospital does not run. NHCX needs the insurance desk; HDU needs ICU.">
          <SpecForm
            action={saveFeaturesAction}
            submitLabel="Save modules"
            fields={[{ name: "features", label: "Enabled", type: "checks", options: planSwitches, defaultValue: planSwitches.filter((f) => cfg.features[f.value]).map((f) => f.value) }]}
          />
        </Panel>
      )}

      {step === "locations" && <LocationsStep roots={tree.roots} />}

      {step === "beds" && (
        <>
          <Panel
            title="Bed categories"
            description="A category is the room tier the bed is billed at (General, Private, ICU…). Rates and rules are under Tariffs."
            actions={<SpecDialog label={<><Plus className="h-4 w-4" /> Add category</>} title="Add bed category" action={saveBedCategoryAction} fields={[{ name: "name", label: "Name", required: true }, { name: "dailyRate", label: "Rate per 24 hours", type: "money", required: true }]} />}
          >
            <div className="flex flex-wrap gap-2">
              {data.categories.length === 0 && <p className="text-sm text-zinc-500">No categories yet.</p>}
              {data.categories.map((c) => (
                <StatusBadge key={c.id} tone={c.isActive ? "accent" : "neutral"}>
                  {c.name} · {money(c.dailyRate)}
                </StatusBadge>
              ))}
            </div>
          </Panel>
          <Panel
            flush
            title="Beds"
            description="Flow: ward → room → bed (adjustment type, care setting, features, mattress) → rate → print bed QR → VACANT READY. A bed type that does not suit the ward shows a warning."
            actions={
              placeOptions.length && categoryOptions.length ? (
                <div className="flex flex-wrap gap-2">
                  <SpecDialog label={<><Plus className="h-4 w-4" /> Add bed</>} title="Add bed" action={saveHospitalBedAction} fields={bedFields(placeOptions, categoryOptions, true)} />
                  <SpecDialog label="Bulk create" title="Bulk create beds" description="Creates beds numbered prefix + number, e.g. GW-1 to GW-20." action={bulkCreateBedsAction} fields={[{ name: "prefix", label: "Prefix", required: true, placeholder: "GW-", half: true }, { name: "from", label: "From", type: "number", required: true, defaultValue: 1, half: true }, { name: "to", label: "To", type: "number", required: true, defaultValue: 10, half: true }, ...bedFields(placeOptions, categoryOptions, false)]} successMessage="Beds created" />
                  <Link href="/settings/hospital/bed-qr" target="_blank" className={buttonClass("secondary", "sm")}>
                    <QrCode className="h-4 w-4" /> Print bed QR
                  </Link>
                </div>
              ) : undefined
            }
          >
            {placeOptions.length === 0 || categoryOptions.length === 0 ? (
              <EmptyState icon={Building2} title="Add wards and a bed category first" description="Beds go into a ward or room (Locations) and are billed by category." />
            ) : (
              <DataTable
                rows={data.beds}
                rowKey={(b) => b.bed.id}
                empty={<EmptyState icon={Building2} title="No beds yet" />}
                columns={[
                  { key: "code", header: "Bed", cell: (b) => <span className="font-mono font-semibold">{b.bed.code}</span> },
                  { key: "where", header: "Ward / room", cell: (b) => (b.details?.locationId ? (tree.byId.get(b.details.locationId)?.path ?? b.bed.ward) : <span className="text-amber-700">Not placed</span>) },
                  { key: "cat", header: "Category", hideOnMobile: true, cell: (b) => `${b.category.name} · ${money(b.category.dailyRate)}` },
                  { key: "type", header: "Type", hideOnMobile: true, cell: (b) => [labelOf(ADJUSTMENT_TYPES, b.details?.adjustment), b.details?.functionCount ? `${b.details.functionCount}-fn` : null, labelOf(CARE_SETTINGS, b.details?.careSetting)].filter((x) => x && x !== "—").join(" · ") || "—" },
                  { key: "features", header: "Features", hideOnMobile: true, cell: (b) => ((b.details?.features as string[]) ?? []).map((f) => labelOf(BED_FEATURES, f)).join(", ") || "—" },
                  { key: "status", header: "Status", cell: (b) => <StatusBadge tone={bedStatusOf(b.details?.status ?? "vacant_ready").tone}>{bedStatusOf(b.details?.status ?? "vacant_ready").label}</StatusBadge> },
                  {
                    key: "edit",
                    header: "",
                    align: "right",
                    cell: (b) =>
                      b.details?.status === "retired" ? null : (
                        <div className="flex justify-end gap-1">
                          <SpecDialog
                            label="Edit"
                            title={`Bed ${b.bed.code}`}
                            action={saveHospitalBedAction}
                            hidden={{ id: b.bed.id }}
                            fields={bedFields(placeOptions, categoryOptions, true, {
                              code: b.bed.code,
                              categoryId: b.bed.categoryId,
                              locationId: b.details?.locationId ?? "",
                              adjustment: b.details?.adjustment ?? "",
                              functionCount: b.details?.functionCount ? String(b.details.functionCount) : "",
                              careSetting: b.details?.careSetting ?? "",
                              features: (b.details?.features as string[]) ?? [],
                              mattress: b.details?.mattress ?? "",
                            })}
                          />
                          {b.details?.status !== "occupied" && <SpecDialog label="Retire" variant="ghost" title={`Retire bed ${b.bed.code}`} description="A retired bed is hidden from the board. History is kept." action={retireBedAction} hidden={{ bedId: b.bed.id }} fields={[{ name: "reason", label: "Reason", required: true }]} danger submitLabel="Retire bed" />}
                        </div>
                      ),
                  },
                ]}
              />
            )}
          </Panel>
        </>
      )}

      {step === "tariffs" && (
        <>
          <Panel
            flush
            title="Rate cards"
            description="Precedence: package, then payer tariff, then branch tariff, then hospital tariff. A change is a new version from a date; a running stay keeps its rate."
            actions={
              categoryOptions.length ? (
                <SpecDialog
                  label={<><Plus className="h-4 w-4" /> Add tariff</>}
                  title="Add tariff"
                  action={addTariffAction}
                  fields={[
                    { name: "categoryId", label: "Bed category", type: "select", options: categoryOptions, required: true, half: true },
                    { name: "billingBasis", label: "Billing basis", type: "select", options: BILLING_BASES, required: true, defaultValue: "hourly", half: true },
                    { name: "dailyRate", label: "Rate per day", type: "money", required: true, half: true },
                    { name: "effectiveFrom", label: "Effective from", type: "date", required: true, defaultValue: today, half: true },
                    { name: "minimumHours", label: "Minimum hours", type: "number", defaultValue: 24, half: true },
                    { name: "graceHours", label: "Grace hours", type: "number", defaultValue: 0, half: true },
                    { name: "checkoutTime", label: "Checkout time (calendar day)", type: "time", half: true },
                    { name: "nursingFee", label: "Nursing fee per day", type: "money", half: true },
                    { name: "visitFee", label: "Doctor visit fee", type: "money", half: true },
                    { name: "depositAmount", label: "Deposit at admission", type: "money", half: true },
                    { name: "payerId", label: "Payer rate card (leave empty for hospital tariff)", type: "select", options: data.payers.map((p) => ({ value: p.id, label: p.name })), half: true },
                    { name: "branchId", label: "Branch (empty = all branches)", type: "select", options: branchOptions, half: true },
                    { name: "isCriticalCare", label: "Critical care tariff", type: "checkbox", placeholder: "ICU / ICCU / NICU / PICU / HDU (excluded from room-rent GST)" },
                  ]}
                />
              ) : undefined
            }
          >
            <DataTable
              rows={data.tariffs}
              rowKey={(t) => t.tariff.id}
              empty={<EmptyState icon={Building2} title="No tariffs yet" description="Without a tariff, the category's daily rate applies." />}
              columns={[
                { key: "cat", header: "Category", cell: (t) => <span className="font-medium">{t.categoryName}</span> },
                { key: "card", header: "Rate card", cell: (t) => t.payerName ?? (t.tariff.branchId ? `Branch: ${tree.byId.get(t.tariff.branchId)?.name ?? ""}` : "Hospital") },
                { key: "basis", header: "Basis", hideOnMobile: true, cell: (t) => labelOf(BILLING_BASES, t.tariff.billingBasis) },
                { key: "rate", header: "Per day", align: "right", cell: (t) => money(t.tariff.dailyRate) },
                { key: "fees", header: "Nursing / visit / deposit", hideOnMobile: true, cell: (t) => `${money(t.tariff.nursingFee)} / ${money(t.tariff.visitFee)} / ${money(t.tariff.depositAmount)}` },
                { key: "from", header: "From", cell: (t) => formatDate(t.tariff.effectiveFrom, ctx.timezone) },
                { key: "state", header: "", align: "right", cell: (t) => (t.tariff.retiredAt ? <StatusBadge>Retired</StatusBadge> : <ConfirmAction action={retireTariffAction} input={{ id: t.tariff.id }} trigger="Retire" title="Retire this tariff?" description="New stays stop using it. Running stays keep their rate." successMessage="Tariff retired" />) },
              ]}
            />
          </Panel>
          <Panel
            flush
            title="Packages"
            description="Fixed price with inclusions; days beyond the package are charged at the overrun rate."
            actions={<SpecDialog label={<><Plus className="h-4 w-4" /> Add package</>} title="Add package" action={savePackageAction} fields={packageFields()} />}
          >
            <DataTable
              rows={data.packages}
              rowKey={(p) => p.id}
              empty={<EmptyState icon={Building2} title="No packages" />}
              columns={[
                { key: "name", header: "Package", cell: (p) => <span className="font-medium">{p.name}</span> },
                { key: "price", header: "Price", align: "right", cell: (p) => money(p.price) },
                { key: "days", header: "Days", align: "right", cell: (p) => p.days },
                { key: "over", header: "Overrun / day", align: "right", hideOnMobile: true, cell: (p) => money(p.overrunDailyRate) },
                { key: "edit", header: "", align: "right", cell: (p) => <SpecDialog label="Edit" title={p.name} action={savePackageAction} hidden={{ id: p.id }} fields={packageFields(p)} /> },
              ]}
            />
          </Panel>
          <Panel title="Billing rules" description="Hold time, limits and tax. Confirm cash limits and GST with your accountant.">
            <SpecForm
              action={saveRulesAction}
              fields={[
                { name: "reservationHoldMinutes", label: "Reserved bed hold (minutes)", type: "number", defaultValue: cfg.rules.reservationHoldMinutes, half: true },
                { name: "cancelWindowHours", label: "Admission cancel window (hours)", type: "number", defaultValue: cfg.rules.cancelWindowHours, half: true },
                { name: "cashLimit", label: "Cash limit per receipt (₹)", type: "number", defaultValue: cfg.rules.cashLimit, half: true },
                { name: "discountLimit", label: "Discount without approval up to (₹)", type: "number", defaultValue: cfg.rules.discountLimit, half: true },
                { name: "approvalExpiryHours", label: "Approval requests expire after (hours)", type: "number", defaultValue: cfg.rules.approvalExpiryHours, half: true },
                { name: "turnaroundMinutes", label: "Bed turnaround target (minutes)", type: "number", defaultValue: cfg.rules.turnaroundMinutes, half: true },
                { name: "gstThreshold", label: "Room rent GST above (₹ per day)", type: "number", defaultValue: cfg.rules.gstThreshold, half: true },
                { name: "gstRate", label: "Room rent GST rate (%)", type: "number", step: "0.5", defaultValue: cfg.rules.gstRate, half: true },
                { name: "gstEnabled", label: "Room rent GST", type: "checkbox", placeholder: "Charge GST on non-ICU room rent above the limit (no input credit)", defaultValue: cfg.rules.gstEnabled },
              ]}
            />
          </Panel>
        </>
      )}

      {step === "clinical" && (
        <Panel title="Clinical templates" description="Triage scale, vitals sets and frequency by ward type, and alert limits with their named reviewer. Order sets are built in (chest pain, stroke, trauma, sepsis, poisoning, burns).">
          <ClinicalEditor triage={cfg.triage} limits={cfg.clinical.alertLimits} vitalsHours={cfg.clinical.vitalsHours} reviewer={cfg.clinical.reviewer} wardTypes={WARD_TYPES.map((w) => ({ value: w.value, label: w.label, vitalsHours: w.vitalsHours }))} />
        </Panel>
      )}

      {step === "discharge" && (
        <Panel title="Discharge summary" description="Sections by speciality, mandatory flags, signer role and print layout.">
          <p className="text-sm text-zinc-600 dark:text-zinc-400">
            Summary sections and their order are set under{" "}
            <Link className="font-medium underline" href="/settings/inpatient">
              Beds &amp; inpatient
            </Link>
            . Diagnosis, course in hospital, condition at discharge, medicines, and advice and follow-up are mandatory before signing. Signing needs the <strong>Sign discharge summaries</strong> permission (Doctor) and a registration number. The
            clearance checklist (doctor, nursing, pharmacy, lab, billing, insurance) is fixed.
          </p>
        </Panel>
      )}

      {step === "inventory" && (
        <Panel title="Inventory" description="Ward store items, batches and expiry, par and reorder levels, and crash cart lists.">
          <p className="text-sm text-zinc-600 dark:text-zinc-400">
            Set items, par levels and crash carts in{" "}
            <Link className="font-medium underline" href="/ward-stock?tab=setup">
              Ward stock → Setup
            </Link>
            . An enabled ward store must have items before publishing.
          </p>
        </Panel>
      )}

      {step === "insurance" && (
        <>
          <Panel title="NHCX participant" description="Facility registry ID and NHCX participant details. NHCX cannot go live until the connection test passes." actions={<NhcxTestButton />}>
            <SpecForm
              action={saveNhcxAction}
              fields={[
                { name: "facilityRegistryId", label: "Facility registry ID (HFR)", required: true, defaultValue: cfg.nhcx.facilityRegistryId, half: true },
                { name: "participantCode", label: "NHCX participant code", required: true, defaultValue: cfg.nhcx.participantCode, placeholder: "1000001234@hcx", half: true },
                { name: "environment", label: "Environment", type: "select", required: true, options: [{ value: "sandbox", label: "Sandbox" }, { value: "production", label: "Production" }], defaultValue: cfg.nhcx.environment ?? "sandbox", half: true },
                { name: "turnaroundAlertHours", label: "Turnaround alert (hours)", type: "number", defaultValue: cfg.nhcx.turnaroundAlertHours ?? 4, half: true },
              ]}
            />
            <p className="mt-3 text-sm">
              {cfg.nhcx.testPassedAt ? (
                <span className="text-emerald-700 dark:text-emerald-400">
                  ✓ Test passed {formatDateTime(cfg.nhcx.testPassedAt, ctx.timezone)} ({cfg.nhcx.testMode === "gateway" ? "live gateway" : "format check: no gateway configured on the server"})
                </span>
              ) : (
                <span className="text-amber-700 dark:text-amber-400">Test not passed yet.</span>
              )}
            </p>
          </Panel>
          <Panel flush title="Payers and TPAs" description="Document checklists and turnaround alerts per payer." actions={<SpecDialog label={<><Plus className="h-4 w-4" /> Add payer</>} title="Add payer" action={savePayerAction} fields={payerFields()} />}>
            <DataTable
              rows={data.payers}
              rowKey={(p) => p.id}
              empty={<EmptyState icon={Building2} title="No payers yet" />}
              columns={[
                { key: "name", header: "Payer", cell: (p) => <span className="font-medium">{p.name}</span> },
                { key: "kind", header: "Type", cell: (p) => labelOf(PAYER_KINDS, p.kind) },
                { key: "nhcx", header: "NHCX", cell: (p) => (p.onNhcx ? <StatusBadge tone="success">{p.nhcxParticipantId}</StatusBadge> : <StatusBadge>Manual</StatusBadge>) },
                { key: "tat", header: "Turnaround", hideOnMobile: true, cell: (p) => `${p.turnaroundHours} h` },
                { key: "edit", header: "", align: "right", cell: (p) => <SpecDialog label="Edit" title={p.name} action={savePayerAction} hidden={{ id: p.id }} fields={payerFields(p)} /> },
              ]}
            />
          </Panel>
        </>
      )}

      {step === "operations" && (
        <>
          <Panel title="Emergency codes and responders" description="A code without a responder cannot be published. Silence escalates to the next responder.">
            <CodesEditor
              codes={cfg.codes.map((c) => ({ key: c.key, name: c.name, responders: c.responders ?? [] }))}
              staff={data.staff.filter((s) => s.status === "active").map((s) => ({ value: s.id, label: `${s.title ? `${s.title} ` : ""}${s.firstName} ${s.lastName}` }))}
            />
          </Panel>
          <Panel title="Cleaning and turnaround" description="Checklists are built in: turnover clean and terminal disinfection. The turnaround target is under Tariffs → Billing rules; escalation goes to Housekeeping and nursing in-charges.">
            <p className="text-sm text-zinc-600 dark:text-zinc-400">Current bed turnaround target: {cfg.rules.turnaroundMinutes} minutes.</p>
          </Panel>
        </>
      )}

      {step === "staff" && (
        <Panel flush title="Staff and access" description="Add staff and roles under Staff. New hospital roles: Bed Manager, Insurance Desk, Housekeeping and Ward Stores.">
          <DataTable
            rows={data.staff}
            rowKey={(s) => s.id}
            columns={[
              { key: "name", header: "Name", cell: (s) => `${s.title ? `${s.title} ` : ""}${s.firstName} ${s.lastName}` },
              { key: "roles", header: "Roles", cell: (s) => s.roles.map((r) => r.name).join(", ") },
              { key: "reg", header: "Registration", hideOnMobile: true, cell: (s) => s.registrationNumber ?? "—" },
              { key: "status", header: "Status", cell: (s) => <StatusBadge tone={s.status === "active" ? "success" : "neutral"}>{s.status}</StatusBadge> },
            ]}
          />
          <div className="p-6">
            <Link href="/settings/users" className={buttonClass("secondary", "sm")}>
              Manage staff
            </Link>
          </div>
        </Panel>
      )}

      {step === "lists" && (
        <Panel title="Drop-down lists" description="Add the hospital's own options, one per line. Status flags and triage level numbers stay fixed so reports remain comparable.">
          <SpecForm
            action={saveListsAction}
            fields={Object.entries(EXTENSIBLE_LISTS).map(([key, l]) => ({ name: key, label: `${l.label} (built in: ${l.options.map((o) => o.label).join(", ")})`, type: "textarea" as const, defaultValue: (cfg.lists[key] ?? []).join("\n"), placeholder: "Extra options, one per line" }))}
          />
        </Panel>
      )}

      {step === "review" && (
        <Panel title="Review and publish" description="Run the checks and a test admission. Any blocking error stops publishing.">
          <ul className="mb-5 divide-y divide-zinc-100 dark:divide-zinc-800">
            {data.checks.map((c, i) => (
              <li key={i} className="flex items-start gap-3 py-2 text-sm">
                {c.ok ? <CheckCircle2 className="mt-0.5 h-4 w-4 text-emerald-600" /> : c.blocking ? <XCircle className="mt-0.5 h-4 w-4 text-red-600" /> : <CircleAlert className="mt-0.5 h-4 w-4 text-amber-600" />}
                <span className="flex-1">
                  <span className="text-xs text-zinc-500">{c.step} · </span>
                  {c.text}
                </span>
                {!c.ok && (
                  <Link href={c.href} className="text-xs font-medium underline">
                    Fix
                  </Link>
                )}
              </li>
            ))}
          </ul>
          <ReviewButtons canPublish={!data.checks.some((c) => !c.ok && c.blocking)} />
        </Panel>
      )}
    </PageShell>
  );
}

function bedFields(places: { value: string; label: string }[], categories: { value: string; label: string }[], withCode: boolean, d: Record<string, string | string[]> = {}): FieldSpec[] {
  return [
    ...(withCode ? [{ name: "code", label: "Bed number", required: true, defaultValue: (d.code as string) ?? "", half: true } as FieldSpec] : []),
    { name: "locationId", label: "Ward or room", type: "select", options: places, required: true, defaultValue: (d.locationId as string) ?? "", half: withCode },
    { name: "categoryId", label: "Category (tier and rate)", type: "select", options: categories, required: true, defaultValue: (d.categoryId as string) ?? "", half: true },
    { name: "adjustment", label: "Adjustment type", type: "select", options: ADJUSTMENT_TYPES, defaultValue: (d.adjustment as string) ?? "", half: true },
    { name: "functionCount", label: "Function count", type: "select", options: FUNCTION_COUNTS, defaultValue: (d.functionCount as string) ?? "", half: true },
    { name: "careSetting", label: "Care setting", type: "select", options: CARE_SETTINGS, defaultValue: (d.careSetting as string) ?? "standard", half: true },
    { name: "mattress", label: "Mattress", type: "select", options: MATTRESSES, defaultValue: (d.mattress as string) ?? "", half: true },
    ...(withCode && !d.code ? [{ name: "initialStatus", label: "Initial status", type: "select", options: [{ value: "vacant_ready", label: "Vacant ready" }, { value: "blocked", label: "Blocked" }], defaultValue: "vacant_ready", half: true } as FieldSpec] : []),
    { name: "features", label: "Features", type: "checks", options: BED_FEATURES, defaultValue: (d.features as string[]) ?? [] },
  ];
}

function packageFields(p?: { name: string; price: string; days: number; inclusions: string | null; exclusions: string | null; overrunDailyRate: string }): FieldSpec[] {
  return [
    { name: "name", label: "Name", required: true, defaultValue: p?.name },
    { name: "price", label: "Price", type: "money", required: true, defaultValue: p?.price, half: true },
    { name: "days", label: "Days included", type: "number", required: true, defaultValue: p?.days ?? 3, half: true },
    { name: "overrunDailyRate", label: "Overrun rate per day", type: "money", defaultValue: p?.overrunDailyRate, half: true },
    { name: "inclusions", label: "Inclusions", type: "textarea", defaultValue: p?.inclusions },
    { name: "exclusions", label: "Exclusions", type: "textarea", defaultValue: p?.exclusions },
  ];
}

function payerFields(p?: { name: string; kind: string; nhcxParticipantId: string | null; onNhcx: boolean; turnaroundHours: number; documents: unknown }): FieldSpec[] {
  return [
    { name: "name", label: "Name", required: true, defaultValue: p?.name },
    { name: "kind", label: "Payer type", type: "select", options: PAYER_KINDS, required: true, defaultValue: p?.kind, half: true },
    { name: "turnaroundHours", label: "Turnaround alert (hours)", type: "number", defaultValue: p?.turnaroundHours ?? 4, half: true },
    { name: "nhcxParticipantId", label: "NHCX participant ID", defaultValue: p?.nhcxParticipantId, half: true },
    { name: "onNhcx", label: "On NHCX", type: "checkbox", placeholder: "Cases go through the exchange", defaultValue: p?.onNhcx ?? false, half: true },
    { name: "documents", label: "Document checklist", type: "checks", options: CLAIM_DOCUMENTS, defaultValue: (p?.documents as string[]) ?? ["policy", "id_proof", "estimate", "clinical_notes"] },
  ];
}

function locationFields(kind: string, d: Partial<LocationNode> = {}): FieldSpec[] {
  const base: FieldSpec[] = [
    { name: "name", label: "Name", required: true, defaultValue: d.name, half: true },
    { name: "code", label: "Code", defaultValue: d.code, half: true },
  ];
  if (kind === "ward")
    return [
      ...base,
      { name: "wardType", label: "Ward type", type: "select", options: WARD_TYPE_OPTIONS, required: true, defaultValue: d.wardType, hint: "Decides default admission rules, vitals frequency and allowed beds." },
      { name: "nurseStation", label: "Nurse station", required: true, defaultValue: d.nurseStation, half: true },
      { name: "phoneExtension", label: "Phone extension", defaultValue: d.phoneExtension, half: true },
      { name: "genderRule", label: "Gender rule", type: "select", options: GENDER_RULES, defaultValue: d.genderRule, half: true },
      { name: "ageGroup", label: "Age range", type: "select", options: AGE_GROUPS, defaultValue: d.ageGroup, half: true },
      { name: "specialities", label: "Specialities", type: "checks", options: SPECIALITIES, defaultValue: (d.specialities as string[]) ?? [] },
    ];
  if (kind === "room") return [...base, { name: "roomTier", label: "Room tier", type: "select", options: ROOM_TIERS, required: true, defaultValue: d.roomTier ?? "general" }, { name: "genderRule", label: "Gender rule", type: "select", options: GENDER_RULES, defaultValue: d.genderRule }];
  return base;
}

const CHILD: Record<string, string> = { branch: "block", block: "floor", floor: "ward", ward: "room" };

function LocationsStep({ roots }: { roots: LocationNode[] }) {
  const Node = ({ n }: { n: LocationNode }) => {
    const child = CHILD[n.kind];
    return (
      <li className="mt-2">
        <div className={cn("flex flex-wrap items-center gap-2 rounded-xl border px-3 py-2", n.isActive ? "border-zinc-200 dark:border-zinc-800" : "border-dashed border-zinc-300 opacity-60")}>
          <StatusBadge tone={n.kind === "ward" ? "accent" : "neutral"}>{n.kind}</StatusBadge>
          <span className="font-medium">{n.name}</span>
          {n.kind === "ward" && <span className="text-xs text-zinc-500">{wardTypeOf(n.wardType)?.label ?? n.wardType} · station {n.nurseStation ?? "—"}{n.genderRule ? ` · ${n.genderRule}` : ""}</span>}
          {n.kind === "room" && <span className="text-xs text-zinc-500">{labelOf(ROOM_TIERS, n.roomTier)}</span>}
          <span className="ml-auto flex flex-wrap gap-1">
            {child && n.isActive && <SpecDialog label={`+ Add ${child}`} variant="ghost" title={`Add ${child} to ${n.name}`} action={saveLocationAction} hidden={{ parentId: n.id, kind: child }} fields={locationFields(child)} />}
            <SpecDialog label="Edit" variant="ghost" title={`Edit ${n.kind} ${n.name}`} action={saveLocationAction} hidden={{ id: n.id, parentId: n.parentId, kind: n.kind }} fields={locationFields(n.kind, n)} />
            {n.kind === "floor" && <SpecDialog label="Duplicate floor" variant="ghost" title={`Duplicate ${n.name}`} description="Copies its wards and rooms (not beds)." action={duplicateFloorAction} hidden={{ floorId: n.id }} fields={[{ name: "name", label: "New floor name", required: true }]} />}
            <ConfirmAction action={setLocationActiveAction} input={{ id: n.id, active: !n.isActive }} trigger={n.isActive ? "Deactivate" : "Reactivate"} variant="ghost" title={n.isActive ? `Deactivate ${n.name}?` : `Reactivate ${n.name}?`} description={n.isActive ? "It disappears from new choices. History is kept." : "It can be chosen again."} successMessage="Saved" />
          </span>
        </div>
        {n.children.length > 0 && (
          <ul className="ml-5 border-l border-zinc-200 pl-3 dark:border-zinc-800">
            {n.children.map((c) => (
              <Node key={c.id} n={c} />
            ))}
          </ul>
        )}
      </li>
    );
  };
  return (
    <Panel title="Branches and locations" description="Branch → block → floor → ward (pick ward type) → room (pick tier). A ward without a type or nurse station cannot be published." actions={<SpecDialog label={<><Plus className="h-4 w-4" /> Add branch</>} title="Add branch" action={saveLocationAction} hidden={{ kind: "branch" }} fields={locationFields("branch")} />}>
      {roots.length === 0 ? (
        <EmptyState icon={Building2} title="No branches yet" description="Start with your main branch." />
      ) : (
        <ul>
          {roots.map((r) => (
            <Node key={r.id} n={r} />
          ))}
        </ul>
      )}
    </Panel>
  );
}
