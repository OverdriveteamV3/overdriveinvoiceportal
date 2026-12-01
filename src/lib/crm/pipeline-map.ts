import type { SalesStage } from "@/lib/crm/stages";

export const LIFECYCLES = [
  "draft",
  "submitted",
  "in_review",
  "needs_info",
  "quote_sent",
  "negotiating",
  "accepted",
  "verification_call",
  "deposit_pending",
  "deposit_paid",
  "onboarding",
  "in_development",
  "in_review_rounds",
  "final_approval",
  "balance_due",
  "balance_paid",
  "launched",
  "handoff",
  "completed",
  "denied",
  "declined_by_client",
  "expired",
  "paused",
  "cancelled",
] as const;

export type Lifecycle = (typeof LIFECYCLES)[number];

export type PipelineLane = "pending" | "approved" | "negotiations" | "denied";

const FORWARD: Lifecycle[] = [
  "draft",
  "submitted",
  "in_review",
  "quote_sent",
  "negotiating",
  "accepted",
  "verification_call",
  "deposit_pending",
  "deposit_paid",
  "onboarding",
  "in_development",
  "in_review_rounds",
  "final_approval",
  "balance_due",
  "balance_paid",
  "launched",
  "handoff",
  "completed",
];

const OFF_RAMPS: Lifecycle[] = ["denied", "declined_by_client", "expired", "paused", "cancelled"];

const APPROVED = new Set<Lifecycle>([
  "accepted",
  "verification_call",
  "deposit_pending",
  "deposit_paid",
  "onboarding",
  "in_development",
  "in_review_rounds",
  "final_approval",
  "balance_due",
  "balance_paid",
  "launched",
  "handoff",
  "completed",
]);

const DENIED = new Set<Lifecycle>(["denied", "declined_by_client", "expired", "cancelled"]);

export function isLifecycle(value: string): value is Lifecycle {
  return (LIFECYCLES as readonly string[]).includes(value);
}

export function canTransition(from: string, to: string): boolean {
  if (!from || from === to) return true;
  if (!isLifecycle(from) || !isLifecycle(to)) return false;
  if (OFF_RAMPS.includes(to) && from !== "completed") return true;
  if (from === "needs_info" && (to === "in_review" || to === "submitted")) return true;
  if (from === "paused" && to !== "draft") return true;
  if (from === "negotiating" && (to === "quote_sent" || to === "accepted" || to === "in_review")) return true;
  const start = FORWARD.indexOf(from);
  const end = FORWARD.indexOf(to);
  if (start === -1 || end === -1) return false;
  return end > start;
}

export function assertTransition(from: string, to: string): void {
  if (!canTransition(from, to)) {
    throw new Error(`Cannot move from ${from || "start"} to ${to}.`);
  }
}

export const PIPELINE_COLUMNS = [
  { id: "new", label: "New", stage: "new_lead" },
  { id: "qualified", label: "Verify", stage: "qualification" },
  { id: "discovery", label: "Discovery", stage: "discovery" },
  { id: "quote", label: "Quote", stage: "quote_preparation" },
  { id: "negotiation", label: "Negotiation", stage: "negotiation" },
  { id: "won", label: "Won", stage: "accepted_pending" },
  { id: "lost", label: "Lost", stage: "closed_lost" },
] as const;

export type PipelineColumnId = (typeof PIPELINE_COLUMNS)[number]["id"];

const STAGE_COLUMN: Record<SalesStage, PipelineColumnId> = {
  new_lead: "new",
  qualification: "qualified",
  discovery: "discovery",
  quote_preparation: "quote",
  quote_sent: "quote",
  negotiation: "negotiation",
  accepted_pending: "won",
  closed_won: "won",
  closed_lost: "lost",
};

export function columnForStage(stage: string): PipelineColumnId {
  if (stage in STAGE_COLUMN) return STAGE_COLUMN[stage as SalesStage];
  return "new";
}

export function stageForColumn(column: PipelineColumnId): SalesStage {
  return PIPELINE_COLUMNS.find((item) => item.id === column)?.stage ?? "new_lead";
}

export function laneFor(input: { lifecycle?: string | null; stage: string }): PipelineLane {
  const life = input.lifecycle ?? "";
  if (life === "negotiating" || input.stage === "negotiation") return "negotiations";
  if ((isLifecycle(life) && DENIED.has(life)) || input.stage === "closed_lost") return "denied";
  if (
    (isLifecycle(life) && APPROVED.has(life)) ||
    input.stage === "accepted_pending" ||
    input.stage === "closed_won"
  ) {
    return "approved";
  }
  return "pending";
}

export function lifecycleForSalesStage(stage: SalesStage | string, current = ""): string {
  if (stage === "new_lead") {
    if (current === "draft") return "draft";
    if (isLifecycle(current) && DENIED.has(current)) return "submitted";
    return current || "submitted";
  }
  if (stage === "qualification" || stage === "discovery" || stage === "quote_preparation") {
    return "in_review";
  }
  if (stage === "quote_sent") return "quote_sent";
  if (stage === "negotiation") return "negotiating";
  if (stage === "accepted_pending") return "accepted";
  if (stage === "closed_won") {
    return APPROVED.has(current as Lifecycle) && current !== "accepted" ? current : "deposit_paid";
  }
  if (stage === "closed_lost") return current === "declined_by_client" ? current : "denied";
  return current;
}

export function addBusinessDays(start: Date, days: number, holidays: string[] = []): string {
  const skip = new Set(holidays);
  const date = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), start.getUTCDate()));
  let left = Math.max(0, days);
  while (left > 0) {
    date.setUTCDate(date.getUTCDate() + 1);
    const iso = date.toISOString().slice(0, 10);
    const day = date.getUTCDay();
    if (day === 0 || day === 6 || skip.has(iso)) continue;
    left -= 1;
  }
  return date.toISOString().slice(0, 10);
}
