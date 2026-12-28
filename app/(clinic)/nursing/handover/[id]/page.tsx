import { notFound } from "next/navigation";
import { requireClinic } from "@/lib/auth/clinic-session";
import { withClinic } from "@/lib/db";
import { formatDateTime } from "@/lib/format";
import { getHandover } from "@/features/hospital/ward.service";
import { PrintButton } from "@/components/hospital/print-button";

export const metadata = { title: "Shift handover" };

/** Printable shift note and care summary. */
export default async function HandoverPrintPage({ params }: { params: Promise<{ id: string }> }) {
  const ctx = await requireClinic({ permission: "inpatient:read", module: "hms_nursing" });
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const h = await withClinic({ clinicId: ctx.clinicId, userId: ctx.userId }, (tx) => getHandover(tx, id));
  if (!h) notFound();
  return (
    <div className="mx-auto max-w-3xl space-y-4 bg-white p-6 text-zinc-900 print:p-0">
      <div className="flex items-start justify-between gap-4 print:hidden">
        <h1 className="text-xl font-semibold">Shift handover</h1>
        <PrintButton />
      </div>
      <div className="border-b border-zinc-300 pb-3 text-sm">
        <p className="text-lg font-semibold">Shift handover</p>
        <p>
          From {h.fromName}
          {h.toNurseId ? ` to ${h.toName}` : ""} · written {formatDateTime(h.createdAt, ctx.timezone)}
          {h.signedAt ? ` · signed ${formatDateTime(h.signedAt, ctx.timezone)}` : " · NOT SIGNED"}
          {h.receivedAt ? ` · received ${formatDateTime(h.receivedAt, ctx.timezone)}` : ""}
        </p>
      </div>
      {h.patients.map((p) => (
        <section key={p.admissionId} className="break-inside-avoid border-b border-zinc-200 pb-3">
          <p className="font-semibold">{p.label}</p>
          <p className="whitespace-pre-wrap text-sm">{p.text}</p>
        </section>
      ))}
      {h.note && (
        <section>
          <p className="font-semibold">Nurse&apos;s note</p>
          <p className="whitespace-pre-wrap text-sm">{h.note}</p>
        </section>
      )}
    </div>
  );
}
