import "server-only";

import { eq } from "drizzle-orm";
import type { Tx } from "@/lib/db";
import { clinics, planModules } from "@/lib/db/schema";
import { effectiveModules, type ModuleKey } from "@/lib/access/modules";

/** What the clinic's plan switches on, for services that hand work to another module. */
export async function clinicModules(tx: Tx, clinicId: string): Promise<Set<ModuleKey>> {
  const rows = await tx.select({ module: planModules.module }).from(planModules).innerJoin(clinics, eq(clinics.planId, planModules.planId)).where(eq(clinics.id, clinicId));
  return effectiveModules(rows.map((r) => r.module));
}
