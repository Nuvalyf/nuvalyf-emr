import "server-only";

// Phase 8: hospital reports. Each report is a plain table (columns + rows) so
// the page can show it and export the same rows as CSV.
import { sql, type SQL } from "drizzle-orm";
import type { Tx } from "@/lib/db";
import type { ModuleRequirement } from "@/lib/access/modules";

export type Report = { key: string; title: string; description: string; columns: string[]; rows: (string | number | null)[][] };
type Row = Record<string, string | number | null>;

const run = async (tx: Tx, q: SQL) => (await tx.execute(q)) as unknown as Row[];
const table = (key: string, title: string, description: string, rows: Row[], columns: [string, string][]): Report => ({
  key,
  title,
  description,
  columns: columns.map((c) => c[1]),
  rows: rows.map((r) => columns.map(([k]) => r[k] ?? null)),
});

export const REPORT_KEYS = ["occupancy", "los", "er", "discharge", "turnover", "claims", "revenue", "stock"] as const;
/** Which module(s) each report draws on. */
export const REPORT_NEEDS: Record<(typeof REPORT_KEYS)[number], ModuleRequirement> = {
  occupancy: "hms_inpatient",
  los: "hms_inpatient",
  er: "hms_emergency",
  discharge: "hms_inpatient",
  turnover: ["hms_inpatient", "hms_housekeeping"],
  claims: "hms_insurance",
  revenue: "hms_inpatient",
  stock: "hms_stock",
};

/** from and to are yyyy-mm-dd, both inclusive. */
export async function hospitalReport(tx: Tx, key: string, from: string, to: string): Promise<Report> {
  const start = sql`${from}::date`;
  const end = sql`(${to}::date + 1)`;
  switch (key) {
    case "occupancy":
      return table(
        key,
        "Occupancy",
        "Bed-days used per ward in the period, against beds available.",
        await run(
          tx,
          sql`SELECT coalesce(l.name, b.ward, 'Unassigned') AS ward, count(DISTINCT b.id)::int AS beds,
                round(coalesce(sum(extract(epoch FROM least(coalesce(s.ended_at, now()), ${end}) - greatest(s.started_at, ${start})) / 86400) FILTER (WHERE s.id IS NOT NULL), 0)::numeric, 1) AS bed_days,
                round(100 * coalesce(sum(extract(epoch FROM least(coalesce(s.ended_at, now()), ${end}) - greatest(s.started_at, ${start})) / 86400) FILTER (WHERE s.id IS NOT NULL), 0)::numeric
                  / nullif(count(DISTINCT b.id) * (${end} - ${start}), 0), 1) AS pct
              FROM app.beds b
              LEFT JOIN app.bed_details d ON d.bed_id = b.id
              LEFT JOIN app.hospital_locations r ON r.id = d.location_id
              LEFT JOIN app.hospital_locations l ON l.id = CASE WHEN r.kind = 'room' THEN r.parent_id ELSE r.id END
              LEFT JOIN app.bed_stays s ON s.bed_id = b.id AND s.started_at < ${end} AND coalesce(s.ended_at, now()) > ${start}
              WHERE b.is_active
              GROUP BY 1 ORDER BY 1`,
        ),
        [["ward", "Ward"], ["beds", "Beds"], ["bed_days", "Bed-days used"], ["pct", "Occupancy %"]],
      );
    case "los":
      return table(
        key,
        "Length of stay",
        "Patients discharged in the period, by ward type of the request.",
        await run(
          tx,
          sql`SELECT coalesce(d.speciality, '—') AS speciality, count(*)::int AS patients,
                round(avg(extract(epoch FROM a.discharged_at - a.admitted_at) / 86400)::numeric, 1) AS avg_days,
                round(max(extract(epoch FROM a.discharged_at - a.admitted_at) / 86400)::numeric, 1) AS max_days
              FROM app.admissions a LEFT JOIN app.admission_details d ON d.admission_id = a.id
              WHERE a.discharged_at >= ${start} AND a.discharged_at < ${end}
              GROUP BY 1 ORDER BY 2 DESC`,
        ),
        [["speciality", "Speciality"], ["patients", "Discharged"], ["avg_days", "Average days"], ["max_days", "Longest (days)"]],
      );
    case "er":
      return table(
        key,
        "ER times",
        "ER arrivals in the period: minutes from arrival to triage, to decision and to exit, by triage level.",
        await run(
          tx,
          sql`SELECT coalesce(triage_level::text, 'Not triaged') AS level, count(*)::int AS visits,
                round(avg(extract(epoch FROM triaged_at - arrived_at) / 60)::numeric, 0) AS to_triage,
                round(avg(extract(epoch FROM decided_at - arrived_at) / 60)::numeric, 0) AS to_decision,
                round(avg(extract(epoch FROM exited_at - arrived_at) / 60)::numeric, 0) AS to_exit,
                count(*) FILTER (WHERE status = 'lwbs')::int AS lwbs
              FROM app.er_visits WHERE arrived_at >= ${start} AND arrived_at < ${end}
              GROUP BY 1 ORDER BY 1`,
        ),
        [["level", "Triage level"], ["visits", "Visits"], ["to_triage", "Min to triage"], ["to_decision", "Min to decision"], ["to_exit", "Min to exit"], ["lwbs", "Left without being seen"]],
      );
    case "discharge":
      return table(
        key,
        "Discharge turnaround",
        "From discharge order to the patient leaving, per discharge type.",
        await run(
          tx,
          sql`SELECT coalesce(discharge_type, '—') AS type, count(*)::int AS patients,
                round(avg(extract(epoch FROM left_at - discharge_ordered_at) / 60)::numeric, 0) AS avg_min,
                round(max(extract(epoch FROM left_at - discharge_ordered_at) / 60)::numeric, 0) AS max_min
              FROM app.admission_details WHERE left_at >= ${start} AND left_at < ${end} AND discharge_ordered_at IS NOT NULL
              GROUP BY 1 ORDER BY 2 DESC`,
        ),
        [["type", "Discharge type"], ["patients", "Patients"], ["avg_min", "Average minutes"], ["max_min", "Longest (minutes)"]],
      );
    case "turnover":
      return table(
        key,
        "Bed turnover",
        "Stays ended per bed, and minutes from the bed going to cleaning to being verified ready.",
        await run(
          tx,
          sql`SELECT b.code AS bed, count(DISTINCT s.id)::int AS stays,
                (SELECT round(avg(extract(epoch FROM t.verified_at - t.created_at) / 60)::numeric, 0) FROM app.housekeeping_tasks t
                  WHERE t.bed_id = b.id AND t.verified_at >= ${start} AND t.verified_at < ${end}) AS clean_min
              FROM app.beds b LEFT JOIN app.bed_stays s ON s.bed_id = b.id AND s.ended_at >= ${start} AND s.ended_at < ${end}
              WHERE b.is_active GROUP BY b.id, b.code ORDER BY 2 DESC, 1`,
        ),
        [["bed", "Bed"], ["stays", "Stays ended"], ["clean_min", "Avg minutes to ready"]],
      );
    case "claims":
      return table(
        key,
        "Claims",
        "Insurance cases opened in the period, by payer and status.",
        await run(
          tx,
          sql`SELECT p.name AS payer, c.status, count(*)::int AS cases, sum(c.amount_requested)::text AS requested,
                sum(c.amount_approved)::text AS approved, sum(c.amount_settled)::text AS settled
              FROM app.insurance_cases c JOIN app.payers p ON p.id = c.payer_id
              WHERE c.created_at >= ${start} AND c.created_at < ${end}
              GROUP BY 1, 2 ORDER BY 1, 2`,
        ),
        [["payer", "Payer"], ["status", "Status"], ["cases", "Cases"], ["requested", "Requested"], ["approved", "Approved"], ["settled", "Settled"]],
      );
    case "revenue":
      return table(
        key,
        "Inpatient revenue",
        "Charges posted in the period (cancelled charges left out), by type.",
        await run(
          tx,
          sql`SELECT kind, count(*)::int AS lines, sum(amount)::text AS amount
              FROM app.admission_charges WHERE voided_at IS NULL AND created_at >= ${start} AND created_at < ${end}
              GROUP BY 1 ORDER BY sum(amount) DESC`,
        ),
        [["kind", "Charge type"], ["lines", "Lines"], ["amount", "Amount"]],
      );
    case "stock":
      return table(
        key,
        "Stock",
        "Stock movement in the period by store and type, with today's stock value.",
        await run(
          tx,
          sql`SELECT l.name AS store, m.kind, count(*)::int AS moves, sum(m.delta)::int AS qty,
                (SELECT sum(b2.quantity * i2.price)::text FROM app.ward_batches b2 JOIN app.ward_items i2 ON i2.id = b2.item_id WHERE b2.location_id = l.id AND NOT b2.is_recalled) AS value_now
              FROM app.ward_stock_moves m JOIN app.ward_batches b ON b.id = m.batch_id JOIN app.hospital_locations l ON l.id = b.location_id
              WHERE m.at >= ${start} AND m.at < ${end}
              GROUP BY l.id, l.name, m.kind ORDER BY 1, 2`,
        ),
        [["store", "Store"], ["kind", "Move"], ["moves", "Entries"], ["qty", "Net quantity"], ["value_now", "Store value now"]],
      );
    default:
      throw new Error("Unknown report");
  }
}

/** RFC 4180 CSV; cells starting with = + - @ are quoted with a leading ' so spreadsheets do not run them. */
export function toCsv(r: Report): string {
  const cell = (v: string | number | null) => {
    let s = v === null ? "" : String(v);
    if (/^[=+\-@]/.test(s) && typeof v === "string") s = `'${s}`;
    return /[",\n\r]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
  };
  return [r.columns, ...r.rows].map((row) => row.map(cell).join(",")).join("\r\n");
}
