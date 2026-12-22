"use client";

import { useEffect, useMemo, useState, type FormEvent } from "react";
import type {
  PlatformBillingBadge,
  PlatformBuildStatus,
  PlatformSite,
  PlatformSiteRow,
  PlatformStats,
  PlatformSubscription,
  PlatformVertical,
} from "@/lib/platform/client";

const BUILD_STATUSES: { id: PlatformBuildStatus; label: string }[] = [
  { id: "intake", label: "Intake" },
  { id: "design", label: "Design" },
  { id: "build", label: "Build" },
  { id: "review", label: "Review" },
  { id: "live", label: "Live" },
  { id: "paused", label: "Paused" },
];

const VERTICALS: { id: PlatformVertical; label: string }[] = [
  { id: "food", label: "Food / restaurant" },
  { id: "salon", label: "Salon / stylist" },
  { id: "retail", label: "Retail store" },
  { id: "services", label: "Services" },
  { id: "other", label: "Other" },
];

const BILLING_LABELS: Record<PlatformBillingBadge, { label: string; className: string }> = {
  none: { label: "No plan", className: "bg-zinc-100 text-zinc-600" },
  incomplete: { label: "Awaiting payment", className: "bg-amber-50 text-amber-700 ring-amber-200" },
  trialing: { label: "Trial", className: "bg-sky-50 text-sky-700 ring-sky-200" },
  active: { label: "Active", className: "bg-emerald-50 text-emerald-700 ring-emerald-200" },
  due_soon: { label: "Due in 7 days", className: "bg-amber-50 text-amber-800 ring-amber-200" },
  past_due: { label: "Past due", className: "bg-rose-50 text-rose-700 ring-rose-200" },
  canceled: { label: "Canceled", className: "bg-zinc-100 text-zinc-500" },
};

const BUILD_CLASS: Record<PlatformBuildStatus, string> = {
  intake: "bg-zinc-100 text-zinc-700",
  design: "bg-violet-50 text-violet-700",
  build: "bg-sky-50 text-sky-700",
  review: "bg-amber-50 text-amber-800",
  live: "bg-emerald-50 text-emerald-700",
  paused: "bg-zinc-200 text-zinc-600",
};

type SiteDetail = {
  site: PlatformSite;
  subscription: PlatformSubscription | null;
  billing: PlatformBillingBadge;
  events: { id: string; at: string; status: PlatformBuildStatus | null; note: string; author: string }[];
  keys: { label: string; last4: string; createdAt: string }[];
  stats: PlatformStats;
};

function money(cents: number, currency = "usd") {
  return new Intl.NumberFormat(undefined, { style: "currency", currency: currency.toUpperCase() }).format(cents / 100);
}

function shortDate(value: string | null | undefined) {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "—" : date.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
}

function when(value: string | null | undefined) {
  if (!value) return "Never";
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? "—"
    : date.toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}

async function api<T>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  const response = await fetch(`/api/admin/platform/${path}`, {
    method: init.method ?? "GET",
    headers: init.body !== undefined ? { "Content-Type": "application/json" } : undefined,
    body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
  });
  const body = (await response.json().catch(() => ({}))) as T & { error?: string };
  if (!response.ok) throw new Error(body.error ?? "Request failed.");
  return body;
}

function BillingBadge({ badge }: { badge: PlatformBillingBadge }) {
  const meta = BILLING_LABELS[badge];
  return (
    <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-semibold ring-1 ring-transparent ${meta.className}`}>
      {meta.label}
    </span>
  );
}

function BuildBadge({ status }: { status: PlatformBuildStatus }) {
  return (
    <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-semibold ${BUILD_CLASS[status]}`}>
      {BUILD_STATUSES.find((s) => s.id === status)?.label ?? status}
    </span>
  );
}

function Summary({ label, value, tone = "text-zinc-900" }: { label: string; value: string | number; tone?: string }) {
  return (
    <div className="rounded-xl bg-white px-4 py-3 shadow-sm ring-1 ring-zinc-200">
      <p className="text-[10px] font-semibold uppercase tracking-[0.08em] text-zinc-500">{label}</p>
      <p className={`mt-1 text-lg font-bold tabular-nums ${tone}`}>{value}</p>
    </div>
  );
}

function CopyField({ value }: { value: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="flex items-center gap-2">
      <code className="min-w-0 flex-1 truncate rounded-md bg-zinc-900 px-2 py-1.5 text-[11px] text-zinc-100">{value}</code>
      <button
        type="button"
        className="btn text-xs"
        onClick={async () => {
          await navigator.clipboard.writeText(value);
          setCopied(true);
          window.setTimeout(() => setCopied(false), 1500);
        }}
      >
        {copied ? "Copied" : "Copy"}
      </button>
    </div>
  );
}

function monthlyCents(sub: PlatformSubscription | null) {
  if (!sub || !["active", "trialing", "past_due"].includes(sub.status)) return 0;
  return sub.interval === "year" ? Math.round(sub.amountCents / 12) : sub.amountCents;
}

function NewSiteForm({ onCreated, onCancel }: { onCreated: (siteId: string) => void; onCancel: () => void }) {
  const [form, setForm] = useState({
    name: "",
    vertical: "food" as PlatformVertical,
    domain: "",
    ownerName: "",
    ownerEmail: "",
    crmClientId: "",
    taxRate: "",
  });
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const { site } = await api<{ site: PlatformSite }>("sites", {
        method: "POST",
        body: {
          name: form.name,
          vertical: form.vertical,
          domain: form.domain || undefined,
          ownerName: form.ownerName || undefined,
          ownerEmail: form.ownerEmail || undefined,
          crmClientId: form.crmClientId || undefined,
          taxRate: form.taxRate ? Number(form.taxRate) / 100 : undefined,
        },
      });
      onCreated(site.siteId);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not create the site.");
    } finally {
      setSaving(false);
    }
  }

  const field = "mt-1 w-full rounded-md border border-zinc-200 bg-white px-2.5 py-1.5 text-sm";
  return (
    <form onSubmit={submit} className="mx-6 mt-4 grid gap-3 rounded-xl bg-white p-4 shadow-sm ring-1 ring-zinc-200 sm:grid-cols-2">
      <label className="text-xs font-semibold text-zinc-600">
        Business name
        <input required className={field} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
      </label>
      <label className="text-xs font-semibold text-zinc-600">
        Type
        <select className={field} value={form.vertical} onChange={(e) => setForm({ ...form, vertical: e.target.value as PlatformVertical })}>
          {VERTICALS.map((v) => (
            <option key={v.id} value={v.id}>
              {v.label}
            </option>
          ))}
        </select>
      </label>
      <label className="text-xs font-semibold text-zinc-600">
        Domain
        <input className={field} placeholder="example.com" value={form.domain} onChange={(e) => setForm({ ...form, domain: e.target.value })} />
      </label>
      <label className="text-xs font-semibold text-zinc-600">
        Sales tax %
        <input className={field} inputMode="decimal" placeholder="8.875" value={form.taxRate} onChange={(e) => setForm({ ...form, taxRate: e.target.value })} />
      </label>
      <label className="text-xs font-semibold text-zinc-600">
        Owner name
        <input className={field} value={form.ownerName} onChange={(e) => setForm({ ...form, ownerName: e.target.value })} />
      </label>
      <label className="text-xs font-semibold text-zinc-600">
        Owner email
        <input type="email" className={field} value={form.ownerEmail} onChange={(e) => setForm({ ...form, ownerEmail: e.target.value })} />
      </label>
      <label className="text-xs font-semibold text-zinc-600 sm:col-span-2">
        CRM client ID (optional)
        <input className={field} value={form.crmClientId} onChange={(e) => setForm({ ...form, crmClientId: e.target.value })} />
      </label>
      {error ? <p className="text-sm text-rose-600 sm:col-span-2">{error}</p> : null}
      <div className="flex gap-2 sm:col-span-2">
        <button type="submit" className="btn text-xs" disabled={saving}>
          {saving ? "Creating…" : "Create site"}
        </button>
        <button type="button" className="btn-outline text-xs" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}

function SiteDetailPanel({ siteId, onChanged }: { siteId: string; onChanged: () => void }) {
  const [detail, setDetail] = useState<SiteDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [buildStatus, setBuildStatus] = useState<PlatformBuildStatus>("intake");
  const [note, setNote] = useState("");
  const [issuedKey, setIssuedKey] = useState<string | null>(null);
  const [checkoutUrl, setCheckoutUrl] = useState<string | null>(null);
  const [plan, setPlan] = useState({ name: "Website care plan", amount: "49", interval: "month" as "month" | "year" });
  const [manualDue, setManualDue] = useState("");

  const [reload, setReload] = useState(0);

  useEffect(() => {
    let stop = false;
    api<SiteDetail>(`sites/${encodeURIComponent(siteId)}`)
      .then((next) => {
        if (stop) return;
        setDetail(next);
        setBuildStatus(next.site.buildStatus);
      })
      .catch((err: unknown) => {
        if (!stop) setError(err instanceof Error ? err.message : "Could not load this site.");
      });
    return () => {
      stop = true;
    };
  }, [siteId, reload]);

  async function run(action: () => Promise<void>, success?: string) {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await action();
      if (success) setNotice(success);
      setReload((n) => n + 1);
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong.");
    } finally {
      setBusy(false);
    }
  }

  if (!detail) {
    return <div className="p-6 text-sm text-zinc-500">{error ?? "Loading site…"}</div>;
  }

  const { site, subscription, billing, events, keys, stats } = detail;
  const stripeActive = Boolean(subscription?.stripeSubscriptionId) && ["active", "trialing", "past_due"].includes(subscription?.status ?? "");
  const field = "mt-1 w-full rounded-md border border-zinc-200 bg-white px-2.5 py-1.5 text-sm";

  return (
    <div className="space-y-5 p-5">
      <div>
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h3 className="truncate text-lg font-bold text-zinc-900">{site.name}</h3>
            <p className="text-xs text-zinc-500">
              {site.siteId} · {VERTICALS.find((v) => v.id === site.vertical)?.label ?? site.vertical}
            </p>
          </div>
          <BillingBadge badge={billing} />
        </div>
        <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2 text-xs">
          <dt className="text-zinc-500">Domain</dt>
          <dd className="truncate text-zinc-800">
            {site.domain ? (
              <a className="text-[#0560b5] hover:underline" href={`https://${site.domain}`} target="_blank" rel="noreferrer">
                {site.domain}
              </a>
            ) : (
              "—"
            )}
          </dd>
          <dt className="text-zinc-500">Owner</dt>
          <dd className="truncate text-zinc-800">{[site.ownerName, site.ownerEmail].filter(Boolean).join(" · ") || "—"}</dd>
          <dt className="text-zinc-500">CRM client</dt>
          <dd className="truncate text-zinc-800">{site.crmClientId ?? "—"}</dd>
          <dt className="text-zinc-500">Last API call</dt>
          <dd className="text-zinc-800">{when(site.lastApiCallAt)}</dd>
        </dl>
        <a className="btn-outline mt-3 inline-block text-xs" href={`/admin?view=liveProjects&project=${encodeURIComponent(site.siteId)}`}>
          Manage project data →
        </a>
      </div>

      {notice ? <p className="rounded-md bg-emerald-50 px-3 py-2 text-xs text-emerald-800">{notice}</p> : null}
      {error ? <p className="rounded-md bg-rose-50 px-3 py-2 text-xs text-rose-700">{error}</p> : null}

      <section>
        <h4 className="text-[11px] font-semibold uppercase tracking-[0.1em] text-zinc-500">Last 30 days</h4>
        <div className="mt-2 grid grid-cols-3 gap-2 text-center">
          <Summary label="Orders" value={stats.orders} />
          <Summary label="Revenue" value={money(stats.revenueCents, site.currency)} />
          <Summary label="Bookings" value={stats.bookings} />
          <Summary label="Open orders" value={stats.openOrders} />
          <Summary label="New messages" value={stats.newMessages} />
        </div>
      </section>

      <section>
        <h4 className="text-[11px] font-semibold uppercase tracking-[0.1em] text-zinc-500">Build progress</h4>
        <form
          className="mt-2 space-y-2"
          onSubmit={(event) => {
            event.preventDefault();
            void run(async () => {
              await api(`sites/${encodeURIComponent(site.siteId)}/build-events`, {
                method: "POST",
                body: { status: buildStatus !== site.buildStatus ? buildStatus : undefined, note: note || undefined, author: "portal" },
              });
              setNote("");
            }, "Progress saved.");
          }}
        >
          <div className="flex gap-2">
            <select className={field} value={buildStatus} onChange={(e) => setBuildStatus(e.target.value as PlatformBuildStatus)}>
              {BUILD_STATUSES.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.label}
                </option>
              ))}
            </select>
            <button type="submit" className="btn mt-1 shrink-0 text-xs" disabled={busy || (buildStatus === site.buildStatus && !note.trim())}>
              Save
            </button>
          </div>
          <textarea className={field} rows={2} placeholder="Progress note (optional)" value={note} onChange={(e) => setNote(e.target.value)} />
        </form>
        <ol className="mt-3 max-h-48 space-y-2 overflow-y-auto">
          {events.map((event) => (
            <li key={event.id} className="flex gap-2 text-xs">
              <span className="w-28 shrink-0 text-zinc-400">{when(event.at)}</span>
              <span className="min-w-0 text-zinc-700">
                {event.status ? <BuildBadge status={event.status} /> : null} {event.note}
              </span>
            </li>
          ))}
          {!events.length ? <li className="text-xs text-zinc-400">No updates yet.</li> : null}
        </ol>
      </section>

      <section>
        <h4 className="text-[11px] font-semibold uppercase tracking-[0.1em] text-zinc-500">Monthly subscription</h4>
        <dl className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1.5 text-xs">
          <dt className="text-zinc-500">Plan</dt>
          <dd className="text-zinc-800">
            {subscription?.plan
              ? `${subscription.plan} · ${money(subscription.amountCents, subscription.currency)}/${subscription.interval}`
              : "—"}
          </dd>
          <dt className="text-zinc-500">Next billing</dt>
          <dd className="text-zinc-800">
            {shortDate(subscription?.currentPeriodEnd)}
            {subscription?.cancelAtPeriodEnd ? " (cancels)" : ""}
          </dd>
          <dt className="text-zinc-500">Last payment</dt>
          <dd className="text-zinc-800">{shortDate(subscription?.lastPaymentAt)}</dd>
          <dt className="text-zinc-500">Billing</dt>
          <dd className="text-zinc-800">{subscription ? (subscription.billing === "manual" ? "Manual" : "Stripe") : "—"}</dd>
        </dl>

        {!stripeActive ? (
          <form
            className="mt-3 space-y-2 rounded-lg bg-zinc-50 p-3"
            onSubmit={(event) => {
              event.preventDefault();
              void run(async () => {
                const back = `${window.location.origin}/admin?view=sites`;
                const result = await api<{ checkoutUrl: string }>(`sites/${encodeURIComponent(site.siteId)}/subscription`, {
                  method: "POST",
                  body: {
                    plan: plan.name,
                    amountCents: Math.round(Number(plan.amount) * 100),
                    interval: plan.interval,
                    successUrl: back,
                    cancelUrl: back,
                  },
                });
                setCheckoutUrl(result.checkoutUrl);
              }, "Checkout link created. Send it to the client.");
            }}
          >
            <p className="text-xs font-semibold text-zinc-700">Start a Stripe subscription</p>
            <input className={field} value={plan.name} onChange={(e) => setPlan({ ...plan, name: e.target.value })} />
            <div className="flex gap-2">
              <input className={field} inputMode="decimal" value={plan.amount} onChange={(e) => setPlan({ ...plan, amount: e.target.value })} />
              <select className={field} value={plan.interval} onChange={(e) => setPlan({ ...plan, interval: e.target.value as "month" | "year" })}>
                <option value="month">per month</option>
                <option value="year">per year</option>
              </select>
            </div>
            <button type="submit" className="btn text-xs" disabled={busy || !(Number(plan.amount) >= 1)}>
              Create checkout link
            </button>
            {checkoutUrl ? <CopyField value={checkoutUrl} /> : null}
          </form>
        ) : null}

        {!stripeActive ? (
          <form
            className="mt-2 flex items-end gap-2 rounded-lg bg-zinc-50 p-3"
            onSubmit={(event) => {
              event.preventDefault();
              void run(async () => {
                await api(`sites/${encodeURIComponent(site.siteId)}/subscription`, {
                  method: "PUT",
                  body: {
                    plan: plan.name,
                    amountCents: Math.round(Number(plan.amount) * 100),
                    interval: plan.interval,
                    status: "active",
                    currentPeriodEnd: new Date(`${manualDue}T12:00:00`).toISOString(),
                    lastPaymentAt: new Date().toISOString(),
                  },
                });
              }, "Manual payment recorded.");
            }}
          >
            <label className="flex-1 text-xs font-semibold text-zinc-700">
              Paid outside Stripe — next due date
              <input type="date" className={field} value={manualDue} onChange={(e) => setManualDue(e.target.value)} required />
            </label>
            <button type="submit" className="btn-outline shrink-0 text-xs" disabled={busy}>
              Record
            </button>
          </form>
        ) : null}
      </section>

      <section>
        <h4 className="text-[11px] font-semibold uppercase tracking-[0.1em] text-zinc-500">Site key</h4>
        <ul className="mt-2 space-y-1 text-xs text-zinc-700">
          {keys.map((key) => (
            <li key={`${key.label}-${key.last4}`}>
              <code>od_sk_…{key.last4}</code> · {key.label} · issued {shortDate(key.createdAt)}
            </li>
          ))}
          {!keys.length ? <li className="text-zinc-400">No key issued yet. The site cannot call the API.</li> : null}
        </ul>
        <button
          type="button"
          className="btn-outline mt-2 text-xs"
          disabled={busy}
          onClick={() => {
            if (keys.length && !window.confirm("Issue a new key? The current key stops working within a minute.")) return;
            void run(async () => {
              const result = await api<{ key: string }>(`sites/${encodeURIComponent(site.siteId)}/keys`, {
                method: "POST",
                body: { label: "production" },
              });
              setIssuedKey(result.key);
            }, "New key issued. Copy it now; it will not be shown again.");
          }}
        >
          {keys.length ? "Rotate key" : "Issue key"}
        </button>
        {issuedKey ? (
          <div className="mt-2 space-y-1">
            <CopyField value={issuedKey} />
            <p className="text-[11px] text-zinc-500">
              Set <code>OVERDRIVE_SITE_KEY</code> to this value on the site&apos;s Vercel project.
            </p>
          </div>
        ) : null}
      </section>
    </div>
  );
}

export default function AdminSitesPanel() {
  const [rows, setRows] = useState<PlatformSiteRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [filter, setFilter] = useState<"all" | "attention" | "live" | "building">("all");

  const [reload, setReload] = useState(0);
  const refresh = () => setReload((n) => n + 1);

  useEffect(() => {
    let stop = false;
    api<{ sites: PlatformSiteRow[] }>("sites?stats=1")
      .then(({ sites }) => {
        if (stop) return;
        setRows(sites);
        setError(null);
      })
      .catch((err: unknown) => {
        if (!stop) setError(err instanceof Error ? err.message : "Could not load sites.");
      });
    return () => {
      stop = true;
    };
  }, [reload]);

  const summary = useMemo(() => {
    const list = rows ?? [];
    return {
      live: list.filter((r) => r.site.buildStatus === "live").length,
      building: list.filter((r) => !["live", "paused"].includes(r.site.buildStatus)).length,
      dueSoon: list.filter((r) => r.billing === "due_soon").length,
      pastDue: list.filter((r) => r.billing === "past_due").length,
      mrr: list.reduce((sum, r) => sum + monthlyCents(r.subscription), 0),
    };
  }, [rows]);

  const visible = (rows ?? []).filter((row) => {
    if (filter === "attention") return ["past_due", "due_soon", "incomplete"].includes(row.billing);
    if (filter === "live") return row.site.buildStatus === "live";
    if (filter === "building") return !["live", "paused"].includes(row.site.buildStatus);
    return true;
  });

  return (
    <div>
      <section className="border-b border-zinc-200 bg-[#f3f6fb] px-6 py-5">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-[#0560b5]">Platform</p>
            <h3 className="mt-1 text-xl font-bold tracking-tight text-zinc-900">Client sites</h3>
          </div>
          <button type="button" className="btn text-xs" onClick={() => setCreating((v) => !v)}>
            {creating ? "Close" : "+ New site"}
          </button>
        </div>
        <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-5">
          <Summary label="Live" value={summary.live} />
          <Summary label="In progress" value={summary.building} />
          <Summary label="Due in 7 days" value={summary.dueSoon} tone={summary.dueSoon ? "text-amber-700" : undefined} />
          <Summary label="Past due" value={summary.pastDue} tone={summary.pastDue ? "text-rose-700" : undefined} />
          <Summary label="Monthly recurring" value={money(summary.mrr)} />
        </div>
      </section>

      {creating ? (
        <NewSiteForm
          onCancel={() => setCreating(false)}
          onCreated={(siteId) => {
            setCreating(false);
            setSelectedId(siteId);
            refresh();
          }}
        />
      ) : null}

      {error ? <p className="mx-6 mt-4 rounded-md bg-rose-50 px-4 py-2 text-sm text-rose-700">{error}</p> : null}

      <div className="grid gap-0 lg:grid-cols-[minmax(0,1fr)_420px]">
        <div className="min-w-0 p-6">
          <div className="admin-doc-filter-bar mb-3" role="group" aria-label="Filter sites">
            {(
              [
                ["all", "All"],
                ["attention", "Needs attention"],
                ["live", "Live"],
                ["building", "In progress"],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                className={filter === id ? "admin-doc-filter-pill admin-doc-filter-pill-active" : "admin-doc-filter-pill"}
                aria-pressed={filter === id}
                onClick={() => setFilter(id)}
              >
                {label}
              </button>
            ))}
          </div>
          {rows === null && !error ? <p className="text-sm text-zinc-500">Loading sites…</p> : null}
          {rows !== null && !visible.length ? <p className="text-sm text-zinc-500">No sites match this filter.</p> : null}
          {visible.length ? (
            <div className="overflow-x-auto rounded-xl ring-1 ring-zinc-200">
              <table className="w-full text-left text-sm">
                <thead className="bg-zinc-50 text-[11px] uppercase tracking-[0.06em] text-zinc-500">
                  <tr>
                    <th className="px-3 py-2 font-semibold">Site</th>
                    <th className="px-3 py-2 font-semibold">Build</th>
                    <th className="px-3 py-2 font-semibold">Billing</th>
                    <th className="px-3 py-2 font-semibold">Next billing</th>
                    <th className="px-3 py-2 text-right font-semibold">30-day orders / bookings</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-100 bg-white">
                  {visible.map((row) => (
                    <tr
                      key={row.site.siteId}
                      className={`cursor-pointer hover:bg-zinc-50 ${selectedId === row.site.siteId ? "bg-[#f3f6fb]" : ""}`}
                      onClick={() => setSelectedId(row.site.siteId)}
                    >
                      <td className="px-3 py-2.5">
                        <p className="font-semibold text-zinc-900">{row.site.name}</p>
                        <p className="text-xs text-zinc-500">{row.site.domain || row.site.siteId}</p>
                      </td>
                      <td className="px-3 py-2.5">
                        <BuildBadge status={row.site.buildStatus} />
                      </td>
                      <td className="px-3 py-2.5">
                        <BillingBadge badge={row.billing} />
                      </td>
                      <td className="px-3 py-2.5 text-xs text-zinc-600">{shortDate(row.subscription?.currentPeriodEnd)}</td>
                      <td className="px-3 py-2.5 text-right text-xs tabular-nums text-zinc-700">
                        {row.stats ? `${row.stats.orders} / ${row.stats.bookings}` : "—"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}
        </div>
        <aside className="border-t border-zinc-200 bg-white lg:border-l lg:border-t-0">
          {selectedId ? (
            <SiteDetailPanel key={selectedId} siteId={selectedId} onChanged={refresh} />
          ) : (
            <p className="p-6 text-sm text-zinc-500">Select a site to see build progress, billing and keys.</p>
          )}
        </aside>
      </div>
    </div>
  );
}
