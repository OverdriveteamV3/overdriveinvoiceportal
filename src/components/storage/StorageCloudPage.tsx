"use client";

import { useEffect, useState } from "react";
import { formatBytes } from "@/lib/storage-cloud/format";
import StorageBrowser from "@/components/storage/StorageBrowser";
import { storageFetch, storageMessage } from "@/components/storage/storage-client";

type Overview = {
  usedBytes: number;
  reservedBytes: number;
  allocatedBytes: number;
  allowanceBytes: number | null;
  fileCount: number;
  accountCount: number;
  trashCount: number;
  masterBytes: number;
  estimate: number;
  approaching: number;
  over: number;
  categories: Array<{ category: string; bytes: number }>;
  byRole: Array<{ role: string; bytes: number }>;
  top: Array<{ id: string; name: string; role: string; usedBytes: number; quotaBytes: number | null; percent: number | null }>;
  metrics: Array<{ snapshot_date: string; total_bytes: number }>;
  reconcile: { at: string | null; status: string; inspected: number; discrepancies: number; resolved: number; error: string };
};

type Account = {
  id: string;
  name: string;
  role: string;
  usedBytes: number;
  quotaBytes: number | null;
  reservedBytes: number;
  percent: number | null;
  suspended: boolean;
  unlimited: boolean;
};

type ActivityEvent = {
  id: string;
  action: string;
  createdAt: string;
  actorName: string | null;
  actorRole: string | null;
  fileId: string | null;
  fileName: string | null;
  fileStatus: string | null;
  category: string | null;
  sizeBytes: number | null;
  accountName: string | null;
  accountRole: string | null;
};

function canSelectFile(event: ActivityEvent) {
  return Boolean(event.fileId) && event.fileStatus !== "deleted" && event.fileStatus !== "purging";
}

const ACTIVITY_PAGE_SIZE = 15;
const TABS = ["Overview", "All files", "Accounts", "Policies", "Activity", "Trash"] as const;
const TAB_LABELS: Record<(typeof TABS)[number], string> = {
  Overview: "Overview",
  "All files": "All files",
  Accounts: "Accounts",
  Policies: "Storage settings",
  Activity: "Activity",
  Trash: "Trash",
};

export default function StorageCloudPage({ mode }: { mode: "mine" | "cloud" }) {
  const [tab, setTab] = useState<(typeof TABS)[number]>(mode === "cloud" ? "Overview" : "All files");
  const [overview, setOverview] = useState<Overview | null>(null);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [activity, setActivity] = useState<ActivityEvent[]>([]);
  const [activityPage, setActivityPage] = useState(0);
  const [picked, setPicked] = useState<string[]>([]);
  const [acting, setActing] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [allowance, setAllowance] = useState("");
  const [rate, setRate] = useState("");
  const [roles, setRoles] = useState<Array<{ role: string; quota_bytes: number | null; max_file_size_bytes: number }>>([]);

  useEffect(() => {
    if (mode !== "cloud") return;
    void storageFetch<Overview>("/api/admin/storage/overview")
      .then(setOverview)
      .catch((err: unknown) => setError(err instanceof Error ? err.message : storageMessage("storage_error")));
  }, [mode]);

  useEffect(() => {
    if (tab !== "Accounts") return;
    void storageFetch<{ accounts: Account[] }>("/api/admin/storage/accounts")
      .then((body) => setAccounts(body.accounts))
      .catch((err: unknown) => setError(err instanceof Error ? err.message : storageMessage("storage_error")));
  }, [tab]);

  useEffect(() => {
    if (tab !== "Activity") return;
    void storageFetch<{ events: ActivityEvent[] }>("/api/admin/storage/activity")
      .then((body) => {
        setActivity(body.events);
        setActivityPage(0);
        setPicked([]);
      })
      .catch((err: unknown) => setError(err instanceof Error ? err.message : storageMessage("storage_error")));
  }, [tab]);

  useEffect(() => {
    if (tab !== "Policies") return;
    void storageFetch<{
      roles: Array<{ role: string; quota_bytes: number | null; max_file_size_bytes: number }>;
      settings: { allowance_bytes: number | null; overage_cents_per_gb: number | null } | null;
    }>("/api/admin/storage/policies")
      .then((body) => {
        setRoles(body.roles);
        setAllowance(body.settings?.allowance_bytes == null ? "" : String(body.settings.allowance_bytes / 1_000_000_000));
        setRate(body.settings?.overage_cents_per_gb == null ? "" : String(body.settings.overage_cents_per_gb));
      })
      .catch((err: unknown) => setError(err instanceof Error ? err.message : storageMessage("storage_error")));
  }, [tab]);

  const activityPageCount = Math.max(1, Math.ceil(activity.length / ACTIVITY_PAGE_SIZE));
  const activityPageIndex = Math.min(activityPage, activityPageCount - 1);
  const visibleActivity = activity.slice(activityPageIndex * ACTIVITY_PAGE_SIZE, activityPageIndex * ACTIVITY_PAGE_SIZE + ACTIVITY_PAGE_SIZE);
  const selectable = visibleActivity.filter(canSelectFile);
  const selectedEvents = activity.filter((event) => picked.includes(event.id) && canSelectFile(event));
  const selectedFileIds = (status?: string) => {
    const ids = new Set<string>();
    for (const event of selectedEvents) {
      if (!event.fileId) continue;
      if (status && event.fileStatus !== status) continue;
      ids.add(event.fileId);
    }
    return [...ids];
  };
  const pageIds = selectable.map((event) => event.id);
  const allSelected = pageIds.length > 0 && pageIds.every((id) => picked.includes(id));

  async function reloadActivity() {
    const body = await storageFetch<{ events: ActivityEvent[] }>("/api/admin/storage/activity");
    setActivity(body.events);
    setActivityPage(0);
    setPicked([]);
  }

  async function restoreFiles(ids: string[]) {
    if (!ids.length || acting) return;
    setActing(true);
    setError(null);
    try {
      for (const id of ids) {
        await storageFetch(`/api/storage/files/${id}/restore`, { method: "POST" });
      }
      await reloadActivity();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : storageMessage("storage_error"));
    } finally {
      setActing(false);
    }
  }

  async function deleteFiles(ids: string[], label: string) {
    if (!ids.length || acting) return;
    if (!window.confirm(`Permanently delete ${label}? This cannot be undone.`)) return;
    setActing(true);
    setError(null);
    try {
      for (const id of ids) {
        await storageFetch(`/api/storage/files/${id}/permanent`, { method: "DELETE" });
      }
      await reloadActivity();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : storageMessage("storage_error"));
    } finally {
      setActing(false);
    }
  }

  if (mode === "mine") {
    return (
      <div className="space-y-4 p-6">
        <header>
          <h2 className="text-xl font-semibold text-zinc-900">My Storage</h2>
          <p className="text-sm text-zinc-500">Manage your files, documents and project assets.</p>
        </header>
        <StorageBrowser mode="mine" />
      </div>
    );
  }

  const maxRole = Math.max(1, ...(overview?.byRole.map((item) => item.bytes) ?? [1]));

  return (
    <div className="space-y-4 p-6">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold text-zinc-900">Storage Cloud</h2>
          <p className="text-sm text-zinc-500">Manage, monitor and control storage across the Overdrive IO platform.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" className="btn text-xs" onClick={() => setTab("All files")}>Upload files</button>
          <button
            type="button"
            className="btn-outline h-9 w-9 p-0"
            aria-label="Refresh"
            disabled={refreshing}
            onClick={() => {
              if (refreshing) return;
              setRefreshing(true);
              window.setTimeout(() => window.location.reload(), 700);
            }}
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true" className={refreshing ? "shrink-0 animate-spin" : "shrink-0"}>
              <path d="M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
              <path d="M3 3v5h5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
              <path d="M3 12a9 9 0 0 0 9 9 9.75 9.75 0 0 0 6.74-2.74L21 16" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
              <path d="M16 16h5v5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </button>
        </div>
      </header>
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex flex-wrap gap-2" role="tablist">
          {TABS.map((item) => (
            <button key={item} type="button" role="tab" aria-selected={tab === item} className={tab === item ? "btn text-xs" : "btn-outline text-xs"} onClick={() => setTab(item)}>
              {TAB_LABELS[item]}
            </button>
          ))}
        </div>
        <a className="btn-outline text-xs" href="/api/admin/storage/export">Export report</a>
      </div>
      {error ? <p className="text-sm text-rose-700">{error}</p> : null}
      {tab === "Overview" && overview ? (
        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Card label="Physical storage used" value={formatBytes(overview.usedBytes)} />
            <Card label="Included allowance" value={overview.allowanceBytes === null ? "Not set" : formatBytes(overview.allowanceBytes)} detail="Application setting, not a provider measurement" />
            <Card label="Master Admin" value="Unlimited" detail={`${formatBytes(overview.masterBytes)} used`} />
            <Card label="Estimated overage" value={overview.estimate ? `${(overview.estimate / 100).toFixed(2)} USD` : "0"} detail="Estimate from the allowance you entered" />
            <Card label="Active files" value={String(overview.fileCount)} />
            <Card label="Accounts" value={String(overview.accountCount)} />
            <Card label="Allocated quotas" value={formatBytes(overview.allocatedBytes)} />
            <Card label="Reserved uploads" value={formatBytes(overview.reservedBytes)} />
          </div>
          <section className="rounded-xl border border-zinc-200 bg-white p-4">
            <h3 className="text-sm font-semibold">Storage utilization</h3>
            <div className="mt-3 h-3 overflow-hidden rounded-full bg-zinc-100">
              <div
                className="h-full bg-zinc-900"
                style={{ width: `${overview.allowanceBytes ? Math.min(100, Math.round((overview.usedBytes / overview.allowanceBytes) * 100)) : 0}%` }}
              />
            </div>
            <p className="mt-2 text-xs text-zinc-500">
              {overview.allowanceBytes === null
                ? "Set an included allowance to compare application usage with a provider plan."
                : `${formatBytes(Math.max(0, overview.allowanceBytes - overview.usedBytes))} remaining in the allowance you entered.`}
            </p>
          </section>
          <section className="rounded-xl border border-zinc-200 bg-white p-4">
            <h3 className="text-sm font-semibold">Storage by account role</h3>
            <ul className="mt-3 space-y-2">
              {overview.byRole.map((item) => (
                <li key={item.role}>
                  <div className="mb-1 flex justify-between text-xs text-zinc-600">
                    <span className="capitalize">{item.role}</span>
                    <span>{formatBytes(item.bytes)}</span>
                  </div>
                  <div className="h-2 rounded-full bg-zinc-100">
                    <div className="h-full rounded-full bg-zinc-800" style={{ width: `${Math.round((item.bytes / maxRole) * 100)}%` }} />
                  </div>
                </li>
              ))}
            </ul>
          </section>
          <section className="rounded-xl border border-zinc-200 bg-white p-4">
            <h3 className="text-sm font-semibold">Storage by file type</h3>
            <ul className="mt-3 grid gap-2 sm:grid-cols-2">
              {(overview.categories.length ? overview.categories : [{ category: "none", bytes: 0 }]).map((item) => (
                <li key={item.category} className="flex justify-between text-sm">
                  <span className="capitalize">{item.category}</span>
                  <span className="tabular-nums">{formatBytes(Number(item.bytes))}</span>
                </li>
              ))}
            </ul>
          </section>
          <section className="rounded-xl border border-zinc-200 bg-white p-4">
            <h3 className="text-sm font-semibold">Growth</h3>
            {overview.metrics.length === 0 ? (
              <p className="mt-2 text-sm text-zinc-500">No daily snapshots yet. Reconciliation writes the first one.</p>
            ) : (
              <ul className="mt-3 space-y-1 text-sm">
                {overview.metrics.slice(-12).map((row) => (
                  <li key={row.snapshot_date} className="flex justify-between">
                    <span>{row.snapshot_date}</span>
                    <span>{formatBytes(Number(row.total_bytes))}</span>
                  </li>
                ))}
              </ul>
            )}
          </section>
          <section className="rounded-xl border border-zinc-200 bg-white p-4">
            <h3 className="text-sm font-semibold">Top storage accounts</h3>
            <ul className="mt-3 divide-y divide-zinc-100">
              {overview.top.map((account) => (
                <li key={account.id} className="flex items-center justify-between py-2 text-sm">
                  <span>{account.name} <span className="text-zinc-500">{account.role}</span></span>
                  <span className="tabular-nums">{formatBytes(account.usedBytes)}{account.percent === null ? " · Unlimited" : ` · ${account.percent}%`}</span>
                </li>
              ))}
            </ul>
          </section>
          <section className="rounded-xl border border-zinc-200 bg-white p-4 text-sm">
            <h3 className="font-semibold">Storage health</h3>
            <p className="mt-2 text-zinc-600">{overview.approaching} accounts approaching quota. {overview.over} over quota. Trash files: {overview.trashCount}.</p>
            <p className="mt-1 text-zinc-600">
              Last reconciliation: {overview.reconcile.at ? new Date(overview.reconcile.at).toLocaleString() : "not run"} · {overview.reconcile.status}. Inspected {overview.reconcile.inspected}. Discrepancies {overview.reconcile.discrepancies}. Resolved {overview.reconcile.resolved}.
            </p>
            <button
              type="button"
              className="btn mt-3 text-xs"
              onClick={() => void storageFetch("/api/admin/storage/reconcile", { method: "POST" })}
            >
              Reconcile storage
            </button>
          </section>
        </div>
      ) : null}
      {tab === "All files" ? <StorageBrowser mode="cloud" /> : null}
      {tab === "Trash" ? <StorageBrowser mode="cloud" startView="trash" /> : null}
      {tab === "Accounts" ? (
        <div className="overflow-auto rounded-xl border border-zinc-200 bg-white">
          <table className="min-w-full text-left text-sm">
            <thead className="bg-zinc-50 text-xs uppercase text-zinc-500">
              <tr>
                <th className="px-3 py-2">Account</th>
                <th className="px-3 py-2">Role</th>
                <th className="px-3 py-2">Used</th>
                <th className="px-3 py-2">Allowance</th>
                <th className="px-3 py-2">Status</th>
                <th className="px-3 py-2"></th>
              </tr>
            </thead>
            <tbody>
              {accounts.map((account) => (
                <tr key={account.id} className="border-t border-zinc-100">
                  <td className="px-3 py-2">{account.name}</td>
                  <td className="px-3 py-2 capitalize">{account.role}</td>
                  <td className="px-3 py-2 tabular-nums">{formatBytes(account.usedBytes)}</td>
                  <td className="px-3 py-2">{account.unlimited ? "Unlimited" : formatBytes(account.quotaBytes ?? 0)}</td>
                  <td className="px-3 py-2">{account.suspended ? "Suspended" : account.percent !== null && account.percent >= 100 ? "Over quota" : "Active"}</td>
                  <td className="px-3 py-2">
                    <button
                      type="button"
                      className="text-xs text-zinc-700"
                      onClick={() => {
                        const next = window.prompt("Allowance in MB. Leave blank to keep. Master stays unlimited.", account.unlimited ? "" : String((account.quotaBytes ?? 0) / 1_000_000));
                        if (next === null) return;
                        const quotaMb = account.unlimited ? null : Number(next);
                        const reason = window.prompt("Reason for this change", "") ?? "";
                        void storageFetch(`/api/admin/storage/accounts/${account.id}/quota`, {
                          method: "PATCH",
                          body: JSON.stringify({ quotaMb, reason, suspended: account.suspended }),
                        }).then(() => window.location.reload());
                      }}
                    >
                      Edit allowance
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
      {tab === "Policies" ? (
        <form
          className="max-w-lg space-y-3 rounded-xl border border-zinc-200 bg-white p-4"
          onSubmit={(event) => {
            event.preventDefault();
            void storageFetch("/api/admin/storage/policies", {
              method: "PATCH",
              body: JSON.stringify({
                allowanceGb: allowance === "" ? null : Number(allowance),
                overageCentsPerGb: rate === "" ? null : Number(rate),
                roles: roles.map((role) => ({
                  role: role.role,
                  quotaMb: role.role === "master" || role.quota_bytes === null ? null : role.quota_bytes / 1_000_000,
                  maxFileMb: role.max_file_size_bytes / 1_000_000,
                })),
              }),
            })
              .then(() => setError("Allowance saved. Costs shown from this form are estimates."))
              .catch((err: unknown) => setError(err instanceof Error ? err.message : storageMessage("storage_error")));
          }}
        >
          <label className="block text-sm">
            Included allowance (GB)
            <input className="field mt-1" value={allowance} onChange={(event) => setAllowance(event.target.value)} inputMode="decimal" />
          </label>
          <label className="block text-sm">
            Estimated overage cents per GB
            <input className="field mt-1" value={rate} onChange={(event) => setRate(event.target.value)} inputMode="numeric" />
          </label>
          <div className="space-y-2">
            {roles.map((role) => (
              <div key={role.role} className="grid grid-cols-[7rem_1fr_1fr] items-center gap-2 text-sm">
                <span className="capitalize">{role.role}</span>
                <input
                  className="field"
                  aria-label={`${role.role} allowance MB`}
                  inputMode="decimal"
                  disabled={role.role === "master"}
                  value={role.role === "master" || role.quota_bytes === null ? "" : String(role.quota_bytes / 1_000_000)}
                  placeholder={role.role === "master" ? "Unlimited" : "MB"}
                  onChange={(event) => {
                    const next = event.target.value === "" ? null : Math.round(Number(event.target.value) * 1_000_000);
                    setRoles((current) => current.map((item) => item.role === role.role ? { ...item, quota_bytes: next } : item));
                  }}
                />
                <input
                  className="field"
                  aria-label={`${role.role} max file MB`}
                  inputMode="decimal"
                  value={String(role.max_file_size_bytes / 1_000_000)}
                  onChange={(event) => {
                    const next = Math.round(Number(event.target.value) * 1_000_000);
                    setRoles((current) => current.map((item) => item.role === role.role ? { ...item, max_file_size_bytes: next } : item));
                  }}
                />
              </div>
            ))}
          </div>
          <p className="text-xs text-zinc-500">These numbers are settings you enter. They are not read from a provider bill. Lowering an allowance does not delete files.</p>
          <button className="btn text-xs" type="submit">Save settings</button>
        </form>
      ) : null}
      {tab === "Activity" ? (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-3">
            <label className="inline-flex items-center gap-2 text-sm text-zinc-700">
              <input
                type="checkbox"
                checked={allSelected}
                disabled={acting || selectable.length === 0}
                onChange={() => setPicked((current) => allSelected ? current.filter((id) => !pageIds.includes(id)) : [...new Set([...current, ...pageIds])])}
              />
              Select all
            </label>
            <button
              type="button"
              className="btn-outline px-2.5 py-1 text-xs"
              disabled={acting || selectedFileIds("trashed").length === 0}
              onClick={() => void restoreFiles(selectedFileIds("trashed"))}
            >
              Restore
            </button>
            <button
              type="button"
              className="rounded-md border border-rose-200 bg-white px-2.5 py-1 text-xs text-rose-700 disabled:opacity-40"
              disabled={acting || selectedFileIds().length === 0}
              onClick={() => void deleteFiles(selectedFileIds(), `${selectedFileIds().length} selected file${selectedFileIds().length === 1 ? "" : "s"}`)}
            >
              Delete permanently
            </button>
          </div>
          <ul className="divide-y divide-zinc-100 rounded-xl border border-zinc-200 bg-white">
            {visibleActivity.map((event) => (
              <li key={event.id} className="flex items-start gap-3 px-3 py-3 text-sm">
                <input
                  type="checkbox"
                  className="mt-1"
                  aria-label={`Select ${event.fileName || event.action}`}
                  disabled={acting || !canSelectFile(event)}
                  checked={picked.includes(event.id)}
                  onChange={() => setPicked((current) => current.includes(event.id) ? current.filter((id) => id !== event.id) : [...current, event.id])}
                />
                <div className="min-w-0 flex-1">
                  <p className="truncate font-medium text-zinc-900">{event.fileName || "File no longer available"}</p>
                  <p className="mt-0.5 text-xs capitalize text-zinc-500">
                    {event.action}
                    {" · "}
                    {new Date(event.createdAt).toLocaleString()}
                    {event.sizeBytes != null ? ` · ${formatBytes(event.sizeBytes)}` : ""}
                    {event.category ? ` · ${event.category}` : ""}
                    {event.fileStatus ? ` · ${event.fileStatus}` : ""}
                  </p>
                  <p className="mt-1 text-xs text-zinc-600">
                    {event.accountName ? `Owner ${event.accountName}${event.accountRole ? ` · ${event.accountRole}` : ""}` : "Unknown account"}
                    {event.actorName ? ` · by ${event.actorName}${event.actorRole ? ` · ${event.actorRole}` : ""}` : ""}
                  </p>
                </div>
                <div className="flex shrink-0 gap-2">
                  <button
                    type="button"
                    className="btn-outline px-2.5 py-1 text-xs"
                    disabled={acting || !event.fileId || event.fileStatus !== "trashed"}
                    onClick={() => void restoreFiles(event.fileId ? [event.fileId] : [])}
                  >
                    Restore
                  </button>
                  <button
                    type="button"
                    className="rounded-md border border-rose-200 px-2.5 py-1 text-xs text-rose-700 disabled:opacity-40"
                    disabled={acting || !canSelectFile(event)}
                    onClick={() => void deleteFiles(event.fileId ? [event.fileId] : [], event.fileName || "this file")}
                  >
                    Delete permanently
                  </button>
                </div>
              </li>
            ))}
            {activity.length === 0 ? <li className="px-3 py-6 text-sm text-zinc-500">No storage activity yet.</li> : null}
          </ul>
          <div className="flex items-center justify-between gap-3 text-sm">
            <p className="text-zinc-500">
              {activity.length === 0
                ? "0 results"
                : `${activityPageIndex * ACTIVITY_PAGE_SIZE + 1}–${Math.min(activity.length, activityPageIndex * ACTIVITY_PAGE_SIZE + visibleActivity.length)} of ${activity.length}`}
            </p>
            <div className="flex gap-2">
              <button
                type="button"
                className="btn-outline px-2.5 py-1 text-xs"
                disabled={activityPageIndex === 0}
                onClick={() => setActivityPage(activityPageIndex - 1)}
              >
                Previous
              </button>
              <button
                type="button"
                className="btn-outline px-2.5 py-1 text-xs"
                disabled={activityPageIndex >= activityPageCount - 1}
                onClick={() => setActivityPage(activityPageIndex + 1)}
              >
                Next
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

function Card({ label, value, detail }: { label: string; value: string; detail?: string }) {
  return (
    <article className="rounded-xl border border-zinc-200 bg-white p-4">
      <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-zinc-500">{label}</p>
      <p className="mt-2 text-xl font-semibold tabular-nums text-zinc-900">{value}</p>
      {detail ? <p className="mt-1 text-xs text-zinc-500">{detail}</p> : null}
    </article>
  );
}
