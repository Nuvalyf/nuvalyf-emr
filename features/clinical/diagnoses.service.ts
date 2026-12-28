import "server-only";

import { and, asc, desc, eq, ilike, or, sql } from "drizzle-orm";
import type { Tx } from "@/lib/db";
import { diagnoses, diagnosisCodes, users } from "@/lib/db/schema";
import { AppError } from "@/lib/errors";
import { requireOwnOpenEncounter } from "./encounters.service";
import { inRanges, specialtyRanges } from "./specialty-codes";

export type DiagnosisOption = {
  id: string;
  code: string;
  label: string;
  isFavourite: boolean;
  /** In the chapters of the searching doctor's specialty, so listed first. */
  forSpecialty: boolean;
};

/** The doctor's specialty from their staff profile, if any. */
export async function doctorSpecialty(tx: Tx, userId: string): Promise<string | null> {
  const [row] = await tx.select({ specialty: users.specialty }).from(users).where(eq(users.id, userId)).limit(1);
  return row?.specialty ?? null;
}

/**
 * The clinic's active codes: favourites when the box is empty, else matches.
 * With a specialty, codes from its ICD-10 chapters come first (after an exact
 * code match, which is what someone typing "J06" wants).
 */
export async function searchDiagnosisCodes(
  tx: Tx,
  query: string,
  { limit = 20, specialty }: { limit?: number; specialty?: string | null } = {},
): Promise<DiagnosisOption[]> {
  const q = query.trim();
  const ranges = specialtyRanges(specialty);
  // Fetch extra so specialty codes further down the list can move up.
  const fetch = ranges.length > 0 ? limit * 4 : limit;
  const select = tx
    .select({ id: diagnosisCodes.id, code: diagnosisCodes.code, label: diagnosisCodes.label, isFavourite: diagnosisCodes.isFavourite })
    .from(diagnosisCodes);
  const term = q.replace(/[%_\\]/g, "");
  const rows = !q
    ? await select
        .where(and(eq(diagnosisCodes.isActive, true), eq(diagnosisCodes.isFavourite, true)))
        .orderBy(asc(diagnosisCodes.code))
        .limit(fetch)
    : await select
        .where(and(eq(diagnosisCodes.isActive, true), or(ilike(diagnosisCodes.code, `${term}%`), ilike(diagnosisCodes.label, `%${term}%`))))
        .orderBy(
          sql`case when ${diagnosisCodes.code} ilike ${`${term}%`} then 0 else 1 end`,
          desc(diagnosisCodes.isFavourite),
          asc(diagnosisCodes.code),
        )
        .limit(fetch);
  const upperTerm = term.toUpperCase();
  const options = rows.map((r) => ({ ...r, forSpecialty: inRanges(r.code, ranges) }));
  const rank = (o: DiagnosisOption) => (q && o.code.toUpperCase().startsWith(upperTerm) ? 0 : 2) + (o.forSpecialty ? 0 : 1);
  // Array.prototype.sort is stable, so ties keep the database order.
  return options.sort((a, b) => rank(a) - rank(b)).slice(0, limit);
}

export async function listEncounterDiagnoses(tx: Tx, encounterId: string) {
  return tx
    .select()
    .from(diagnoses)
    .where(eq(diagnoses.encounterId, encounterId))
    .orderBy(desc(diagnoses.isPrimary), asc(diagnoses.createdAt));
}

export async function addDiagnosis(
  tx: Tx,
  clinicId: string,
  encounterId: string,
  input: { code: string; label: string; isPrimary: boolean },
  userId: string,
) {
  const encounter = await requireOwnOpenEncounter(tx, encounterId, userId);
  const existing = await listEncounterDiagnoses(tx, encounterId);
  const code = input.code.trim().toUpperCase();
  if (existing.some((d) => d.code.toUpperCase() === code)) throw new AppError(`${code} is already on this consultation.`);
  const isPrimary = input.isPrimary || existing.length === 0;
  if (isPrimary) {
    await tx.update(diagnoses).set({ isPrimary: false }).where(eq(diagnoses.encounterId, encounterId));
  }
  const [row] = await tx
    .insert(diagnoses)
    .values({ clinicId, encounterId, code, label: input.label.trim(), isPrimary, createdBy: userId })
    .returning({ id: diagnoses.id });
  return { id: row.id, patientId: encounter.patientId, code };
}

export async function removeDiagnosis(tx: Tx, id: string, userId: string) {
  const [row] = await tx.select().from(diagnoses).where(eq(diagnoses.id, id)).limit(1);
  if (!row) throw new AppError("Diagnosis not found.");
  const encounter = await requireOwnOpenEncounter(tx, row.encounterId, userId);
  await tx.delete(diagnoses).where(eq(diagnoses.id, id));
  // Keep one primary diagnosis if any remain.
  if (row.isPrimary) {
    const [next] = await tx
      .select({ id: diagnoses.id })
      .from(diagnoses)
      .where(eq(diagnoses.encounterId, row.encounterId))
      .orderBy(asc(diagnoses.createdAt))
      .limit(1);
    if (next) await tx.update(diagnoses).set({ isPrimary: true }).where(eq(diagnoses.id, next.id));
  }
  return { patientId: encounter.patientId, code: row.code };
}
