// The 3D findings report as a PDF. POST carries an optional picture of the
// current 3D view (a data URL) from the viewer; GET makes the report without
// it. Same checks as the page: session, module, permission, and the patient
// must belong to this clinic. Every report is audited.
import { inArray } from "drizzle-orm";
import { z } from "zod";
import { can, getClinicSession, recordDenied, setupPending, type ClinicContext } from "@/lib/auth/clinic-session";
import { recordAudit } from "@/lib/audit";
import { withClinic } from "@/lib/db";
import { users } from "@/lib/db/schema";
import { getRequestMeta } from "@/lib/request";
import { todayInTimeZone } from "@/lib/time";
import { renderModelFindingsPdf } from "@/lib/pdf/model-findings-pdf";
import { pdfResponse, pharmacyPdfContext } from "@/features/pharmacy/pdf-context";
import { staffName } from "@/features/clinical/encounters.service";
import { ORGAN_CATALOG, isShownOrganKey } from "@/features/models3d/organ-catalog";
import { sceneText } from "@/features/models3d/condition-models";
import { ORGAN_PROFILES } from "@/features/models3d/organ-profiles";
import { patientSnapshot } from "@/features/models3d/models3d.service";
import { readPoints } from "@/features/models3d/point-store.service";

const MAX_IMAGE_BYTES = 6 * 1024 * 1024;

const bodySchema = z.object({
  organ: z.string().max(40).optional(),
  image: z.string().max(Math.ceil(MAX_IMAGE_BYTES * 1.4)).optional(),
  /** The condition picture on screen (Oncology, Hepatology, Infectious diseases, Pediatrics, Podiatry). */
  scene: z.object({ key: z.string().max(40), stage: z.number().int().min(1).max(20) }).optional(),
  pointIds: z.array(z.string().regex(/^P[1-9][0-9]*$/)).max(500).optional(),
});

async function check(): Promise<ClinicContext | Response> {
  const state = await getClinicSession();
  if (state.status !== "ok") return new Response("Sign in again.", { status: 401 });
  const ctx = state.ctx;
  if (setupPending(ctx) || !ctx.modules.has("models_3d")) return new Response("Not available.", { status: 403 });
  if (!can(ctx, "model3d:read")) {
    await recordDenied(ctx, "ROUTE_ACCESS_DENIED", { required: "model3d:read", route: "models-3d/pdf" });
    return new Response("Not allowed.", { status: 403 });
  }
  return ctx;
}

function decodeImage(dataUrl: string | undefined) {
  const m = dataUrl?.match(/^data:image\/(jpeg|png);base64,([A-Za-z0-9+/=]+)$/);
  if (!m) return null;
  const bytes = Buffer.from(m[2], "base64");
  if (bytes.length === 0 || bytes.length > MAX_IMAGE_BYTES) return null;
  return { bytes: new Uint8Array(bytes), type: m[1] as "jpeg" | "png" };
}

async function build(ctx: ClinicContext, patientId: string, input: z.infer<typeof bodySchema>) {
  if (!z.uuid().safeParse(patientId).success) return new Response("Not found.", { status: 404 });
  const organ = input.organ && isShownOrganKey(input.organ) ? input.organ : "msk";
  const meta = await getRequestMeta();
  const data = await withClinic({ clinicId: ctx.clinicId, userId: ctx.userId }, async (tx) => {
    let patient;
    try {
      patient = await patientSnapshot(tx, patientId, todayInTimeZone(ctx.timezone));
    } catch {
      return null;
    }
    const doc = await readPoints(ctx.clinicId, patientId);
    let points = doc.points.filter((p) => p.modelKey === organ);
    if (input.pointIds?.length) points = points.filter((p) => input.pointIds!.includes(p.id));
    points.sort((a, b) => Number(a.id.slice(1)) - Number(b.id.slice(1)));
    const ids = [...new Set(points.flatMap((p) => [p.recordedBy, p.updatedBy]).filter((id): id is string => !!id && z.uuid().safeParse(id).success))];
    const staff = ids.length ? await tx.select({ id: users.id, title: users.title, firstName: users.firstName, lastName: users.lastName }).from(users).where(inArray(users.id, ids)) : [];
    await recordAudit(tx, {
      clinicId: ctx.clinicId,
      actorUserId: ctx.userId,
      action: "MODEL_POINTS_PDF",
      targetType: "patient",
      targetId: patientId,
      patientId,
      details: { modelKey: organ, points: points.length },
      meta,
    });
    return { patient, points, dental: organ === "dentistry" ? doc.dental : null, names: new Map(staff.map((s) => [s.id, staffName(s)])), context: await pharmacyPdfContext(tx, ctx.clinicId) };
  });
  if (!data) return new Response("Not found.", { status: 404 });

  const pdf = await renderModelFindingsPdf(
    {
      patient: data.patient,
      points: data.points,
      names: data.names,
      preparedBy: ctx.displayName,
      organName: ORGAN_CATALOG[organ].displayName,
      coordinateNote: ORGAN_PROFILES[organ].coordinateNote,
      credit: ORGAN_PROFILES[organ].credit,
      sideLabels: ORGAN_PROFILES[organ].sideLabels,
      image: decodeImage(input.image),
      picture: input.scene ? sceneText(ORGAN_PROFILES[organ].scenes, input.scene.key, input.scene.stage) : null,
      dental: data.dental,
    },
    data.context.letterhead,
    data.context.timezone,
  );
  return pdfResponse(pdf, `3d-findings-${data.patient.mrn}`);
}

export async function GET(request: Request, { params }: { params: Promise<{ patientId: string }> }) {
  const ctx = await check();
  if (ctx instanceof Response) return ctx;
  const organ = new URL(request.url).searchParams.get("organ") ?? undefined;
  return build(ctx, (await params).patientId, { organ });
}

export async function POST(request: Request, { params }: { params: Promise<{ patientId: string }> }) {
  // Only the app's own pages may post here.
  const origin = request.headers.get("origin");
  if (origin && new URL(origin).host !== request.headers.get("host")) return new Response("Not allowed.", { status: 403 });
  const ctx = await check();
  if (ctx instanceof Response) return ctx;
  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return new Response("Bad request.", { status: 400 });
  return build(ctx, (await params).patientId, parsed.data);
}
