import Link from "next/link";
import { Receipt } from "lucide-react";
import { EmptyState, PageHeader, PageShell, Panel, StatCard } from "@/components/app/page";
import { DataTable } from "@/components/app/data-table";
import { StatusBadge } from "@/components/app/status-badge";
import { requireClinic } from "@/lib/auth/clinic-session";
import { withClinic } from "@/lib/db";
import { formatMoney, fromMinor } from "@/lib/money";
import { getClinicSettings } from "@/features/settings/settings.service";
import { runningBills } from "@/features/hospital/discharge.service";

export const metadata = { title: "Running bills" };

const BILL: Record<string, string> = { open: "Open", interim: "Interim issued", frozen: "Frozen", finalised: "Finalised", credit_approved: "Credit approved", cancelled: "Cancelled", reopened: "Reopened" };
const STAGE: Record<string, string> = { awaiting_arrival: "Arriving", in_ward: "In ward", discharge_planned: "Discharge planned", discharge_ordered: "Discharge ordered", discharged: "Left", closed: "Closed" };

/** Billing → Running bills: every stay whose money is still open. */
export default async function RunningBillsPage() {
  const ctx = await requireClinic({ permission: "inpatient:bill", module: "hms_inpatient" });
  const data = await withClinic({ clinicId: ctx.clinicId, userId: ctx.userId }, async (tx) => ({
    rows: await runningBills(tx),
    currency: (await getClinicSettings(tx, ctx.clinicId)).currency,
  }));
  const money = (v: string) => formatMoney(v, data.currency);
  const due = data.rows.reduce((s, r) => s + Math.max(0, r.balanceMinor), 0);
  return (
    <PageShell width="wide">
      <PageHeader icon={Receipt} eyebrow="Billing" title="Running bills" description="Every inpatient bill still open, discharges waiting for the final bill, and balances to collect or refund." />
      <div className="grid gap-4 sm:grid-cols-3">
        <StatCard label="Open bills" value={String(data.rows.length)} icon={Receipt} />
        <StatCard label="Discharge ordered" value={String(data.rows.filter((r) => r.stage === "discharge_ordered").length)} icon={Receipt} />
        <StatCard label="Balance to collect" value={money(fromMinor(due))} icon={Receipt} />
      </div>
      <Panel flush>
        <DataTable
          rows={data.rows}
          rowKey={(r) => r.id}
          empty={<EmptyState icon={Receipt} title="No running bills" />}
          columns={[
            { key: "p", header: "Patient", cell: (r) => <Link href={`/inpatient/${r.id}?tab=charges`} className="block"><span className="font-medium text-(--accent-solid) hover:underline">{r.name}</span><span className="block text-xs text-zinc-500">{r.mrn} · {r.number}</span></Link> },
            { key: "stage", header: "Stay", cell: (r) => <StatusBadge tone={r.stage === "discharge_ordered" ? "warning" : r.stage === "discharged" ? "neutral" : "info"}>{STAGE[r.stage] ?? r.stage}</StatusBadge> },
            { key: "payer", header: "Payer", hideOnMobile: true, cell: (r) => r.payerType },
            { key: "bill", header: "Bill", cell: (r) => <StatusBadge tone={r.billStatus === "finalised" ? "success" : r.billStatus === "frozen" ? "info" : "neutral"}>{BILL[r.billStatus] ?? r.billStatus}</StatusBadge> },
            { key: "net", header: "Bill amount", align: "right", cell: (r) => money(r.net) },
            { key: "paid", header: "Paid", align: "right", hideOnMobile: true, cell: (r) => money(r.paid) },
            { key: "bal", header: "Balance", align: "right", cell: (r) => <span className={r.balanceMinor > 0 ? "font-semibold text-amber-700 dark:text-amber-400" : r.balanceMinor < 0 ? "text-sky-700" : ""}>{r.balanceMinor < 0 ? `Refund ${money(r.balance.replace("-", ""))}` : money(r.balance)}</span> },
          ]}
        />
      </Panel>
    </PageShell>
  );
}
