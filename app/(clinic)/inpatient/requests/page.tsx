import Link from "next/link";
import { ClipboardList, Search } from "lucide-react";
import { EmptyState, PageHeader, PageShell, Panel } from "@/components/app/page";
import { DataTable } from "@/components/app/data-table";
import { StatusBadge, type BadgeTone } from "@/components/app/status-badge";
import { TabNav } from "@/components/app/tabs";
import { AutoRefresh } from "@/components/app/auto-refresh";
import { inputClass } from "@/components/app/styles";
import { SpecDialog } from "@/components/hospital/spec-form";
import { can, requireClinic } from "@/lib/auth/clinic-session";
import { withClinic } from "@/lib/db";
import { formatDate, formatDateTime } from "@/lib/format";
import { todayInTimeZone } from "@/lib/time";
import { cn } from "@/lib/utils";
import { searchPatients } from "@/features/patients/patients.service";
import { listBedCategories } from "@/features/inpatient/inpatient.service";
import { listPayers } from "@/features/hospital/setup.service";
import { listRequests } from "@/features/hospital/requests.service";
import { clinicalStaff } from "@/features/hospital/staff-options";
import { createRequestAction } from "@/features/hospital/requests.actions";
import { REQUEST_STATUS_TONE as STATUS_TONE, requestFieldSpecs } from "./fields";
import { ADMISSION_TYPES, PRIORITIES, REQUEST_STATUS_LABELS, WARD_TYPE_OPTIONS, labelOf } from "@/features/hospital/lists";

export const metadata = { title: "Admission requests" };

const TABS = [
  ["open", "Open", ["draft", "requested", "awaiting_bed", "bed_reserved"]],
  ["waiting", "Awaiting bed", ["requested", "awaiting_bed"]],
  ["reserved", "Bed reserved", ["bed_reserved"]],
  ["closed", "Admitted / cancelled", ["admitted", "cancelled", "no_show"]],
] as const;

const PRIORITY_TONE: Record<string, BadgeTone> = { immediate: "danger", urgent: "warning", routine: "neutral" };

export default async function RequestsPage({ searchParams }: { searchParams: Promise<{ tab?: string; q?: string }> }) {
  const ctx = await requireClinic({ permission: "inpatient:read", module: "hms_requests" });
  const { tab: raw, q = "" } = await searchParams;
  const tab = TABS.find(([k]) => k === raw) ?? TABS[0];
  const search = q.trim().slice(0, 100);
  const today = todayInTimeZone(ctx.timezone);
  const canRequest = can(ctx, "inpatient:admit");
  const data = await withClinic({ clinicId: ctx.clinicId, userId: ctx.userId }, async (tx) => ({
    rows: await listRequests(tx, [...tab[2]]),
    found: search.length >= 2 && canRequest && can(ctx, "patient:read") ? await searchPatients(tx, search, today, 8) : [],
    staff: canRequest ? await clinicalStaff(tx) : { doctors: [], nurses: [] },
    categories: canRequest ? (await listBedCategories(tx)).filter((c) => c.isActive) : [],
    payers: canRequest ? (await listPayers(tx)).filter((p) => p.isActive) : [],
  }));
  const fields = requestFieldSpecs({
    doctors: data.staff.doctors,
    categories: data.categories.map((c) => ({ value: c.id, label: c.name })),
    payers: data.payers.map((p) => ({ value: p.id, label: p.name })),
    defaultDoctor: ctx.roleKeys.includes("doctor") ? ctx.userId : null,
  });

  return (
    <PageShell width="wide">
      <AutoRefresh seconds={60} />
      <PageHeader
        icon={ClipboardList}
        eyebrow="Hospital"
        title="Admission requests"
        description="Request → estimate and deposit → bed reserved → admitted. Emergency admissions never wait for payer or deposit."
      />

      {canRequest && (
        <Panel title="New admission request" description="Find the patient. Emergency requests from the ER arrive here on their own.">
          <form action="/inpatient/requests" className="relative">
            <input type="hidden" name="tab" value={tab[0]} />
            <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-400" aria-hidden />
            <input type="search" name="q" defaultValue={search} aria-label="Find a patient" placeholder="Patient name, phone or record number" autoComplete="off" className={cn(inputClass, "h-11 pl-10")} />
          </form>
          {search && (
            <ul className="mt-3 divide-y divide-zinc-100 dark:divide-zinc-800">
              {data.found.length === 0 && <li className="py-2 text-sm text-zinc-500">No patient found. Register them first.</li>}
              {data.found.map((p) => (
                <li key={p.id} className="flex flex-wrap items-center justify-between gap-3 py-2.5">
                  <span className="text-sm">
                    <span className="font-medium text-zinc-900 dark:text-zinc-100">{p.name}</span>
                    <span className="text-zinc-500">
                      {" "}
                      · {p.mrn}
                      {p.age != null && ` · ${p.age} y`} · {p.sex}
                    </span>
                  </span>
                  <SpecDialog label="Request admission" variant="primary" title={`Admission request: ${p.name}`} action={createRequestAction} hidden={{ patientId: p.id }} wide fields={fields} navigateTo="/inpatient/requests/{id}" successMessage="Request saved" />
                </li>
              ))}
            </ul>
          )}
        </Panel>
      )}

      <TabNav label="Requests" active={tab[0]} tabs={TABS.map(([key, label]) => ({ key, label, href: `/inpatient/requests?tab=${key}` }))} />
      <Panel flush title={tab[1]}>
        <DataTable
          rows={data.rows}
          rowKey={(r) => r.id}
          empty={<EmptyState icon={ClipboardList} title="No requests" />}
          columns={[
            { key: "no", header: "Request", cell: (r) => <Link className="font-mono font-medium text-(--accent-text)" href={`/inpatient/requests/${r.id}`}>{r.number}</Link> },
            { key: "p", header: "Patient", cell: (r) => <span>{r.name} <span className="text-zinc-500">· {r.mrn}</span></span> },
            { key: "type", header: "Type", hideOnMobile: true, cell: (r) => labelOf(ADMISSION_TYPES, r.admissionType) },
            { key: "pri", header: "Priority", cell: (r) => <StatusBadge tone={PRIORITY_TONE[r.priority] ?? "neutral"}>{labelOf(PRIORITIES, r.priority)}</StatusBadge> },
            { key: "ward", header: "Ward type", hideOnMobile: true, cell: (r) => labelOf(WARD_TYPE_OPTIONS, r.wardType) },
            { key: "doc", header: "Doctor", hideOnMobile: true, cell: (r) => r.doctorName },
            { key: "when", header: "Expected", hideOnMobile: true, cell: (r) => (r.expectedDate ? formatDate(r.expectedDate, ctx.timezone) : formatDateTime(r.createdAt, ctx.timezone)) },
            { key: "st", header: "Status", cell: (r) => <span className="flex flex-wrap gap-1"><StatusBadge tone={STATUS_TONE[r.status] ?? "neutral"}>{REQUEST_STATUS_LABELS[r.status] ?? r.status}</StatusBadge>{r.bedCode && <StatusBadge tone="accent">{`Bed ${r.bedCode}`}</StatusBadge>}{r.waitlisted && <StatusBadge tone="warning">Waitlist</StatusBadge>}</span> },
          ]}
        />
      </Panel>
    </PageShell>
  );
}
