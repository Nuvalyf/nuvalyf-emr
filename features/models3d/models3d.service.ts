import "server-only";

import type { Tx } from "@/lib/db";
import { AppError } from "@/lib/errors";
import { getPatient } from "@/features/patients/patients.service";
import type { PatientSnapshot } from "./point-rules";

/**
 * The patient as the points file records them. Read inside the clinic's
 * transaction, so row-level security proves the patient belongs to this
 * clinic before any file is touched.
 */
export async function patientSnapshot(tx: Tx, patientId: string, today: string): Promise<PatientSnapshot> {
  const patient = await getPatient(tx, patientId, today);
  if (!patient) throw new AppError("Patient not found.");
  return { name: patient.name, mrn: patient.mrn, age: patient.age, sex: patient.sex };
}
