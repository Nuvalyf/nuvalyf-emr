import Link from "next/link";
import { AlarmClock, FileCheck2, ShieldCheck } from "lucide-react";
import { EmptyState, PageHeader, PageShell, Panel, StatCard } from "@/components/app/page";
import { DataTable } from "@/components/app/data-table";
import { StatusBadge } from "@/components/app/status-badge";
import { TabNav } from "@/components/app/tabs";
import { ConfirmAction } from "@/components/app/dialogs";
import { AutoRefresh } from "@/components/app/auto-refresh";
import { SpecDialog } from "@/components/hospital/spec-form";
import { requireClinic } from "@/lib/auth/clinic-session";
import { withClinic } from "@/lib/db";
import { formatMoney, toMinor, fromMinor } from "@/lib/money";
import { formatRelative } from "@/lib/format";
import { getClinicSettings } from "@/features/settings/settings.service";
import { listPayers } from "@/features/hospital/setup.service";
import { casesToOpen, listCases } from "@/features/hospital/insurance.service";
import { assignCaseAction, openCaseAction } from "@/features/hospital/insurance.actions";
import { CASE_STAGES, CASE_STATUS_LABELS, labelOf } from "@/features/hospital/lists";
import { CASE_TONE } from "./tone";

export const metadata = { title: "Insurance desk" };

const TABS = [
  { key: "eligibility", label: "Eligibility" },
  { key: "preauth", label: "Pre-auth" },
  { key: "enhancements", label: "Enhancements" },
  { key: "queries", label: "Queries" },
  { key: "discharge", label: "Discharge claims" },
  { key: "settlements", label: "Settlements" },
  { key: "rejected", label: "Rejected" },
  { key: "manual", label: "Manual cases" },
  { key: "closed", label: "Closed" },
] as const;

export default async function InsuranceDeskPage({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const ctx = await requireClinic({ permission: "insurance:manage", module: "hms_insurance" });
  const { tab: raw } = await searchParams;
  const tab = TABS.some((t) => t.key === raw) ? raw! : "eligibility";
  const data = await withClinic({ clinicId: ctx.clinicId, userId: ctx.userId }, async (tx) => {
    const all = await listCases(tx);
    const now = new Date().getTime();
    return {
      all: all.map((c) => ({ ...c, overdue: !!c.dueAt && c.dueAt.getTime() < now })),
      toOpen: await casesToOpen(tx),
      payers: (await listPayers(tx)).filter((p) => p.isActive),
      currency: (await getClinicSettings(tx, ctx.clinicId)).currency,
    };
  });
  const money = (v: string) => formatMoney(v, data.currency);
  const active = data.all.filter((c) => c.tab !== "closed");
  const rows = data.all.filter((c) => (tab === "manual" ? c.mode === "manual" && c.tab !== "closed" : c.tab === tab));
  const count = (k: string) => (k === "manual" ? active.filter((c) => c.mode === "manual").length : data.all.filter((c) => c.tab === k).length);
  const pendingAmount = active.filter((c) => c.tab === "settlements").reduce((s, c) => s + Math.max(0, toMinor(c.amountApproved) - toMinor(c.amountSettled)), 0);
  return (
    <PageShell width="wide">
      <AutoRefresh seconds={60} />
      <PageHeader
        icon={ShieldCheck}
        eyebrow="Billing"
        title="Insurance desk"
        description="Eligibility, pre-auth, queries, enhancements, discharge claims and settlements. Payers on the exchange (NHCX) and manual cases work the same way here: record what went out and what came back."
        actions={
          <SpecDialog
            label="Open case"
            title="Open insurance case"
            variant="primary"
            action={openCaseAction}
            navigateTo="/insurance/{id}"
            fields={[
              { name: "source", label: "Admission or request", type: "select", required: true, options: data.toOpen.map((o) => ({ value: `${o.kind}:${o.id}`, label: `${o.kind === "admission" ? "Admitted" : "Request"} · ${o.label}` })), hint: data.toOpen.length ? undefined : "Every stay with a payer already has a case." },
              { name: "payerId", label: "Payer", type: "select", options: data.payers.map((p) => ({ value: p.id, label: `${p.name}${p.onNhcx ? " (NHCX)" : ""}` })), hint: "Leave empty to use the payer on the admission." },
              { name: "policyNumber", label: "Policy or card number", half: true },
              { name: "beneficiaryId", label: "Member ID", half: true },
            ]}
          />
        }
      />
      <div className="grid gap-4 sm:grid-cols-4">
        <StatCard label="Open cases" value={String(active.length)} icon={ShieldCheck} />
        <StatCard label="Overdue replies" value={String(active.filter((c) => c.overdue).length)} icon={AlarmClock} />
        <StatCard label="Need a case" value={String(data.toOpen.length)} icon={FileCheck2} />
        <StatCard label="Awaiting payment" value={money(fromMinor(pendingAmount))} icon={ShieldCheck} />
      </div>
      <TabNav label="Case views" active={tab} tabs={TABS.map((t) => ({ key: t.key, label: `${t.label} (${count(t.key)})`, href: `/insurance?tab=${t.key}` }))} />
      <Panel flush>
        <DataTable
          rows={rows}
          rowKey={(c) => c.id}
          empty={<EmptyState icon={ShieldCheck} title="No cases here" />}
          columns={[
            {
              key: "p",
              header: "Patient",
              cell: (c) => (
                <Link href={`/insurance/${c.id}`} className="block">
                  <span className="font-medium text-(--accent-solid) hover:underline">{c.patientName}</span>
                  <span className="block text-xs text-zinc-500">
                    {c.mrn} · {c.ipNumber ?? c.requestNumber ?? "—"} · {c.number}
                  </span>
                </Link>
              ),
            },
            { key: "payer", header: "Payer", cell: (c) => <span>{c.payerName}<span className="block text-xs text-zinc-500">{c.mode === "manual" ? "Manual" : "NHCX"}</span></span> },
            { key: "stage", header: "Stage", hideOnMobile: true, cell: (c) => labelOf(CASE_STAGES, c.stage) },
            { key: "req", header: "Requested", align: "right", hideOnMobile: true, cell: (c) => money(c.amountRequested) },
            { key: "app", header: "Approved", align: "right", cell: (c) => money(c.amountApproved) },
            { key: "st", header: "Status", cell: (c) => <StatusBadge tone={CASE_TONE[c.status] ?? "neutral"}>{CASE_STATUS_LABELS[c.status] ?? c.status}</StatusBadge> },
            { key: "due", header: "Timer", hideOnMobile: true, cell: (c) => (c.dueAt ? <span className={c.overdue ? "font-semibold text-red-600" : ""}>{c.overdue ? "Overdue " : "Due "}{formatRelative(c.dueAt)}</span> : "—") },
            { key: "own", header: "Owner", hideOnMobile: true, cell: (c) => c.ownerName ?? "—" },
            {
              key: "x",
              header: "",
              align: "right",
              cell: (c) =>
                c.ownerId !== ctx.userId && c.tab !== "closed" ? <ConfirmAction action={assignCaseAction} input={{ id: c.id }} trigger="Assign to me" title="Take this case?" description={`${c.number} will be yours to follow up.`} variant="ghost" /> : null,
            },
          ]}
        />
      </Panel>
    </PageShell>
  );
}
