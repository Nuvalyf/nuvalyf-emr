import { Search, Siren, UserPlus } from "lucide-react";
import { PageHeader, PageShell, Panel } from "@/components/app/page";
import { StatusBadge } from "@/components/app/status-badge";
import { inputClass } from "@/components/app/styles";
import { SpecDialog, SpecForm, type FieldSpec } from "@/components/hospital/spec-form";
import { can, requireClinic } from "@/lib/auth/clinic-session";
import { withClinic } from "@/lib/db";
import { todayInTimeZone } from "@/lib/time";
import { cn } from "@/lib/utils";
import { searchPatients } from "@/features/patients/patients.service";
import { getHospitalSettings } from "@/features/hospital/common.service";
import { localNow } from "@/features/hospital/staff-options";
import { registerArrivalAction } from "@/features/hospital/er.actions";
import { ARRIVAL_MODES, SEXES } from "@/features/hospital/lists";

export const metadata = { title: "Register ER arrival" };

export default async function NewArrivalPage({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  const ctx = await requireClinic({ permission: "er:register", module: "hms_emergency" });
  const { q = "" } = await searchParams;
  const search = q.trim().slice(0, 100);
  const today = todayInTimeZone(ctx.timezone);
  const now = localNow(ctx.timezone);
  const data = await withClinic({ clinicId: ctx.clinicId, userId: ctx.userId }, async (tx) => ({
    cfg: await getHospitalSettings(tx, ctx.clinicId),
    found: search.length >= 2 && can(ctx, "patient:read") ? await searchPatients(tx, search, today, 8) : [],
  }));
  const mci = !!data.cfg.massCasualtySince;
  const arrival: FieldSpec[] = [
    { name: "arrivalMode", label: "Arrival mode", type: "select", options: ARRIVAL_MODES, required: true, defaultValue: mci ? "ambulance" : "walk_in", half: true },
    { name: "arrivedAt", label: "Arrival time", type: "datetime", required: true, defaultValue: now, max: now, half: true },
    { name: "broughtBy", label: "Brought by", placeholder: "Relative, police, ambulance crew, bystander…" },
  ];

  return (
    <PageShell width="narrow">
      <PageHeader icon={Siren} eyebrow="Emergency" title="Register arrival" description="Takes under a minute. ID, payer and deposit are never asked for here; complete them later." />
      {mci && <div className="rounded-xl border-2 border-red-500 bg-red-50 px-4 py-3 text-sm font-semibold text-red-800">Mass casualty mode: every arrival gets an MCI tag.</div>}

      <Panel title="Known patient" description="Search by name, phone or record number.">
        <form action="/emergency/new" className="relative">
          <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-400" aria-hidden />
          <input type="search" name="q" defaultValue={search} aria-label="Find a patient" placeholder="Patient name, phone or record number" autoComplete="off" className={cn(inputClass, "h-11 pl-10")} />
        </form>
        {search && (
          <ul className="mt-3 divide-y divide-zinc-100 dark:divide-zinc-800">
            {data.found.length === 0 && <li className="py-2 text-sm text-zinc-500">No patient found. Use New patient below.</li>}
            {data.found.map((p) => (
              <li key={p.id} className="flex flex-wrap items-center justify-between gap-3 py-2.5">
                <span className="text-sm">
                  <span className="font-medium text-zinc-900 dark:text-zinc-100">{p.name}</span>
                  <span className="text-zinc-500">
                    {" "}
                    · {p.mrn}
                    {p.age != null && ` · ${p.age} y`} · {p.sex}
                  </span>
                  {p.isPlaceholder && <StatusBadge tone="warning">Temporary record</StatusBadge>}
                </span>
                <SpecDialog
                  label="Register arrival"
                  variant="primary"
                  title={`Arrival: ${p.name}`}
                  action={registerArrivalAction}
                  hidden={{ patientId: p.id, sex: p.sex === "male" || p.sex === "female" || p.sex === "other" ? p.sex : "unknown" }}
                  navigateTo="/emergency/{id}"
                  successMessage="Arrival registered"
                  fields={arrival}
                />
              </li>
            ))}
          </ul>
        )}
      </Panel>

      <Panel title="New or unknown patient" description="A temporary record is made now and completed later. For an unconscious or unidentified patient tick Unknown; the record is named from sex, age and the ER number.">
        <SpecForm
          action={registerArrivalAction}
          navigateTo="/emergency/{id}"
          successMessage="Arrival registered"
          submitLabel="Register and open"
          fields={[
            { name: "name", label: "Name (if known)", placeholder: "As told", half: true },
            { name: "unknown", label: "Unknown patient", type: "checkbox", placeholder: "Unidentified / unconscious", defaultValue: mci, half: true },
            { name: "sex", label: "Sex", type: "select", options: SEXES, required: true, defaultValue: "unknown", half: true },
            { name: "approxAge", label: "Approximate age", type: "number", min: 0, max: 120, half: true },
            ...arrival,
          ]}
        />
      </Panel>
      <p className="flex items-center gap-2 text-xs text-zinc-500">
        <UserPlus className="h-3.5 w-3.5" /> The full patient record (address, ID, payer) is completed from the patient&apos;s page once they are stable.
      </p>
    </PageShell>
  );
}
