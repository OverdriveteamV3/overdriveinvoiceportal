"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import AdminIcon from "@/components/admin/AdminIcons";
import { type CrmView } from "@/components/admin/admin-nav";
import AdminSupportPanel from "@/components/admin/AdminSupportPanel";
import PipelineBoard from "@/components/admin/PipelineBoard";
import { formatCents } from "@/lib/crm/money";
import { PRODUCTION_JOB_TASKS } from "@/lib/crm/pipeline-tasks";
import {
  OPEN_PROJECT_ARCHIVE_EVENT,
  projectStageLabel,
  projectWorklistBucket,
  type ProjectWorklistBucket,
} from "@/lib/crm/project-worklist";
import { JOB_PROGRESS_STEPS, jobProgressIndex } from "@/lib/crm/portal-decisions";
import { revisionMeter } from "@/lib/crm/revisions";
import {
  PROJECT_STAGE_LABELS,
  onboardingPercent,
  type ProjectStage,
  type SalesStage,
} from "@/lib/crm/stages";
type Opportunity = {
  id: string;
  title: string;
  stage: SalesStage;
  source: string;
  estimated_value_cents: number;
  currency: string;
  next_action: string;
  follow_up_on: string | null;
  owner_profile_id: string;
  archived_at: string | null;
  lifecycle?: string;
  intake?: Record<string, unknown> | null;
  service_interest: string;
  budget_range?: string;
  desired_timeline?: string;
  preferred_contact?: string;
  campaign?: string;
  description?: string;
  created_at: string;
  updated_at: string;
  clients?: {
    display_name?: string;
    company_name?: string;
    email?: string;
    phone?: string;
    website?: string;
  } | null;
};

async function readJson(response: Response) {
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error || "Request failed.");
  return body;
}

export default function AdminCrmPanel({ view }: { view: CrmView }) {
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [opportunities, setOpportunities] = useState<Opportunity[]>([]);
  const [projects, setProjects] = useState<Array<Record<string, unknown>>>([]);
  const [invoices, setInvoices] = useState<Array<Record<string, unknown>>>([]);
  const [tasks, setTasks] = useState<Array<Record<string, unknown>>>([]);
  const [money, setMoney] = useState<{
    outstandingCents: number;
    quotePipelineCents: number;
    collectedCents: number;
    quoteCount: number;
    openInvoiceCount: number;
  } | null>(null);
  const load = useCallback(async (quiet = false) => {
    if (!quiet) {
      setLoading(true);
      setError(null);
    }
    try {
      if (view === "pipeline") {
        const opportunityBody = await readJson(
          await fetch("/api/crm/opportunities?scope=pipeline", { cache: "no-store" })
        );
        setOpportunities(opportunityBody.opportunities ?? []);
      } else if (view === "projects") {
        const projectBody = await readJson(await fetch("/api/crm/projects"));
        setProjects(projectBody.projects ?? []);
      } else if (view === "wallet") {
        const [invoiceBody, overviewBody] = await Promise.all([
          readJson(await fetch("/api/crm/invoices")),
          readJson(await fetch("/api/crm/overview")),
        ]);
        setInvoices(invoiceBody.invoices ?? []);
        setMoney({
          outstandingCents: Number(overviewBody.outstandingCents ?? 0),
          quotePipelineCents: Number(overviewBody.openPipelineCents ?? 0),
          collectedCents: Number(overviewBody.netCollectedCents ?? 0),
          quoteCount: Number(overviewBody.quoteCount ?? 0),
          openInvoiceCount: Number(overviewBody.openInvoiceCount ?? 0),
        });
      } else if (view === "tasks") {
        setTasks((await readJson(await fetch("/api/crm/tasks"))).tasks ?? []);
      }
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "Could not load this view.");
    } finally {
      if (!quiet) setLoading(false);
    }
  }, [view]);

  useEffect(() => {
    if (view === "messages") return;
    void load();
  }, [load, view]);

  if (view === "messages") return <AdminSupportPanel />;

  async function post(url: string, body: unknown) {
    setError(null);
    try {
      await readJson(
        await fetch(url, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        })
      );
      void load(true).catch(() => undefined);
      return true;
    } catch (postError) {
      setError(postError instanceof Error ? postError.message : "Request failed.");
      return false;
    }
  }

  return (
    <div className="space-y-4 p-6">
      {error ? (
        <p className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700" role="alert">
          {error}
        </p>
      ) : null}
      {loading ? <p className="text-sm text-zinc-500">Loading…</p> : null}

      {!loading && view === "pipeline" ? (
        <PipelineBoard
          opportunities={opportunities}
          onCreate={async (body) => {
            setError(null);
            try {
              const response = await fetch("/api/crm/opportunities", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(body),
              });
              const data = await response.json().catch(() => ({}));
              if (!response.ok) throw new Error(typeof data.error === "string" ? data.error : "Request failed.");
              const opportunityId = String(data.opportunityId ?? "");
              if (!opportunityId) throw new Error("Lead was not created.");
              await load(true);
              return { opportunityId };
            } catch (postError) {
              setError(postError instanceof Error ? postError.message : "Request failed.");
              return null;
            }
          }}
          onStage={(id, stage) => post(`/api/crm/opportunities/${id}`, { action: "stage", stage })}
          onSave={(id, draft) =>
            post(`/api/crm/opportunities/${id}`, { action: "update", ...draft })
          }
          onDelete={(id) =>
            post(`/api/crm/opportunities/${id}`, {
              action: "archive",
              reason: "Removed from pipeline",
            })
          }
          onNote={(id, note) => post(`/api/crm/opportunities/${id}`, { action: "pipeline", note })}
          onStartProduction={async (id, options) => {
            const ok = await post(`/api/crm/opportunities/${id}`, {
              action: "startProduction",
              skipClientEmail: options?.skipClientEmail,
            });
            if (ok) {
              setOpportunities((rows) => rows.filter((row) => row.id !== id));
            }
            return ok;
          }}
        />
      ) : null}

      {!loading && view === "projects" ? (
        <ProjectList
          projects={projects}
          onStage={(id, stage) => post(`/api/crm/projects/${id}`, { action: "stage", stage })}
          onProductionChecks={(projectId, checks) =>
            post(`/api/crm/projects/${projectId}`, { action: "productionChecks", checks })
          }
          onOnboarding={(id, itemId, state) =>
            post(`/api/crm/projects/${id}`, { action: "onboarding", itemId, state })
          }
          onNote={(id, itemId, notes) =>
            post(`/api/crm/projects/${id}`, { action: "onboarding-note", itemId, notes })
          }
          onRevision={(projectId, title) => post("/api/crm/revisions", { projectId, title, body: title })}
          onAcceptRevision={(id) => post(`/api/crm/revisions/${id}`, { action: "accept" })}
          onEdit={(projectId, draft) =>
            post(`/api/crm/projects/${projectId}`, {
              action: "update",
              name: draft.name,
              nextAction: draft.nextAction,
            })
          }
          onDelete={(projectId) => post(`/api/crm/projects/${projectId}`, { action: "delete" })}
          onInvoiceUpdate={(body) => post("/api/crm/invoices", { action: "update", ...body })}
          onInvoiceIssue={(invoiceId) => post("/api/crm/invoices", { action: "issue", invoiceId })}
          onManualPayment={(body) => post("/api/crm/payments/manual", body)}
        />
      ) : null}

      {!loading && view === "wallet" ? (
        <WalletBoard
          money={money}
          invoices={invoices}
          onIssue={(invoiceId) => post("/api/crm/invoices", { action: "issue", invoiceId })}
          onManual={(body) => post("/api/crm/payments/manual", body)}
          onUpdate={(body) => post("/api/crm/invoices", { action: "update", ...body })}
          onDelete={(invoiceId) => post("/api/crm/invoices", { action: "delete", invoiceId })}
        />
      ) : null}

      {!loading && view === "tasks" ? (
        <TaskList
          tasks={tasks}
          onCreate={(body, dueOn) => post("/api/crm/tasks", { action: "create", body, dueOn })}
          onUpdate={(id, body, dueOn) => post("/api/crm/tasks", { action: "update", id, body, dueOn })}
          onDelete={(id) => post("/api/crm/tasks", { action: "delete", id })}
          onDone={(id, done) => post("/api/crm/tasks", { action: "complete", id, done })}
        />
      ) : null}

    </div>
  );
}

type OnboardingItem = { id: string; label: string; required: boolean; state: string; notes?: string };

function NoteIcon() {
  return (
    <svg viewBox="0 0 24 24" className="h-5 w-5 shrink-0" aria-hidden="true">
      <path fill="#F6C945" d="M5 2.5h9.2L20 8.2V20a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 20V4A1.5 1.5 0 0 1 5.5 2.5H5z" />
      <path fill="#E2AD1E" d="M14.2 2.6 19.8 8.2H14.2z" />
      <path fill="#FFF8DC" d="M7.2 11.4h8.1v1.15H7.2zm0 2.5h8.1v1.15H7.2zm0 2.5h5.2v1.15H7.2z" />
    </svg>
  );
}
type RevisionRound = { id: string; title: string; state: string; kind: string };
type ProjectClient = {
  display_name?: string;
  company_name?: string;
  email?: string;
  phone?: string;
  website?: string;
};

function clientInitials(name: string) {
  const letters = name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? "")
    .join("");
  return letters || "C";
}

const NOTE_PAGE_BREAK = "\f";

function splitNotePages(notes: string): string[] {
  if (!notes) return [""];
  const pages = notes.split(NOTE_PAGE_BREAK);
  return pages.length > 0 ? pages : [""];
}

function joinNotePages(pages: string[]): string {
  const kept = [...pages];
  while (kept.length > 1 && kept[kept.length - 1].trim() === "") kept.pop();
  if (kept.length <= 1) return kept[0] ?? "";
  return kept.join(NOTE_PAGE_BREAK);
}

function TaskCheck({
  checked,
  label,
  detail,
  onToggle,
  noteLabel,
  onNote,
  hasNotes,
  disabled = false,
  trailing,
}: {
  checked: boolean;
  label: string;
  detail?: string;
  onToggle: () => void;
  noteLabel?: string;
  onNote?: () => void;
  hasNotes?: boolean;
  disabled?: boolean;
  trailing?: ReactNode;
}) {
  return (
    <li className="flex items-center gap-3 px-4 py-2">
      <button
        type="button"
        role="checkbox"
        aria-checked={checked}
        aria-label={checked ? `Mark ${label} open` : `Mark ${label} done`}
        disabled={disabled}
        onClick={onToggle}
        className={`grid h-5 w-5 shrink-0 place-items-center rounded border disabled:cursor-default ${
          checked ? "border-zinc-900 bg-zinc-900 text-white" : "border-zinc-300 bg-white text-zinc-300 hover:border-zinc-500"
        }`}
      >
        <svg viewBox="0 0 24 24" className="h-3.5 w-3.5" aria-hidden="true">
          <path d="M5 12.5 9.2 17 19 7" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>
      <button type="button" className="min-w-0 flex-1 text-left disabled:cursor-default" disabled={disabled} onClick={onToggle}>
        <span className={`block truncate text-sm ${checked ? "text-zinc-400 line-through" : "font-medium text-zinc-900"}`}>{label}</span>
        {detail ? <span className="block truncate text-[11px] text-zinc-500">{detail}</span> : null}
      </button>
      {onNote ? (
        <button
          type="button"
          className="shrink-0 rounded-md p-1 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700"
          aria-label={noteLabel}
          onClick={onNote}
        >
          {hasNotes ? <NoteIcon /> : <span className="text-[11px] font-medium">Note</span>}
        </button>
      ) : null}
      {trailing}
    </li>
  );
}

function ProjectCard({
  project,
  onStage,
  onProductionChecks,
  onEdit,
  onDelete,
  onOpenHistory,
}: {
  project: Record<string, unknown>;
  onStage: (id: string, stage: string) => void;
  onProductionChecks: (projectId: string, checks: string[]) => Promise<boolean>;
  onEdit: (id: string, draft: { name: string; nextAction: string }) => Promise<boolean>;
  onDelete: (id: string) => Promise<boolean>;
  onOpenHistory: (projectId: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState(false);
  const [nameDraft, setNameDraft] = useState("");
  const [nextActionDraft, setNextActionDraft] = useState("");
  const [saving, setSaving] = useState(false);
  const [editError, setEditError] = useState("");
  const id = String(project.id);
  const stage = String(project.stage) as ProjectStage;
  const stageLabel = PROJECT_STAGE_LABELS[stage] ?? String(project.stage);
  const nextAction = String(project.next_action ?? "").trim();
  const client = project.clients as ProjectClient | null;
  const companyName = client?.company_name?.trim() ?? "";
  const personName = client?.display_name?.trim() ?? "";
  const clientName = companyName || personName || "Client";
  const projectName = String(project.name);
  const storedProductionChecks = Array.isArray(project.production_checks)
    ? project.production_checks.map(String)
    : [];
  const productionDoneSet = new Set(storedProductionChecks);
  const productionDone = productionDoneSet.size;
  const productionTotal = PRODUCTION_JOB_TASKS.length;
  const productionPercent =
    productionTotal > 0 ? Math.round((productionDone / productionTotal) * 100) : 0;
  const productionStepsLeft = productionTotal - productionDone;

  async function toggleProductionTask(taskId: string, checked: boolean) {
    const current = new Set(storedProductionChecks);
    if (checked) current.delete(taskId);
    else current.add(taskId);
    const next = [...current];
    await onProductionChecks(id, next);
  }

  function startEdit() {
    setNameDraft(projectName);
    setNextActionDraft(String(project.next_action ?? ""));
    setEditError("");
    setEditing(true);
    setOpen(true);
  }

  async function saveEdit() {
    setSaving(true);
    setEditError("");
    const ok = await onEdit(id, {
      name: nameDraft.trim(),
      nextAction: nextActionDraft.trim(),
    });
    setSaving(false);
    if (!ok) {
      setEditError("Could not save project details.");
      return;
    }
    setEditing(false);
  }

  async function removeProject() {
    const label = `${clientName} — ${projectName}`;
    if (!window.confirm(`Delete project ${label}? This cannot be undone.`)) return;
    await onDelete(id);
  }

  return (
    <article className="overflow-hidden rounded-2xl border border-zinc-200 bg-white">
      <header className="flex items-center gap-1 px-2 py-2">
        <button
          type="button"
          className="flex min-w-0 flex-1 items-center gap-3 rounded-lg px-2 py-1 text-left hover:bg-zinc-50"
          aria-expanded={open}
          onClick={() => setOpen((value) => !value)}
        >
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-zinc-900 text-xs font-semibold text-white" aria-hidden>
            {clientInitials(clientName)}
          </div>
          <div className="min-w-0 flex-1">
            <h3 className="truncate text-sm font-semibold text-zinc-900">{clientName}</h3>
            <p className="truncate text-xs text-zinc-500">{projectName}</p>
          </div>
          <div className="shrink-0 text-right">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-zinc-500">{stageLabel}</p>
            <p className="text-xs tabular-nums text-zinc-700">
              {productionStepsLeft === 0 ? "Production complete" : `${productionStepsLeft} step${productionStepsLeft === 1 ? "" : "s"} left`}
            </p>
          </div>
          <AdminIcon
            name="chevron-down"
            size={16}
            className={`shrink-0 text-zinc-400 transition-transform ${open ? "rotate-180" : ""}`}
          />
        </button>
        <button
          type="button"
          aria-label="Payments and invoices"
          title="Payments & invoices"
          className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900"
          onClick={() => onOpenHistory(id)}
        >
          <AdminIcon name="credit-card" size={15} />
        </button>
        <button
          type="button"
          aria-label="Edit project"
          title="Edit"
          className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900"
          onClick={startEdit}
        >
          <AdminIcon name="pencil" size={15} />
        </button>
        <button
          type="button"
          aria-label="Delete project"
          title="Delete"
          disabled={saving}
          className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-zinc-500 hover:bg-red-50 hover:text-red-600 disabled:opacity-60"
          onClick={() => void removeProject()}
        >
          <AdminIcon name="trash" size={15} />
        </button>
      </header>
      {open && editing ? (
        <form
          className="space-y-3 border-t border-zinc-100 px-4 py-4"
          onSubmit={(event) => {
            event.preventDefault();
            void saveEdit();
          }}
        >
          <label className="block text-[10px] font-semibold uppercase tracking-wide text-zinc-400">
            Project name
            <input
              value={nameDraft}
              onChange={(event) => setNameDraft(event.target.value)}
              className="field mt-1 font-medium normal-case tracking-normal"
              required
            />
          </label>
          <label className="block text-[10px] font-semibold uppercase tracking-wide text-zinc-400">
            Next action
            <input
              value={nextActionDraft}
              onChange={(event) => setNextActionDraft(event.target.value)}
              className="field mt-1 font-medium normal-case tracking-normal"
            />
          </label>
          {editError ? <p className="text-sm text-rose-700">{editError}</p> : null}
          <div className="flex justify-end gap-2">
            <button
              type="button"
              className="btn-outline text-xs"
              onClick={() => setEditing(false)}
              disabled={saving}
            >
              Cancel
            </button>
            <button type="submit" className="btn text-xs" disabled={saving || !nameDraft.trim()}>
              {saving ? "Saving…" : "Save"}
            </button>
          </div>
        </form>
      ) : null}
      {open && !editing ? (
        <>
          <div className="h-1 bg-zinc-100" aria-hidden>
            <div className="h-full bg-emerald-600" style={{ width: `${productionPercent}%` }} />
          </div>

          <section className="border-t border-zinc-100 px-4 py-4">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h4 className="text-[11px] font-semibold uppercase tracking-wide text-zinc-500">Production</h4>
              <span className="text-[11px] tabular-nums text-zinc-600">
                {productionDone} of {productionTotal}
              </span>
            </div>
            <p className="mt-1 text-xs text-zinc-500">
              Start → finish for this job only. Not the sales pipeline.
            </p>
            {nextAction ? (
              <p className="mt-2 text-sm text-zinc-800">
                <span className="text-[10px] font-semibold uppercase tracking-wide text-zinc-400">Next · </span>
                {nextAction}
              </p>
            ) : null}
            <ul className="mt-3 overflow-hidden rounded-lg border border-zinc-200 divide-y divide-zinc-100">
              {PRODUCTION_JOB_TASKS.map((task) => {
                const checked = productionDoneSet.has(task.id);
                return (
                  <TaskCheck
                    key={task.id}
                    checked={checked}
                    label={task.label}
                    onToggle={() => void toggleProductionTask(task.id, checked)}
                  />
                );
              })}
            </ul>
            <div className="mt-4 flex flex-wrap gap-3 border-t border-zinc-100 pt-3">
              <button
                type="button"
                className="text-[11px] font-medium text-zinc-500 hover:text-zinc-900"
                onClick={() => onStage(id, "on_hold")}
              >
                Put on hold
              </button>
              <button
                type="button"
                className="text-[11px] font-medium text-red-700 hover:text-red-800"
                onClick={() => onStage(id, "cancelled")}
              >
                Cancel project
              </button>
            </div>
          </section>
        </>
      ) : null}
    </article>
  );
}

function ProjectStatus({ project }: { project: Record<string, unknown> }) {
  const items = (project.onboarding_items as OnboardingItem[]) ?? [];
  const progress = onboardingPercent(items);
  const meter = revisionMeter(Number(project.rounds_used ?? 0), Number(project.revision_allowance ?? 3));
  const stage = String(project.stage);
  const current = jobProgressIndex(stage);
  const width = current === null ? 0 : Math.round(((current + 1) / JOB_PROGRESS_STEPS.length) * 100);
  const client = project.clients as ProjectClient | null;
  const name = client?.company_name?.trim() || client?.display_name?.trim() || String(project.name);
  return (
    <div className="grid gap-4 px-4 py-4 lg:grid-cols-[9rem_1fr_9rem]">
      <div className="flex items-center gap-3">
        <span
          className="grid h-14 w-14 shrink-0 place-items-center rounded-full"
          style={{ background: `conic-gradient(#18181b ${progress.percent}%, #e4e4e7 0)` }}
          aria-hidden
        >
          <span className="grid h-10 w-10 place-items-center rounded-full bg-white text-[11px] font-semibold text-zinc-900">
            {progress.percent}%
          </span>
        </span>
        <span>
          <span className="block text-[11px] font-semibold uppercase tracking-wide text-zinc-500">Onboarding</span>
          <span className="block text-sm font-semibold text-zinc-900">{progress.complete} of {progress.total}</span>
        </span>
      </div>
      <div>
        <div className="flex items-center justify-between gap-3">
          <p className="truncate text-sm font-semibold text-zinc-900">{name}</p>
          <p className="shrink-0 text-[11px] font-semibold uppercase tracking-wide text-zinc-500">
            {PROJECT_STAGE_LABELS[stage as ProjectStage] ?? stage}
          </p>
        </div>
        <div className="mt-2 h-2 overflow-hidden rounded-full bg-zinc-100" aria-hidden>
          <div className="h-full bg-zinc-900" style={{ width: `${width}%` }} />
        </div>
        <ol className="mt-2 grid grid-cols-3 gap-1 sm:grid-cols-6" aria-label="Job progress">
          {JOB_PROGRESS_STEPS.map((step, index) => (
            <li
              key={step.id}
              className={`truncate text-[10px] font-semibold uppercase tracking-wide ${
                current !== null && index <= current ? "text-zinc-900" : "text-zinc-400"
              }`}
            >
              {step.en}
            </li>
          ))}
        </ol>
      </div>
      <div>
        <div className="flex items-center justify-between">
          <span className="text-[11px] font-semibold uppercase tracking-wide text-zinc-500">Revisions</span>
          <span className="text-sm font-semibold tabular-nums text-zinc-900">{meter.remaining}/{meter.allowance}</span>
        </div>
        <div className="mt-2 flex gap-1" aria-hidden>
          {meter.segments.map((used, index) => (
            <span key={index} className={`h-2 flex-1 rounded-full ${used ? "bg-zinc-900" : "bg-zinc-200"}`} />
          ))}
        </div>
        <p className="mt-1 text-[11px] text-zinc-500">{meter.detail}</p>
      </div>
    </div>
  );
}

function projectClientName(project: Record<string, unknown>): string {
  const client = project.clients as ProjectClient | null;
  const companyName = client?.company_name?.trim() ?? "";
  const personName = client?.display_name?.trim() ?? "";
  return companyName || personName || "Client";
}

function productionStageCounts(activeProjects: Array<Record<string, unknown>>) {
  let onboarding = 0;
  let building = 0;
  for (const row of activeProjects) {
    const stage = String(row.stage);
    if (stage === "awaiting_onboarding" || stage === "ready_for_kickoff" || stage === "scheduled") {
      onboarding += 1;
      continue;
    }
    if (stage === "design" || stage === "development" || stage === "internal_qa") {
      building += 1;
    }
  }
  return { onboarding, building };
}

function ProjectProductionSummary({
  activeProjects,
  archiveTotals,
}: {
  activeProjects: Array<Record<string, unknown>>;
  archiveTotals: { finished: number; paused: number; canceled: number };
}) {
  const inProduction = activeProjects.length;
  const { onboarding, building } = productionStageCounts(activeProjects);
  const cells = [
    { label: "In production", count: inProduction },
    { label: "Paused", count: archiveTotals.paused },
    { label: "Canceled", count: archiveTotals.canceled },
    { label: "Onboarding", count: onboarding },
    { label: "Building", count: building },
    { label: "Finished", count: archiveTotals.finished },
  ];
  return (
    <section className="overflow-hidden rounded-2xl border border-zinc-200 bg-white">
      <div className="px-4 pt-4 pb-3">
        <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-zinc-500">Jobs in production</p>
        <p className="mt-1 text-2xl font-bold leading-none tabular-nums text-zinc-900">{inProduction}</p>
      </div>
      <ol
        className="grid grid-cols-3 gap-2 border-t border-zinc-100 px-4 py-3 sm:grid-cols-6"
        aria-label="Production job counts"
      >
        {cells.map((cell) => (
          <li key={cell.label}>
            <p className="text-[10px] font-semibold uppercase tracking-wide text-zinc-400">{cell.label}</p>
            <p className="text-sm font-semibold tabular-nums text-zinc-900">{cell.count}</p>
          </li>
        ))}
      </ol>
    </section>
  );
}

function formatJobWhen(value: string | null | undefined) {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

type ProjectJobHistory = {
  project: {
    id: string;
    name: string;
    stage: string;
    createdAt: string;
    updatedAt: string;
    productionChecks: string[];
    nextAction: string;
  };
  client: {
    displayName: string;
    companyName: string;
    email: string;
    phone: string;
    website: string;
  };
  opportunity: {
    id: string;
    title: string;
    stage: string;
    createdAt: string;
    archivedAt: string | null;
    archiveReason: string;
    estimatedValueCents: number;
    currency: string;
  } | null;
  order: {
    id: string;
    documentNumber: string;
    totalCents: number;
    currency: string;
    status: string;
    createdAt: string;
    opportunityId: string;
    agreementAcceptedAt: string | null;
  } | null;
  quoteVersions: Array<{
    id: string;
    versionNumber: number;
    totalCents: number;
    currency: string;
    createdAt: string;
  }>;
  timeline: {
    pipelineEnteredAt: string | null;
    productionStartedAt: string | null;
    finishedAt: string | null;
    agreementAcceptedAt: string | null;
  };
  stageEvents: Array<{ at: string; fromStage: string; toStage: string; reason: string }>;
  invoices: Array<{
    id: string;
    documentNumber: string;
    kind: string;
    status: string;
    totalCents: number;
    paidCents: number;
    balanceDueCents: number;
    currency: string;
    dueOn: string | null;
    createdAt: string;
    legacyRecordId: string | null;
    payments: Array<{
      id: string;
      amountCents: number;
      currency: string;
      status: string;
      method: string;
      reference: string;
      note: string;
      receivedOn: string | null;
      createdAt: string;
      allocatedCents: number;
    }>;
  }>;
  orderPayments: Array<{
    id: string;
    amountCents: number;
    currency: string;
    status: string;
    method: string;
    reference: string;
    note: string;
    receivedOn: string | null;
    createdAt: string;
    allocatedCents: number;
  }>;
};

function ProjectJobDetailOverlay({
  projectId,
  archiveTab = "finished",
  variant = "archive",
  onBack,
  onClose,
  onStage,
  onInvoiceUpdate,
  onInvoiceIssue,
  onManualPayment,
}: {
  projectId: string;
  archiveTab?: Exclude<ProjectWorklistBucket, "active">;
  variant?: "archive" | "active";
  onBack: () => void;
  onClose: () => void;
  onStage: (id: string, stage: string) => Promise<boolean> | void;
  onInvoiceUpdate: (body: Record<string, string>) => Promise<boolean>;
  onInvoiceIssue: (invoiceId: string) => Promise<boolean>;
  onManualPayment: (body: Record<string, string>) => Promise<boolean>;
}) {
  const fromActiveList = variant === "active";
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [history, setHistory] = useState<ProjectJobHistory | null>(null);
  const [copyHint, setCopyHint] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [recordingInvoiceId, setRecordingInvoiceId] = useState<string | null>(null);
  const [showPipelineLog, setShowPipelineLog] = useState(false);

  const loadHistory = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const response = await fetch(`/api/crm/projects/${encodeURIComponent(projectId)}`, { cache: "no-store" });
      const body = (await response.json().catch(() => ({}))) as { history?: ProjectJobHistory; error?: string };
      if (!response.ok) throw new Error(body.error || "Could not load job history.");
      setHistory(body.history ?? null);
    } catch (loadError) {
      setHistory(null);
      setError(loadError instanceof Error ? loadError.message : "Could not load job history.");
    } finally {
      setLoading(false);
    }
  }, [projectId]);

  useEffect(() => {
    void loadHistory();
  }, [loadHistory]);

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") onBack();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onBack]);

  async function voidInvoice(invoice: ProjectJobHistory["invoices"][number]) {
    if (!window.confirm(`Void ${invoice.documentNumber}? This marks the invoice void in Wallet.`)) return;
    setBusy(`void-${invoice.id}`);
    const ok = await onInvoiceUpdate({
      invoiceId: invoice.id,
      documentNumber: invoice.documentNumber,
      kind: invoice.kind,
      status: "void",
      amount: (invoice.totalCents / 100).toFixed(2),
      dueOn: invoice.dueOn ?? "",
    });
    setBusy(null);
    if (ok) await loadHistory();
  }

  async function copyInvoiceSummary(invoice: ProjectJobHistory["invoices"][number]) {
    const paid = invoice.paidCents ?? 0;
    const balance = invoice.balanceDueCents ?? Math.max(0, invoice.totalCents - paid);
    const lines = [
      `Invoice ${invoice.documentNumber}`,
      `Type: ${invoice.kind}`,
      `Status: ${invoice.status}`,
      `Total: ${formatCents(invoice.totalCents, invoice.currency)}`,
      `Paid: ${formatCents(paid, invoice.currency)}`,
      `Balance due: ${formatCents(balance, invoice.currency)}`,
      invoice.dueOn ? `Due: ${invoice.dueOn}` : "",
    ].filter(Boolean);
    try {
      await navigator.clipboard.writeText(lines.join("\n"));
      setCopyHint(`Copied ${invoice.documentNumber}`);
      window.setTimeout(() => setCopyHint(""), 2200);
    } catch {
      setCopyHint("Copy failed — check browser permissions");
    }
  }

  const oppId = history?.order?.opportunityId ?? history?.opportunity?.id ?? "";
  const checks = new Set(history?.project.productionChecks ?? []);
  const clientLabel =
    history?.client.companyName.trim() || history?.client.displayName.trim() || "Client";

  return createPortal(
    <div
      className="fixed inset-0 z-[80] flex items-center justify-center bg-zinc-950/55 p-4"
      onClick={onBack}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="project-job-detail-title"
        className="flex max-h-[min(90vh,760px)] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-zinc-200 bg-white shadow-xl"
        onClick={(event) => event.stopPropagation()}
      >
        <header className="border-b border-zinc-200 px-5 py-4">
          <button type="button" className="admin-back-button mb-2" onClick={onBack}>
            <AdminIcon name="chevron-left" size={14} />
            {fromActiveList ? "Back to project" : "Back to archive"}
          </button>
          {loading ? (
            <p className="text-sm text-zinc-500">Loading job history…</p>
          ) : error ? (
            <p className="text-sm text-red-600" role="alert">
              {error}
            </p>
          ) : history ? (
            <>
              <h2 id="project-job-detail-title" className="text-lg font-semibold text-zinc-900">
                {clientLabel}
              </h2>
              <p className="mt-0.5 truncate text-sm text-zinc-600">{history.project.name}</p>
              <p className="mt-2 text-xs text-zinc-500">
                {projectStageLabel(history.project.stage)}
                {history.opportunity?.title ? ` · ${history.opportunity.title}` : ""}
              </p>
            </>
          ) : null}
        </header>

        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
          {!loading && !error && history ? (
            <div className="space-y-6">
              <section>
                <h3 className="text-xs font-semibold uppercase tracking-[0.08em] text-zinc-500">Timeline</h3>
                <dl className="mt-3 grid gap-3 sm:grid-cols-2">
                  {[
                    { label: "Entered pipeline", value: formatJobWhen(history.timeline.pipelineEnteredAt) },
                    { label: "Production started", value: formatJobWhen(history.timeline.productionStartedAt) },
                    { label: "Agreement signed", value: formatJobWhen(history.timeline.agreementAcceptedAt) },
                    { label: "Marked finished", value: formatJobWhen(history.timeline.finishedAt) },
                  ].map((row) => (
                    <div key={row.label} className="rounded-xl border border-zinc-100 bg-zinc-50 px-3 py-2">
                      <dt className="text-[11px] font-medium text-zinc-500">{row.label}</dt>
                      <dd className="mt-0.5 text-sm font-semibold text-zinc-900">{row.value}</dd>
                    </div>
                  ))}
                </dl>
                {history.opportunity?.archiveReason ? (
                  <p className="mt-3 text-xs text-zinc-500">
                    Pipeline note: {history.opportunity.archiveReason}
                  </p>
                ) : null}
              </section>

              <section>
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-xs font-semibold uppercase tracking-[0.08em] text-zinc-500">Pipeline log</h3>
                  <button
                    type="button"
                    className="text-[11px] font-medium text-zinc-600 hover:text-zinc-900"
                    onClick={() => setShowPipelineLog((open) => !open)}
                  >
                    {showPipelineLog ? "Hide" : "Show"} ({history.stageEvents.length})
                  </button>
                </div>
                {showPipelineLog ? (
                  <ol className="mt-2 space-y-2 border-l border-zinc-200 pl-3">
                    {history.stageEvents.length === 0 ? (
                      <li className="text-xs text-zinc-500">No stage changes recorded.</li>
                    ) : (
                      history.stageEvents.map((event) => (
                        <li key={`${event.at}-${event.toStage}`} className="text-xs text-zinc-600">
                          <span className="font-medium text-zinc-900">{formatJobWhen(event.at)}</span>
                          {" · "}
                          {event.fromStage ? `${event.fromStage} → ` : ""}
                          {event.toStage}
                          {event.reason ? ` — ${event.reason}` : ""}
                        </li>
                      ))
                    )}
                  </ol>
                ) : null}
              </section>

              <section>
                <h3 className="text-xs font-semibold uppercase tracking-[0.08em] text-zinc-500">Production checklist</h3>
                <ul className="mt-2 overflow-hidden rounded-xl border border-zinc-200 divide-y divide-zinc-100">
                  {PRODUCTION_JOB_TASKS.map((task) => {
                    const done = checks.has(task.id);
                    return (
                      <li key={task.id} className="flex items-center gap-2 px-3 py-2 text-sm">
                        <span
                          className={
                            done
                              ? "inline-flex h-5 w-5 items-center justify-center rounded-full bg-emerald-100 text-[10px] text-emerald-800"
                              : "inline-flex h-5 w-5 items-center justify-center rounded-full border border-zinc-200 text-[10px] text-zinc-400"
                          }
                          aria-hidden
                        >
                          {done ? "✓" : ""}
                        </span>
                        <span className={done ? "text-zinc-500 line-through" : "text-zinc-800"}>{task.label}</span>
                      </li>
                    );
                  })}
                </ul>
              </section>

              <section>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-xs font-semibold uppercase tracking-[0.08em] text-zinc-500">
                    Quotes & invoices
                  </h3>
                  {copyHint ? <span className="text-[11px] text-emerald-700">{copyHint}</span> : null}
                </div>
                {history.quoteVersions.length > 0 && oppId ? (
                  <p className="mt-2 text-xs text-zinc-600">
                    Latest quote v{history.quoteVersions[0]?.versionNumber} ·{" "}
                    {formatCents(history.quoteVersions[0]?.totalCents ?? 0, history.quoteVersions[0]?.currency ?? "usd")}
                    {" · "}
                    <Link
                      href={`/invoice?doc=quote&opportunity=${encodeURIComponent(oppId)}&edit=job`}
                      className="font-medium text-zinc-900 underline-offset-2 hover:underline"
                    >
                      Open in editor
                    </Link>
                  </p>
                ) : null}
                {history.invoices.length === 0 ? (
                  <p className="mt-2 text-sm text-zinc-500">No invoices on this order yet.</p>
                ) : (
                  <ul className="mt-3 space-y-3">
                    {history.invoices.map((invoice) => (
                      <li key={invoice.id} className="rounded-xl border border-zinc-200 bg-white p-3 text-sm shadow-sm">
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div>
                            <p className="font-semibold text-zinc-900">
                              {invoice.documentNumber}
                              <span className="font-normal text-zinc-500">
                                {" "}
                                · {invoice.kind} · {invoice.status}
                              </span>
                            </p>
                            <dl className="mt-2 grid grid-cols-3 gap-2 text-xs">
                              <div>
                                <dt className="text-zinc-500">Subtotal</dt>
                                <dd className="mt-0.5 font-semibold tabular-nums text-zinc-900">
                                  {formatCents(invoice.totalCents, invoice.currency)}
                                </dd>
                              </div>
                              <div>
                                <dt className="text-zinc-500">Paid</dt>
                                <dd className="mt-0.5 font-semibold tabular-nums text-emerald-700">
                                  {formatCents(invoice.paidCents ?? 0, invoice.currency)}
                                </dd>
                              </div>
                              <div>
                                <dt className="text-zinc-500">Balance</dt>
                                <dd className="mt-0.5 font-semibold tabular-nums text-zinc-900">
                                  {formatCents(
                                    invoice.balanceDueCents ??
                                      Math.max(0, invoice.totalCents - (invoice.paidCents ?? 0)),
                                    invoice.currency
                                  )}
                                </dd>
                              </div>
                            </dl>
                            <p className="mt-1 text-[11px] text-zinc-500">
                              Created {formatJobWhen(invoice.createdAt)}
                              {invoice.dueOn ? ` · Due ${invoice.dueOn}` : ""}
                            </p>
                          </div>
                          <div className="flex flex-wrap gap-1.5">
                            <button
                              type="button"
                              className="btn-outline text-[11px]"
                              onClick={() => void copyInvoiceSummary(invoice)}
                            >
                              Copy
                            </button>
                            {oppId ? (
                              <Link
                                href={`/invoice?doc=invoice&opportunity=${encodeURIComponent(oppId)}`}
                                className="btn-outline text-[11px]"
                              >
                                Editor
                              </Link>
                            ) : null}
                            {invoice.status === "draft" ? (
                              <button
                                type="button"
                                className="btn text-[11px]"
                                disabled={busy === `issue-${invoice.id}`}
                                onClick={async () => {
                                  setBusy(`issue-${invoice.id}`);
                                  const ok = await onInvoiceIssue(invoice.id);
                                  setBusy(null);
                                  if (ok) await loadHistory();
                                }}
                              >
                                Issue
                              </button>
                            ) : null}
                            {invoice.status !== "void" &&
                            invoice.status !== "paid" &&
                            (invoice.balanceDueCents ??
                              Math.max(0, invoice.totalCents - (invoice.paidCents ?? 0))) > 0 ? (
                              <>
                                {invoice.status !== "draft" ? (
                                  <button
                                    type="button"
                                    className="btn-outline text-[11px] text-red-700 hover:border-red-200 hover:bg-red-50"
                                    disabled={busy === `void-${invoice.id}`}
                                    onClick={() => void voidInvoice(invoice)}
                                  >
                                    Void
                                  </button>
                                ) : null}
                                <button
                                  type="button"
                                  className="btn-outline text-[11px]"
                                  onClick={() =>
                                    setRecordingInvoiceId((current) => (current === invoice.id ? null : invoice.id))
                                  }
                                >
                                  Record payment
                                </button>
                              </>
                            ) : null}
                          </div>
                        </div>
                        {invoice.payments.filter((payment) => payment.status === "succeeded").length > 0 ? (
                          <div className="mt-3 border-t border-zinc-100 pt-3">
                            <p className="text-[11px] font-semibold uppercase tracking-[0.06em] text-zinc-500">
                              Payment & balance history
                            </p>
                            <ul className="mt-2 space-y-1.5 text-xs text-zinc-600">
                              {(() => {
                                const succeeded = invoice.payments
                                  .filter((payment) => payment.status === "succeeded")
                                  .slice()
                                  .sort((left, right) => left.createdAt.localeCompare(right.createdAt));
                                let runningPaid = 0;
                                return succeeded.map((payment) => {
                                  runningPaid += payment.allocatedCents;
                                  const balanceAfter = Math.max(0, invoice.totalCents - runningPaid);
                                  return (
                                    <li key={payment.id} className="flex flex-wrap items-baseline justify-between gap-x-2">
                                      <span>
                                        <span className="font-medium text-zinc-800">
                                          {formatCents(payment.allocatedCents, payment.currency)}
                                        </span>
                                        {" · "}
                                        {payment.method || payment.status}
                                        {payment.receivedOn
                                          ? ` · ${payment.receivedOn}`
                                          : ` · ${formatJobWhen(payment.createdAt)}`}
                                        {payment.reference ? ` · Ref ${payment.reference}` : ""}
                                        {payment.note ? ` — ${payment.note}` : ""}
                                      </span>
                                      <span className="tabular-nums text-zinc-500">
                                        Bal {formatCents(balanceAfter, invoice.currency)}
                                      </span>
                                    </li>
                                  );
                                });
                              })()}
                            </ul>
                          </div>
                        ) : null}
                        {recordingInvoiceId === invoice.id ? (
                          <form
                            className="mt-3 grid gap-2 rounded-lg border border-zinc-100 bg-zinc-50 p-3 md:grid-cols-2"
                            onSubmit={async (event) => {
                              event.preventDefault();
                              const form = new FormData(event.currentTarget);
                              setBusy(`pay-${invoice.id}`);
                              const ok = await onManualPayment({
                                invoiceId: invoice.id,
                                amount: String(form.get("amount") ?? ""),
                                method: String(form.get("method") ?? ""),
                                receivedOn: String(form.get("receivedOn") ?? ""),
                                reference: String(form.get("reference") ?? ""),
                                note: String(form.get("note") ?? ""),
                              });
                              setBusy(null);
                              if (ok) {
                                setRecordingInvoiceId(null);
                                await loadHistory();
                              }
                            }}
                          >
                            <input name="amount" required className="field" placeholder="Amount" aria-label="Amount" />
                            <input name="method" required className="field" placeholder="Method" aria-label="Method" />
                            <input name="receivedOn" type="date" required className="field" aria-label="Date" />
                            <input name="reference" required className="field" placeholder="Reference" aria-label="Reference" />
                            <input
                              name="note"
                              required
                              className="field md:col-span-2"
                              placeholder="Verification note"
                              aria-label="Note"
                            />
                            <div className="flex gap-2 md:col-span-2">
                              <button className="btn text-xs" type="submit" disabled={busy === `pay-${invoice.id}`}>
                                Save payment
                              </button>
                              <button
                                className="btn-outline text-xs"
                                type="button"
                                onClick={() => setRecordingInvoiceId(null)}
                              >
                                Cancel
                              </button>
                            </div>
                          </form>
                        ) : null}
                      </li>
                    ))}
                  </ul>
                )}
                {(history.orderPayments?.length ?? 0) > 0 ? (
                  <div className="mt-4 rounded-xl border border-amber-200 bg-amber-50/80 p-3 text-xs text-zinc-700">
                    <p className="font-semibold text-zinc-900">Job payments (not on an invoice line)</p>
                    <ul className="mt-2 space-y-1.5">
                      {history.orderPayments.map((payment) => (
                        <li key={payment.id}>
                          <span className="font-medium text-zinc-800">
                            {formatCents(payment.amountCents, payment.currency)}
                          </span>
                          {" · "}
                          {payment.method || payment.status}
                          {payment.receivedOn
                            ? ` · ${payment.receivedOn}`
                            : ` · ${formatJobWhen(payment.createdAt)}`}
                          {payment.reference ? ` · Ref ${payment.reference}` : ""}
                          {payment.note ? ` — ${payment.note}` : ""}
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : null}
              </section>

              <section className="rounded-xl border border-zinc-100 bg-zinc-50 px-3 py-3 text-xs text-zinc-600">
                <p className="font-medium text-zinc-800">Client</p>
                <p className="mt-1">
                  {[history.client.email, history.client.phone, history.client.website].filter(Boolean).join(" · ") ||
                    "No contact on file"}
                </p>
                {history.order?.documentNumber ? (
                  <p className="mt-2">
                    Order {history.order.documentNumber} · {formatCents(history.order.totalCents, history.order.currency)}
                  </p>
                ) : null}
              </section>
            </div>
          ) : null}
        </div>

        <footer className="flex flex-wrap gap-2 border-t border-zinc-200 px-5 py-3">
          {history && !fromActiveList && archiveTab !== "canceled" ? (
            <button
              type="button"
              className="btn text-xs"
              disabled={Boolean(busy)}
              onClick={async () => {
                setBusy("reopen");
                await onStage(history.project.id, "awaiting_onboarding");
                setBusy(null);
                onClose();
              }}
            >
              Reopen in production
            </button>
          ) : null}
          {history && archiveTab !== "canceled" ? (
            <button
              type="button"
              className="btn-outline text-xs text-red-700 hover:border-red-200 hover:bg-red-50"
              disabled={Boolean(busy)}
              onClick={async () => {
                if (!window.confirm("Cancel this job? It will move to the canceled list.")) return;
                setBusy("cancel");
                await onStage(history.project.id, "cancelled");
                setBusy(null);
                onBack();
              }}
            >
              Cancel job
            </button>
          ) : null}
          <button type="button" className="btn-outline ml-auto text-xs" onClick={onBack}>
            Done
          </button>
        </footer>
      </div>
    </div>,
    document.body
  );
}

function ProjectArchiveOverlay({
  projects,
  onClose,
  onStage,
  onDelete,
  onInvoiceUpdate,
  onInvoiceIssue,
  onManualPayment,
}: {
  projects: Array<Record<string, unknown>>;
  onClose: () => void;
  onStage: (id: string, stage: string) => Promise<boolean> | void;
  onDelete: (id: string) => Promise<boolean>;
  onInvoiceUpdate: (body: Record<string, string>) => Promise<boolean>;
  onInvoiceIssue: (invoiceId: string) => Promise<boolean>;
  onManualPayment: (body: Record<string, string>) => Promise<boolean>;
}) {
  const [tab, setTab] = useState<Exclude<ProjectWorklistBucket, "active">>("finished");
  const [detailProjectId, setDetailProjectId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") onClose();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const buckets = useMemo(
    () => ({
      finished: projects.filter((row) => projectWorklistBucket(String(row.stage)) === "finished"),
      paused: projects.filter((row) => projectWorklistBucket(String(row.stage)) === "paused"),
      canceled: projects.filter((row) => projectWorklistBucket(String(row.stage)) === "canceled"),
    }),
    [projects]
  );

  const tabs = [
    { id: "finished" as const, label: "Finished", count: buckets.finished.length },
    { id: "paused" as const, label: "Paused", count: buckets.paused.length },
    { id: "canceled" as const, label: "Canceled", count: buckets.canceled.length },
  ];

  const rows = buckets[tab];

  return createPortal(
    <>
      {detailProjectId ? (
        <ProjectJobDetailOverlay
          projectId={detailProjectId}
          archiveTab={tab}
          onBack={() => setDetailProjectId(null)}
          onClose={onClose}
          onStage={onStage}
          onInvoiceUpdate={onInvoiceUpdate}
          onInvoiceIssue={onInvoiceIssue}
          onManualPayment={onManualPayment}
        />
      ) : null}
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center bg-zinc-950/50 p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="project-archive-title"
        className="flex max-h-[min(88vh,720px)] w-full max-w-lg flex-col overflow-hidden rounded-2xl border border-zinc-200 bg-white shadow-xl"
        onClick={(event) => event.stopPropagation()}
      >
        <header className="border-b border-zinc-200 px-5 py-4">
          <h2 id="project-archive-title" className="text-lg font-semibold text-zinc-900">
            Jobs archive
          </h2>
          <p className="mt-1 text-sm text-zinc-500">Finished, paused, and canceled production jobs.</p>
          <div className="mt-3 flex flex-wrap gap-2" role="tablist">
            {tabs.map((item) => (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={tab === item.id}
                className={
                  tab === item.id
                    ? "rounded-full bg-zinc-900 px-3 py-1 text-xs font-semibold text-white"
                    : "rounded-full border border-zinc-200 bg-zinc-50 px-3 py-1 text-xs font-semibold text-zinc-700 hover:bg-white"
                }
                onClick={() => setTab(item.id)}
              >
                {item.label} ({item.count})
              </button>
            ))}
          </div>
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto">
          {rows.length === 0 ? (
            <p className="px-5 py-8 text-center text-sm text-zinc-500">No jobs in this list.</p>
          ) : (
            <ul className="divide-y divide-zinc-100">
              {rows.map((project) => {
                const id = String(project.id);
                const checks = Array.isArray(project.production_checks)
                  ? project.production_checks.length
                  : 0;
                const clientName = projectClientName(project);
                return (
                  <li key={id} className="flex items-center gap-1 pr-2">
                    <button
                      type="button"
                      className="flex min-w-0 flex-1 items-center gap-3 px-5 py-3 text-left hover:bg-zinc-50"
                      onClick={() => setDetailProjectId(id)}
                    >
                      <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-zinc-200 text-[11px] font-semibold text-zinc-800">
                        {clientInitials(clientName)}
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-semibold text-zinc-900">{clientName}</p>
                        <p className="truncate text-xs text-zinc-500">{String(project.name)}</p>
                        <p className="mt-0.5 text-[11px] text-zinc-400">
                          {projectStageLabel(String(project.stage))}
                          {checks > 0 ? ` · ${checks} production steps saved` : ""}
                        </p>
                      </div>
                      <AdminIcon name="chevron-right" size={16} className="shrink-0 text-zinc-400" />
                    </button>
                    <button
                      type="button"
                      aria-label={`Delete ${clientName}`}
                      title="Delete"
                      disabled={deletingId === id}
                      className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-zinc-500 hover:bg-red-50 hover:text-red-600 disabled:opacity-60"
                      onClick={(event) => {
                        event.stopPropagation();
                        const label = `${clientName} — ${String(project.name)}`;
                        if (!window.confirm(`Delete archived job ${label}? This cannot be undone.`)) return;
                        setDeletingId(id);
                        void onDelete(id).then((ok) => {
                          setDeletingId(null);
                          if (ok && detailProjectId === id) setDetailProjectId(null);
                        });
                      }}
                    >
                      <AdminIcon name="trash" size={15} />
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
        <footer className="border-t border-zinc-200 px-5 py-3">
          <button type="button" className="btn-outline w-full text-sm" onClick={onClose}>
            Close
          </button>
        </footer>
      </div>
    </div>
    </>,
    document.body
  );
}

function ProjectList({
  projects,
  onStage,
  onOnboarding,
  onNote,
  onRevision,
  onAcceptRevision,
  onProductionChecks,
  onEdit,
  onDelete,
  onInvoiceUpdate,
  onInvoiceIssue,
  onManualPayment,
}: {
  projects: Array<Record<string, unknown>>;
  onStage: (id: string, stage: string) => void;
  onOnboarding: (projectId: string, itemId: string, state: string) => void;
  onNote: (projectId: string, itemId: string, notes: string) => Promise<boolean>;
  onRevision: (projectId: string, title: string) => void;
  onAcceptRevision: (id: string) => void;
  onProductionChecks: (projectId: string, checks: string[]) => Promise<boolean>;
  onEdit: (id: string, draft: { name: string; nextAction: string }) => Promise<boolean>;
  onDelete: (id: string) => Promise<boolean>;
  onInvoiceUpdate: (body: Record<string, string>) => Promise<boolean>;
  onInvoiceIssue: (invoiceId: string) => Promise<boolean>;
  onManualPayment: (body: Record<string, string>) => Promise<boolean>;
}) {
  const [noteProjectId, setNoteProjectId] = useState<string | null>(null);
  const [noteTarget, setNoteTarget] = useState<OnboardingItem | null>(null);
  const [notePages, setNotePages] = useState<string[]>([""]);
  const [notePage, setNotePage] = useState(0);
  const noteAreaRef = useRef<HTMLTextAreaElement>(null);
  const noteCursor = useRef<number | null>(null);
  useEffect(() => {
    if (!noteTarget) return;
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") setNoteTarget(null);
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [noteTarget]);
  useEffect(() => {
    const area = noteAreaRef.current;
    if (!area || noteCursor.current == null) return;
    const pos = noteCursor.current;
    area.focus();
    area.setSelectionRange(pos, pos);
    noteCursor.current = null;
  }, [notePages, notePage]);
  const [archiveOpen, setArchiveOpen] = useState(false);
  const [historyProjectId, setHistoryProjectId] = useState<string | null>(null);
  useEffect(() => {
    function openArchive() {
      setArchiveOpen(true);
    }
    window.addEventListener(OPEN_PROJECT_ARCHIVE_EVENT, openArchive);
    return () => window.removeEventListener(OPEN_PROJECT_ARCHIVE_EVENT, openArchive);
  }, []);
  const activeProjects = useMemo(
    () => projects.filter((row) => projectWorklistBucket(String(row.stage)) === "active"),
    [projects]
  );
  const archiveTotals = useMemo(() => {
    let finished = 0;
    let paused = 0;
    let canceled = 0;
    for (const row of projects) {
      const bucket = projectWorklistBucket(String(row.stage));
      if (bucket === "finished") finished += 1;
      else if (bucket === "paused") paused += 1;
      else if (bucket === "canceled") canceled += 1;
    }
    return { finished, paused, canceled, total: finished + paused + canceled };
  }, [projects]);
  if (projects.length === 0) {
    return <p className="text-sm text-zinc-500">No projects yet. Accept a quote to open one.</p>;
  }
  const pageText = notePages[notePage] ?? "";

  function writeNotePage(value: string) {
    setNotePages((pages) => pages.map((page, index) => (index === notePage ? value : page)));
  }

  function insertAtCursor(insert: string) {
    const area = noteAreaRef.current;
    const start = area?.selectionStart ?? pageText.length;
    const end = area?.selectionEnd ?? pageText.length;
    writeNotePage(pageText.slice(0, start) + insert + pageText.slice(end));
    noteCursor.current = start + insert.length;
  }

  function insertBullet() {
    const area = noteAreaRef.current;
    const start = area?.selectionStart ?? pageText.length;
    const atLineStart = start === 0 || pageText[start - 1] === "\n";
    insertAtCursor(atLineStart ? "• " : "\n• ");
  }

  function insertPlainLine() {
    insertAtCursor("\n");
  }

  function showPreviousPage() {
    setNotePage((index) => Math.max(0, index - 1));
  }

  function showNextPage() {
    if (notePage < notePages.length - 1) {
      setNotePage(notePage + 1);
      return;
    }
    setNotePages((pages) => [...pages, ""]);
    setNotePage(notePage + 1);
  }

  return (
    <div className="space-y-4">
      <div className="-mx-6 flex flex-wrap items-center justify-end gap-2 border-b border-zinc-100 px-6 pb-4">
        <button
          type="button"
          className="btn-outline text-xs"
          onClick={() => setArchiveOpen(true)}
        >
          Finished / paused / canceled
          {archiveTotals.total > 0 ? (
            <span className="ml-1 tabular-nums text-zinc-500">({archiveTotals.total})</span>
          ) : null}
        </button>
      </div>
      <ProjectProductionSummary activeProjects={activeProjects} archiveTotals={archiveTotals} />
      {activeProjects.length > 0 ? (
        <section className="divide-y divide-zinc-100 overflow-hidden rounded-2xl border border-zinc-200 bg-white">
          {activeProjects.map((project) => (
            <ProjectStatus key={String(project.id)} project={project} />
          ))}
        </section>
      ) : (
        <p className="rounded-2xl border border-dashed border-zinc-200 bg-zinc-50 px-4 py-8 text-center text-sm text-zinc-500">
          No active production jobs. Open <span className="font-medium text-zinc-700">Finished / paused / canceled</span> to
          review closed or held work.
        </p>
      )}
      {activeProjects.map((project) => (
        <ProjectCard
          key={String(project.id)}
          project={project}
          onStage={onStage}
          onProductionChecks={onProductionChecks}
          onEdit={onEdit}
          onDelete={onDelete}
          onOpenHistory={setHistoryProjectId}
        />
      ))}
      {historyProjectId ? (
        <ProjectJobDetailOverlay
          projectId={historyProjectId}
          variant="active"
          onBack={() => setHistoryProjectId(null)}
          onClose={() => setHistoryProjectId(null)}
          onStage={onStage}
          onInvoiceUpdate={onInvoiceUpdate}
          onInvoiceIssue={onInvoiceIssue}
          onManualPayment={onManualPayment}
        />
      ) : null}
      {archiveOpen ? (
        <ProjectArchiveOverlay
          projects={projects}
          onClose={() => setArchiveOpen(false)}
          onStage={onStage}
          onDelete={onDelete}
          onInvoiceUpdate={onInvoiceUpdate}
          onInvoiceIssue={onInvoiceIssue}
          onManualPayment={onManualPayment}
        />
      ) : null}
      {noteTarget
        ? createPortal(
            <div
              className="fixed inset-0 z-50 flex items-center justify-center bg-zinc-950/40 p-4"
              onMouseDown={() => setNoteTarget(null)}
            >
              <div
                role="dialog"
                aria-modal="true"
                aria-labelledby="onboarding-note-title"
                className="flex w-full max-w-2xl items-center gap-3"
                onMouseDown={(event) => event.stopPropagation()}
              >
                <button
                  type="button"
                  className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-white text-lg text-zinc-900 shadow-md disabled:opacity-40"
                  aria-label="Previous page"
                  disabled={notePage === 0}
                  onClick={showPreviousPage}
                >
                  ‹
                </button>
                <div
                  className="relative min-w-0 flex-1 overflow-hidden rounded-sm shadow-2xl"
                  style={{
                    backgroundColor: "#FFF4B8",
                    backgroundImage:
                      "linear-gradient(90deg, transparent 2.25rem, #f0b4b4 2.25rem, #f0b4b4 2.4rem, transparent 2.4rem), repeating-linear-gradient(to bottom, transparent 0, transparent 31px, #e6d48a 32px)",
                  }}
                >
                  <span
                    aria-hidden
                    className="pointer-events-none absolute right-0 top-0 z-0 h-8 w-8"
                    style={{ background: "linear-gradient(225deg, #eceef1 50%, #E2AD1E 50%)" }}
                  />
                  <div className="relative z-20 flex items-center justify-between gap-3 px-4 py-3 pr-12">
                    <div className="flex min-w-0 items-center gap-2 pl-8">
                      <NoteIcon />
                      <h2 id="onboarding-note-title" className="truncate text-sm font-semibold text-zinc-900">
                        {noteTarget.label}
                      </h2>
                    </div>
                    <span className="shrink-0 text-[11px] font-medium text-zinc-600">
                      {notePage + 1} / {notePages.length}
                    </span>
                    <button type="button" className="relative z-20 shrink-0 text-xs font-medium text-zinc-900" onClick={() => setNoteTarget(null)}>
                      Close
                    </button>
                  </div>
                  <textarea
                    ref={noteAreaRef}
                    autoFocus
                    value={pageText}
                    maxLength={4000}
                    onChange={(event) => writeNotePage(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key !== "Enter") return;
                      event.preventDefault();
                      if (event.shiftKey) {
                        insertPlainLine();
                        return;
                      }
                      insertBullet();
                    }}
                    aria-label={`Notes for ${noteTarget.label}, page ${notePage + 1}`}
                    placeholder="Write a note for this item"
                    className="min-h-72 w-full resize-y bg-transparent px-12 py-1 text-sm leading-8 text-zinc-900 outline-none placeholder:text-zinc-500"
                  />
                  <div className="flex items-center justify-between gap-2 px-4 py-3">
                    <button type="button" className="btn-outline text-xs" onClick={insertBullet}>
                      Enter
                    </button>
                    <button
                      type="button"
                      className="btn text-xs"
                      onClick={async () => {
                        const saved = await onNote(noteProjectId ?? "", noteTarget.id, joinNotePages(notePages));
                        if (saved) setNoteTarget(null);
                      }}
                    >
                      Save notes
                    </button>
                  </div>
                </div>
                <button
                  type="button"
                  className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-white text-lg text-zinc-900 shadow-md"
                  aria-label={notePage < notePages.length - 1 ? "Next page" : "Add page"}
                  onClick={showNextPage}
                >
                  ›
                </button>
              </div>
            </div>,
            document.body,
          )
        : null}
    </div>
  );
}

type WalletFocus = "all" | "outstanding" | "pipeline" | "collected";

const WALLET_SLICES = [
  {
    id: "outstanding" as const,
    label: "Outstanding",
    detail: (count: number) => `${count} open invoice${count === 1 ? "" : "s"}`,
    accent: "bg-amber-400",
  },
  {
    id: "pipeline" as const,
    label: "Quote pipeline",
    detail: (count: number) => `${count} open deal${count === 1 ? "" : "s"}`,
    accent: "bg-blue-500",
  },
  {
    id: "collected" as const,
    label: "Collected",
    detail: () => "Succeeded payments",
    accent: "bg-emerald-500",
  },
];

function walletCents(
  money: {
    outstandingCents: number;
    quotePipelineCents: number;
    collectedCents: number;
  },
  id: WalletFocus
) {
  if (id === "outstanding") return money.outstandingCents;
  if (id === "pipeline") return money.quotePipelineCents;
  if (id === "collected") return money.collectedCents;
  return money.outstandingCents + money.quotePipelineCents + money.collectedCents;
}

function WalletBoard({
  money,
  invoices,
  onIssue,
  onManual,
  onUpdate,
  onDelete,
}: {
  money: {
    outstandingCents: number;
    quotePipelineCents: number;
    collectedCents: number;
    quoteCount: number;
    openInvoiceCount: number;
  } | null;
  invoices: Array<Record<string, unknown>>;
  onIssue: (invoiceId: string) => void;
  onManual: (body: Record<string, string>) => void;
  onUpdate: (body: Record<string, string>) => Promise<boolean>;
  onDelete: (invoiceId: string) => Promise<boolean>;
}) {
  const [focus, setFocus] = useState<WalletFocus>("all");
  const figures = money ?? {
    outstandingCents: 0,
    quotePipelineCents: 0,
    collectedCents: 0,
    quoteCount: 0,
    openInvoiceCount: 0,
  };
  const visible = invoices.filter((invoice) => {
    const status = String(invoice.status);
    if (focus === "outstanding") return status === "issued" || status === "partial" || status === "overdue";
    if (focus === "collected") return status === "paid";
    return true;
  });
  const toggle = (id: WalletFocus) => setFocus((current) => (current === id ? "all" : id));
  const paidCount = invoices.filter((invoice) => invoice.status === "paid").length;

  return (
    <div className="space-y-6">
      <section className="grid gap-3 sm:grid-cols-3">
        {WALLET_SLICES.map((slice) => {
          const count =
            slice.id === "pipeline"
              ? figures.quoteCount
              : slice.id === "outstanding"
                ? figures.openInvoiceCount
                : paidCount;
          const selected = focus === slice.id;
          return (
            <button
              key={slice.id}
              type="button"
              aria-pressed={selected}
              onClick={() => toggle(slice.id)}
              className={`overflow-hidden rounded-xl border bg-white text-left shadow-sm transition ${
                selected ? "border-zinc-900" : "border-zinc-200 hover:border-zinc-300"
              }`}
            >
              <span className={`block h-1 ${slice.accent}`} />
              <span className="block px-4 py-3">
                <span className="block text-[11px] font-medium uppercase tracking-[0.12em] text-zinc-500">
                  {slice.label}
                </span>
                <span className="mt-1 block text-2xl font-semibold tabular-nums text-zinc-900">
                  {formatCents(walletCents(figures, slice.id))}
                </span>
                <span className="mt-1 block text-xs text-zinc-500">{slice.detail(count)}</span>
              </span>
            </button>
          );
        })}
      </section>

      <section className="space-y-3">
        <div className="flex items-center justify-between gap-3">
          <h3 className="text-sm font-semibold text-zinc-900">
            {focus === "collected" ? "Collected invoices" : focus === "outstanding" ? "Open invoices" : "Invoices"}
          </h3>
          {focus !== "all" ? (
            <button type="button" className="text-xs font-medium text-zinc-500 hover:text-zinc-900" onClick={() => setFocus("all")}>
              Show all
            </button>
          ) : null}
        </div>
        {focus === "pipeline" ? (
          <p className="rounded-xl border border-zinc-200 bg-white px-4 py-3 text-sm text-zinc-600">
            {formatCents(figures.quotePipelineCents)} is in {figures.quoteCount} open deal{figures.quoteCount === 1 ? "" : "s"}. Those amounts are not invoices yet.
          </p>
        ) : null}
        <PaymentList
          invoices={visible}
          onIssue={onIssue}
          onManual={onManual}
          onUpdate={onUpdate}
          onDelete={onDelete}
        />
      </section>
    </div>
  );
}

const INVOICE_KINDS = ["deposit", "milestone", "final", "change"] as const;
const INVOICE_STATUSES = ["draft", "issued", "partial", "paid", "overdue", "void"] as const;

function PaymentList({
  invoices,
  onIssue,
  onManual,
  onUpdate,
  onDelete,
}: {
  invoices: Array<Record<string, unknown>>;
  onIssue: (invoiceId: string) => void;
  onManual: (body: Record<string, string>) => void;
  onUpdate: (body: Record<string, string>) => Promise<boolean>;
  onDelete: (invoiceId: string) => Promise<boolean>;
}) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [recordingId, setRecordingId] = useState<string | null>(null);
  const [savingId, setSavingId] = useState<string | null>(null);

  if (invoices.length === 0) {
    return (
      <p className="text-sm text-zinc-500">
        No invoices yet. Card payments stay unverified until Stripe is configured.
      </p>
    );
  }
  return (
    <div className="space-y-3">
      <p className="text-sm text-zinc-500">
        Card payments stay unverified until Stripe is configured. A manual payment needs a method, date, reference, and note.
      </p>
    <ul className="space-y-3">
      {invoices.map((invoice) => {
        const id = String(invoice.id);
        const number = String(invoice.document_number);
        const status = String(invoice.status);
        const cents = Number(invoice.total_cents);
        const editing = editingId === id;
        return (
        <li key={id} className="rounded-xl border border-zinc-200 bg-white p-4 text-sm shadow-sm">
          {editing ? (
            <form
              className="grid gap-2 sm:grid-cols-2"
              onSubmit={async (event) => {
                event.preventDefault();
                const form = new FormData(event.currentTarget);
                setSavingId(id);
                const saved = await onUpdate({
                  invoiceId: id,
                  documentNumber: String(form.get("documentNumber") ?? ""),
                  kind: String(form.get("kind") ?? ""),
                  status: String(form.get("status") ?? ""),
                  amount: String(form.get("amount") ?? ""),
                  dueOn: String(form.get("dueOn") ?? ""),
                });
                setSavingId(null);
                if (saved) setEditingId(null);
              }}
            >
              <input
                name="documentNumber"
                required
                defaultValue={number}
                className="field"
                aria-label="Invoice number"
              />
              <input
                name="amount"
                required
                inputMode="decimal"
                defaultValue={(Number(invoice.total_cents) / 100).toFixed(2)}
                className="field"
                aria-label="Invoice amount"
              />
              <select name="kind" defaultValue={String(invoice.kind)} className="field" aria-label="Invoice type">
                {INVOICE_KINDS.map((kind) => (
                  <option key={kind} value={kind}>{kind}</option>
                ))}
              </select>
              <select name="status" defaultValue={String(invoice.status)} className="field" aria-label="Invoice status">
                {INVOICE_STATUSES.map((status) => (
                  <option key={status} value={status}>{status}</option>
                ))}
              </select>
              <input
                name="dueOn"
                type="date"
                defaultValue={invoice.due_on ? String(invoice.due_on) : ""}
                className="field sm:col-span-2"
                aria-label="Due date"
              />
              <div className="flex gap-2 sm:col-span-2">
                <button className="btn text-xs" type="submit" disabled={savingId === id}>
                  {savingId === id ? "Saving…" : "Save"}
                </button>
                <button
                  className="btn-outline text-xs"
                  type="button"
                  onClick={() => setEditingId(null)}
                >
                  Cancel
                </button>
              </div>
            </form>
          ) : (
            <>
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <p className="font-medium text-zinc-900">
                    {number}
                    <span className="font-normal text-zinc-500"> · {String(invoice.kind)} · {status}</span>
                  </p>
                  <p className="mt-1 text-lg font-semibold tabular-nums text-zinc-900">
                    {formatCents(cents, String(invoice.currency))}
                  </p>
                </div>
                <span className="flex shrink-0 items-center">
                  <button
                    type="button"
                    aria-label={`Edit ${number}`}
                    onClick={() => setEditingId(id)}
                    className="inline-flex h-7 w-7 items-center justify-center rounded-md text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900"
                  >
                    <AdminIcon name="pencil" size={14} />
                  </button>
                  <button
                    type="button"
                    aria-label={`Delete ${number}`}
                    disabled={savingId === id}
                    onClick={() => {
                      if (!window.confirm(`Delete ${number}? This removes it from the wallet.`)) return;
                      setSavingId(id);
                      void onDelete(id).finally(() => setSavingId(null));
                    }}
                    className="inline-flex h-7 w-7 items-center justify-center rounded-md text-zinc-500 hover:bg-red-50 hover:text-red-600 disabled:opacity-60"
                  >
                    <AdminIcon name="trash" size={14} />
                  </button>
                </span>
              </div>
              {status === "draft" ? (
                <button type="button" className="btn mt-3 text-xs" onClick={() => onIssue(id)}>Issue</button>
              ) : null}
              {status !== "draft" && status !== "void" && status !== "paid" ? (
                recordingId === id ? (
                <form
                  className="mt-3 grid gap-2 rounded-lg bg-white/80 p-3 md:grid-cols-2"
                  onSubmit={(event) => {
                    event.preventDefault();
                    const form = new FormData(event.currentTarget);
                    onManual({
                      invoiceId: id,
                      amount: String(form.get("amount") ?? ""),
                      method: String(form.get("method") ?? ""),
                      receivedOn: String(form.get("receivedOn") ?? ""),
                      reference: String(form.get("reference") ?? ""),
                      note: String(form.get("note") ?? ""),
                    });
                  }}
                >
                  <input name="amount" required className="field" placeholder="Amount" aria-label="Payment amount" />
                  <input name="method" required className="field" placeholder="Zelle, Cash App, PayPal, Venmo, or other" aria-label="Payment method" />
                  <input name="receivedOn" required type="date" className="field" aria-label="Payment date" />
                  <input name="reference" required className="field" placeholder="Reference" aria-label="Payment reference" />
                  <input name="note" required className="field md:col-span-2" placeholder="Verification note" aria-label="Verification note" />
                  <div className="flex gap-2 md:col-span-2">
                    <button className="btn text-xs" type="submit">Record manual payment</button>
                    <button className="btn-outline text-xs" type="button" onClick={() => setRecordingId(null)}>
                      Close
                    </button>
                  </div>
                </form>
                ) : (
                  <button type="button" className="btn mt-3 text-xs" onClick={() => setRecordingId(id)}>
                    Record payment
                  </button>
                )
              ) : null}
            </>
          )}
        </li>
        );
      })}
    </ul>
    </div>
  );
}

function TaskList({
  tasks,
  onCreate,
  onUpdate,
  onDelete,
  onDone,
}: {
  tasks: Array<Record<string, unknown>>;
  onCreate: (body: string, dueOn: string) => Promise<boolean>;
  onUpdate: (id: string, body: string, dueOn: string) => Promise<boolean>;
  onDelete: (id: string) => Promise<boolean>;
  onDone: (id: string, done: boolean) => Promise<boolean>;
}) {
  const [draft, setDraft] = useState("");
  const [due, setDue] = useState("");
  const [editing, setEditing] = useState<string | null>(null);
  const [editBody, setEditBody] = useState("");
  const [editDue, setEditDue] = useState("");
  const today = new Date().toISOString().slice(0, 10);
  const done = tasks.filter((task) => task.completed_at).length;
  const overdue = tasks.filter((task) => !task.completed_at && task.due_on && String(task.due_on) < today).length;
  const open = tasks.length - done;
  const scheduled = Math.max(0, open - overdue);
  const bars = [
    { label: "Open", count: scheduled, className: "bg-sky-500" },
    { label: "Overdue", count: overdue, className: "bg-rose-500" },
    { label: "Done", count: done, className: "bg-emerald-500" },
  ];
  const tallest = Math.max(...bars.map((bar) => bar.count), 1);

  return (
    <div className="space-y-4">
      <section className="overflow-hidden rounded-2xl border border-zinc-200 bg-white">
        <div className="flex items-end justify-between gap-3 px-4 pt-4">
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-zinc-500">Tasks</p>
            <p className="mt-1 text-2xl font-bold leading-none tabular-nums text-zinc-900">{tasks.length}</p>
          </div>
          <p className="text-[11px] text-zinc-500">{open} open · {done} done</p>
        </div>
        <div className="mt-4 flex h-24 items-end gap-3 px-4" aria-hidden>
          {bars.map((bar) => (
            <div key={bar.label} className="flex h-full flex-1 flex-col justify-end">
              <div
                className={`w-full rounded-t ${bar.className}`}
                style={{ height: `${Math.max(bar.count > 0 ? 8 : 0, Math.round((bar.count / tallest) * 100))}%` }}
              />
            </div>
          ))}
        </div>
        <div className="mt-3 flex h-2 overflow-hidden bg-zinc-100" aria-hidden>
          {bars.map((bar) => (
            <div
              key={bar.label}
              className={bar.className}
              style={{ width: tasks.length > 0 ? `${(bar.count / tasks.length) * 100}%` : "0%" }}
            />
          ))}
        </div>
        <div className="grid grid-cols-3 gap-3 px-4 py-3">
          {bars.map((bar) => (
            <div key={bar.label}>
              <p className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wide text-zinc-500">
                <span className={`h-2 w-2 rounded-full ${bar.className}`} />
                {bar.label}
              </p>
              <p className="mt-1 text-lg font-semibold tabular-nums leading-none text-zinc-900">{bar.count}</p>
            </div>
          ))}
        </div>
      </section>

      <form
        className="flex flex-wrap items-center gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          const text = draft.trim();
          if (!text) return;
          void onCreate(text, due).then((ok) => {
            if (!ok) return;
            setDraft("");
            setDue("");
          });
        }}
      >
        <input
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          className="field min-w-0 flex-1"
          placeholder="New task"
          aria-label="New task"
          required
        />
        <input value={due} onChange={(event) => setDue(event.target.value)} type="date" className="field w-40" aria-label="Due date" />
        <button type="submit" className="btn shrink-0 text-xs">Add</button>
      </form>

      {tasks.length === 0 ? <p className="text-sm text-zinc-500">No tasks yet.</p> : null}
      <ul className="space-y-2">
        {tasks.map((task) => {
          const id = String(task.id);
          const finished = Boolean(task.completed_at);
          const dueOn = task.due_on ? String(task.due_on) : "";
          const late = !finished && dueOn && dueOn < today;
          if (editing === id) {
            return (
              <li key={id} className="flex flex-wrap items-center gap-2 rounded-lg border border-zinc-200 bg-white p-3">
                <input value={editBody} onChange={(event) => setEditBody(event.target.value)} className="field min-w-0 flex-1" aria-label="Edit task" />
                <input value={editDue} onChange={(event) => setEditDue(event.target.value)} type="date" className="field w-40" aria-label="Edit due date" />
                <button
                  type="button"
                  className="btn text-xs"
                  onClick={() => {
                    const text = editBody.trim();
                    if (!text) return;
                    void onUpdate(id, text, editDue).then((ok) => {
                      if (ok) setEditing(null);
                    });
                  }}
                >
                  Save
                </button>
                <button type="button" className="btn-outline text-xs" onClick={() => setEditing(null)}>
                  Cancel
                </button>
              </li>
            );
          }
          return (
            <li key={id} className="flex items-center gap-3 rounded-lg border border-zinc-200 bg-white px-3 py-2 text-sm">
              <button
                type="button"
                role="checkbox"
                aria-checked={finished}
                aria-label={finished ? `Reopen ${String(task.body)}` : `Complete ${String(task.body)}`}
                onClick={() => void onDone(id, !finished)}
                className={`grid h-5 w-5 shrink-0 place-items-center rounded border ${finished ? "border-zinc-900 bg-zinc-900 text-white" : "border-zinc-300 bg-white text-zinc-300"}`}
              >
                <svg viewBox="0 0 24 24" className="h-3.5 w-3.5" aria-hidden="true">
                  <path d="M5 12.5 9.2 17 19 7" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              </button>
              <span className="min-w-0 flex-1">
                <span className={`block truncate ${finished ? "text-zinc-400 line-through" : "text-zinc-900"}`}>{String(task.body)}</span>
                {dueOn ? <span className={`text-[11px] ${late ? "text-rose-600" : "text-zinc-500"}`}>Due {dueOn}</span> : null}
              </span>
              <button
                type="button"
                className="inline-flex h-8 w-8 items-center justify-center rounded-md text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900"
                aria-label={`Edit ${String(task.body)}`}
                onClick={() => {
                  setEditing(id);
                  setEditBody(String(task.body ?? ""));
                  setEditDue(dueOn);
                }}
              >
                <AdminIcon name="pencil" size={14} />
              </button>
              <button
                type="button"
                className="inline-flex h-8 w-8 items-center justify-center rounded-md text-zinc-500 hover:bg-red-50 hover:text-red-700"
                aria-label={`Delete ${String(task.body)}`}
                onClick={() => void onDelete(id)}
              >
                <AdminIcon name="trash" size={14} />
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

