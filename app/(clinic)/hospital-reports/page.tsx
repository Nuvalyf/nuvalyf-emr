import Link from "next/link";
import { ChartColumn, Download } from "lucide-react";
import { EmptyState, PageHeader, PageShell, Panel } from "@/components/app/page";
import { DataTable } from "@/components/app/data-table";
import { TabNav } from "@/components/app/tabs";
import { buttonClass } from "@/components/app/buttons";
import { requireClinic } from "@/lib/auth/clinic-session";
import { withClinic } from "@/lib/db";
import { isValidDateString, todayInTimeZone } from "@/lib/time";
import { REPORT_MODULES } from "@/lib/navigation";
import { hasAnyModule } from "@/lib/access/modules";
import { hospitalReport, REPORT_KEYS, REPORT_NEEDS, toCsv } from "@/features/hospital/reports.service";

export const metadata = { title: "Hospital reports" };

const LABELS: Record<string, string> = { occupancy: "Occupancy", los: "Length of stay", er: "ER times", discharge: "Discharge turnaround", turnover: "Bed turnover", claims: "Claims", revenue: "Revenue", stock: "Stock" };

export default async function HospitalReportsPage({ searchParams }: { searchParams: Promise<{ r?: string; from?: string; to?: string }> }) {
  const ctx = await requireClinic({ permission: "hospital:reports", module: REPORT_MODULES });
  const sp = await searchParams;
  const today = todayInTimeZone(ctx.timezone);
  const keys = REPORT_KEYS.filter((k) => hasAnyModule(ctx.modules, REPORT_NEEDS[k]));
  const key = keys.find((k) => k === sp.r) ?? keys[0];
  const monthStart = `${today.slice(0, 8)}01`;
  let from = sp.from && isValidDateString(sp.from) ? sp.from : monthStart;
  const to = sp.to && isValidDateString(sp.to) ? sp.to : today;
  if (from > to) from = to;
  const report = await withClinic({ clinicId: ctx.clinicId, userId: ctx.userId }, (tx) => hospitalReport(tx, key, from, to));
  const csv = `data:text/csv;charset=utf-8,${encodeURIComponent("\uFEFF" + toCsv(report))}`;
  const q = (r: string) => `/hospital-reports?r=${r}&from=${from}&to=${to}`;
  return (
    <PageShell width="wide">
      <PageHeader
        icon={ChartColumn}
        eyebrow="Hospital"
        title="Hospital reports"
        description="Occupancy, length of stay, ER times, discharge turnaround, bed turnover, claims, revenue and stock. Pick dates, then export the table as CSV (opens in Excel)."
        actions={
          <a href={csv} download={`${key}-${from}-to-${to}.csv`} className={buttonClass("primary", "sm")}>
            <Download className="h-4 w-4" /> Export CSV
          </a>
        }
      />
      <form className="flex flex-wrap items-end gap-3 text-sm" action="/hospital-reports">
        <input type="hidden" name="r" value={key} />
        <label className="grid gap-1">
          From
          <input type="date" name="from" defaultValue={from} max={today} className="rounded-lg border border-zinc-300 px-2 py-1 dark:border-zinc-700 dark:bg-zinc-900" />
        </label>
        <label className="grid gap-1">
          To
          <input type="date" name="to" defaultValue={to} max={today} className="rounded-lg border border-zinc-300 px-2 py-1 dark:border-zinc-700 dark:bg-zinc-900" />
        </label>
        <button type="submit" className={buttonClass("secondary", "sm")}>
          Apply
        </button>
        <Link href={`/hospital-reports?r=${key}`} className="text-(--accent-solid) hover:underline">
          This month
        </Link>
      </form>
      <TabNav label="Reports" active={key} tabs={keys.map((k) => ({ key: k, label: LABELS[k], href: q(k) }))} />
      <Panel flush title={report.title} description={report.description}>
        <DataTable
          rows={report.rows.map((cells, i) => ({ i, cells }))}
          rowKey={(r) => String(r.i)}
          empty={<EmptyState icon={ChartColumn} title="No data for these dates" />}
          columns={report.columns.map((c, ci) => ({ key: String(ci), header: c, align: ci === 0 ? undefined : ("right" as const), cell: (r: { cells: (string | number | null)[] }) => r.cells[ci] ?? "—" }))}
        />
      </Panel>
    </PageShell>
  );
}
