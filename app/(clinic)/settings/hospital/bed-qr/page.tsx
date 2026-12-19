/* eslint-disable @next/next/no-img-element -- QR codes are inline data URLs */
import { requireClinic } from "@/lib/auth/clinic-session";
import { withClinic } from "@/lib/db";
import { bedSetupList } from "@/features/hospital/setup.service";
import { qrDataUrl } from "@/features/hospital/qr";
import { PrintButton } from "@/components/hospital/print-button";

export const metadata = { title: "Bed QR labels" };

/** Printable QR labels: scanning one opens the bed's tile on the bed board. */
export default async function BedQrPage() {
  const ctx = await requireClinic({ permission: "settings:manage", module: "inpatient" });
  const rows = await withClinic({ clinicId: ctx.clinicId, userId: ctx.userId }, (tx) => bedSetupList(tx));
  const beds = await Promise.all(rows.filter((r) => r.bed.isActive && r.details?.status !== "retired").map(async (r) => ({ ...r, qr: await qrDataUrl(`BED:${r.bed.id}`) })));
  return (
    <main className="mx-auto max-w-5xl bg-white p-6 text-black">
      <div className="mb-4 flex items-center justify-between print:hidden">
        <h1 className="text-xl font-bold">Bed QR labels · {ctx.clinicName}</h1>
        <PrintButton />
      </div>
      <div className="grid grid-cols-3 gap-4 print:grid-cols-3">
        {beds.map((b) => (
          <div key={b.bed.id} className="flex items-center gap-3 rounded border border-black p-3 break-inside-avoid">
            <img src={b.qr} alt={`QR for bed ${b.bed.code}`} className="h-24 w-24" />
            <div>
              <p className="font-mono text-2xl font-bold">{b.bed.code}</p>
              <p className="text-sm">{b.bed.ward}</p>
              <p className="text-xs">{b.category.name}</p>
            </div>
          </div>
        ))}
      </div>
    </main>
  );
}
