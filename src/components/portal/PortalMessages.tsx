"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import type { PortalQuoteDraft } from "@/lib/quote/store";

type ProjectMessage = {
  id: string;
  sender_role: "client" | "team";
  sender_label: string;
  body: string;
  created_at: string;
};

type SupportMessage = {
  id: string;
  author: "visitor" | "admin";
  body: string;
  createdAt: string;
};

type Props = {
  locale: "en" | "es";
  drafts: PortalQuoteDraft[];
  name: string;
  email: string;
};

function when(iso: string, es: boolean) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleString(es ? "es" : "en-US", {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

export default function PortalMessages({ locale, drafts, name, email }: Props) {
  const es = locale === "es";
  const [activeId, setActiveId] = useState(drafts[0]?.id ?? "team");
  const [projectMessages, setProjectMessages] = useState<ProjectMessage[]>([]);
  const [supportMessages, setSupportMessages] = useState<SupportMessage[]>([]);
  const [body, setBody] = useState("");
  const [note, setNote] = useState("");
  const [sending, setSending] = useState(false);
  const active = drafts.find((draft) => draft.id === activeId) ?? null;
  const team = activeId === "team" || !active;

  useEffect(() => {
    let stop = false;
    async function load() {
      if (team) {
        const response = await fetch("/api/support");
        const payload = (await response.json()) as { messages?: SupportMessage[] };
        if (!stop && response.ok) setSupportMessages(payload.messages ?? []);
        return;
      }
      const response = await fetch(`/api/portal/messages?opportunityId=${activeId}`);
      const payload = (await response.json()) as { messages?: ProjectMessage[]; error?: string };
      if (!stop && response.ok) setProjectMessages(payload.messages ?? []);
      if (!stop && payload.error) setNote(payload.error);
    }
    void load();
    const timer = window.setInterval(load, 8000);
    return () => {
      stop = true;
      window.clearInterval(timer);
    };
  }, [activeId, team]);

  async function send() {
    const text = body.trim();
    if (text.length < 2 || sending) return;
    setSending(true);
    setNote("");
    try {
      const response = team
        ? await fetch("/api/support", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ name, email, message: text }),
          })
        : await fetch("/api/portal/messages", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ opportunityId: activeId, body: text }),
          });
      const payload = (await response.json()) as { error?: string; messages?: SupportMessage[] };
      if (!response.ok) {
        setNote(payload.error || (es ? "No se pudo enviar." : "Could not send."));
        return;
      }
      setBody("");
      if (team) setSupportMessages(payload.messages ?? []);
      else {
        const next = await fetch(`/api/portal/messages?opportunityId=${activeId}`);
        const loaded = (await next.json()) as { messages?: ProjectMessage[] };
        if (next.ok) setProjectMessages(loaded.messages ?? []);
      }
    } catch {
      setNote(es ? "No se pudo enviar." : "Could not send.");
    } finally {
      setSending(false);
    }
  }

  const thread = team
    ? supportMessages.map((item) => ({
        id: item.id,
        mine: item.author === "visitor",
        label: item.author === "visitor" ? name : "Over Drive",
        body: item.body,
        at: item.createdAt,
      }))
    : projectMessages.map((item) => ({
        id: item.id,
        mine: item.sender_role === "client",
        label: item.sender_label || (item.sender_role === "client" ? name : "Over Drive"),
        body: item.body,
        at: item.created_at,
      }));

  return (
    <div className="od-inbox">
      <aside className="od-inbox-list" aria-label={es ? "Borradores" : "Quote drafts"}>
        <header>
          <h2>{es ? "Borradores" : "Quote drafts"}</h2>
          <p>{es ? "Sigue una cotización o escribe al equipo." : "Continue a quote or write the team."}</p>
        </header>
        <button
          type="button"
          className={team ? "is-active" : ""}
          onClick={() => {
            setActiveId("team");
            setNote("");
          }}
        >
          <strong>{es ? "Equipo Over Drive" : "Over Drive team"}</strong>
          <span>{es ? "Mensajes generales" : "General messages"}</span>
        </button>
        {drafts.length === 0 ? (
          <p className="od-inbox-empty">
            {es ? "Aún no hay borradores." : "No quote drafts yet."}{" "}
            <Link href="/quote">{es ? "Iniciar un proyecto" : "Start a project"}</Link>
          </p>
        ) : (
          drafts.map((draft) => (
            <button
              key={draft.id}
              type="button"
              className={draft.id === activeId ? "is-active" : ""}
              onClick={() => {
                setActiveId(draft.id);
                setNote("");
              }}
            >
              <strong>{draft.title}</strong>
              <span>
                {[draft.service, es ? "Borrador" : "Draft"].filter(Boolean).join(" · ")}
              </span>
            </button>
          ))
        )}
      </aside>

      <section className="od-inbox-thread" aria-label={es ? "Mensajes" : "Messages"}>
        <header>
          <div>
            <h2>{team ? (es ? "Equipo Over Drive" : "Over Drive team") : active?.title}</h2>
            <p>
              {team
                ? es
                  ? "Los mensajes se quedan en tu cuenta."
                  : "Messages stay on your account."
                : es
                  ? "Mensajes de este borrador."
                  : "Messages for this draft."}
            </p>
          </div>
          {active ? (
            <Link href="/quote">{es ? "Continuar borrador" : "Continue draft"}</Link>
          ) : null}
        </header>
        <div className="od-inbox-log">
          {thread.length === 0 ? (
            <p>{es ? "Todavía no hay mensajes." : "No messages yet."}</p>
          ) : (
            thread.map((item) => (
              <article key={item.id} className={item.mine ? "is-mine" : ""}>
                <strong>{item.label}</strong>
                <p>{item.body}</p>
                {item.at ? <time dateTime={item.at}>{when(item.at, es)}</time> : null}
              </article>
            ))
          )}
        </div>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void send();
          }}
        >
          <label>
            {es ? "Mensaje" : "Message"}
            <textarea
              value={body}
              rows={3}
              onChange={(event) => setBody(event.target.value)}
            />
          </label>
          <button type="submit" disabled={sending || body.trim().length < 2}>
            {sending ? (es ? "Enviando…" : "Sending…") : es ? "Enviar" : "Send"}
          </button>
        </form>
        {note ? <p className="od-inbox-note" role="alert">{note}</p> : null}
      </section>
    </div>
  );
}
