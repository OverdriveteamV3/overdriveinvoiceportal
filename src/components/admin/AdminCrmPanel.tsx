"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import AdminIcon from "@/components/admin/AdminIcons";
import { type CrmView } from "@/components/admin/admin-nav";
import AdminSupportPanel from "@/components/admin/AdminSupportPanel";
import PipelineBoard from "@/components/admin/PipelineBoard";
import { formatCents } from "@/lib/crm/money";
import { columnForStage, PIPELINE_COLUMNS } from "@/lib/crm/pipeline-map";
import { pipelinePhasePlan, type PipelineTask } from "@/lib/crm/pipeline-tasks";
import { JOB_PROGRESS_STEPS, jobProgressIndex } from "@/lib/crm/portal-decisions";
import { revisionMeter } from "@/lib/crm/revisions";
import {
  PROJECT_STAGE_LABELS,
  onboardingPercent,
  type ProjectStage,
  type SalesStage,
} from "@/lib/crm/stages";
import { fetchRecordById } from "@/lib/storage/dbClient";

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
  const [pipelinePhases, setPipelinePhases] = useState(() => pipelinePhasePlan(null));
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
        const opportunityBody = await readJson(await fetch("/api/crm/opportunities"));
        setOpportunities(opportunityBody.opportunities ?? []);
      } else if (view === "projects") {
        const [projectBody, opportunityBody] = await Promise.all([
          readJson(await fetch("/api/crm/projects")),
          readJson(await fetch("/api/crm/opportunities")),
        ]);
        setProjects(projectBody.projects ?? []);
        setOpportunities(opportunityBody.opportunities ?? []);
        const preset = await fetchRecordById("pipeline-phase-presets").catch(() => null);
        setPipelinePhases(pipelinePhasePlan(preset?.record.data ?? null));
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
      await load(true);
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
        />
      ) : null}

      {!loading && view === "projects" ? (
        <ProjectList
          projects={projects}
          opportunities={opportunities}
          pipelinePhases={pipelinePhases}
          onStage={(id, stage) => post(`/api/crm/projects/${id}`, { action: "stage", stage })}
          onPipeline={(id, checks) => post(`/api/crm/opportunities/${id}`, { action: "pipeline", checks })}
          onOnboarding={(id, itemId, state) =>
            post(`/api/crm/projects/${id}`, { action: "onboarding", itemId, state })
          }
          onNote={(id, itemId, notes) =>
            post(`/api/crm/projects/${id}`, { action: "onboarding-note", itemId, notes })
          }
          onRevision={(projectId, title) => post("/api/crm/revisions", { projectId, title, body: title })}
          onAcceptRevision={(id) => post(`/api/crm/revisions/${id}`, { action: "accept" })}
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

const DELIVERY_GROUPS: Array<{ title: string; stages: ProjectStage[] }> = [
  { title: "Start", stages: ["awaiting_onboarding", "ready_for_kickoff", "scheduled"] },
  { title: "Build", stages: ["design", "development", "internal_qa"] },
  { title: "Review", stages: ["client_review", "revisions"] },
  { title: "Finish", stages: ["awaiting_final_payment", "ready_to_launch", "delivered", "support"] },
];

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

function pipelineWork(opportunity: Opportunity | undefined) {
  const pipeline =
    opportunity?.intake && typeof opportunity.intake.pipeline === "object" && opportunity.intake.pipeline
      ? (opportunity.intake.pipeline as { checks?: unknown; tasks?: unknown })
      : null;
  const checks: Record<string, string[]> = {};
  if (pipeline?.checks && typeof pipeline.checks === "object" && !Array.isArray(pipeline.checks)) {
    for (const [key, value] of Object.entries(pipeline.checks as Record<string, unknown>)) {
      if (Array.isArray(value)) checks[key] = value.map(String);
    }
  }
  const tasks: Record<string, PipelineTask[]> = {};
  if (pipeline?.tasks && typeof pipeline.tasks === "object" && !Array.isArray(pipeline.tasks)) {
    for (const [key, value] of Object.entries(pipeline.tasks as Record<string, unknown>)) {
      if (!Array.isArray(value)) continue;
      tasks[key] = value.flatMap((entry) => {
        if (!entry || typeof entry !== "object") return [];
        const task = entry as { id?: unknown; label?: unknown };
        const id = String(task.id ?? "");
        const label = String(task.label ?? "");
        return id && label ? [{ id, label }] : [];
      });
    }
  }
  return { checks, tasks };
}

function opportunityForProject(project: Record<string, unknown>, opportunities: Opportunity[]) {
  const order = project.orders as { opportunity_id?: string } | Array<{ opportunity_id?: string }> | null;
  const linked = Array.isArray(order) ? order[0] : order;
  const opportunityId = String(linked?.opportunity_id ?? "");
  if (opportunityId) return opportunities.find((row) => row.id === opportunityId);
  const title = String(project.name ?? "").trim().toLowerCase();
  return opportunities.find((row) => row.title.trim().toLowerCase() === title);
}

function ProjectCard({
  project,
  pipelinePhases,
  opportunity,
  onStage,
  onOnboarding,
  onOpenNote,
  onRevision,
  onAcceptRevision,
  onPipeline,
}: {
  project: Record<string, unknown>;
  pipelinePhases: Array<{ id: string; label: string; tasks: PipelineTask[] }>;
  opportunity?: Opportunity;
  onStage: (id: string, stage: string) => void;
  onOnboarding: (projectId: string, itemId: string, state: string) => void;
  onOpenNote: (projectId: string, item: OnboardingItem) => void;
  onRevision: (projectId: string, title: string) => void;
  onAcceptRevision: (id: string) => void;
  onPipeline: (opportunityId: string, checks: Record<string, string[]>) => void;
}) {
  const [open, setOpen] = useState(false);
  const id = String(project.id);
  const items = (project.onboarding_items as OnboardingItem[]) ?? [];
  const rounds = (project.revision_rounds as RevisionRound[]) ?? [];
  const progress = onboardingPercent(items);
  const meter = revisionMeter(Number(project.rounds_used ?? 0), Number(project.revision_allowance ?? 3));
  const stage = String(project.stage) as ProjectStage;
  const stageLabel = PROJECT_STAGE_LABELS[stage] ?? String(project.stage);
  const client = project.clients as ProjectClient | null;
  const companyName = client?.company_name?.trim() ?? "";
  const personName = client?.display_name?.trim() ?? "";
  const clientName = companyName || personName || "Client";
  const projectName = String(project.name);
  const path = DELIVERY_GROUPS.flatMap((group) => group.stages);
  const place = path.indexOf(stage);
  const openTasks = items.filter((item) => item.required && item.state !== "complete" && item.state !== "not_applicable").length;
  const openRounds = rounds.filter((round) => round.state === "submitted" || round.state === "clarification_needed");
  const pipeline = pipelineWork(opportunity);
  const pipelineLists = pipelinePhases.map((phase) => ({
    ...phase,
    tasks: pipeline.tasks[phase.id] ?? phase.tasks,
    done: new Set(pipeline.checks[phase.id] ?? []),
  }));

  function toggleDelivery(value: ProjectStage) {
    const index = path.indexOf(value);
    if (index < 0) return;
    if (place === index) {
      const previous = path[index - 1];
      if (previous) onStage(id, previous);
      return;
    }
    onStage(id, value);
  }

  return (
    <article className="overflow-hidden rounded-2xl border border-zinc-200 bg-white">
      <header>
        <button
          type="button"
          className="flex w-full items-center gap-3 px-4 py-3 text-left"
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
            <p className="text-xs tabular-nums text-zinc-700">{openTasks === 0 ? "Onboarding done" : `${openTasks} open`}</p>
          </div>
          <span className="text-sm text-zinc-400" aria-hidden>{open ? "−" : "+"}</span>
        </button>
      </header>
      {open ? (
      <>
      <div className="h-1 bg-zinc-100" aria-hidden>
        <div className="h-full bg-zinc-900" style={{ width: `${progress.percent}%` }} />
      </div>

      <section>
        <div className="flex items-center justify-between px-4 pb-1 pt-3">
          <h4 className="text-[11px] font-semibold uppercase tracking-wide text-zinc-500">Pipeline</h4>
          <span className="text-[11px] tabular-nums text-zinc-500">
            {pipelineLists.reduce((sum, phase) => sum + [...phase.done].length, 0)} of{" "}
            {pipelineLists.reduce((sum, phase) => sum + phase.tasks.length, 0)}
          </span>
        </div>
        {pipelineLists.map((phase) => (
          <div key={phase.id}>
            <p className="px-4 pt-2 text-[10px] font-semibold uppercase tracking-wide text-zinc-400">{phase.label}</p>
            <ul className="divide-y divide-zinc-100">
              {phase.tasks.map((task) => {
                const checked = phase.done.has(task.id);
                return (
                  <TaskCheck
                    key={task.id}
                    checked={checked}
                    disabled={!opportunity}
                    label={task.label}
                    detail={phase.label}
                    onToggle={() => {
                      if (!opportunity) return;
                      const next: Record<string, string[]> = {};
                      for (const [key, value] of Object.entries(pipeline.checks)) next[key] = [...value];
                      const current = new Set(next[phase.id] ?? []);
                      if (checked) current.delete(task.id);
                      else current.add(task.id);
                      next[phase.id] = [...current];
                      onPipeline(opportunity.id, next);
                    }}
                  />
                );
              })}
            </ul>
          </div>
        ))}
      </section>

      <section className="border-t border-zinc-100">
        <div className="flex items-center justify-between px-4 pb-1 pt-3">
          <h4 className="text-[11px] font-semibold uppercase tracking-wide text-zinc-500">Onboarding</h4>
          <span className="text-[11px] tabular-nums text-zinc-500">{progress.complete} of {progress.total}</span>
        </div>
        <ul className="divide-y divide-zinc-100">
          {items.map((item) => {
            const checked = item.state === "complete";
            const skipped = item.state === "not_applicable";
            return (
              <TaskCheck
                key={item.id}
                checked={checked}
                label={item.label}
                detail={skipped ? "Skipped" : item.required ? "Required" : "Optional"}
                hasNotes={Boolean(item.notes?.trim())}
                noteLabel={item.notes?.trim() ? `Notes for ${item.label}` : `Add notes for ${item.label}`}
                onNote={() => onOpenNote(id, item)}
                onToggle={() => onOnboarding(id, item.id, checked || skipped ? "not_requested" : "complete")}
                trailing={
                  !item.required && !checked && !skipped ? (
                    <button
                      type="button"
                      className="shrink-0 text-[11px] font-medium text-zinc-500 hover:text-zinc-900"
                      onClick={() => onOnboarding(id, item.id, "not_applicable")}
                    >
                      Skip
                    </button>
                  ) : null
                }
              />
            );
          })}
        </ul>
      </section>

      <section className="border-t border-zinc-100">
        <div className="flex items-center justify-between gap-3 px-4 pb-1 pt-3">
          <h4 className="text-[11px] font-semibold uppercase tracking-wide text-zinc-500">Delivery</h4>
          <span className="flex gap-3">
            <button type="button" className="text-[11px] font-medium text-zinc-500 hover:text-zinc-900" onClick={() => onStage(id, "on_hold")}>
              Hold
            </button>
            <button type="button" className="text-[11px] font-medium text-zinc-500 hover:text-red-700" onClick={() => onStage(id, "cancelled")}>
              Cancel
            </button>
          </span>
        </div>
        {DELIVERY_GROUPS.map((group) => (
          <div key={group.title}>
            <p className="px-4 pt-2 text-[10px] font-semibold uppercase tracking-wide text-zinc-400">{group.title}</p>
            <ul className="divide-y divide-zinc-100">
              {group.stages.map((value) => {
                const index = path.indexOf(value);
                const checked = place >= 0 && index <= place;
                return (
                  <TaskCheck
                    key={value}
                    checked={checked}
                    label={PROJECT_STAGE_LABELS[value]}
                    detail={stage === value ? "Current" : checked ? "Done" : "Upcoming"}
                    onToggle={() => toggleDelivery(value)}
                  />
                );
              })}
            </ul>
          </div>
        ))}
      </section>

      <section className="border-t border-zinc-100">
        <div className="flex items-center justify-between px-4 pb-1 pt-3">
          <h4 className="text-[11px] font-semibold uppercase tracking-wide text-zinc-500">Revisions</h4>
          <span className="text-[11px] tabular-nums text-zinc-500">{meter.remaining} of {meter.allowance} left</span>
        </div>
        {rounds.length === 0 ? (
          <p className="px-4 py-2 text-sm text-zinc-500">No revision requests yet.</p>
        ) : (
          <ul className="divide-y divide-zinc-100">
            {rounds.map((round) => {
              const checked = round.state === "accepted" || round.state === "in_progress" || round.state === "delivered" || round.state === "closed";
              const canAccept = round.state === "submitted" || round.state === "clarification_needed";
              return (
                <TaskCheck
                  key={round.id}
                  checked={checked}
                  disabled={!canAccept}
                  label={round.title}
                  detail={`${round.kind} · ${round.state.replaceAll("_", " ")}`}
                  onToggle={() => onAcceptRevision(round.id)}
                />
              );
            })}
          </ul>
        )}
        {openRounds.length > 0 ? (
          <p className="px-4 pb-1 text-[11px] text-zinc-500">{openRounds.length} waiting. Check one to accept the round.</p>
        ) : null}
        <form
          className="flex gap-2 px-4 py-3"
          onSubmit={(event) => {
            event.preventDefault();
            const title = String(new FormData(event.currentTarget).get("title") ?? "").trim();
            if (!title) return;
            onRevision(id, title);
            event.currentTarget.reset();
          }}
        >
          <input name="title" required className="field" placeholder="What should be reviewed?" aria-label="Revision request" />
          <button className="btn shrink-0 text-xs" type="submit">Add</button>
        </form>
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

const PIPELINE_BAR = ["bg-sky-400", "bg-violet-400", "bg-amber-400", "bg-blue-500", "bg-orange-400", "bg-emerald-500", "bg-zinc-400"];

function PipelineOverview({
  opportunities,
  projects,
}: {
  opportunities: Opportunity[];
  projects: Array<Record<string, unknown>>;
}) {
  const live = opportunities.filter((row) => !row.archived_at);
  const columnCounts = PIPELINE_COLUMNS.map((column) => ({
    ...column,
    count: live.filter((row) => columnForStage(row.stage) === column.id).length,
  }));
  const total = live.length;
  const stepCounts = JOB_PROGRESS_STEPS.map(() => 0);
  let newest = 0;
  let lost = 0;
  const delivery = projects
    .map((project) => String(project.stage))
    .filter((stage) => {
      const index = jobProgressIndex(stage);
      return index !== null && index >= 4;
    })
    .sort((left, right) => (jobProgressIndex(right) ?? 0) - (jobProgressIndex(left) ?? 0));
  for (const row of live) {
    if (row.stage === "closed_lost") {
      lost += 1;
      continue;
    }
    if (row.stage === "new_lead") {
      newest += 1;
      continue;
    }
    const advanced = row.stage === "accepted_pending" || row.stage === "closed_won" ? delivery.shift() : undefined;
    const index = jobProgressIndex(advanced || row.stage);
    if (index === null) newest += 1;
    else stepCounts[index] += 1;
  }
  return (
    <section className="overflow-hidden rounded-2xl border border-zinc-200 bg-white">
      <div className="flex items-end justify-between gap-3 px-4 pt-4">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-zinc-500">All jobs</p>
          <p className="mt-1 text-2xl font-bold leading-none tabular-nums text-zinc-900">{total}</p>
        </div>
        <p className="text-[11px] text-zinc-500">
          {newest} in New · {lost} lost
        </p>
      </div>
      <div className="mt-3 flex h-2 overflow-hidden bg-zinc-100" aria-hidden>
        {columnCounts.map((column, index) => (
          <div
            key={column.id}
            className={PIPELINE_BAR[index] ?? "bg-zinc-300"}
            style={{ width: total > 0 ? `${(column.count / total) * 100}%` : "0%" }}
          />
        ))}
      </div>
      <div className="grid grid-cols-2 gap-3 px-4 py-3 sm:grid-cols-4 lg:grid-cols-7">
        {columnCounts.map((column, index) => (
          <div key={column.id}>
            <p className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wide text-zinc-500">
              <span className={`h-2 w-2 rounded-full ${PIPELINE_BAR[index] ?? "bg-zinc-300"}`} />
              {column.label}
            </p>
            <p className="mt-1 text-lg font-semibold tabular-nums leading-none text-zinc-900">{column.count}</p>
          </div>
        ))}
      </div>
      <ol className="grid grid-cols-3 gap-2 border-t border-zinc-100 px-4 py-3 sm:grid-cols-6" aria-label="All jobs by progress">
        {JOB_PROGRESS_STEPS.map((step, index) => (
          <li key={step.id}>
            <p className="text-[10px] font-semibold uppercase tracking-wide text-zinc-400">{step.en}</p>
            <p className="text-sm font-semibold tabular-nums text-zinc-900">{stepCounts[index]}</p>
          </li>
        ))}
      </ol>
    </section>
  );
}

function ProjectList({
  projects,
  opportunities,
  pipelinePhases,
  onStage,
  onOnboarding,
  onNote,
  onRevision,
  onAcceptRevision,
  onPipeline,
}: {
  projects: Array<Record<string, unknown>>;
  opportunities: Opportunity[];
  pipelinePhases: Array<{ id: string; label: string; tasks: PipelineTask[] }>;
  onStage: (id: string, stage: string) => void;
  onOnboarding: (projectId: string, itemId: string, state: string) => void;
  onNote: (projectId: string, itemId: string, notes: string) => Promise<boolean>;
  onRevision: (projectId: string, title: string) => void;
  onAcceptRevision: (id: string) => void;
  onPipeline: (opportunityId: string, checks: Record<string, string[]>) => void;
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
      <PipelineOverview opportunities={opportunities} projects={projects} />
      <section className="divide-y divide-zinc-100 overflow-hidden rounded-2xl border border-zinc-200 bg-white">
        {projects.map((project) => (
          <ProjectStatus key={String(project.id)} project={project} />
        ))}
      </section>
      {projects.map((project) => (
        <ProjectCard
          key={String(project.id)}
          project={project}
          pipelinePhases={pipelinePhases}
          opportunity={opportunityForProject(project, opportunities)}
          onStage={onStage}
          onOnboarding={onOnboarding}
          onRevision={onRevision}
          onAcceptRevision={onAcceptRevision}
          onPipeline={onPipeline}
          onOpenNote={(projectId, item) => {
            setNoteProjectId(projectId);
            setNoteTarget(item);
            setNotePages(splitNotePages(item.notes ?? ""));
            setNotePage(0);
          }}
        />
      ))}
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

