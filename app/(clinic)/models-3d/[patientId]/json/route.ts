// The patient's points file as JSON (specification section 13), for export.
// Same checks as the page: session, module, permission, and the patient must
// belong to this clinic. Every download is audited.
import { NextResponse } from "next/server";
import { z } from "zod";
import { can, getClinicSession, recordDenied, setupPending } from "@/lib/auth/clinic-session";
import { recordAudit } from "@/lib/audit";
import { withClinic } from "@/lib/db";
import { getRequestMeta } from "@/lib/request";
import { todayInTimeZone } from "@/lib/time";
import { patientSnapshot } from "@/features/models3d/models3d.service";
import { readPoints } from "@/features/models3d/point-store.service";

export async function GET(_req: Request, { params }: { params: Promise<{ patientId: string }> }) {
  const state = await getClinicSession();
  if (state.status !== "ok") return new NextResponse("Sign in again.", { status: 401 });
  const ctx = state.ctx;
  if (setupPending(ctx) || !ctx.modules.has("models_3d")) return new NextResponse("Not available.", { status: 403 });
  if (!can(ctx, "model3d:read")) {
    await recordDenied(ctx, "ROUTE_ACCESS_DENIED", { required: "model3d:read", route: "models-3d/json" });
    return new NextResponse("Not allowed.", { status: 403 });
  }

  const { patientId } = await params;
  if (!z.uuid().safeParse(patientId).success) return new NextResponse("Not found.", { status: 404 });
  const meta = await getRequestMeta();

  const doc = await withClinic({ clinicId: ctx.clinicId, userId: ctx.userId }, async (tx) => {
    let patient;
    try {
      patient = await patientSnapshot(tx, patientId, todayInTimeZone(ctx.timezone));
    } catch {
      return null;
    }
    const stored = await readPoints(ctx.clinicId, patientId);
    await recordAudit(tx, {
      clinicId: ctx.clinicId,
      actorUserId: ctx.userId,
      action: "MODEL_POINTS_EXPORTED",
      targetType: "patient",
      targetId: patientId,
      patientId,
      details: { points: stored.points.length },
      meta,
    });
    // The export always names the patient as the record stands today.
    return { ...stored, patient };
  });
  if (!doc) return new NextResponse("Not found.", { status: 404 });

  return new NextResponse(`${JSON.stringify(doc, null, 2)}\n`, {
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Content-Disposition": `attachment; filename="3d-points-${doc.patient.mrn.replace(/[^A-Za-z0-9-]/g, "")}.json"`,
      "Cache-Control": "no-store",
    },
  });
}
