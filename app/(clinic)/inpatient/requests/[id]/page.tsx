import Link from "next/link";
import { notFound } from "next/navigation";
import { randomUUID } from "node:crypto";
import { ArrowLeft, BedDouble, ClipboardList, HandCoins, Receipt } from "lucide-react";
import { DetailList, EmptyState, PageHeader, PageShell, Panel } from "@/components/app/page";
import { DataTable } from "@/components/app/data-table";
import { StatusBadge } from "@/components/app/status-badge";
import { ConfirmAction } from "@/components/app/dialogs";
import { SpecDialog, type FieldSpec } from "@/components/hospital/spec-form";
import { can, hasModule, requireClinic } from "@/lib/auth/clinic-session";
import { withClinic } from "@/lib/db";
import { formatDate, formatDateTime } from "@/lib/format";
import { formatMoney } from "@/lib/money";
import { todayInTimeZone } from "@/lib/time";
import { getClinicSettings } from "@/features/settings/settings.service";
import { listBedCategories } from "@/features/inpatient/inpatient.service";
import { timeline } from "@/features/hospital/common.service";
import { listPackages } from "@/features/hospital/setup.service";
import { bedOptions, getRequest } from "@/features/hospital/requests.service";
import { localNow } from "@/features/hospital/staff-options";
import {
  acceptEstimateAction,
  admitFromRequestAction,
  cancelRequestAction,
  depositAction,
  estimateAction,
  payerStatusAction,
  refundDepositAction,
  releaseReservationAction,
  reserveBedAction,
  submitRequestAction,
  waitlistAction,
} from "@/features/hospital/requests.actions";
import {
  ADMISSION_TYPES,
  CANCEL_REASONS,
  CONSENT_TYPES,
  ID_PROOFS,
  ISOLATION_TYPES,
  PATIENT_NEEDS,
  PAYER_TYPES,
  PRIORITIES,
  RELATIONS,
  REQUEST_STATUS_LABELS,
  SPECIALITIES,
  WARD_TYPE_OPTIONS,
  labelOf,
} from "@/features/hospital/lists";
import { REQUEST_STATUS_TONE } from "../fields";

export const metadata = { title: "Admission request" };

const PAYER_STATUSES = [
  { value: "checking", label: "Checking eligibility" },
  { value: "eligible", label: "Eligible" },
  { value: "not_eligible", label: "Not eligible" },
  { value: "preauth_pending", label: "Pre-auth pending" },
  { value: "approved", label: "Pre-auth approved" },
  { value: "query", label: "Query raised" },
  { value: "rejected", label: "Rejected" },
];
const MODES = [
  { value: "cash", label: "Cash" },
  { value: "upi", label: "UPI" },
  { value: "card", label: "Card" },
  { value: "bank", label: "Bank transfer" },
  { value: "cheque", label: "Cheque" },
];

/** One key per page view: a double-click on Save records one deposit. */
const freshKey = () => randomUUID();

export default async function RequestPage({ params }: { params: Promise<{ id: string }> }) {
  const ctx = await requireClinic({ permission: "inpatient:read", module: "hms_requests" });
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const today = todayInTimeZone(ctx.timezone);
  const now = localNow(ctx.timezone);
  const data = await withClinic({ clinicId: ctx.clinicId, userId: ctx.userId }, async (tx) => {
    const r = await getRequest(tx, id, today);
    if (!r) return null;
    const open = ["requested", "awaiting_bed"].includes(r.status) || r.status === "draft";
    return {
      r,
      beds: open && r.status !== "draft" && can(ctx, "bed:manage") ? await bedOptions(tx, ctx.clinicId, id, today) : [],
      categories: (await listBedCategories(tx)).filter((c) => c.isActive),
      packages: (await listPackages(tx)).filter((p) => p.isActive),
      events: await timeline(tx, { subjectId: id }),
      currency: (await getClinicSettings(tx, ctx.clinicId)).currency,
      depositKey: freshKey(),
    };
  });
  if (!data) notFound();
  const { r } = data;
  const money = (x: string | number) => formatMoney(String(x), data.currency);
  const closed = ["admitted", "cancelled", "no_show"].includes(r.status);
  const estimate = r.estimate as { categoryName: string; packageName: string | null; days: number; source: string; lines: { label: string; amount: string }[]; total: string; deposit: string } | null;
  const mismatch = r.mismatch as { bedId: string; items: { text: string; approval: string }[]; approvalId?: string } | null;
  const emergency = r.admissionType === "emergency";

  const admitFields: FieldSpec[] = [
    { name: "admittedAt", label: "Admission time", type: "datetime", required: true, defaultValue: now, max: now, half: true },
    { name: "backdateReason", label: "Back-dating reason", hint: "Needed if more than an hour ago", half: true },
    { name: "attendantName", label: "Attendant name", half: true },
    { name: "attendantPhone", label: "Attendant phone", type: "tel", half: true },
    { name: "attendantRelation", label: "Relation", type: "select", options: RELATIONS, half: true },
    { name: "idProofType", label: "ID proof", type: "select", options: ID_PROOFS, half: true },
    { name: "idProofNumber", label: "ID number", half: true },
    { name: "abha", label: "ABHA number", half: true },
    ...(r.payerType !== "self"
      ? [
          { name: "policyNumber", label: "Policy / member number", half: true },
          { name: "preauthReference", label: "Pre-auth reference", half: true },
        ]
      : []),
    { name: "consents", label: "Consents signed", type: "checks", options: CONSENT_TYPES, defaultValue: emergency ? [] : ["general"] },
    { name: "deferredConsents", label: "Consents deferred (patient unable now)", type: "checks", options: CONSENT_TYPES },
    { name: "depositWaiverReason", label: "Deposit / ID waiver reason", hint: emergency ? "Not needed for emergencies" : "Only if the deposit or ID is not available" },
  ];

  const headerActions: React.ReactNode[] = [];
  if (r.status === "draft" && can(ctx, "inpatient:admit")) headerActions.push(<ConfirmAction key="submit" action={submitRequestAction} input={{ id }} trigger="Send to bed management" title="Send the request?" description="Bed management is notified." variant="primary" />);
  if (r.status === "bed_reserved" && can(ctx, "inpatient:admit"))
    headerActions.push(<SpecDialog key="admit" label={<><BedDouble className="h-4 w-4" /> Admit now</>} variant="primary" title={`Admit to bed ${r.bedCode}`} description={emergency ? "Emergency: no deposit or ID needed now; consents can be deferred." : "Deposits move to the bill as advances."} action={admitFromRequestAction} hidden={{ id }} wide fields={admitFields} navigateTo="/inpatient/{id}" successMessage="Patient admitted" />);
  if (!closed && can(ctx, "inpatient:admit"))
    headerActions.push(
      <SpecDialog key="cancel" label="Cancel" variant="ghost" title="Cancel the request" action={cancelRequestAction} hidden={{ id }} fields={[{ name: "reason", label: "Reason", type: "select", options: CANCEL_REASONS, required: true }, { name: "noShow", label: "No show", type: "checkbox", placeholder: "The patient did not turn up (no show)" }]} danger />,
    );

  return (
    <PageShell width="wide">
      <Link href="/inpatient/requests" className="inline-flex items-center gap-1 text-sm text-zinc-500 hover:text-zinc-800">
        <ArrowLeft className="h-4 w-4" /> Admission requests
      </Link>
      <PageHeader
        icon={ClipboardList}
        eyebrow={`${r.number} · ${labelOf(ADMISSION_TYPES, r.admissionType)}`}
        title={r.name}
        description={[r.patient.mrn, r.age != null ? `${r.age} y` : null, r.patient.sex, r.reason].filter(Boolean).join(" · ")}
        actions={<div className="flex flex-wrap justify-end gap-2">{headerActions}</div>}
      />
      <div className="flex flex-wrap gap-2">
        <StatusBadge tone={REQUEST_STATUS_TONE[r.status] ?? "neutral"}>{REQUEST_STATUS_LABELS[r.status] ?? r.status}</StatusBadge>
        <StatusBadge tone={r.priority === "immediate" ? "danger" : r.priority === "urgent" ? "warning" : "neutral"}>{labelOf(PRIORITIES, r.priority)}</StatusBadge>
        {r.waitlisted && <StatusBadge tone="warning">Waitlist</StatusBadge>}
        {r.isolationType && <StatusBadge tone="warning">{`Isolation: ${labelOf(ISOLATION_TYPES, r.isolationType)}`}</StatusBadge>}
        {r.erVisitId && hasModule(ctx, "hms_emergency") && <Link href={`/emergency/${r.erVisitId}`}><StatusBadge tone="danger">From ER</StatusBadge></Link>}
        {r.admissionId && <Link href={`/inpatient/${r.admissionId}`}><StatusBadge tone="success">Open admission</StatusBadge></Link>}
        {r.cancelReason && <StatusBadge tone="neutral">{labelOf(CANCEL_REASONS, r.cancelReason)}</StatusBadge>}
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <Panel title="Request">
          <DetailList
            items={[
              { label: "Doctor", value: r.doctorName },
              { label: "Speciality", value: labelOf(SPECIALITIES, r.speciality) },
              { label: "Ward type", value: labelOf(WARD_TYPE_OPTIONS, r.wardType) },
              { label: "Diagnosis", value: [r.diagnosis, r.icdCode].filter(Boolean).join(" · ") || "—" },
              { label: "Needs", value: ((r.needs as string[]) ?? []).map((n) => labelOf(PATIENT_NEEDS, n)).join(", ") || "—" },
              { label: "Expected", value: r.expectedDate ? `${formatDate(r.expectedDate, ctx.timezone)} · ${r.expectedDays ?? "?"} day(s)` : r.expectedDays ? `${r.expectedDays} day(s)` : "—" },
              { label: "Raised", value: formatDateTime(r.createdAt, ctx.timezone) },
            ]}
          />
        </Panel>
        <Panel
          title="Payer"
          actions={r.payerType !== "self" && !closed && can(ctx, "inpatient:admit") ? <SpecDialog label="Update status" title="Payer status" action={payerStatusAction} hidden={{ id }} fields={[{ name: "payerStatus", label: "Status", type: "select", options: PAYER_STATUSES, required: true, defaultValue: r.payerStatus }]} /> : undefined}
        >
          <DetailList
            items={[
              { label: "Who pays", value: labelOf(PAYER_TYPES, r.payerType) },
              { label: "Payer", value: r.payerName ?? "—" },
              { label: "Status", value: r.payerType === "self" ? "Self pay" : (PAYER_STATUSES.find((s) => s.value === r.payerStatus)?.label ?? r.payerStatus) },
            ]}
          />
          {emergency && r.payerType !== "self" && <p className="mt-3 text-xs text-zinc-500">Emergency: admission goes ahead while the payer is checked.</p>}
          {r.payerType !== "self" && can(ctx, "insurance:manage") && (
            <Link href="/insurance" className="mt-3 inline-block text-sm text-(--accent-solid) hover:underline">
              Check eligibility and pre-auth on the insurance desk
            </Link>
          )}
        </Panel>

        <Panel
          title="Estimate"
          description={estimate ? `${estimate.categoryName}${estimate.packageName ? ` · ${estimate.packageName}` : ""} · ${estimate.days} day(s) · ${estimate.source}` : "Bed, nursing and visits for the expected stay at the applicable tariff."}
          actions={
            !closed && can(ctx, "inpatient:bill") ? (
              <div className="flex gap-2">
                <SpecDialog
                  label={estimate ? "Redo estimate" : "Make estimate"}
                  title="Estimate"
                  action={estimateAction}
                  hidden={{ id }}
                  fields={[
                    { name: "categoryId", label: "Bed category", type: "select", options: data.categories.map((c) => ({ value: c.id, label: c.name })), required: true, defaultValue: r.categoryId, half: true },
                    { name: "days", label: "Days", type: "number", required: true, defaultValue: r.expectedDays ?? 3, half: true },
                    { name: "packageId", label: "Package", type: "select", options: data.packages.map((p) => ({ value: p.id, label: `${p.name} (${p.days} d)` })), half: true },
                    { name: "procedures", label: "Procedures and consumables", type: "money", half: true },
                  ]}
                />
                {estimate && !r.estimateAcceptedAt && <ConfirmAction action={acceptEstimateAction} input={{ id }} trigger="Patient accepts" title="Estimate accepted?" description={`The patient or family has seen and accepted ${money(estimate.total)}.`} variant="primary" />}
              </div>
            ) : undefined
          }
        >
          {estimate ? (
            <div className="space-y-1 text-sm">
              {estimate.lines.map((l) => (
                <div key={l.label} className="flex justify-between">
                  <span>{l.label}</span>
                  <span className="tabular-nums">{money(l.amount)}</span>
                </div>
              ))}
              <div className="flex justify-between border-t border-zinc-200 pt-1 font-semibold dark:border-zinc-700">
                <span>Total (estimate)</span>
                <span className="tabular-nums">{money(estimate.total)}</span>
              </div>
              <div className="flex justify-between text-zinc-500">
                <span>Deposit asked</span>
                <span className="tabular-nums">{money(estimate.deposit)}</span>
              </div>
              <div className="pt-2">{r.estimateAcceptedAt ? <StatusBadge tone="success">{`Accepted ${formatDateTime(r.estimateAcceptedAt, ctx.timezone)}`}</StatusBadge> : <StatusBadge tone="warning">Not accepted yet</StatusBadge>}</div>
            </div>
          ) : (
            <p className="text-sm text-zinc-500">No estimate yet.</p>
          )}
        </Panel>

        <Panel
          flush
          title="Deposits"
          description={`Received ${money(r.depositTotal)}${r.depositRefunded ? " · refunded" : ""}`}
          actions={
            can(ctx, "inpatient:bill") ? (
              !closed ? (
                <SpecDialog
                  label={<><HandCoins className="h-4 w-4" /> Take deposit</>}
                  title="Take deposit"
                  action={depositAction}
                  hidden={{ id, idempotencyKey: data.depositKey }}
                  fields={[
                    { name: "amount", label: "Amount", type: "money", required: true, defaultValue: estimate?.deposit && Number(estimate.deposit) > 0 ? estimate.deposit : null, half: true },
                    { name: "method", label: "Mode", type: "select", options: MODES, required: true, defaultValue: "cash", half: true },
                    { name: "reference", label: "Transaction reference", hint: "Needed for UPI, card, bank and cheque" },
                  ]}
                  successMessage="Deposit received"
                />
              ) : r.deposits.some((d) => !d.paymentId) && r.status !== "admitted" && !r.depositRefunded ? (
                <ConfirmAction action={refundDepositAction} input={{ id }} trigger="Refund deposit" title="Refund the deposit?" description={`Return ${money(r.depositTotal)} to the patient and record it.`} destructive />
              ) : undefined
            ) : undefined
          }
        >
          <DataTable
            rows={r.deposits}
            rowKey={(d) => d.id}
            empty={<EmptyState icon={Receipt} title="No deposit" description={emergency ? "Not needed before an emergency admission." : undefined} />}
            columns={[
              { key: "no", header: "Receipt", cell: (d) => <span className="font-mono">{d.receiptNumber}</span> },
              { key: "at", header: "Received", cell: (d) => formatDateTime(d.receivedAt, ctx.timezone) },
              { key: "m", header: "Mode", cell: (d) => `${MODES.find((m) => m.value === d.method)?.label ?? d.method}${d.reference ? ` · ${d.reference}` : ""}` },
              { key: "a", header: "Amount", align: "right", cell: (d) => money(d.amount) },
              { key: "s", header: "", cell: (d) => (d.paymentId ? <StatusBadge tone="success">On the bill</StatusBadge> : null) },
            ]}
          />
        </Panel>
      </div>

      {r.status === "bed_reserved" && (
        <Panel title={`Bed ${r.bedCode} reserved`} description={r.reservedUntil ? `Held until ${formatDateTime(r.reservedUntil, ctx.timezone)}; after that it goes back to the pool.` : undefined} actions={can(ctx, "bed:manage") ? <SpecDialog label="Release bed" variant="ghost" title="Release the reservation" action={releaseReservationAction} hidden={{ id }} fields={[{ name: "reason", label: "Reason", required: true }]} /> : undefined}>
          {mismatch?.items?.length ? <p className="text-sm text-amber-700">Placed despite: {mismatch.items.map((m) => m.text).join("; ")}</p> : <p className="text-sm text-zinc-500">The bed suits the patient. Admit when they arrive.</p>}
        </Panel>
      )}

      {data.beds.length > 0 || (["requested", "awaiting_bed"].includes(r.status) && can(ctx, "bed:manage")) ? (
        <Panel
          flush
          title="Choose a bed"
          description={`Vacant and ready beds, best match first. A mismatch needs a reason${hasModule(ctx, "hms_approvals") ? " and approval, except in an emergency" : ""}.`}
          actions={r.status !== "awaiting_bed" || !r.waitlisted ? <ConfirmAction action={waitlistAction} input={{ id }} trigger="No suitable bed: waitlist" title="Put on the waitlist?" description="Bed management sees it as waiting for a bed." variant="ghost" /> : undefined}
        >
          {mismatch?.approvalId && r.status !== "bed_reserved" && (
            <div className="mx-6 mt-4 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-800">
              Waiting for approval to use the bed with: {mismatch.items.map((m) => m.text).join("; ")}. <Link className="underline" href="/approvals">Approvals inbox</Link>
            </div>
          )}
          <DataTable
            rows={data.beds}
            rowKey={(b) => b.id}
            empty={<EmptyState icon={BedDouble} title="No vacant ready beds" description="Waitlist the request; it is offered the next bed that suits." />}
            columns={[
              { key: "code", header: "Bed", cell: (b) => <span className="font-mono font-semibold">{b.code}</span> },
              { key: "where", header: "Ward / room", cell: (b) => [b.ward, b.room].filter(Boolean).join(" · ") },
              { key: "cat", header: "Category", hideOnMobile: true, cell: (b) => `${b.category} · ${money(b.dailyRate)}` },
              { key: "fit", header: "Fit", cell: (b) => (b.mismatches.length === 0 ? <StatusBadge tone="success">Suits</StatusBadge> : <span className="flex flex-wrap gap-1">{b.mismatches.map((m) => <StatusBadge key={m.text} tone={m.approval === "none" ? "warning" : "danger"}>{m.text}</StatusBadge>)}</span>) },
              {
                key: "act",
                header: "",
                align: "right",
                cell: (b) => (
                  <SpecDialog
                    label={b.approval === "none" || !hasModule(ctx, "hms_approvals") ? "Reserve" : "Reserve (approval)"}
                    variant={b.mismatches.length === 0 ? "primary" : "secondary"}
                    title={`Reserve bed ${b.code}`}
                    description={b.mismatches.length ? `Does not suit: ${b.mismatches.map((m) => m.text).join("; ")}` : undefined}
                    action={reserveBedAction}
                    hidden={{ id, bedId: b.id }}
                    fields={[
                      { name: "holdMinutes", label: "Hold for (minutes)", type: "number", placeholder: "Default from setup", half: true },
                      ...(b.approval !== "none" ? [{ name: "overrideReason", label: emergency ? "Reason (emergency placement)" : hasModule(ctx, "hms_approvals") ? "Reason (sent for approval)" : "Reason", required: true }] : []),
                    ]}
                  />
                ),
              },
            ]}
          />
        </Panel>
      ) : null}

      <Panel title="Timeline">
        {data.events.length === 0 ? (
          <p className="text-sm text-zinc-500">Nothing yet.</p>
        ) : (
          <ol className="space-y-2">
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
    </PageShell>
  );
}
