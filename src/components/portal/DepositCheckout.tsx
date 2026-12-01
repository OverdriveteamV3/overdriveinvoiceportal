"use client";

import { useEffect, useState } from "react";

type Props = {
  opportunityId: string;
  es: boolean;
};

export default function DepositCheckout({ opportunityId, es }: Props) {
  const [error, setError] = useState("");
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let checkout: { destroy: () => void } | null = null;
    let cancelled = false;
    const mountId = `deposit-checkout-${opportunityId}`;

    async function open() {
      const response = await fetch("/api/portal/quote/deposit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ opportunityId }),
      });
      const payload = (await response.json()) as {
        clientSecret?: string;
        publishableKey?: string;
        error?: string;
      };
      if (cancelled) return;
      if (!response.ok || !payload.clientSecret || !payload.publishableKey) {
        setError(payload.error || (es ? "El pago no está listo." : "Payment is not ready."));
        return;
      }
      const { loadStripe } = await import("@stripe/stripe-js");
      const stripe = await loadStripe(payload.publishableKey);
      if (!stripe || cancelled) {
        setError(es ? "Stripe no cargó." : "Stripe could not load.");
        return;
      }
      const embedded = await stripe.createEmbeddedCheckoutPage({ clientSecret: payload.clientSecret });
      if (cancelled) {
        embedded.destroy();
        return;
      }
      checkout = embedded;
      embedded.mount(`#${mountId}`);
      setReady(true);
    }

    open().catch(() => {
      if (!cancelled) setError(es ? "El pago no está listo." : "Payment is not ready.");
    });

    return () => {
      cancelled = true;
      checkout?.destroy();
    };
  }, [es, opportunityId]);

  return (
    <div className="od-quote-pay">
      <p>{es ? "Anticipo del 50% para empezar." : "50% deposit to start the job."}</p>
      {error ? <p role="alert">{error}</p> : null}
      {!error && !ready ? <p>{es ? "Abriendo el pago…" : "Opening payment…"}</p> : null}
      <div id={`deposit-checkout-${opportunityId}`} />
    </div>
  );
}
