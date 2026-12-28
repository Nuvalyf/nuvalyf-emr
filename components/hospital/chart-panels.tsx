// Chart sections shared by the ER visit (phase 1) and the ward stay (phase 4):
// vitals, intake/output, notes, orders, medication record, alerts, care plan.
import { Activity, AlertTriangle, ClipboardList, Droplets, FileText, HeartPulse, Pill, Plus, Target } from "lucide-react";
import { EmptyState, Panel } from "@/components/app/page";
import { DataTable } from "@/components/app/data-table";
import { StatusBadge, type BadgeTone } from "@/components/app/status-badge";
import { ConfirmAction } from "@/components/app/dialogs";
import { SpecDialog, type FieldSpec } from "@/components/hospital/spec-form";
import { formatDateTime, formatTime } from "@/lib/format";
import type { ChartData } from "@/features/hospital/chart.service";
import {
  addCarePlanAction,
  addIcuEntryAction,
  intakeOutputAction,
  orderSetAction,
  orderStatusAction,
  placeOrderAction,
  recordDoseAction,
  recordVitalsAction,
  removeIcuLineAction,
  reviewCarePlanAction,
  saveNoteAction,
  updateAlertAction,
  validateDeviceAction,
  vitalsInErrorAction,
} from "@/features/hospital/chart.actions";
import {
  CARE_RISKS,
  CONSCIOUSNESS,
  FREQUENCY_OPTIONS,
  HOLD_REASONS,
  ICU_KINDS,
  INTAKE_KINDS,
  NOTE_TYPES,
  ORDER_SETS,
  ORDER_STATUS_LABELS,
  ORDER_TYPES,
  OUTPUT_KINDS,
  OXYGEN_SUPPORT,
  ROUTES,
  UNABLE_REASONS,
  labelOf,
} from "@/features/hospital/lists";

type Opt = { value: string; label: string };
export type ChartRef = { erVisitId?: string | null; admissionId?: string | null };
type Common = { chart: ChartRef; data: ChartData; tz: string; now: string; open: boolean; nurse: boolean; doctor: boolean };

const hidden = (c: ChartRef) => ({ erVisitId: c.erVisitId ?? null, admissionId: c.admissionId ?? null });

export const vitalsFieldSpecs = (now: string): FieldSpec[] => [
  { name: "recordedAt", label: "Time", type: "datetime", required: true, defaultValue: now, half: true },
  { name: "temperature", label: "Temperature (°C)", type: "number", step: "0.1", half: true },
  { name: "pulse", label: "Pulse (/min)", type: "number", half: true },
  { name: "respiratoryRate", label: "Respiratory rate (/min)", type: "number", half: true },
  { name: "systolic", label: "BP systolic", type: "number", half: true },
  { name: "diastolic", label: "BP diastolic", type: "number", half: true },
  { name: "spo2", label: "SpO2 (%)", type: "number", half: true },
  { name: "oxygenSupport", label: "Oxygen support", type: "select", options: OXYGEN_SUPPORT, half: true },
  { name: "consciousness", label: "Consciousness (AVPU)", type: "select", options: CONSCIOUSNESS, half: true },
  { name: "pain", label: "Pain (0–10)", type: "number", min: 0, max: 10, half: true },
  { name: "bloodSugar", label: "Blood sugar (mg/dL)", type: "number", half: true },
  { name: "weight", label: "Weight (kg)", type: "number", step: "0.1", half: true },
];

export function VitalsPanel({ chart, data, tz, now, open, nurse }: Common) {
  const rows = data.vitals;
  return (
    <Panel
      flush
      title="Vitals"
      description="Impossible values are refused; abnormal values need confirming and raise an alert to the doctor and nurses."
      actions={
        open && nurse ? (
          <div className="flex flex-wrap gap-2">
            <SpecDialog
              label={<><Plus className="h-4 w-4" /> Record vitals</>}
              title="Record vitals"
              action={recordVitalsAction}
              hidden={hidden(chart)}
              wide
              successMessage="Vitals saved"
              fields={[...vitalsFieldSpecs(now), { name: "confirmAbnormal", label: "Readings checked", type: "checkbox", placeholder: "I have re-checked any abnormal reading" }]}
            />
            <SpecDialog
              label="Could not record"
              title="Vitals not recorded"
              action={recordVitalsAction}
              hidden={hidden(chart)}
              fields={[
                { name: "recordedAt", label: "Time", type: "datetime", required: true, defaultValue: now },
                { name: "unableReason", label: "Reason", type: "select", options: UNABLE_REASONS, required: true },
              ]}
            />
          </div>
        ) : undefined
      }
    >
      <DataTable
        rows={rows}
        rowKey={(v) => v.id}
        empty={<EmptyState icon={Activity} title="No vitals yet" />}
        columns={[
          { key: "at", header: "Time", cell: (v) => <span className={v.enteredInError ? "line-through text-zinc-400" : ""}>{formatDateTime(v.recordedAt, tz)}</span> },
          {
            key: "vals",
            header: "Readings",
            cell: (v) =>
              v.unableReason ? (
                <span className="text-zinc-500">Not recorded: {labelOf(UNABLE_REASONS, v.unableReason)}</span>
              ) : (
                <span className={v.enteredInError ? "line-through text-zinc-400" : ""}>
                  {[
                    v.temperature && `T ${v.temperature}`,
                    v.pulse != null && `P ${v.pulse}`,
                    v.systolic != null && `BP ${v.systolic}/${v.diastolic ?? "–"}`,
                    v.respiratoryRate != null && `RR ${v.respiratoryRate}`,
                    v.spo2 != null && `SpO2 ${v.spo2}%`,
                    v.oxygenSupport && labelOf(OXYGEN_SUPPORT, v.oxygenSupport),
                    v.consciousness && labelOf(CONSCIOUSNESS, v.consciousness),
                    v.pain != null && `Pain ${v.pain}`,
                    v.bloodSugar != null && `Sugar ${v.bloodSugar}`,
                    v.weight && `${v.weight} kg`,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
              ),
          },
          {
            key: "flag",
            header: "",
            cell: (v) =>
              v.enteredInError ? (
                <StatusBadge tone="neutral">Entered in error</StatusBadge>
              ) : (v.abnormal as string[])?.length ? (
                <StatusBadge tone="danger">{(v.abnormal as string[]).join(", ")}</StatusBadge>
              ) : v.source === "device" && !v.validatedAt ? (
                <StatusBadge tone="warning">Device · not validated</StatusBadge>
              ) : null,
          },
          { key: "by", header: "By", hideOnMobile: true, cell: (v) => v.by },
          {
            key: "x",
            header: "",
            align: "right",
            cell: (v) =>
              nurse && !v.enteredInError ? (
                <SpecDialog label="In error" variant="ghost" title="Mark as entered in error" description="The reading stays on the record, struck through." action={vitalsInErrorAction} hidden={{ id: v.id }} fields={[{ name: "reason", label: "Reason", required: true }]} />
              ) : null,
          },
        ]}
      />
    </Panel>
  );
}

export function IntakeOutputPanel({ chart, data, tz, now, open, nurse }: Common) {
  const total = (dir: string) => data.io.filter((r) => r.direction === dir).reduce((s, r) => s + r.volumeMl, 0);
  return (
    <Panel
      flush
      title="Intake and output"
      description={`Total in ${total("intake")} ml · out ${total("output")} ml · balance ${total("intake") - total("output")} ml`}
      actions={
        open && nurse ? (
          <div className="flex gap-2">
            {(["intake", "output"] as const).map((dir) => (
              <SpecDialog
                key={dir}
                label={<><Plus className="h-4 w-4" /> {dir === "intake" ? "Intake" : "Output"}</>}
                title={`Record ${dir}`}
                action={intakeOutputAction}
                hidden={{ ...hidden(chart), direction: dir }}
                fields={[
                  { name: "kind", label: "Type", type: "select", options: dir === "intake" ? INTAKE_KINDS : OUTPUT_KINDS, required: true, half: true },
                  { name: "volumeMl", label: "Volume (ml)", type: "number", required: true, half: true },
                  { name: "recordedAt", label: "Time", type: "datetime", required: true, defaultValue: now },
                ]}
              />
            ))}
          </div>
        ) : undefined
      }
    >
      <DataTable
        rows={data.io}
        rowKey={(r) => r.id}
        empty={<EmptyState icon={Droplets} title="Nothing recorded" />}
        columns={[
          { key: "at", header: "Time", cell: (r) => formatDateTime(r.recordedAt, tz) },
          { key: "dir", header: "", cell: (r) => <StatusBadge tone={r.direction === "intake" ? "info" : "accent"}>{r.direction === "intake" ? "In" : "Out"}</StatusBadge> },
          { key: "kind", header: "Type", cell: (r) => labelOf(r.direction === "intake" ? INTAKE_KINDS : OUTPUT_KINDS, r.kind) },
          { key: "ml", header: "ml", align: "right", cell: (r) => r.volumeMl },
        ]}
      />
    </Panel>
  );
}

export function NotesPanel({ chart, data, tz, open, nurse, doctor }: Common) {
  const types = NOTE_TYPES.filter((t) => t.value !== "addendum" && (doctor || t.value !== "doctor"));
  const canWrite = nurse || doctor;
  return (
    <Panel
      title="Notes"
      description="Save a draft or sign. A signed note cannot change; add an addendum instead."
      actions={
        open && canWrite ? (
          <SpecDialog
            label={<><Plus className="h-4 w-4" /> Write note</>}
            title="Write note"
            action={saveNoteAction}
            hidden={hidden(chart)}
            wide
            fields={[
              { name: "noteType", label: "Type", type: "select", options: types, required: true, defaultValue: doctor ? "doctor" : "nursing" },
              { name: "body", label: "Note", type: "textarea", required: true },
              { name: "sign", label: "Sign now", type: "checkbox", placeholder: "Sign (cannot be edited afterwards)", defaultValue: true },
            ]}
          />
        ) : undefined
      }
    >
      {data.notes.length === 0 ? (
        <EmptyState icon={FileText} title="No notes yet" />
      ) : (
        <ul className="space-y-4">
          {data.notes.map((n) => (
            <li key={n.id} className={n.addendumTo ? "ml-6 border-l-2 border-zinc-200 pl-4 dark:border-zinc-700" : ""}>
              <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-500">
                <StatusBadge tone={n.status === "signed" ? "success" : "warning"}>{n.status === "signed" ? "Signed" : "Draft"}</StatusBadge>
                <span className="font-medium text-zinc-700 dark:text-zinc-300">{labelOf(NOTE_TYPES, n.noteType)}</span>
                <span>
                  {n.by} · {formatDateTime(n.signedAt ?? n.createdAt, tz)}
                </span>
                {canWrite && n.status === "signed" && (
                  <SpecDialog label="Addendum" variant="ghost" title="Add addendum" action={saveNoteAction} hidden={{ ...hidden(chart), addendumTo: n.id, noteType: "addendum", sign: "on" }} fields={[{ name: "body", label: "Addendum", type: "textarea", required: true }]} />
                )}
                {canWrite && n.status === "draft" && (
                  <SpecDialog
                    label="Edit draft"
                    variant="ghost"
                    title="Edit draft note"
                    action={saveNoteAction}
                    hidden={{ ...hidden(chart), id: n.id, noteType: n.noteType }}
                    fields={[
                      { name: "body", label: "Note", type: "textarea", required: true, defaultValue: n.body },
                      { name: "sign", label: "Sign now", type: "checkbox", placeholder: "Sign" },
                    ]}
                  />
                )}
              </div>
              <p className="mt-1 whitespace-pre-wrap text-sm text-zinc-800 dark:text-zinc-200">{n.body}</p>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

const ORDER_TONE: Record<string, BadgeTone> = { ordered: "info", acknowledged: "accent", in_progress: "accent", completed: "success", on_hold: "warning", cancelled: "neutral", discontinued: "neutral", pending_countersign: "warning", draft: "neutral" };

export function orderFieldSpecs(verbalOnly: boolean): FieldSpec[] {
  return [
    { name: "orderType", label: "Type", type: "select", options: ORDER_TYPES, required: true, half: true },
    { name: "item", label: "Item", required: true, placeholder: "e.g. Paracetamol / CBC / Chest X-ray", half: true },
    { name: "dose", label: "Dose", placeholder: "500 mg", half: true },
    { name: "route", label: "Route", type: "select", options: ROUTES, half: true },
    { name: "frequency", label: "Frequency", type: "select", options: FREQUENCY_OPTIONS, half: true },
    { name: "everyHours", label: "Every (hours)", type: "number", hint: "For 'every N hours'", half: true },
    { name: "durationDays", label: "Days", type: "number", half: true },
    { name: "startsAt", label: "Start", type: "datetime", hint: "Blank: now", half: true },
    { name: "instructions", label: "Instructions", type: "textarea" },
    { name: "isHighAlert", label: "High-alert medicine", type: "checkbox", placeholder: "High-alert (needs a second nurse to give)" },
    verbalOnly ? { name: "isVerbal", label: "Verbal order", type: "checkbox", placeholder: "Verbal / telephone order (doctor countersigns)", defaultValue: true } : { name: "isVerbal", label: "Verbal order", type: "checkbox", placeholder: "Entered as verbal order" },
    { name: "overrideReason", label: "Override reason", hint: "Only if an allergy or duplicate warning appears" },
  ];
}

export function OrdersPanel({ chart, data, tz, open, nurse, doctor }: Common) {
  return (
    <Panel
      flush
      title="Orders"
      description="Allergy and duplicate checks run on every medicine. Verbal orders wait for the doctor's countersign."
      actions={
        open && (doctor || nurse) ? (
          <div className="flex flex-wrap gap-2">
            {doctor && <SpecDialog label={<><Plus className="h-4 w-4" /> New order</>} title="New order" action={placeOrderAction} hidden={hidden(chart)} wide fields={orderFieldSpecs(false)} successMessage="Order placed" />}
            {doctor && (
              <SpecDialog
                label="Order set"
                title="Apply an order set"
                action={orderSetAction}
                hidden={hidden(chart)}
                fields={[
                  { name: "orderSet", label: "Order set", type: "select", options: ORDER_SETS.map((s) => ({ value: s.value, label: `${s.label} (${s.orders.length} orders)` })), required: true },
                  { name: "overrideReason", label: "Override reason", hint: "Only if a warning appears" },
                ]}
                successMessage="Orders placed"
              />
            )}
            {!doctor && nurse && <SpecDialog label={<><Plus className="h-4 w-4" /> Verbal order</>} title="Enter verbal order" action={placeOrderAction} hidden={{ ...hidden(chart), isVerbal: "on" }} wide fields={orderFieldSpecs(true).filter((f) => f.name !== "isVerbal")} />}
          </div>
        ) : undefined
      }
    >
      <DataTable
        rows={data.orders}
        rowKey={(o) => o.id}
        empty={<EmptyState icon={ClipboardList} title="No orders" />}
        columns={[
          { key: "at", header: "Ordered", cell: (o) => formatDateTime(o.orderedAt, tz) },
          {
            key: "item",
            header: "Order",
            cell: (o) => (
              <div>
                <div className="font-medium">
                  {o.item} {o.dose && <span className="font-normal text-zinc-600">{o.dose}</span>} {o.isHighAlert && <StatusBadge tone="danger">High alert</StatusBadge>}
                </div>
                <div className="text-xs text-zinc-500">
                  {[labelOf(ORDER_TYPES, o.orderType), o.route && labelOf(ROUTES, o.route), o.frequency && labelOf(FREQUENCY_OPTIONS, o.frequency), o.durationDays && `${o.durationDays} d`, o.isVerbal && "verbal", o.overrideReason && `override: ${o.overrideReason}`].filter(Boolean).join(" · ")}
                </div>
              </div>
            ),
          },
          { key: "status", header: "Status", cell: (o) => <StatusBadge tone={ORDER_TONE[o.status] ?? "neutral"}>{ORDER_STATUS_LABELS[o.status] ?? o.status}</StatusBadge> },
          { key: "by", header: "By", hideOnMobile: true, cell: (o) => o.by },
          {
            key: "act",
            header: "",
            align: "right",
            cell: (o) => <OrderButtons id={o.id} status={o.status} nurse={nurse} doctor={doctor} />,
          },
        ]}
      />
    </Panel>
  );
}

function OrderButtons({ id, status, nurse, doctor }: { id: string; status: string; nurse: boolean; doctor: boolean }) {
  const quick = (to: string, label: string) => <ConfirmAction key={to} action={orderStatusAction} input={{ id, status: to }} trigger={label} title={label} description="Update this order?" variant="ghost" />;
  const withReason = (to: string, label: string) => (
    <SpecDialog key={to} label={label} variant="ghost" title={label} action={orderStatusAction} hidden={{ id, status: to }} fields={[{ name: "reason", label: "Reason", required: true }]} />
  );
  const out: React.ReactNode[] = [];
  if (status === "pending_countersign" && doctor) out.push(quick("ordered", "Countersign"));
  if (status === "ordered" && nurse) out.push(quick("acknowledged", "Acknowledge"));
  if (status === "acknowledged" && nurse) out.push(quick("in_progress", "Start"));
  if (["acknowledged", "in_progress"].includes(status) && nurse) out.push(quick("completed", "Complete"));
  if (status === "on_hold" && doctor) out.push(quick("ordered", "Resume"));
  if (["ordered", "acknowledged", "in_progress"].includes(status) && doctor) out.push(withReason("on_hold", "Hold"));
  if (["ordered", "acknowledged", "in_progress", "on_hold", "pending_countersign"].includes(status) && doctor) out.push(withReason("discontinued", "Stop"));
  return <div className="flex flex-wrap justify-end gap-1">{out}</div>;
}

const DOSE_TONE: Record<string, BadgeTone> = { scheduled: "neutral", due: "warning", overdue: "danger", given: "success", held: "info", refused: "neutral", missed: "danger" };

export function MarPanel({ data, tz, nurse, nurses }: Common & { nurses: Opt[] }) {
  const doses = data.doses.slice(-200);
  return (
    <Panel flush title="Medication record (MAR)" description="Scan the wristband and the medicine, or give a reason for manual entry. High-alert medicines need a second nurse.">
      <DataTable
        rows={doses}
        rowKey={(d) => d.id}
        empty={<EmptyState icon={Pill} title="No scheduled doses" description="Medicine orders with a frequency create doses here." />}
        columns={[
          { key: "due", header: "Due", cell: (d) => formatDateTime(d.dueAt, tz) },
          { key: "item", header: "Medicine", cell: (d) => <span className="font-medium">{d.item} {d.dose} {d.route && <span className="text-zinc-500">({labelOf(ROUTES, d.route)})</span>} {d.highAlert && <StatusBadge tone="danger">High alert</StatusBadge>}</span> },
          { key: "state", header: "Status", cell: (d) => <StatusBadge tone={DOSE_TONE[d.state] ?? "neutral"}>{d.state}{d.givenAt ? ` ${formatTime(d.givenAt, tz)}` : ""}</StatusBadge> },
          {
            key: "act",
            header: "",
            align: "right",
            cell: (d) =>
              nurse && d.status === "scheduled" ? (
                <div className="flex justify-end gap-1">
                  <SpecDialog
                    label="Give"
                    title={`Give ${d.item} ${d.dose ?? ""}`}
                    action={recordDoseAction}
                    hidden={{ id: d.id, status: "given" }}
                    fields={[
                      { name: "scannedPatient", label: "Wristband scan (record number)", half: true },
                      { name: "scannedMedicine", label: "Medicine scan", half: true },
                      { name: "manualReason", label: "Reason for manual entry", hint: "If you did not scan" },
                      ...(d.highAlert ? [{ name: "verifiedBy", label: "Second nurse", type: "select" as const, options: nurses, required: true }] : []),
                    ]}
                    successMessage="Dose given"
                  />
                  <SpecDialog
                    label="Not given"
                    variant="ghost"
                    title="Dose not given"
                    action={recordDoseAction}
                    hidden={{ id: d.id }}
                    fields={[
                      { name: "status", label: "Outcome", type: "select", options: [{ value: "held", label: "Held" }, { value: "refused", label: "Refused" }, { value: "missed", label: "Missed" }], required: true },
                      { name: "reason", label: "Reason", type: "select", options: HOLD_REASONS, required: true },
                    ]}
                  />
                </div>
              ) : d.reason ? (
                <span className="text-xs text-zinc-500">{d.reason}</span>
              ) : null,
          },
        ]}
      />
    </Panel>
  );
}

const ALERT_TONE: Record<string, BadgeTone> = { new: "danger", acknowledged: "warning", action_taken: "info", closed: "neutral" };

export function AlertsPanel({ data, tz, nurse, doctor }: Common) {
  const open = data.alerts.filter((a) => a.status !== "closed");
  if (open.length === 0) return null;
  return (
    <Panel title="Open alerts" description="Unanswered alerts escalate to the treating doctor after 15 minutes.">
      <ul className="space-y-2">
        {open.map((a) => (
          <li key={a.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 dark:border-red-900 dark:bg-red-950/40">
            <span className="flex items-center gap-2 text-sm">
              <AlertTriangle className="h-4 w-4 text-red-600" />
              <StatusBadge tone={a.severity === "critical" ? "danger" : "warning"}>{a.severity}</StatusBadge>
              {a.message}
              <span className="text-xs text-zinc-500">{formatDateTime(a.createdAt, tz)}</span>
              <StatusBadge tone={ALERT_TONE[a.status] ?? "neutral"}>{a.status.replace("_", " ")}</StatusBadge>
            </span>
            {(nurse || doctor) && (
              <span className="flex gap-1">
                {a.status === "new" && <ConfirmAction action={updateAlertAction} input={{ id: a.id, status: "acknowledged" }} trigger="Acknowledge" title="Acknowledge alert" description={a.message} variant="ghost" />}
                {a.status !== "action_taken" && <SpecDialog label="Action taken" variant="ghost" title="Action taken" action={updateAlertAction} hidden={{ id: a.id, status: "action_taken" }} fields={[{ name: "note", label: "What was done", required: true }]} />}
                <SpecDialog label="Close" variant="ghost" title="Close alert" action={updateAlertAction} hidden={{ id: a.id, status: "closed" }} fields={[{ name: "note", label: "Note" }]} />
              </span>
            )}
          </li>
        ))}
      </ul>
    </Panel>
  );
}

export function CarePlanPanel({ chart, data, tz, open, nurse, doctor }: Common) {
  const canWrite = nurse || doctor;
  return (
    <Panel
      flush
      title="Care plan"
      actions={
        open && canWrite ? (
          <SpecDialog
            label={<><Plus className="h-4 w-4" /> Add goal</>}
            title="Add care-plan goal"
            action={addCarePlanAction}
            hidden={hidden(chart)}
            fields={[
              { name: "risk", label: "Risk", type: "select", options: CARE_RISKS },
              { name: "goal", label: "Goal", required: true },
              { name: "interventions", label: "Interventions", type: "textarea" },
            ]}
          />
        ) : undefined
      }
    >
      <DataTable
        rows={data.plan}
        rowKey={(p) => p.id}
        empty={<EmptyState icon={Target} title="No care-plan goals" />}
        columns={[
          { key: "risk", header: "Risk", cell: (p) => labelOf(CARE_RISKS, p.risk) },
          { key: "goal", header: "Goal", cell: (p) => <div><div className="font-medium">{p.goal}</div>{p.interventions && <div className="text-xs text-zinc-500">{p.interventions}</div>}</div> },
          { key: "rev", header: "Last review", hideOnMobile: true, cell: (p) => (p.reviewedAt ? `${formatDateTime(p.reviewedAt, tz)}: ${p.reviewNote ?? ""}` : "—") },
          { key: "status", header: "", cell: (p) => <StatusBadge tone={p.status === "open" ? "info" : "neutral"}>{p.status}</StatusBadge> },
          {
            key: "act",
            header: "",
            align: "right",
            cell: (p) =>
              canWrite && p.status === "open" ? (
                <SpecDialog label="Review" variant="ghost" title="Review goal" action={reviewCarePlanAction} hidden={{ id: p.id }} fields={[{ name: "note", label: "Review note", required: true }, { name: "close", label: "Close", type: "checkbox", placeholder: "Goal met: close it" }]} />
              ) : null,
          },
        ]}
      />
    </Panel>
  );
}

/** ICU view: flowsheet, ventilator, infusions, lines and tubes, scores. Device values wait for a nurse to validate. */
export function IcuPanel({ chart, data, tz, now, open, nurse }: Common) {
  const lines = data.icu.filter((e) => e.kind === "line" && !e.removedAt);
  const entries = data.icu.filter((e) => e.kind !== "line");
  const today = now.slice(0, 10);
  return (
    <>
      <Panel
        flush
        title="ICU flowsheet"
        description="Hourly observations, ventilator settings, infusion rates and severity scores. Values from connected devices show UNVALIDATED until a nurse checks them."
        actions={
          open && nurse ? (
            <SpecDialog
              label={<><Plus className="h-4 w-4" /> Entry</>}
              title="ICU entry"
              action={addIcuEntryAction}
              hidden={hidden(chart)}
              fields={[
                { name: "kind", label: "Type", type: "select", options: ICU_KINDS, required: true, half: true },
                { name: "recordedAt", label: "Time", type: "datetime", required: true, defaultValue: now, half: true },
                { name: "label", label: "What", required: true, placeholder: "e.g. FiO2, Noradrenaline, Central line, APACHE II" },
                { name: "value", label: "Value", placeholder: "e.g. 40 %, 8 ml/h, right IJ, 18" },
                { name: "insertedOn", label: "Line or tube: inserted on", type: "date", max: today, half: true },
              ]}
              successMessage="Saved"
            />
          ) : undefined
        }
      >
        <DataTable
          rows={entries}
          rowKey={(e) => e.id}
          empty={<EmptyState icon={HeartPulse} title="No ICU entries" description="Add ventilator settings, infusions, scores or hourly flowsheet values." />}
          columns={[
            { key: "at", header: "Time", cell: (e) => formatDateTime(e.recordedAt, tz) },
            { key: "kind", header: "Type", cell: (e) => labelOf(ICU_KINDS, e.kind) },
            { key: "what", header: "Entry", cell: (e) => <span><span className="font-medium">{e.label}</span>{e.value ? `: ${e.value}` : ""}</span> },
            {
              key: "src",
              header: "",
              align: "right",
              cell: (e) =>
                e.source === "device" && !e.validatedAt ? (
                  nurse ? <ConfirmAction action={validateDeviceAction} input={{ id: e.id, table: "icu" }} trigger="Validate" title="Validate device value" description={`${e.label}: ${e.value ?? ""}`} variant="ghost" /> : <StatusBadge tone="warning">Unvalidated</StatusBadge>
                ) : e.source === "device" ? <StatusBadge tone="info">Device · validated</StatusBadge> : null,
            },
          ]}
        />
      </Panel>
      <Panel flush title="Lines and tubes" description="With insertion dates, so line days are counted.">
        <DataTable
          rows={lines}
          rowKey={(e) => e.id}
          empty={<EmptyState icon={HeartPulse} title="No lines or tubes recorded" />}
          columns={[
            { key: "what", header: "Line or tube", cell: (e) => <span className="font-medium">{e.label}{e.value ? ` · ${e.value}` : ""}</span> },
            { key: "on", header: "Inserted", cell: (e) => e.insertedOn ?? "—" },
            { key: "days", header: "Days", align: "right", cell: (e) => (e.insertedOn ? Math.max(0, Math.round((Date.parse(today) - Date.parse(e.insertedOn)) / 86_400_000)) : "—") },
            { key: "x", header: "", align: "right", cell: (e) => (open && nurse ? <ConfirmAction action={removeIcuLineAction} input={{ id: e.id }} trigger="Removed" title="Line removed" description={`Mark ${e.label} as removed.`} variant="ghost" /> : null) },
          ]}
        />
      </Panel>
    </>
  );
}
