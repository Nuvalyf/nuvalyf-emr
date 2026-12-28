import Link from "next/link";
import { AlertOctagon, Clock, History, Plus, Siren, Users } from "lucide-react";
import { ButtonLink } from "@/components/app/buttons";
import { EmptyState, PageHeader, PageShell, Panel, StatCard } from "@/components/app/page";
import { StatusBadge } from "@/components/app/status-badge";
import { TabNav } from "@/components/app/tabs";
import { AutoRefresh } from "@/components/app/auto-refresh";
import { ConfirmAction } from "@/components/app/dialogs";
import { SpecDialog } from "@/components/hospital/spec-form";
import { can, requireClinic } from "@/lib/auth/clinic-session";
import { withClinic } from "@/lib/db";
import { formatDateTime } from "@/lib/format";
import { todayInTimeZone } from "@/lib/time";
import { cn } from "@/lib/utils";
import { getHospitalSettings } from "@/features/hospital/common.service";
import { erBoard, escalateCodes, listCodes, type ErCard } from "@/features/hospital/er.service";
import { escalateAlerts, notifyOverdueDoses } from "@/features/hospital/chart.service";
import { massCasualtyAction, raiseCodeAction } from "@/features/hospital/er.actions";
import { COMPLAINTS, ER_STATUS_LABELS, labelOf } from "@/features/hospital/lists";

export const metadata = { title: "Emergency" };

const TABS = [
  ["waiting", "Waiting triage"],
  ["resuscitation", "Resuscitation"],
  ["acute", "Acute"],
  ["observation", "Observation"],
  ["fast_track", "Fast track"],
  ["awaiting_bed", "Awaiting bed"],
  ["left", "Left (24 h)"],
  ["all", "All in ER"],
] as const;

function waited(minutes: number) {
  if (minutes < 60) return `${minutes} min`;
  return `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}

export default async function EmergencyPage({ searchParams }: { searchParams: Promise<{ tab?: string; q?: string }> }) {
  const ctx = await requireClinic({ permission: "er:read", module: "hms_emergency" });
  const { tab: rawTab, q = "" } = await searchParams;
  const tab = TABS.find(([k]) => k === rawTab)?.[0] ?? "all";
  const today = todayInTimeZone(ctx.timezone);
  const data = await withClinic({ clinicId: ctx.clinicId, userId: ctx.userId }, async (tx) => {
    // Escalations run as the board is watched.
    await escalateCodes(tx, ctx.clinicId);
    await escalateAlerts(tx, ctx.clinicId);
    await notifyOverdueDoses(tx, ctx.clinicId);
    return {
      cfg: await getHospitalSettings(tx, ctx.clinicId),
      board: await erBoard(tx, ctx.clinicId, today, { includeLeftToday: true }),
      codes: await listCodes(tx, true),
    };
  });
  const search = q.trim().toLowerCase();
  const inEr = data.board.filter((c) => c.tab !== "left");
  const count = (k: string) => (k === "all" ? inEr.length : data.board.filter((c) => c.tab === k).length);
  let cards = tab === "all" ? inEr : data.board.filter((c) => c.tab === tab);
  if (search) cards = cards.filter((c) => [c.name, c.number, c.mrn, c.massCasualtyTag, c.bay].some((s) => s?.toLowerCase().includes(search)));
  const mci = data.cfg.massCasualtySince;

  return (
    <PageShell width="wide">
      <AutoRefresh seconds={30} />
      <PageHeader
        icon={Siren}
        eyebrow="Hospital"
        title="Emergency"
        description="Treatment starts before paperwork. Sorted by triage priority, then waiting time."
        actions={
          <div className="flex flex-wrap gap-2">
            {can(ctx, "er:register") && (
              <ButtonLink href="/emergency/new" size="sm">
                <Plus className="h-4 w-4" /> Register arrival
              </ButtonLink>
            )}
            <SpecDialog
              label={<><AlertOctagon className="h-4 w-4" /> Raise code</>}
              variant="danger-outline"
              title="Raise an emergency code"
              description="Responders are paged now; silence escalates every 2 minutes."
              action={raiseCodeAction}
              navigateTo="/emergency/codes/{id}"
              fields={[
                { name: "codeKey", label: "Code", type: "select", required: true, options: data.cfg.codes.map((c) => ({ value: c.key, label: c.name })) },
                { name: "location", label: "Location", required: true, placeholder: "e.g. ER bay 3 / Ward 2 bed 14" },
              ]}
            />
            {can(ctx, "er:treat") && (
              <ConfirmAction
                action={massCasualtyAction}
                input={{ active: !mci }}
                trigger={mci ? "Stand down mass casualty" : "Mass casualty mode"}
                title={mci ? "Stand down mass casualty mode?" : "Activate mass casualty mode?"}
                description={mci ? "New arrivals go back to normal numbering. Tagged patients still unidentified or untriaged are listed for follow-up." : "Every arrival gets an MCI tag, quick registration only. All ER staff are alerted."}
                destructive={!mci}
                variant={mci ? "secondary" : "danger-outline"}
              />
            )}
            <ButtonLink href="/emergency/history" variant="ghost" size="sm">
              <History className="h-4 w-4" /> History
            </ButtonLink>
          </div>
        }
      />

      {mci && (
        <div className="rounded-xl border-2 border-red-500 bg-red-50 px-4 py-3 text-sm font-semibold text-red-800 dark:bg-red-950/50 dark:text-red-200">
          MASS CASUALTY MODE ACTIVE since {formatDateTime(mci, ctx.timezone)}. Quick registration with MCI tags.
        </div>
      )}

      {data.codes.length > 0 && (
        <Panel title="Active emergency codes">
          <ul className="space-y-2">
            {data.codes.map((c) => (
              <li key={c.id}>
                <Link href={`/emergency/codes/${c.id}`} className="flex flex-wrap items-center gap-3 rounded-lg border border-red-300 bg-red-50 px-3 py-2 text-sm hover:bg-red-100 dark:border-red-900 dark:bg-red-950/40">
                  <AlertOctagon className="h-4 w-4 text-red-600" />
                  <span className="font-semibold">{c.codeName}</span>
                  <span>{c.location}</span>
                  <StatusBadge tone={c.status === "raised" ? "danger" : "warning"}>{c.status === "raised" ? "No response yet" : `${(c.responses as unknown[]).length} responding`}</StatusBadge>
                  <span className="text-xs text-zinc-500">{formatDateTime(c.raisedAt, ctx.timezone)}</span>
                </Link>
              </li>
            ))}
          </ul>
        </Panel>
      )}

      <div className="grid gap-5 sm:grid-cols-4">
        <StatCard label="In the ER" value={inEr.length} icon={Users} />
        <StatCard label="Waiting triage" value={count("waiting")} icon={Clock} />
        <StatCard label="Awaiting bed" value={count("awaiting_bed")} icon={Users} />
        <StatCard label="Re-triage due" value={inEr.filter((c) => c.retriageDue).length} icon={AlertOctagon} />
      </div>

      <div className="flex flex-wrap items-end justify-between gap-3">
        <TabNav label="ER board" active={tab} tabs={TABS.map(([key, label]) => ({ key, label, href: `/emergency?tab=${key}`, badge: count(key) ? <span className="rounded-full bg-zinc-900/10 px-1.5 text-xs tabular-nums dark:bg-white/15">{count(key)}</span> : undefined }))} />
        <form action="/emergency" className="flex gap-2">
          <input type="hidden" name="tab" value={tab} />
          <input type="search" name="q" defaultValue={q} placeholder="Name, ER no., MCI tag, bay" aria-label="Search the ER board" className="h-9 w-64 rounded-lg border border-zinc-300 bg-white px-3 text-sm dark:border-zinc-700 dark:bg-zinc-900" />
        </form>
      </div>

      {cards.length === 0 ? (
        <EmptyState icon={Siren} title="No patients here" description={tab === "all" ? "The ER is empty. Register an arrival when a patient comes in." : undefined} />
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {cards.map((c) => (
            <ErCardView key={c.id} c={c} tz={ctx.timezone} />
          ))}
        </div>
      )}
    </PageShell>
  );
}

function ErCardView({ c, tz }: { c: ErCard; tz: string }) {
  return (
    <Link
      href={`/emergency/${c.id}`}
      className={cn("block rounded-xl border border-zinc-200 bg-white p-4 shadow-sm transition hover:shadow-md dark:border-zinc-800 dark:bg-zinc-900", c.retriageDue && "ring-2 ring-amber-400")}
      style={{ borderLeft: `6px solid ${c.levelColour}` }}
    >
      <div className="flex items-start justify-between gap-2">
        <div>
          <div className="font-semibold text-zinc-900 dark:text-zinc-100">{c.name}</div>
          <div className="text-xs text-zinc-500">
            {c.number}
            {c.mrn && ` · ${c.mrn}`}
            {c.age != null && ` · ${c.age} y`}
            {c.sex && ` · ${c.sex}`}
          </div>
        </div>
        <span className="rounded-md px-2 py-0.5 text-xs font-bold text-white" style={{ background: c.levelColour }}>
          {c.triageLevel ? `L${c.triageLevel} ${c.levelName ?? ""}` : "Not triaged"}
        </span>
      </div>
      <div className="mt-2 text-sm text-zinc-700 dark:text-zinc-300">{c.complaint ? labelOf(COMPLAINTS, c.complaint) : <span className="text-zinc-400">Complaint not recorded</span>}</div>
      <div className="mt-3 flex flex-wrap gap-1.5">
        <StatusBadge tone="neutral">{ER_STATUS_LABELS[c.status] ?? c.status}</StatusBadge>
        {c.bay && <StatusBadge tone="info">{`${c.zone ? c.zone.replace("_", " ") + " · " : ""}bay ${c.bay}`}</StatusBadge>}
        {c.retriageDue && <StatusBadge tone="warning">RE-TRIAGE DUE</StatusBadge>}
        {c.isCritical && <StatusBadge tone="danger">Critical</StatusBadge>}
        {c.isolation && <StatusBadge tone="warning">Isolation</StatusBadge>}
        {c.isMlc && <StatusBadge tone="accent">MLC</StatusBadge>}
        {c.allergy && <StatusBadge tone="danger">Allergy</StatusBadge>}
        {c.isUnknown && <StatusBadge tone="warning">Unidentified</StatusBadge>}
        {c.massCasualtyTag && <StatusBadge tone="danger">{c.massCasualtyTag}</StatusBadge>}
      </div>
      <div className="mt-3 flex justify-between text-xs text-zinc-500">
        <span>{c.tab === "left" ? `Left ${formatDateTime(c.exitedAt ?? c.updatedAt, tz)}` : `Waiting ${waited(c.waitingMinutes)}`}</span>
        <span>{c.doctorName ?? "No doctor yet"}</span>
      </div>
    </Link>
  );
}
