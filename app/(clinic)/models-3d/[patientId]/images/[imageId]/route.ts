// One X-ray or photo from a patient's dental chart, opened in the browser.
// Same checks as the page: session, module, permission, and the patient must
// belong to this clinic. The type is the one worked out from the file at upload.
import { z } from "zod";
import { can, getClinicSession, recordDenied, setupPending } from "@/lib/auth/clinic-session";
import { recordAudit } from "@/lib/audit";
import { withClinic } from "@/lib/db";
import { getRequestMeta } from "@/lib/request";
import { todayInTimeZone } from "@/lib/time";
import { patientSnapshot } from "@/features/models3d/models3d.service";
import { readImage, readPoints } from "@/features/models3d/point-store.service";

export async function GET(request: Request, { params }: { params: Promise<{ patientId: string; imageId: string }> }) {
  const state = await getClinicSession();
  if (state.status !== "ok") return new Response("Sign in again.", { status: 401 });
  const ctx = state.ctx;
  if (setupPending(ctx) || !ctx.modules.has("models_3d")) return new Response("Not available.", { status: 403 });
  if (!can(ctx, "model3d:read")) {
    await recordDenied(ctx, "ROUTE_ACCESS_DENIED", { required: "model3d:read", route: "models-3d/images" });
    return new Response("Not allowed.", { status: 403 });
  }
  const { patientId, imageId } = await params;
  if (!z.uuid().safeParse(patientId).success || !z.uuid().safeParse(imageId).success) return new Response("Not found.", { status: 404 });
  const meta = await getRequestMeta();
  // Thumbnails come with the chart (its viewing is audited); opening one is audited here.
  const thumbnail = new URL(request.url).searchParams.has("thumb");

  const image = await withClinic({ clinicId: ctx.clinicId, userId: ctx.userId }, async (tx) => {
    try {
      await patientSnapshot(tx, patientId, todayInTimeZone(ctx.timezone));
    } catch {
      return null;
    }
    const entry = (await readPoints(ctx.clinicId, patientId)).dental?.images.find((i) => i.id === imageId);
    if (!entry) return null;
    if (!thumbnail) await recordAudit(tx, { clinicId: ctx.clinicId, actorUserId: ctx.userId, action: "DENTAL_IMAGE_VIEWED", targetType: "dental_chart", targetId: imageId, patientId, details: { tooth: entry.tooth, type: entry.type }, meta });
    return entry;
  });
  const bytes = image && (await readImage(ctx.clinicId, patientId, imageId));
  if (!image || !bytes) return new Response("Not found.", { status: 404 });
  return new Response(new Uint8Array(bytes), {
    headers: {
      "Content-Type": image.contentType,
      "Content-Disposition": `inline; filename="tooth-${image.tooth}.${image.contentType === "image/png" ? "png" : "jpg"}"`,
      "Cache-Control": "private, no-store",
    },
  });
}
