"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { formatBytes } from "@/lib/storage-cloud/format";
import StoragePreviewModal from "@/components/storage/StoragePreviewModal";
import {
  putSigned,
  storageFetch,
  type StorageFile,
  type StorageUsage,
} from "@/components/storage/storage-client";

type Folder = { id: string; name: string; parent_folder_id: string | null };

export default function StorageBrowser({
  mode,
  audience,
  entityType,
  entityId,
  accountId,
  startView = "ready",
}: {
  mode: "mine" | "cloud" | "attachment";
  audience?: "portal";
  entityType?: "lead" | "customer";
  entityId?: string;
  accountId?: string;
  startView?: "ready" | "trash" | "favorites";
}) {
  const [usage, setUsage] = useState<StorageUsage | null>(null);
  const [files, setFiles] = useState<StorageFile[]>([]);
  const [folders, setFolders] = useState<Folder[]>([]);
  const [folderId, setFolderId] = useState<string | null>(null);
  const [pickedAccountId, setPickedAccountId] = useState<string | null>(null);
  const [accounts, setAccounts] = useState<Array<{ id: string; name: string; role: string; usedBytes: number; avatarUrl: string | null }>>([]);
  const [query, setQuery] = useState("");
  const [view, setView] = useState<"ready" | "trash" | "favorites">(startView);
  const [layout, setLayout] = useState<"grid" | "table">("grid");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [preview, setPreview] = useState<StorageFile | null>(null);
  const [progress, setProgress] = useState<Array<{ name: string; ratio: number; error?: string }>>([]);

  const scopeAccount = accountId ?? pickedAccountId;
  const atUserList = mode === "cloud" && !accountId && !pickedAccountId && view === "ready" && !query.trim();
  const atFolderList = mode === "cloud" && !accountId && Boolean(pickedAccountId) && !folderId && view === "ready" && !query.trim();

  const load = useCallback(async () => {
    const params = new URLSearchParams();
    if (scopeAccount && !atUserList) params.set("accountId", scopeAccount);
    if (entityType && entityId) {
      params.set("entityType", entityType);
      params.set("entityId", entityId);
    }
    if (folderId && view === "ready" && !atUserList && !atFolderList) params.set("folderId", folderId);
    if (view === "trash") params.set("view", "trash");
    if (view === "favorites") params.set("view", "favorites");
    if (query.trim()) params.set("q", query.trim());
    const [listed, used, folderBody, accountBody] = await Promise.all([
      atUserList
        ? Promise.resolve({ files: [] as StorageFile[] })
        : storageFetch<{ files: StorageFile[] }>(`/api/storage/files?${params.toString()}`, {}, audience),
      mode === "attachment" ? Promise.resolve(null) : storageFetch<StorageUsage>("/api/storage/usage/me", {}, audience),
      atUserList
        ? Promise.resolve({ folders: [] as Folder[], accountId: "" })
        : storageFetch<{ folders: Folder[]; accountId: string }>(
            `/api/storage/folders?accountId=${scopeAccount ?? ""}`,
            {},
            audience
          ).catch(() => ({ folders: [], accountId: "" })),
      mode === "cloud" && !accountId
        ? storageFetch<{ accounts: Array<{ id: string; name: string; role: string; usedBytes: number; avatarUrl: string | null }> }>(
            "/api/admin/storage/accounts",
            {},
            audience
          ).catch(() => ({ accounts: [] }))
        : Promise.resolve({ accounts: [] }),
    ]);
    setFiles(listed.files);
    setUsage(used);
    setFolders(folderBody.folders);
    setAccounts(accountBody.accounts);
  }, [accountId, atFolderList, atUserList, audience, entityId, entityType, folderId, mode, query, scopeAccount, view]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void load().catch((err: unknown) => setError(err instanceof Error ? err.message : "Could not load files."));
    }, 200);
    return () => window.clearTimeout(timer);
  }, [load]);

  const crumbs = useMemo(() => {
    const chain: Folder[] = [];
    let current = folders.find((folder) => folder.id === folderId) ?? null;
    while (current) {
      chain.unshift(current);
      current = folders.find((folder) => folder.id === current?.parent_folder_id) ?? null;
    }
    return chain;
  }, [folderId, folders]);

  async function uploadFiles(list: File[]) {
    setError(null);
    for (const file of list) {
      setProgress((current) => [...current, { name: file.name, ratio: 0 }]);
      try {
        const session = await storageFetch<
          | { alreadyDone: true; fileId: string }
          | { alreadyDone: false; sessionId: string; signedUrl: string }
        >("/api/storage/upload/init", {
          method: "POST",
          body: JSON.stringify({
            filename: file.name,
            size: file.size,
            mime: file.type,
            accountId,
            entityType,
            entityId,
            folderId,
            idempotencyKey: crypto.randomUUID(),
          }),
        }, audience);
        if (!session.alreadyDone) {
          await putSigned(session.signedUrl, file, (ratio) => {
            setProgress((current) => current.map((item) => (item.name === file.name ? { ...item, ratio } : item)));
          });
          await storageFetch("/api/storage/upload/finalize", {
            method: "POST",
            body: JSON.stringify({ sessionId: session.sessionId }),
          }, audience);
        }
      } catch (err) {
        const message = err instanceof Error ? err.message : "Upload failed.";
        setProgress((current) => current.map((item) => (item.name === file.name ? { ...item, error: message } : item)));
        setError(message);
      }
    }
    await load();
  }

  async function act(file: StorageFile, action: "trash" | "restore" | "favorite" | "download" | "purge") {
    setBusy(file.id);
    setError(null);
    try {
      if (action === "download") {
        const body = await storageFetch<{ url: string | null }>(`/api/storage/files/${file.id}/download`, { method: "POST" }, audience);
        if (body.url) window.open(body.url, "_blank", "noopener,noreferrer");
      } else if (action === "trash") {
        const body = await storageFetch<{ links: number }>(`/api/storage/files/${file.id}`, { method: "DELETE" }, audience);
        if (body.links > 1) setError("This file is linked to more than one record. It is in trash, and the links remain until it is purged.");
      } else if (action === "restore") {
        await storageFetch(`/api/storage/files/${file.id}/restore`, { method: "POST" }, audience);
      } else if (action === "purge") {
        if (!window.confirm(`Permanently delete ${file.name}? This removes the stored object.`)) return;
        await storageFetch(`/api/storage/files/${file.id}/permanent`, { method: "DELETE" }, audience);
      } else {
        await storageFetch(`/api/storage/files/${file.id}`, {
          method: "PATCH",
          body: JSON.stringify({ favorite: !file.favorite }),
        }, audience);
      }
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "That action failed.");
    } finally {
      setBusy(null);
    }
  }

  async function rename(file: StorageFile) {
    const name = window.prompt("Display name", file.name);
    if (!name || name === file.name) return;
    await storageFetch(`/api/storage/files/${file.id}`, { method: "PATCH", body: JSON.stringify({ displayName: name }) }, audience);
    await load();
  }

  const allowance = usage?.account.unlimited ? "Unlimited" : formatBytes(usage?.account.quotaBytes ?? 0);
  const pickedAccount = accounts.find((account) => account.id === pickedAccountId) ?? null;
  const openFolder = folders.find((folder) => folder.id === folderId) ?? null;
  const visibleFolders = view === "ready"
    ? folders.filter((folder) => folder.parent_folder_id === (openFolder?.parent_folder_id ?? null))
    : [];

  return (
    <div className="space-y-4">
      {usage ? (
        <section className="rounded-xl border border-zinc-200 bg-white p-4">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-zinc-500">
                {mode === "cloud" ? "Platform files" : "My Storage"}
              </p>
              <p className="mt-1 text-2xl font-semibold tabular-nums text-zinc-900">
                {formatBytes(usage.account.usedBytes)}
              </p>
              <p className="text-sm text-zinc-500">
                {usage.account.unlimited ? "Unlimited allowance" : `${allowance} allowance`} · {usage.fileCount === 1 ? "1 file" : `${usage.fileCount} files`}
              </p>
            </div>
            {usage.account.percent !== null ? (
              <p className="text-sm font-medium text-zinc-700">{usage.account.percent}% used</p>
            ) : null}
          </div>
          {usage.account.percent !== null ? (
            <div className="mt-3 h-2 overflow-hidden rounded-full bg-zinc-100" aria-hidden>
              <div className={`h-full ${usage.account.percent >= 100 ? "bg-rose-700" : "bg-zinc-900"}`} style={{ width: `${Math.min(100, usage.account.percent)}%` }} />
            </div>
          ) : null}
          {usage.account.percent !== null && usage.account.percent >= 100 ? (
            <p className="mt-2 text-sm text-rose-700">This account is over its allowance. New uploads stay blocked. Existing files stay in place.</p>
          ) : null}
          {usage.account.suspended ? <p className="mt-2 text-sm text-rose-700">Uploads are suspended for this account.</p> : null}
        </section>
      ) : null}

      <div className="flex flex-wrap items-center gap-2">
        <input
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Search files"
          className="field min-w-[12rem] flex-1"
          aria-label="Search files"
        />
        <button type="button" className={view === "ready" ? "btn text-xs" : "btn-outline text-xs"} onClick={() => setView("ready")}>Files</button>
        <button type="button" className={view === "favorites" ? "btn text-xs" : "btn-outline text-xs"} onClick={() => setView("favorites")}>Favorites</button>
        <button type="button" className={view === "trash" ? "btn text-xs" : "btn-outline text-xs"} onClick={() => setView("trash")}>Trash</button>
        <button type="button" className="btn-outline text-xs" onClick={() => setLayout(layout === "grid" ? "table" : "grid")}>
          {layout === "grid" ? "Table" : "Grid"}
        </button>
        <label className="btn cursor-pointer text-xs">
          Upload
          <input
            type="file"
            multiple
            className="sr-only"
            onChange={(event) => {
              const picked = Array.from(event.target.files ?? []);
              event.target.value = "";
              if (picked.length) void uploadFiles(picked);
            }}
          />
        </label>
      </div>

      <div
        className="rounded-xl border border-dashed border-zinc-300 bg-zinc-50 px-4 py-6 text-center text-sm text-zinc-500"
        onDragOver={(event) => event.preventDefault()}
        onDrop={(event) => {
          event.preventDefault();
          const picked = Array.from(event.dataTransfer.files ?? []);
          if (picked.length) void uploadFiles(picked);
        }}
      >
        Drop files here
      </div>

      {view === "ready" ? (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <button type="button" className="text-zinc-500 hover:text-zinc-900" onClick={() => { setPickedAccountId(null); setFolderId(null); }}>All files</button>
          {pickedAccount ? (
            <button type="button" className="text-zinc-700 hover:text-zinc-900" onClick={() => setFolderId(null)}>
              / {pickedAccount.name}
            </button>
          ) : null}
          {crumbs.map((folder) => (
            <button key={folder.id} type="button" className="text-zinc-700 hover:text-zinc-900" onClick={() => setFolderId(folder.id)}>
              / {folder.name}
            </button>
          ))}
        </div>
      ) : null}

      {error ? <p className="text-sm text-rose-700">{error}</p> : null}
      {progress.length ? (
        <ul className="space-y-1 text-xs text-zinc-600">
          {progress.map((item) => (
            <li key={item.name}>
              {item.name} {item.error ? item.error : `${Math.round(item.ratio * 100)}%`}
            </li>
          ))}
        </ul>
      ) : null}

      {atUserList ? (
        <div className="grid gap-2 sm:grid-cols-3">
          {[...accounts]
            .sort((a, b) => {
              const rank = (role: string) => ({ admin: 0, agent: 1, tech: 2, master: 3 }[role] ?? 4);
              const diff = rank(a.role) - rank(b.role);
              return diff !== 0 ? diff : a.name.localeCompare(b.name);
            })
            .map((account) => {
              const staff = account.role === "admin" || account.role === "agent" || account.role === "tech" || account.role === "master";
              return (
                <button
                  key={account.id}
                  type="button"
                  className="flex items-center gap-3 rounded-lg border border-zinc-200 bg-white px-3 py-3 text-left"
                  onClick={() => {
                    setPickedAccountId(account.id);
                    setFolderId(null);
                  }}
                >
                  <span className="grid h-9 w-9 shrink-0 overflow-hidden rounded-full bg-zinc-900">
                    {account.avatarUrl ? (
                      // Profile photos are private or third-party URLs and must not go through the public image optimizer.
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={account.avatarUrl} alt="" className="h-full w-full object-cover" referrerPolicy="no-referrer" />
                    ) : (
                      <span className="grid h-full w-full place-items-center text-sm font-semibold text-white">
                        {(account.name ?? "").trim().charAt(0).toUpperCase() || "?"}
                      </span>
                    )}
                  </span>
                  <span className="min-w-0">
                    <span className="flex items-center gap-2">
                      <span className="truncate text-sm font-medium text-zinc-900">{account.name}</span>
                      {staff ? (
                        <span className="shrink-0 rounded-full bg-zinc-100 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-zinc-600">
                          {account.role}
                        </span>
                      ) : null}
                    </span>
                    <span className="mt-1 block text-xs text-zinc-500">{formatBytes(account.usedBytes)}</span>
                  </span>
                </button>
              );
            })}
        </div>
      ) : null}

      {visibleFolders.length && !atUserList ? (
        <div className="grid gap-2 sm:grid-cols-3">
          {visibleFolders.map((folder) => (
            <button key={folder.id} type="button" className={`rounded-lg border px-3 py-3 text-left text-sm font-medium ${folder.id === folderId ? "border-zinc-900 bg-zinc-900 text-white" : "border-zinc-200 bg-white"}`} onClick={() => setFolderId(folder.id)}>
              {folder.name}
            </button>
          ))}
        </div>
      ) : null}

      {atFolderList ? (
        <div className="overflow-auto rounded-xl border border-zinc-200 bg-white">
          <table className="min-w-full text-left text-sm">
            <thead className="bg-zinc-100 text-xs uppercase tracking-wide text-zinc-500">
              <tr>
                <th className="px-3 py-2">File</th>
                <th className="px-3 py-2">Type</th>
                <th className="px-3 py-2">Size</th>
                <th className="px-3 py-2">Account</th>
                <th className="px-3 py-2">Preview</th>
              </tr>
            </thead>
            <tbody>
              {files.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-3 py-8 text-center text-sm text-zinc-500">No files in this view.</td>
                </tr>
              ) : files.map((file, index) => (
                <tr key={file.id} className={index % 2 === 0 ? "bg-white" : "bg-zinc-50"}>
                  <td className="px-3 py-2">
                    <span className="inline-flex min-w-0 items-center gap-2">
                      {file.previewUrl ? (
                        // Private signed URLs must not go through the public image optimizer.
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={file.previewUrl} alt="" className="h-8 w-8 shrink-0 rounded object-cover" />
                      ) : (
                        <span className="grid h-8 w-8 shrink-0 place-items-center rounded bg-zinc-100 text-[10px] font-semibold uppercase text-zinc-400">{file.extension || file.category}</span>
                      )}
                      <span className="truncate font-medium text-zinc-900">{file.name}</span>
                    </span>
                  </td>
                  <td className="px-3 py-2 capitalize text-zinc-600">{file.category}</td>
                  <td className="px-3 py-2 tabular-nums text-zinc-600">{formatBytes(file.sizeBytes)}</td>
                  <td className="px-3 py-2 text-zinc-600">{file.accountName}</td>
                  <td className="px-3 py-2">
                    <button type="button" className="btn-outline px-2.5 py-1 text-xs" onClick={() => setPreview(file)}>Preview</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}

      {atUserList || atFolderList ? null : error ? null : files.length === 0 ? (
        <p className="rounded-xl border border-dashed border-zinc-200 px-4 py-10 text-center text-sm text-zinc-500">No files in this view.</p>
      ) : layout === "grid" ? (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {files.map((file) => (
            <article key={file.id} className="rounded-xl border border-zinc-200 bg-white p-3">
              <button type="button" className="block w-full text-left" onClick={() => setPreview(file)}>
                <span className="mb-2 flex h-24 items-center justify-center overflow-hidden rounded-lg bg-zinc-100">
                  {file.previewUrl ? (
                    // Private signed URLs must not go through the public image optimizer.
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={file.previewUrl} alt="" className="h-full w-full object-cover" />
                  ) : (
                    <span className="text-[11px] font-semibold uppercase tracking-wide text-zinc-400">{file.extension || file.category}</span>
                  )}
                </span>
                <p className="truncate text-sm font-semibold">{file.name}</p>
                <p className="mt-1 text-xs text-zinc-500">{formatBytes(file.sizeBytes)} · {file.category}</p>
              </button>
              <div className="mt-3 flex flex-wrap gap-2">
                <button type="button" className="text-xs text-zinc-600" onClick={() => void act(file, "download")}>Download</button>
                <button type="button" className="text-xs text-zinc-600" onClick={() => void rename(file)}>Rename</button>
                <button type="button" className="text-xs text-zinc-600" onClick={() => void act(file, "favorite")}>{file.favorite ? "Unfavorite" : "Favorite"}</button>
                {view === "trash" ? (
                  <>
                    <button type="button" className="text-xs text-zinc-600" onClick={() => void act(file, "restore")}>Restore</button>
                    <button type="button" className="text-xs text-rose-700" disabled={busy === file.id} onClick={() => void act(file, "purge")}>Delete</button>
                  </>
                ) : (
                  <button type="button" className="text-xs text-rose-700" disabled={busy === file.id} onClick={() => void act(file, "trash")}>Trash</button>
                )}
              </div>
            </article>
          ))}
        </div>
      ) : (
        <div className="overflow-auto rounded-xl border border-zinc-200">
          <table className="min-w-full text-left text-sm">
            <thead className="bg-zinc-50 text-xs uppercase tracking-wide text-zinc-500">
              <tr>
                <th className="px-3 py-2">Name</th>
                <th className="px-3 py-2">Type</th>
                <th className="px-3 py-2">Size</th>
                <th className="px-3 py-2">Account</th>
                <th className="px-3 py-2">Status</th>
              </tr>
            </thead>
            <tbody>
              {files.map((file) => (
                <tr key={file.id} className="border-t border-zinc-100">
                  <td className="px-3 py-2">
                    <button type="button" className="inline-flex items-center gap-2 font-medium" onClick={() => setPreview(file)}>
                      {file.previewUrl ? (
                        // Private signed URLs must not go through the public image optimizer.
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={file.previewUrl} alt="" className="h-8 w-8 rounded object-cover" />
                      ) : null}
                      {file.name}
                    </button>
                  </td>
                  <td className="px-3 py-2">{file.category}</td>
                  <td className="px-3 py-2 tabular-nums">{formatBytes(file.sizeBytes)}</td>
                  <td className="px-3 py-2">{file.accountName}</td>
                  <td className="px-3 py-2">{file.status}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {preview ? <StoragePreviewModal file={preview} audience={audience} onClose={() => setPreview(null)} /> : null}
    </div>
  );
}
