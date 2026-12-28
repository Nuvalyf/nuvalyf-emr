import Link from "next/link";
import { notFound } from "next/navigation";
import { AlertOctagon, ArrowLeft } from "lucide-react";
import { DetailList, PageHeader, PageShell, Panel } from "@/components/app/page";
import { StatusBadge } from "@/components/app/status-badge";
import { ConfirmAction } from "@/components/app/dialogs";
import { AutoRefresh } from "@/components/app/auto-refresh";
import { SpecDialog } from "@/components/hospital/spec-form";
import { can, requireClinic } from "@/lib/auth/clinic-session";
import { withClinic } from "@/lib/db";
import { formatDateTime } from "@/lib/format";
import { getCode } from "@/features/hospital/er.service";
import { closeCodeAction, respondCodeAction } from "@/features/hospital/er.actions";

export const metadata = { title: "Emergency code" };

type Response = { userId: string; name: string; state: string; at: string };

export default async function CodePage({ params }: { params: Promise<{ id: string }> }) {
  const ctx = await requireClinic({ module: "hms_emergency" });
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const ev = await withClinic({ clinicId: ctx.clinicId, userId: ctx.userId }, (tx) => getCode(tx, id));
  if (!ev) notFound();
  const open = ev.status === "raised" || ev.status === "acknowledged";
  const responses = (ev.responses as Response[]) ?? [];
  const mine = responses.find((r) => r.userId === ctx.userId);

  return (
    <PageShell width="narrow">
      {open && <AutoRefresh seconds={15} />}
      <Link href="/emergency" className="inline-flex items-center gap-1 text-sm text-zinc-500 hover:text-zinc-800">
        <ArrowLeft className="h-4 w-4" /> ER board
      </Link>
      <PageHeader
        icon={AlertOctagon}
        eyebrow="Emergency code"
        title={ev.codeName}
        description={`${ev.location} · raised ${formatDateTime(ev.raisedAt, ctx.timezone)}`}
        actions={
          <StatusBadge tone={ev.status === "raised" ? "danger" : ev.status === "acknowledged" ? "warning" : "neutral"}>
            {ev.status === "raised" ? "Waiting for responders" : ev.status === "acknowledged" ? "Responding" : ev.status === "false_alarm" ? "False alarm" : "Closed"}
          </StatusBadge>
        }
      />
      {open && (
        <Panel title="Respond">
          <div className="flex flex-wrap gap-2">
            <ConfirmAction action={respondCodeAction} input={{ id, state: "acknowledged" }} trigger="Acknowledge" title="Acknowledge the code" description="The team sees you have seen it." variant={mine ? "secondary" : "primary"} />
            <ConfirmAction action={respondCodeAction} input={{ id, state: "on_the_way" }} trigger="On the way" title="On the way" description="The team sees you are coming." />
            {can(ctx, "er:read") && (
              <>
                <SpecDialog label="Close code" variant="primary" title="Close the code" action={closeCodeAction} hidden={{ id }} fields={[{ name: "actions", label: "Actions taken", type: "textarea" }]} />
                <SpecDialog label="False alarm" variant="danger-outline" title="Close as false alarm" action={closeCodeAction} hidden={{ id, falseAlarm: "on" }} fields={[{ name: "reason", label: "Reason", required: true }]} />
              </>
            )}
          </div>
        </Panel>
      )}
      <Panel title="Responders">
        {responses.length === 0 ? (
          <p className="text-sm text-zinc-500">No one has responded yet. The next responder on the list is paged every 2 minutes.</p>
        ) : (
          <ul className="space-y-2 text-sm">
            {responses.map((r) => (
              <li key={r.userId} className="flex justify-between">
                <span className="font-medium">{r.name}</span>
                <span className="text-zinc-500">
                  {r.state.replace("_", " ")} · {formatDateTime(r.at, ctx.timezone)}
                </span>
              </li>
            ))}
          </ul>
        )}
      </Panel>
      {!open && (
        <Panel title="Outcome">
          <DetailList
            items={[
              { label: "Closed", value: ev.closedAt ? formatDateTime(ev.closedAt, ctx.timezone) : "—" },
              { label: "Reason", value: ev.closeReason ?? "—" },
              { label: "Actions taken", value: <span className="whitespace-pre-wrap">{ev.actions ?? "—"}</span> },
            ]}
          />
        </Panel>
      )}
      {ev.erVisitId && (
        <Link href={`/emergency/${ev.erVisitId}`} className="text-sm text-(--accent-text) underline">
          Open the patient&apos;s ER chart
        </Link>
      )}
    </PageShell>
  );
}
