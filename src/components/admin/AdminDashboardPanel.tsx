"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { createDefaultState } from "@/lib/drafts";
import { storeAdminReturnPath } from "@/lib/storage/dbClient";
import AdminBalanceBreakdownCard from "@/components/admin/AdminBalanceBreakdownCard";
import AdminClientOnboardModal from "@/components/admin/AdminClientOnboardModal";
import { formatMoney } from "@/lib/drafts";
import type { AdminDashboardActivity, AdminDashboardStats } from "@/lib/admin-dashboard";
import { activityIconName, type AdminIconName } from "@/lib/admin-icons";
import type { DataBinId } from "@/lib/storage/dataBins";
import AdminIcon from "@/components/admin/AdminIcons";
import QuoteDetailValue from "@/components/admin/QuoteDetailValue";

type AdminDashboardPanelProps = {
  stats: AdminDashboardStats;
  onClientSaved?: () => void | Promise<void>;
  onSelectBin: (binId: DataBinId) => void;
};

function MetricCard({
  label,
  value,
  detail,
  accent,
  icon,
  href,
  barValue = 0,
  barMax = 0,
}: {
  label: string;
  value: string;
  detail?: string;
  accent: "blue" | "emerald" | "amber" | "rose" | "violet" | "zinc";
  icon: AdminIconName;
  href: string;
  barValue?: number;
  barMax?: number;
}) {
  const pct =
    barMax > 0 ? Math.min(100, Math.round((barValue / barMax) * 100)) : 0;

  return (
    <Link href={href} className="admin-metric-link group">
      <article className={`admin-metric-card admin-metric-card-${accent}`}>
        <span
          className={`admin-metric-glow admin-metric-glow-${accent}`}
          aria-hidden
        />
        <div className="admin-metric-body">
          <div className="admin-metric-head">
            <p className="admin-metric-label">{label}</p>
            <span className={`admin-metric-icon admin-metric-icon-${accent}`}>
              <AdminIcon name={icon} size={14} />
            </span>
          </div>
          <p className="admin-metric-value">{value}</p>
          {detail ? <p className="admin-metric-detail">{detail}</p> : null}
        </div>
        <div className="admin-metric-bar-track" aria-hidden>
          <div
            className={`admin-metric-bar-fill admin-metric-bar-${accent}`}
            style={{ width: `${Math.max(pct, barValue > 0 ? 4 : 0)}%` }}
          />
        </div>
      </article>
    </Link>
  );
}

function QuickAction({
  icon,
  label,
  href,
  onClick,
}: {
  icon: AdminIconName;
  label: string;
  href?: string;
  onClick?: () => void;
}) {
  const content = (
    <>
      <span className="admin-dash-action-icon">
        <AdminIcon name={icon} size={16} />
      </span>
      <span className="flex-1 text-left">{label}</span>
      <AdminIcon name="chevron-right" size={14} className="text-zinc-300" />
    </>
  );

  if (onClick) {
    return (
      <button type="button" onClick={onClick} className="admin-dash-action">
        {content}
      </button>
    );
  }

  return (
    <Link href={href ?? "#"} className="admin-dash-action">
      {content}
    </Link>
  );
}

function formatActivityDate(iso: string): string {
  return new Date(iso).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

function activityStatusTextClass(
  status: NonNullable<AdminDashboardActivity["status"]>
): string {
  switch (status) {
    case "Open":
      return "text-amber-700";
    case "Closed":
      return "text-emerald-700";
    case "Overdue":
      return "text-rose-700";
    case "Quote":
      return "text-blue-700";
    case "Draft":
      return "text-zinc-500";
    default:
      return "text-zinc-600";
  }
}

const ACTIVITY_SHEET_GRID =
  "admin-sheet-grid grid grid-cols-[3.25rem_minmax(8rem,1fr)_minmax(10rem,1.4fr)_5.5rem_6.75rem_7.25rem] items-center";

type NewSubmission = {
  id: string;
  title: string;
  service: string;
  description: string;
  budget: string;
  timeline: string;
  contact: string;
  request: string;
  createdAt: string;
  name: string;
  formName: string;
  company: string;
  email: string;
  phone: string;
  website: string;
  details?: { label: string; value: string }[];
};

function parseSubmissionBrief(description: string) {
  const goals: string[] = [];
  const details: string[] = [];
  let launch = "";
  let mode: "none" | "goals" | "details" = "none";
  for (const raw of description.split(/\r?\n/)) {
    const line = raw.trim();
    if (line.startsWith("Goals:")) {
      mode = "goals";
      const goal = line.slice("Goals:".length).trim();
      if (goal) goals.push(goal);
      continue;
    }
    if (line.startsWith("Current website:")) {
      mode = "details";
      continue;
    }
    if (line.startsWith("Target launch:")) {
      mode = "details";
      launch = line.slice("Target launch:".length).trim();
      continue;
    }
    if (mode === "goals") {
      if (line) goals.push(line);
      continue;
    }
    if (line || details.length > 0) details.push(line);
  }
  return {
    goals: goals.join("\n"),
    launch,
    details: details.join("\n").trim(),
  };
}

function formatLaunchDate(value: string) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return value;
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  return date.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}

type SubmissionDraft = {
  name: string;
  company: string;
  title: string;
  service: string;
  budget: string;
  timeline: string;
  contact: string;
  email: string;
  phone: string;
  website: string;
};

function draftFrom(item: NewSubmission): SubmissionDraft {
  return {
    name: item.name,
    company: item.company,
    title: item.title,
    service: item.service,
    budget: item.budget,
    timeline: item.timeline,
    contact: item.contact,
    email: item.email,
    phone: item.phone,
    website: item.website,
  };
}

function SubmissionCard({
  item,
  pending,
  highlighted,
  sequence,
  onSave,
  onDelete,
  onDecide,
}: {
  item: NewSubmission;
  sequence: number;
  pending: boolean;
  highlighted: boolean;
  onSave: (draft: SubmissionDraft) => Promise<string | null>;
  onDelete: () => Promise<void>;
  onDecide: (decision: "accept" | "decline", memo: string) => Promise<string | null>;
}) {
  const brief = parseSubmissionBrief(item.description);
  const formDetails = item.details ?? [];
  const facts = [
    { label: "Full name", value: (item.formName || "").trim() || "—" },
    { label: "Phone", value: item.phone.trim() || "—" },
    item.request ? { label: "Request", value: item.request } : null,
    item.service ? { label: "Service", value: item.service } : null,
    item.budget ? { label: "Budget", value: item.budget } : null,
    item.timeline ? { label: "Timeline", value: item.timeline } : null,
    item.contact ? { label: "Prefers", value: item.contact } : null,
  ].filter((fact): fact is { label: string; value: string } => fact !== null);
  const contacts = [
    item.email ? { label: "Email", value: item.email } : null,
    item.phone ? { label: "Phone", value: item.phone } : null,
    item.website ? { label: "Website", value: item.website } : null,
  ].filter((fact): fact is { label: string; value: string } => fact !== null);
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<SubmissionDraft>(() => draftFrom(item));
  const [saving, setSaving] = useState(false);
  const [editError, setEditError] = useState("");

  function startEdit() {
    setDraft(draftFrom(item));
    setEditError("");
    setEditing(true);
    setOpen(true);
  }

  async function saveEdit() {
    setSaving(true);
    setEditError("");
    const message = await onSave(draft);
    setSaving(false);
    if (message) {
      setEditError(message);
      return;
    }
    setEditing(false);
  }

  async function remove() {
    const label = item.name || item.title || "this submission";
    if (!window.confirm(`Delete ${label}?`)) return;
    await onDelete();
  }

  return (
    <article
      id={`submission-${item.id}`}
      className={`overflow-hidden rounded-xl border bg-white ${
        highlighted ? "border-[#0780f7] ring-2 ring-[#0780f7]/30" : "border-zinc-200"
      }`}
    >
      <header className="flex items-start justify-between gap-4 px-4 py-4">
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen((value) => !value)}
          className="min-w-0 flex-1 text-left"
        >
          <span className="block truncate text-base font-semibold text-zinc-900">{item.name || "Website lead"}</span>
          {item.company ? <span className="block truncate text-sm text-zinc-500">{item.company}</span> : null}
          <span className="mt-2 flex min-w-0 items-center gap-2">
            <span className="grid h-5 min-w-5 shrink-0 place-items-center rounded bg-[#eef6ff] px-1 text-[11px] font-semibold text-[#0560b5]">
              {sequence}
            </span>
            <span className="truncate text-sm font-medium text-zinc-800">{item.title}</span>
          </span>
        </button>
        <span className="flex shrink-0 items-center gap-1">
          <time className="px-1 text-xs text-zinc-400" dateTime={item.createdAt}>
            {formatActivityDate(item.createdAt)}
          </time>
          <button
            type="button"
            aria-label="Edit submission"
            title="Edit"
            onClick={startEdit}
            className="inline-flex h-8 w-8 items-center justify-center rounded-md text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900"
          >
            <AdminIcon name="pencil" size={15} />
          </button>
          <button
            type="button"
            aria-label="Delete submission"
            title="Delete"
            disabled={pending}
            onClick={() => void remove()}
            className="inline-flex h-8 w-8 items-center justify-center rounded-md text-zinc-500 hover:bg-red-50 hover:text-red-600 disabled:opacity-60"
          >
            <AdminIcon name="trash" size={15} />
          </button>
          <button
            type="button"
            aria-label={open ? "Collapse submission" : "Expand submission"}
            onClick={() => setOpen((value) => !value)}
            className="inline-flex h-8 w-8 items-center justify-center rounded-md text-zinc-400 hover:bg-zinc-100"
          >
            <AdminIcon
              name="chevron-down"
              size={16}
              className={`transition-transform ${open ? "rotate-180" : ""}`}
            />
          </button>
        </span>
      </header>
      {open && editing ? (
        <form
          className="space-y-3 border-t border-zinc-100 px-4 py-4"
          onSubmit={(event) => {
            event.preventDefault();
            void saveEdit();
          }}
        >
          <div className="grid gap-3 sm:grid-cols-2">
            {(
              [
                ["name", "Name"],
                ["company", "Company"],
                ["title", "Project"],
                ["service", "Service"],
                ["budget", "Budget"],
                ["timeline", "Timeline"],
                ["contact", "Prefers"],
                ["email", "Email"],
                ["phone", "Phone"],
                ["website", "Website"],
              ] as const
            ).map(([key, label]) => (
              <label key={key} className="block text-[10px] font-semibold uppercase tracking-wide text-zinc-400">
                {label}
                <input
                  value={draft[key]}
                  onChange={(event) => setDraft((current) => ({ ...current, [key]: event.target.value }))}
                  className="mt-1 w-full rounded-md border border-zinc-200 px-3 py-2 text-sm font-medium normal-case tracking-normal text-zinc-900"
                />
              </label>
            ))}
          </div>
          {editError ? (
            <p className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700" role="alert">
              {editError}
            </p>
          ) : null}
          <div className="flex justify-end gap-2">
            <button
              type="button"
              className="rounded-md border border-zinc-200 px-3 py-2 text-xs font-semibold text-zinc-700"
              onClick={() => setEditing(false)}
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="rounded-md bg-[#0780f7] px-3 py-2 text-xs font-semibold text-white disabled:opacity-60"
            >
              {saving ? "Saving…" : "Save"}
            </button>
          </div>
        </form>
      ) : null}
      {open && !editing ? (
        <>
      {formDetails.length > 0 ? (
        <section className="border-t border-zinc-100 px-4 py-4">
          <h3 className="text-sm font-semibold text-zinc-900">Job details</h3>
          <dl className="mt-3 grid gap-x-4 gap-y-3 sm:grid-cols-2">
            {formDetails.map((detail) => (
              <div key={detail.label} className={detail.value.includes("\n") ? "sm:col-span-2" : undefined}>
                <dt className="text-[10px] font-semibold uppercase tracking-wide text-zinc-400">{detail.label}</dt>
                <dd className="mt-0.5 text-sm text-zinc-900">
                  <QuoteDetailValue label={detail.label} value={detail.value} />
                </dd>
              </div>
            ))}
          </dl>
        </section>
      ) : null}
      {formDetails.length === 0 && facts.length > 0 ? (
        <ul className="grid grid-cols-2 gap-px border-t border-zinc-100 bg-zinc-100 sm:grid-cols-4">
          {facts.map((fact) => (
            <li key={fact.label} className="bg-zinc-50 px-4 py-3">
              <p className="text-[10px] font-semibold uppercase tracking-wide text-zinc-400">{fact.label}</p>
              <p className="mt-0.5 text-sm font-medium text-zinc-900">{fact.value}</p>
            </li>
          ))}
        </ul>
      ) : null}
      {formDetails.length === 0 && contacts.length > 0 ? (
        <dl className="grid gap-3 border-t border-zinc-100 px-4 py-4 sm:grid-cols-3">
          {contacts.map((fact) => (
            <div key={fact.label} className="min-w-0">
              <dt className="text-[10px] font-semibold uppercase tracking-wide text-zinc-400">{fact.label}</dt>
              <dd className="mt-0.5 truncate text-sm text-zinc-800">{fact.value}</dd>
            </div>
          ))}
        </dl>
      ) : null}
      {formDetails.length === 0 && (brief.goals || brief.launch || brief.details) ? (
        <div className="space-y-3 border-t border-zinc-100 bg-zinc-50 p-4">
          {brief.launch ? (
            <div className="flex items-center justify-between gap-4 rounded-lg border border-blue-100 bg-white px-4 py-3">
              <p className="text-[10px] font-semibold uppercase tracking-wide text-zinc-400">Target launch</p>
              <p className="text-sm font-semibold text-zinc-900">{formatLaunchDate(brief.launch)}</p>
            </div>
          ) : null}
          {brief.goals || brief.details ? (
            <div className="grid gap-3 lg:grid-cols-2">
              {brief.goals ? (
                <section className="rounded-lg border border-zinc-200 bg-white px-4 py-3 shadow-[inset_3px_0_0_#0780f7]">
                  <h3 className="text-[10px] font-semibold uppercase tracking-wide text-[#0780f7]">Goals</h3>
                  <p className="mt-2 max-h-40 overflow-auto whitespace-pre-wrap text-sm leading-6 text-zinc-800">
                    {brief.goals}
                  </p>
                </section>
              ) : null}
              {brief.details ? (
                <section className="rounded-lg border border-zinc-200 bg-white px-4 py-3">
                  <h3 className="text-[10px] font-semibold uppercase tracking-wide text-zinc-400">Project</h3>
                  <p className="mt-2 max-h-40 overflow-auto whitespace-pre-wrap text-sm leading-6 text-zinc-700">
                    {brief.details}
                  </p>
                </section>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}
      <footer className="flex flex-wrap items-center justify-end gap-2 border-t border-zinc-100 px-4 py-3">
        <DecisionActions item={item} pending={pending} onDecide={onDecide} />
        <QuoteButton item={item} />
      </footer>
        </>
      ) : null}
    </article>
  );
}

function DecisionActions({
  item,
  pending,
  onDecide,
}: {
  item: NewSubmission;
  pending: boolean;
  onDecide: (decision: "accept" | "decline", memo: string) => Promise<string | null>;
}) {
  const [denying, setDenying] = useState(false);
  const [memo, setMemo] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function decide(decision: "accept" | "decline") {
    setBusy(true);
    setError("");
    const message = await onDecide(decision, memo.trim());
    setBusy(false);
    if (message) setError(message);
  }

  return (
    <div className="mr-auto flex min-w-0 flex-1 flex-col items-start gap-2">
      {denying ? (
        <form
          className="flex w-full flex-wrap items-center gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            void decide("decline");
          }}
        >
          <input
            value={memo}
            onChange={(event) => setMemo(event.target.value)}
            required
            placeholder="Tell the client why this was denied"
            aria-label="Denial note"
            className="min-w-[16rem] flex-1 rounded-md border border-zinc-200 px-3 py-2 text-xs text-zinc-900"
            disabled={busy || pending}
          />
          <button
            type="submit"
            disabled={busy || pending || !memo.trim()}
            className="rounded-md bg-rose-600 px-3 py-2 text-xs font-semibold text-white disabled:opacity-60"
          >
            {busy ? "Sending…" : "Send denial"}
          </button>
          <button
            type="button"
            className="rounded-md border border-zinc-200 px-3 py-2 text-xs font-semibold text-zinc-700"
            onClick={() => {
              setDenying(false);
              setError("");
            }}
            disabled={busy}
          >
            Cancel
          </button>
        </form>
      ) : (
        <span className="flex flex-wrap gap-2">
          <button
            type="button"
            disabled={busy || pending}
            className="rounded-md bg-emerald-600 px-3 py-2 text-xs font-semibold text-white disabled:opacity-60"
            onClick={() => {
              if (!window.confirm(`Approve ${item.title || "this job"}? The client will see it in their portal.`)) return;
              void decide("accept");
            }}
          >
            {busy ? "Saving…" : "Approve"}
          </button>
          <button
            type="button"
            disabled={busy || pending}
            className="rounded-md border border-rose-200 bg-white px-3 py-2 text-xs font-semibold text-rose-700 disabled:opacity-60"
            onClick={() => setDenying(true)}
          >
            Deny
          </button>
        </span>
      )}
      {error ? (
        <p className="text-xs text-rose-700" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}

function QuoteButton({ item }: { item: NewSubmission }) {
  const router = useRouter();
  return (
    <button
      type="button"
      className="rounded-md bg-[#0780f7] px-3 py-2 text-xs font-semibold text-white"
      onClick={() => {
        const state = createDefaultState("Quote");
        state.client.clientName = item.name;
        state.client.companyName = item.company;
        state.client.email = item.email;
        state.client.phone = item.phone;
        state.client.url = item.website.replace(/^https?:\/\//, "");
        state.client.projectName = item.title;
        state.services = [
          {
            id: 1,
            service: item.service || "Project",
            description: item.description.slice(0, 500),
            quantity: 1,
            unitPrice: 0,
          },
        ];
        state.deposit = 100;
        state.notes = [item.budget, item.timeline, item.contact].filter(Boolean).join(" · ");
        storeAdminReturnPath();
        sessionStorage.setItem(
          "overdrive-open-submission",
          JSON.stringify({ state, draftId: crypto.randomUUID() })
        );
        sessionStorage.setItem("overdrive-quote-opportunity", item.id);
        router.push(`/invoice?opportunity=${item.id}`);
      }}
    >
      Quote
    </button>
  );
}

type LeadHeat = { id: string; name: string; fahrenheit: number };

const OPEN_LEAD_STAGES = new Set([
  "new_lead",
  "qualification",
  "discovery",
  "quote_preparation",
  "quote_sent",
  "negotiation",
]);

function clampHeat(value: unknown) {
  const next = Math.round(Number(value));
  if (!Number.isFinite(next)) return 66;
  return Math.min(100, Math.max(32, next));
}

function heatCell(fahrenheit: number) {
  const t = (clampHeat(fahrenheit) - 32) / 68;
  const amount = t < 0.5 ? t / 0.5 : (t - 0.5) / 0.5;
  const mix = (from: number, to: number) => Math.round(from + (to - from) * amount);
  const color = t < 0.5
    ? [mix(147, 253), mix(197, 224), mix(253, 71)]
    : [mix(253, 252), mix(224, 165), mix(71, 165)];
  return `rgb(${color.join(", ")})`;
}

function weatherFor(fahrenheit: number) {
  if (fahrenheit >= 88) {
    return {
      label: "Hot",
      sky: "border-orange-700 bg-gradient-to-b from-orange-500 to-rose-600",
    };
  }
  if (fahrenheit >= 75) {
    return {
      label: "Warm",
      sky: "border-amber-600 bg-gradient-to-b from-amber-400 to-orange-500",
    };
  }
  if (fahrenheit >= 50) {
    return {
      label: "Mild",
      sky: "border-sky-600 bg-gradient-to-b from-sky-400 to-sky-600",
    };
  }
  return {
    label: "Cold",
    sky: "border-blue-800 bg-gradient-to-b from-sky-300 to-blue-700",
  };
}

function WeatherMark({ fahrenheit }: { fahrenheit: number }) {
  if (fahrenheit >= 75) {
    return (
      <svg viewBox="0 0 24 24" className="h-7 w-7" aria-hidden="true">
        <circle cx="12" cy="12" r="4" fill="#f8f959" />
        <path
          stroke="#f8f959"
          strokeWidth="1.6"
          strokeLinecap="round"
          d="M12 3.5v2.2M12 18.3v2.2M3.5 12h2.2M18.3 12h2.2M6 6l1.6 1.6M16.4 16.4 18 18M18 6l-1.6 1.6M7.6 16.4 6 18"
        />
      </svg>
    );
  }
  if (fahrenheit >= 50) {
    return (
      <svg viewBox="0 0 24 24" className="h-7 w-7" aria-hidden="true">
        <circle cx="8" cy="9" r="3" fill="#f8f959" />
        <path
          fill="white"
          d="M8 16.5h9.2a3.3 3.3 0 0 0 .4-6.6 4.6 4.6 0 0 0-8.8-1.2A3.1 3.1 0 0 0 8 16.5Z"
        />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 24 24" className="h-7 w-7" aria-hidden="true">
      <path
        fill="white"
        d="M12 3.2 13.1 7l3.8-.2-2.8 2.6 1.1 3.7L12 11.2 8.8 13.1l1.1-3.7L7.1 6.8 10.9 7 12 3.2Zm-4.2 9.2 1 .3.3 1-.3 1-1 .3-1-.3-.3-1 .3-1 1-.3Zm8.4 1.6 1 .3.3 1-.3 1-1 .3-1-.3-.3-1 .3-1 1-.3Z"
      />
    </svg>
  );
}

function LeadWeatherWidget({ leads }: { leads: LeadHeat[] }) {
  const average = leads.length
    ? Math.round(leads.reduce((sum, lead) => sum + lead.fahrenheit, 0) / leads.length)
    : 66;
  const weather = weatherFor(average);
  const cells = leads.slice(0, 12);
  return (
    <Link
      href="/admin?view=pipeline&from=dashboard"
      className={`flex w-40 shrink-0 flex-col justify-between rounded-lg border px-3 py-3 text-white shadow-[0_8px_20px_rgba(7,128,247,0.18)] ${weather.sky}`}
      aria-label={`Lead sentiment ${average} degrees Fahrenheit, ${weather.label}`}
    >
      <span className="text-[10px] font-semibold uppercase tracking-[0.14em] text-white/80">
        Lead weather
      </span>
      <span className="flex items-center justify-between gap-2">
        <span className="text-3xl font-bold tabular-nums leading-none">{average}°</span>
        <WeatherMark fahrenheit={average} />
      </span>
      <span className="flex items-end justify-between gap-2">
        <span className="text-[11px] font-semibold">{weather.label}</span>
        <span className="flex max-w-[5.5rem] flex-wrap justify-end gap-0.5" aria-hidden="true">
          {cells.length === 0 ? (
            <span className="h-2 w-2 rounded-[2px] bg-white/40" />
          ) : (
            cells.map((lead) => (
              <span
                key={lead.id}
                title={`${lead.name} ${lead.fahrenheit}°F`}
                className="h-2 w-2 rounded-[2px]"
                style={{ backgroundColor: heatCell(lead.fahrenheit) }}
              />
            ))
          )}
        </span>
      </span>
    </Link>
  );
}

function NewSubmissionTab({
  submissions,
  heats,
  open,
  focusId,
  addingId,
  error,
  onToggle,
  onSave,
  onDelete,
  onDecide,
}: {
  submissions: NewSubmission[];
  heats: LeadHeat[];
  open: boolean;
  focusId: string | null;
  addingId: string | null;
  error: string;
  onToggle: () => void;
  onSave: (id: string, draft: SubmissionDraft) => Promise<string | null>;
  onDelete: (id: string) => Promise<void>;
  onDecide: (id: string, decision: "accept" | "decline", memo: string) => Promise<string | null>;
}) {
  const count = submissions.length;
  return (
    <div className="sm:col-span-3">
      <div className="flex items-stretch gap-3">
      <LeadWeatherWidget leads={heats} />
      <button
        type="button"
        aria-expanded={open}
        onClick={onToggle}
        className="flex min-w-0 flex-1 items-center justify-between gap-4 rounded-lg border border-[#0569c9] bg-[#0780f7] px-4 py-4 text-left text-white shadow-[0_8px_20px_rgba(7,128,247,0.28)]"
      >
        <span>
          <span className="text-xs font-semibold uppercase tracking-[0.14em] text-[#f8f959]">
            New submission
          </span>
          <span className="mt-1 block text-lg font-semibold">
            {count === 0
              ? "No website project requests waiting"
              : count === 1
                ? "1 start-a-project request"
                : `${count} start-a-project requests`}
          </span>
          <span className="mt-1 block text-xs text-blue-100">
            Quotes from the live website. Open one in the invoice editor to send a quote.
          </span>
        </span>
        <span className="grid h-12 min-w-12 place-items-center rounded-full bg-[#f8f959] px-3 text-lg font-bold text-[#151f24]">
          {count}
        </span>
      </button>
      </div>
      {open ? (
        <div className="mt-3 space-y-3">
          {error ? (
            <p className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700" role="alert">
              {error}
            </p>
          ) : null}
          {count === 0 ? (
            <p className="rounded-lg border border-dashed border-blue-200 bg-blue-50 px-4 py-6 text-sm text-blue-900">
              New Start a Project quotes will show up here.
            </p>
          ) : (
            submissions.map((item, index) => (
              <SubmissionCard
                key={item.id}
                item={item}
                sequence={index + 1}
                pending={addingId === item.id}
                highlighted={item.id === focusId}
                onSave={(draft) => onSave(item.id, draft)}
                onDelete={() => onDelete(item.id)}
                onDecide={(decision, memo) => onDecide(item.id, decision, memo)}
              />
            ))
          )}
        </div>
      ) : null}
    </div>
  );
}

export default function AdminDashboardPanel({
  stats,
  onClientSaved,
  onSelectBin,
}: AdminDashboardPanelProps) {
  const jobTotal =
    stats.jobOpenCount + stats.jobFinishedCount + stats.productionJobs;
  const [clientModalOpen, setClientModalOpen] = useState(false);
  const searchParams = useSearchParams();
  const requestedId = searchParams.get("submission");
  const [submissions, setSubmissions] = useState<NewSubmission[] | null>(null);
  const [heats, setHeats] = useState<LeadHeat[]>([]);
  const [panel, setPanel] = useState({ request: requestedId ?? "", open: Boolean(requestedId) });
  const [addingId, setAddingId] = useState<string | null>(null);
  const [submissionError, setSubmissionError] = useState("");
  const submissionPanelRef = useRef<HTMLDivElement>(null);
  if (panel.request !== (requestedId ?? "")) {
    setPanel({ request: requestedId ?? "", open: Boolean(requestedId) });
  }
  const submissionsOpen = panel.open;

  useEffect(() => {
    let cancelled = false;
    Promise.all([
      fetch("/api/crm/overview").then((response) => (response.ok ? response.json() : null)),
      fetch("/api/crm/opportunities").then((response) => (response.ok ? response.json() : null)),
    ])
      .then(([overview, pipeline]) => {
        if (cancelled) return;
        if (overview) setSubmissions(overview.newSubmissions ?? []);
        const rows = Array.isArray(pipeline?.opportunities) ? pipeline.opportunities : [];
        setHeats(
          rows.flatMap((row: { id?: unknown; title?: unknown; stage?: unknown; archived_at?: unknown; intake?: { temperatureF?: unknown }; clients?: { display_name?: unknown } | null }) => {
            if (row.archived_at || !OPEN_LEAD_STAGES.has(String(row.stage ?? ""))) return [];
            const name = String(row.clients?.display_name || row.title || "Lead").trim() || "Lead";
            return [{ id: String(row.id ?? name), name, fahrenheit: clampHeat(row.intake?.temperatureF) }];
          })
        );
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    function onOpen(event: Event) {
      const id = (event as CustomEvent<string>).detail;
      if (typeof id !== "string" || !id) return;
      setPanel({ request: id, open: true });
    }
    window.addEventListener("admin-open-submission", onOpen);
    return () => window.removeEventListener("admin-open-submission", onOpen);
  }, []);

  useEffect(() => {
    if (!requestedId || !submissionsOpen || !submissions) return;
    const target = document.getElementById(`submission-${requestedId}`) ?? submissionPanelRef.current;
    target?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [requestedId, submissionsOpen, submissions]);

  return (
    <div className="space-y-6 p-6">
      <AdminClientOnboardModal
        open={clientModalOpen}
        onClose={() => setClientModalOpen(false)}
        onSaved={onClientSaved ?? (() => undefined)}
      />
      <section className="admin-dash-hero">
        <div className="relative z-[1] flex flex-col gap-5 lg:flex-row lg:items-end lg:justify-between lg:gap-6">
          <div className="min-w-0 lg:max-w-[46%]">
            <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-blue-100/80">
              Overview
            </p>
            <h2 className="mt-1 text-2xl font-bold tracking-tight text-white">
              Business at a glance
            </h2>
            <p className="mt-2 text-sm text-blue-100/80">
              Live snapshot from your quotes, invoices, clients, and outstanding
              balances.
            </p>
          </div>
          <div className="admin-dash-hero-stats">
            <div className="admin-dash-hero-stat">
              <p className="admin-dash-hero-stat-label">Outstanding</p>
              <p className="admin-dash-hero-stat-value">
                {formatMoney(stats.outstandingBalance)}
              </p>
            </div>
            <div className="admin-dash-hero-stat">
              <p className="admin-dash-hero-stat-label">Quote pipeline</p>
              <p className="admin-dash-hero-stat-value">
                {formatMoney(stats.quotePipeline)}
              </p>
            </div>
          </div>
        </div>
      </section>

      {submissions ? (
        <section ref={submissionPanelRef} className="grid gap-3 sm:grid-cols-3">
          <NewSubmissionTab
            submissions={submissions}
            heats={heats}
            open={submissionsOpen}
            focusId={requestedId}
            addingId={addingId}
            error={submissionError}
            onToggle={() => setPanel((current) => ({ ...current, open: !current.open }))}
            onSave={async (id, draft) => {
              try {
                const response = await fetch(`/api/crm/opportunities/${id}`, {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({ action: "update", ...draft }),
                });
                const body = (await response.json().catch(() => null)) as { error?: string } | null;
                if (!response.ok) return body?.error || "Could not save this submission.";
                setSubmissions((current) =>
                  current
                    ? current.map((item) => (item.id === id ? { ...item, ...draft } : item))
                    : current
                );
                return null;
              } catch {
                return "Could not save this submission.";
              }
            }}
            onDelete={async (id) => {
              setSubmissionError("");
              setAddingId(id);
              try {
                const response = await fetch(`/api/crm/opportunities/${id}`, {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({
                    action: "archive",
                    reason: "Removed from new submissions",
                  }),
                });
                const body = (await response.json().catch(() => null)) as { error?: string } | null;
                if (!response.ok) {
                  setSubmissionError(body?.error || "Could not delete this submission.");
                  return;
                }
                setSubmissions((current) => (current ? current.filter((item) => item.id !== id) : current));
              } catch {
                setSubmissionError("Could not delete this submission.");
              } finally {
                setAddingId(null);
              }
            }}
            onDecide={async (id, decision, memo) => {
              setSubmissionError("");
              setAddingId(id);
              try {
                const response = await fetch(`/api/crm/opportunities/${id}`, {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({ action: "decide", decision, memo }),
                });
                const body = (await response.json().catch(() => null)) as { error?: string } | null;
                if (!response.ok) return body?.error || "Could not update this submission.";
                setSubmissions((current) => (current ? current.filter((item) => item.id !== id) : current));
                if (decision === "accept") await onClientSaved?.();
                return null;
              } catch {
                return "Could not update this submission.";
              } finally {
                setAddingId(null);
              }
            }}
          />
        </section>
      ) : null}

      <section className="admin-metric-grid">
        <MetricCard
          accent="amber"
          icon="folder-open"
          label="Open"
          value={formatMoney(stats.jobOpenTotal)}
          detail={`${stats.jobOpenCount} ${stats.jobOpenCount === 1 ? "job" : "jobs"}`}
          href="/admin?view=pipeline&from=dashboard"
          barValue={stats.jobOpenCount}
          barMax={Math.max(jobTotal, 1)}
        />
        <MetricCard
          accent="emerald"
          icon="check-circle"
          label="Closed"
          value={formatMoney(stats.jobFinishedTotal)}
          detail={`${stats.jobFinishedCount} finished`}
          href="/admin?view=projects&from=dashboard"
          barValue={stats.jobFinishedCount}
          barMax={Math.max(jobTotal, 1)}
        />
        <MetricCard
          accent="rose"
          icon="clock"
          label="Overdue"
          value={formatMoney(stats.overdueBalance)}
          detail={`${stats.overdueInvoices} ${stats.overdueInvoices === 1 ? "invoice" : "invoices"}`}
          href="/admin?view=documents&from=dashboard"
          barValue={stats.overdueInvoices}
          barMax={Math.max(stats.openInvoices, 1)}
        />
        <MetricCard
          accent="blue"
          icon="quotes"
          label="Quotes"
          value={formatMoney(stats.quotePipeline)}
          detail={`${stats.totalQuotes} ${stats.totalQuotes === 1 ? "quote" : "quotes"}`}
          href="/admin?view=quotes&from=dashboard"
          barValue={stats.totalQuotes}
          barMax={Math.max(stats.totalQuotes, stats.totalInvoices, 1)}
        />
        <MetricCard
          accent="violet"
          icon="credit-card"
          label="Deposits"
          value={formatMoney(stats.collectedDeposits)}
          detail={`${stats.depositCount} ${stats.depositCount === 1 ? "payment" : "payments"}`}
          href="/admin?view=wallet&from=dashboard"
          barValue={stats.depositCount}
          barMax={Math.max(stats.depositCount, 1)}
        />
        <MetricCard
          accent="zinc"
          icon="folder-open"
          label="Production"
          value={formatMoney(stats.productionTotal)}
          detail={`${stats.productionJobs} in production`}
          href="/admin?view=projects&from=dashboard"
          barValue={stats.productionJobs}
          barMax={Math.max(stats.productionJobs, 1)}
        />
      </section>

      <section className="grid gap-6 lg:grid-cols-[1.1fr_0.9fr]">
        <AdminBalanceBreakdownCard
          title="Dashboard balances"
          subtitle={`Won, production, and finished jobs (${jobTotal || "none"} tracked)`}
          centerLabel="Jobs"
          open={stats.jobOpenCount}
          closed={stats.jobFinishedCount}
          overdue={0}
          production={stats.productionJobs}
          amounts={{
            open: stats.jobOpenTotal,
            closed: stats.jobFinishedTotal,
            overdue: 0,
            production: stats.productionTotal,
          }}
          footerLabel="Total job pipeline"
          footerAmount={stats.jobOpenTotal + stats.productionTotal + stats.jobFinishedTotal}
        />

        <article className="rounded-xl border border-zinc-200 bg-white p-5 shadow-sm">
          <h3 className="text-sm font-semibold text-zinc-900">Quick actions</h3>
          <p className="mt-1 text-xs text-zinc-500">Jump into common workflows</p>
          <div className="mt-4 grid gap-2">
            <QuickAction
              href="/invoice"
              icon="pencil"
              label="New quote or invoice"
            />
            <QuickAction
              icon="user-plus"
              label="Add new client"
              onClick={() => setClientModalOpen(true)}
            />
            <QuickAction
              icon="lineItems"
              label="Add line item"
              onClick={() => onSelectBin("lineItems")}
            />
            <QuickAction
              icon="labor"
              label="Add Systems cost"
              onClick={() => onSelectBin("labor")}
            />
          </div>
        </article>
      </section>

      <section className="rounded-xl border border-zinc-200 bg-white shadow-sm">
        <div className="border-b border-zinc-100 px-5 py-4">
          <h3 className="text-sm font-semibold text-zinc-900">Recent activity</h3>
          <p className="mt-0.5 text-xs text-zinc-500">
            Latest updates across clients, quotes, and invoices
          </p>
        </div>
        {stats.recentActivity.length === 0 ? (
          <p className="px-5 py-10 text-center text-sm text-zinc-500">
            No activity yet — create a quote or invoice to get started.
          </p>
        ) : (
          <div className="admin-sheet">
            <div className={`${ACTIVITY_SHEET_GRID} admin-sheet-head`}>
              <div className="admin-sheet-cell admin-sheet-cell-head" aria-hidden />
              <div className="admin-sheet-cell admin-sheet-cell-head">Record</div>
              <div className="admin-sheet-cell admin-sheet-cell-head">Details</div>
              <div className="admin-sheet-cell admin-sheet-cell-head">Status</div>
              <div className="admin-sheet-cell admin-sheet-cell-head text-right">
                Amount
              </div>
              <div className="admin-sheet-cell admin-sheet-cell-head text-right">
                Updated
              </div>
            </div>
            {stats.recentActivity.map((item) => (
              <div key={item.id} className={`${ACTIVITY_SHEET_GRID} admin-sheet-row`}>
                <div
                  className="admin-sheet-cell flex items-center justify-center"
                  title={item.type}
                >
                  <span className="admin-sheet-type-icon">
                    <AdminIcon name={activityIconName(item.type)} size={14} />
                  </span>
                </div>
                <div className="admin-sheet-cell truncate font-medium text-zinc-900">
                  {item.label}
                </div>
                <div className="admin-sheet-cell truncate text-zinc-600">
                  {item.metaLine}
                </div>
                <div
                  className={`admin-sheet-cell truncate text-xs font-medium uppercase tracking-wide ${
                    item.status
                      ? activityStatusTextClass(item.status)
                      : "text-zinc-400"
                  }`}
                >
                  {item.status ?? "—"}
                </div>
                <div className="admin-sheet-cell text-right tabular-nums">
                  {item.amount !== null ? (
                    <>
                      <span className="font-medium text-zinc-900">
                        {formatMoney(item.amount)}
                      </span>
                      {item.amountLabel ? (
                        <span className="mt-0.5 block text-[10px] font-normal normal-case tracking-normal text-zinc-400">
                          {item.amountLabel}
                        </span>
                      ) : null}
                    </>
                  ) : (
                    <span className="text-zinc-300">—</span>
                  )}
                </div>
                <div className="admin-sheet-cell text-right text-xs tabular-nums text-zinc-500">
                  {formatActivityDate(item.date)}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
