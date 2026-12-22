"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import AdminPaymentControls from "@/components/admin/AdminPaymentControls";
import type { PipelineLead } from "@/components/admin/PipelineBoard";
import { formatMoney } from "@/lib/drafts";
import {
  ensureJobPaymentTarget,
  resolveJobDocumentState,
  stripeDocumentPayUrl,
} from "@/lib/crm/pipeline-job-payment";
import { ONBOARDING_SECTIONS } from "@/lib/onboarding/policy";
import AdminIcon from "@/components/admin/AdminIcons";
import { readDocumentPaymentHistory } from "@/lib/document-payment-history";
import { fetchRecordById } from "@/lib/storage/dbClient";

type ProductionHandoffModalProps = {
  row: PipelineLead;
  onClose: () => void;
  onStartProduction: (options?: { skipClientEmail?: boolean }) => Promise<boolean>;
  onComplete?: () => void;
};

function jobTitle(row: PipelineLead): string {
  const company = row.clients?.company_name?.trim();
  const name = row.clients?.display_name?.trim();
  return row.title?.trim() || company || name || "Job";
}

export default function ProductionHandoffModal({
  row,
  onClose,
  onStartProduction,
  onComplete,
}: ProductionHandoffModalProps) {
  const [loading, setLoading] = useState(true);
  const [payRecordId, setPayRecordId] = useState("");
  const [balanceDue, setBalanceDue] = useState(0);
  const [agreementAccepted, setAgreementAccepted] = useState(false);
  const [email, setEmail] = useState(row.clients?.email?.trim() ?? "");
  const [emailSent, setEmailSent] = useState(false);
  const [sendingEmail, setSendingEmail] = useState(false);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState("");
  const [emailSetupPath, setEmailSetupPath] = useState<string | null>(null);
  const [message, setMessage] = useState("");
  const [historyRefreshKey, setHistoryRefreshKey] = useState(0);
  const [emailReady, setEmailReady] = useState<boolean | null>(null);
  const [emailHint, setEmailHint] = useState("");

  useEffect(() => {
    let cancelled = false;
    void fetch("/api/email/status")
      .then((response) => response.json())
      .then((body: { ready?: boolean; hint?: string | null }) => {
        if (cancelled) return;
        setEmailReady(Boolean(body.ready));
        setEmailHint(body.hint ?? "");
      })
      .catch(() => {
        if (!cancelled) setEmailReady(null);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoading(true);
      setError("");
      try {
        const target = await ensureJobPaymentTarget(row);
        if (cancelled) return;
        setPayRecordId(target.id);
        setBalanceDue(target.balanceDue);
        const state = await resolveJobDocumentState(row);
        if (!cancelled && state.client.email) {
          setEmail((current) => current || state.client.email.trim());
        }
      } catch (caught) {
        if (!cancelled) {
          setError(caught instanceof Error ? caught.message : "Could not load payment details.");
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [row]);

  async function handleSendEmail() {
    if (!agreementAccepted) {
      setError("Confirm the client reviewed the onboarding agreement.");
      return;
    }
    const to = email.trim();
    if (!to) {
      setError("Enter the client email address.");
      return;
    }
    setSendingEmail(true);
    setError("");
    setMessage("");
    try {
      const state = await resolveJobDocumentState(row);
      state.client.email = to;
      const response = await fetch("/api/email/send", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ state, to }),
      });
      const data = (await response.json().catch(() => ({}))) as {
        error?: string;
        setupPath?: string;
        to?: string;
        paymentIncluded?: boolean;
      };
      if (!response.ok) {
        setEmailSetupPath(typeof data.setupPath === "string" ? data.setupPath : "/admin/settings");
        throw new Error(data.error || "Could not send email.");
      }
      setEmailSetupPath(null);
      setEmailSent(true);
      setMessage(
        data.paymentIncluded
          ? `Email sent to ${data.to ?? to} with agreement summary and Stripe payment link.`
          : `Email sent to ${data.to ?? to}. Stripe link was not included (check invoice balance or Stripe setup).`
      );
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not send email.");
    } finally {
      setSendingEmail(false);
    }
  }

  async function handleStartProduction() {
    if (!emailSent) {
      setError("Send the acceptance email to the client before starting production.");
      return;
    }
    setStarting(true);
    setError("");
    try {
      const ok = await onStartProduction({ skipClientEmail: true });
      if (!ok) {
        setError("Could not start production for this job.");
        return;
      }
      onComplete?.();
      onClose();
    } finally {
      setStarting(false);
    }
  }

  async function refreshBalance() {
    try {
      const target = await ensureJobPaymentTarget(row);
      setPayRecordId(target.id);
      setBalanceDue(target.balanceDue);
      setHistoryRefreshKey((value) => value + 1);
    } catch {
      // balance refresh is best-effort
    }
  }

  const overlay = (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center overflow-y-auto bg-zinc-950/50 p-4 sm:p-8"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="production-handoff-title"
        className="my-auto flex max-h-[min(92vh,880px)] w-full max-w-lg flex-col overflow-hidden rounded-2xl border border-zinc-200 bg-white shadow-xl"
        onClick={(event) => event.stopPropagation()}
      >
        <header className="shrink-0 border-b border-zinc-200 px-5 py-4">
          <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-zinc-500">
            Won job · handoff
          </p>
          <h2 id="production-handoff-title" className="mt-1 text-lg font-semibold text-zinc-900">
            {jobTitle(row)}
          </h2>
          <p className="mt-1 text-sm text-zinc-500">
            Agreement, payment, and client email — then move this job into Projects.
          </p>
        </header>

        <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-5 py-4">
          {error ? (
            <div className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700" role="alert">
              <p>{error}</p>
              <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-sm">
                {emailSetupPath ? (
                  <Link
                    href={emailSetupPath}
                    className="font-medium text-red-900 underline"
                  >
                    Email settings
                  </Link>
                ) : null}
                <a
                  href="https://myaccount.google.com/apppasswords"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="font-medium text-red-900 underline"
                >
                  Gmail App Password
                </a>
              </div>
            </div>
          ) : null}
          {message ? (
            <p className="rounded-md bg-emerald-50 px-3 py-2 text-sm text-emerald-800">{message}</p>
          ) : null}

          <section>
            <h3 className="text-sm font-semibold text-zinc-900">Onboarding agreement</h3>
            <p className="mt-1 text-xs text-zinc-500">
              Client must accept this policy before production is scheduled.
            </p>
            <div className="mt-3 max-h-40 overflow-y-auto rounded-lg border border-zinc-200 bg-zinc-50 p-3 text-xs leading-relaxed text-zinc-700">
              {ONBOARDING_SECTIONS.map((section) => (
                <div key={section.title}>
                  <p className="font-semibold text-zinc-900">{section.title}</p>
                  <p className="mt-1 mb-3">{section.body}</p>
                </div>
              ))}
            </div>
            <label className="mt-3 flex cursor-pointer items-start gap-2 text-sm text-zinc-800">
              <input
                type="checkbox"
                className="mt-0.5"
                checked={agreementAccepted}
                onChange={(event) => setAgreementAccepted(event.target.checked)}
              />
              <span>Client has reviewed and accepts the onboarding agreement</span>
            </label>
          </section>

          <section className="rounded-xl border border-zinc-200 bg-zinc-50 p-4">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-zinc-500">Stripe</p>
            <h3 className="mt-1 text-sm font-semibold text-zinc-900">Payment portal</h3>
            {loading ? (
              <p className="mt-2 text-sm text-zinc-500">Loading balance…</p>
            ) : balanceDue <= 0.01 ? (
              <p className="mt-2 text-sm text-emerald-700">No balance due on this quote.</p>
            ) : (
              <>
                <p className="mt-1 text-sm text-zinc-600">
                  Open balance:{" "}
                  <span className="font-semibold tabular-nums text-zinc-900">
                    {formatMoney(balanceDue)}
                  </span>
                </p>
                <StripePayLink email={email} balanceDue={balanceDue} row={row} />
                {payRecordId ? (
                  <div className="mt-4 border-t border-zinc-200 pt-4">
                    <p className="mb-2 text-xs font-medium text-zinc-600">Record a manual payment</p>
                    <AdminPaymentControls
                      recordId={payRecordId}
                      invoiceLabel={jobTitle(row)}
                      balanceDue={balanceDue}
                      compact
                      onApplied={() => void refreshBalance()}
                    />
                  </div>
                ) : null}
              </>
            )}
          </section>

          <HandoffPaymentHistory
            opportunityId={row.id}
            payRecordId={payRecordId}
            refreshKey={historyRefreshKey}
          />

          <section>
            <h3 className="text-sm font-semibold text-zinc-900">Email client</h3>
            <p className="mt-1 text-xs text-zinc-500">
              Sends from overdriveteam.i7@gmail.com with PDF and Stripe payment link when available.
            </p>
            {emailReady === false && emailHint ? (
              <p className="mt-2 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-950">
                {emailHint}
              </p>
            ) : null}
            <label className="mt-3 block text-xs font-medium text-zinc-600">
              Client email
              <input
                type="email"
                className="field mt-1 w-full text-sm"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                placeholder="client@company.com"
                autoComplete="email"
              />
            </label>
            <button
              type="button"
              className="btn mt-3 w-full text-sm disabled:opacity-40"
              disabled={sendingEmail || loading || !agreementAccepted}
              onClick={() => void handleSendEmail()}
            >
              {sendingEmail ? "Sending…" : emailSent ? "Resend acceptance email" : "Send acceptance & payment email"}
            </button>
          </section>
        </div>

        <footer className="flex shrink-0 flex-col gap-2 border-t border-zinc-200 px-5 py-4 sm:flex-row sm:justify-end">
          <button type="button" className="btn-outline text-sm" onClick={onClose} disabled={starting}>
            Cancel
          </button>
          <button
            type="button"
            className="btn text-sm disabled:opacity-40"
            disabled={starting || !emailSent}
            title={emailSent ? undefined : "Send the client email first"}
            onClick={() => void handleStartProduction()}
          >
            {starting ? "Starting…" : "Send to production"}
          </button>
        </footer>
      </div>
    </div>
  );

  if (typeof document === "undefined") return null;
  return createPortal(overlay, document.body);
}

type HistoryRow = {
  id: string;
  at: string;
  amount: number;
  label: string;
  detail: string;
};

function formatHistoryDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

function HandoffPaymentHistory({
  opportunityId,
  payRecordId,
  refreshKey,
}: {
  opportunityId: string;
  payRecordId: string;
  refreshKey: number;
}) {
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [rows, setRows] = useState<HistoryRow[]>([]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoading(true);
      try {
        const merged: HistoryRow[] = [];

        if (payRecordId) {
          try {
            const { record } = await fetchRecordById(payRecordId);
            let entries = readDocumentPaymentHistory(record);
            const state = record.data.state as { amountPaid?: number } | undefined;
            const amountPaid = Number(state?.amountPaid ?? record.data.amountPaid ?? 0);
            if (entries.length === 0 && amountPaid > 0.009) {
              entries = [
                {
                  id: "legacy-paid",
                  amount: amountPaid,
                  at: record.updatedAt,
                  kind: "partial",
                  source: "admin",
                },
              ];
            }
            for (const entry of entries) {
              merged.push({
                id: `doc-${entry.id}`,
                at: entry.at,
                amount: entry.amount,
                label: entry.kind === "paid_in_full" ? "Paid in full" : "Document payment",
                detail: "Quote / invoice",
              });
            }
          } catch {
            // document history optional
          }
        }

        try {
          const response = await fetch(
            `/api/crm/payments/job?opportunityId=${encodeURIComponent(opportunityId)}`
          );
          const body = (await response.json().catch(() => ({}))) as {
            payments?: Array<{
              id: string;
              amount_cents: number;
              status?: string;
              provider?: string;
              method?: string;
              note?: string;
              received_on?: string;
              recorded_by?: string;
              created_at?: string;
            }>;
          };
          if (response.ok) {
            for (const payment of body.payments ?? []) {
              merged.push({
                id: `crm-${payment.id}`,
                at: payment.created_at || payment.received_on || new Date().toISOString(),
                amount: (Number(payment.amount_cents) || 0) / 100,
                label: String(payment.status ?? "succeeded") === "succeeded" ? "Wallet payment" : "Payment",
                detail: [
                  payment.provider,
                  payment.method,
                  payment.note,
                  payment.recorded_by ? `by ${payment.recorded_by}` : "",
                ]
                  .filter(Boolean)
                  .join(" · "),
              });
            }
          }
        } catch {
          // wallet history optional
        }

        merged.sort((a, b) => new Date(b.at).getTime() - new Date(a.at).getTime());
        if (!cancelled) setRows(merged);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [opportunityId, payRecordId, refreshKey]);

  return (
    <section className="overflow-hidden rounded-xl border border-zinc-200 bg-white">
      <button
        type="button"
        className="flex w-full items-center gap-2 px-4 py-3 text-left hover:bg-zinc-50"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        <AdminIcon
          name="chevron-down"
          size={16}
          className={`shrink-0 text-zinc-400 transition-transform ${open ? "rotate-180" : ""}`}
        />
        <span className="flex-1 text-sm font-semibold text-zinc-900">Payment history</span>
        <span className="rounded-full bg-zinc-100 px-2 py-0.5 text-[11px] font-medium tabular-nums text-zinc-600">
          {loading ? "…" : rows.length}
        </span>
      </button>
      {open ? (
        <div className="border-t border-zinc-200 px-4 py-3">
          {loading ? (
            <p className="text-sm text-zinc-500">Loading payments…</p>
          ) : rows.length === 0 ? (
            <p className="text-sm text-zinc-500">No payments recorded for this job yet.</p>
          ) : (
            <ul className="divide-y divide-zinc-100">
              {rows.map((entry) => (
                <li key={entry.id} className="flex items-start justify-between gap-3 py-2.5 first:pt-0 last:pb-0">
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-zinc-900">{entry.label}</p>
                    <p className="mt-0.5 text-xs text-zinc-500">{formatHistoryDate(entry.at)}</p>
                    {entry.detail ? (
                      <p className="mt-0.5 truncate text-xs text-zinc-500">{entry.detail}</p>
                    ) : null}
                  </div>
                  <p className="shrink-0 text-sm font-semibold tabular-nums text-emerald-700">
                    {formatMoney(entry.amount)}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : null}
    </section>
  );
}

function StripePayLink({
  email,
  balanceDue,
  row,
}: {
  email: string;
  balanceDue: number;
  row: PipelineLead;
}) {
  const [href, setHref] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void resolveJobDocumentState(row).then((state) => {
      if (cancelled) return;
      setHref(stripeDocumentPayUrl(state, email, balanceDue));
    });
    return () => {
      cancelled = true;
    };
  }, [row, email, balanceDue]);

  if (!href) {
    return (
      <p className="mt-2 text-xs text-zinc-500">
        Add a valid client email and ensure the balance is at least $0.50 to open Stripe checkout.
      </p>
    );
  }

  return (
    <a
      className="btn mt-3 inline-flex w-full justify-center text-sm"
      href={href}
      target="_blank"
      rel="noopener noreferrer"
    >
      Pay {formatMoney(balanceDue)} with Stripe
    </a>
  );
}