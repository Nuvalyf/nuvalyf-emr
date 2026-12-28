/* eslint-disable @next/next/no-img-element -- QR codes are inline data URLs */
import { notFound } from "next/navigation";
import { eq } from "drizzle-orm";
import { requireClinic } from "@/lib/auth/clinic-session";
import { withClinic } from "@/lib/db";
import { formatDate } from "@/lib/format";
import { todayInTimeZone } from "@/lib/time";
import { admissionDetails, allergies } from "@/lib/db/schema";
import { getAdmission } from "@/features/inpatient/inpatient.service";
import { qrDataUrl } from "@/features/hospital/qr";
import { PrintButton } from "@/components/hospital/print-button";

export const metadata = { title: "Wristband" };

/** Patient wristband: the QR carries the record number, which the medication round scans. */
export default async function WristbandPage({ params }: { params: Promise<{ id: string }> }) {
  const ctx = await requireClinic({ permission: "inpatient:read", module: "hms_inpatient" });
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const data = await withClinic({ clinicId: ctx.clinicId, userId: ctx.userId }, async (tx) => {
    const a = await getAdmission(tx, id, todayInTimeZone(ctx.timezone));
    if (!a) return null;
    const [d] = await tx.select().from(admissionDetails).where(eq(admissionDetails.admissionId, id)).limit(1);
    const allergyRows = await tx.select({ substance: allergies.substance, status: allergies.status }).from(allergies).where(eq(allergies.patientId, a.patientId));
    return { a, d, allergies: allergyRows.filter((x) => x.status === "active").map((x) => x.substance) };
  });
  if (!data) notFound();
  const { a, d } = data;
  const qr = await qrDataUrl(a.patient.mrn);
  return (
    <main className="mx-auto max-w-3xl bg-white p-6 text-black">
      <div className="mb-4 flex items-center justify-between print:hidden">
        <h1 className="text-xl font-bold">Wristband · {a.patient.name}</h1>
        <PrintButton label="Print wristband" />
      </div>
      <div className="flex items-center gap-4 rounded-full border-2 border-black px-6 py-3" style={{ width: "25cm", maxWidth: "100%" }}>
        <img src={qr} alt={`QR for ${a.patient.mrn}`} className="h-20 w-20" />
        <div className="min-w-0 flex-1">
          <p className="truncate text-lg font-bold">{a.patient.name}</p>
          <p className="text-sm">
            {a.patient.mrn} · {a.number} · {a.patient.age != null ? `${a.patient.age} y` : "age ?"} · {a.patient.sex}
            {a.patient.dateOfBirth ? ` · DOB ${formatDate(a.patient.dateOfBirth, ctx.timezone)}` : ""}
          </p>
          <p className="text-xs">Admitted {formatDate(a.admittedAt, ctx.timezone)} · {a.doctorName}</p>
        </div>
        <div className="flex flex-col items-end gap-1 text-xs font-bold">
          {data.allergies.length > 0 && <span className="rounded bg-red-600 px-2 py-0.5 text-white">ALLERGY: {data.allergies.join(", ")}</span>}
          {d?.fallRisk && <span className="rounded bg-yellow-400 px-2 py-0.5">FALL RISK</span>}
          {d?.isolationType && <span className="rounded bg-purple-600 px-2 py-0.5 text-white">ISOLATION</span>}
          {d?.isMlc && <span className="rounded bg-zinc-800 px-2 py-0.5 text-white">MLC</span>}
        </div>
      </div>
      <p className="mt-4 text-xs text-zinc-500 print:hidden">Check name and record number with the patient before fastening. Reprint after any correction.</p>
    </main>
  );
}
