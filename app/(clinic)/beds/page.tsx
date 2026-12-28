import Link from "next/link";
import { BedDouble, ClipboardList, LayoutGrid, UserCheck } from "lucide-react";
import { ButtonLink } from "@/components/app/buttons";
import { EmptyState, PageHeader, PageShell, Panel, StatCard } from "@/components/app/page";
import { StatusBadge } from "@/components/app/status-badge";
import { AutoRefresh } from "@/components/app/auto-refresh";
import { SpecDialog } from "@/components/hospital/spec-form";
import { can, hasModule, requireClinic } from "@/lib/auth/clinic-session";
import { withClinic } from "@/lib/db";
import { formatDateTime } from "@/lib/format";
import { todayInTimeZone } from "@/lib/time";
import { cn } from "@/lib/utils";
import { bedBoardData, boardSummary, incomingPatients, listRequests, type BoardBed } from "@/features/hospital/requests.service";
import { acceptPatientAction, bedStatusAction } from "@/features/hospital/requests.actions";
import { BED_STATUSES, ISOLATION_TYPES, WARD_TYPE_OPTIONS, bedStatusOf, labelOf } from "@/features/hospital/lists";

export const metadata = { title: "Bed board" };

type Filters = { ward?: string; status?: string; category?: string; q?: string };

export default async function BedBoardPage({ searchParams }: { searchParams: Promise<Filters> }) {
  const ctx = await requireClinic({ permission: "inpatient:read", module: "hms_beds" });
  const f = await searchParams;
  const today = todayInTimeZone(ctx.timezone);
  const data = await withClinic({ clinicId: ctx.clinicId, userId: ctx.userId }, async (tx) => ({
    board: await bedBoardData(tx, ctx.clinicId, today),
    incoming: await incomingPatients(tx),
    waiting: await listRequests(tx, ["requested", "awaiting_bed"]),
  }));
  const summary = boardSummary(data.board);
  const q = (f.q ?? "").trim().toLowerCase();
  const beds = data.board.filter(
    (b) =>
      b.status !== "retired" &&
      (!f.ward || b.ward === f.ward) &&
      (!f.status || b.status === f.status) &&
      (!f.category || b.category === f.category) &&
      (!q || [b.code, b.patient?.name, b.patient?.mrn, b.reservation?.name].some((s) => s?.toLowerCase().includes(q))),
  );
  const wards = [...new Set(data.board.filter((b) => b.status !== "retired").map((b) => b.ward))];
  const categories = [...new Set(data.board.map((b) => b.category))];
  const grouped = wards.map((w) => ({ ward: w, beds: beds.filter((b) => b.ward === w) })).filter((g) => g.beds.length);
  const manage = can(ctx, "bed:manage");
  const nurse = can(ctx, "nursing:care");
  const select = "h-9 rounded-lg border border-zinc-300 bg-white px-2 text-sm dark:border-zinc-700 dark:bg-zinc-900";

  return (
    <PageShell width="wide">
      <AutoRefresh seconds={30} />
      <PageHeader
        icon={LayoutGrid}
        eyebrow="Hospital"
        title="Bed board"
        description="Live status of every bed. Occupancy comes from the patient's stay; reservations expire on their own."
        actions={hasModule(ctx, "hms_requests") &&
          <ButtonLink href="/inpatient/requests" variant="secondary" size="sm">
            <ClipboardList className="h-4 w-4" /> Admission requests{data.waiting.length ? ` (${data.waiting.length} waiting)` : ""}
          </ButtonLink>
        }
      />

      <div className="grid gap-4 sm:grid-cols-4">
        <StatCard label="Occupancy" value={`${summary.occupancy} %`} icon={BedDouble} hint={`${summary.usable} usable beds`} />
        <StatCard label="Vacant ready" value={summary.counts.vacant_ready} icon={BedDouble} />
        <StatCard label="Cleaning" value={summary.counts.cleaning} icon={BedDouble} />
        <StatCard label="Waiting for a bed" value={data.waiting.length} icon={ClipboardList} />
      </div>

      {data.incoming.length > 0 && (
        <Panel title="Incoming patients" description="Admitted and on the way to the ward. The nurse receives them here; the stay shows as Admitted – in ward once accepted.">
          <ul className="divide-y divide-zinc-100 dark:divide-zinc-800">
            {data.incoming.map((p) => (
              <li key={p.admissionId} className="flex flex-wrap items-center justify-between gap-3 py-2.5 text-sm">
                <span className="flex flex-wrap items-center gap-2">
                  <Link href={`/inpatient/${p.admissionId}`} className="font-medium text-(--accent-text)">{p.name}</Link>
                  <span className="text-zinc-500">
                    {p.mrn} · {p.number} · bed {p.bedCode ?? "—"} · admitted {formatDateTime(p.admittedAt, ctx.timezone)}
                  </span>
                  {p.erVisitId && <StatusBadge tone="danger">From ER</StatusBadge>}
                  {p.critical && <StatusBadge tone="danger">Critical</StatusBadge>}
                  {p.isolation && <StatusBadge tone="warning">{`Isolation: ${labelOf(ISOLATION_TYPES, p.isolation)}`}</StatusBadge>}
                </span>
                {nurse && (
                  <SpecDialog
                    label={<><UserCheck className="h-4 w-4" /> Receive</>}
                    variant="primary"
                    title={`Receive ${p.name} on the ward`}
                    description="Check the wristband, record belongings and lines, screen risks."
                    action={acceptPatientAction}
                    hidden={{ admissionId: p.admissionId }}
                    fields={[
                      { name: "handoverFrom", label: "Handed over by", placeholder: p.erVisitId ? "ER nurse" : "Porter / relative", half: true },
                      { name: "belongings", label: "Belongings", type: "textarea" },
                      { name: "lines", label: "Lines, tubes and drains", type: "textarea" },
                      { name: "fallRisk", label: "Fall risk", type: "checkbox", placeholder: "Fall risk" },
                      { name: "pressureRisk", label: "Pressure risk", type: "checkbox", placeholder: "Pressure-sore risk" },
                      ...(p.isolation ? [{ name: "isolationConfirmed", label: "Isolation", type: "checkbox" as const, placeholder: "Isolation precautions are in place" }] : []),
                      { name: "note", label: "Note", type: "textarea" },
                    ]}
                    successMessage="Patient received"
                  />
                )}
              </li>
            ))}
          </ul>
        </Panel>
      )}

      <form action="/beds" className="flex flex-wrap items-end gap-2">
        <select name="ward" defaultValue={f.ward ?? ""} aria-label="Ward" className={select}>
          <option value="">All wards</option>
          {wards.map((w) => (
            <option key={w} value={w}>{w}</option>
          ))}
        </select>
        <select name="status" defaultValue={f.status ?? ""} aria-label="Status" className={select}>
          <option value="">All statuses</option>
          {BED_STATUSES.filter((s) => s.value !== "retired").map((s) => (
            <option key={s.value} value={s.value}>{`${s.label} (${summary.counts[s.value]})`}</option>
          ))}
        </select>
        <select name="category" defaultValue={f.category ?? ""} aria-label="Category" className={select}>
          <option value="">All categories</option>
          {categories.map((c) => (
            <option key={c} value={c}>{c}</option>
          ))}
        </select>
        <input type="search" name="q" defaultValue={f.q ?? ""} placeholder="Bed, patient, record no." aria-label="Search beds" className={cn(select, "w-56 px-3")} />
        <button type="submit" className="h-9 rounded-lg bg-zinc-900 px-3 text-sm font-medium text-white dark:bg-white dark:text-zinc-900">Filter</button>
        {(f.ward || f.status || f.category || f.q) && <Link href="/beds" className="h-9 px-2 text-sm leading-9 text-zinc-500 underline">Clear</Link>}
      </form>

      <div className="flex flex-wrap gap-3 text-xs text-zinc-600 dark:text-zinc-400">
        {BED_STATUSES.filter((s) => s.value !== "retired").map((s) => (
          <span key={s.value} className="inline-flex items-center gap-1.5">
            <span className={cn("h-3 w-3 rounded-sm", s.colour)} /> {s.label}
          </span>
        ))}
      </div>

      {grouped.length === 0 ? (
        <EmptyState icon={BedDouble} title={data.board.length ? "No beds match" : "No beds set up"} description={data.board.length ? undefined : "Add wards and beds under Settings › Hospital setup."} />
      ) : (
        grouped.map((g) => (
          <Panel key={g.ward} title={g.ward} description={g.beds[0].wardType ? labelOf(WARD_TYPE_OPTIONS, g.beds[0].wardType) : undefined}>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6">
              {g.beds.map((b) => (
                <BedTile key={b.id} b={b} tz={ctx.timezone} manage={manage} />
              ))}
            </div>
          </Panel>
        ))
      )}
    </PageShell>
  );
}

function BedTile({ b, tz, manage }: { b: BoardBed; tz: string; manage: boolean }) {
  const s = bedStatusOf(b.status);
  const href = b.patient ? `/inpatient/${b.patient.admissionId}` : b.reservation ? `/inpatient/requests/${b.reservation.requestId}` : null;
  const body = (
    <>
      <div className="flex items-center justify-between gap-2">
        <span className="font-mono text-sm font-semibold">{b.code}</span>
        <span className={cn("h-2.5 w-2.5 rounded-full", s.colour)} title={s.label} />
      </div>
      <div className="text-[11px] text-zinc-500">{[b.room, b.category].filter(Boolean).join(" · ")}</div>
      <div className="mt-2 min-h-10 text-xs">
        {b.patient ? (
          <>
            <div className="truncate font-medium text-zinc-900 dark:text-zinc-100">{b.patient.name}</div>
            <div className="text-zinc-500">
              Day {b.patient.day}
              {b.patient.age != null && ` · ${b.patient.age} y`} · {b.patient.sex}
            </div>
          </>
        ) : b.reservation ? (
          <>
            <div className="truncate font-medium">{b.reservation.name}</div>
            <div className="text-zinc-500">until {b.reservation.until ? formatDateTime(b.reservation.until, tz) : "—"}</div>
          </>
        ) : (
          <div className="text-zinc-500">{s.label}{b.statusReason ? `: ${b.statusReason}` : ""}</div>
        )}
      </div>
      <div className="mt-1 flex flex-wrap gap-1">
        {b.patient?.stage === "awaiting_arrival" && <StatusBadge tone="info">Arriving</StatusBadge>}
        {b.patient?.critical && <StatusBadge tone="danger">Critical</StatusBadge>}
        {b.patient?.isolation && <StatusBadge tone="warning">Isolation</StatusBadge>}
        {b.patient?.fallRisk && <StatusBadge tone="warning">Fall</StatusBadge>}
        {b.patient?.mlc && <StatusBadge tone="accent">MLC</StatusBadge>}
        {b.genderRule && b.genderRule !== "mixed" && !b.patient && <StatusBadge tone="neutral">{b.genderRule}</StatusBadge>}
      </div>
    </>
  );
  return (
    <div className="rounded-xl border border-zinc-200 bg-white p-3 shadow-sm dark:border-zinc-800 dark:bg-zinc-900">
      {href ? (
        <Link href={href} className="block hover:opacity-80">
          {body}
        </Link>
      ) : (
        body
      )}
      {manage && (b.status === "vacant_ready" || b.status === "blocked") && (
        <div className="mt-2 border-t border-zinc-100 pt-2 dark:border-zinc-800">
          {b.status === "vacant_ready" ? (
            <SpecDialog label="Block" variant="ghost" title={`Block bed ${b.code}`} action={bedStatusAction} hidden={{ bedId: b.id, status: "blocked" }} fields={[{ name: "reason", label: "Reason", required: true, placeholder: "Maintenance, broken rail, isolation cohort…" }]} />
          ) : (
            <SpecDialog label="Unblock" variant="ghost" title={`Return bed ${b.code} to use`} action={bedStatusAction} hidden={{ bedId: b.id, status: "vacant_ready" }} fields={[{ name: "reason", label: "Note" }]} />
          )}
        </div>
      )}
    </div>
  );
}
