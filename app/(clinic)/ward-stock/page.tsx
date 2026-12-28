import Link from "next/link";
import { AlertTriangle, Boxes, PackageCheck, Pill, Siren } from "lucide-react";
import { EmptyState, PageHeader, PageShell, Panel, StatCard } from "@/components/app/page";
import { DataTable } from "@/components/app/data-table";
import { StatusBadge, type BadgeTone } from "@/components/app/status-badge";
import { TabNav } from "@/components/app/tabs";
import { ConfirmAction } from "@/components/app/dialogs";
import { SpecDialog, type FieldSpec } from "@/components/hospital/spec-form";
import { can, hasModule, requireClinic } from "@/lib/auth/clinic-session";
import { withClinic } from "@/lib/db";
import { formatDate, formatDateTime } from "@/lib/format";
import { formatMoney } from "@/lib/money";
import { todayInTimeZone } from "@/lib/time";
import { getClinicSettings } from "@/features/settings/settings.service";
import { clinicalStaff } from "@/features/hospital/staff-options";
import {
  admittedOptions,
  batchesAt,
  expiryList,
  listCarts,
  listCounts,
  listIndents,
  listItems,
  listMedicineRequests,
  recentMoves,
  stockOnHand,
  stores,
} from "@/features/hospital/stock.service";
import {
  cartCheckAction,
  closeIndentAction,
  damageAction,
  decideIndentAction,
  issueIndentAction,
  medicineStatusAction,
  raiseIndentAction,
  recallAction,
  receiveIndentAction,
  receiveStockAction,
  requestMedicineAction,
  returnStockAction,
  saveCartAction,
  saveItemAction,
  setLevelAction,
  startCountAction,
  submitCountAction,
  submitIndentAction,
  useItemAction,
} from "@/features/hospital/stock.actions";
import { COUNT_REASONS, INDENT_PRIORITIES, ITEM_CATEGORIES, RETURN_REASONS, labelOf } from "@/features/hospital/lists";

export const metadata = { title: "Ward stock" };

const TABS = [
  { key: "stock", label: "Stock on hand" },
  { key: "indents", label: "Indents" },
  { key: "receipts", label: "Receipts" },
  { key: "returns", label: "Returns and damage" },
  { key: "transfers", label: "Branch transfers" },
  { key: "counts", label: "Counts" },
  { key: "expiry", label: "Expiry and recalls" },
  { key: "carts", label: "Crash carts" },
  { key: "medicines", label: "Ward medicines" },
  { key: "items", label: "Items" },
] as const;

const FLAG: Record<string, { label: string; tone: BadgeTone }> = {
  in_stock: { label: "In stock", tone: "success" },
  low: { label: "Low", tone: "warning" },
  out: { label: "Out", tone: "danger" },
  near_expiry: { label: "Near expiry", tone: "warning" },
  expired: { label: "Expired", tone: "danger" },
  recalled: { label: "Recalled", tone: "danger" },
};
const INDENT_TONE: Record<string, BadgeTone> = { draft: "neutral", submitted: "info", approved: "accent", rejected: "danger", issued: "info", partly_issued: "warning", received: "success", discrepancy: "danger", closed: "neutral", cancelled: "neutral" };
const CART_TONE: Record<string, BadgeTone> = { ready: "success", seal_broken: "danger", restock_required: "warning" };
const MED_LABEL: Record<string, string> = { requested: "Requested", issued: "Issued", not_available: "Not available", received: "Received", returned: "Returned", closed: "Closed" };
const MOVE_LABEL: Record<string, string> = { receive: "Received", use: "Used", return: "Returned", adjust: "Count adjustment", transfer_out: "Sent out", transfer_in: "Received in", damage: "Written off", issue: "Issued", patient_return: "Patient return" };

export default async function WardStockPage({ searchParams }: { searchParams: Promise<{ tab?: string; store?: string }> }) {
  const ctx = await requireClinic({ permission: "wardstock:use", module: "hms_stock" });
  const sp = await searchParams;
  const tab = TABS.some((t) => t.key === sp.tab) ? sp.tab! : "stock";
  const today = todayInTimeZone(ctx.timezone);
  const manage = can(ctx, "wardstock:manage");
  const data = await withClinic({ clinicId: ctx.clinicId, userId: ctx.userId }, async (tx) => {
    const storeList = await stores(tx);
    const store = storeList.some((s) => s.id === sp.store) ? sp.store! : null;
    const staff = await clinicalStaff(tx);
    return {
      stores: storeList,
      store,
      items: await listItems(tx),
      stock: tab === "stock" || tab === "items" ? await stockOnHand(tx, store, today) : [],
      batches: ["stock", "returns", "expiry"].includes(tab) ? await batchesAt(tx, store) : [],
      indents: tab === "indents" ? await listIndents(tx, "ward") : tab === "transfers" ? await listIndents(tx, "branch") : [],
      moves: tab === "receipts" ? await recentMoves(tx, ["receive", "transfer_in"]) : tab === "returns" ? await recentMoves(tx, ["return", "damage", "adjust", "patient_return"]) : [],
      counts: tab === "counts" ? await listCounts(tx) : [],
      expiry: tab === "expiry" || tab === "stock" ? await expiryList(tx, today) : [],
      carts: tab === "carts" ? await listCarts(tx) : [],
      medicines: tab === "medicines" ? await listMedicineRequests(tx, true) : [],
      admitted: tab === "stock" || tab === "medicines" ? await admittedOptions(tx) : [],
      witnesses: [...staff.nurses, ...staff.doctors].filter((s) => s.value !== ctx.userId),
      currency: (await getClinicSettings(tx, ctx.clinicId)).currency,
    };
  });
  const money = (v: string) => formatMoney(v, data.currency);
  const storeOpts = data.stores.map((s) => ({ value: s.id, label: s.label }));
  const wardOpts = data.stores.filter((s) => s.kind === "ward").map((s) => ({ value: s.id, label: s.label }));
  const branchOpts = data.stores.filter((s) => s.kind === "branch").map((s) => ({ value: s.id, label: s.label }));
  const itemOpts = data.items.filter((i) => i.isActive).map((i) => ({ value: i.id, label: `${i.name} (${i.unit})${i.isControlled ? " · controlled" : ""}` }));
  const batchOpts = data.batches.map((b) => ({ value: b.id, label: b.label }));
  const href = (t: string, store = data.store) => `/ward-stock?tab=${t}${store ? `&store=${store}` : ""}`;
  const lineFields: FieldSpec[] = [1, 2, 3, 4, 5].flatMap((n) => [
    { name: `item${n}`, label: `Item ${n}`, type: "select", options: itemOpts, required: n === 1, half: true } as FieldSpec,
    { name: `qty${n}`, label: "Quantity", type: "number", min: 0, required: n === 1, half: true } as FieldSpec,
  ]);
  const flagged = data.stock.filter((s) => s.flag !== "in_stock");

  const actions = (
    <div className="flex flex-wrap gap-2">
      <SpecDialog
        label="+ Use item"
        title="Use item"
        description="Taken first-expiry-first-out. Expired and recalled stock is never issued. A chargeable item used on a patient goes on their bill."
        variant="primary"
        action={useItemAction}
        fields={[
          { name: "locationId", label: "Store", type: "select", options: storeOpts, required: true, defaultValue: data.store, half: true },
          { name: "itemId", label: "Item", type: "select", options: itemOpts, required: true, half: true },
          { name: "quantity", label: "Quantity", type: "number", required: true, min: 1, defaultValue: 1, half: true },
          { name: "admissionId", label: "Patient (to charge)", type: "select", options: data.admitted, half: true },
          { name: "witnessId", label: "Witness (controlled items)", type: "select", options: data.witnesses },
          { name: "note", label: "Note" },
        ]}
      />
      <SpecDialog label="Raise indent" title="Raise indent to the store" action={raiseIndentAction} hidden={{ kind: "ward" }} wide fields={[{ name: "fromLocationId", label: "For ward", type: "select", options: wardOpts, required: true, defaultValue: data.store, half: true }, { name: "toLocationId", label: "From store", type: "select", options: branchOpts, required: true, defaultValue: branchOpts[0]?.value, half: true }, { name: "priority", label: "Priority", type: "select", options: INDENT_PRIORITIES, required: true, defaultValue: "routine", half: true }, { name: "draft", label: "Save as draft", type: "checkbox", half: true }, ...lineFields, { name: "note", label: "Note" }]} />
      {manage && (
        <SpecDialog
          label="Receive"
          title="Receive stock"
          description="Supplier delivery or opening stock into a store."
          action={receiveStockAction}
          fields={[
            { name: "locationId", label: "Store", type: "select", options: storeOpts, required: true, defaultValue: data.store ?? branchOpts[0]?.value, half: true },
            { name: "itemId", label: "Item", type: "select", options: itemOpts, required: true, half: true },
            { name: "batchNo", label: "Batch", required: true, half: true },
            { name: "expiry", label: "Expiry", type: "date", half: true, min: today },
            { name: "quantity", label: "Quantity", type: "number", required: true, min: 1, half: true },
            { name: "note", label: "Invoice or note", half: true },
          ]}
        />
      )}
      <SpecDialog label="Return" title="Return to store" action={returnStockAction} fields={[{ name: "batchId", label: "Batch", type: "select", options: batchOpts, required: true }, { name: "quantity", label: "Quantity", type: "number", required: true, min: 1, half: true }, { name: "reason", label: "Reason", type: "select", options: RETURN_REASONS, required: true, half: true }, { name: "toLocationId", label: "Back to store", type: "select", options: branchOpts, defaultValue: branchOpts[0]?.value, hint: "Unused stock goes back on the store's shelf." }, { name: "note", label: "Note" }]} />
      {manage && <SpecDialog label="Transfer" title="Branch-to-branch transfer" action={raiseIndentAction} hidden={{ kind: "branch" }} wide fields={[{ name: "fromLocationId", label: "To (asking store)", type: "select", options: storeOpts, required: true, half: true }, { name: "toLocationId", label: "From (sending store)", type: "select", options: storeOpts, required: true, half: true }, { name: "priority", label: "Priority", type: "select", options: INDENT_PRIORITIES, required: true, defaultValue: "routine" }, ...lineFields, { name: "note", label: "Note" }]} />}
      <SpecDialog label="Start count" title="Start a stock count" description="Freezes what the system thinks is on the shelf; count and enter the real numbers." action={startCountAction} navigateTo="/ward-stock?tab=counts" fields={[{ name: "locationId", label: "Store", type: "select", options: storeOpts, required: true, defaultValue: data.store }]} />
      <SpecDialog label="Report damage" title="Report damage or loss" description={hasModule(ctx, "hms_approvals") ? "Goes to an administrator to approve the write-off." : "Written off at once."} danger action={damageAction} fields={[{ name: "batchId", label: "Batch", type: "select", options: batchOpts, required: true }, { name: "quantity", label: "Quantity", type: "number", required: true, min: 1, half: true }, { name: "reason", label: "Reason", type: "select", options: COUNT_REASONS, required: true, half: true }, { name: "note", label: "Note" }]} />
    </div>
  );

  return (
    <PageShell width="wide">
      <PageHeader icon={Boxes} eyebrow="Hospital" title="Ward stock" description="Stock on each ward and the branch store, indents, counts, expiry, crash carts and ward medicine requests. Every change is kept in the stock ledger." actions={actions} />
      <div className="grid gap-4 sm:grid-cols-4">
        <StatCard label="Items flagged" value={String(flagged.length)} icon={AlertTriangle} />
        <StatCard label="Out of stock" value={String(data.stock.filter((s) => s.flag === "out").length)} icon={Boxes} />
        <StatCard label="Expiring / recalled batches" value={String(data.expiry.length)} icon={PackageCheck} />
        <StatCard label="Items" value={String(data.items.length)} icon={Pill} />
      </div>
      <TabNav label="Stock views" active={tab} tabs={TABS.map((t) => ({ key: t.key, label: t.label, href: href(t.key) }))} />
      {["stock", "returns", "expiry", "items"].includes(tab) && (
        <div className="flex flex-wrap gap-2 text-sm">
          <span className="text-zinc-500">Store:</span>
          <Link href={href(tab, null)} className={!data.store ? "font-semibold" : "text-(--accent-solid) hover:underline"}>
            All
          </Link>
          {data.stores.map((s) => (
            <Link key={s.id} href={href(tab, s.id)} className={data.store === s.id ? "font-semibold" : "text-(--accent-solid) hover:underline"}>
              {s.label}
            </Link>
          ))}
        </div>
      )}

      {tab === "stock" && (
        <Panel flush>
          <DataTable
            rows={data.stock}
            rowKey={(s) => `${s.itemId}:${s.locationId}`}
            empty={<EmptyState icon={Boxes} title="No stock yet" description="Add items on the Items tab, then receive stock into a store." />}
            columns={[
              { key: "i", header: "Item", cell: (s) => <span><span className="font-medium">{s.name}</span>{s.isControlled && <span className="ml-2 text-xs text-red-600">controlled</span>}<span className="block text-xs text-zinc-500">{labelOf(ITEM_CATEGORIES, s.category)} · {s.store}</span></span> },
              { key: "q", header: "On hand", align: "right", cell: (s) => `${s.onHand} ${s.unit}` },
              { key: "par", header: "Par / reorder", align: "right", hideOnMobile: true, cell: (s) => `${s.par} / ${s.reorder}` },
              { key: "exp", header: "Next expiry", hideOnMobile: true, cell: (s) => (s.nextExpiry ? formatDate(s.nextExpiry, ctx.timezone) : "—") },
              { key: "b", header: "Batches", hideOnMobile: true, cell: (s) => s.batches.filter((b) => b.quantity > 0).map((b) => `${b.batchNo} (${b.quantity})`).join(", ") || "—" },
              { key: "f", header: "Status", cell: (s) => <span className="flex flex-wrap gap-1">{(s.flags.length ? s.flags : ["in_stock"]).map((f) => <StatusBadge key={f} tone={FLAG[f].tone}>{FLAG[f].label}</StatusBadge>)}</span> },
            ]}
          />
        </Panel>
      )}

      {(tab === "indents" || tab === "transfers") && (
        <Panel flush description={tab === "indents" ? "Draft → submitted → approved → issued → received → closed. Items below the reorder level raise an indent by themselves." : "Stock moved between branch stores."}>
          <DataTable
            rows={data.indents}
            rowKey={(i) => i.id}
            empty={<EmptyState icon={PackageCheck} title={tab === "indents" ? "No indents" : "No branch transfers"} />}
            columns={[
              { key: "n", header: "Indent", cell: (i) => <span><span className="font-medium">{i.number}</span>{i.autoRaised && <span className="ml-1 text-xs text-zinc-500">auto</span>}<span className="block text-xs text-zinc-500">{formatDateTime(i.createdAt, ctx.timezone)} · {i.byName}</span></span> },
              { key: "m", header: "Move", cell: (i) => `${i.toName} → ${i.fromName}` },
              { key: "l", header: "Items", cell: (i) => <ul className="text-xs">{i.lines.map((l) => <li key={l.itemId}>{l.name}: {l.requested}{l.approved !== undefined ? ` / ok ${l.approved}` : ""}{l.issued?.length ? ` / sent ${l.issued.reduce((s, x) => s + x.qty, 0)}` : ""}{l.received !== undefined ? ` / got ${l.received}` : ""}</li>)}</ul> },
              { key: "p", header: "Priority", hideOnMobile: true, cell: (i) => <StatusBadge tone={i.priority === "routine" ? "neutral" : "danger"}>{labelOf(INDENT_PRIORITIES, i.priority)}</StatusBadge> },
              { key: "s", header: "Status", cell: (i) => <span><StatusBadge tone={INDENT_TONE[i.status] ?? "neutral"}>{i.statusLabel}</StatusBadge>{i.statusReason && <span className="block text-xs text-zinc-500">{i.statusReason}</span>}</span> },
              {
                key: "x",
                header: "",
                align: "right",
                cell: (i) => (
                  <div className="flex flex-wrap justify-end gap-1">
                    {i.status === "draft" && <ConfirmAction action={submitIndentAction} input={{ id: i.id }} trigger="Submit" title="Submit indent?" description="The store will be told." />}
                    {i.status === "draft" && <ConfirmAction action={closeIndentAction} input={{ id: i.id, status: "cancelled" }} trigger="Cancel" title="Cancel indent?" description="It will not be sent." variant="ghost" />}
                    {i.status === "submitted" && manage && <SpecDialog label="Approve" title={`Approve ${i.number}`} action={decideIndentAction} hidden={{ id: i.id, approve: "yes" }} fields={i.lines.map((l) => ({ name: `q_${l.itemId}`, label: `${l.name} (asked ${l.requested})`, type: "number", min: 0, defaultValue: l.requested, half: true }))} />}
                    {i.status === "submitted" && manage && <SpecDialog label="Reject" title={`Reject ${i.number}`} danger variant="ghost" action={decideIndentAction} hidden={{ id: i.id, approve: "no" }} fields={[{ name: "reason", label: "Reason", type: "textarea", required: true }]} />}
                    {(i.status === "approved" || i.status === "partly_issued") && manage && <ConfirmAction action={issueIndentAction} input={{ id: i.id }} trigger="Issue" title={`Issue ${i.number}?`} description="Stock leaves the store first-expiry-first-out." variant="primary" />}
                    {(i.status === "issued" || i.status === "partly_issued") && <SpecDialog label="Receive" title={`Receive ${i.number}`} description="Count what arrived. Less than sent is a discrepancy." action={receiveIndentAction} hidden={{ id: i.id }} fields={[...i.lines.filter((l) => (l.issued ?? []).length).map((l) => { const sent = (l.issued ?? []).reduce((s, x) => s + x.qty, 0) - (l.received ?? 0); return { name: `r_${l.itemId}`, label: `${l.name} (sent ${sent})`, type: "number", min: 0, max: sent, defaultValue: sent, half: true } as FieldSpec; }), { name: "note", label: "Note" }]} />}
                    {i.status === "received" && <ConfirmAction action={closeIndentAction} input={{ id: i.id, status: "closed" }} trigger="Close" title="Close indent?" description="Everything arrived." variant="ghost" />}
                    {i.status === "discrepancy" && manage && <SpecDialog label="Resolve and close" title="Close discrepancy" action={closeIndentAction} hidden={{ id: i.id, status: "closed" }} fields={[{ name: "reason", label: "How was it resolved?", type: "textarea", required: true }]} />}
                  </div>
                ),
              },
            ]}
          />
        </Panel>
      )}

      {(tab === "receipts" || tab === "returns") && (
        <Panel flush description="From the stock ledger; entries cannot be changed.">
          <DataTable
            rows={data.moves}
            rowKey={(m) => m.id}
            empty={<EmptyState icon={Boxes} title="Nothing recorded yet" />}
            columns={[
              { key: "at", header: "When", cell: (m) => formatDateTime(m.at, ctx.timezone) },
              { key: "i", header: "Item", cell: (m) => <span>{m.itemName}<span className="block text-xs text-zinc-500">Batch {m.batchNo} · {m.store}</span></span> },
              { key: "k", header: "Move", cell: (m) => MOVE_LABEL[m.kind] ?? m.kind },
              { key: "q", header: "Qty", align: "right", cell: (m) => <span className={m.delta < 0 ? "text-red-600" : "text-emerald-700"}>{m.delta > 0 ? `+${m.delta}` : m.delta}</span> },
              { key: "n", header: "Note", hideOnMobile: true, cell: (m) => m.note ?? "—" },
              { key: "by", header: "By", hideOnMobile: true, cell: (m) => m.actorName },
            ]}
          />
        </Panel>
      )}

      {tab === "counts" && (
        <Panel flush description={hasModule(ctx, "hms_approvals") ? "Differences need a reason; an administrator approves the adjustment in the approvals inbox." : "Differences need a reason; stock is adjusted when the count is submitted."}>
          <DataTable
            rows={data.counts}
            rowKey={(c) => c.id}
            empty={<EmptyState icon={Boxes} title="No counts yet" />}
            columns={[
              { key: "s", header: "Store", cell: (c) => <span>{c.store}<span className="block text-xs text-zinc-500">{formatDateTime(c.startedAt, ctx.timezone)} · {c.byName}</span></span> },
              { key: "l", header: "Lines", cell: (c) => `${c.lines.length} batch(es)${c.status !== "open" ? ` · ${c.lines.filter((l) => l.counted !== null && l.counted !== l.system).length} difference(s)` : ""}` },
              { key: "st", header: "Status", cell: (c) => <StatusBadge tone={c.status === "approved" ? "success" : c.status === "rejected" ? "danger" : c.status === "submitted" ? "warning" : "info"}>{c.status === "submitted" ? "Awaiting approval" : c.status[0].toUpperCase() + c.status.slice(1)}</StatusBadge> },
              {
                key: "x",
                header: "",
                align: "right",
                cell: (c) =>
                  c.status === "open" ? (
                    <SpecDialog
                      label="Enter count"
                      title={`Count: ${c.store}`}
                      wide
                      action={submitCountAction}
                      hidden={{ id: c.id }}
                      fields={c.lines.flatMap((l) => [
                        { name: `c_${l.batchId}`, label: `${l.label} (system ${l.system})`, type: "number", min: 0, defaultValue: l.system, half: true } as FieldSpec,
                        { name: `why_${l.batchId}`, label: "Reason if different", type: "select", options: COUNT_REASONS, half: true } as FieldSpec,
                      ])}
                    />
                  ) : null,
              },
            ]}
          />
        </Panel>
      )}

      {tab === "expiry" && (
        <Panel flush description="Batches expiring in the next 60 days, expired, or recalled. Expired and recalled stock is never issued: return it or write it off.">
          <DataTable
            rows={data.expiry}
            rowKey={(b) => b.id}
            empty={<EmptyState icon={PackageCheck} title="Nothing expiring" />}
            columns={[
              { key: "i", header: "Item", cell: (b) => <span>{b.itemName}<span className="block text-xs text-zinc-500">Batch {b.batchNo} · {b.store}</span></span> },
              { key: "q", header: "Qty", align: "right", cell: (b) => `${b.quantity} ${b.unit}` },
              { key: "e", header: "Expiry", cell: (b) => (b.expiry ? formatDate(b.expiry, ctx.timezone) : "—") },
              { key: "f", header: "Status", cell: (b) => <StatusBadge tone={FLAG[b.flag].tone}>{FLAG[b.flag].label}</StatusBadge> },
              { key: "x", header: "", align: "right", cell: (b) => (manage && !b.isRecalled ? <ConfirmAction action={recallAction} input={{ batchId: b.id }} trigger="Recall batch" title={`Recall batch ${b.batchNo}?`} description="Every store's stock of this batch is blocked and wards are told." variant="ghost" destructive /> : null) },
            ]}
          />
        </Panel>
      )}

      {tab === "carts" && (
        <Panel
          flush
          title="Crash carts"
          description="Check daily: seal intact and number. After a code the cart needs restocking and a new seal."
          actions={manage ? <SpecDialog label="Add cart" title="Add crash cart" action={saveCartAction} fields={[{ name: "name", label: "Name", required: true, half: true }, { name: "locationId", label: "Location", type: "select", options: storeOpts, half: true }, { name: "sealNumber", label: "Seal number", half: true }, { name: "checklist", label: "Checklist (one item per line)", type: "textarea", required: true, defaultValue: "Adrenaline\nAtropine\nAmiodarone\nAmbu bag and masks\nLaryngoscope and blades\nET tubes\nDefibrillator pads\nIV cannulas and fluids" }]} /> : undefined}
        >
          <DataTable
            rows={data.carts}
            rowKey={(c) => c.id}
            empty={<EmptyState icon={Siren} title="No crash carts" />}
            columns={[
              { key: "n", header: "Cart", cell: (c) => <span><span className="font-medium">{c.name}</span><span className="block text-xs text-zinc-500">{c.store ?? "—"} · seal {c.sealNumber ?? "—"}</span></span> },
              { key: "s", header: "Status", cell: (c) => <StatusBadge tone={CART_TONE[c.status] ?? "neutral"}>{c.status === "restock_required" ? "Restock required" : c.status === "seal_broken" ? "Seal broken" : "Ready"}</StatusBadge> },
              { key: "l", header: "Last check", hideOnMobile: true, cell: (c) => (c.checks[0] ? `${formatDateTime(c.checks[0].checkedAt, ctx.timezone)} · ${c.checks[0].byName}${c.checks[0].note ? ` · ${c.checks[0].note}` : ""}` : "Never") },
              {
                key: "x",
                header: "",
                align: "right",
                cell: (c) => (
                  <div className="flex flex-wrap justify-end gap-1">
                    <SpecDialog label="Check" title={`Check ${c.name}`} action={cartCheckAction} hidden={{ id: c.id, kind: "check" }} fields={[{ name: "sealIntact", label: "Seal intact?", type: "select", required: true, options: [{ value: "yes", label: "Yes" }, { value: "no", label: "No" }], defaultValue: "yes", half: true }, { name: "sealNumber", label: "Seal number seen", half: true, defaultValue: c.sealNumber }, { name: "note", label: "Items, expiry, defibrillator test" }]} />
                    <ConfirmAction action={cartCheckAction} input={{ id: c.id, kind: "used" }} trigger="Used at a code" title="Cart opened at a code?" description="It will show restock required until restocked and sealed." variant="ghost" />
                    {c.status !== "ready" && <SpecDialog label="Restocked" title="Restocked and sealed" action={cartCheckAction} hidden={{ id: c.id, kind: "restocked" }} fields={[{ name: "sealNumber", label: "New seal number", required: true }, { name: "note", label: "Note" }]} />}
                  </div>
                ),
              },
            ]}
          />
        </Panel>
      )}

      {tab === "medicines" && (
        <Panel
          flush
          title="Ward medicine requests"
          description="The ward asks, the pharmacy issues (or says not available), the ward receives, and returns what was not used."
          actions={can(ctx, "nursing:care") ? <SpecDialog label="Request medicine" title="Request medicine from pharmacy" action={requestMedicineAction} fields={[{ name: "admissionId", label: "Patient", type: "select", options: data.admitted, required: true }, { name: "medicine", label: "Medicine", required: true, half: true }, { name: "quantity", label: "Quantity", type: "number", required: true, min: 1, half: true }, { name: "note", label: "Note" }]} /> : undefined}
        >
          <DataTable
            rows={data.medicines}
            rowKey={(m) => m.id}
            empty={<EmptyState icon={Pill} title="No open requests" />}
            columns={[
              { key: "p", header: "Patient", cell: (m) => <span>{m.patientName}<span className="block text-xs text-zinc-500">{m.mrn} · {m.admissionNumber}</span></span> },
              { key: "m", header: "Medicine", cell: (m) => `${m.medicine} × ${m.quantity}${m.returnedQuantity ? ` (returned ${m.returnedQuantity})` : ""}` },
              { key: "by", header: "Asked", hideOnMobile: true, cell: (m) => `${formatDateTime(m.createdAt, ctx.timezone)} · ${m.byName}` },
              { key: "s", header: "Status", cell: (m) => <StatusBadge tone={m.status === "not_available" ? "danger" : m.status === "requested" ? "warning" : "info"}>{MED_LABEL[m.status] ?? m.status}</StatusBadge> },
              {
                key: "x",
                header: "",
                align: "right",
                cell: (m) => (
                  <div className="flex flex-wrap justify-end gap-1">
                    {m.status === "requested" && manage && <ConfirmAction action={medicineStatusAction} input={{ id: m.id, status: "issued" }} trigger="Issue" title="Issued to the ward?" description={`${m.medicine} × ${m.quantity}`} variant="primary" />}
                    {m.status === "requested" && manage && <SpecDialog label="Not available" title="Not available" variant="ghost" action={medicineStatusAction} hidden={{ id: m.id, status: "not_available" }} fields={[{ name: "note", label: "Alternative or when expected", required: true }]} />}
                    {m.status === "issued" && <ConfirmAction action={medicineStatusAction} input={{ id: m.id, status: "received" }} trigger="Received" title="Received on the ward?" description={`${m.medicine} × ${m.quantity}`} />}
                    {m.status === "received" && <SpecDialog label="Return unused" title="Return unused" variant="ghost" action={medicineStatusAction} hidden={{ id: m.id, status: "returned" }} fields={[{ name: "returnedQuantity", label: "Quantity returned", type: "number", required: true, min: 1, max: m.quantity }, { name: "note", label: "Note" }]} />}
                    {["received", "returned", "not_available"].includes(m.status) && <ConfirmAction action={medicineStatusAction} input={{ id: m.id, status: "closed" }} trigger="Close" title="Close request?" description="It leaves the open list." variant="ghost" />}
                  </div>
                ),
              },
            ]}
          />
        </Panel>
      )}

      {tab === "items" && (
        <Panel
          flush
          title="Items"
          description="What wards and stores hold, the price charged to patients, and the par and reorder level per store."
          actions={
            manage ? (
              <div className="flex gap-2">
                <SpecDialog label="Add item" title="Add item" action={saveItemAction} fields={[{ name: "name", label: "Name", required: true }, { name: "category", label: "Category", type: "select", options: ITEM_CATEGORIES, required: true, half: true }, { name: "unit", label: "Unit", required: true, defaultValue: "unit", half: true }, { name: "price", label: "Price per unit", type: "money", required: true, defaultValue: "0", half: true }, { name: "chargeable", label: "Charge to patient", type: "checkbox", defaultValue: true, half: true }, { name: "isControlled", label: "Controlled (witness needed)", type: "checkbox" }]} />
                <SpecDialog label="Set par level" title="Par and reorder level" action={setLevelAction} fields={[{ name: "itemId", label: "Item", type: "select", options: itemOpts, required: true }, { name: "locationId", label: "Store", type: "select", options: storeOpts, required: true, defaultValue: data.store }, { name: "parLevel", label: "Par level", type: "number", min: 0, required: true, half: true }, { name: "reorderLevel", label: "Reorder at", type: "number", min: 0, required: true, half: true }]} />
              </div>
            ) : undefined
          }
        >
          <DataTable
            rows={data.items}
            rowKey={(i) => i.id}
            empty={<EmptyState icon={Pill} title="No items yet" />}
            columns={[
              { key: "n", header: "Item", cell: (i) => <span><span className="font-medium">{i.name}</span>{i.isControlled && <span className="ml-2 text-xs text-red-600">controlled</span>}</span> },
              { key: "c", header: "Category", cell: (i) => labelOf(ITEM_CATEGORIES, i.category) },
              { key: "u", header: "Unit", hideOnMobile: true, cell: (i) => i.unit },
              { key: "p", header: "Price", align: "right", cell: (i) => (i.chargeable ? money(i.price) : "Not charged") },
              { key: "l", header: "Levels", hideOnMobile: true, cell: (i) => data.stock.filter((s) => s.itemId === i.id && (s.par || s.reorder)).map((s) => `${s.store}: ${s.par}/${s.reorder}`).join(", ") || "—" },
            ]}
          />
        </Panel>
      )}
    </PageShell>
  );
}
