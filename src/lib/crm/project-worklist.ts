import { PRODUCTION_JOB_TASKS } from "@/lib/crm/pipeline-tasks";
import { PROJECT_STAGE_LABELS, type ProjectStage } from "@/lib/crm/stages";

export const OPEN_PROJECT_ARCHIVE_EVENT = "open-project-archive";

export type ProjectWorklistBucket = "active" | "finished" | "paused" | "canceled";

export const PRODUCTION_FINISH_TASK_ID = "finish_launch";

export function projectWorklistBucket(stage: string): ProjectWorklistBucket {
  if (stage === "on_hold") return "paused";
  if (stage === "cancelled") return "canceled";
  if (stage === "delivered" || stage === "support") return "finished";
  return "active";
}

export function isProductionJobComplete(checks: ReadonlyArray<string>): boolean {
  const set = new Set(checks);
  if (set.has(PRODUCTION_FINISH_TASK_ID)) return true;
  return PRODUCTION_JOB_TASKS.every((task) => set.has(task.id));
}

export function projectStageLabel(stage: string): string {
  if ((PROJECT_STAGE_LABELS as Record<string, string>)[stage]) {
    return PROJECT_STAGE_LABELS[stage as ProjectStage];
  }
  return stage.replaceAll("_", " ");
}