import Link from "next/link";
import { ArrowRightLeft, ClipboardList, HeartPulse, Pill, UserCheck, Users } from "lucide-react";
import { EmptyState, PageHeader, PageShell, Panel, StatCard } from "@/components/app/page";
import { DataTable } from "@/components/app/data-table";
import { StatusBadge } from "@/components/app/status-badge";
import { TabNav } from "@/components/app/tabs";
import { ConfirmAction } from "@/components/app/dialogs";
import { AutoRefresh } from "@/components/app/auto-refresh";
import { ButtonLink } from "@/components/app/buttons";
import { SpecDialog } from "@/components/hospital/spec-form";
import { can, hasModule, requireClinic } from "@/lib/auth/clinic-session";
import { withClinic } from "@/lib/db";
import { formatDateTime, formatRelative } from "@/lib/format";
import { todayInTimeZone } from "@/lib/time";
import { dueDoses, escalateAlerts, notifyOverdueDoses } from "@/features/hospital/chart.service";
import { incomingPatients } from "@/features/hospital/requests.service";
import { handoversFor, listTransfers, myAdmissionIds, wardPatients } from "@/features/hospital/ward.service";
import { clinicalStaff } from "@/features/hospital/staff-options";
import { acceptPatientAction } from "@/features/hospital/requests.actions";
import { generateHandoverAction, receiveHandoverAction, releasePatientAction, signHandoverAction, startShiftAction } from "@/features/hospital/ward.actions";
import { TRANSFER_STATUS_LABELS, TRANSFER_TYPES, labelOf } from "@/features/hospital/lists";

export const metadata = { title: "Nursing" };

const TABS = [
  ["mine", "My patients"],
  ["ward", "All ward patients"],
  ["medicines", "Medicines due"],
  ["moves", "Arrivals & transfers"],
  ["handover", "Handover"],
] as const;

export default async function NursingPage({ searchParams }: { searchParams: Promise<{ tab?: string; ward?: string }> }) {
  const ctx = await requireClinic({ permission: "inpatient:read", module: "hms_nursing" });
  const { tab: raw, ward } = await searchParams;
  const tab = TABS.find(([k]) => k === raw)?.[0] ?? "mine";
  const nurse = can(ctx, "nursing:care");
  const today = todayInTimeZone(ctx.timezone);
  const data = await withClinic({ clinicId: ctx.clinicId, userId: ctx.userId }, async (tx) => {
    await escalateAlerts(tx, ctx.clinicId);
    await notifyOverdueDoses(tx, ctx.clinicId);
    const all = await wardPatients(tx, ctx.clinicId, today);
    const mine = await myAdmissionIds(tx, ctx.userId);
    const scope = mine.length ? mine : all.map((p) => p.admissionId);
    return {
      all,
      mine,
      doses: tab === "medicines" ? await dueDoses(tx, scope) : [],
      incoming: await incomingPatients(tx),
      moving: !hasModule(ctx, "hms_transfers") ? [] : (await listTransfers(tx, ["requested", "ready_to_move", "in_transit", "bed_reserved", "sent_out"])).filter((t) => t.status !== "requested" || ["temporary", "inter_branch", "external"].includes(t.transferType)),
      handovers: tab === "handover" ? await handoversFor(tx, ctx.userId) : [],
      nurses: tab === "handover" ? (await clinicalStaff(tx)).nurses.filter((n) => n.value !== ctx.userId) : [],
    };
  });
  const wards = [...new Set(data.all.map((p) => p.ward))].sort();
  const inWard = ward ? data.all.filter((p) => p.ward === ward) : data.all;
  const minePatients = data.all.filter((p) => data.mine.includes(p.admissionId));
  const list = tab === "mine" ? minePatients : inWard;
  const unassigned = inWard.filter((p) => !data.mine.includes(p.admissionId));
  const byId = new Map(data.all.map((p) => [p.admissionId, p]));
  const draft = data.handovers.find((h) => h.fromNurseId === ctx.userId && !h.signedAt);
  const incomingHandovers = data.handovers.filter((h) => h.toNurseId === ctx.userId && h.signedAt && !h.receivedAt);

  const startShift = nurse && unassigned.length > 0 && (
    <SpecDialog
      label={<><Users className="h-4 w-4" /> Start shift</>}
      variant={data.mine.length ? "secondary" : "primary"}
      title="Start shift: my patients"
      description="Tick the patients you are looking after this shift. Their due tasks show on My patients."
      action={startShiftAction}
      fields={[{ name: "admissionIds", label: "Patients", type: "checks", required: true, options: unassigned.map((p) => ({ value: p.admissionId, label: `${p.bedCode} · ${p.name}${p.nurses.length ? ` (with ${p.nurses.map((n) => n.name).join(", ")})` : ""}` })) }]}
      successMessage="Shift started"
    />
  );

  return (
    <PageShell width="wide">
      <AutoRefresh seconds={60} />
      <PageHeader icon={HeartPulse} eyebrow="Hospital" title="Nursing" description="Your patients and what is due: vitals, medicines, alerts, arrivals and transfers. Hand over at the end of the shift." actions={startShift || undefined} />
      <div className="grid gap-4 sm:grid-cols-4">
        <StatCard label="My patients" value={String(data.mine.length)} icon={Users} />
        <StatCard label="Vitals due" value={String(list.filter((p) => p.vitalsDue).length)} icon={HeartPulse} />
        <StatCard label="Medicines overdue" value={String(list.reduce((s, p) => s + p.dosesOverdue, 0))} icon={Pill} />
        <StatCard label="Open alerts" value={String(list.reduce((s, p) => s + p.openAlerts, 0))} icon={ClipboardList} />
      </div>
      <TabNav
        label="Nursing views"
        active={tab}
        tabs={TABS.map(([key, label]) => ({
          key,
          label,
          href: `/nursing?tab=${key}${ward ? `&ward=${encodeURIComponent(ward)}` : ""}`,
          badge:
            key === "moves" && data.incoming.length + data.moving.length > 0 ? <span className="ml-1 rounded-full bg-sky-100 px-1.5 text-xs text-sky-800">{data.incoming.length + data.moving.length}</span> : key === "handover" && incomingHandovers.length ? <span className="ml-1 rounded-full bg-amber-100 px-1.5 text-xs text-amber-800">{incomingHandovers.length}</span> : undefined,
        }))}
      />

      {(tab === "mine" || tab === "ward") && (
        <>
          {tab === "ward" && wards.length > 1 && (
            <div className="flex flex-wrap gap-2">
              <ButtonLink href="/nursing?tab=ward" variant={ward ? "ghost" : "secondary"} size="sm">All wards</ButtonLink>
              {wards.map((w) => (
                <ButtonLink key={w} href={`/nursing?tab=ward&ward=${encodeURIComponent(w)}`} variant={ward === w ? "secondary" : "ghost"} size="sm">
                  {w}
                </ButtonLink>
              ))}
            </div>
          )}
          <Panel flush>
            <DataTable
              rows={list}
              rowKey={(p) => p.admissionId}
              empty={<EmptyState icon={Users} title={tab === "mine" ? "No patients assigned to you" : "No patients on the ward"} description={tab === "mine" ? "Press Start shift and tick the patients you are looking after." : undefined} />}
              columns={[
                { key: "bed", header: "Bed", cell: (p) => <span><span className="font-semibold">{p.bedCode}</span><span className="block text-xs text-zinc-500">{p.ward}</span></span> },
                {
                  key: "p",
                  header: "Patient",
                  cell: (p) => (
                    <Link href={`/inpatient/${p.admissionId}`} className="block">
                      <span className="font-medium text-(--accent-solid) hover:underline">{p.name}</span>
                      <span className="block text-xs text-zinc-500">
                        {p.mrn} · {p.age ?? "?"} y · day {p.day}
                        {p.diagnosis ? ` · ${p.diagnosis}` : ""}
                      </span>
                    </Link>
                  ),
                },
                {
                  key: "flags",
                  header: "Flags",
                  hideOnMobile: true,
                  cell: (p) => (
                    <span className="flex flex-wrap gap-1">
                      {p.critical && <StatusBadge tone="danger">Critical</StatusBadge>}
                      {p.isolation && <StatusBadge tone="warning">{p.isolation}</StatusBadge>}
                      {p.fallRisk && <StatusBadge tone="warning">Fall risk</StatusBadge>}
                      {p.mlc && <StatusBadge tone="danger">MLC</StatusBadge>}
                      {p.stage === "awaiting_arrival" && <StatusBadge tone="info">Arriving</StatusBadge>}
                    </span>
                  ),
                },
                { key: "v", header: "Vitals", cell: (p) => (p.vitalsDue ? <Link href={`/inpatient/${p.admissionId}?tab=vitals`}><StatusBadge tone="warning">Due</StatusBadge></Link> : <span className="text-xs text-zinc-500">{p.lastVitals ? formatRelative(p.lastVitals) : "—"}</span>) },
                { key: "m", header: "Medicines", cell: (p) => (p.dosesDue ? <Link href={`/inpatient/${p.admissionId}?tab=mar`}><StatusBadge tone={p.dosesOverdue ? "danger" : "warning"}>{`${p.dosesDue} due${p.dosesOverdue ? `, ${p.dosesOverdue} overdue` : ""}`}</StatusBadge></Link> : "—") },
                { key: "a", header: "Alerts", cell: (p) => (p.openAlerts ? <Link href={`/inpatient/${p.admissionId}`}><StatusBadge tone="danger">{String(p.openAlerts)}</StatusBadge></Link> : "—") },
                { key: "n", header: "Nurse", hideOnMobile: true, cell: (p) => p.nurses.map((n) => n.name).join(", ") || <span className="text-zinc-400">Unassigned</span> },
                { key: "x", header: "", align: "right", cell: (p) => (tab === "mine" && nurse ? <ConfirmAction action={releasePatientAction} input={{ admissionId: p.admissionId }} trigger="Release" title="Stop caring for this patient" description="Use handover at the end of the shift; release only when another nurse takes the patient now." variant="ghost" /> : null) },
              ]}
            />
          </Panel>
        </>
      )}

      {tab === "medicines" && (
        <Panel flush title="Medicines due in the next hour or overdue" description={data.mine.length ? "For your patients." : "For every patient on the ward (no patients assigned to you yet)."}>
          <DataTable
            rows={data.doses}
            rowKey={(d) => d.id}
            empty={<EmptyState icon={Pill} title="Nothing due" />}
            columns={[
              { key: "at", header: "Due", cell: (d) => formatDateTime(d.dueAt, ctx.timezone) },
              { key: "p", header: "Patient", cell: (d) => { const p = d.admissionId ? byId.get(d.admissionId) : null; return p ? `${p.bedCode} · ${p.name}` : "—"; } },
              { key: "i", header: "Medicine", cell: (d) => <span>{d.item} {d.dose ?? ""} {d.route ?? ""}{d.highAlert && <StatusBadge tone="danger">High alert</StatusBadge>}</span> },
              { key: "s", header: "", cell: (d) => <StatusBadge tone={d.state === "overdue" ? "danger" : "warning"}>{d.state}</StatusBadge> },
              { key: "x", header: "", align: "right", cell: (d) => (d.admissionId ? <ButtonLink href={`/inpatient/${d.admissionId}?tab=mar`} variant="secondary" size="sm">Give</ButtonLink> : null) },
            ]}
          />
        </Panel>
      )}

      {tab === "moves" && (
        <>
          <Panel title="Arriving on the ward" description="Admitted patients on their way. Check the wristband and receive them.">
            {data.incoming.length === 0 ? (
              <p className="text-sm text-zinc-500">No one is arriving.</p>
            ) : (
              <ul className="divide-y divide-zinc-100 dark:divide-zinc-800">
                {data.incoming.map((p) => (
                  <li key={p.admissionId} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                    <span className="text-sm">
                      <Link href={`/inpatient/${p.admissionId}`} className="font-medium text-(--accent-solid) hover:underline">{p.name}</Link> · {p.mrn} · bed {p.bedCode ?? "—"} · admitted {formatRelative(p.admittedAt)}
                      {p.critical && <StatusBadge tone="danger">Critical</StatusBadge>}
                    </span>
                    {nurse && (
                      <SpecDialog
                        label={<><UserCheck className="h-4 w-4" /> Receive</>}
                        variant="primary"
                        title={`Receive ${p.name} on the ward`}
                        action={acceptPatientAction}
                        hidden={{ admissionId: p.admissionId }}
                        fields={[
                          { name: "handoverFrom", label: "Handed over by", half: true },
                          { name: "belongings", label: "Belongings", type: "textarea" },
                          { name: "lines", label: "Lines, tubes and drains", type: "textarea" },
                          { name: "fallRisk", label: "Fall risk", type: "checkbox", placeholder: "Fall risk" },
                          { name: "pressureRisk", label: "Pressure risk", type: "checkbox", placeholder: "Pressure-sore risk" },
                          ...(p.isolation ? [{ name: "isolationConfirmed", label: "Isolation", type: "checkbox" as const, placeholder: "Isolation precautions are in place" }] : []),
                          { name: "note", label: "Note", type: "textarea" },
                        ]}
                        successMessage="Patient received"
                      />
                    )}
                  </li>
                ))}
              </ul>
            )}
          </Panel>
          {hasModule(ctx, "hms_transfers") && <Panel flush title="Transfers to act on" description="Hand over, start the move, accept the patient, or mark a patient back from OT or scan.">
            <DataTable
              rows={data.moving}
              rowKey={(t) => t.id}
              empty={<EmptyState icon={ArrowRightLeft} title="No transfers waiting" />}
              columns={[
                { key: "p", header: "Patient", cell: (t) => <Link href={`/transfers/${t.id}`} className="font-medium text-(--accent-solid) hover:underline">{t.name}</Link> },
                { key: "t", header: "Transfer", cell: (t) => labelOf(TRANSFER_TYPES, t.transferType) },
                { key: "m", header: "Move", cell: (t) => `${t.fromBed ?? "—"} → ${t.toBed ?? (t.destination as { place?: string } | null)?.place ?? "—"}` },
                { key: "s", header: "Status", cell: (t) => <StatusBadge tone={t.status === "in_transit" ? "accent" : "info"}>{TRANSFER_STATUS_LABELS[t.status]}</StatusBadge> },
                { key: "x", header: "", align: "right", cell: (t) => <ButtonLink href={`/transfers/${t.id}`} variant="secondary" size="sm">Open</ButtonLink> },
              ]}
            />
          </Panel>}
        </>
      )}

      {tab === "handover" && (
        <>
          {incomingHandovers.map((h) => (
            <Panel key={h.id} title={`Handover from ${h.fromName}`} description={`Signed ${h.signedAt ? formatDateTime(h.signedAt, ctx.timezone) : ""}`} actions={nurse ? <ConfirmAction action={receiveHandoverAction} input={{ id: h.id }} trigger="Receive handover" title="Receive handover" description={`You take over ${h.patients.length} patient(s).`} /> : undefined}>
              <HandoverBody patients={h.patients} note={h.note} />
            </Panel>
          ))}
          <Panel
            title="My handover"
            description="Generate the summary of your patients, add your note, then sign it to the incoming nurse."
            actions={nurse ? <ConfirmAction action={generateHandoverAction} input={{}} trigger={draft ? "Regenerate" : "Generate"} title="Generate handover" description="Builds a summary for each of your patients from the chart." variant={draft ? "secondary" : "primary"} /> : undefined}
          >
            {draft ? (
              <>
                <HandoverBody patients={draft.patients} note={null} />
                <div className="mt-4 flex flex-wrap gap-2">
                  <SpecDialog label="Sign and hand over" variant="primary" title="Sign handover" action={signHandoverAction} hidden={{ id: draft.id }} fields={[{ name: "toNurseId", label: "Incoming nurse", type: "select", options: data.nurses, required: true }, { name: "note", label: "Your note", type: "textarea" }]} successMessage="Handover signed" />
                  <a href={`/nursing/handover/${draft.id}`} target="_blank" rel="noopener" className="text-sm text-(--accent-solid) hover:underline">Print</a>
                </div>
              </>
            ) : (
              <p className="text-sm text-zinc-500">No draft. Press Generate at the end of your shift.</p>
            )}
          </Panel>
          <Panel flush title="Recent handovers">
            <DataTable
              rows={data.handovers.filter((h) => h.signedAt)}
              rowKey={(h) => h.id}
              empty={<EmptyState icon={ClipboardList} title="None yet" />}
              columns={[
                { key: "at", header: "Signed", cell: (h) => (h.signedAt ? formatDateTime(h.signedAt, ctx.timezone) : "—") },
                { key: "f", header: "From → to", cell: (h) => `${h.fromName} → ${h.toName}` },
                { key: "n", header: "Patients", cell: (h) => h.patients.length },
                { key: "s", header: "", cell: (h) => <StatusBadge tone={h.receivedAt ? "success" : "warning"}>{h.receivedAt ? "Received" : "Waiting"}</StatusBadge> },
                { key: "p", header: "", align: "right", cell: (h) => <a href={`/nursing/handover/${h.id}`} target="_blank" rel="noopener" className="text-sm text-(--accent-solid) hover:underline">Print</a> },
              ]}
            />
          </Panel>
        </>
      )}
    </PageShell>
  );
}

function HandoverBody({ patients, note }: { patients: { admissionId: string; label: string; text: string }[]; note: string | null }) {
  return (
    <div className="space-y-3">
      {patients.map((p) => (
        <div key={p.admissionId} className="rounded-lg border border-zinc-200 p-3 dark:border-zinc-800">
          <p className="font-medium">{p.label}</p>
          <p className="mt-1 whitespace-pre-wrap text-sm text-zinc-600 dark:text-zinc-400">{p.text}</p>
        </div>
      ))}
      {note && <p className="whitespace-pre-wrap text-sm"><span className="font-medium">Note: </span>{note}</p>}
    </div>
  );
}
