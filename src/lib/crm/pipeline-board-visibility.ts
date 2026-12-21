/** Lifecycles hidden from the pipeline board once a job leaves active sales (see PipelineBoard). */
export const PIPELINE_BOARD_HIDDEN_LIFECYCLES = new Set([
  "onboarding",
  "deposit_paid",
  "balance_paid",
]);

export type PipelineBoardOpportunity = {
  id: string;
  archived_at: string | null;
  lifecycle?: string | null;
};

export function inProductionFromProjectRows(
  projects: Array<{
    orders?:
      | { opportunity_id?: string | null }
      | Array<{ opportunity_id?: string | null }>
      | null;
  }>
): Set<string> {
  const inProduction = new Set<string>();
  for (const project of projects) {
    const linked = project.orders;
    const order = Array.isArray(linked) ? linked[0] : linked;
    const opportunityId = order?.opportunity_id;
    if (opportunityId) inProduction.add(String(opportunityId));
  }
  return inProduction;
}

export function shouldShowOnPipelineBoard(
  row: PipelineBoardOpportunity,
  inProduction: Set<string>
): boolean {
  if (row.archived_at) return false;
  if (inProduction.has(String(row.id))) return false;
  const lifecycle = String(row.lifecycle ?? "");
  if (PIPELINE_BOARD_HIDDEN_LIFECYCLES.has(lifecycle)) return false;
  return true;
}