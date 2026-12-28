import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, ArrowRightLeft, BedDouble, Clock } from "lucide-react";
import { DetailList, EmptyState, PageHeader, PageShell, Panel } from "@/components/app/page";
import { DataTable } from "@/components/app/data-table";
import { StatusBadge } from "@/components/app/status-badge";
import { ConfirmAction } from "@/components/app/dialogs";
import { ButtonLink } from "@/components/app/buttons";
import { SpecDialog } from "@/components/hospital/spec-form";
import { can, requireClinic } from "@/lib/auth/clinic-session";
import { withClinic } from "@/lib/db";
import { formatDateTime } from "@/lib/format";
import { formatMoney } from "@/lib/money";
import { todayInTimeZone } from "@/lib/time";
import { getClinicSettings } from "@/features/settings/settings.service";
import { timeline } from "@/features/hospital/common.service";
import { getTransfer, transferBedOptions } from "@/features/hospital/ward.service";
import { acceptTransferAction, markReturnedAction, reserveTransferBedAction, sendOutAction, startTransferAction, stopTransferAction, transferHandoverAction } from "@/features/hospital/ward.actions";
import { ESCORTS, PRIORITIES, TRANSFER_EQUIPMENT, TRANSFER_REASONS, TRANSFER_STATUS_LABELS, TRANSFER_TYPES, labelOf, wardTypeOf } from "@/features/hospital/lists";
import { TRANSFER_TONE } from "../tone";

export const metadata = { title: "Transfer" };

const LEAVES = ["inter_branch", "external"];

export default async function TransferPage({ params }: { params: Promise<{ id: string }> }) {
  const ctx = await requireClinic({ permission: "inpatient:read", module: "hms_transfers" });
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const today = todayInTimeZone(ctx.timezone);
  const bedManager = can(ctx, "bed:manage");
  const data = await withClinic({ clinicId: ctx.clinicId, userId: ctx.userId }, async (tx) => {
    const t = await getTransfer(tx, id);
    if (!t) return null;
    const needsBed = !LEAVES.includes(t.transferType) && t.transferType !== "temporary";
    return {
      t,
      needsBed,
      beds: t.status === "requested" && needsBed && bedManager ? await transferBedOptions(tx, ctx.clinicId, id, today) : [],
      events: await timeline(tx, { subjectId: id }),
      currency: (await getClinicSettings(tx, ctx.clinicId)).currency,
    };
  });
  if (!data) notFound();
  const { t, needsBed } = data;
  const nurse = can(ctx, "nursing:care");
  const money = (v: string) => formatMoney(v, data.currency);
  const handover = (t.handover ?? null) as { condition?: string; lines?: string; medicines?: string; pending?: string; at?: string } | null;
  const escort = (t.escort ?? null) as { escorts?: string[]; equipment?: string[] } | null;
  const dest = (t.destination ?? null) as { place?: string; ambulance?: string; summary?: string } | null;
  const canStop = ["requested", "bed_reserved", "ready_to_move"].includes(t.status);

  const actions: React.ReactNode[] = [];
  if (nurse && (t.status === "bed_reserved" || (t.status === "requested" && LEAVES.includes(t.transferType))))
    actions.push(
      <SpecDialog
        key="ho"
        label="Complete handover"
        variant="primary"
        title="Transfer handover"
        description="What the receiving team needs: condition, lines, medicines and pending tasks."
        action={transferHandoverAction}
        hidden={{ id }}
        wide
        fields={[
          { name: "condition", label: "Condition", required: true, placeholder: "Stable, on 2 L oxygen" },
          { name: "lines", label: "Lines and tubes", placeholder: "IV cannula left hand (day 2), urinary catheter" },
          { name: "medicines", label: "Medicines", type: "textarea", placeholder: "Infusions running, last doses given" },
          { name: "pending", label: "Pending tasks", type: "textarea", placeholder: "CT report awaited; 6 pm antibiotic" },
        ]}
        successMessage="Ready to move"
      />,
    );
  if (nurse && t.status === "requested" && t.transferType === "temporary") actions.push(<ConfirmAction key="out" action={sendOutAction} input={{ id }} trigger="Send out" title="Send out" description={`The patient goes to ${dest?.place ?? ""}. The bed stays occupied.`} />);
  if (nurse && t.status === "sent_out") actions.push(<SpecDialog key="ret" label="Mark returned" variant="primary" title="Back on the ward" action={markReturnedAction} hidden={{ id }} fields={[{ name: "note", label: "Note", placeholder: "Procedure done, stable" }]} successMessage="Returned" />);
  if (nurse && t.status === "ready_to_move")
    actions.push(
      <SpecDialog
        key="start"
        label="Start transfer"
        variant="primary"
        title="Start transfer"
        action={startTransferAction}
        hidden={{ id }}
        fields={[
          { name: "escorts", label: "Escort", type: "checks", options: ESCORTS, required: true },
          { name: "equipment", label: "Equipment", type: "checks", options: TRANSFER_EQUIPMENT },
        ]}
        successMessage="In transit"
      />,
    );
  if (nurse && t.status === "in_transit")
    actions.push(
      <SpecDialog
        key="acc"
        label={LEAVES.includes(t.transferType) ? "Handed over (patient left)" : "Accept patient"}
        variant="primary"
        title={LEAVES.includes(t.transferType) ? "Patient handed over" : "Accept patient"}
        description={LEAVES.includes(t.transferType) ? "The stay closes as transferred and the bed goes for cleaning." : "Scan the wristband. The new bed becomes occupied, the old bed goes for cleaning and charges split now."}
        action={acceptTransferAction}
        hidden={{ id }}
        fields={[
          { name: "scannedMrn", label: "Wristband scan", placeholder: "Scan or type the record number" },
          { name: "manualReason", label: "Or: reason for checking by hand", placeholder: "Scanner not working" },
          { name: "note", label: "Note" },
        ]}
        successMessage="Transfer completed"
      />,
    );
  if (canStop && bedManager && ["requested", "bed_reserved"].includes(t.status)) actions.push(<SpecDialog key="rej" label="Reject" variant="ghost" title="Reject transfer" action={stopTransferAction} hidden={{ id, to: "rejected" }} fields={[{ name: "reason", label: "Reason", required: true }]} danger />);
  if (canStop && (can(ctx, "order:write") || bedManager)) actions.push(<SpecDialog key="can" label="Cancel" variant="ghost" title="Cancel transfer" action={stopTransferAction} hidden={{ id, to: "cancelled" }} fields={[{ name: "reason", label: "Reason", required: true }]} danger />);

  return (
    <PageShell width="wide">
      <Link href="/transfers" className="inline-flex items-center gap-1.5 text-sm text-zinc-500 hover:text-zinc-900 dark:hover:text-white">
        <ArrowLeft className="h-4 w-4" /> Transfers
      </Link>
      <PageHeader
        icon={ArrowRightLeft}
        eyebrow={<span className="font-mono normal-case tracking-normal">{t.number} · {t.mrn}</span>}
        title={`${t.name}: ${labelOf(TRANSFER_TYPES, t.transferType)}`}
        description={`${t.fromBed ?? "—"} → ${t.toBed ?? dest?.place ?? (t.wardType ? wardTypeOf(t.wardType)?.label : "bed to be chosen")} · ${labelOf(TRANSFER_REASONS, t.reason)} · ${labelOf(PRIORITIES, t.priority)}`}
        actions={
          <>
            <StatusBadge tone={TRANSFER_TONE[t.status] ?? "neutral"}>{TRANSFER_STATUS_LABELS[t.status]}</StatusBadge>
            <ButtonLink href={`/inpatient/${t.admissionId}`} variant="secondary">
              Chart
            </ButtonLink>
            {actions}
          </>
        }
      />

      <div className="grid gap-6 lg:grid-cols-[1fr_22rem]">
        <div className="min-w-0 space-y-6">
          {t.status === "requested" && needsBed && bedManager && (
            <Panel flush title="Choose the new bed" description="Vacant beds. A different rate needs the patient's consent; a step-up to ICU can hold the ward bed.">
              <DataTable
                rows={data.beds}
                rowKey={(b) => b.id}
                empty={<EmptyState icon={BedDouble} title="No vacant bed" description="Reject the transfer, or wait for a bed to be cleaned." />}
                columns={[
                  { key: "bed", header: "Bed", cell: (b) => <span><span className="font-medium">{b.code}</span><span className="block text-xs text-zinc-500">{b.ward}{b.room ? ` · ${b.room}` : ""}</span></span> },
                  { key: "cat", header: "Category", cell: (b) => `${b.category} · ${money(b.dailyRate)}` },
                  { key: "fit", header: "Fit", cell: (b) => (b.mismatches.length ? <span className="text-xs text-amber-700 dark:text-amber-400">{b.mismatches.map((m) => m.text).join("; ")}</span> : <StatusBadge tone="success">Suits</StatusBadge>) },
                  {
                    key: "x",
                    header: "",
                    align: "right",
                    cell: (b) => (
                      <SpecDialog
                        label="Reserve"
                        variant="secondary"
                        title={`Reserve bed ${b.code}`}
                        description={b.rateChange ? `Rate changes from ${money(b.currentRate ?? "0")} to ${money(b.dailyRate)} a day.` : undefined}
                        action={reserveTransferBedAction}
                        hidden={{ id, bedId: b.id }}
                        fields={[
                          ...(b.rateChange ? [{ name: "tierConsent", label: "Rate consent", type: "checkbox" as const, placeholder: "Patient or attendant agreed to the new rate" }] : []),
                          ...(t.transferType === "step_up" ? [{ name: "holdOldBed", label: "Hold ward bed", type: "checkbox" as const, placeholder: "Keep the ward bed for the patient's return (hold charge as per tariff)" }] : []),
                        ]}
                        successMessage="Bed reserved"
                      />
                    ),
                  },
                ]}
              />
            </Panel>
          )}
          <Panel title="Details">
            <DetailList
              items={[
                { label: "Requested", value: formatDateTime(t.requestedAt, ctx.timezone) },
                { label: "Note", value: t.note ?? "—" },
                ...(dest ? [{ label: "Destination", value: [dest.place, dest.ambulance && `ambulance ${dest.ambulance}`].filter(Boolean).join(" · ") }, { label: "Referral summary", value: <span className="whitespace-pre-wrap">{dest.summary ?? "—"}</span> }] : []),
                { label: "Hold ward bed", value: t.holdOldBed ? "Yes" : "No" },
                { label: "Rate consent", value: t.tierConsentAt ? formatDateTime(t.tierConsentAt, ctx.timezone) : "—" },
                { label: "Handover", value: handover ? <span className="whitespace-pre-wrap">{[`Condition: ${handover.condition}`, handover.lines && `Lines: ${handover.lines}`, handover.medicines && `Medicines: ${handover.medicines}`, handover.pending && `Pending: ${handover.pending}`].filter(Boolean).join("\n")}</span> : "—" },
                { label: "Escort", value: escort ? [...(escort.escorts ?? []), ...(escort.equipment ?? [])].join(", ") : "—" },
                { label: "Moved", value: t.movedAt ? formatDateTime(t.movedAt, ctx.timezone) : "—" },
                { label: "Completed", value: t.completedAt ? formatDateTime(t.completedAt, ctx.timezone) : "—" },
                ...(t.statusReason ? [{ label: "Reason", value: t.statusReason }] : []),
              ]}
            />
          </Panel>
        </div>
        <Panel title="Timeline">
          {data.events.length === 0 ? (
            <EmptyState icon={Clock} title="Nothing yet" />
          ) : (
            <ol className="space-y-3">
              {data.events.map((e) => (
                <li key={e.id} className="text-sm">
                  <span className="block text-xs text-zinc-500">{formatDateTime(e.at, ctx.timezone)}{e.actorName ? ` · ${e.actorName}` : ""}</span>
                  {e.text}
                </li>
              ))}
            </ol>
          )}
        </Panel>
      </div>
    </PageShell>
  );
}
