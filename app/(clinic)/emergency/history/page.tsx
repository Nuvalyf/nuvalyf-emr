import Link from "next/link";
import { History } from "lucide-react";
import { EmptyState, PageHeader, PageShell, Panel } from "@/components/app/page";
import { DataTable } from "@/components/app/data-table";
import { StatusBadge } from "@/components/app/status-badge";
import { TabNav } from "@/components/app/tabs";
import { requireClinic } from "@/lib/auth/clinic-session";
import { withClinic } from "@/lib/db";
import { formatDateTime } from "@/lib/format";
import { erHistory, listCodes } from "@/features/hospital/er.service";
import { DISPOSITIONS, ER_OPEN_STATUSES, ER_STATUS_LABELS, labelOf } from "@/features/hospital/lists";

export const metadata = { title: "ER history" };

export default async function ErHistoryPage({ searchParams }: { searchParams: Promise<{ show?: string; q?: string }> }) {
  const ctx = await requireClinic({ permission: "er:read", module: "hms_emergency" });
  const { show, q = "" } = await searchParams;
  const tab = show === "codes" ? "codes" : "visits";
  const data = await withClinic({ clinicId: ctx.clinicId, userId: ctx.userId }, async (tx) => ({
    visits: tab === "visits" ? await erHistory(tx, 300) : [],
    codes: tab === "codes" ? await listCodes(tx) : [],
  }));
  const s = q.trim().toLowerCase();
  const visits = s ? data.visits.filter((v) => [v.name, v.number, v.mrn, v.massCasualtyTag].some((x) => x?.toLowerCase().includes(s))) : data.visits;

  return (
    <PageShell width="wide">
      <PageHeader icon={History} eyebrow="Emergency" title="ER history" description="Every ER visit and emergency code, newest first." />
      <TabNav label="History" active={tab} tabs={[{ key: "visits", label: "Visits", href: "/emergency/history" }, { key: "codes", label: "Emergency codes", href: "/emergency/history?show=codes" }]} />
      {tab === "visits" ? (
        <Panel flush title="Visits" actions={<form action="/emergency/history"><input type="search" name="q" defaultValue={q} placeholder="Name, ER no., MRN" aria-label="Search visits" className="h-9 w-56 rounded-lg border border-zinc-300 bg-white px-3 text-sm dark:border-zinc-700 dark:bg-zinc-900" /></form>}>
          <DataTable
            rows={visits}
            rowKey={(v) => v.id}
            empty={<EmptyState icon={History} title="No ER visits yet" />}
            columns={[
              { key: "no", header: "ER no.", cell: (v) => <Link className="font-mono font-medium text-(--accent-text)" href={`/emergency/${v.id}`}>{v.number}</Link> },
              { key: "name", header: "Patient", cell: (v) => `${v.name}${v.mrn ? ` · ${v.mrn}` : ""}` },
              { key: "arr", header: "Arrived", cell: (v) => formatDateTime(v.arrivedAt, ctx.timezone) },
              { key: "lvl", header: "Level", cell: (v) => v.triageLevel ?? "—" },
              { key: "st", header: "Status", cell: (v) => <StatusBadge tone={ER_OPEN_STATUSES.includes(v.status) ? "info" : "neutral"}>{ER_STATUS_LABELS[v.status] ?? v.status}</StatusBadge> },
              { key: "disp", header: "Disposition", hideOnMobile: true, cell: (v) => labelOf(DISPOSITIONS, v.disposition) },
              { key: "flags", header: "", hideOnMobile: true, cell: (v) => <span className="flex gap-1">{v.isMlc && <StatusBadge tone="accent">MLC</StatusBadge>}{v.massCasualtyTag && <StatusBadge tone="danger">{v.massCasualtyTag}</StatusBadge>}</span> },
            ]}
          />
        </Panel>
      ) : (
        <Panel flush title="Emergency codes">
          <DataTable
            rows={data.codes}
            rowKey={(c) => c.id}
            empty={<EmptyState icon={History} title="No codes raised" />}
            columns={[
              { key: "at", header: "Raised", cell: (c) => <Link className="text-(--accent-text)" href={`/emergency/codes/${c.id}`}>{formatDateTime(c.raisedAt, ctx.timezone)}</Link> },
              { key: "code", header: "Code", cell: (c) => c.codeName },
              { key: "loc", header: "Location", cell: (c) => c.location },
              { key: "st", header: "Status", cell: (c) => <StatusBadge tone={c.status === "raised" ? "danger" : c.status === "acknowledged" ? "warning" : "neutral"}>{c.status.replace("_", " ")}</StatusBadge> },
              { key: "closed", header: "Closed", hideOnMobile: true, cell: (c) => (c.closedAt ? formatDateTime(c.closedAt, ctx.timezone) : "—") },
            ]}
          />
        </Panel>
      )}
    </PageShell>
  );
}
