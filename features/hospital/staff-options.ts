import "server-only";

// Doctor and nurse pick-lists for the hospital screens.
import { and, asc, eq, inArray } from "drizzle-orm";
import type { Tx } from "@/lib/db";
import { roles, userRoles, users } from "@/lib/db/schema";
import { toZonedDateTime } from "@/lib/time";
import { personName } from "./common.service";

export type Opt = { value: string; label: string };

export async function clinicalStaff(tx: Tx): Promise<{ doctors: Opt[]; nurses: Opt[] }> {
  const rows = await tx
    .selectDistinct({ id: users.id, firstName: users.firstName, lastName: users.lastName, title: users.title, role: roles.key })
    .from(users)
    .innerJoin(userRoles, eq(userRoles.userId, users.id))
    .innerJoin(roles, eq(roles.id, userRoles.roleId))
    .where(and(inArray(roles.key, ["doctor", "nurse"]), eq(users.status, "active")))
    .orderBy(asc(users.firstName));
  const pick = (role: string) => {
    const seen = new Set<string>();
    return rows.filter((r) => r.role === role && !seen.has(r.id) && seen.add(r.id)).map((r) => ({ value: r.id, label: personName(r) }));
  };
  return { doctors: pick("doctor"), nurses: pick("nurse") };
}

/** "2026-12-17T10:30" now, in the clinic's time zone, for datetime-local defaults. */
export function localNow(timeZone: string, at: Date = new Date()): string {
  const z = toZonedDateTime(at, timeZone);
  return `${z.date}T${z.time.slice(0, 5)}`;
}
