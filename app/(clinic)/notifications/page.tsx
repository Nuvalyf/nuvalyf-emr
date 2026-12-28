import Link from "next/link";
import { Bell } from "lucide-react";
import { EmptyState, PageHeader, PageShell, Panel } from "@/components/app/page";
import { StatusBadge } from "@/components/app/status-badge";
import { ConfirmAction } from "@/components/app/dialogs";
import { AutoRefresh } from "@/components/app/auto-refresh";
import { requireClinic } from "@/lib/auth/clinic-session";
import { withClinic } from "@/lib/db";
import { formatDateTime } from "@/lib/format";
import { myNotifications } from "@/features/hospital/common.service";
import { markNotificationsReadAction } from "@/features/hospital/housekeeping.actions";

export const metadata = { title: "Notifications" };

/** In-app notifications from the last 14 days: yours, and those for your role. */
export default async function NotificationsPage() {
  const ctx = await requireClinic({ module: "hospital" });
  const rows = await withClinic({ clinicId: ctx.clinicId, userId: ctx.userId }, (tx) => myNotifications(tx, ctx.userId, ctx.permissions, 200));
  const unread = rows.filter((n) => !n.read).length;
  return (
    <PageShell>
      <AutoRefresh seconds={30} />
      <PageHeader
        icon={Bell}
        eyebrow="Inbox"
        title="Notifications"
        description="Alerts for you and your role: new requests, beds to clean, approvals, queries and more. Texts never carry clinical detail; open the link to see it."
        actions={unread > 0 ? <ConfirmAction action={markNotificationsReadAction} input={{ all: true }} trigger="Mark all read" title="Mark all read?" description={`${unread} unread.`} /> : undefined}
      />
      <Panel flush>
        {rows.length === 0 ? (
          <EmptyState icon={Bell} title="No notifications" description="Nothing in the last 14 days." />
        ) : (
          <ul className="divide-y divide-zinc-100 dark:divide-zinc-800">
            {rows.map((n) => (
              <li key={n.id} className={`flex items-start gap-3 px-4 py-3 ${n.read ? "opacity-60" : ""}`}>
                <StatusBadge tone={n.priority === "critical" ? "danger" : n.priority === "high" ? "warning" : "neutral"}>{n.priority === "critical" ? "Critical" : n.priority === "high" ? "High" : "Info"}</StatusBadge>
                <div className="min-w-0 flex-1">
                  <p className={`text-sm ${n.read ? "" : "font-semibold"}`}>{n.href ? <Link href={n.href} className="hover:underline">{n.title}</Link> : n.title}</p>
                  {n.body && <p className="text-sm text-zinc-600 dark:text-zinc-400">{n.body}</p>}
                  <p className="text-xs text-zinc-500">{formatDateTime(n.createdAt, ctx.timezone)}{n.userId ? " · to you" : ""}</p>
                </div>
                {!n.read && <ConfirmAction action={markNotificationsReadAction} input={{ id: n.id }} trigger="Read" title="Mark as read?" description={n.title} variant="ghost" />}
              </li>
            ))}
          </ul>
        )}
      </Panel>
    </PageShell>
  );
}
