import Link from "next/link";
import { forbidden } from "next/navigation";
import { CheckCircle2, ClipboardCheck } from "lucide-react";
import { EmptyState, PageHeader, PageShell, Panel } from "@/components/app/page";
import { DataTable } from "@/components/app/data-table";
import { StatusBadge } from "@/components/app/status-badge";
import { TabNav } from "@/components/app/tabs";
import { ConfirmAction } from "@/components/app/dialogs";
import { AutoRefresh } from "@/components/app/auto-refresh";
import { SpecDialog } from "@/components/hospital/spec-form";
import { can, requireClinic } from "@/lib/auth/clinic-session";
import { withClinic } from "@/lib/db";
import { formatDateTime } from "@/lib/format";
import { formatMoney } from "@/lib/money";
import { getClinicSettings } from "@/features/settings/settings.service";
import { canDecide, listApprovals, listDelegations } from "@/features/hospital/approvals.service";
import { listStaff } from "@/features/staff/staff.service";
import { addDelegationAction, decideApprovalAction, endDelegationAction } from "@/features/hospital/approvals.actions";
import { APPROVAL_KIND_LABELS } from "@/features/hospital/lists";
import { localNow } from "@/features/hospital/staff-options";
import { personName } from "@/features/hospital/common.service";

export const metadata = { title: "Approvals inbox" };

export default async function ApprovalsPage({ searchParams }: { searchParams: Promise<{ show?: string }> }) {
  const ctx = await requireClinic({ module: "hms_approvals" });
  const { show } = await searchParams;
  const tab = show === "decided" ? "decided" : show === "delegation" ? "delegation" : "pending";
  const boss = can(ctx, "approval:decide");
  const data = await withClinic({ clinicId: ctx.clinicId, userId: ctx.userId }, async (tx) => {
    const allowed = boss || (await canDecide(tx, ctx.userId, false, null));
    if (!allowed) return null;
    return {
      rows: tab === "delegation" ? [] : await listApprovals(tx, tab === "decided" ? "decided" : "pending"),
      delegations: tab === "delegation" ? await listDelegations(tx) : [],
      staff: tab === "delegation" && boss ? await listStaff(tx) : [],
      currency: (await getClinicSettings(tx, ctx.clinicId)).currency,
    };
  });
  if (!data) forbidden();
  const money = (x: string | null) => (x ? formatMoney(x, data.currency) : "—");

  return (
    <PageShell width="wide">
      <AutoRefresh seconds={60} />
      <PageHeader icon={ClipboardCheck} eyebrow="Administration" title="Approvals inbox" description="Discounts, refunds, bill reopening, bed rule mismatches and stock write-offs wait here. Requests expire; you cannot approve your own." />
      <TabNav
        label="Approvals"
        active={tab}
        tabs={[
          { key: "pending", label: "Waiting", href: "/approvals" },
          { key: "decided", label: "Decided", href: "/approvals?show=decided" },
          ...(boss ? [{ key: "delegation", label: "Delegation", href: "/approvals?show=delegation" }] : []),
        ]}
      />
      {tab !== "delegation" ? (
        <Panel flush title={tab === "pending" ? "Waiting for a decision" : "Decided"}>
          <DataTable
            rows={data.rows}
            rowKey={(a) => a.id}
            empty={<EmptyState icon={CheckCircle2} title={tab === "pending" ? "Nothing waiting" : "Nothing decided yet"} />}
            columns={[
              { key: "at", header: "Asked", cell: (a) => formatDateTime(a.requestedAt, ctx.timezone) },
              { key: "kind", header: "Type", cell: (a) => <StatusBadge tone="accent">{APPROVAL_KIND_LABELS[a.kind] ?? a.kind}</StatusBadge> },
              {
                key: "what",
                header: "Request",
                cell: (a) => {
                  const href = (a.payload as { href?: string | null }).href;
                  return (
                    <div>
                      <div className="font-medium">{href ? <Link className="text-(--accent-text)" href={href}>{a.title}</Link> : a.title}</div>
                      <div className="text-xs text-zinc-500">{a.reason}</div>
                    </div>
                  );
                },
              },
              { key: "amt", header: "Amount", align: "right", hideOnMobile: true, cell: (a) => money(a.amount) },
              { key: "by", header: "Asked by", hideOnMobile: true, cell: (a) => a.requestedByName },
              {
                key: "act",
                header: "",
                align: "right",
                cell: (a) =>
                  a.status === "pending" ? (
                    a.requestedBy === ctx.userId ? (
                      <span className="text-xs text-zinc-500">Your request</span>
                    ) : (
                      <span className="flex justify-end gap-1">
                        <ConfirmAction action={decideApprovalAction} input={{ id: a.id, decision: "approve" }} trigger="Approve" title="Approve?" description={`${a.title}: ${a.reason}`} variant="primary" successMessage="Approved" />
                        <SpecDialog label="Reject" variant="ghost" title="Reject" action={decideApprovalAction} hidden={{ id: a.id, decision: "reject" }} fields={[{ name: "note", label: "Reason", required: true }]} />
                      </span>
                    )
                  ) : (
                    <span className="text-xs">
                      <StatusBadge tone={a.status === "approved" ? "success" : a.status === "rejected" ? "danger" : "neutral"}>{a.status}</StatusBadge> {a.decisionNote}
                    </span>
                  ),
              },
            ]}
          />
        </Panel>
      ) : (
        <Panel
          flush
          title="Delegation"
          description="While you are away, let someone approve up to an amount."
          actions={
            <SpecDialog
              label="Delegate"
              title="Delegate approvals"
              action={addDelegationAction}
              fields={[
                { name: "delegateId", label: "To", type: "select", required: true, options: data.staff.filter((s) => s.status === "active" && s.id !== ctx.userId).map((s) => ({ value: s.id, label: personName(s) })) },
                { name: "amountLimit", label: "Up to (amount)", type: "money", required: true, half: true },
                { name: "validUntil", label: "Until", type: "datetime", required: true, defaultValue: localNow(ctx.timezone), half: true },
              ]}
            />
          }
        >
          <DataTable
            rows={data.delegations}
            rowKey={(d) => d.id}
            empty={<EmptyState icon={ClipboardCheck} title="No active delegation" />}
            columns={[
              { key: "to", header: "Delegate", cell: (d) => d.name },
              { key: "lim", header: "Up to", cell: (d) => money(d.amountLimit) },
              { key: "until", header: "Until", cell: (d) => formatDateTime(d.validUntil, ctx.timezone) },
              { key: "x", header: "", align: "right", cell: (d) => <ConfirmAction action={endDelegationAction} input={{ id: d.id }} trigger="End" title="End delegation?" description={`${d.name} can no longer approve.`} variant="ghost" /> },
            ]}
          />
        </Panel>
      )}
    </PageShell>
  );
}
