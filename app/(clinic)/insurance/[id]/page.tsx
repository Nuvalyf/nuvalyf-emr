import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, FilePlus2, ShieldCheck } from "lucide-react";
import { DetailList, EmptyState, PageHeader, PageShell, Panel } from "@/components/app/page";
import { StatusBadge } from "@/components/app/status-badge";
import { ConfirmAction } from "@/components/app/dialogs";
import { SpecDialog, type FieldSpec } from "@/components/hospital/spec-form";
import { requireClinic } from "@/lib/auth/clinic-session";
import { withClinic } from "@/lib/db";
import { formatDateTime, formatRelative } from "@/lib/format";
import { formatMoney, fromMinor, toMinor } from "@/lib/money";
import { getClinicSettings } from "@/features/settings/settings.service";
import { CASE_STEPS, getCase } from "@/features/hospital/insurance.service";
import { assignCaseAction, cancelCaseAction, caseDocumentAction, caseManualAction, caseNoteAction, caseStepAction } from "@/features/hospital/insurance.actions";
import { CASE_STAGES, CASE_STATUS_LABELS, CLAIM_DOCUMENTS, DEDUCTION_REASONS, MANUAL_REASONS, QUERY_CATEGORIES, labelOf } from "@/features/hospital/lists";
import { CASE_TONE } from "../tone";

export const metadata = { title: "Insurance case" };

const opt = (pairs: [string, string][]) => pairs.map(([value, label]) => ({ value, label }));

/** The form for each step the desk can take. */
function stepFields(step: string, c: { amountRequested: string; amountApproved: string; amountSettled: string }): FieldSpec[] {
  const note = (label = "Note", required = false): FieldSpec => ({ name: "note", label, type: "textarea", required });
  const ref: FieldSpec = { name: "reference", label: "Reference", half: true };
  switch (step) {
    case "eligibility_result":
      return [{ name: "result", label: "Result", type: "select", required: true, options: opt([["eligible", "Eligible"], ["not_eligible", "Not eligible"], ["failed", "Check failed (try again)"]]) }, note("Benefits, room rent limit, co-pay or reason")];
    case "recheck":
      return [note()];
    case "submit_preauth":
      return [{ name: "amount", label: "Amount asked", type: "money", required: true, half: true, defaultValue: toMinor(c.amountRequested) > 0 ? c.amountRequested : null }, ref, note("Diagnosis, plan and documents sent")];
    case "preauth_decision":
      return [
        { name: "result", label: "Payer's reply", type: "select", required: true, options: opt([["approved", "Approved"], ["partly_approved", "Partly approved"], ["query_raised", "Query"], ["rejected", "Rejected"]]) },
        { name: "amount", label: "Amount approved (this reply)", type: "money", half: true },
        { ...ref, label: "Approval reference" },
        { name: "category", label: "Query type", type: "select", options: QUERY_CATEGORIES, half: true },
        note("Payer's text, conditions or reason"),
      ];
    case "raise_query":
      return [{ name: "category", label: "Query type", type: "select", options: QUERY_CATEGORIES, required: true }, note("Payer's question", true)];
    case "reply_query":
      return [{ name: "category", label: "Answered with", type: "select", options: QUERY_CATEGORIES, half: true }, note("Reply and documents sent", true)];
    case "send_enhancement":
      return [{ name: "amount", label: "Extra amount asked", type: "money", required: true, half: true }, note("Reason: longer stay, ICU, new procedure, implant", true)];
    case "send_final":
      return [{ name: "amount", label: "Final claim amount", type: "money", required: true, half: true }, note("Final bill, summary and documents sent")];
    case "final_decision":
      return [
        { name: "result", label: "Payer's reply", type: "select", required: true, options: opt([["final_approved", "Final approved"], ["query_raised", "Query"], ["rejected", "Rejected"]]) },
        { name: "amount", label: "Amount approved", type: "money", half: true, defaultValue: c.amountRequested },
        { ...ref, label: "Claim reference" },
        { name: "category", label: "Query type", type: "select", options: QUERY_CATEGORIES, half: true },
        note("Payer's text"),
      ];
    case "settlement": {
      const left = Math.max(0, (toMinor(c.amountApproved) || toMinor(c.amountRequested)) - toMinor(c.amountSettled));
      return [
        { name: "amount", label: "Amount paid", type: "money", required: true, half: true, defaultValue: left > 0 ? fromMinor(left) : null },
        { name: "reference", label: "Payment reference (UTR)", required: true, half: true },
        { name: "deductionReason", label: "Deduction", type: "select", options: DEDUCTION_REASONS, half: true },
        { name: "deductionAmount", label: "Deduction amount", type: "money", half: true },
        { name: "deductionReason2", label: "Second deduction", type: "select", options: DEDUCTION_REASONS, half: true },
        { name: "deductionAmount2", label: "Amount", type: "money", half: true },
        note(),
      ];
    }
    case "dispute":
      return [{ name: "amount", label: "Amount disputed", type: "money", half: true }, note("What is disputed and why", true)];
    default:
      return [note()];
  }
}

export default async function InsuranceCasePage({ params }: { params: Promise<{ id: string }> }) {
  const ctx = await requireClinic({ permission: "insurance:manage", module: "hms_insurance" });
  const { id } = await params;
  const data = await withClinic({ clinicId: ctx.clinicId, userId: ctx.userId }, async (tx) => {
    const c = await getCase(tx, id);
    return c ? { c, overdue: !!c.dueAt && c.dueAt.getTime() < new Date().getTime(), currency: (await getClinicSettings(tx, ctx.clinicId)).currency } : null;
  });
  if (!data) notFound();
  const { c } = data;
  const money = (v: string | null) => (v ? formatMoney(v, data.currency) : "—");
  const open = c.stage !== "closed" && c.status !== "cancelled";
  const deductions = Array.isArray(c.deductions) ? (c.deductions as { reason: string; amount: string; label?: string }[]) : [];
  return (
    <PageShell width="wide">
      <Link href={`/insurance?tab=${c.tab}`} className="inline-flex items-center gap-1 text-sm text-zinc-500 hover:text-zinc-800">
        <ArrowLeft className="h-4 w-4" /> Insurance desk
      </Link>
      <PageHeader
        icon={ShieldCheck}
        eyebrow={`${c.number} · ${c.payer.name}`}
        title={c.patientName}
        description={`${c.patient.mrn}${c.ipNumber ? ` · ${c.ipNumber}` : ""}${c.requestNumber ? ` · ${c.requestNumber}` : ""} · ${c.mode === "manual" ? `Manual (${labelOf(MANUAL_REASONS, c.manualReason ?? "other")})` : "NHCX"}`}
        actions={
          <div className="flex flex-wrap gap-2">
            {c.admissionId && (
              <Link href={`/inpatient/${c.admissionId}?tab=charges`} className="text-sm text-(--accent-solid) hover:underline">
                Open bill
              </Link>
            )}
            {open && c.ownerId !== ctx.userId && <ConfirmAction action={assignCaseAction} input={{ id }} trigger="Assign to me" title="Take this case?" description="It will be yours to follow up." />}
            {open && c.mode === "nhcx" && <SpecDialog label="Switch to manual" title="Work this case manually" action={caseManualAction} hidden={{ id }} fields={[{ name: "reason", label: "Reason", type: "select", options: MANUAL_REASONS, required: true }, { name: "note", label: "Note", type: "textarea" }]} />}
            {open && <SpecDialog label="Cancel case" title="Cancel case" danger action={cancelCaseAction} hidden={{ id }} fields={[{ name: "reason", label: "Reason", type: "textarea", required: true }]} />}
          </div>
        }
      />

      <div className="flex flex-wrap items-center gap-2">
        <StatusBadge tone="accent">{labelOf(CASE_STAGES, c.stage)}</StatusBadge>
        <StatusBadge tone={CASE_TONE[c.status] ?? "neutral"}>{CASE_STATUS_LABELS[c.status] ?? c.status}</StatusBadge>
        {c.dueAt && <StatusBadge tone={data.overdue ? "danger" : "info"}>{`${data.overdue ? "Reply overdue" : "Reply due"} ${formatRelative(c.dueAt)}`}</StatusBadge>}
        {c.missingDocuments.length > 0 && <StatusBadge tone="warning">{`${c.missingDocuments.length} document(s) missing`}</StatusBadge>}
      </div>

      {open && (
        <Panel title="Next step" description={c.steps.length ? "Record what you send to the payer and what comes back." : "Waiting: nothing to do on this case right now."}>
          <div className="flex flex-wrap gap-2">
            {c.steps.map((s, i) => (
              <SpecDialog key={s} label={CASE_STEPS[s].label} title={CASE_STEPS[s].label} variant={i === 0 ? "primary" : "secondary"} action={caseStepAction} hidden={{ id, step: s }} fields={stepFields(s, c)} />
            ))}
            <SpecDialog label="Add note" title="Note on the case" variant="ghost" action={caseNoteAction} hidden={{ id }} fields={[{ name: "note", label: "Note", type: "textarea", required: true }]} />
          </div>
        </Panel>
      )}

      <div className="grid gap-6 lg:grid-cols-2">
        <Panel title="Case">
          <DetailList
            items={[
              { label: "Payer", value: `${c.payer.name}${c.payer.onNhcx ? ` · NHCX ${c.payer.nhcxParticipantId ?? ""}` : ""}` },
              { label: "Policy", value: c.policyNumber ?? "—" },
              { label: "Member ID", value: c.beneficiaryId ?? "—" },
              { label: "Reference", value: c.exchangeReference ?? "—" },
              { label: "Requested", value: money(c.amountRequested) },
              { label: "Approved", value: money(c.amountApproved) },
              { label: "Settled", value: money(c.amountSettled) },
              { label: "Deductions", value: deductions.length ? deductions.map((d) => `${d.label ?? labelOf(DEDUCTION_REASONS, d.reason)} ${money(d.amount)}`).join(", ") : "—" },
              { label: "Owner", value: c.ownerName ?? "—" },
              { label: "Opened", value: formatDateTime(c.createdAt, ctx.timezone) },
              ...(c.cancelReason ? [{ label: "Cancelled", value: c.cancelReason }] : []),
            ]}
          />
        </Panel>
        <Panel
          title="Documents"
          description={c.missingDocuments.length ? `Payer asks for: ${c.missingDocuments.map((d) => labelOf(CLAIM_DOCUMENTS, d)).join(", ")}` : "Everything the payer asks for is attached."}
          actions={
            open ? (
              <SpecDialog
                label={<><FilePlus2 className="h-4 w-4" /> Add document</>}
                title="Add document"
                action={caseDocumentAction}
                hidden={{ id }}
                fields={[
                  { name: "type", label: "Document", type: "select", options: CLAIM_DOCUMENTS, required: true, defaultValue: c.missingDocuments[0] ?? null },
                  { name: "name", label: "File name or description", half: true },
                  { name: "note", label: "Note", half: true },
                ]}
              />
            ) : undefined
          }
        >
          {c.docs.length === 0 ? (
            <p className="text-sm text-zinc-500">No documents yet.</p>
          ) : (
            <ul className="space-y-1 text-sm">
              {c.docs.map((d, i) => (
                <li key={i} className="flex justify-between gap-2">
                  <span>
                    {d.name} <span className="text-xs text-zinc-500">({labelOf(CLAIM_DOCUMENTS, d.type)})</span>
                  </span>
                  <span className="text-xs text-zinc-500">{formatDateTime(new Date(d.addedAt), ctx.timezone)}</span>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>

      <Panel title="History" description="Every message sent and received. Nothing here can be edited.">
        {c.events.length === 0 ? (
          <EmptyState icon={ShieldCheck} title="No history" />
        ) : (
          <ol className="space-y-3">
            {c.events.map((e) => (
              <li key={e.id} className="flex gap-3 text-sm">
                <StatusBadge tone={e.direction === "out" ? "info" : e.direction === "in" ? "accent" : "neutral"}>{e.direction === "out" ? "Sent" : e.direction === "in" ? "Received" : "Note"}</StatusBadge>
                <div>
                  <p>
                    <span className="font-medium">{labelOf(CASE_STAGES, e.stage)}: {CASE_STATUS_LABELS[e.status] ?? e.status}</span>
                    {e.amount && <span className="ml-2 tabular-nums">{money(e.amount)}</span>}
                    {e.category && <span className="ml-2 text-xs text-zinc-500">{labelOf(QUERY_CATEGORIES, e.category)}</span>}
                  </p>
                  {e.note && <p className="text-zinc-600 dark:text-zinc-400">{e.note}</p>}
                  <p className="text-xs text-zinc-500">
                    {formatDateTime(e.at, ctx.timezone)} · {e.actorName}
                  </p>
                </div>
              </li>
            ))}
          </ol>
        )}
      </Panel>
    </PageShell>
  );
}
