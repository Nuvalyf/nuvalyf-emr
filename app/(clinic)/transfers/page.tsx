import Link from "next/link";
import { ArrowRightLeft } from "lucide-react";
import { EmptyState, PageHeader, PageShell, Panel } from "@/components/app/page";
import { DataTable } from "@/components/app/data-table";
import { StatusBadge } from "@/components/app/status-badge";
import { TRANSFER_TONE } from "./tone";
import { TabNav } from "@/components/app/tabs";
import { ConfirmAction } from "@/components/app/dialogs";
import { AutoRefresh } from "@/components/app/auto-refresh";
import { can, requireClinic } from "@/lib/auth/clinic-session";
import { withClinic } from "@/lib/db";
import { formatDateTime, formatRelative } from "@/lib/format";
import { heldBeds, listTransfers } from "@/features/hospital/ward.service";
import { releaseHeldBedAction } from "@/features/hospital/ward.actions";
import { PRIORITIES, TRANSFER_REASONS, TRANSFER_STATUS_LABELS, TRANSFER_TYPES, labelOf, wardTypeOf } from "@/features/hospital/lists";

export const metadata = { title: "Transfers" };

const VIEWS = {
  open: ["requested", "bed_reserved", "ready_to_move", "in_transit", "sent_out"],
  done: ["completed", "rejected", "cancelled"],
} as const;

export default async function TransfersPage({ searchParams }: { searchParams: Promise<{ show?: string }> }) {
  const ctx = await requireClinic({ permission: "inpatient:read", module: "hms_transfers" });
  const { show } = await searchParams;
  const tab = show === "done" ? "done" : show === "held" ? "held" : "open";
  const data = await withClinic({ clinicId: ctx.clinicId, userId: ctx.userId }, async (tx) => ({
    rows: tab === "held" ? [] : await listTransfers(tx, [...VIEWS[tab]]),
    held: tab === "held" ? await heldBeds(tx) : [],
  }));
  return (
    <PageShell width="wide">
      <AutoRefresh seconds={30} />
      <PageHeader icon={ArrowRightLeft} eyebrow="Hospital" title="Transfers" description="Bed moves from the doctor's order to the receiving nurse's acceptance. Temporary moves (OT, scan, dialysis) keep the bed." />
      <TabNav
        label="Transfer views"
        active={tab}
        tabs={[
          { key: "open", label: "In progress", href: "/transfers" },
          { key: "done", label: "Finished", href: "/transfers?show=done" },
          { key: "held", label: "Held ward beds", href: "/transfers?show=held" },
        ]}
      />
      {tab === "held" ? (
        <Panel flush title="Ward beds held for ICU patients" description="Release a bed when the patient will not come back to it.">
          <DataTable
            rows={data.held}
            rowKey={(t) => t.id}
            empty={<EmptyState icon={ArrowRightLeft} title="No held beds" />}
            columns={[
              { key: "bed", header: "Held bed", cell: (t) => <span className="font-medium">{t.fromBed}</span> },
              { key: "p", header: "Patient", cell: (t) => `${t.name} · ${t.number} · now in ${t.toBed ?? "—"}` },
              { key: "at", header: "Since", cell: (t) => (t.completedAt ? formatDateTime(t.completedAt, ctx.timezone) : "—") },
              { key: "x", header: "", align: "right", cell: (t) => (can(ctx, "bed:manage") ? <ConfirmAction action={releaseHeldBedAction} input={{ id: t.id }} trigger="Release bed" title="Release held bed" description={`Bed ${t.fromBed} goes for cleaning.`} variant="ghost" /> : null) },
            ]}
          />
        </Panel>
      ) : (
        <Panel flush>
          <DataTable
            rows={data.rows}
            rowKey={(t) => t.id}
            empty={<EmptyState icon={ArrowRightLeft} title={tab === "open" ? "No transfers in progress" : "No finished transfers"} />}
            columns={[
              {
                key: "p",
                header: "Patient",
                cell: (t) => (
                  <Link href={`/transfers/${t.id}`} className="block">
                    <span className="font-medium text-(--accent-solid) hover:underline">{t.name}</span>
                    <span className="block text-xs text-zinc-500">
                      {t.mrn} · {t.number}
                    </span>
                  </Link>
                ),
              },
              { key: "type", header: "Transfer", cell: (t) => <span>{labelOf(TRANSFER_TYPES, t.transferType)}<span className="block text-xs text-zinc-500">{labelOf(TRANSFER_REASONS, t.reason)}</span></span> },
              { key: "move", header: "Move", cell: (t) => `${t.fromBed ?? "—"} → ${t.toBed ?? (t.destination as { place?: string } | null)?.place ?? (t.wardType ? wardTypeOf(t.wardType)?.label : "—")}` },
              { key: "pr", header: "Priority", hideOnMobile: true, cell: (t) => <StatusBadge tone={t.priority === "immediate" ? "danger" : t.priority === "urgent" ? "warning" : "neutral"}>{labelOf(PRIORITIES, t.priority)}</StatusBadge> },
              { key: "at", header: "Requested", hideOnMobile: true, cell: (t) => formatRelative(t.requestedAt) },
              { key: "st", header: "Status", cell: (t) => <StatusBadge tone={TRANSFER_TONE[t.status] ?? "neutral"}>{TRANSFER_STATUS_LABELS[t.status]}</StatusBadge> },
            ]}
          />
        </Panel>
      )}
    </PageShell>
  );
}
