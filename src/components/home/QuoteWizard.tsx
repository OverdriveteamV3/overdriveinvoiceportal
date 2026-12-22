"use client";

import Link from "next/link";
import { useId, useMemo, useState, type ReactNode } from "react";
import LanguageToggle from "@/components/home/LanguageToggle";
import { signOutAccount } from "@/app/sign-in/actions";
import { displayBudget, formatBudget, formatPhoneNumber } from "@/lib/client-form";
import { ONBOARDING_SECTIONS } from "@/lib/onboarding/policy";
import {
  CONTACT_METHODS,
  QUOTE_SERVICES,
  logoOnly,
  mergeDomainChecks,
  stepError,
  visibleSteps,
  type QuoteIntake,
} from "@/lib/quote/intake";
import type { DomainCheck } from "@/lib/quote/domain-check";

const TIMELINES = [
  ["As soon as possible", "Lo antes posible"],
  ["Within a month", "En un mes"],
  ["1–3 months", "1–3 meses"],
  ["Flexible", "Flexible"],
] as const;

const HEARD_ABOUT = [
  ["Google", "Google"],
  ["Instagram", "Instagram"],
  ["TikTok", "TikTok"],
  ["Facebook", "Facebook"],
  ["Referral", "Recomendación"],
  ["Existing client", "Cliente actual"],
  ["Other", "Otro"],
] as const;

type DomainLookup = { loading: boolean; error?: string; results: DomainCheck[]; suggestions: DomainCheck[] };

function domainKey(value: string) {
  return value.trim().toLowerCase().replace(/^[a-z]+:\/\//, "").replace(/^www\./, "").split(/[/?#\s]/)[0] ?? "";
}

function DomainChip({ check, es, onUse }: { check: DomainCheck; es: boolean; onUse?: (domain: string) => void }) {
  const price = check.priceUsd !== null ? ` · $${check.priceUsd}/${es ? "año" : "yr"}` : "";
  const tone =
    check.status === "available"
      ? "bg-emerald-50 text-emerald-800 ring-emerald-200"
      : check.status === "unavailable"
        ? "bg-rose-50 text-rose-700 ring-rose-200"
        : "bg-zinc-100 text-zinc-600 ring-zinc-200";
  const label =
    check.status === "available"
      ? es ? "Disponible" : "Available"
      : check.status === "unavailable"
        ? es ? "Ocupado" : "Taken"
        : es ? "No confirmado" : "Couldn't confirm";
  const text = `${check.domain} — ${label}${check.status === "available" ? price : ""}`;
  return onUse && check.status === "available" ? (
    <button
      type="button"
      className={`rounded-full px-2.5 py-1 text-xs font-medium ring-1 hover:brightness-95 ${tone}`}
      onClick={() => onUse(check.domain)}
      title={es ? "Usar este nombre" : "Use this name"}
    >
      {text}
    </button>
  ) : (
    <span className={`rounded-full px-2.5 py-1 text-xs font-medium ring-1 ${tone}`}>{text}</span>
  );
}

function QuoteSection({ title, children }: { title: string; children: ReactNode }) {
  const titleId = useId();
  return (
    <fieldset aria-labelledby={titleId}>
      <p id={titleId} className="quote-section">{title}</p>
      {children}
    </fieldset>
  );
}

export default function QuoteWizard({
  locale,
  email,
  initial,
  initialStep,
}: {
  locale: "en" | "es";
  email: string;
  initial: QuoteIntake;
  initialStep: number;
}) {
  const es = locale === "es";
  const steps = useMemo(() => visibleSteps(initial.service), [initial.service]);
  const [intake, setIntake] = useState<QuoteIntake>({ ...initial, email });
  const [cursor, setCursor] = useState(() => {
    const exact = steps.indexOf(initialStep);
    if (exact >= 0) return exact;
    const next = steps.findIndex((item) => item > initialStep);
    return next >= 0 ? next : 0;
  });
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [saving, setSaving] = useState(false);
  const [policyOpen, setPolicyOpen] = useState(false);
  const [domainLookups, setDomainLookups] = useState<Record<number, DomainLookup>>({});
  const shown = visibleSteps(intake.service);
  const step = shown[Math.min(cursor, shown.length - 1)] ?? 0;
  const progress = Math.round(((cursor + 1) / shown.length) * 100);

  function patch(next: Partial<QuoteIntake>) {
    setIntake((current) => ({ ...current, ...next, email }));
  }

  function setPreferredDomain(index: number, value: string) {
    setIntake((current) => {
      const preferredDomains = [...current.preferredDomains];
      preferredDomains[index] = value;
      return { ...current, preferredDomains, email };
    });
  }

  async function checkPreferredDomain(index: number) {
    const name = intake.preferredDomains[index]?.trim() ?? "";
    if (!name) return;
    setDomainLookups((current) => ({ ...current, [index]: { loading: true, results: [], suggestions: [] } }));
    try {
      const response = await fetch(`/api/quote/domain-check?name=${encodeURIComponent(name)}`);
      const body = (await response.json()) as { error?: string; results?: DomainCheck[]; suggestions?: DomainCheck[] };
      if (!response.ok) {
        setDomainLookups((current) => ({
          ...current,
          [index]: { loading: false, error: body.error ?? (es ? "No se pudo revisar." : "Could not check that name."), results: [], suggestions: [] },
        }));
        return;
      }
      const results = body.results ?? [];
      setDomainLookups((current) => ({
        ...current,
        [index]: { loading: false, results, suggestions: body.suggestions ?? [] },
      }));
      setIntake((current) => ({ ...current, domainChecks: mergeDomainChecks(current.domainChecks, results), email }));
    } catch {
      setDomainLookups((current) => ({
        ...current,
        [index]: { loading: false, error: es ? "No se pudo revisar." : "Could not check that name.", results: [], suggestions: [] },
      }));
    }
  }

  async function persist(nextStep: number) {
    setSaving(true);
    setError("");
    const response = await fetch("/api/portal/quote", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ intake: { ...intake, email }, step: nextStep }),
    });
    const body = (await response.json()) as { error?: string };
    setSaving(false);
    if (!response.ok) {
      setError(body.error || (es ? "No se pudo guardar." : "Could not save the draft."));
      return false;
    }
    setNotice(es ? "Borrador guardado." : "Draft saved.");
    return true;
  }

  async function next() {
    const message = stepError(intake, step);
    if (message) {
      setError(es ? "Revisa los campos de este paso." : message);
      return;
    }
    const following = Math.min(cursor + 1, shown.length - 1);
    if (await persist(shown[following] ?? step)) setCursor(following);
  }

  async function submit() {
    const message = stepError(intake, 6);
    if (message) {
      setError(message);
      return;
    }
    if (!(await persist(6))) return;
    setSaving(true);
    const response = await fetch("/api/portal/quote/submit", { method: "POST" });
    const body = (await response.json()) as { error?: string };
    setSaving(false);
    if (!response.ok) {
      setError(body.error || (es ? "No se pudo enviar." : "Could not submit."));
      return;
    }
    window.location.href = "/portal";
  }

  return (
    <div className="quote-page">
      <header className="quote-header">
        <Link href="/" aria-label="Over Drive home">
          <img src="/overdrive-logo.webp" alt="Over Drive" />
        </Link>
        <span className="quote-header-links">
          <LanguageToggle locale={locale} />
          <form action={signOutAccount}>
            <button type="submit">{es ? "Salir" : "Sign out"}</button>
          </form>
          <Link href="/portal" className="quote-back">{es ? "Volver al portal" : "Back to portal"}</Link>
        </span>
      </header>
      <main>
        <p className="quote-eyebrow">{es ? "Pedir una cotización" : "Request a quote"}</p>
        <h1>{es ? "Cuéntanos el proyecto." : "Tell us about the project."}</h1>
        <p className="quote-intro">
          {es
            ? "El borrador se guarda en tu cuenta. La cotización llega después de la revisión."
            : "The draft stays on your account. The quote comes after review."}
        </p>
        <div className="quote-progress" aria-valuenow={progress} aria-valuemin={0} aria-valuemax={100} role="progressbar">
          <span style={{ width: `${progress}%` }} />
        </div>
        <p className="quote-step">{es ? `Paso ${cursor + 1} de ${shown.length}` : `Step ${cursor + 1} of ${shown.length}`}</p>

        {step === 0 ? (
          <QuoteSection title={es ? "Datos" : "Basics"}>
            <div className="quote-fields">
              <label>
                {es ? "Nombre" : "Name"}
                <input value={intake.name} autoComplete="name" onChange={(event) => patch({ name: event.target.value })} />
              </label>
              <label>
                {es ? "Correo" : "Email"}
                <input value={email} readOnly />
              </label>
              <label>
                {es ? "Teléfono" : "Phone"}
                <input
                  value={formatPhoneNumber(intake.phone)}
                  type="tel"
                  inputMode="tel"
                  autoComplete="tel"
                  placeholder="(555) 555-5555"
                  onChange={(event) => patch({ phone: formatPhoneNumber(event.target.value) })}
                />
              </label>
              <label>
                {es ? "Servicio" : "Service"}
                <select value={intake.service} onChange={(event) => patch({ service: event.target.value })}>
                  <option value="">{es ? "Elige" : "Choose"}</option>
                  {QUOTE_SERVICES.map((service) => (
                    <option key={service} value={service}>{service}</option>
                  ))}
                </select>
              </label>
              <label>
                {es ? "Nombre del proyecto" : "Project name"}
                <input value={intake.projectName} onChange={(event) => patch({ projectName: event.target.value })} />
              </label>
              <div className="quote-stack">
                <label>
                  {es ? "¿Cómo nos conociste?" : "How did you hear about us?"}
                  <select
                    value={intake.heardAbout}
                    onChange={(event) => {
                      const heardAbout = event.target.value;
                      patch({
                        heardAbout,
                        heardAboutDetail: heardAbout === "Other" ? intake.heardAboutDetail : "",
                      });
                    }}
                  >
                    <option value="">{es ? "Elige" : "Choose"}</option>
                    {intake.heardAbout && !HEARD_ABOUT.some(([value]) => value === intake.heardAbout) ? (
                      <option value={intake.heardAbout}>{intake.heardAbout}</option>
                    ) : null}
                    {HEARD_ABOUT.map(([value, label]) => (
                      <option key={value} value={value}>{es ? label : value}</option>
                    ))}
                  </select>
                </label>
                {intake.heardAbout === "Other" ? (
                  <label>
                    {es ? "Especifica" : "Please specify"}
                    <input
                      value={intake.heardAboutDetail}
                      onChange={(event) => patch({ heardAboutDetail: event.target.value })}
                    />
                  </label>
                ) : null}
              </div>
              <label className="quote-span">
                {es ? "Descripción" : "Description"}
                <textarea value={intake.description} onChange={(event) => patch({ description: event.target.value })} />
              </label>
              <label>
                {es ? "Contacto preferido" : "Preferred contact"}
                <select value={intake.preferredContact} onChange={(event) => patch({ preferredContact: event.target.value })}>
                  {CONTACT_METHODS.map((method) => (
                    <option key={method} value={method}>{method}</option>
                  ))}
                </select>
              </label>
              <label>
                {es ? "Plazo" : "Timeline"}
                <select value={intake.timeline} onChange={(event) => patch({ timeline: event.target.value })}>
                  <option value="">{es ? "Elige" : "Choose"}</option>
                  {intake.timeline && !TIMELINES.some(([value]) => value === intake.timeline) ? (
                    <option value={intake.timeline}>{intake.timeline}</option>
                  ) : null}
                  {TIMELINES.map(([value, label]) => (
                    <option key={value} value={value}>{es ? label : value}</option>
                  ))}
                </select>
              </label>
              <label>
                {es ? "Presupuesto" : "Budget"}
                <input
                  value={displayBudget(intake.budget)}
                  inputMode="decimal"
                  autoComplete="off"
                  placeholder="$500.00"
                  onChange={(event) => patch({ budget: formatBudget(event.target.value) })}
                />
              </label>
              <label>
                {es ? "Fecha objetivo" : "Target launch"}
                <input type="date" value={intake.launchDate} onChange={(event) => patch({ launchDate: event.target.value })} />
              </label>
            </div>
          </QuoteSection>
        ) : null}

        {step === 2 && !logoOnly(intake.service) ? (
          <QuoteSection title={es ? "Dominio y correo" : "Domain and email"}>
            <label>
              {es ? "¿Ya tienes dominio?" : "Do you already own a domain?"}
              <select value={intake.ownsDomain} onChange={(event) => patch({ ownsDomain: event.target.value as "" | "yes" | "no" })}>
                <option value="">{es ? "Elige" : "Choose"}</option>
                <option value="yes">{es ? "Sí" : "Yes"}</option>
                <option value="no">{es ? "No" : "No"}</option>
              </select>
            </label>
            {intake.ownsDomain === "yes" ? (
              <label>
                {es ? "Dominio" : "Domain"}
                <input value={intake.domain} onChange={(event) => patch({ domain: event.target.value })} />
              </label>
            ) : null}
            {intake.preferredDomains.map((name, index) => {
              const lookup = domainLookups[index];
              const saved = !lookup ? (intake.domainChecks ?? []).find((check) => check.domain === domainKey(name)) : undefined;
              const inputId = `preferred-domain-${index}`;
              return (
                <div key={index}>
                  <label htmlFor={inputId}>{es ? `Nombre preferido ${index + 1}` : `Preferred name ${index + 1}`}</label>
                  <div className="flex gap-2">
                    <input
                      id={inputId}
                      className="min-w-0 flex-1"
                      value={name}
                      placeholder={es ? "tunegocio.com" : "yourbusiness.com"}
                      autoCapitalize="none"
                      spellCheck={false}
                      onChange={(event) => {
                        setPreferredDomain(index, event.target.value);
                        setDomainLookups((current) => {
                          const next = { ...current };
                          delete next[index];
                          return next;
                        });
                      }}
                      onKeyDown={(event) => {
                        if (event.key === "Enter") {
                          event.preventDefault();
                          void checkPreferredDomain(index);
                        }
                      }}
                    />
                    <button
                      type="button"
                      className="shrink-0 rounded-md border border-zinc-300 bg-white px-3 text-sm font-medium text-zinc-800 hover:bg-zinc-50 disabled:opacity-50"
                      disabled={!name.trim() || lookup?.loading}
                      onClick={() => void checkPreferredDomain(index)}
                    >
                      {lookup?.loading ? (es ? "Revisando…" : "Checking…") : es ? "Revisar" : "Check"}
                    </button>
                  </div>
                  <div className="mt-1.5 flex flex-wrap gap-1.5" aria-live="polite">
                    {lookup?.error ? <span className="text-xs text-rose-700">{lookup.error}</span> : null}
                    {(lookup?.results ?? []).map((check) => (
                      <DomainChip
                        key={check.domain}
                        check={check}
                        es={es}
                        onUse={lookup && lookup.results.length > 1 ? (domain) => setPreferredDomain(index, domain) : undefined}
                      />
                    ))}
                    {saved ? <DomainChip check={saved} es={es} /> : null}
                  </div>
                  {lookup?.suggestions.length ? (
                    <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                      <span className="text-xs text-zinc-500">{es ? "Prueba:" : "Try:"}</span>
                      {lookup.suggestions.map((check) => (
                        <DomainChip key={check.domain} check={check} es={es} onUse={(domain) => setPreferredDomain(index, domain)} />
                      ))}
                    </div>
                  ) : null}
                </div>
              );
            })}
          </QuoteSection>
        ) : null}

        {step === 3 ? (
          <QuoteSection title={es ? "Funciones" : "Features"}>
            <div className="quote-feature-grid">
              {(
                [
                  ["booking", es ? "Reservas" : "Booking", es ? "Citas y reservas en el sitio." : "Appointments and reservations on the site."],
                  ["dashboard", es ? "Panel" : "Dashboard", es ? "Una vista privada para el negocio." : "A private view for the business."],
                  ...(logoOnly(intake.service)
                    ? []
                    : ([
                        ["payments", es ? "Pagos" : "Payments", es ? "Cobrar pagos en el sitio." : "Collect payment on the site."],
                        ["sms", "SMS", es ? "Avisos por mensaje de texto." : "Text updates for customers."],
                      ] as const)),
                ] as const
              ).map(([key, label, detail]) => (
                <label key={key} className="quote-feature">
                  <input
                    type="checkbox"
                    checked={intake[key]}
                    onChange={(event) => patch({ [key]: event.target.checked })}
                  />
                  <strong>{label}</strong>
                  <span>{detail}</span>
                </label>
              ))}
            </div>
            <label>
              {es ? "Función a medida" : "Custom function"}
              <textarea
                value={intake.customFunction}
                placeholder={es ? "Describe cualquier otra función que deba hacer el proyecto." : "Describe anything else this project should do."}
                onChange={(event) => patch({ customFunction: event.target.value })}
              />
            </label>
          </QuoteSection>
        ) : null}

        {step === 5 ? (
          <QuoteSection title={es ? "Contenido" : "Business content"}>
            <label className="quote-check">
              <input
                type="checkbox"
                checked={intake.business.later}
                onChange={(event) => patch({ business: { ...intake.business, later: event.target.checked } })}
              />
              {es ? "Lo enviaré después" : "I'll provide this later"}
            </label>
            <label>
              {es ? "Empresa" : "Company"}
              <input
                value={intake.business.companyName}
                onChange={(event) => patch({ business: { ...intake.business, companyName: event.target.value } })}
              />
            </label>
            <label>
              {es ? "Descripción" : "About"}
              <textarea
                value={intake.business.about}
                onChange={(event) => patch({ business: { ...intake.business, about: event.target.value } })}
              />
            </label>
          </QuoteSection>
        ) : null}

        {step === 6 ? (
          <QuoteSection title={es ? "Revisión" : "Review"}>
            <div className="quote-agreement">
              <header className="quote-agreement-head">
                <div>
                  <p className="quote-agreement-kicker">{es ? "Acuerdo de incorporación" : "Onboarding agreement"}</p>
                  <p className="quote-agreement-project">{intake.projectName}</p>
                </div>
                <p className="quote-agreement-service">{intake.service}</p>
              </header>
              <div
                className="quote-policy"
                onScroll={(event) => {
                  const node = event.currentTarget;
                  if (node.scrollHeight - node.scrollTop - node.clientHeight < 24) setPolicyOpen(true);
                }}
              >
                {ONBOARDING_SECTIONS.map((section, index) => (
                  <article key={section.title}>
                    <h2>
                      <span>{String(index + 1).padStart(2, "0")}</span>
                      {section.title}
                    </h2>
                    <p>{section.body}</p>
                  </article>
                ))}
                <p className="quote-agreement-note">
                  {es
                    ? "El anticipo de la cotización emitida es el 50% salvo que la cotización diga otra cosa."
                    : "The deposit on the issued quote is 50% unless that quote says otherwise."}
                </p>
              </div>
              <div className="quote-sign">
                <button type="button" className="quote-read" data-done={policyOpen ? "true" : "false"} onClick={() => setPolicyOpen(true)}>
                  {policyOpen
                    ? (es ? "Acuerdo revisado" : "Agreement reviewed")
                    : (es ? "Confirmo que revisé el acuerdo" : "I have reviewed this agreement")}
                </button>
                <label className="quote-check">
                  <input
                    type="checkbox"
                    checked={intake.policyAccepted}
                    disabled={!policyOpen}
                    onChange={(event) => patch({ policyAccepted: event.target.checked })}
                  />
                  {es ? "Acepto la política de incorporación" : "I accept the onboarding policy"}
                </label>
                <label>
                  {es ? "Nombre completo" : "Full name"}
                  <input value={intake.typedName} onChange={(event) => patch({ typedName: event.target.value })} />
                </label>
              </div>
            </div>
          </QuoteSection>
        ) : null}

        {error ? <p className="quote-error" role="alert">{error}</p> : null}
        {notice ? <p>{notice}</p> : null}
        <div className="quote-actions">
          <button type="button" disabled={cursor === 0 || saving} onClick={() => setCursor((value) => Math.max(0, value - 1))}>
            {es ? "Atrás" : "Back"}
          </button>
          {cursor < shown.length - 1 ? (
            <button type="button" disabled={saving} onClick={next}>{es ? "Siguiente" : "Next"}</button>
          ) : (
            <button type="button" disabled={saving} onClick={submit}>{es ? "Enviar" : "Submit"}</button>
          )}
        </div>
      </main>
      <style>{`
        .quote-page {
          min-height: 100vh;
          background: #f3f5f7;
          color: #151f24;
          font-family: Arial, Helvetica, sans-serif;
        }
        .quote-page * { box-sizing: border-box; }
        .quote-header, .quote-page main { width: min(760px, calc(100% - 48px)); margin: 0 auto; }
        .quote-header { display: flex; align-items: center; justify-content: space-between; min-height: 88px; }
        .quote-header img { width: 180px; height: auto; }
        .quote-header-links { display: flex; align-items: center; gap: 16px; }
        .quote-header a, .quote-header button { border: 0; padding: 0; background: none; color: #151f24; font: inherit; font-size: 13px; text-decoration: none; cursor: pointer; }
        .quote-header .quote-back { display: inline-flex; align-items: center; min-height: 40px; padding: 0 14px; border: 1px solid #e7ebef; border-radius: 9px; background: #fff; font-weight: 700; }
        .quote-eyebrow { margin: 8px 0 10px; color: #006edb; font-size: 11px; font-weight: 800; letter-spacing: 2px; text-transform: uppercase; }
        .quote-page h1 { margin: 0; font-family: Impact, "Arial Narrow", sans-serif; font-size: clamp(40px, 6vw, 64px); font-weight: 400; line-height: 0.95; }
        .quote-intro { max-width: 520px; margin: 12px 0 0; color: #56616d; font-size: 16px; line-height: 1.5; }
        .quote-progress { height: 6px; border-radius: 99px; background: #e6ebf0; overflow: hidden; margin: 22px 0 8px; }
        .quote-progress > span { display: block; height: 100%; background: #0780f7; }
        .quote-step { margin: 0; color: #66727e; font-size: 13px; font-weight: 700; }
        .quote-page fieldset {
          position: relative;
          display: flex;
          flex-direction: column;
          gap: 16px;
          margin: 18px 0 0;
          padding: 20px 22px 22px;
          border: 1px solid #e7ebef;
          border-radius: 16px;
          background: #fff;
          min-inline-size: 0;
        }
        .quote-section {
          margin: 0;
          padding: 0 0 12px;
          border-bottom: 1px solid #eef2f5;
          color: #006edb;
          font-size: 11px;
          font-weight: 800;
          letter-spacing: 1.8px;
          text-transform: uppercase;
        }
        .quote-fields {
          display: grid;
          grid-template-columns: 1fr 1fr;
          gap: 16px 18px;
          align-items: start;
        }
        .quote-span { grid-column: 1 / -1; }
        .quote-stack { display: grid; gap: 16px; align-content: start; }
        .quote-page label { display: grid; gap: 6px; color: #151f24; font-size: 13px; font-weight: 700; }
        .quote-page input, .quote-page select, .quote-page textarea {
          width: 100%;
          height: 46px;
          padding: 0 12px;
          border: 1px solid #d5dee6;
          border-radius: 10px;
          background: #fff;
          color: #151f24;
          font: inherit;
          font-size: 15px;
          font-weight: 400;
        }
        .quote-page textarea { height: auto; min-height: 120px; padding: 12px; resize: vertical; }
        .quote-page input[readonly] { background: #f6f8fa; color: #3d4b55; }
        .quote-page select {
          appearance: none;
          background-color: #fff;
          background-image: var(--od-select-chevron);
          background-repeat: no-repeat;
          background-position: right 14px center;
          background-size: 16px 16px;
          padding-right: 36px;
        }
        .quote-page input[type="date"] {
          background-color: #fff;
          background-image: var(--od-calendar-icon);
          background-repeat: no-repeat;
          background-position: right 14px center;
          background-size: 16px 16px;
        }
        .quote-page .quote-check {
          display: flex;
          flex-direction: row;
          flex-wrap: nowrap;
          gap: 10px;
          align-items: center;
          white-space: nowrap;
          font-weight: 600;
        }
        .quote-page .quote-check input { width: 16px; height: 16px; min-height: 16px; padding: 0; flex: 0 0 16px; }
        .quote-feature-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }
        .quote-page .quote-feature {
          display: grid;
          grid-template-columns: 18px minmax(0, 1fr);
          column-gap: 24px;
          row-gap: 2px;
          align-items: center;
          margin: 0;
          padding: 14px 16px;
          border: 1px solid #d5dee6;
          border-radius: 12px;
          background: #fff;
          cursor: pointer;
        }
        .quote-feature:has(input:checked) { border-color: #0780f7; background: #f3f8ff; }
        .quote-feature input {
          grid-row: 1 / span 2;
          width: 18px;
          height: 18px;
          min-height: 18px;
          margin: 0;
          padding: 0;
          accent-color: #0780f7;
        }
        .quote-feature strong { font-size: 14px; font-weight: 700; line-height: 1.2; }
        .quote-feature span { color: #66727e; font-size: 13px; font-weight: 500; line-height: 1.35; }
        .quote-agreement { border: 1px solid #d5dee6; border-radius: 12px; background: #fff; overflow: hidden; }
        .quote-agreement-head {
          display: flex;
          justify-content: space-between;
          align-items: flex-end;
          gap: 16px;
          padding: 16px 18px;
          border-bottom: 1px solid #e7ebef;
          background: #f6f8fa;
        }
        .quote-agreement-kicker {
          margin: 0;
          color: #5c6b78;
          font-size: 11px;
          font-weight: 700;
          letter-spacing: 0.14em;
          text-transform: uppercase;
        }
        .quote-agreement-project { margin: 4px 0 0; font-size: 18px; font-weight: 700; line-height: 1.2; }
        .quote-agreement-service { margin: 0; color: #3d4b55; font-size: 13px; font-weight: 600; text-align: right; }
        .quote-page .quote-policy { max-height: 280px; overflow: auto; margin: 0; padding: 0 18px 8px; border: 0; border-radius: 0; }
        .quote-policy article { padding: 14px 0; border-bottom: 1px solid #eef2f5; }
        .quote-policy h2 {
          display: flex;
          align-items: baseline;
          gap: 10px;
          margin: 0 0 6px;
          color: #151f24;
          font-family: Arial, Helvetica, sans-serif;
          font-size: 14px;
          font-weight: 700;
          line-height: 1.3;
        }
        .quote-policy h2 span { color: #5c6b78; font-size: 12px; font-weight: 700; letter-spacing: 0.04em; }
        .quote-policy p { margin: 0; color: #3d4b55; font-size: 14px; font-weight: 400; line-height: 1.55; }
        .quote-agreement-note { margin-top: 14px; color: #151f24; font-size: 13px; }
        .quote-sign {
          display: grid;
          gap: 14px;
          padding: 16px 18px 18px;
          border-top: 1px solid #e7ebef;
          background: #f6f8fa;
        }
        .quote-page .quote-read {
          justify-self: start;
          min-height: 36px;
          padding: 0 12px;
          border: 1px solid #c5d0d8;
          border-radius: 8px;
          background: #fff;
          color: #151f24;
          font: inherit;
          font-size: 13px;
          font-weight: 700;
          cursor: pointer;
        }
        .quote-page .quote-read[data-done="true"] { background: #eef3f6; color: #3d4b55; cursor: default; }
        .quote-actions { display: flex; justify-content: flex-end; flex-wrap: wrap; gap: 10px; margin: 16px 0 64px; }
        .quote-actions button {
          min-height: 44px;
          padding: 0 16px;
          border: 1px solid #d5dee6;
          border-radius: 10px;
          background: #fff;
          color: #151f24;
          font: inherit;
          font-size: 14px;
          font-weight: 700;
          cursor: pointer;
        }
        .quote-actions button:last-child { border-color: #0780f7; background: #0780f7; color: #fff; }
        .quote-actions button:disabled { opacity: 0.5; cursor: not-allowed; }
        .quote-error { margin: 14px 0 0; color: #9f1239; font-size: 14px; }
        .quote-page :focus-visible { outline: 3px solid #4590ad; outline-offset: 3px; }
        @media (max-width: 720px) {
          .quote-fields, .quote-feature-grid { grid-template-columns: 1fr; }
          .quote-agreement-head { flex-direction: column; align-items: flex-start; }
          .quote-agreement-service { text-align: left; }
          .quote-span { grid-column: auto; }
          .quote-header { flex-wrap: wrap; gap: 12px; min-height: 0; padding: 16px 0; }
          .quote-actions { justify-content: stretch; }
          .quote-actions button { flex: 1; }
        }
      `}</style>
    </div>
  );
}
