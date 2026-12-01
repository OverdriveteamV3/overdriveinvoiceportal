import { JOB_PROGRESS_STEPS, jobProgressIndex } from "@/lib/crm/portal-decisions";

export default function JobProgress({ stage, es = false }: { stage: string; es?: boolean }) {
  const current = jobProgressIndex(stage);
  if (current === null) return null;
  const width = Math.round(((current + 1) / JOB_PROGRESS_STEPS.length) * 100);
  return (
    <div className="od-job-progress">
      <div className="od-job-progress-track" aria-hidden>
        <span style={{ width: `${width}%` }} />
      </div>
      <ol aria-label={es ? "Progreso del trabajo" : "Job progress"}>
        {JOB_PROGRESS_STEPS.map((step, index) => (
          <li key={step.id} className={index < current ? "is-done" : index === current ? "is-now" : ""}>
            {es ? step.es : step.en}
          </li>
        ))}
      </ol>
    </div>
  );
}
