import { forbidden } from "next/navigation";
import { AlarmClock, Brush, CheckCheck, Shirt, Trash2, Wrench } from "lucide-react";
import { EmptyState, PageHeader, PageShell, Panel, StatCard } from "@/components/app/page";
import { DataTable } from "@/components/app/data-table";
import { StatusBadge, type BadgeTone } from "@/components/app/status-badge";
import { TabNav } from "@/components/app/tabs";
import { ConfirmAction } from "@/components/app/dialogs";
import { AutoRefresh } from "@/components/app/auto-refresh";
import { SpecDialog } from "@/components/hospital/spec-form";
import { can, requireClinic } from "@/lib/auth/clinic-session";
import { withClinic } from "@/lib/db";
import { formatDateTime, formatRelative } from "@/lib/format";
import { todayInTimeZone } from "@/lib/time";
import { bedBoardData } from "@/features/hospital/requests.service";
import { stores } from "@/features/hospital/stock.service";
import { bedsWithoutTask, linenWasteEntries, listTasks, listTickets } from "@/features/hospital/housekeeping.service";
import { assignTaskAction, completeTaskAction, createTaskAction, linenWasteAction, raiseTicketAction, startTaskAction, updateTicketAction, verifyTaskAction } from "@/features/hospital/housekeeping.actions";
import { CLEANING_TASKS, HOUSEKEEPING_STATUS_LABELS, LINEN_ACTIONS, REWORK_REASONS, WASTE_CATEGORIES, labelOf } from "@/features/hospital/lists";

export const metadata = { title: "Housekeeping" };

const TABS = [
  { key: "open", label: "Open" },
  { key: "mine", label: "Mine" },
  { key: "progress", label: "In progress" },
  { key: "verify", label: "To verify" },
  { key: "overdue", label: "Overdue" },
  { key: "done", label: "Done" },
  { key: "maintenance", label: "Maintenance" },
  { key: "linen", label: "Linen" },
  { key: "waste", label: "Waste" },
] as const;

const TONE: Record<string, BadgeTone> = { pending: "warning", assigned: "info", in_progress: "accent", completed: "info", verified: "success", rework: "danger" };

export default async function HousekeepingPage({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const ctx = await requireClinic({ module: "hms_housekeeping" });
  const { tab: raw } = await searchParams;
  const tab = TABS.some((t) => t.key === raw) ? raw! : "open";
  const worker = can(ctx, "housekeeping:work");
  const verifier = can(ctx, "nursing:care") || can(ctx, "bed:manage");
  if (!worker && !verifier) forbidden();
  const data = await withClinic({ clinicId: ctx.clinicId, userId: ctx.userId }, async (tx) => {
    const board = await bedBoardData(tx, ctx.clinicId, todayInTimeZone(ctx.timezone));
    const open = await listTasks(tx, ["pending", "assigned", "in_progress", "completed", "rework"]);
    const now = new Date().getTime();
    return {
      open: open.map((t) => ({ ...t, overdue: !!t.dueAt && t.dueAt.getTime() < now && t.status !== "completed" })),
      done: tab === "done" ? await listTasks(tx, ["verified"]) : [],
      waiting: await bedsWithoutTask(tx, board),
      beds: board.filter((b) => b.status !== "retired").map((b) => ({ value: b.id, label: `${b.code} · ${b.ward} · ${b.status.replace("_", " ")}` })),
      areas: (await stores(tx)).map((s) => ({ value: s.id, label: s.label })),
      tickets: tab === "maintenance" ? await listTickets(tx, true) : [],
      linen: tab === "linen" ? await linenWasteEntries(tx, "linen") : [],
      waste: tab === "waste" ? await linenWasteEntries(tx, "waste") : [],
    };
  });
  const byTab: Record<string, typeof data.open> = {
    open: data.open.filter((t) => t.status === "pending" || t.status === "rework" || (t.status === "assigned" && t.assignedTo !== ctx.userId)),
    mine: data.open.filter((t) => t.assignedTo === ctx.userId && t.status !== "completed"),
    progress: data.open.filter((t) => t.status === "in_progress"),
    verify: data.open.filter((t) => t.status === "completed"),
    overdue: data.open.filter((t) => t.overdue),
  };
  const rows = tab === "done" ? data.done.map((t) => ({ ...t, overdue: false })) : (byTab[tab] ?? []);

  return (
    <PageShell width="wide">
      <AutoRefresh seconds={30} />
      <PageHeader
        icon={Brush}
        eyebrow="Hospital"
        title="Housekeeping"
        description="Bed turnover and terminal cleaning, spills and daily rounds. A bed turns vacant-ready only after a nurse or the bed manager verifies the cleaning."
        actions={
          <div className="flex flex-wrap gap-2">
            <SpecDialog label="New task" title="New housekeeping task" variant="primary" action={createTaskAction} fields={[{ name: "taskType", label: "Task", type: "select", options: CLEANING_TASKS, required: true, half: true }, { name: "isUrgent", label: "Urgent", type: "checkbox", half: true }, { name: "bedId", label: "Bed", type: "select", options: data.beds, half: true }, { name: "locationId", label: "Or area", type: "select", options: data.areas, half: true }, { name: "description", label: "Details" }]} />
            <SpecDialog label="Maintenance" title="Raise maintenance ticket" action={raiseTicketAction} fields={[{ name: "bedId", label: "Bed", type: "select", options: data.beds, half: true }, { name: "locationId", label: "Or area", type: "select", options: data.areas, half: true }, { name: "issue", label: "Issue", type: "textarea", required: true }, { name: "blocksBed", label: "Block the bed until fixed", type: "checkbox" }]} />
          </div>
        }
      />
      <div className="grid gap-4 sm:grid-cols-4">
        <StatCard label="Open tasks" value={String(data.open.filter((t) => t.status !== "completed").length)} icon={Brush} />
        <StatCard label="To verify" value={String(byTab.verify.length)} icon={CheckCheck} />
        <StatCard label="Overdue" value={String(byTab.overdue.length)} icon={AlarmClock} />
        <StatCard label="Beds without a task" value={String(data.waiting.length)} icon={Wrench} />
      </div>

      {data.waiting.length > 0 && (worker || verifier) && (
        <Panel title="Beds waiting for cleaning without a task" description="Older discharges or beds set to cleaning before housekeeping was on.">
          <div className="flex flex-wrap gap-2">
            {data.waiting.map((b) => (
              <ConfirmAction key={b.id} action={createTaskAction} input={{ taskType: "turnover", bedId: b.id, isUrgent: true }} trigger={`Create task: ${b.code}`} title={`Turnover clean of ${b.code}?`} description={b.ward} />
            ))}
          </div>
        </Panel>
      )}

      <TabNav label="Housekeeping views" active={tab} tabs={TABS.map((t) => ({ key: t.key, label: t.key in byTab ? `${t.label} (${byTab[t.key].length})` : t.label, href: `/housekeeping?tab=${t.key}` }))} />

      {["open", "mine", "progress", "verify", "overdue", "done"].includes(tab) && (
        <Panel flush>
          <DataTable
            rows={rows}
            rowKey={(t) => t.id}
            empty={<EmptyState icon={Brush} title="Nothing here" />}
            columns={[
              { key: "w", header: "Where", cell: (t) => <span><span className="font-medium">{t.bedCode ? `Bed ${t.bedCode}` : (t.area ?? "—")}</span>{t.isUrgent && <span className="ml-2 text-xs font-semibold text-red-600">urgent</span>}<span className="block text-xs text-zinc-500">{t.description}</span></span> },
              { key: "t", header: "Task", cell: (t) => labelOf(CLEANING_TASKS, t.taskType) },
              { key: "who", header: "Assigned", hideOnMobile: true, cell: (t) => t.assigneeName ?? "—" },
              { key: "due", header: tab === "done" ? "Verified" : "Due", cell: (t) => (tab === "done" ? (t.verifiedAt ? formatDateTime(t.verifiedAt, ctx.timezone) : "—") : t.dueAt ? <span className={t.overdue ? "font-semibold text-red-600" : ""}>{formatRelative(t.dueAt)}</span> : "—") },
              { key: "s", header: "Status", cell: (t) => <span><StatusBadge tone={TONE[t.status] ?? "neutral"}>{HOUSEKEEPING_STATUS_LABELS[t.status] ?? t.status}</StatusBadge>{t.reworkReason && t.status === "rework" && <span className="block text-xs text-red-600">{labelOf(REWORK_REASONS, t.reworkReason)}</span>}</span> },
              {
                key: "x",
                header: "",
                align: "right",
                cell: (t) => (
                  <div className="flex flex-wrap justify-end gap-1">
                    {worker && (t.status === "pending" || t.status === "rework") && !t.assignedTo && <ConfirmAction action={assignTaskAction} input={{ id: t.id }} trigger="Take" title="Take this task?" description={t.description ?? ""} variant="ghost" />}
                    {worker && ["pending", "assigned", "rework"].includes(t.status) && <ConfirmAction action={startTaskAction} input={{ id: t.id }} trigger="Start" title="Start cleaning?" description={t.description ?? ""} variant="primary" />}
                    {worker && t.status === "in_progress" && (
                      <SpecDialog
                        label="Done"
                        title="Cleaning done"
                        description="Tick every step. A supervisor will verify."
                        action={completeTaskAction}
                        hidden={{ id: t.id }}
                        fields={[{ name: "done", label: "Checklist", type: "checks", options: t.checklistItems.map((c) => ({ value: c.item, label: c.item })) }, { name: "note", label: "Note or photo reference" }]}
                      />
                    )}
                    {verifier && t.status === "completed" && t.assignedTo !== ctx.userId && (
                      <>
                        <ConfirmAction action={verifyTaskAction} input={{ id: t.id, ok: "yes" }} trigger="Verify" title="Cleaning verified?" description={t.bedCode ? `Bed ${t.bedCode} becomes vacant-ready.` : "The task closes."} variant="primary" />
                        <SpecDialog label="Rework" title="Send back for rework" danger variant="ghost" action={verifyTaskAction} hidden={{ id: t.id, ok: "no" }} fields={[{ name: "reason", label: "What needs redoing", type: "select", options: REWORK_REASONS, required: true }, { name: "note", label: "Note" }]} />
                      </>
                    )}
                  </div>
                ),
              },
            ]}
          />
        </Panel>
      )}

      {tab === "maintenance" && (
        <Panel flush title="Open maintenance tickets" description="A ticket that blocks a bed keeps it off the board; once fixed the bed goes for cleaning.">
          <DataTable
            rows={data.tickets}
            rowKey={(t) => t.id}
            empty={<EmptyState icon={Wrench} title="No open tickets" />}
            columns={[
              { key: "w", header: "Where", cell: (t) => (t.bedCode ? `Bed ${t.bedCode}` : (t.area ?? "—")) },
              { key: "i", header: "Issue", cell: (t) => <span>{t.issue}{t.blocksBed && <span className="ml-2 text-xs font-semibold text-red-600">bed blocked</span>}</span> },
              { key: "by", header: "Raised", hideOnMobile: true, cell: (t) => `${formatDateTime(t.createdAt, ctx.timezone)} · ${t.byName}` },
              { key: "s", header: "Status", cell: (t) => <StatusBadge tone={t.status === "open" ? "warning" : "info"}>{t.status === "open" ? "Open" : "In progress"}</StatusBadge> },
              {
                key: "x",
                header: "",
                align: "right",
                cell: (t) => (
                  <div className="flex justify-end gap-1">
                    {t.status === "open" && <ConfirmAction action={updateTicketAction} input={{ id: t.id, status: "in_progress" }} trigger="Start" title="Work started?" description={t.issue} variant="ghost" />}
                    <SpecDialog label="Resolve" title="Resolve ticket" action={updateTicketAction} hidden={{ id: t.id, status: "resolved" }} fields={[{ name: "resolution", label: "What was done", type: "textarea", required: true }]} />
                  </div>
                ),
              },
            ]}
          />
        </Panel>
      )}

      {(tab === "linen" || tab === "waste") && (
        <Panel
          flush
          title={tab === "linen" ? "Linen log" : "Biomedical waste log"}
          description={tab === "linen" ? "Issued, soiled, sent to laundry and returned." : "Bags by colour, weighed and handed to the authorised collector."}
          actions={
            worker ? (
              <SpecDialog
                label={tab === "linen" ? "Log linen" : "Log waste"}
                title={tab === "linen" ? "Log linen" : "Log waste handover"}
                action={linenWasteAction}
                hidden={{ kind: tab }}
                fields={[
                  { name: "category", label: tab === "linen" ? "Action" : "Colour", type: "select", options: tab === "linen" ? LINEN_ACTIONS : WASTE_CATEGORIES, required: true, half: true },
                  { name: "locationId", label: "Area", type: "select", options: data.areas, half: true },
                  { name: "quantity", label: "Quantity", required: true, half: true },
                  { name: "unit", label: "Unit", type: "select", options: [{ value: "pcs", label: "Pieces" }, { value: "kg", label: "kg" }], required: true, defaultValue: tab === "linen" ? "pcs" : "kg", half: true },
                  { name: "handedTo", label: tab === "linen" ? "Laundry or person" : "Handed to (collector)" },
                ]}
              />
            ) : undefined
          }
        >
          <DataTable
            rows={tab === "linen" ? data.linen : data.waste}
            rowKey={(l) => l.id}
            empty={<EmptyState icon={tab === "linen" ? Shirt : Trash2} title="Nothing logged yet" />}
            columns={[
              { key: "at", header: "When", cell: (l) => formatDateTime(l.recordedAt, ctx.timezone) },
              { key: "c", header: tab === "linen" ? "Action" : "Colour", cell: (l) => labelOf(tab === "linen" ? LINEN_ACTIONS : WASTE_CATEGORIES, l.category) },
              { key: "q", header: "Quantity", align: "right", cell: (l) => `${l.quantity} ${l.unit}` },
              { key: "a", header: "Area", hideOnMobile: true, cell: (l) => l.area ?? "—" },
              { key: "h", header: "Handed to", hideOnMobile: true, cell: (l) => l.handedTo ?? "—" },
              { key: "by", header: "By", hideOnMobile: true, cell: (l) => l.byName },
            ]}
          />
        </Panel>
      )}
    </PageShell>
  );
}
