import Link from "next/link";
import { CalendarDays } from "lucide-react";
import { EmptyState, PageHeader, PageShell, Panel } from "@/components/app/page";
import { StatusBadge } from "@/components/app/status-badge";
import { formatDate } from "@/lib/format";
import { todayInTimeZone } from "@/lib/time";
import { requireClinic } from "@/lib/auth/clinic-session";
import { withClinic } from "@/lib/db";
import { bookedOn, listLeave } from "@/features/scheduling/booking.service";
import { getDoctorSchedule, listDoctors } from "@/features/scheduling/schedules.service";
import { listServices } from "@/features/scheduling/services.service";
import ScheduleEditor from "../../settings/schedules/[doctorId]/ScheduleEditor";
import { AddLeaveForm, RemoveLeaveButton } from "../../settings/schedules/[doctorId]/LeaveDays";

export const metadata = { title: "My schedule" };

/** A doctor's own weekly hours and leave days. The Clinic Admin can switch this off per role. */
export default async function MySchedulePage() {
  const ctx = await requireClinic({ permission: "schedule:own" });
  const doctorId = ctx.userId;
  const today = todayInTimeZone(ctx.timezone);

  const data = await withClinic({ clinicId: ctx.clinicId, userId: ctx.userId }, async (tx) => {
    const isDoctor = (await listDoctors(tx, { activeOnly: false })).some((d) => d.id === doctorId);
    if (!isDoctor) return null;
    const [schedule, services, leave] = await Promise.all([
      getDoctorSchedule(tx, doctorId),
      listServices(tx, { activeOnly: true }),
      listLeave(tx, doctorId, today),
    ]);
    const clashes = await Promise.all(leave.map((l) => bookedOn(tx, doctorId, l.date, ctx.timezone)));
    return { schedule, services, leave: leave.map((l, i) => ({ ...l, booked: clashes[i] })) };
  });

  return (
    <PageShell width="default">
      <PageHeader
        icon={CalendarDays}
        eyebrow="My account"
        title="My schedule"
        description={`Your working hours in clinic time (${ctx.timezone}). Patients can only be booked into these hours. Add several windows on a day for split shifts.`}
      />
      {!data ? (
        <Panel>
          <EmptyState
            icon={CalendarDays}
            title="No doctor profile"
            description="Only doctors have a booking schedule. Ask your Clinic Admin if you think this is wrong."
          />
        </Panel>
      ) : (
        <>
          <ScheduleEditor
            own
            doctorId={doctorId}
            initialWindows={data.schedule.windows}
            initialServiceIds={data.schedule.serviceIds}
            services={data.services.map((s) => ({ id: s.id, name: s.name, durationMinutes: s.durationMinutes }))}
          />
          <Panel title="Leave days" description="No slots are offered on these days. Patients already booked are not moved for you: ask the front desk to move them.">
            <div className="space-y-5">
              {data.leave.length > 0 && (
                <ul className="divide-y divide-zinc-100 rounded-2xl border border-zinc-200 dark:divide-zinc-800 dark:border-zinc-800">
                  {data.leave.map((l) => (
                    <li key={l.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 text-sm">
                      <span>
                        <span className="font-medium text-zinc-900 dark:text-zinc-100">{formatDate(l.date, "UTC")}</span>
                        <span className="text-zinc-500"> · {l.reason}</span>
                      </span>
                      <span className="flex items-center gap-2">
                        {l.booked > 0 && (
                          <Link href={`/appointments?date=${l.date}&doctor=${doctorId}`}>
                            <StatusBadge tone="warning">{l.booked} booked</StatusBadge>
                          </Link>
                        )}
                        <RemoveLeaveButton own id={l.id} date={l.date} />
                      </span>
                    </li>
                  ))}
                </ul>
              )}
              <AddLeaveForm own doctorId={doctorId} today={today} />
            </div>
          </Panel>
        </>
      )}
    </PageShell>
  );
}
