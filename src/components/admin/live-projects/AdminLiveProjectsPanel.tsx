"use client";

import { useCallback, useState } from "react";
import { useSearchParams } from "next/navigation";
import type { PlatformBuildStatus, PlatformSiteRow, PlatformVertical } from "@/lib/platform/client";
import BookingsTab from "./BookingsTab";
import CatalogTab from "./CatalogTab";
import ContentTab from "./ContentTab";
import MessagesTab from "./MessagesTab";
import OrdersTab from "./OrdersTab";
import { StatusBadge, money, useInterval, useRemote, when, type ItemKind } from "./shared";

type Tab = "overview" | "catalog" | "orders" | "bookings" | "messages" | "content";

const CATALOG_NOUNS: Record<PlatformVertical, { one: string; many: string; kind: ItemKind }> = {
  food: { one: "Menu item", many: "Menu", kind: "menu" },
  salon: { one: "Service", many: "Services", kind: "service" },
  services: { one: "Service", many: "Services", kind: "service" },
  retail: { one: "Product", many: "Products", kind: "product" },
  other: { one: "Item", many: "Products", kind: "product" },
};

function tabsFor(vertical: PlatformVertical): Tab[] {
  if (vertical === "salon" || vertical === "services") return ["overview", "bookings", "catalog", "messages", "content", "orders"];
  return ["overview", "orders", "catalog", "messages", "content", "bookings"];
}

const BUILD_LABEL: Record<PlatformBuildStatus, string> = {
  intake: "Intake",
  design: "Design",
  build: "Build",
  review: "Review",
  live: "Live",
  paused: "Paused",
};

function isOnline(lastApiCallAt?: string) {
  return Boolean(lastApiCallAt && Date.now() - new Date(lastApiCallAt).getTime() < 24 * 60 * 60 * 1000);
}

function Stat({ label, value, tone = "text-zinc-900" }: { label: string; value: string | number; tone?: string }) {
  return (
    <div className="rounded-xl bg-white px-4 py-3 shadow-sm ring-1 ring-zinc-200">
      <p className="text-[10px] font-semibold uppercase tracking-[0.08em] text-zinc-500">{label}</p>
      <p className={`mt-1 text-lg font-bold tabular-nums ${tone}`}>{value}</p>
    </div>
  );
}

function Overview({ row, onOpen }: { row: PlatformSiteRow; onOpen: (tab: Tab) => void }) {
  const { site, stats } = row;
  const nouns = CATALOG_NOUNS[site.vertical];
  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
        <Stat label="Orders (30 days)" value={stats?.orders ?? "—"} />
        <Stat label="Revenue (30 days)" value={stats ? money(stats.revenueCents, site.currency) : "—"} />
        <Stat label="Open orders" value={stats?.openOrders ?? "—"} tone={stats?.openOrders ? "text-amber-700" : undefined} />
        <Stat label="Bookings (30 days)" value={stats?.bookings ?? "—"} />
        <Stat label="Unread messages" value={stats?.newMessages ?? "—"} tone={stats?.newMessages ? "text-[#0560b5]" : undefined} />
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        <section className="rounded-xl bg-white p-4 ring-1 ring-zinc-200">
          <h4 className="text-[11px] font-semibold uppercase tracking-[0.1em] text-zinc-500">Project</h4>
          <dl className="mt-2 grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1 text-sm">
            <dt className="text-zinc-500">Website</dt>
            <dd>
              {site.domain ? (
                <a className="font-semibold text-[#0560b5]" href={`https://${site.domain}`} target="_blank" rel="noreferrer">
                  {site.domain} ↗
                </a>
              ) : (
                "No domain yet"
              )}
            </dd>
            <dt className="text-zinc-500">Owner</dt>
            <dd className="text-zinc-800">
              {site.ownerName || "—"}
              {site.ownerEmail ? (
                <>
                  {" · "}
                  <a className="text-[#0560b5]" href={`mailto:${site.ownerEmail}`}>
                    {site.ownerEmail}
                  </a>
                </>
              ) : null}
              {site.ownerPhone ? ` · ${site.ownerPhone}` : ""}
            </dd>
            <dt className="text-zinc-500">Stage</dt>
            <dd className="text-zinc-800">{BUILD_LABEL[site.buildStatus]}</dd>
            <dt className="text-zinc-500">Site activity</dt>
            <dd className="text-zinc-800">
              {isOnline(site.lastApiCallAt) ? "Connected" : "Not connected recently"} · last call {when(site.lastApiCallAt)}
            </dd>
            <dt className="text-zinc-500">Timezone</dt>
            <dd className="text-zinc-800">{site.timezone}</dd>
            <dt className="text-zinc-500">Tax rate</dt>
            <dd className="text-zinc-800">{(site.taxRate * 100).toFixed(3).replace(/\.?0+$/, "")}%</dd>
            <dt className="text-zinc-500">Project ID</dt>
            <dd>
              <code className="text-xs text-zinc-600">{site.siteId}</code>
            </dd>
          </dl>
        </section>
        <section className="rounded-xl bg-white p-4 ring-1 ring-zinc-200">
          <h4 className="text-[11px] font-semibold uppercase tracking-[0.1em] text-zinc-500">Quick actions</h4>
          <div className="mt-3 grid gap-2 sm:grid-cols-2">
            <button type="button" className="btn text-xs" onClick={() => onOpen("catalog")}>
              Add or edit {nouns.many.toLowerCase()}
            </button>
            {site.vertical === "salon" || site.vertical === "services" ? (
              <button type="button" className="btn-outline text-xs" onClick={() => onOpen("bookings")}>
                Manage bookings
              </button>
            ) : (
              <button type="button" className="btn-outline text-xs" onClick={() => onOpen("orders")}>
                Manage orders
              </button>
            )}
            <button type="button" className="btn-outline text-xs" onClick={() => onOpen("content")}>
              Update hours and business info
            </button>
            <button type="button" className="btn-outline text-xs" onClick={() => onOpen("messages")}>
              Read messages
            </button>
            <a className="btn-outline text-center text-xs" href="/admin?view=sites&from=liveProjects">
              Billing, build stage and site key
            </a>
          </div>
          <p className="mt-3 text-[11px] text-zinc-500">
            Everything here writes to the same data the client&apos;s website reads, so changes appear on the live site right away.
          </p>
        </section>
      </div>
    </div>
  );
}

function Workspace({ row, initialTab, onTab }: { row: PlatformSiteRow; initialTab: Tab | null; onTab: (tab: Tab) => void }) {
  const tabs = tabsFor(row.site.vertical);
  const [tab, setTab] = useState<Tab>(initialTab && tabs.includes(initialTab) ? initialTab : "overview");
  const nouns = CATALOG_NOUNS[row.site.vertical];
  const labels: Record<Tab, string> = {
    overview: "Overview",
    catalog: nouns.many,
    orders: row.stats?.openOrders ? `Orders (${row.stats.openOrders})` : "Orders",
    bookings: "Bookings & staff",
    messages: row.stats?.newMessages ? `Messages (${row.stats.newMessages})` : "Messages",
    content: "Content & hours",
  };
  const select = (next: Tab) => {
    setTab(next);
    onTab(next);
  };
  const { site } = row;

  return (
    <div className="min-w-0">
      <div className="border-b border-zinc-200 bg-white px-6 pt-4">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="text-lg font-bold tracking-tight text-zinc-900">{site.name}</h3>
          <StatusBadge tone={site.buildStatus === "live" ? "emerald" : "sky"}>{BUILD_LABEL[site.buildStatus]}</StatusBadge>
          {site.domain ? (
            <a className="text-xs font-semibold text-[#0560b5]" href={`https://${site.domain}`} target="_blank" rel="noreferrer">
              {site.domain} ↗
            </a>
          ) : null}
        </div>
        <nav className="-mb-px mt-3 flex gap-1 overflow-x-auto" aria-label="Project sections">
          {tabs.map((id) => (
            <button
              key={id}
              type="button"
              onClick={() => select(id)}
              aria-current={tab === id ? "page" : undefined}
              className={`whitespace-nowrap border-b-2 px-3 py-2 text-sm font-semibold ${
                tab === id ? "border-[#0560b5] text-[#0560b5]" : "border-transparent text-zinc-500 hover:text-zinc-800"
              }`}
            >
              {labels[id]}
            </button>
          ))}
        </nav>
      </div>
      <div className="p-6">
        {tab === "overview" ? <Overview row={row} onOpen={select} /> : null}
        {tab === "catalog" ? <CatalogTab siteId={site.siteId} domain={site.domain} defaultKind={nouns.kind} nouns={nouns} /> : null}
        {tab === "orders" ? <OrdersTab siteId={site.siteId} /> : null}
        {tab === "bookings" ? <BookingsTab siteId={site.siteId} domain={site.domain} timezone={site.timezone} /> : null}
        {tab === "messages" ? <MessagesTab siteId={site.siteId} /> : null}
        {tab === "content" ? <ContentTab siteId={site.siteId} domain={site.domain} /> : null}
      </div>
    </div>
  );
}

function setUrlParam(key: string, value: string | null) {
  const url = new URL(window.location.href);
  if (value) url.searchParams.set(key, value);
  else url.searchParams.delete(key);
  window.history.replaceState(window.history.state, "", url);
}

function openProject(siteId: string) {
  const url = new URL(window.location.href);
  url.searchParams.set("project", siteId);
  url.searchParams.delete("tab");
  window.history.pushState(null, "", url);
}

function usesBookings(vertical: PlatformVertical) {
  return vertical === "salon" || vertical === "services";
}

/** Today's progress: how many of today's orders (or bookings) are finished. */
function DayRing({ done, total }: { done: number; total: number }) {
  const radius = 20;
  const circumference = 2 * Math.PI * radius;
  const share = total ? Math.min(1, done / total) : 0;
  return (
    <div className="relative h-14 w-14 shrink-0">
      <svg viewBox="0 0 48 48" className="h-14 w-14 -rotate-90" aria-hidden>
        <circle cx="24" cy="24" r={radius} fill="none" stroke="#e4e4e7" strokeWidth="4" />
        {total ? (
          <circle
            cx="24"
            cy="24"
            r={radius}
            fill="none"
            stroke={share === 1 ? "#10b981" : "#0560b5"}
            strokeWidth="4"
            strokeLinecap="round"
            strokeDasharray={circumference}
            strokeDashoffset={circumference * (1 - share)}
          />
        ) : null}
      </svg>
      <span className="absolute inset-0 flex items-center justify-center text-sm font-bold tabular-nums text-zinc-900">{total}</span>
    </div>
  );
}

function ProjectRow({ row }: { row: PlatformSiteRow }) {
  const { site, stats } = row;
  const today = stats?.today;
  const bookings = usesBookings(site.vertical);
  const total = (bookings ? today?.bookings : today?.orders) ?? 0;
  const done = (bookings ? today?.bookingsDone : today?.ordersDone) ?? 0;
  const online = isOnline(site.lastApiCallAt);
  return (
    <li>
      <button
        type="button"
        onClick={() => openProject(site.siteId)}
        className="grid w-full grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-4 px-4 py-3 text-left hover:bg-[#f3f6fb] @3xl:grid-cols-[auto_minmax(0,1fr)_84px_60px_92px_auto]"
      >
        <div className="flex items-center gap-3">
          <DayRing done={done} total={total} />
          <div className="hidden w-[4.5rem] text-[11px] leading-tight text-zinc-500 @xl:block">
            <p className="font-semibold text-zinc-700">{bookings ? "Bookings" : "Orders"} today</p>
            <p>{total ? `${done} of ${total} done` : "None yet"}</p>
          </div>
        </div>
        <div className="min-w-0">
          <p className="flex items-center gap-2 truncate text-sm font-semibold text-zinc-900">
            <span
              className={`h-2 w-2 shrink-0 rounded-full ${online ? "bg-emerald-500" : "bg-amber-400"}`}
              title={online ? "Site connected in the last 24 hours" : "No site activity in the last 24 hours"}
            />
            <span className="truncate">{site.name}</span>
          </p>
          <p className="truncate pl-4 text-xs text-zinc-500">{site.domain || site.siteId}</p>
        </div>
        <div className="hidden text-center @3xl:block">
          <p className={`text-sm font-bold tabular-nums ${stats?.openOrders ? "text-amber-700" : "text-zinc-400"}`}>{stats?.openOrders ?? "—"}</p>
          <p className="whitespace-nowrap text-[10px] uppercase tracking-[0.06em] text-zinc-500">Open orders</p>
        </div>
        <div className="hidden text-center @3xl:block">
          <p className={`text-sm font-bold tabular-nums ${stats?.newMessages ? "text-[#0560b5]" : "text-zinc-400"}`}>{stats?.newMessages ?? "—"}</p>
          <p className="whitespace-nowrap text-[10px] uppercase tracking-[0.06em] text-zinc-500">Unread</p>
        </div>
        <div className="hidden text-right @3xl:block">
          <p className="text-sm font-bold tabular-nums text-zinc-900">{today ? money(today.revenueCents, site.currency) : "—"}</p>
          <p className="whitespace-nowrap text-[10px] uppercase tracking-[0.06em] text-zinc-500">Sales today</p>
        </div>
        <span className="text-xs font-semibold text-[#0560b5]">Manage →</span>
      </button>
    </li>
  );
}

type Sort = "attention" | "today" | "name";

export default function AdminLiveProjectsPanel() {
  const params = useSearchParams();
  const selectedId = params.get("project");
  const initialTab = params.get("tab") as Tab | null;
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<Sort>("attention");
  const [reload, setReload] = useState(0);
  const refresh = useCallback(() => setReload((n) => n + 1), []);
  const { data, error } = useRemote<{ sites: PlatformSiteRow[] }>("sites?stats=1", reload);
  useInterval(refresh, selectedId ? null : 60_000);

  const live = (data?.sites ?? []).filter((row) => row.site.buildStatus === "live");
  const selected = live.find((row) => row.site.siteId === selectedId) ?? null;

  if (selected) {
    return <Workspace key={selected.site.siteId} row={selected} initialTab={initialTab} onTab={(tab) => setUrlParam("tab", tab)} />;
  }
  if (selectedId && data && !selected) {
    return (
      <div className="p-10 text-center text-sm text-zinc-500">
        This project isn&apos;t live, so it can&apos;t be managed here yet. Set its stage to Live on the Client Sites page.
      </div>
    );
  }

  const attention = (row: PlatformSiteRow) => (row.stats?.openOrders ?? 0) + (row.stats?.newMessages ?? 0);
  const todayCount = (row: PlatformSiteRow) =>
    (usesBookings(row.site.vertical) ? row.stats?.today?.bookings : row.stats?.today?.orders) ?? 0;
  const q = query.trim().toLowerCase();
  const visible = live
    .filter((row) => !q || row.site.name.toLowerCase().includes(q) || row.site.domain.toLowerCase().includes(q))
    .sort((a, b) =>
      sort === "attention"
        ? attention(b) - attention(a) || a.site.name.localeCompare(b.site.name)
        : sort === "today"
          ? todayCount(b) - todayCount(a) || a.site.name.localeCompare(b.site.name)
          : a.site.name.localeCompare(b.site.name),
    );
  const totals = live.reduce(
    (sum, row) => ({
      orders: sum.orders + (row.stats?.today?.orders ?? 0),
      bookings: sum.bookings + (row.stats?.today?.bookings ?? 0),
      revenue: sum.revenue + (row.stats?.today?.revenueCents ?? 0),
      open: sum.open + (row.stats?.openOrders ?? 0),
      unread: sum.unread + (row.stats?.newMessages ?? 0),
    }),
    { orders: 0, bookings: 0, revenue: 0, open: 0, unread: 0 },
  );

  return (
    <div className="@container">
      <section className="border-b border-zinc-200 bg-[#f3f6fb] px-6 py-5">
        <div className="grid grid-cols-2 gap-3 @2xl:grid-cols-5">
          <Stat label="Live projects" value={data ? live.length : "—"} />
          <Stat label="Orders today" value={data ? totals.orders : "—"} />
          <Stat label="Sales today" value={data ? money(totals.revenue) : "—"} />
          <Stat label="Open orders" value={data ? totals.open : "—"} tone={totals.open ? "text-amber-700" : undefined} />
          <Stat label="Unread messages" value={data ? totals.unread : "—"} tone={totals.unread ? "text-[#0560b5]" : undefined} />
        </div>
      </section>

      <div className="space-y-3 p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <input
            className="w-full max-w-sm rounded-md border border-zinc-200 bg-white px-2.5 py-1.5 text-sm"
            placeholder="Search live projects"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <label className="flex items-center gap-2 text-xs font-semibold text-zinc-600">
            Sort by
            <select className="rounded-md border border-zinc-200 bg-white px-2 py-1 text-xs" value={sort} onChange={(e) => setSort(e.target.value as Sort)}>
              <option value="attention">Needs attention</option>
              <option value="today">Busiest today</option>
              <option value="name">Name</option>
            </select>
          </label>
        </div>

        {error ? <p className="rounded-md bg-rose-50 px-3 py-2 text-xs text-rose-700">{error}</p> : null}
        {!data && !error ? <p className="text-sm text-zinc-500">Loading live projects…</p> : null}
        {data && !live.length ? (
          <div className="rounded-xl bg-zinc-50 px-4 py-10 text-center text-sm text-zinc-500">
            No live projects yet. A project shows up here once its stage is set to Live on the Client Sites page.
          </div>
        ) : null}
        {data && live.length && !visible.length ? <p className="text-sm text-zinc-500">No live projects match your search.</p> : null}
        {visible.length ? (
          <ul className="divide-y divide-zinc-100 overflow-hidden rounded-xl bg-white ring-1 ring-zinc-200">
            {visible.map((row) => (
              <ProjectRow key={row.site.siteId} row={row} />
            ))}
          </ul>
        ) : null}
        {data ? <p className="text-[11px] text-zinc-400">Today&apos;s numbers use each project&apos;s own timezone and refresh every minute.</p> : null}
      </div>
    </div>
  );
}
