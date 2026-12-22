"use client";

import { useCallback, useState } from "react";
import {
  MESSAGE_DEPARTMENTS,
  Feedback,
  FilterPills,
  StatusBadge,
  api,
  sitePath,
  titleCase,
  useAction,
  useInterval,
  useRemote,
  when,
  type Message,
} from "./shared";

function MessageRow({ siteId, message, onChanged }: { siteId: string; message: Message; onChanged: () => void }) {
  const [open, setOpen] = useState(false);
  const { busy, error, run } = useAction(onChanged);
  const setStatus = (status: Message["status"]) =>
    run(() => api(sitePath(siteId, `messages/${encodeURIComponent(message.id)}`), { method: "PATCH", body: { status } }).then(() => undefined));
  const extra = Object.entries(message.payload ?? {}).filter(([, v]) => v !== null && v !== "" && v !== undefined);

  return (
    <li className={message.status === "new" ? "bg-white" : "bg-zinc-50/60"}>
      <div className="flex flex-wrap items-center gap-3 px-3 py-2.5">
        <button
          type="button"
          className="min-w-0 flex-1 text-left"
          aria-expanded={open}
          onClick={() => {
            setOpen((v) => !v);
            if (!open && message.status === "new") void setStatus("read");
          }}
        >
          <p className={`truncate text-sm ${message.status === "new" ? "font-bold text-zinc-900" : "font-medium text-zinc-700"}`}>
            {message.fullName || message.email}
            <span className="ml-2 text-xs font-normal text-zinc-500">{when(message.createdAt)}</span>
          </p>
          <p className="truncate text-xs text-zinc-500">{message.message || "(no message text)"}</p>
        </button>
        <StatusBadge tone="sky">{titleCase(message.department)}</StatusBadge>
        {message.status === "new" ? <StatusBadge tone="amber">New</StatusBadge> : null}
        {message.status === "archived" ? (
          <button type="button" className="btn-outline px-2 py-1 text-xs" disabled={busy} onClick={() => void setStatus("read")}>
            Unarchive
          </button>
        ) : (
          <button type="button" className="btn-outline px-2 py-1 text-xs" disabled={busy} onClick={() => void setStatus("archived")}>
            Archive
          </button>
        )}
      </div>
      {error ? <p className="px-3 pb-2 text-xs text-rose-700">{error}</p> : null}
      {open ? (
        <div className="space-y-2 border-t border-zinc-100 bg-zinc-50 px-4 py-3 text-sm text-zinc-800">
          <p className="whitespace-pre-wrap">{message.message || "(no message text)"}</p>
          {extra.length ? (
            <dl className="grid grid-cols-[max-content_1fr] gap-x-3 gap-y-0.5 text-xs">
              {extra.map(([key, value]) => (
                <div key={key} className="contents">
                  <dt className="text-zinc-500">{titleCase(key)}</dt>
                  <dd>{typeof value === "object" ? JSON.stringify(value) : String(value)}</dd>
                </div>
              ))}
            </dl>
          ) : null}
          <div className="flex flex-wrap gap-2 text-xs">
            <a className="btn text-xs" href={`mailto:${message.email}?subject=${encodeURIComponent("Re: your message")}`}>
              Reply by email
            </a>
            {message.phone ? (
              <a className="btn-outline text-xs" href={`tel:${message.phone}`}>
                Call {message.phone}
              </a>
            ) : null}
            {message.status !== "new" ? (
              <button type="button" className="btn-outline text-xs" disabled={busy} onClick={() => void setStatus("new")}>
                Mark unread
              </button>
            ) : null}
          </div>
        </div>
      ) : null}
    </li>
  );
}

export default function MessagesTab({ siteId }: { siteId: string }) {
  const [reload, setReload] = useState(0);
  const refresh = useCallback(() => setReload((n) => n + 1), []);
  const [status, setStatus] = useState<"inbox" | "new" | "archived">("inbox");
  const [department, setDepartment] = useState<"" | Message["department"]>("");
  const { data, error, loading } = useRemote<{ messages: Message[] }>(sitePath(siteId, "messages?limit=300"), reload);
  useInterval(refresh, 60_000);

  const all = data?.messages ?? [];
  const visible = all.filter(
    (m) =>
      (!department || m.department === department) &&
      (status === "inbox" ? m.status !== "archived" : m.status === status),
  );
  const newCount = all.filter((m) => m.status === "new").length;
  const departments = MESSAGE_DEPARTMENTS.filter((d) => all.some((m) => m.department === d));

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <FilterPills
          ariaLabel="Message status"
          value={status}
          onChange={setStatus}
          options={[
            ["inbox", "Inbox"],
            ["new", `Unread (${newCount})`],
            ["archived", "Archived"],
          ]}
        />
        {departments.length > 1 ? (
          <select
            className="rounded-md border border-zinc-200 px-2 py-1 text-xs"
            value={department}
            onChange={(e) => setDepartment(e.target.value as typeof department)}
            aria-label="Form"
          >
            <option value="">All forms</option>
            {departments.map((d) => (
              <option key={d} value={d}>
                {titleCase(d)}
              </option>
            ))}
          </select>
        ) : null}
      </div>
      <Feedback error={error} />
      {loading && !data ? <p className="text-sm text-zinc-500">Loading messages…</p> : null}
      {data && !visible.length ? <div className="rounded-xl bg-zinc-50 px-4 py-8 text-center text-sm text-zinc-500">No messages here.</div> : null}
      {visible.length ? (
        <ul className="divide-y divide-zinc-100 overflow-hidden rounded-xl ring-1 ring-zinc-200">
          {visible.map((message) => (
            <MessageRow key={message.id} siteId={siteId} message={message} onChanged={refresh} />
          ))}
        </ul>
      ) : null}
    </div>
  );
}
