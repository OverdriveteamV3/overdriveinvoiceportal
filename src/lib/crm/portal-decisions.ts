import type { PortalAlert } from "@/lib/crm/portal-demo-projects";

export const JOB_PROGRESS_STEPS = [
  { id: "submitted", en: "Submitted", es: "Enviada" },
  { id: "review", en: "Review", es: "Revisión" },
  { id: "quote", en: "Quote", es: "Cotización" },
  { id: "approved", en: "Approved", es: "Aprobada" },
  { id: "building", en: "Building", es: "En curso" },
  { id: "delivery", en: "Delivery", es: "Entrega" },
] as const;

export function jobProgressIndex(stage: string): number | null {
  if (!stage || stage === "new_lead" || stage === "closed_lost" || stage === "on_hold" || stage === "cancelled") {
    return null;
  }
  if (stage === "qualification" || stage === "discovery") return 1;
  if (stage === "quote_preparation" || stage === "quote_sent" || stage === "negotiation") return 2;
  if (
    stage === "accepted_pending" ||
    stage === "closed_won" ||
    stage === "awaiting_onboarding" ||
    stage === "ready_for_kickoff" ||
    stage === "scheduled"
  ) {
    return 3;
  }
  if (stage === "design" || stage === "development" || stage === "internal_qa") return 4;
  if (
    stage === "client_review" ||
    stage === "revisions" ||
    stage === "awaiting_final_payment" ||
    stage === "ready_to_launch" ||
    stage === "delivered" ||
    stage === "support"
  ) {
    return 5;
  }
  return null;
}

export function portalDecisionAlerts(
  notes: Array<{ id: string; body: string; createdAt?: string }>,
  es: boolean
): PortalAlert[] {
  const alerts: PortalAlert[] = [];
  for (const note of notes) {
    const [head, ...rest] = note.body.split("\n");
    const accepted = head.startsWith("[portal:accepted] ");
    const declined = head.startsWith("[portal:declined] ");
    if (!accepted && !declined) continue;
    const title = head.slice(head.indexOf("] ") + 2).trim() || (es ? "tu solicitud" : "your request");
    const memo = rest.join("\n").trim();
    alerts.push(
      accepted
        ? {
            id: note.id,
            tone: "info",
            title: es ? "Solicitud aceptada" : "Request accepted",
            body: es ? `Aceptamos “${title}”.` : `We accepted “${title}”.`,
            createdAt: note.createdAt,
          }
        : {
            id: note.id,
            tone: "urgent",
            title: es ? "Solicitud rechazada" : "Request declined",
            body: memo
              ? es
                ? `“${title}” no siguió. ${memo}`
                : `“${title}” did not move forward. ${memo}`
              : es
                ? `“${title}” no siguió.`
                : `“${title}” did not move forward.`,
            createdAt: note.createdAt,
          }
    );
  }
  return alerts;
}
