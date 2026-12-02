"use client";

import Link from "next/link";
import { useMemo, useState, useTransition, type CSSProperties } from "react";
import AccountMenu from "@/components/portal/AccountMenu";
import DepositCheckout from "@/components/portal/DepositCheckout";
import LanguageToggle from "@/components/home/LanguageToggle";
import PortalHistory from "@/components/portal/PortalHistory";
import PortalMessages from "@/components/portal/PortalMessages";
import ProjectCard from "@/components/portal/ProjectCard";
import WorkflowTips from "@/components/portal/WorkflowTips";
import type { PortalQuoteView } from "@/lib/crm/db";
import JobProgress from "@/components/portal/JobProgress";
import { jobProgressIndex } from "@/lib/crm/portal-decisions";
import {
  isCompletedProject,
  isCurrentProject,
  type PortalAlert,
  type PortalProjectCard,
  UI_DEMO_PROJECTS,
  UI_HISTORY_PROJECTS,
} from "@/lib/crm/portal-demo-projects";
import { formatCents } from "@/lib/crm/money";
import type { PortalQuoteDraft } from "@/lib/quote/store";
import "./portal-dashboard.css";

type Account = {
  name: string;
  email: string;
  avatarUrl: string | null;
};

type Props = {
  locale: "en" | "es";
  account: Account;
  liveProjects: PortalProjectCard[];
  hasSeededDemos: boolean;
  quoteOffers?: PortalQuoteView[];
  quoteDrafts?: PortalQuoteDraft[];
  decisionAlerts?: PortalAlert[];
  checkoutReturned?: boolean;
};

function ProjectThread({ opportunityId, es }: { opportunityId: string; es: boolean }) {
  const [body, setBody] = useState("");
  const [note, setNote] = useState("");
  const [slots, setSlots] = useState<string[]>([]);
  return (
    <div>
      <button
        type="button"
        onClick={async () => {
          const response = await fetch(`/api/portal/appointments?opportunityId=${opportunityId}`);
          const payload = (await response.json()) as { slots?: string[]; error?: string };
          setSlots(payload.slots ?? []);
          if (payload.error) setNote(payload.error);
        }}
      >
        {es ? "Ver horarios" : "See call slots"}
      </button>
      {slots.map((slot) => (
        <button
          key={slot}
          type="button"
          onClick={async () => {
            const response = await fetch("/api/portal/appointments", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ opportunityId, startsAt: slot }),
            });
            const payload = (await response.json()) as { error?: string };
            setNote(response.ok ? (es ? "Horario pedido." : "Slot requested.") : payload.error || "Could not book.");
          }}
        >
          {new Date(slot).toLocaleString()}
        </button>
      ))}
      <label>
        {es ? "Mensaje al equipo" : "Message the team"}
        <textarea value={body} onChange={(event) => setBody(event.target.value)} />
      </label>
      <button
        type="button"
        onClick={async () => {
          const response = await fetch("/api/portal/messages", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ opportunityId, body }),
          });
          const payload = (await response.json()) as { error?: string };
          setNote(response.ok ? (es ? "Enviado." : "Sent.") : payload.error || "Could not send.");
          if (response.ok) setBody("");
        }}
      >
        {es ? "Enviar" : "Send"}
      </button>
      {note ? <p>{note}</p> : null}
    </div>
  );
}

function formatPortalActivityDate(iso: string, es: boolean) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleString(es ? "es" : "en-US", {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

function RecentActivity({ alerts, es }: { alerts: PortalAlert[]; es: boolean }) {
  if (alerts.length === 0) return null;
  return (
    <section className="od-activity-card" aria-label={es ? "Actividad reciente" : "Recent activity"}>
      <header>
        <h2>{es ? "Actividad reciente" : "Recent activity"}</h2>
        <p>{es ? "Avisos de tus solicitudes" : "Updates on your requests"}</p>
      </header>
      <ul>
        {alerts.map((alert) => (
          <li key={alert.id} className={alert.tone === "urgent" ? "is-declined" : "is-accepted"}>
            <div>
              <strong>{alert.title}</strong>
              <span>{alert.body}</span>
            </div>
            {alert.createdAt ? (
              <time dateTime={alert.createdAt}>{formatPortalActivityDate(alert.createdAt, es)}</time>
            ) : null}
          </li>
        ))}
      </ul>
    </section>
  );
}

function quoteStatus(offer: PortalQuoteView, es: boolean) {
  if (offer.stage === "closed_lost") return es ? "Rechazada" : "Denied";
  const progress = jobProgressIndex(offer.stage);
  if (progress === null) return es ? "Pendiente" : "Pending";
  if (offer.stage === "quote_sent" || offer.stage === "negotiation" || offer.stage === "quote_preparation") {
    return es ? "Cotización" : "Quote";
  }
  if (progress >= 3) return es ? "Aprobada" : "Approved";
  return es ? "En revisión" : "In review";
}

function QuoteDecisions({ offers, es }: { offers: PortalQuoteView[]; es: boolean }) {
  const [mode, setMode] = useState<"" | "decline" | "negotiate">("");
  const [activeId, setActiveId] = useState("");
  const [memo, setMemo] = useState("");
  const [typedName, setTypedName] = useState("");
  const [message, setMessage] = useState("");
  const [hiddenIds, setHiddenIds] = useState<string[]>([]);
  const [pending, start] = useTransition();
  function removeDenied(offer: PortalQuoteView) {
    const label = offer.title || (es ? "esta cotización" : "this quote");
    if (!window.confirm(es ? `Quitar “${label}” del portal?` : `Remove “${label}” from your portal?`)) return;
    start(async () => {
      setMessage("");
      const response = await fetch("/api/portal/quote-dismiss", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ opportunityId: offer.id }),
      });
      const body = (await response.json()) as { error?: string };
      if (!response.ok) {
        setMessage(body.error || (es ? "No se pudo quitar." : "Could not remove that quote."));
        return;
      }
      setHiddenIds((ids) => [...ids, offer.id]);
    });
  }

  const visible = offers.filter((offer) => !hiddenIds.includes(offer.id));
  if (visible.length === 0) return null;

  function send(offer: PortalQuoteView, decision: "accept" | "decline" | "negotiate") {
    start(async () => {
      setMessage("");
      const response = await fetch("/api/portal/quote-decision", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ opportunityId: offer.id, decision, memo, typedName }),
      });
      const body = (await response.json()) as { error?: string };
      if (!response.ok) {
        setMessage(body.error || "Could not save that decision.");
        return;
      }
      window.location.reload();
    });
  }

  return (
    <section className="od-portal-list" aria-label={es ? "Cotizaciones" : "Quotes"}>
      {visible.map((offer) => {
        const progress = jobProgressIndex(offer.stage);
        const waiting = progress === null && !offer.quote && offer.stage !== "closed_lost";
        const reviewLabel =
          offer.lifecycle === "needs_info"
            ? es
              ? "Falta un detalle"
              : "Needs a detail"
            : es
              ? "En revisión"
              : "In review";
        return (
        <article key={offer.id} className={`od-quote-card${waiting ? " is-pending" : ""}`}>
          {offer.stage === "closed_lost" ? (
            <button
              type="button"
              className="od-quote-remove"
              aria-label={es ? "Quitar cotización rechazada" : "Remove denied quote"}
              disabled={pending}
              onClick={() => removeDenied(offer)}
            >
              <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden>
                <path
                  d="M4 7h16M9 7V5h6v2m-7 0 1 12h6l1-12"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            </button>
          ) : null}
          <div className="od-quote-head">
            <div>
              <p className={`od-quote-status${waiting ? " is-pending" : ""}`}>{quoteStatus(offer, es)}</p>
              <h2>{offer.title}</h2>
              {offer.service ? <p className="od-quote-service">{offer.service}</p> : null}
              {waiting ? (
                <p className="od-quote-next">
                  {es
                    ? "Recibimos la solicitud. El precio aparece aquí cuando enviemos la cotización."
                    : "We have the request. The price appears here when we send the quote."}
                </p>
              ) : progress !== null ? (
                <p className="od-quote-next">
                  {es
                    ? "El trabajo salió de Nuevos. La barra muestra en qué va."
                    : "This job left New. The bar shows how far it has moved."}
                </p>
              ) : null}
            </div>
            {waiting ? (
              <ol className="od-quote-steps" aria-label={es ? "Estado de la cotización" : "Quote status"}>
                <li className="is-done">
                  <span>{es ? "Enviada" : "Submitted"}</span>
                  <strong>{es ? "Recibida" : "Received"}</strong>
                </li>
                <li className="is-now">
                  <span>{es ? "Revisión" : "Review"}</span>
                  <strong>{reviewLabel}</strong>
                </li>
                <li>
                  <span>{es ? "Cotización" : "Quote"}</span>
                  <strong>{es ? "Precio después" : "Price next"}</strong>
                </li>
              </ol>
            ) : progress !== null ? (
              <JobProgress stage={offer.stage} es={es} />
            ) : offer.quote ? (
              <div className="od-quote-amount">
                <span>{es ? "Total" : "Total"}</span>
                <strong>{formatCents(offer.quote.totalCents, offer.quote.currency)}</strong>
                <em>
                  {es ? "Anticipo" : "Deposit"} {formatCents(offer.quote.depositCents, offer.quote.currency)}
                  {offer.quote.expiresOn ? ` · ${es ? "Vence" : "Due"} ${offer.quote.expiresOn}` : ""}
                </em>
              </div>
            ) : null}
          </div>
          {offer.quote ? (
            <div className="od-quote-price">
              {offer.quote.lines.length > 0 ? (
                <ul>
                  {offer.quote.lines.map((line) => (
                    <li key={`${line.service}-${line.quantity}-${line.amountCents}`}>
                      <span>
                        {line.service}
                        {line.quantity > 1 ? ` × ${line.quantity}` : ""}
                      </span>
                      <span>{formatCents(line.amountCents, offer.quote?.currency)}</span>
                    </li>
                  ))}
                </ul>
              ) : null}
              {offer.quote.scope ? <p>{offer.quote.scope}</p> : null}
              {offer.quote.schedule ? <p>{offer.quote.schedule}</p> : null}
              {offer.quote.terms ? <p>{offer.quote.terms}</p> : null}
            </div>
          ) : null}
          {offer.stage === "accepted_pending" ? (
            <DepositCheckout opportunityId={offer.id} es={es} />
          ) : offer.stage === "quote_sent" ? (
            <div className="od-quote-actions">
              <label>
                {es ? "Nombre completo" : "Full name"}
                <input value={typedName} onChange={(event) => setTypedName(event.target.value)} />
              </label>
              <button type="button" disabled={pending || typedName.trim().length < 3} onClick={() => send(offer, "accept")}>
                {es ? "Aceptar y firmar" : "Accept and sign"}
              </button>
              <button type="button" disabled={pending} onClick={() => { setActiveId(offer.id); setMode("decline"); }}>
                {es ? "Rechazar" : "Decline job"}
              </button>
              <button type="button" disabled={pending} onClick={() => { setActiveId(offer.id); setMode("negotiate"); }}>
                {es ? "Negociar" : "Negotiate job"}
              </button>
              {activeId === offer.id && mode ? (
                <>
                  <label>
                    {mode === "decline" ? "Memo" : "Note"}
                    <textarea value={memo} onChange={(event) => setMemo(event.target.value)} />
                  </label>
                  <button type="button" disabled={pending || !memo.trim()} onClick={() => send(offer, mode)}>
                    {es ? "Enviar" : "Send"}
                  </button>
                </>
              ) : null}
            </div>
          ) : offer.stage === "negotiation" ? (
            <p>{es ? "La negociación está con el equipo." : "Negotiation is with the team."}</p>
          ) : offer.stage === "closed_lost" ? (
            <p>{es ? "Esta cotización fue rechazada." : "This quote was declined."}</p>
          ) : null}
          {offer.stage === "quote_sent" || offer.stage === "negotiation" || offer.stage === "accepted_pending" ? (
            <ProjectThread opportunityId={offer.id} es={es} />
          ) : null}
        </article>
        );
      })}
      {message ? <p role="alert">{message}</p> : null}
    </section>
  );
}

export default function PortalDashboard({
  locale,
  account,
  liveProjects,
  hasSeededDemos,
  quoteOffers = [],
  quoteDrafts = [],
  decisionAlerts = [],
  checkoutReturned = false,
}: Props) {
  const es = locale === "es";
  const [view, setView] = useState<"overview" | "history" | "messages">("overview");
  const [showUiDemos, setShowUiDemos] = useState(false);
  const [seedError, setSeedError] = useState("");
  const [seedMessage, setSeedMessage] = useState("");
  const [pending, startTransition] = useTransition();

  const projects = useMemo(() => {
    const live = liveProjects;
    if (!showUiDemos) return live;
    if (hasSeededDemos) return live;
    return [...live, ...UI_DEMO_PROJECTS];
  }, [liveProjects, showUiDemos, hasSeededDemos]);

  const historyProjects = useMemo(() => {
    const liveCompleted = liveProjects.filter(isCompletedProject);
    const liveCurrent = liveProjects.filter(isCurrentProject);
    if (!showUiDemos) return [...liveCurrent, ...liveCompleted];
    if (hasSeededDemos) {
      // Seeded demos may not include completed ones yet — keep history demos available.
      const hasCompleted = liveCompleted.length > 0;
      return hasCompleted
        ? [...liveCurrent, ...liveCompleted]
        : [...liveCurrent, ...liveCompleted, ...UI_HISTORY_PROJECTS];
    }
    return [...projects.filter(isCurrentProject), ...UI_HISTORY_PROJECTS];
  }, [liveProjects, projects, showUiDemos, hasSeededDemos]);

  const overviewProjects = useMemo(
    () => projects.filter((project) => !isCompletedProject(project)),
    [projects]
  );

  const stats = useMemo(() => {
    const projectActive = overviewProjects.filter((project) => project.stage !== "cancelled").length;
    const openQuotes = quoteOffers.filter((offer) => offer.stage !== "closed_lost").length;
    const active = projectActive + openQuotes;
    const quoteActions = quoteOffers.filter(
      (offer) => offer.stage === "quote_sent" || offer.stage === "accepted_pending"
    ).length;
    const needsYou =
      overviewProjects.reduce((count, project) => {
        return (
          count +
          project.onboardingItems.filter(
            (item) => item.required && (item.state === "requested" || item.state === "in_progress")
          ).length
        );
      }, 0) + quoteActions;
    const checklistTotal =
      overviewProjects.reduce((count, project) => {
        return count + project.onboardingItems.filter((item) => item.required).length;
      }, 0) + quoteActions;
    const updatesLeft = overviewProjects.reduce((sum, project) => {
      return sum + Math.max(0, project.revisionAllowance - project.roundsUsed);
    }, 0);
    const openBalance = overviewProjects.reduce((sum, project) => sum + project.balanceCents, 0);
    const billed = overviewProjects.reduce((sum, project) => sum + project.orderTotalCents, 0);
    const completed = historyProjects.filter(isCompletedProject).length;
    const jobTotal = active + completed;
    const share = (part: number, total: number) =>
      total > 0 ? Math.max(0, Math.min(100, Math.round((part / total) * 100))) : 0;
    return {
      active,
      needsYou,
      updatesLeft,
      openBalance,
      completed,
      jobTotal,
      checklistTotal,
      billed,
      activeShare: share(active, jobTotal),
      actionShare: share(needsYou, checklistTotal),
      balanceShare: share(openBalance, billed),
      completedShare: share(completed, jobTotal),
      waitingOnQuote:
        projectActive === 0 &&
        quoteOffers.some((offer) => offer.stage !== "quote_sent" && offer.stage !== "accepted_pending" && offer.stage !== "negotiation" && offer.stage !== "closed_lost"),
    };
  }, [overviewProjects, historyProjects, quoteOffers]);

  function seedDemos() {
    setSeedError("");
    setSeedMessage("");
    startTransition(async () => {
      try {
        const response = await fetch("/api/portal/demo-seed", { method: "POST" });
        const body = await response.json();
        if (!response.ok) {
          setSeedError(body.error || (es ? "No se pudo cargar el demo." : "Could not load demos."));
          return;
        }
        setSeedMessage(
          body.created
            ? es
              ? "Demos cargados. Recargando…"
              : "Demos loaded. Reloading…"
            : es
              ? "Demos ya listos. Recargando…"
              : "Demos already ready. Reloading…"
        );
        window.location.reload();
      } catch {
        setSeedError(es ? "No se pudo cargar el demo." : "Could not load demos.");
      }
    });
  }

  return (
    <div className="od-portal" data-theme="light">
      <div className="od-portal-shell">
        <aside className="od-portal-nav">
          <div className="od-portal-brand-row">
            <Link href="/" className="od-portal-brand" aria-label="Over Drive">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                className="od-portal-brand-logo"
                src="/overdrive-portal-logo.webp"
                alt="Over Drive"
              />
              <span className="od-portal-brand-copy">
                <em>{es ? "Portal de cliente" : "Client portal"}</em>
              </span>
            </Link>
          </div>

          <nav className="od-portal-nav-list" aria-label={es ? "Portal" : "Portal"}>
            <button
              type="button"
              className={view === "overview" ? "is-active" : ""}
              onClick={() => setView("overview")}
            >
              {es ? "Proyectos" : "Projects"}
            </button>
            <button
              type="button"
              className={view === "history" ? "is-active" : ""}
              onClick={() => setView("history")}
            >
              {es ? "Historial" : "History"}
            </button>
            <button
              type="button"
              className={view === "messages" ? "is-active" : ""}
              onClick={() => setView("messages")}
            >
              {es ? "Mensajes" : "Messages"}
              {quoteDrafts.length > 0 ? <span className="od-portal-nav-badge">{quoteDrafts.length}</span> : null}
            </button>
            <Link href="/portal/storage">{es ? "Mis archivos" : "My Storage"}</Link>
            <Link href="/portal/settings">{es ? "Ajustes" : "Settings"}</Link>
            <Link href="/quote" className="od-portal-start">
              {es ? "Iniciar un proyecto" : "Start a Project"}
            </Link>
          </nav>

          <div className="od-portal-nav-actions">
            <AccountMenu
              locale={locale}
              name={account.name}
              email={account.email}
              avatarUrl={account.avatarUrl}
              className="od-portal-account"
            />

            <Link href="/" className="od-portal-home">
              {es ? "Volver al sitio" : "Back to website"}
            </Link>
          </div>

          <div className="od-portal-nav-foot">
            <details className="od-portal-tools">
              <summary>{es ? "Herramientas" : "Tools"}</summary>
              <div className="od-portal-tools-body">
                <label>
                  <input
                    type="checkbox"
                    checked={showUiDemos}
                    onChange={(event) => setShowUiDemos(event.target.checked)}
                  />
                  {es ? "Demos UI" : "UI demos"}
                </label>
                <button type="button" disabled={pending} onClick={seedDemos}>
                  {pending
                    ? es
                      ? "Cargando…"
                      : "Loading…"
                    : hasSeededDemos
                      ? es
                        ? "Recargar demos CRM"
                        : "Refresh CRM demos"
                      : es
                        ? "Cargar demos CRM"
                        : "Load CRM demos"}
                </button>
              </div>
            </details>
          </div>
        </aside>

        <div className="od-portal-main">
          <div className="od-portal-topbar">
            <LanguageToggle locale={locale} />
          </div>
          <header className="od-portal-hero">
            <div className="od-portal-hero-copy">
              <p className="od-portal-eyebrow">{es ? "Espacio de trabajo" : "Workspace"}</p>
              <h1>
                {view === "history"
                  ? es
                    ? "Historial de proyectos"
                    : "Project history"
                  : view === "messages"
                    ? es
                      ? "Mensajes"
                      : "Messages"
                    : es
                      ? "Resumen de entrega"
                      : "Delivery overview"}
              </h1>
              <p className="od-portal-lead">
                {view === "history"
                  ? es
                    ? "Trabajos en curso, entregas cerradas y movimientos de saldo en un solo lugar."
                    : "Current jobs, closed deliveries, and balance activity in one place."
                  : view === "messages"
                    ? es
                      ? "Escribe al equipo y retoma los borradores de cotización."
                      : "Write the team and pick up quote drafts."
                    : es
                      ? "Estado de entrega, avance de onboarding, actualizaciones incluidas y saldo pendiente."
                      : "Delivery status, onboarding progress, included updates, and open balance."}
              </p>
            </div>
            <div className="od-portal-stats" aria-label={es ? "Resumen" : "Summary"}>
              <div className="od-portal-stat">
                <div
                  className="od-stat-ring is-jobs"
                  style={{ "--p": `${stats.activeShare}%` } as CSSProperties}
                  aria-hidden="true"
                >
                  <span>{stats.activeShare}%</span>
                </div>
                <div className="od-portal-stat-copy">
                  <span className="od-portal-stat-label">{es ? "Activos" : "Active jobs"}</span>
                  <strong>{stats.active}</strong>
                  <em>
                    {stats.waitingOnQuote
                      ? es
                        ? "Esperando la cotización"
                        : "Waiting on a quote"
                      : stats.jobTotal > 0
                        ? es
                          ? `${stats.active} de ${stats.jobTotal} trabajos`
                          : `${stats.active} of ${stats.jobTotal} jobs`
                        : es
                          ? "En curso"
                          : "In delivery"}
                  </em>
                </div>
              </div>
              <div className="od-portal-stat">
                <div
                  className="od-stat-ring is-action"
                  style={{ "--p": `${stats.actionShare}%` } as CSSProperties}
                  aria-hidden="true"
                >
                  <span>{stats.actionShare}%</span>
                </div>
                <div className="od-portal-stat-copy">
                  <span className="od-portal-stat-label">{es ? "Acción" : "Action needed"}</span>
                  <strong>{stats.needsYou}</strong>
                  <em>
                    {stats.checklistTotal > 0
                      ? es
                        ? `${stats.needsYou} de ${stats.checklistTotal} pasos`
                        : `${stats.needsYou} of ${stats.checklistTotal} steps`
                      : es
                        ? "Pasos pendientes"
                        : "Open checklist items"}
                  </em>
                </div>
              </div>
              <div className="od-portal-stat">
                <div
                  className="od-stat-ring is-balance"
                  style={{ "--p": `${stats.balanceShare}%` } as CSSProperties}
                  aria-hidden="true"
                >
                  <span>{stats.balanceShare}%</span>
                </div>
                <div className="od-portal-stat-copy">
                  <span className="od-portal-stat-label">{es ? "Saldo" : "Open balance"}</span>
                  <strong>{formatCents(stats.openBalance)}</strong>
                  <em>
                    {stats.billed > 0
                      ? es
                        ? `${stats.balanceShare}% de ${formatCents(stats.billed)}`
                        : `${stats.balanceShare}% of ${formatCents(stats.billed)}`
                      : es
                        ? "Por cobrar"
                        : "Outstanding"}
                  </em>
                </div>
              </div>
              <div className="od-portal-stat">
                <div
                  className="od-stat-ring is-done"
                  style={{ "--p": `${stats.completedShare}%` } as CSSProperties}
                  aria-hidden="true"
                >
                  <span>{stats.completedShare}%</span>
                </div>
                <div className="od-portal-stat-copy">
                  <span className="od-portal-stat-label">{es ? "Completados" : "Completed"}</span>
                  <strong>{stats.completed}</strong>
                  <em>
                    {stats.jobTotal > 0
                      ? es
                        ? `${stats.completed} de ${stats.jobTotal} trabajos`
                        : `${stats.completed} of ${stats.jobTotal} jobs`
                      : es
                        ? "Histórico"
                        : "All time"}
                  </em>
                </div>
              </div>
            </div>
          </header>

          <div className="od-portal-tabs" role="tablist" aria-label={es ? "Vistas" : "Views"}>
            <button
              type="button"
              role="tab"
              aria-selected={view === "overview"}
              className={view === "overview" ? "is-active" : ""}
              onClick={() => setView("overview")}
            >
              {es ? "Entrega" : "Delivery"}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={view === "history"}
              className={view === "history" ? "is-active" : ""}
              onClick={() => setView("history")}
            >
              {es ? "Historial de proyectos" : "Project history"}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={view === "messages"}
              className={view === "messages" ? "is-active" : ""}
              onClick={() => setView("messages")}
            >
              {es ? "Mensajes" : "Messages"}
            </button>
          </div>

          {checkoutReturned ? (
            <p className="od-portal-flash is-ok">
              {es
                ? "Pago enviado. El proyecto aparece cuando Stripe lo confirma."
                : "Payment submitted. The project appears when Stripe confirms it."}
            </p>
          ) : null}
          {seedError ? <p className="od-portal-flash is-error">{seedError}</p> : null}
          {seedMessage ? <p className="od-portal-flash is-ok">{seedMessage}</p> : null}

          {view === "messages" ? (
            <PortalMessages
              locale={locale}
              drafts={quoteDrafts}
              name={account.name}
              email={account.email}
            />
          ) : view === "overview" ? (
            <div className="od-portal-overview">
              <QuoteDecisions offers={quoteOffers} es={es} />
              <div className={decisionAlerts.length > 0 ? "od-portal-split" : undefined}>
                <RecentActivity alerts={decisionAlerts} es={es} />
                <WorkflowTips locale={locale} projects={overviewProjects} />
              </div>
              <section className="od-portal-list" aria-label={es ? "Lista de proyectos" : "Project list"}>
                {overviewProjects.length === 0 ? (
                  quoteOffers.length > 0 ? null : (
                    <div className="od-portal-empty">
                      {es
                        ? "Aún no hay proyectos. Abre Herramientas para activar demos."
                        : "No projects yet. Open Tools to enable demos."}
                    </div>
                  )
                ) : (
                  overviewProjects.map((project) => (
                    <ProjectCard key={project.id} project={project} locale={locale} />
                  ))
                )}
              </section>
            </div>
          ) : (
            <PortalHistory locale={locale} projects={historyProjects} />
          )}
        </div>
      </div>
    </div>
  );
}
