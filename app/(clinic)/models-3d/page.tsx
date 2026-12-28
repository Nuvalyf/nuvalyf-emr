import { promises as fs } from "fs";
import path from "path";
import Link from "next/link";
import { Box, ChevronLeft, ChevronRight, Search } from "lucide-react";
import { ButtonLink, buttonClass } from "@/components/app/buttons";
import { DataTable } from "@/components/app/data-table";
import { EmptyState, PageHeader, PageShell, Panel } from "@/components/app/page";
import { StatusBadge } from "@/components/app/status-badge";
import { TabNav } from "@/components/app/tabs";
import { inputClass } from "@/components/app/styles";
import { requireClinic } from "@/lib/auth/clinic-session";
import { withClinic } from "@/lib/db";
import { formatDate } from "@/lib/format";
import { todayInTimeZone } from "@/lib/time";
import { cn } from "@/lib/utils";
import { listPatientsPage, searchPatients, type PatientSummary } from "@/features/patients/patients.service";
import { ORGAN_CATALOG, SHOWN_ORGAN_KEYS, isOrganKey } from "@/features/models3d/organ-catalog";
import { summarizeClinicPoints, type PointsSummary } from "@/features/models3d/point-store.service";

export const metadata = { title: "3D organ models" };

const PAGE_SIZE = 50;
const SEX_LABEL: Record<string, string> = { male: "M", female: "F", other: "Other", unknown: "—" };
const FILTERS = ["all", "with", "without"] as const;
type Filter = (typeof FILTERS)[number];

/** Which organ models have been delivered to public/3d-models/organs/. */
async function deliveredModels() {
  const entries = await Promise.all(
    SHOWN_ORGAN_KEYS.map(async (key) => {
      const file = path.join(process.cwd(), "public", ORGAN_CATALOG[key].modelFile);
      const size = await fs.stat(file).then((s) => s.size, () => null);
      return [key, size] as const;
    }),
  );
  return new Map(entries);
}

function organName(key: string) {
  return isOrganKey(key) ? ORGAN_CATALOG[key].displayName : key;
}

type Row = PatientSummary & { model: PointsSummary | null };

export default async function ModelsPage({ searchParams }: { searchParams: Promise<{ q?: string; show?: string; page?: string }> }) {
  const ctx = await requireClinic({ permission: ["model3d:read", "patient:read"], module: "models_3d" });
  const sp = await searchParams;
  const search = (sp.q ?? "").trim().slice(0, 100);
  const filter: Filter = FILTERS.includes(sp.show as Filter) ? (sp.show as Filter) : "all";
  const page = Math.max(1, Math.floor(Number(sp.page) || 1));
  const today = todayInTimeZone(ctx.timezone);

  const [summaries, delivered] = await Promise.all([summarizeClinicPoints(ctx.clinicId), deliveredModels()]);
  const withModel = [...summaries.keys()];

  const { rows, total } = await withClinic({ clinicId: ctx.clinicId, userId: ctx.userId }, async (tx) => {
    if (search.length >= 1) {
      let found = await searchPatients(tx, search, today, 100);
      if (filter === "with") found = found.filter((p) => summaries.has(p.id));
      if (filter === "without") found = found.filter((p) => !summaries.has(p.id));
      return { rows: found, total: found.length };
    }
    if (filter === "with") return listPatientsPage(tx, today, { ids: withModel, offset: (page - 1) * PAGE_SIZE, limit: PAGE_SIZE });
    if (filter === "without") {
      // Few patients have a model; filter a large page, good enough for a clinic list.
      const all = await listPatientsPage(tx, today, { offset: 0, limit: 5000 });
      const rest = all.rows.filter((p) => !summaries.has(p.id));
      return { rows: rest.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE), total: rest.length };
    }
    return listPatientsPage(tx, today, { offset: (page - 1) * PAGE_SIZE, limit: PAGE_SIZE });
  });

  const tableRows: Row[] = rows.map((p) => ({ ...p, model: summaries.get(p.id) ?? null }));
  const pages = search ? 1 : Math.max(1, Math.ceil(total / PAGE_SIZE));
  const href = (next: { show?: Filter; page?: number }) => {
    const params = new URLSearchParams();
    if (search) params.set("q", search);
    const show = next.show ?? filter;
    if (show !== "all") params.set("show", show);
    if (next.page && next.page > 1) params.set("page", String(next.page));
    const s = params.toString();
    return `/models-3d${s ? `?${s}` : ""}`;
  };

  return (
    <PageShell width="wide">
      <PageHeader
        icon={Box}
        eyebrow={ctx.clinicName}
        title="3D organ models"
        description="Every patient of the clinic. Open a patient's 3D model to mark where a condition is on the shared organ models."
      />

      <form action="/models-3d" className="flex flex-col gap-3 sm:flex-row" role="search">
        {filter !== "all" && <input type="hidden" name="show" value={filter} />}
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-400" aria-hidden />
          <input
            type="search"
            name="q"
            defaultValue={search}
            aria-label="Find a patient"
            placeholder="Filter by patient name, phone or PID (e.g. P-000042)"
            autoComplete="off"
            className={cn(inputClass, "h-11 pl-10")}
          />
        </div>
        <button type="submit" className={buttonClass("primary", "md")}>
          Search
        </button>
        {search && (
          <ButtonLink href={href({ page: 1 })} variant="secondary">
            Clear
          </ButtonLink>
        )}
      </form>

      <TabNav
        label="Show patients"
        active={filter}
        tabs={[
          { key: "all", label: "All patients", href: href({ show: "all" }) },
          { key: "with", label: "Has 3D model", href: href({ show: "with" }), badge: <StatusBadge tone="success">{summaries.size}</StatusBadge> },
          { key: "without", label: "No 3D model", href: href({ show: "without" }) },
        ]}
      />

      <Panel
        flush
        title={search ? `${total} match${total === 1 ? "" : "es"} for "${search}"` : `${total} patient${total === 1 ? "" : "s"}`}
        description="A patient has a 3D model once at least one point has been marked on any organ, or the dental chart has been filled in."
      >
        <DataTable
          rows={tableRows}
          rowKey={(p) => p.id}
          empty={<EmptyState icon={Search} title={search ? "No matching patients" : "No patients here"} description={search ? "Check the spelling or try the mobile number." : "Registered patients will appear here."} />}
          columns={[
            {
              key: "pid",
              header: "PID",
              cell: (p) => <span className="font-mono text-xs font-semibold text-zinc-700 dark:text-zinc-300">{p.mrn}</span>,
            },
            {
              key: "name",
              header: "Patient name",
              cell: (p) => (
                <Link href={`/patients/${p.id}`} className="group block">
                  <span className="font-semibold text-zinc-900 group-hover:underline dark:text-zinc-100">{p.name}</span>
                  <span className="block text-xs text-zinc-500">
                    {p.age ?? "—"} y · {SEX_LABEL[p.sex] ?? p.sex}
                    {p.mobile ? ` · ${p.mobile}` : ""}
                  </span>
                </Link>
              ),
            },
            {
              key: "model",
              header: "3D model",
              cell: (p) =>
                p.model ? (
                  <div className="space-y-1">
                    <StatusBadge tone="success">● Has 3D model</StatusBadge>
                    <span className="block text-xs text-zinc-500">
                      {p.model.total} point{p.model.total === 1 ? "" : "s"}
                      {p.model.active ? ` (${p.model.active} active)` : ""} · {p.model.organs.map(organName).join(", ")}
                    </span>
                  </div>
                ) : (
                  <StatusBadge tone="neutral">○ No 3D model</StatusBadge>
                ),
            },
            {
              key: "updated",
              header: "Last 3D update",
              hideOnMobile: true,
              cell: (p) => (p.model?.updatedAt ? formatDate(p.model.updatedAt, ctx.timezone) : "—"),
            },
            {
              key: "open",
              header: "",
              align: "right",
              cell: (p) => (
                <ButtonLink href={`/models-3d/${p.id}`} size="sm" variant={p.model ? "primary" : "secondary"}>
                  <Box className="h-4 w-4" /> {p.model ? "Open 3D model" : "Create 3D model"}
                </ButtonLink>
              ),
            },
          ]}
        />
        {pages > 1 && (
          <div className="flex items-center justify-between gap-3 border-t border-zinc-100 px-6 py-3 text-sm text-zinc-500 dark:border-zinc-800">
            <span>
              Page {page} of {pages}
            </span>
            <span className="flex gap-2">
              {page > 1 && (
                <ButtonLink href={href({ page: page - 1 })} variant="secondary" size="sm">
                  <ChevronLeft className="h-4 w-4" /> Previous
                </ButtonLink>
              )}
              {page < pages && (
                <ButtonLink href={href({ page: page + 1 })} variant="secondary" size="sm">
                  Next <ChevronRight className="h-4 w-4" />
                </ButtonLink>
              )}
            </span>
          </div>
        )}
      </Panel>

      <Panel title="Organ catalog" description="Shared reference models, one per organ. A model that has not been delivered yet can be opened, but points cannot be placed on it." flush>
        <ul className="divide-y divide-zinc-100 dark:divide-zinc-800">
          {SHOWN_ORGAN_KEYS.map((key) => {
            const size = delivered.get(key);
            return (
              <li key={key} className="flex items-center justify-between gap-3 px-6 py-3">
                <span>
                  <span className="block text-sm font-medium text-zinc-900 dark:text-zinc-100">{ORGAN_CATALOG[key].displayName}</span>
                  <span className="font-mono text-xs text-zinc-500">{ORGAN_CATALOG[key].modelFile}</span>
                </span>
                {size != null ? <StatusBadge tone="success">{(size / 1024 / 1024).toFixed(1)} MB</StatusBadge> : <StatusBadge tone="warning">Not delivered</StatusBadge>}
              </li>
            );
          })}
        </ul>
      </Panel>
    </PageShell>
  );
}
