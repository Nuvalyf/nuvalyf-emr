import Link from "next/link";
import { AlertTriangle, UserCog, Users } from "lucide-react";
import { EmptyState, PageHeader, PageShell, Panel, StatCard } from "@/components/app/page";
import { AutoRefresh } from "@/components/app/auto-refresh";
import { DataTable } from "@/components/app/data-table";
import { StatusBadge } from "@/components/app/status-badge";
import { requireClinic } from "@/lib/auth/clinic-session";
import { withClinic } from "@/lib/db";
import { listStaff } from "@/features/staff/staff.service";
import { roleOffered } from "@/lib/access/roles";
import { listRoles } from "@/features/staff/roles.service";
import { getSeatUsage } from "@/features/staff/seats.service";
import { fullReason, isFull, isOver, seatText } from "@/lib/access/seats";
import { formatRelative } from "@/lib/format";
import { emailEnabled } from "@/lib/email/config";
import { CreateStaffDialog } from "./StaffDialogs";

export const metadata = { title: "Staff" };

export default async function StaffPage() {
  const ctx = await requireClinic({ permission: "staff:manage" });
  const [staff, roles, seats] = await withClinic({ clinicId: ctx.clinicId, userId: ctx.userId }, (tx) =>
    Promise.all([listStaff(tx), listRoles(tx), getSeatUsage(tx)]),
  );
  const limited = seats.filter((s) => s.limit !== null && roleOffered(s.key, ctx.modules));
  const fullText = (key: string) => fullReason(seats.find((s) => s.key === key));

  const active = staff.filter((s) => s.status === "active").length;
  const doctorsWithoutReg = staff.filter(
    (s) => s.status === "active" && s.roles.some((r) => r.key === "doctor") && !s.registrationNumber,
  ).length;

  return (
    <PageShell>
      <AutoRefresh seconds={20} />
      <PageHeader
        icon={UserCog}
        eyebrow="Administration"
        title="Staff"
        description="Everyone who signs in to this clinic, and the roles that decide what they can do."
        actions={
          <CreateStaffDialog
            clinicCode={ctx.clinicCode}
            roleOptions={roles.filter((r) => roleOffered(r.key, ctx.modules)).map((r) => ({ key: r.key, name: r.name, description: r.description, full: fullText(r.key) }))}
          />
        }
      />

      {limited.length > 0 && (
        <Panel title="Accounts on your plan" description="Active accounts per role against what your plan allows. Disabling an account frees its place. To add more, contact NuvaLyf.">
          <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
            {limited.map((s) => (
              <li
                key={s.key}
                className={
                  isOver(s)
                    ? "flex items-center justify-between rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm dark:border-red-900 dark:bg-red-950/40"
                    : "flex items-center justify-between rounded-xl border border-zinc-200 px-4 py-3 text-sm dark:border-zinc-800"
                }
              >
                <span className="font-medium text-zinc-900 dark:text-zinc-100">{s.name}</span>
                <span className="flex items-center gap-2">
                  <span className="tabular-nums text-zinc-700 dark:text-zinc-300">{seatText(s)}</span>
                  {isOver(s) ? <StatusBadge tone="danger">Over limit</StatusBadge> : isFull(s) ? <StatusBadge tone="warning">Full</StatusBadge> : null}
                </span>
              </li>
            ))}
          </ul>
        </Panel>
      )}

      <div className="grid gap-5 sm:grid-cols-3">
        <StatCard label="Active accounts" value={active} icon={Users} hint={`${staff.length - active} disabled`} />
        <StatCard
          label="Awaiting first sign-in"
          value={staff.filter((s) => s.mustChangePassword && s.status === "active").length}
          icon={UserCog}
        />
        <StatCard label="Doctors without registration no." value={doctorsWithoutReg} icon={AlertTriangle} hint="They cannot sign prescriptions" />
      </div>

      <Panel flush title="All staff">
        <DataTable
          rows={staff}
          rowKey={(s) => s.id}
          empty={<EmptyState icon={Users} title="No staff yet" />}
          columns={[
            {
              key: "name",
              header: "Name",
              cell: (s) => (
                <Link href={`/settings/users/${s.id}`} className="group block">
                  <span className="font-semibold text-zinc-900 group-hover:underline dark:text-zinc-100">
                    {[s.title, s.firstName, s.lastName].filter(Boolean).join(" ")}
                    {s.id === ctx.userId && <span className="ml-1 text-xs font-normal text-zinc-500">(you)</span>}
                  </span>
                  <span className="block text-xs text-zinc-500">{s.email}</span>
                </Link>
              ),
            },
            {
              key: "roles",
              header: "Roles",
              cell: (s) => (
                <div className="flex flex-wrap gap-1">
                  {s.roles.map((r) => (
                    <StatusBadge key={r.key} tone="accent">
                      {r.name}
                    </StatusBadge>
                  ))}
                  {s.roles.some((r) => r.key === "doctor") && !s.registrationNumber && (
                    <StatusBadge tone="warning">No reg. no.</StatusBadge>
                  )}
                </div>
              ),
            },
            {
              key: "status",
              header: "Status",
              cell: (s) =>
                s.status !== "active" ? (
                  <StatusBadge tone="neutral">Disabled</StatusBadge>
                ) : s.mustChangePassword ? (
                  <StatusBadge tone="info">Pending sign-in</StatusBadge>
                ) : emailEnabled() && !s.emailVerified ? (
                  <StatusBadge tone="warning">Email not confirmed</StatusBadge>
                ) : (
                  <StatusBadge tone="success">Active</StatusBadge>
                ),
            },
            { key: "login", header: "Last sign-in", hideOnMobile: true, cell: (s) => formatRelative(s.lastLoginAt) },
          ]}
        />
      </Panel>
    </PageShell>
  );
}
