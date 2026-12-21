import { PIPELINE_COLUMNS } from "@/lib/crm/pipeline-map";

export type PipelineTask = { id: string; label: string };

export const PIPELINE_TASKS: Record<string, PipelineTask[]> = {
  new: [
    { id: "reached", label: "Reached the client" },
    { id: "project", label: "Confirmed the project" },
    { id: "budget", label: "Noted the budget" },
  ],
  qualified: [
    { id: "contact", label: "Verified the contact" },
    { id: "scope", label: "Confirmed the scope" },
    { id: "timeline", label: "Confirmed the timeline" },
  ],
  discovery: [
    { id: "goals", label: "Captured the goals" },
    { id: "files", label: "Listed the required files" },
    { id: "limits", label: "Noted the constraints" },
  ],
  quote: [
    { id: "priced", label: "Priced the work" },
    { id: "draft", label: "Saved the draft" },
    { id: "reviewed", label: "Reviewed the quote" },
  ],
  negotiation: [
    { id: "changes", label: "Logged the changes" },
    { id: "price", label: "Agreed the price" },
    { id: "terms", label: "Reviewed the terms" },
  ],
  won: [
    { id: "agreement", label: "Recorded the agreement" },
    { id: "deposit", label: "Confirmed the deposit" },
    { id: "kickoff", label: "Scheduled kickoff" },
  ],
  lost: [
    { id: "reason", label: "Recorded the reason" },
    { id: "notified", label: "Notified the client" },
  ],
};

/** Projects view — one checklist from start through finish (not the sales pipeline). */
export const PRODUCTION_JOB_TASKS: PipelineTask[] = [
  { id: "start_handoff", label: "Handoff complete (won job → production)" },
  { id: "start_email", label: "Client acceptance & payment email sent" },
  { id: "start_kickoff", label: "Kickoff scheduled" },
  { id: "start_onboarding", label: "Client onboarding complete" },
  { id: "build_work", label: "Design & development done" },
  { id: "build_qa", label: "Internal QA passed" },
  { id: "review_signoff", label: "Client review signed off" },
  { id: "finish_launch", label: "Final payment, launch & job closed" },
];

export const PRODUCTION_JOB_TASK_IDS = new Set(PRODUCTION_JOB_TASKS.map((task) => task.id));

function taskList(value: unknown): PipelineTask[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry) => {
    if (!entry || typeof entry !== "object") return [];
    const task = entry as { id?: unknown; label?: unknown };
    const id = String(task.id ?? "").trim().slice(0, 40);
    const label = String(task.label ?? "").trim().slice(0, 120);
    if (!id || !label) return [];
    return [{ id, label }];
  });
}

export function pipelinePhasePlan(data: Record<string, unknown> | null | undefined) {
  const tasks: Record<string, PipelineTask[]> = { ...PIPELINE_TASKS };
  const stored =
    data?.phases && typeof data.phases === "object" && !Array.isArray(data.phases)
      ? (data.phases as Record<string, unknown>)
      : {};
  for (const key of Object.keys(stored)) {
    if (!Array.isArray(stored[key])) continue;
    tasks[key.slice(0, 40)] = taskList(stored[key]).slice(0, 24);
  }
  const custom = Array.isArray(data?.custom)
    ? data.custom.flatMap((entry) => {
        if (!entry || typeof entry !== "object") return [];
        const phase = entry as { id?: unknown; label?: unknown };
        const id = String(phase.id ?? "").trim().slice(0, 40);
        const label = String(phase.label ?? "").trim().slice(0, 40);
        if (!id || !label) return [];
        return [{ id, label }];
      })
    : [];
  const labels = new Map<string, string>([
    ...PIPELINE_COLUMNS.map((column) => [column.id, column.label] as const),
    ...custom.map((phase) => [phase.id, phase.label] as const),
  ]);
  const seen = new Set<string>();
  const order = [
    ...(Array.isArray(data?.order) ? data.order.map((id) => String(id)) : PIPELINE_COLUMNS.map((column) => column.id)),
    ...custom.map((phase) => phase.id),
    ...Object.keys(tasks),
  ].filter((id) => {
    if (!id || seen.has(id)) return false;
    seen.add(id);
    return true;
  });
  return order
    .map((id) => ({ id, label: labels.get(id) ?? id, tasks: tasks[id] ?? [] }))
    .filter((phase) => phase.tasks.length > 0);
}
