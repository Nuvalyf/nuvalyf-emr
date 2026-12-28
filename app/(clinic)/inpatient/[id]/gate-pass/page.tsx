/* eslint-disable @next/next/no-img-element -- QR codes are inline data URLs */
import { notFound } from "next/navigation";
import { requireClinic } from "@/lib/auth/clinic-session";
import { withClinic } from "@/lib/db";
import { formatDateTime } from "@/lib/format";
import { todayInTimeZone } from "@/lib/time";
import { getAdmission } from "@/features/inpatient/inpatient.service";
import { dischargeView } from "@/features/hospital/discharge.service";
import { DISCHARGE_TYPES, labelOf } from "@/features/hospital/lists";
import { qrDataUrl } from "@/features/hospital/qr";
import { PrintButton } from "@/components/hospital/print-button";

export const metadata = { title: "Gate pass" };

/** Printed when the patient leaves; security checks it at the gate. */
export default async function GatePassPage({ params }: { params: Promise<{ id: string }> }) {
  const ctx = await requireClinic({ permission: "inpatient:read", module: "hms_inpatient" });
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const data = await withClinic({ clinicId: ctx.clinicId, userId: ctx.userId }, async (tx) => {
    const a = await getAdmission(tx, id, todayInTimeZone(ctx.timezone));
    if (!a) return null;
    return { a, v: await dischargeView(tx, ctx.clinicId, id) };
  });
  if (!data || !data.v.details.gatePass) notFound();
  const { a, v } = data;
  const qr = await qrDataUrl(v.details.gatePass!);
  return (
    <div className="mx-auto max-w-md space-y-4 bg-white p-6 text-zinc-900 print:p-0">
      <div className="flex justify-end print:hidden">
        <PrintButton />
      </div>
      <div className="rounded-xl border-2 border-zinc-900 p-5">
        <p className="text-xs uppercase tracking-widest text-zinc-500">Gate pass</p>
        <p className="font-mono text-2xl font-bold">{v.details.gatePass}</p>
        <div className="mt-4 flex items-start justify-between gap-4">
          <dl className="space-y-1 text-sm">
            <div><dt className="inline text-zinc-500">Patient: </dt><dd className="inline font-semibold">{a.patient.name}</dd></div>
            <div><dt className="inline text-zinc-500">Record: </dt><dd className="inline font-mono">{a.patient.mrn}</dd></div>
            <div><dt className="inline text-zinc-500">IP number: </dt><dd className="inline font-mono">{a.number}</dd></div>
            <div><dt className="inline text-zinc-500">Discharge: </dt><dd className="inline">{labelOf(DISCHARGE_TYPES, v.details.dischargeType)}</dd></div>
            <div><dt className="inline text-zinc-500">Left: </dt><dd className="inline">{v.details.leftAt ? formatDateTime(v.details.leftAt, ctx.timezone) : "—"}</dd></div>
            <div><dt className="inline text-zinc-500">Bill: </dt><dd className="inline">{v.details.billStatus === "credit_approved" ? "Credit approved" : "Settled"}</dd></div>
          </dl>
          <img src={qr} alt="" className="h-24 w-24" />
        </div>
        <p className="mt-6 border-t border-zinc-300 pt-2 text-xs text-zinc-500">Nurse in charge · Billing · Security</p>
      </div>
    </div>
  );
}
