import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { ArrowLeft, ArrowRightLeft, BedDouble, Clock, FileDown, FileText, ShieldAlert, Siren, Users } from "lucide-react";
import { ButtonLink, buttonClass } from "@/components/app/buttons";
import { DetailList, EmptyState, PageHeader, PageShell, Panel } from "@/components/app/page";
import { DataTable } from "@/components/app/data-table";
import { StatusBadge } from "@/components/app/status-badge";
import { TabNav } from "@/components/app/tabs";
import { ConfirmAction } from "@/components/app/dialogs";
import { SpecDialog } from "@/components/hospital/spec-form";
import { AlertsPanel, CarePlanPanel, IcuPanel, IntakeOutputPanel, MarPanel, NotesPanel, OrdersPanel, VitalsPanel } from "@/components/hospital/chart-panels";
import { can, hasModule, requireClinic } from "@/lib/auth/clinic-session";
import { withClinic } from "@/lib/db";
import { formatDateTime, formatRelative } from "@/lib/format";
import { formatMoney, toMinor } from "@/lib/money";
import { toZonedDateTime, todayInTimeZone } from "@/lib/time";
import { cn } from "@/lib/utils";
import { getClinicSettings } from "@/features/settings/settings.service";
import { BILLING_MODE_LABELS, hoursText } from "@/features/inpatient/bed-billing-rules";
import { admissionBill, getAdmission } from "@/features/inpatient/inpatient.service";
import { getSummary } from "@/features/inpatient/summary.service";
import { getHospitalSettings, timeline } from "@/features/hospital/common.service";
import { chartData } from "@/features/hospital/chart.service";
import { bedBoardData } from "@/features/hospital/requests.service";
import { clinicalStaff, localNow } from "@/features/hospital/staff-options";
import { admissionTransfers, wardHeader } from "@/features/hospital/ward.service";
import { raiseCodeAction } from "@/features/hospital/er.actions";
import { addCareTeamAction, changeConsultantAction, recordConsentAction, removeCareTeamAction, requestTransferAction, wardFlagsAction } from "@/features/hospital/ward.actions";
import { CONSENT_TYPES, ISOLATION_TYPES, ORDER_TYPES, PRIORITIES, TRANSFER_REASONS, TRANSFER_STATUS_LABELS, TRANSFER_TYPES, WARD_TYPE_OPTIONS, labelOf } from "@/features/hospital/lists";
import { AdjustBedDialog, ChargeDialog, PaymentDialog, TransferDialog, VoidChargeDialog } from "../InpatientForms";
import { dischargeView, CLEARANCE_PERMISSION } from "@/features/hospital/discharge.service";
import { casesForAdmission } from "@/features/hospital/insurance.service";
import {
  cancelDischargeAction,
  chargeCancelRequestAction,
  clearanceAction,
  closeStayAction,
  discountRequestAction,
  finaliseBillAction,
  freezeBillAction,
  markLeftAction,
  orderDischargeAction,
  planDischargeAction,
  refundRequestAction,
  reopenBillAction,
  unpaidDischargeAction,
} from "@/features/hospital/discharge.actions";
import { CASE_STATUS_LABELS, CLEARANCE_DEPARTMENTS, DISCHARGE_TYPES, DISCOUNT_REASONS, REFUND_REASONS } from "@/features/hospital/lists";
import { BasicAdmission } from "./BasicAdmission";

export const metadata = { title: "Patient chart" };

const KIND: Record<string, string> = { doctor: "Doctor visit", nursing: "Nursing", procedure: "Procedure", ot: "OT", lab: "Lab", imaging: "Imaging", pharmacy: "Pharmacy", consumable: "Consumable", equipment: "Equipment", oxygen: "Oxygen", blood: "Blood", diet: "Diet", ambulance: "Ambulance", package: "Package", tax: "Tax", other: "Other" };
const BILL_STATUS: Record<string, string> = { open: "Open", interim: "Interim issued", frozen: "Frozen", finalised: "Finalised", credit_approved: "Credit approved", cancelled: "Cancelled", reopened: "Reopened" };
const STAGE_LABEL: Record<string, string> = { awaiting_arrival: "Arriving", in_ward: "In ward", discharge_planned: "Discharge planned", discharge_ordered: "Discharge ordered", discharged: "Discharged", closed: "Closed", cancelled: "Cancelled" };
const LEAVE_CHECKS = [
  { value: "lines_removed", label: "Lines and cannula removed" },
  { value: "belongings_returned", label: "Belongings returned" },
  { value: "advice_explained", label: "Medicines and advice explained" },
  { value: "documents_given", label: "Summary and reports handed over" },
];
const PAYMENT: Record<string, string> = { advance: "Advance", payment: "Payment", refund: "Refund" };
const TABS = [
  ["overview", "Overview"],
  ["vitals", "Vitals & I/O"],
  ["notes", "Notes"],
  ["orders", "Orders"],
  ["mar", "Medication"],
  ["careplan", "Care plan"],
  ["icu", "ICU"],
  ["transfers", "Transfers"],
  ["documents", "Documents"],
  ["discharge", "Discharge"],
  ["charges", "Charges"],
  ["timeline", "Timeline"],
] as const;
const TEAM_ROLES = [
  { value: "Co-consultant", label: "Co-consultant" },
  { value: "Resident", label: "Resident doctor" },
  { value: "Intensivist", label: "Intensivist" },
  { value: "Nurse", label: "Nurse" },
  { value: "Dietitian", label: "Dietitian" },
  { value: "Physiotherapist", label: "Physiotherapist" },
];
const OPEN_ORDER = ["ordered", "acknowledged", "in_progress", "pending_countersign"];

export default async function AdmissionPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ tab?: string }> }) {
  const ctx = await requireClinic({ permission: "inpatient:read", module: "inpatient" });
  const { id } = await params;
  const { tab: raw } = await searchParams;
  if (!z.uuid().safeParse(id).success) notFound();
  // The ward chart and clearances below belong to the HMS inpatient module, which wins when both are on the plan.
  if (!hasModule(ctx, "hms_inpatient")) return <BasicAdmission ctx={ctx} id={id} />;
  const today = todayInTimeZone(ctx.timezone);
  const transfers = hasModule(ctx, "hms_transfers");
  const approvals = hasModule(ctx, "hms_approvals");
  const tabs = TABS.filter(([k]) => k !== "transfers" || transfers);
  const changeBed = !transfers && can(ctx, "inpatient:admit");
  const data = await withClinic({ clinicId: ctx.clinicId, userId: ctx.userId }, async (tx) => {
    const admission = await getAdmission(tx, id, today);
    if (!admission) return null;
    const header = await wardHeader(tx, ctx.clinicId, id, today);
    if (!header) return null;
    const tab = tabs.find(([k]) => k === raw)?.[0] ?? (header.isIcu ? "icu" : "overview");
    const chart = await chartData(tx, { admissionId: id, erVisitId: header.details.erVisitId });
    const last = chart.vitals.find((v) => !v.enteredInError && !v.unableReason);
    return {
      vitalsDue: !last || new Date().getTime() - last.recordedAt.getTime() > header.vitalsHours * 3_600_000,
      tab,
      admission,
      header,
      bill: (await admissionBill(tx, id))!,
      summary: await getSummary(tx, id),
      discharge: await dischargeView(tx, ctx.clinicId, id),
      chart,
      transfers: tab === "transfers" || tab === "overview" ? await admissionTransfers(tx, id) : [],
      insuranceCases: tab === "overview" ? await casesForAdmission(tx, id) : [],
      events: tab === "timeline" ? await timeline(tx, { admissionId: id }) : [],
      board: changeBed ? await bedBoardData(tx, ctx.clinicId, today) : [],
      staff: await clinicalStaff(tx),
      cfg: await getHospitalSettings(tx, ctx.clinicId),
      currency: (await getClinicSettings(tx, ctx.clinicId)).currency,
    };
  });
  if (!data) notFound();
  const { admission, bill, header, chart, tab } = data;
  const money = (v: string) => formatMoney(v, data.currency);
  const admitted = admission.status === "admitted";
  const localNowValue = localNow(ctx.timezone);
  const canBill = can(ctx, "inpatient:bill");
  const canAdjust = can(ctx, "inpatient:adjust");
  const nurse = can(ctx, "nursing:care");
  const doctor = can(ctx, "order:write");
  const manage = can(ctx, "inpatient:admit");
  const current = bill.beds.find((b) => !b.endedAt);
  const billStatus = data.discharge.details.billStatus;
  const billLocked = ["frozen", "finalised", "credit_approved"].includes(billStatus);
  const due = bill.balance > 0 ? bill.totals.balance : null;
  const common = { chart: { admissionId: id }, data: chart, tz: ctx.timezone, now: localNowValue, open: admitted, nurse, doctor };
  const d = header.details;
  const bedText = header.bed ? `${header.bed.ward} · ${header.bed.code}` : current ? current.bedLabel : "No bed";
  const consents = header.consents;
  const openAlerts = chart.alerts.filter((a) => a.status !== "closed").length;
  const dueDoses = chart.doses.filter((x) => x.state === "due" || x.state === "overdue");
  const latest = chart.vitals.find((v) => !v.enteredInError && !v.unableReason);

  const flags = (
    <div className="flex flex-wrap items-center gap-1.5">
      {header.allergies.length > 0 ? (
        <StatusBadge tone="danger">Allergy: {header.allergies.map((a) => a.substance).join(", ")}</StatusBadge>
      ) : (
        <StatusBadge tone="neutral">No known allergy</StatusBadge>
      )}
      {d.isolationType && <StatusBadge tone="warning">Isolation: {labelOf(ISOLATION_TYPES, d.isolationType)}</StatusBadge>}
      {d.fallRisk && <StatusBadge tone="warning">Fall risk</StatusBadge>}
      {d.isCritical && <StatusBadge tone="danger">Critical</StatusBadge>}
      {d.isMlc && <StatusBadge tone="danger">MLC</StatusBadge>}
      {openAlerts > 0 && <StatusBadge tone="danger">{`${openAlerts} open alert${openAlerts > 1 ? "s" : ""}`}</StatusBadge>}
      {header.openTransfer && <StatusBadge tone="info">Transfer: {TRANSFER_STATUS_LABELS[header.openTransfer.status]}</StatusBadge>}
      {canBill && due && <StatusBadge tone="warning">Balance {money(due)}</StatusBadge>}
      {header.stage === "awaiting_arrival" && <StatusBadge tone="info">Not yet received on the ward</StatusBadge>}
      {["discharge_planned", "discharge_ordered", "discharged", "closed"].includes(header.stage) && <StatusBadge tone="warning">{STAGE_LABEL[header.stage]}{d.plannedDischargeDate && header.stage === "discharge_planned" ? ` ${d.plannedDischargeDate}` : ""}</StatusBadge>}
    </div>
  );

  return (
    <PageShell width="wide">
      <Link href="/inpatient" className="inline-flex items-center gap-1.5 text-sm text-zinc-500 hover:text-zinc-900 dark:hover:text-white">
        <ArrowLeft className="h-4 w-4" /> Inpatients
      </Link>
      <div className="sticky top-0 z-20 -mx-2 rounded-2xl bg-white/90 px-2 pb-2 backdrop-blur dark:bg-zinc-950/90">
        <PageHeader
          icon={BedDouble}
          eyebrow={<span className="font-mono normal-case tracking-normal">{admission.number} · {admission.patient.mrn}</span>}
          title={admission.patient.name}
          description={`${admission.patient.age !== null ? `${admission.patient.age} y` : "Age unknown"} · ${admission.patient.sex ?? ""} · ${bedText} · ${admission.doctorName} · day ${header.day} · admitted ${formatDateTime(admission.admittedAt, ctx.timezone)} (${formatRelative(admission.admittedAt)})`}
          actions={
            <>
              <StatusBadge tone={admitted ? "accent" : "neutral"}>{admitted ? "Admitted" : "Discharged"}</StatusBadge>
              {admitted && changeBed && !["discharge_ordered", "discharged"].includes(header.stage) && (
                <TransferDialog
                  admissionId={id}
                  now={toZonedDateTime(new Date(), ctx.timezone)}
                  beds={data.board.filter((b) => b.status === "vacant_ready").map((b) => ({ value: b.id, label: `${b.ward} / ${b.code} · ${b.category} · ${money(b.dailyRate)} a day` }))}
                />
              )}
              {admitted && transfers && doctor && !header.openTransfer && (
                <SpecDialog
                  label={<><ArrowRightLeft className="h-4 w-4" /> Transfer</>}
                  title="Transfer order"
                  description="Bed management reserves the new bed; the sending nurse hands over; the receiving nurse accepts. Orders follow the patient."
                  action={requestTransferAction}
                  hidden={{ admissionId: id }}
                  wide
                  fields={[
                    { name: "transferType", label: "Type", type: "select", options: TRANSFER_TYPES, required: true, half: true },
                    { name: "reason", label: "Reason", type: "select", options: TRANSFER_REASONS, required: true, half: true },
                    { name: "wardType", label: "Move to ward type", type: "select", options: WARD_TYPE_OPTIONS, half: true, hint: "Not needed for a temporary move or leaving the hospital" },
                    { name: "priority", label: "Priority", type: "select", options: PRIORITIES, required: true, defaultValue: "routine", half: true },
                    { name: "note", label: "Note", type: "textarea" },
                    { name: "place", label: "Going to", placeholder: "OT 2 / CT scan / branch name / receiving hospital", hint: "Needed for a temporary move, inter-branch or external referral" },
                    { name: "ambulance", label: "Ambulance details", half: true },
                    { name: "summary", label: "Referral summary", type: "textarea" },
                  ]}
                  successMessage="Transfer requested"
                />
              )}
              {admitted && hasModule(ctx, "hms_emergency") && (
                <SpecDialog
                  label={<><Siren className="h-4 w-4" /> Code</>}
                  variant="danger"
                  title="Raise emergency code"
                  action={raiseCodeAction}
                  hidden={{ admissionId: id, location: bedText }}
                  fields={[{ name: "codeKey", label: "Code", type: "select", required: true, options: data.cfg.codes.map((c) => ({ value: c.key, label: c.name })) }]}
                  navigateTo="/emergency/codes/{id}"
                  successMessage="Code raised"
                />
              )}
              <ButtonLink href={`/inpatient/${id}/wristband`} variant="secondary">
                Wristband
              </ButtonLink>
              <ButtonLink href={`/inpatient/${id}/summary`} variant="secondary">
                <FileText className="h-4 w-4" /> Discharge summary
              </ButtonLink>
            </>
          }
        />
        {flags}
      </div>

      <TabNav tabs={tabs.filter(([k]) => k !== "icu" || header.isIcu || chart.icu.length > 0 || tab === "icu").map(([key, label]) => ({ key, label, href: `/inpatient/${id}?tab=${key}`, badge: key === "mar" && dueDoses.length ? <span className="ml-1 rounded-full bg-amber-100 px-1.5 text-xs text-amber-800">{dueDoses.length}</span> : undefined }))} active={tab} label="Chart sections" />

      {tab === "overview" && (
        <div className="grid gap-6 lg:grid-cols-[1fr_22rem]">
          <div className="min-w-0 space-y-6">
            <AlertsPanel {...common} />
            <Panel title="Today's tasks">
              <ul className="space-y-2 text-sm">
                {dueDoses.map((x) => (
                  <li key={x.id} className="flex items-center justify-between gap-2">
                    <span>
                      Give {x.item} {x.dose ?? ""} {x.route ?? ""} · {formatDateTime(x.dueAt, ctx.timezone)}
                    </span>
                    <StatusBadge tone={x.state === "overdue" ? "danger" : "warning"}>{x.state}</StatusBadge>
                  </li>
                ))}
                {chart.orders
                  .filter((o) => o.orderType !== "medicine" && OPEN_ORDER.includes(o.status))
                  .map((o) => (
                    <li key={o.id} className="flex items-center justify-between gap-2">
                      <span>
                        {labelOf(ORDER_TYPES, o.orderType)}: {o.item}
                      </span>
                      <StatusBadge tone="info">{o.status.replaceAll("_", " ")}</StatusBadge>
                    </li>
                  ))}
                {data.vitalsDue && admitted && (
                  <li className="flex items-center justify-between gap-2">
                    <span>Record vitals (every {header.vitalsHours} h on this ward)</span>
                    <StatusBadge tone="warning">due</StatusBadge>
                  </li>
                )}
                {dueDoses.length === 0 && !chart.orders.some((o) => o.orderType !== "medicine" && OPEN_ORDER.includes(o.status)) && latest && <li className="text-zinc-500">Nothing pending.</li>}
              </ul>
            </Panel>
            <Panel title="Latest vitals" actions={<ButtonLink href={`/inpatient/${id}?tab=vitals`} variant="ghost" size="sm">All vitals</ButtonLink>}>
              {latest ? (
                <DetailList
                  items={[
                    { label: "Time", value: `${formatDateTime(latest.recordedAt, ctx.timezone)} · ${latest.by}` },
                    { label: "Temperature", value: latest.temperature ? `${latest.temperature} °C` : "—" },
                    { label: "Pulse", value: latest.pulse ?? "—" },
                    { label: "BP", value: latest.systolic ? `${latest.systolic}/${latest.diastolic ?? "–"}` : "—" },
                    { label: "Resp. rate", value: latest.respiratoryRate ?? "—" },
                    { label: "SpO2", value: latest.spo2 ? `${latest.spo2} %${latest.oxygenSupport ? ` on ${latest.oxygenSupport.replaceAll("_", " ")}` : ""}` : "—" },
                  ]}
                />
              ) : (
                <p className="text-sm text-zinc-500">No vitals recorded yet.</p>
              )}
            </Panel>
            <Panel title="Problems">
              <DetailList
                items={[
                  { label: "Reason for admission", value: admission.reason },
                  { label: "Diagnosis", value: d.diagnosis ? `${d.diagnosis}${d.icdCode ? ` (${d.icdCode})` : ""}` : "—" },
                  { label: "Speciality", value: d.speciality ?? "—" },
                  { label: "Open care-plan goals", value: chart.plan.filter((p) => p.status === "open").map((p) => p.goal).join("; ") || "—" },
                ]}
              />
            </Panel>
          </div>
          <div className="space-y-6">
            <Panel
              title="Care team"
              actions={
                admitted && manage ? (
                  <span className="flex gap-1">
                    <SpecDialog label="Change consultant" variant="ghost" title="Change consultant" action={changeConsultantAction} hidden={{ admissionId: id }} fields={[{ name: "doctorId", label: "New consultant", type: "select", options: data.staff.doctors, required: true }, { name: "reason", label: "Reason", required: true }]} successMessage="Consultant changed" />
                    <SpecDialog label={<Users className="h-4 w-4" />} variant="ghost" title="Add to care team" action={addCareTeamAction} hidden={{ admissionId: id }} fields={[{ name: "userId", label: "Person", type: "select", options: [...data.staff.doctors, ...data.staff.nurses], required: true }, { name: "role", label: "Role", type: "select", options: TEAM_ROLES, required: true }]} successMessage="Added" />
                  </span>
                ) : undefined
              }
            >
              <ul className="space-y-2 text-sm">
                <li>
                  <span className="font-medium">{admission.doctorName}</span> <span className="text-zinc-500">· consultant</span>
                </li>
                {header.careTeam.map((m) => (
                  <li key={m.userId} className="flex items-center justify-between gap-2">
                    <span>
                      {m.name} <span className="text-zinc-500">· {m.role}</span>
                    </span>
                    {admitted && manage && <ConfirmAction action={removeCareTeamAction} input={{ admissionId: id, userId: m.userId }} trigger="Remove" title="Remove from care team" description={m.name} variant="ghost" />}
                  </li>
                ))}
                {header.nurses.map((n) => (
                  <li key={n.id}>
                    {n.name} <span className="text-zinc-500">· nurse on shift</span>
                  </li>
                ))}
              </ul>
            </Panel>
            <Panel
              title="Safety flags"
              actions={
                admitted && nurse ? (
                  <SpecDialog
                    label="Update"
                    variant="ghost"
                    title="Safety flags"
                    action={wardFlagsAction}
                    hidden={{ admissionId: id }}
                    fields={[
                      { name: "fallRisk", label: "Fall risk", type: "checkbox", placeholder: "Fall risk", defaultValue: d.fallRisk },
                      { name: "isCritical", label: "Critical", type: "checkbox", placeholder: "Critical patient", defaultValue: d.isCritical },
                      { name: "isolationType", label: "Isolation", type: "select", options: ISOLATION_TYPES, defaultValue: d.isolationType },
                    ]}
                    successMessage="Saved"
                  />
                ) : undefined
              }
            >
              <DetailList
                items={[
                  { label: "Allergies", value: header.allergies.length ? header.allergies.map((a) => `${a.substance}${a.reaction ? ` (${a.reaction})` : ""}`).join(", ") : "None known" },
                  { label: "Isolation", value: d.isolationType ? labelOf(ISOLATION_TYPES, d.isolationType) : "No" },
                  { label: "Fall risk", value: d.fallRisk ? "Yes" : "No" },
                  { label: "Medico-legal", value: d.isMlc ? "Yes" : "No" },
                ]}
              />
            </Panel>
            {transfers && data.transfers.filter((t) => !["completed", "rejected", "cancelled"].includes(t.status)).map((t) => (
              <Panel key={t.id} title="Transfer in progress" actions={<ButtonLink href={`/transfers/${t.id}`} variant="ghost" size="sm">Open</ButtonLink>}>
                <p className="text-sm">
                  {labelOf(TRANSFER_TYPES, t.transferType)} · {TRANSFER_STATUS_LABELS[t.status]}
                  {t.toBed ? ` · to ${t.toBed}` : ""}
                </p>
              </Panel>
            ))}
          </div>
        </div>
      )}

      {tab === "vitals" && (
        <>
          <VitalsPanel {...common} />
          <IntakeOutputPanel {...common} />
        </>
      )}
      {tab === "notes" && <NotesPanel {...common} doctor={can(ctx, "er:treat") || doctor} />}
      {tab === "orders" && <OrdersPanel {...common} />}
      {tab === "mar" && <MarPanel {...common} nurses={data.staff.nurses} />}
      {tab === "careplan" && <CarePlanPanel {...common} />}
      {tab === "icu" && <IcuPanel {...common} />}

      {tab === "transfers" && (
        <Panel flush title="Transfers" description="Every bed move of this stay. Open one to reserve the bed, hand over, start the move or accept the patient.">
          <DataTable
            rows={data.transfers}
            rowKey={(t) => t.id}
            empty={<EmptyState icon={ArrowRightLeft} title="No transfers" description="The doctor orders a transfer from the Transfer button above." />}
            columns={[
              { key: "at", header: "Requested", cell: (t) => <Link className="font-medium text-(--accent-solid) hover:underline" href={`/transfers/${t.id}`}>{formatDateTime(t.requestedAt, ctx.timezone)}</Link> },
              { key: "type", header: "Type", cell: (t) => `${labelOf(TRANSFER_TYPES, t.transferType)} · ${labelOf(TRANSFER_REASONS, t.reason)}` },
              { key: "move", header: "Move", cell: (t) => `${t.fromBed ?? "—"} → ${t.toBed ?? (t.destination as { place?: string } | null)?.place ?? "—"}` },
              { key: "st", header: "Status", cell: (t) => <StatusBadge tone={t.status === "completed" ? "success" : ["rejected", "cancelled"].includes(t.status) ? "neutral" : "info"}>{TRANSFER_STATUS_LABELS[t.status]}</StatusBadge> },
            ]}
          />
        </Panel>
      )}

      {tab === "documents" && (
        <div className="grid gap-6 lg:grid-cols-2">
          <Panel
            title="Consents"
            actions={admitted && manage ? <SpecDialog label="Record consent" title="Record consent" action={recordConsentAction} hidden={{ admissionId: id }} fields={[{ name: "type", label: "Consent", type: "select", options: CONSENT_TYPES, required: true }, { name: "status", label: "How", type: "select", required: true, defaultValue: "signed", options: [{ value: "signed", label: "Signed on paper or screen" }, { value: "uploaded", label: "Scanned copy uploaded" }] }]} successMessage="Consent recorded" /> : undefined}
          >
            {consents.length === 0 ? (
              <p className="text-sm text-zinc-500">No consents recorded.</p>
            ) : (
              <ul className="space-y-2 text-sm">
                {consents.map((c) => (
                  <li key={c.type} className="flex items-center justify-between gap-2">
                    <span>
                      {labelOf(CONSENT_TYPES, c.type)} <span className="text-zinc-500">· {formatDateTime(c.at, ctx.timezone)}</span>
                    </span>
                    <span className="flex items-center gap-2">
                      <StatusBadge tone={c.status === "deferred" ? "warning" : "success"}>{c.status}</StatusBadge>
                      {c.status === "deferred" && admitted && manage && <ConfirmAction action={recordConsentAction} input={{ admissionId: id, type: c.type, status: "signed" }} trigger="Mark signed" title="Consent signed" description={labelOf(CONSENT_TYPES, c.type)} variant="ghost" />}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </Panel>
          <Panel title="Identity and attendant">
            <DetailList
              items={[
                { label: "ID proof", value: d.idProofType ? `${d.idProofType.toUpperCase()} ${d.idProofNumber ?? ""}` : <StatusBadge tone="warning">Not recorded</StatusBadge> },
                { label: "ABHA", value: d.abha ?? "—" },
                { label: "Attendant", value: [admission.attendantName, d.attendantRelation, admission.attendantPhone].filter(Boolean).join(" · ") || "—" },
                { label: "Attendant pass", value: d.attendantPass ?? "—" },
                { label: "Payer", value: `${d.payerType}${d.policyNumber ? ` · policy ${d.policyNumber}` : ""}${d.preauthReference ? ` · pre-auth ${d.preauthReference}` : ""}` },
                ...data.insuranceCases.map((c) => ({ label: `Insurance ${c.number}`, value: can(ctx, "insurance:manage") ? <Link className="text-(--accent-solid) hover:underline" href={`/insurance/${c.id}`}>{`${c.payerName} · ${CASE_STATUS_LABELS[c.status] ?? c.status}`}</Link> : `${c.payerName} · ${CASE_STATUS_LABELS[c.status] ?? c.status}` })),
                { label: "Encounter record", value: <Link className="text-(--accent-solid) hover:underline" href={`/encounters/${admission.encounterId}`}>Open</Link> },
              ]}
            />
          </Panel>
        </div>
      )}

      {tab === "discharge" && (
        <DischargeTab
          id={id}
          tz={ctx.timezone}
          admitted={admitted}
          view={data.discharge}
          billStatus={billStatus}
          balance={bill.balance}
          balanceText={money(bill.totals.balance.replace("-", ""))}
          today={today}
          can={{ doctor: can(ctx, "discharge:sign"), bill: canBill, nurse, boss: can(ctx, "approval:decide"), approvals, adjust: canAdjust, perms: Object.fromEntries(Object.entries(CLEARANCE_PERMISSION).map(([k, v]) => [k, can(ctx, v)])) }}
        />
      )}

      {tab === "charges" && (
          <div className="grid gap-6 lg:grid-cols-[1fr_22rem]">
            <div className="min-w-0 space-y-6">
              <Panel flush title="Bed charges" description={`${BILLING_MODE_LABELS[bill.billingMode]}, from the time of admission. Minimum ${bill.minimumHours} hours.${admitted ? " Still running." : ""}`}>
                <DataTable
                  rows={bill.beds}
                  rowKey={(b) => b.id}
                  columns={[
                    {
                      key: "bed",
                      header: "Bed",
                      cell: (b) => (
                        <div>
                          <p className="font-medium text-zinc-900 dark:text-zinc-100">
                            {b.categoryName} · {b.bedLabel}
                          </p>
                          <p className="text-xs text-zinc-500">
                            {formatDateTime(b.startedAt, ctx.timezone)} to {b.endedAt ? formatDateTime(b.endedAt, ctx.timezone) : "now"}
                          </p>
                          {b.overrideReason && <p className="text-xs text-amber-700 dark:text-amber-400">Changed: {b.overrideReason}</p>}
                        </div>
                      ),
                    },
                    { key: "hours", header: "Charged", align: "right", cell: (b) => hoursText(b.hours) },
                    { key: "rate", header: "Per day", align: "right", hideOnMobile: true, cell: (b) => money(b.rate) },
                    { key: "amount", header: "Amount", align: "right", cell: (b) => <span className="font-medium tabular-nums">{money(b.amount)}</span> },
                    ...(canAdjust ? [{ key: "edit", header: "", align: "right" as const, cell: (b: (typeof bill.beds)[number]) => <AdjustBedDialog stayId={b.id} label={b.bedLabel} hours={b.hours} rate={b.rate} /> }] : []),
                  ]}
                />
              </Panel>

              <Panel flush title="Other charges" actions={canBill ? <ChargeDialog admissionId={id} /> : undefined}>
                <DataTable
                  rows={bill.charges}
                  rowKey={(c) => c.id}
                  empty={<EmptyState icon={FileText} title="No other charges" description="Doctor visits, procedures and lab tests go here; pharmacy adds its own." />}
                  columns={[
                    {
                      key: "what",
                      header: "Charge",
                      cell: (c) => (
                        <div className={cn(c.voidedAt && "text-zinc-400 line-through")}>
                          <p className="font-medium">{c.description}</p>
                          <p className="text-xs text-zinc-500">
                            {KIND[c.kind]} · {formatDateTime(c.createdAt, ctx.timezone)}
                          </p>
                        </div>
                      ),
                    },
                    { key: "qty", header: "Qty", align: "right", hideOnMobile: true, cell: (c) => c.quantity },
                    { key: "amount", header: "Amount", align: "right", cell: (c) => <span className={cn("font-medium tabular-nums", c.voidedAt && "text-zinc-400 line-through")}>{money(c.amount)}</span> },
                    ...(canAdjust && !billLocked ? [{ key: "void", header: "", align: "right" as const, cell: (c: (typeof bill.charges)[number]) => (c.voidedAt ? <span className="text-xs text-zinc-500">{c.voidReason}</span> : <VoidChargeDialog chargeId={c.id} label={c.description} />) }] : []),
                    ...(approvals && !canAdjust && canBill && !billLocked ? [{ key: "cancel", header: "", align: "right" as const, cell: (c: (typeof bill.charges)[number]) => (c.voidedAt ? <span className="text-xs text-zinc-500">{c.voidReason}</span> : <SpecDialog label="Request cancel" variant="ghost" title={`Cancel ${c.description}`} description="Goes to the approvals inbox." action={chargeCancelRequestAction} hidden={{ chargeId: c.id }} fields={[{ name: "reason", label: "Reason", type: "select", options: REFUND_REASONS, required: true }]} successMessage={approvals ? "Sent for approval" : "Done"} />) }] : []),
                  ]}
                />
              </Panel>

              <Panel flush title="Payments">
                <DataTable
                  rows={bill.payments}
                  rowKey={(p) => p.id}
                  empty={<EmptyState icon={FileText} title="No payments yet" />}
                  columns={[
                    { key: "number", header: "Receipt", cell: (p) => <span className="font-mono text-sm">{p.number}</span> },
                    { key: "kind", header: "Type", cell: (p) => PAYMENT[p.kind] },
                    { key: "when", header: "When", hideOnMobile: true, cell: (p) => `${formatDateTime(p.receivedAt, ctx.timezone)} · ${p.receivedByName}` },
                    { key: "method", header: "Method", hideOnMobile: true, cell: (p) => p.method.toUpperCase() },
                    { key: "amount", header: "Amount", align: "right", cell: (p) => <span className="font-medium tabular-nums">{p.kind === "refund" ? "− " : ""}{money(p.amount)}</span> },
                  ]}
                />
              </Panel>
            </div>

            <div className="space-y-6">
              <Panel title={admitted ? "Bill so far" : "Final bill"} actions={<StatusBadge tone={billLocked ? "info" : "neutral"}>{BILL_STATUS[billStatus] ?? billStatus}</StatusBadge>}>
                <dl className="space-y-2 text-sm">
                  <Row label="Bed charges" value={money(bill.totals.bed)} />
                  <Row label="Other charges" value={money(bill.totals.charges)} />
                  {toMinor(bill.totals.discount) > 0 && <Row label={`Discount${bill.discountReason ? ` (${bill.discountReason})` : ""}`} value={`− ${money(bill.totals.discount)}`} />}
                  <Row label="Bill amount" value={money(bill.totals.net)} strong />
                  <Row label="Paid" value={money(bill.totals.paid)} />
                  <div className="flex justify-between border-t border-zinc-100 pt-2 text-base font-bold dark:border-zinc-800">
                    <dt>{bill.balance < 0 ? "To refund" : "Balance due"}</dt>
                    <dd className={cn("tabular-nums", bill.balance > 0 && "text-amber-700 dark:text-amber-400")}>{money(bill.totals.balance.replace("-", ""))}</dd>
                  </div>
                </dl>
                <div className="mt-4 flex flex-wrap gap-2">
                  {canBill && <PaymentDialog admissionId={id} balance={bill.totals.balance} discharged={!admitted} />}
                  {(approvals || canAdjust) && canBill && !billLocked && (
                    <SpecDialog
                      label="Discount"
                      variant="secondary"
                      title="Discount"
                      description={approvals ? `Up to ${money(String(data.cfg.rules.discountLimit))} is applied at once by staff who can adjust bills; more goes to the approvals inbox.` : "Applied at once."}
                      action={discountRequestAction}
                      hidden={{ admissionId: id }}
                      fields={[
                        { name: "amount", label: "Discount amount", type: "money", required: true, defaultValue: bill.totals.discount !== "0.00" ? bill.totals.discount : undefined },
                        { name: "reason", label: "Reason", type: "select", options: DISCOUNT_REASONS, required: true },
                      ]}
                      successMessage="Saved"
                    />
                  )}
                  {canBill && bill.balance < 0 && (
                    <SpecDialog
                      label="Refund"
                      variant="secondary"
                      title={approvals ? "Request refund" : "Refund"}
                      description={approvals ? "Goes to the approvals inbox; the refund is recorded when approved." : "Recorded at once."}
                      action={refundRequestAction}
                      hidden={{ admissionId: id }}
                      fields={[
                        { name: "amount", label: "Amount", type: "money", required: true, defaultValue: bill.totals.balance.replace("-", "") },
                        { name: "method", label: "Mode", type: "select", required: true, defaultValue: "cash", options: [{ value: "cash", label: "Cash" }, { value: "upi", label: "UPI" }, { value: "card", label: "Card" }, { value: "bank", label: "Bank transfer" }, { value: "cheque", label: "Cheque" }] },
                        { name: "reason", label: "Reason", type: "select", options: REFUND_REASONS, required: true },
                      ]}
                      successMessage={approvals ? "Sent for approval" : "Done"}
                    />
                  )}
                  {canBill && !billLocked && (admitted ? data.discharge.details.stage === "discharge_ordered" : true) && <ConfirmAction action={freezeBillAction} input={{ admissionId: id }} trigger="Freeze bill" title="Freeze the bill" description="Bed charges stop now and room-rent GST is added. No new charges without reopening." variant="secondary" />}
                  {canBill && billStatus === "frozen" && <ConfirmAction action={finaliseBillAction} input={{ admissionId: id }} trigger="Final bill" title="Finalise the bill" description="The final bill is issued. Collect the balance, refund the excess, or request approval for an unpaid discharge." />}
                  {canBill && billLocked && (approvals || canAdjust) && <SpecDialog label="Reopen" variant="ghost" title="Reopen the bill" description={approvals ? "Goes to the approvals inbox." : "Applied at once."} action={reopenBillAction} hidden={{ admissionId: id }} fields={[{ name: "reason", label: "Reason", type: "select", options: REFUND_REASONS, required: true }]} successMessage={approvals ? "Sent for approval" : "Done"} />}
                  <a href={`/inpatient/${id}/bill`} target="_blank" rel="noopener" className={buttonClass("secondary", "sm")}>
                    <FileDown className="h-4 w-4" /> {admitted ? "Interim bill" : "Final bill"}
                  </a>
                </div>
              </Panel>

              <Panel title="Details">
                <DetailList
                  items={[
                    { label: "Reason", value: admission.reason },
                    { label: "Bed", value: current ? `${current.categoryName} · ${current.bedLabel}` : "—" },
                    { label: "Attendant", value: [admission.attendantName, admission.attendantPhone].filter(Boolean).join(" · ") || "—" },
                    { label: "Discharged", value: admission.dischargedAt ? formatDateTime(admission.dischargedAt, ctx.timezone) : "—" },
                    { label: "Summary", value: data.summary ? (data.summary.status === "signed" ? "Signed" : "Draft") : "Not started" },
                  ]}
                />
              </Panel>
            </div>
          </div>
      )}

      {tab === "timeline" && (
        <Panel title="Timeline" description="Every event and bed movement of the stay.">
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
      {!admitted && (
        <p className="flex items-center gap-2 text-sm text-zinc-500">
          <ShieldAlert className="h-4 w-4" /> Discharged {admission.dischargedAt ? formatDateTime(admission.dischargedAt, ctx.timezone) : ""}: the chart is read-only.
        </p>
      )}
    </PageShell>
  );
}

function Row({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className={cn("flex justify-between gap-3", strong && "font-semibold")}>
      <dt className={strong ? undefined : "text-zinc-500"}>{label}</dt>
      <dd className="tabular-nums">{value}</dd>
    </div>
  );
}

type DischargeProps = {
  id: string;
  tz: string;
  admitted: boolean;
  view: Awaited<ReturnType<typeof dischargeView>>;
  billStatus: string;
  balance: number;
  balanceText: string;
  today: string;
  can: { doctor: boolean; bill: boolean; nurse: boolean; boss: boolean; approvals: boolean; adjust: boolean; perms: Record<string, boolean> };
};

function DischargeTab({ id, tz, admitted, view, billStatus, balance, balanceText, today, can: allowed }: DischargeProps) {
  const d = view.details;
  const stage = d.stage;
  const cleared = view.clearances.length > 0 && view.clearances.every((c) => c.status === "cleared" || c.status === "not_needed");
  const billDone = billStatus === "finalised" || billStatus === "credit_approved";
  const money = billStatus === "credit_approved" || (billDone && balance <= 0);
  const steps = [
    { label: "Discharge planned", done: ["discharge_planned", "discharge_ordered", "discharged", "closed"].includes(stage), note: d.plannedDischargeDate ?? undefined },
    { label: "Discharge ordered", done: ["discharge_ordered", "discharged", "closed"].includes(stage), note: d.dischargeType ? labelOf(DISCHARGE_TYPES, d.dischargeType) : undefined },
    { label: "Clearances", done: cleared || ["discharged", "closed"].includes(stage) },
    { label: "Summary signed", done: view.summary?.status === "signed", note: view.summary?.signedByName ?? undefined },
    { label: "Bill finalised", done: billDone, note: BILL_STATUS[billStatus] },
    { label: "Financially cleared", done: money, note: balance > 0 ? `${balanceText} due` : balance < 0 ? `${balanceText} to refund` : undefined },
    { label: "Patient left", done: !!d.leftAt, note: d.leftAt ? formatDateTime(d.leftAt, tz) : undefined },
    { label: "Closed", done: stage === "closed" },
  ];
  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_22rem]">
      <div className="min-w-0 space-y-6">
        <Panel
          title="Discharge"
          description="Clearances run in parallel: billing and insurance do not wait for one another."
          actions={
            <span className="flex flex-wrap gap-2">
              {admitted && allowed.doctor && ["in_ward", "awaiting_arrival"].includes(stage) && (
                <SpecDialog label="Plan discharge" title="Plan discharge" description="The bed turns amber; the billing desk and insurance are told." action={planDischargeAction} hidden={{ admissionId: id }} fields={[{ name: "date", label: "Planned date", type: "date", required: true, defaultValue: today, min: today }, { name: "note", label: "Note" }]} successMessage="Discharge planned" />
              )}
              {admitted && allowed.doctor && ["in_ward", "discharge_planned"].includes(stage) && (
                <SpecDialog
                  label="Order discharge"
                  variant="primary"
                  title="Order discharge"
                  description="Opens the clearance checklist and sends tasks to each department."
                  action={orderDischargeAction}
                  hidden={{ admissionId: id }}
                  fields={[
                    { name: "type", label: "Discharge type", type: "select", options: DISCHARGE_TYPES, required: true, defaultValue: "recovered" },
                    { name: "note", label: "Note" },
                    { name: "lamaFormSigned", label: "LAMA", type: "checkbox", placeholder: "LAMA form signed (LAMA only)" },
                  ]}
                  successMessage="Discharge ordered"
                />
              )}
              {admitted && allowed.doctor && ["discharge_planned", "discharge_ordered"].includes(stage) && !["frozen", "finalised", "credit_approved"].includes(billStatus) && (
                <SpecDialog label="Withdraw" variant="ghost" title="Withdraw discharge" action={cancelDischargeAction} hidden={{ admissionId: id }} fields={[{ name: "reason", label: "Reason", required: true }]} danger successMessage="Discharge withdrawn" />
              )}
            </span>
          }
        >
          <ol className="grid gap-2 sm:grid-cols-2">
            {steps.map((s, i) => (
              <li key={s.label} className={cn("flex items-center gap-3 rounded-lg border px-3 py-2 text-sm", s.done ? "border-emerald-200 bg-emerald-50 dark:border-emerald-900 dark:bg-emerald-950/40" : "border-zinc-200 dark:border-zinc-800")}>
                <span className={cn("flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-semibold", s.done ? "bg-emerald-600 text-white" : "bg-zinc-200 text-zinc-600 dark:bg-zinc-800")}>{i + 1}</span>
                <span>
                  <span className="font-medium">{s.label}</span>
                  {s.note && <span className="block text-xs text-zinc-500">{s.note}</span>}
                </span>
              </li>
            ))}
          </ol>
        </Panel>

        <Panel flush title="Clearances" description="Each department marks its row cleared or raises an issue.">
          <DataTable
            rows={view.clearances}
            rowKey={(c) => c.id}
            empty={<EmptyState icon={FileText} title="No clearances yet" description="They open when the doctor orders the discharge." />}
            columns={[
              { key: "dep", header: "Department", cell: (c) => <span className="font-medium">{labelOf(CLEARANCE_DEPARTMENTS, c.department)}</span> },
              { key: "st", header: "Status", cell: (c) => <StatusBadge tone={c.status === "cleared" ? "success" : c.status === "issue" ? "danger" : c.status === "not_needed" ? "neutral" : "warning"}>{c.status.replace("_", " ")}</StatusBadge> },
              { key: "note", header: "Note", cell: (c) => <span className="text-sm text-zinc-600 dark:text-zinc-400">{c.note ?? ""}</span> },
              {
                key: "x",
                header: "",
                align: "right",
                cell: (c) =>
                  stage === "discharge_ordered" && (allowed.perms[c.department] || allowed.boss) && c.status !== "cleared" ? (
                    <span className="flex justify-end gap-1">
                      {c.department === "doctor" ? (
                        <ButtonLink href={`/inpatient/${id}/summary`} variant="secondary" size="sm">Summary</ButtonLink>
                      ) : (
                        <ConfirmAction action={clearanceAction} input={{ admissionId: id, department: c.department, status: "cleared" }} trigger="Cleared" title={`Clear ${labelOf(CLEARANCE_DEPARTMENTS, c.department)}`} description="Mark this department cleared." variant="ghost" />
                      )}
                      <SpecDialog label="Issue" variant="ghost" title="Raise issue" action={clearanceAction} hidden={{ admissionId: id, department: c.department, status: "issue" }} fields={[{ name: "note", label: "Issue", required: true }]} successMessage="Issue raised" />
                      <ConfirmAction action={clearanceAction} input={{ admissionId: id, department: c.department, status: "not_needed" }} trigger="N/A" title="Not needed" description="Nothing to clear for this department." variant="ghost" />
                    </span>
                  ) : null,
              },
            ]}
          />
        </Panel>
      </div>

      <div className="space-y-6">
        <Panel title="Summary and bill">
          <DetailList
            items={[
              { label: "Discharge summary", value: <Link className="text-(--accent-solid) hover:underline" href={`/inpatient/${id}/summary`}>{view.summary ? (view.summary.status === "signed" ? "Signed" : "Draft") : "Not started"}</Link> },
              { label: "Bill", value: <Link className="text-(--accent-solid) hover:underline" href={`/inpatient/${id}?tab=charges`}>{BILL_STATUS[billStatus] ?? billStatus}</Link> },
              { label: balance < 0 ? "To refund" : "Balance", value: balanceText },
            ]}
          />
          {allowed.bill && (allowed.approvals || allowed.adjust) && billStatus === "finalised" && balance > 0 && (
            <div className="mt-4">
              <SpecDialog label={allowed.approvals ? "Request unpaid discharge" : "Allow unpaid discharge"} variant="ghost" title="Discharge with balance unpaid" description={allowed.approvals ? "Goes to the approvals inbox." : "Applied at once: the patient can leave with the balance unpaid."} action={unpaidDischargeAction} hidden={{ admissionId: id }} fields={[{ name: "reason", label: "Reason", required: true }]} successMessage={allowed.approvals ? "Sent for approval" : "Done"} />
            </div>
          )}
        </Panel>
        <Panel title="Patient leaves">
          {d.leftAt ? (
            <div className="space-y-3 text-sm">
              <p>
                Left {formatDateTime(d.leftAt, tz)} · gate pass <span className="font-mono">{d.gatePass}</span>
              </p>
              <a href={`/inpatient/${id}/gate-pass`} target="_blank" rel="noopener" className={buttonClass("secondary", "sm")}>
                Print gate pass
              </a>
              {allowed.bill && stage === "discharged" && <ConfirmAction action={closeStayAction} input={{ admissionId: id }} trigger="Close stay" title="Close the stay" description="Payments, claim and documents are complete." variant="secondary" />}
            </div>
          ) : stage === "discharge_ordered" && allowed.nurse ? (
            <SpecDialog
              label="Mark patient left"
              variant="primary"
              title="Patient leaving"
              description="Needs every clearance, a final bill and the balance settled (or approved)."
              action={markLeftAction}
              hidden={{ admissionId: id }}
              fields={[{ name: "checklist", label: "Nursing checklist", type: "checks", options: LEAVE_CHECKS }]}
              successMessage="Discharged"
            />
          ) : (
            <p className="text-sm text-zinc-500">After the discharge is ordered and cleared.</p>
          )}
        </Panel>
      </div>
    </div>
  );
}
