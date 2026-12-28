import Link from "next/link";
import { notFound } from "next/navigation";
import { AlertOctagon, ArrowLeft, Clock, Receipt, Siren } from "lucide-react";
import { DetailList, EmptyState, PageHeader, PageShell, Panel } from "@/components/app/page";
import { DataTable } from "@/components/app/data-table";
import { StatusBadge } from "@/components/app/status-badge";
import { TabNav } from "@/components/app/tabs";
import { ConfirmAction } from "@/components/app/dialogs";
import { AutoRefresh } from "@/components/app/auto-refresh";
import { SpecDialog, type FieldSpec } from "@/components/hospital/spec-form";
import { AlertsPanel, CarePlanPanel, IntakeOutputPanel, MarPanel, NotesPanel, OrdersPanel, VitalsPanel, vitalsFieldSpecs } from "@/components/hospital/chart-panels";
import { can, hasModule, requireClinic } from "@/lib/auth/clinic-session";
import { withClinic } from "@/lib/db";
import { formatDateTime } from "@/lib/format";
import { formatMoney } from "@/lib/money";
import { todayInTimeZone } from "@/lib/time";
import { getClinicSettings } from "@/features/settings/settings.service";
import { getHospitalSettings, timeline } from "@/features/hospital/common.service";
import { chartData } from "@/features/hospital/chart.service";
import { getErVisit } from "@/features/hospital/er.service";
import { clinicalStaff, localNow } from "@/features/hospital/staff-options";
import {
  addErChargeAction,
  assignBayAction,
  completeExitAction,
  dispositionAction,
  linkPatientAction,
  lwbsAction,
  markMlcAction,
  observationAction,
  raiseCodeAction,
  saveAssessmentAction,
  saveTriageAction,
  setFlagsAction,
  voidErChargeAction,
} from "@/features/hospital/er.actions";
import {
  ARRIVAL_MODES,
  CHARGE_TYPES,
  COMPLAINTS,
  CONDITIONS_AT_DISCHARGE,
  CONSCIOUSNESS,
  DISPOSITIONS,
  ER_OPEN_STATUSES,
  ER_STATUS_LABELS,
  ER_ZONES,
  ISOLATION_TYPES,
  MLC_TYPES,
  PRIORITIES,
  SPECIALITIES,
  WARD_TYPE_OPTIONS,
  labelOf,
} from "@/features/hospital/lists";

export const metadata = { title: "ER patient" };

const TABS = [
  ["summary", "Summary"],
  ["vitals", "Vitals & I/O"],
  ["notes", "Notes"],
  ["orders", "Orders"],
  ["medicines", "Medicines"],
  ["charges", "Charges"],
  ["mlc", "MLC & consent"],
  ["disposition", "Disposition"],
  ["timeline", "Timeline"],
] as const;

const YES_NO_UNKNOWN = [
  { value: "no", label: "No" },
  { value: "yes", label: "Yes" },
  { value: "unknown", label: "Unknown" },
  { value: "na", label: "Not applicable" },
];
const SCREEN = [
  { value: "negative", label: "Negative / no symptoms" },
  { value: "suspected", label: "Suspected" },
  { value: "positive", label: "Positive (isolate)" },
];

export default async function ErVisitPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ tab?: string }> }) {
  const ctx = await requireClinic({ permission: "er:read", module: "hms_emergency" });
  const { id } = await params;
  const { tab: raw } = await searchParams;
  const tab = TABS.find(([k]) => k === raw)?.[0] ?? "summary";
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const today = todayInTimeZone(ctx.timezone);
  const now = localNow(ctx.timezone);
  const data = await withClinic({ clinicId: ctx.clinicId, userId: ctx.userId }, async (tx) => {
    const v = await getErVisit(tx, id, today);
    if (!v) return null;
    return {
      v,
      retriageOverdue: !!v.retriageDueAt && v.retriageDueAt.getTime() < new Date().getTime(),
      cfg: await getHospitalSettings(tx, ctx.clinicId),
      chart: await chartData(tx, { erVisitId: id }),
      events: tab === "timeline" ? await timeline(tx, { erVisitId: id }) : [],
      staff: await clinicalStaff(tx),
      currency: (await getClinicSettings(tx, ctx.clinicId)).currency,
    };
  });
  if (!data) notFound();
  const { v, cfg, chart } = data;
  const open = ER_OPEN_STATUSES.includes(v.status);
  const nurse = can(ctx, "nursing:care");
  const doctor = can(ctx, "er:treat");
  const level = cfg.triage.find((l) => l.level === v.triageLevel);
  const assessment = (v.assessment ?? null) as { history?: string; examination?: string; diagnosis?: string; signed?: boolean } | null;
  const triage = (v.triage ?? {}) as Record<string, string | number | null>;
  const mlc = (v.mlc ?? null) as Record<string, string | null> | null;
  const disp = (v.dispositionDetails ?? null) as Record<string, string | null> | null;
  const money = (x: string) => formatMoney(x, data.currency);
  const common = { chart: { erVisitId: id }, data: chart, tz: ctx.timezone, now, open, nurse, doctor };

  const triageFields: FieldSpec[] = [
    { name: "complaint", label: "Chief complaint", type: "select", options: COMPLAINTS, required: true, defaultValue: v.complaint, half: true },
    { name: "level", label: "Triage level", type: "select", required: true, options: cfg.triage.map((l) => ({ value: String(l.level), label: `${l.level} · ${l.name} (${l.meaning})` })), defaultValue: v.triageLevel ? String(v.triageLevel) : null, half: true },
    { name: "reason", label: "Reason (needed when lowering priority)", placeholder: "Why the priority changed" },
    { name: "pain", label: "Pain (0–10)", type: "number", min: 0, max: 10, half: true },
    { name: "consciousness", label: "Consciousness (AVPU)", type: "select", options: CONSCIOUSNESS, half: true },
    { name: "allergies", label: "Allergies told", placeholder: "None known", half: true },
    { name: "pregnancy", label: "Pregnant", type: "select", options: YES_NO_UNKNOWN, half: true },
    { name: "infectionScreen", label: "Infection screen", type: "select", options: SCREEN, half: true },
    ...vitalsFieldSpecs(now).filter((f) => !["recordedAt", "pain", "consciousness"].includes(f.name)),
    { name: "sendToResus", label: "Resuscitation", type: "checkbox", placeholder: "Send to resuscitation now" },
  ];

  const actions: React.ReactNode[] = [];
  if (open && (nurse || doctor)) actions.push(<SpecDialog key="triage" label={v.triageLevel ? "Re-triage" : "Triage"} variant={v.triageLevel ? "secondary" : "primary"} title={v.triageLevel ? "Re-triage" : "Triage"} description="Vitals entered here go into the chart. Abnormal values alert the doctor." action={saveTriageAction} hidden={{ id }} wide fields={triageFields} successMessage="Triage saved" />);
  if (open)
    actions.push(
      <SpecDialog
        key="bay"
        label="Bay & team"
        title="Assign bay and team"
        action={assignBayAction}
        hidden={{ id }}
        fields={[
          { name: "zone", label: "Zone", type: "select", options: ER_ZONES, required: true, defaultValue: v.zone, half: true },
          { name: "bay", label: "Bay", required: true, defaultValue: v.bay, half: true },
          { name: "doctorId", label: "Doctor", type: "select", options: data.staff.doctors, defaultValue: v.doctorId, half: true },
          { name: "nurseId", label: "Nurse", type: "select", options: data.staff.nurses, defaultValue: v.nurseId, half: true },
        ]}
      />,
    );
  if (open && doctor && !assessment?.signed)
    actions.push(
      <SpecDialog
        key="assess"
        label="Assessment"
        title="Doctor's assessment"
        action={saveAssessmentAction}
        hidden={{ id }}
        wide
        fields={[
          { name: "history", label: "History", type: "textarea", required: true, defaultValue: assessment?.history },
          { name: "examination", label: "Examination", type: "textarea", required: true, defaultValue: assessment?.examination },
          { name: "diagnosis", label: "Provisional diagnosis", required: true, defaultValue: assessment?.diagnosis },
          { name: "sign", label: "Sign", type: "checkbox", placeholder: "Sign the assessment (cannot be edited afterwards)" },
        ]}
      />,
    );
  if (open && doctor && v.status !== "disposition_decided") actions.push(<SpecDialog key="disp" label="Disposition" variant="primary" title="Disposition decision" action={dispositionAction} hidden={{ id }} wide fields={dispositionFields(now, hasModule(ctx, "hms_requests"), assessment?.diagnosis)} navigateTo={`/emergency/${id}?tab=disposition`} />);
  if (v.status === "disposition_decided" && v.disposition !== "admit") actions.push(<SpecDialog key="exit" label="Complete exit" variant="primary" title="Complete ER exit" action={completeExitAction} hidden={{ id }} fields={[{ name: "exitAt", label: "Exit time", type: "datetime", required: true, defaultValue: now, max: now }, { name: "escort", label: "Escort / handed to" }, { name: "belongings", label: "Belongings handed over", type: "textarea" }]} />);
  if (open && !v.assessedAt) actions.push(<ConfirmAction key="lwbs" action={lwbsAction} input={{ id }} trigger="Left without being seen" title="Mark as left without being seen?" description="Use when the patient left before a doctor saw them. The visit closes." destructive variant="ghost" />);
  actions.push(<SpecDialog key="code" label={<><AlertOctagon className="h-4 w-4" /> Code</>} variant="danger-outline" title="Raise an emergency code" action={raiseCodeAction} hidden={{ erVisitId: id }} navigateTo="/emergency/codes/{id}" fields={[{ name: "codeKey", label: "Code", type: "select", required: true, options: cfg.codes.map((c) => ({ value: c.key, label: c.name })) }, { name: "location", label: "Location", required: true, defaultValue: v.bay ? `ER bay ${v.bay}` : "ER" }]} />);

  return (
    <PageShell width="wide">
      {open && <AutoRefresh seconds={60} />}
      <Link href="/emergency" className="inline-flex items-center gap-1 text-sm text-zinc-500 hover:text-zinc-800">
        <ArrowLeft className="h-4 w-4" /> ER board
      </Link>
      <PageHeader
        icon={Siren}
        eyebrow={`${v.number}${v.patient ? ` · ${v.patient.mrn}` : ""}`}
        title={v.name}
        description={[v.age != null ? `${v.age} y` : null, v.sex, v.complaint ? labelOf(COMPLAINTS, v.complaint) : null, `arrived ${formatDateTime(v.arrivedAt, ctx.timezone)}`].filter(Boolean).join(" · ")}
        actions={<div className="flex flex-wrap justify-end gap-2">{actions}</div>}
      />

      <div className="flex flex-wrap items-center gap-2">
        <span className="rounded-md px-2.5 py-1 text-sm font-bold text-white" style={{ background: level?.colour ?? "#a1a1aa" }}>
          {level ? `Level ${level.level} · ${level.name}` : "Not triaged"}
        </span>
        <StatusBadge tone={open ? "info" : "neutral"}>{ER_STATUS_LABELS[v.status] ?? v.status}</StatusBadge>
        {v.zone && <StatusBadge tone="neutral">{`${labelOf(ER_ZONES, v.zone)}${v.bay ? ` · bay ${v.bay}` : ""}`}</StatusBadge>}
        {data.retriageOverdue && open && <StatusBadge tone="warning">RE-TRIAGE DUE</StatusBadge>}
        {v.isCritical && <StatusBadge tone="danger">Critical</StatusBadge>}
        {v.isolation && <StatusBadge tone="warning">Isolation</StatusBadge>}
        {v.isMlc && <StatusBadge tone="accent">MLC</StatusBadge>}
        {v.isUnknown && <StatusBadge tone="warning">Unidentified</StatusBadge>}
        {v.massCasualtyTag && <StatusBadge tone="danger">{v.massCasualtyTag}</StatusBadge>}
        {v.allergies.map((a) => (
          <StatusBadge key={a.substance} tone="danger">{`Allergy: ${a.substance}`}</StatusBadge>
        ))}
        {open && <SpecDialog label="Flags" variant="ghost" title="Flags" action={setFlagsAction} hidden={{ id }} fields={[{ name: "isolation", label: "Isolation", type: "checkbox", placeholder: "Isolation precautions", defaultValue: v.isolation }, { name: "critical", label: "Critical", type: "checkbox", placeholder: "Critical patient", defaultValue: v.isCritical }]} />}
      </div>

      <AlertsPanel {...common} />

      <TabNav label="ER chart" active={tab} tabs={TABS.map(([key, label]) => ({ key, label, href: `/emergency/${id}?tab=${key}` }))} />

      {tab === "summary" && (
        <div className="grid gap-6 lg:grid-cols-2">
          <Panel title="Arrival and team">
            <DetailList
              items={[
                { label: "Arrival", value: `${labelOf(ARRIVAL_MODES, v.arrivalMode)} · ${formatDateTime(v.arrivedAt, ctx.timezone)}` },
                { label: "Brought by", value: v.broughtBy ?? "—" },
                { label: "Doctor", value: v.doctorName ?? "Not assigned" },
                { label: "Nurse", value: v.nurseName ?? "Not assigned" },
                { label: "Re-triage due", value: v.retriageDueAt ? formatDateTime(v.retriageDueAt, ctx.timezone) : "—" },
                {
                  label: "Patient record",
                  value: (
                    <span className="flex flex-wrap items-center gap-2">
                      {v.patient && <Link className="text-(--accent-text) underline" href={`/patients/${v.patient.id}`}>{v.patient.isPlaceholder ? "Complete the record" : "Open record"}</Link>}
                      {can(ctx, "er:register") && <SpecDialog label="Link to existing record" variant="ghost" title="Link to an existing patient" description="When an unknown patient is identified and already has a record." action={linkPatientAction} hidden={{ id }} fields={[{ name: "mrn", label: "Record number", required: true, placeholder: "P-000123" }]} />}
                    </span>
                  ),
                },
              ]}
            />
          </Panel>
          <Panel title="Triage">
            {v.triageLevel ? (
              <DetailList
                items={[
                  { label: "Level", value: `${v.triageLevel} · ${level?.name ?? ""}` },
                  { label: "Complaint", value: labelOf(COMPLAINTS, v.complaint) },
                  { label: "Pain", value: triage.pain ?? "—" },
                  { label: "Consciousness", value: labelOf(CONSCIOUSNESS, triage.consciousness as string) },
                  { label: "Allergies told", value: triage.allergies ?? "—" },
                  { label: "Pregnant", value: labelOf(YES_NO_UNKNOWN, triage.pregnancy as string) },
                  { label: "Infection screen", value: labelOf(SCREEN, triage.infectionScreen as string) },
                  { label: "Triaged", value: v.triagedAt ? formatDateTime(v.triagedAt, ctx.timezone) : "—" },
                ]}
              />
            ) : (
              <EmptyState icon={Clock} title="Not triaged yet" description="Triage sets the priority and the re-triage timer." />
            )}
          </Panel>
          <Panel title="Assessment" description={assessment?.signed ? "Signed" : assessment ? "Draft" : undefined}>
            {assessment ? (
              <DetailList
                items={[
                  { label: "History", value: <span className="whitespace-pre-wrap">{assessment.history}</span> },
                  { label: "Examination", value: <span className="whitespace-pre-wrap">{assessment.examination}</span> },
                  { label: "Provisional diagnosis", value: assessment.diagnosis },
                ]}
              />
            ) : (
              <p className="text-sm text-zinc-500">No assessment yet.</p>
            )}
          </Panel>
          <Panel
            title="Observation"
            actions={open && doctor && v.status !== "observation" ? <SpecDialog label="Move to observation" title="Move to observation" action={observationAction} hidden={{ id }} fields={[{ name: "reason", label: "Reason", required: true }, { name: "reviewAt", label: "Review at", type: "datetime", required: true, defaultValue: now }]} /> : undefined}
          >
            {v.observation ? (
              <DetailList items={[{ label: "Reason", value: (v.observation as { reason: string }).reason }, { label: "Review at", value: formatDateTime((v.observation as { reviewAt: string }).reviewAt, ctx.timezone) }]} />
            ) : (
              <p className="text-sm text-zinc-500">Not in observation.</p>
            )}
          </Panel>
        </div>
      )}

      {tab === "vitals" && (
        <>
          <VitalsPanel {...common} />
          <IntakeOutputPanel {...common} />
        </>
      )}
      {tab === "notes" && (
        <>
          <NotesPanel {...common} />
          <CarePlanPanel {...common} />
        </>
      )}
      {tab === "orders" && <OrdersPanel {...common} doctor={can(ctx, "order:write")} />}
      {tab === "medicines" && <MarPanel {...common} nurses={data.staff.nurses} />}

      {tab === "charges" && (
        <Panel
          flush
          title="ER charges"
          description={`Total ${money(v.chargesTotal)}. Charges move to the admission bill if the patient is admitted.`}
          actions={
            open ? (
              <SpecDialog
                label={<><Receipt className="h-4 w-4" /> Add charge</>}
                title="Add ER charge"
                action={addErChargeAction}
                hidden={{ id }}
                fields={[
                  { name: "kind", label: "Type", type: "select", options: CHARGE_TYPES, required: true, half: true },
                  { name: "description", label: "Description", required: true, half: true },
                  { name: "quantity", label: "Quantity", type: "number", required: true, defaultValue: 1, half: true },
                  { name: "unitAmount", label: "Rate", type: "money", required: true, half: true },
                ]}
              />
            ) : undefined
          }
        >
          <DataTable
            rows={v.charges}
            rowKey={(c) => c.id}
            empty={<EmptyState icon={Receipt} title="No charges" />}
            columns={[
              { key: "at", header: "When", cell: (c) => formatDateTime(c.createdAt, ctx.timezone) },
              { key: "d", header: "Charge", cell: (c) => <span className={c.voidedAt ? "line-through text-zinc-400" : ""}>{labelOf(CHARGE_TYPES, c.kind)} · {c.description} × {c.quantity}</span> },
              { key: "amt", header: "Amount", align: "right", cell: (c) => money(c.amount) },
              { key: "st", header: "", cell: (c) => (c.voidedAt ? <StatusBadge tone="neutral">{`Struck out: ${c.voidReason}`}</StatusBadge> : c.admissionChargeId ? <StatusBadge tone="info">On admission bill</StatusBadge> : null) },
              { key: "x", header: "", align: "right", cell: (c) => (!c.voidedAt && !c.admissionChargeId && can(ctx, "billing:manage") ? <SpecDialog label="Strike out" variant="ghost" title="Strike out charge" action={voidErChargeAction} hidden={{ chargeId: c.id }} fields={[{ name: "reason", label: "Reason", required: true }]} /> : null) },
            ]}
          />
        </Panel>
      )}

      {tab === "mlc" && (
        <Panel
          title="Medico-legal case"
          description="Road accidents, assault, burns, poisoning and unknown patients are usually MLC. Police intimation time is recorded."
          actions={
            doctor ? (
              <SpecDialog
                label={v.isMlc ? "Update MLC" : "Mark as MLC"}
                variant={v.isMlc ? "secondary" : "primary"}
                title="Medico-legal case"
                action={markMlcAction}
                hidden={{ id }}
                fields={[
                  { name: "caseType", label: "Case type", type: "select", options: MLC_TYPES, required: true, defaultValue: mlc?.caseType, half: true },
                  { name: "mlcNumber", label: "MLC number", defaultValue: mlc?.mlcNumber, half: true },
                  { name: "policeStation", label: "Police station", defaultValue: mlc?.policeStation, half: true },
                  { name: "officer", label: "Officer", defaultValue: mlc?.officer, half: true },
                  { name: "intimatedAt", label: "Police intimated at", type: "datetime", max: now },
                ]}
              />
            ) : undefined
          }
        >
          {v.isMlc && mlc ? (
            <DetailList
              items={[
                { label: "Case type", value: labelOf(MLC_TYPES, mlc.caseType) },
                { label: "MLC number", value: mlc.mlcNumber ?? "—" },
                { label: "Police station", value: mlc.policeStation ?? "—" },
                { label: "Officer", value: mlc.officer ?? "—" },
                { label: "Intimated", value: mlc.intimatedAt ? formatDateTime(mlc.intimatedAt, ctx.timezone) : <StatusBadge tone="warning">Not yet</StatusBadge> },
              ]}
            />
          ) : (
            <p className="text-sm text-zinc-500">Not a medico-legal case.</p>
          )}
          <p className="mt-4 text-xs text-zinc-500">Emergency consent: life-saving treatment does not wait for consent. Record consent taken later as a signed note.</p>
        </Panel>
      )}

      {tab === "disposition" && (
        <Panel title="Disposition">
          {v.disposition && disp ? (
            <DetailList
              items={[
                { label: "Decision", value: labelOf(DISPOSITIONS, v.disposition) },
                { label: "Diagnosis", value: disp.diagnosis ?? "—" },
                { label: "Condition", value: labelOf(CONDITIONS_AT_DISCHARGE, disp.condition) },
                { label: "Instructions", value: <span className="whitespace-pre-wrap">{disp.instructions ?? "—"}</span> },
                ...(v.disposition === "admit"
                  ? [
                      { label: "Ward type", value: labelOf(WARD_TYPE_OPTIONS, disp.wardType) },
                      { label: "Priority", value: labelOf(PRIORITIES, disp.priority) },
                      { label: "Admission request", value: v.admissionRequestId ? <StatusBadge tone="info">Sent to bed management</StatusBadge> : "—" },
                    ]
                  : []),
                ...(v.disposition === "refer" ? [{ label: "Referred to", value: disp.referTo ?? "—" }] : []),
                ...(v.disposition === "death" ? [{ label: "Time of death", value: disp.deathAt ? formatDateTime(disp.deathAt, ctx.timezone) : "—" }] : []),
                { label: "Decided", value: v.decidedAt ? formatDateTime(v.decidedAt, ctx.timezone) : "—" },
                { label: "Exit", value: v.exitedAt ? formatDateTime(v.exitedAt, ctx.timezone) : "Still in the ER" },
              ]}
            />
          ) : (
            <p className="text-sm text-zinc-500">No decision yet. The doctor decides: admit, discharge, refer, OT, observe, LAMA or death.</p>
          )}
        </Panel>
      )}

      {tab === "timeline" && (
        <Panel title="Timeline">
          {data.events.length === 0 ? (
            <EmptyState icon={Clock} title="Nothing yet" />
          ) : (
            <ol className="space-y-3">
              {data.events.map((e) => (
                <li key={e.id} className="flex gap-3 text-sm">
                  <span className="w-40 shrink-0 text-xs text-zinc-500">{formatDateTime(e.at, ctx.timezone)}</span>
                  <span>
                    {e.text}
                    {e.actorName && <span className="text-zinc-500"> · {e.actorName}</span>}
                  </span>
                </li>
              ))}
            </ol>
          )}
        </Panel>
      )}
    </PageShell>
  );
}

function dispositionFields(now: string, admits: boolean, diagnosis?: string): FieldSpec[] {
  const fields: FieldSpec[] = [
    { name: "decision", label: "Decision", type: "select", options: DISPOSITIONS.filter((d) => d.value !== "lwbs" && (admits || d.value !== "admit")), required: true, half: true },
    { name: "diagnosis", label: "Diagnosis", required: true, defaultValue: diagnosis, half: true },
    { name: "condition", label: "Condition", type: "select", options: CONDITIONS_AT_DISCHARGE, half: true },
    { name: "instructions", label: "Instructions / advice", type: "textarea" },
    { name: "wardType", label: "Admit: ward type", type: "select", options: WARD_TYPE_OPTIONS, half: true },
    { name: "priority", label: "Admit: priority", type: "select", options: PRIORITIES, defaultValue: "urgent", half: true },
    { name: "speciality", label: "Admit: speciality", type: "select", options: SPECIALITIES, half: true },
    { name: "isolationType", label: "Admit: isolation", type: "select", options: ISOLATION_TYPES, half: true },
    { name: "referTo", label: "Refer: receiving hospital", half: true },
    { name: "deathAt", label: "Death: time", type: "datetime", max: now, half: true },
    { name: "lamaFormSigned", label: "LAMA form", type: "checkbox", placeholder: "LAMA form signed by the patient or relative" },
  ];
  // Admitting from the ER raises an admission request.
  return admits ? fields : fields.filter((f) => !String(f.label).startsWith("Admit:"));
}
