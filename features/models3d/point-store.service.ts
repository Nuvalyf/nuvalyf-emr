import "server-only";

// Patient points files (3D model specification v2, section 13):
//
//   <MODEL_POINTS_DIR>/<clinicId>/<patientId>.json
//
// MODEL_POINTS_DIR defaults to data/3d-model-points under the working
// directory. Never under public/: these files hold clinical content and are
// only read through a page or route that checked the session.
//
// Writes replace the whole file atomically (write a temporary file, then
// rename), and changes to one patient's file run one at a time in this
// process. Run one web instance, or put the folder on storage that every
// instance shares and accept that two instances can still race.
import { randomUUID } from "crypto";
import { promises as fs } from "fs";
import path from "path";
import { z } from "zod";
import { AppError } from "@/lib/errors";
import { hasDentalData } from "./dental-rules";
import { emptyDocument, pointsDocumentSchema, type PointsDocument } from "./point-rules";

export function pointsRoot(): string {
  return path.resolve(process.env.MODEL_POINTS_DIR || path.join(process.cwd(), "data", "3d-model-points"));
}

const uuid = z.uuid();

/** Ids become path segments: only UUIDs, so nothing can walk out of the folder. */
function pointsFile(clinicId: string, patientId: string): string {
  if (!uuid.safeParse(clinicId).success || !uuid.safeParse(patientId).success) {
    throw new Error("Invalid clinic or patient id for a points file");
  }
  return path.join(pointsRoot(), clinicId, `${patientId}.json`);
}

/** The patient's points, or an empty document when nothing was marked yet. */
export async function readPoints(clinicId: string, patientId: string): Promise<PointsDocument> {
  const file = pointsFile(clinicId, patientId);
  let text: string;
  try {
    text = await fs.readFile(file, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return emptyDocument(clinicId, patientId);
    throw error;
  }
  const parsed = pointsDocumentSchema.safeParse(JSON.parse(text));
  if (!parsed.success) {
    console.error(`[models3d] ${file} does not match schema version 2:`, parsed.error.issues.slice(0, 3));
    throw new AppError("This patient's 3D points file cannot be read. Ask an administrator to check it.");
  }
  // A file copied between patients or clinics is refused rather than shown.
  if (parsed.data.clinicId !== clinicId || parsed.data.patientId !== patientId) {
    throw new AppError("This patient's 3D points file belongs to another record. Ask an administrator to check it.");
  }
  return parsed.data;
}

async function writePoints(doc: PointsDocument): Promise<void> {
  const file = pointsFile(doc.clinicId, doc.patientId);
  await fs.mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
  const temp = `${file}.${randomUUID()}.tmp`;
  try {
    await fs.writeFile(temp, `${JSON.stringify(doc, null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
    await fs.rename(temp, file);
  } catch (error) {
    await fs.rm(temp, { force: true });
    throw error;
  }
}

/**
 * Dental X-rays and photos, beside the points file:
 *   <MODEL_POINTS_DIR>/<clinicId>/<patientId>-images/<imageId>
 */
function imageFile(clinicId: string, patientId: string, imageId: string): string {
  if (!uuid.safeParse(imageId).success) throw new Error("Invalid image id");
  return path.join(pointsFile(clinicId, patientId).replace(/\.json$/, "-images"), imageId);
}

export async function writeImage(clinicId: string, patientId: string, imageId: string, bytes: Uint8Array): Promise<void> {
  const file = imageFile(clinicId, patientId, imageId);
  await fs.mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
  await fs.writeFile(file, bytes, { mode: 0o600, flag: "wx" });
}

export function readImage(clinicId: string, patientId: string, imageId: string): Promise<Buffer | null> {
  return fs.readFile(imageFile(clinicId, patientId, imageId)).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return null;
    throw error;
  });
}

export async function deleteImage(clinicId: string, patientId: string, imageId: string): Promise<void> {
  await fs.rm(imageFile(clinicId, patientId, imageId), { force: true });
}

const queues = new Map<string, Promise<unknown>>();

/**
 * Read-modify-write of one patient's file, one change at a time. `change`
 * returns the new document (or null to leave the file alone) and a result.
 * It may do other work first, such as recording the audit event, so the file
 * is only written once that has succeeded.
 */
export async function changePoints<R>(
  clinicId: string,
  patientId: string,
  change: (doc: PointsDocument) => Promise<{ doc: PointsDocument | null; result: R }>,
): Promise<R> {
  const key = `${clinicId}/${patientId}`;
  const previous = queues.get(key) ?? Promise.resolve();
  const run = previous
    .catch(() => undefined)
    .then(async () => {
      const { doc, result } = await change(await readPoints(clinicId, patientId));
      if (doc) await writePoints(doc);
      return result;
    });
  queues.set(key, run);
  try {
    return await run;
  } finally {
    if (queues.get(key) === run) queues.delete(key);
  }
}

export type PointsSummary = { total: number; active: number; organs: string[]; updatedAt: string | null };

/**
 * One line per patient of the clinic who has a points file with at least one
 * point or dental chart entry. Used by the 3D models list to show who already has a model. A file
 * that cannot be read is skipped (the patient's page reports it).
 */
export async function summarizeClinicPoints(clinicId: string): Promise<Map<string, PointsSummary>> {
  const out = new Map<string, PointsSummary>();
  if (!uuid.safeParse(clinicId).success) return out;
  let names: string[];
  try {
    names = await fs.readdir(path.join(pointsRoot(), clinicId));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return out;
    throw error;
  }
  await Promise.all(
    names
      .filter((n) => n.endsWith(".json"))
      .map(async (name) => {
        const patientId = name.slice(0, -".json".length);
        if (!uuid.safeParse(patientId).success) return;
        try {
          const doc = await readPoints(clinicId, patientId);
          const dental = hasDentalData(doc.dental);
          if (doc.points.length === 0 && !dental) return;
          out.set(patientId, {
            total: doc.points.length,
            active: doc.points.filter((p) => p.status === "Active").length,
            organs: [...new Set([...doc.points.map((p) => p.modelKey), ...(dental ? ["dentistry"] : [])])],
            updatedAt: doc.updatedAt,
          });
        } catch {
          // unreadable file: leave the patient as "no model" here
        }
      }),
  );
  return out;
}
