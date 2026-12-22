"use client";

import { useCallback, useState } from "react";
import {
  FULFILLMENT_STATUSES,
  Feedback,
  FilterPills,
  StatusBadge,
  api,
  money,
  sitePath,
  titleCase,
  useAction,
  useInterval,
  useRemote,
  when,
  type FulfillmentStatus,
  type Order,
} from "./shared";

const STATUS_TONE: Record<FulfillmentStatus, "sky" | "amber" | "emerald" | "zinc" | "rose"> = {
  received: "sky",
  preparing: "amber",
  ready: "emerald",
  completed: "zinc",
  cancelled: "rose",
};

const PAYMENT_TONE = { pending: "amber", succeeded: "emerald", failed: "rose", refunded: "zinc" } as const;

type Filter = "open" | "completed" | "cancelled" | "all";

function OrderRow({ siteId, order, onChanged }: { siteId: string; order: Order; onChanged: () => void }) {
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState("");
  const { busy, error, run } = useAction(onChanged);
  const update = (body: Record<string, unknown>) =>
    run(async () => {
      await api(sitePath(siteId, `orders/${encodeURIComponent(order.id)}`), { method: "PATCH", body: { ...body, ...(note.trim() ? { note: note.trim() } : {}) } });
      setNote("");
    });
  const next = FULFILLMENT_STATUSES[FULFILLMENT_STATUSES.indexOf(order.fulfillmentStatus) + 1];
  const canAdvance = next && next !== "cancelled";

  return (
    <li className="bg-white">
      <div className="flex flex-wrap items-center gap-3 px-3 py-2.5">
        <button type="button" className="min-w-0 flex-1 text-left" onClick={() => setOpen((v) => !v)} aria-expanded={open}>
          <p className="text-sm font-semibold text-zinc-900">
            {order.id} · {order.customerName}
          </p>
          <p className="truncate text-xs text-zinc-500">
            {when(order.createdAt)} · {order.items.map((line) => `${line.quantity}× ${line.name}`).join(", ")}
          </p>
        </button>
        <span className="w-20 text-right text-sm font-semibold tabular-nums">{money(order.totalCents, order.currency)}</span>
        <StatusBadge tone={PAYMENT_TONE[order.paymentStatus]}>{titleCase(order.paymentStatus === "succeeded" ? "paid" : order.paymentStatus)}</StatusBadge>
        <select
          className={`rounded-md border border-zinc-200 px-2 py-1 text-xs font-semibold`}
          value={order.fulfillmentStatus}
          disabled={busy}
          onChange={(e) => void update({ fulfillmentStatus: e.target.value })}
          aria-label="Order status"
        >
          {FULFILLMENT_STATUSES.map((s) => (
            <option key={s} value={s}>
              {titleCase(s)}
            </option>
          ))}
        </select>
        {canAdvance ? (
          <button type="button" className="btn px-2 py-1 text-xs" disabled={busy} onClick={() => void update({ fulfillmentStatus: next })}>
            Mark {next}
          </button>
        ) : (
          <StatusBadge tone={STATUS_TONE[order.fulfillmentStatus]}>{titleCase(order.fulfillmentStatus)}</StatusBadge>
        )}
      </div>
      {error ? <p className="px-3 pb-2 text-xs text-rose-700">{error}</p> : null}
      {open ? (
        <div className="grid gap-4 border-t border-zinc-100 bg-zinc-50 px-4 py-3 text-xs text-zinc-700 md:grid-cols-2">
          <div className="space-y-2">
            <table className="w-full">
              <tbody>
                {order.items.map((line, i) => (
                  <tr key={`${line.itemId}-${i}`}>
                    <td className="py-0.5 pr-2">
                      {line.quantity}× {line.name}
                      {line.notes ? <span className="block text-zinc-500">“{line.notes}”</span> : null}
                    </td>
                    <td className="py-0.5 text-right tabular-nums">{money(line.unitPriceCents * line.quantity, order.currency)}</td>
                  </tr>
                ))}
                <tr className="border-t border-zinc-200">
                  <td className="pt-1">Subtotal</td>
                  <td className="pt-1 text-right tabular-nums">{money(order.subtotalCents, order.currency)}</td>
                </tr>
                <tr>
                  <td>Tax</td>
                  <td className="text-right tabular-nums">{money(order.taxCents, order.currency)}</td>
                </tr>
                {order.tipCents ? (
                  <tr>
                    <td>Tip</td>
                    <td className="text-right tabular-nums">{money(order.tipCents, order.currency)}</td>
                  </tr>
                ) : null}
                <tr className="font-semibold">
                  <td>Total</td>
                  <td className="text-right tabular-nums">{money(order.totalCents, order.currency)}</td>
                </tr>
              </tbody>
            </table>
            {order.notes ? <p className="rounded bg-white px-2 py-1">Note: {order.notes}</p> : null}
          </div>
          <div className="space-y-2">
            <p>
              <a className="font-semibold text-[#0560b5]" href={`mailto:${order.email}`}>
                {order.email}
              </a>
              {order.phone ? (
                <>
                  {" · "}
                  <a className="font-semibold text-[#0560b5]" href={`tel:${order.phone}`}>
                    {order.phone}
                  </a>
                </>
              ) : null}
            </p>
            <p>
              {titleCase(order.fulfillmentType)} · paid via {order.paymentProvider}
              {order.cardLast4 ? ` (•••• ${order.cardLast4})` : ""}
            </p>
            <ol className="space-y-0.5 border-l border-zinc-300 pl-3">
              {order.statusHistory.map((h, i) => (
                <li key={`${h.at}-${i}`}>
                  <span className="font-semibold">{titleCase(h.status)}</span> · {when(h.at)}
                  {h.note ? <span className="text-zinc-500"> — {h.note}</span> : null}
                </li>
              ))}
            </ol>
            <div className="flex flex-wrap gap-2">
              <input
                className="min-w-0 flex-1 rounded-md border border-zinc-200 bg-white px-2 py-1"
                placeholder="Note for the next status change (optional)"
                value={note}
                maxLength={500}
                onChange={(e) => setNote(e.target.value)}
              />
              <select
                className="rounded-md border border-zinc-200 bg-white px-2 py-1"
                value={order.paymentStatus}
                disabled={busy}
                onChange={(e) => {
                  if (e.target.value === "refunded" && !window.confirm("Mark this order refunded? This only updates the record; refund the card in Stripe separately.")) return;
                  void update({ paymentStatus: e.target.value });
                }}
                aria-label="Payment status"
              >
                <option value="pending">Payment pending</option>
                <option value="succeeded">Paid</option>
                <option value="failed">Payment failed</option>
                <option value="refunded">Refunded</option>
              </select>
            </div>
          </div>
        </div>
      ) : null}
    </li>
  );
}

export default function OrdersTab({ siteId }: { siteId: string }) {
  const [reload, setReload] = useState(0);
  const refresh = useCallback(() => setReload((n) => n + 1), []);
  const [filter, setFilter] = useState<Filter>("open");
  const { data, error, loading } = useRemote<{ orders: Order[] }>(sitePath(siteId, "orders?limit=200"), reload);
  useInterval(refresh, 20_000);

  const orders = data?.orders ?? [];
  const visible = orders.filter((o) =>
    filter === "all"
      ? true
      : filter === "open"
        ? ["received", "preparing", "ready"].includes(o.fulfillmentStatus)
        : o.fulfillmentStatus === filter,
  );
  const openCount = orders.filter((o) => ["received", "preparing", "ready"].includes(o.fulfillmentStatus)).length;
  const today = new Date().toDateString();
  const todays = orders.filter((o) => new Date(o.createdAt).toDateString() === today && o.fulfillmentStatus !== "cancelled");

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <FilterPills
          ariaLabel="Order status"
          value={filter}
          onChange={setFilter}
          options={[
            ["open", `Open (${openCount})`],
            ["completed", "Completed"],
            ["cancelled", "Cancelled"],
            ["all", "All"],
          ]}
        />
        <div className="flex items-center gap-3 text-xs text-zinc-500">
          <span>
            Today: {todays.length} orders · {money(todays.reduce((sum, o) => sum + o.totalCents, 0))}
          </span>
          <button type="button" className="btn-outline text-xs" onClick={refresh} disabled={loading}>
            {loading ? "Refreshing…" : "Refresh"}
          </button>
        </div>
      </div>
      <Feedback error={error} />
      {loading && !data ? <p className="text-sm text-zinc-500">Loading orders…</p> : null}
      {data && !visible.length ? (
        <div className="rounded-xl bg-zinc-50 px-4 py-8 text-center text-sm text-zinc-500">
          {filter === "open" ? "No open orders right now. New orders appear here automatically." : "No orders match this filter."}
        </div>
      ) : null}
      {visible.length ? (
        <ul className="divide-y divide-zinc-100 overflow-hidden rounded-xl ring-1 ring-zinc-200">
          {visible.map((order) => (
            <OrderRow key={order.id} siteId={siteId} order={order} onChanged={refresh} />
          ))}
        </ul>
      ) : null}
      <p className="text-[11px] text-zinc-400">Status changes show on the customer&apos;s order tracker immediately. This list refreshes every 20 seconds.</p>
    </div>
  );
}
