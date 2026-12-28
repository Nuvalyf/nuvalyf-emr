import { AppShell } from "@/components/app/app-shell";
import { EmergencyButton } from "@/components/frontdesk/emergency-button";
import { can, hasModule, requireClinic } from "@/lib/auth/clinic-session";
import { clinicNav } from "@/lib/navigation";
import { clinicSignOutAction } from "@/features/auth/auth.actions";
import { withClinic } from "@/lib/db";
import { unreadCount } from "@/features/hospital/common.service";
import { NotificationBell } from "@/components/hospital/notification-bell";

export default async function ClinicLayout({ children }: { children: React.ReactNode }) {
  const ctx = await requireClinic();
  const hospital = hasModule(ctx, "hospital");
  const unread = hospital ? await withClinic({ clinicId: ctx.clinicId, userId: ctx.userId }, (tx) => unreadCount(tx, ctx.userId, ctx.permissions)) : 0;

  return (
    <AppShell
      accent="clinic"
      title={ctx.clinicName}
      panelLabel={ctx.roleNames.join(" · ") || "Clinic panel"}
      nav={clinicNav(ctx)}
      user={{ name: ctx.displayName, subtitle: ctx.email }}
      signOut={clinicSignOutAction}
      headerSlot={
        <div className="flex items-center gap-2">
          {hospital && <NotificationBell count={unread} />}
          {can(ctx, "emergency:admit") ? <EmergencyButton /> : null}
        </div>
      }
    >
      {children}
    </AppShell>
  );
}
