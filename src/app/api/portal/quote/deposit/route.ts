import { NextResponse } from "next/server";
import { crmClient, issueInvoice } from "@/lib/crm/db";
import { getPortalAccount } from "@/lib/crm/portal-account";
import { MASTER_PROFILE_ID } from "@/lib/admin-auth-constants";
import { createCrmEmbeddedCheckout, stripePublishableKey } from "@/lib/stripe-checkout";

export async function POST(request: Request) {
  const account = await getPortalAccount();
  if (!account) return NextResponse.json({ error: "Sign in required." }, { status: 401 });
  const body = (await request.json()) as { opportunityId?: string; invoiceId?: string };
  const supabase = crmClient();
  const { data: opportunity } = await supabase
    .from("opportunities")
    .select("id, clients!inner(email)")
    .eq("id", String(body.opportunityId ?? ""))
    .maybeSingle();
  const client = Array.isArray(opportunity?.clients) ? opportunity.clients[0] : opportunity?.clients;
  if (!opportunity || String(client?.email ?? "").toLowerCase() !== account.email.toLowerCase()) {
    return NextResponse.json({ error: "Quote not found." }, { status: 404 });
  }
  let invoiceId = String(body.invoiceId ?? "");
  if (!invoiceId) {
    const { data: order } = await supabase
      .from("orders")
      .select("id, invoices(id, kind, status, total_cents, currency, document_number)")
      .eq("opportunity_id", opportunity.id)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    const invoices = order?.invoices ?? [];
    const deposit = invoices.find((invoice) => invoice.kind === "deposit" && invoice.status !== "void" && invoice.status !== "paid");
    if (!deposit?.id) return NextResponse.json({ error: "No deposit invoice is open." }, { status: 400 });
    invoiceId = String(deposit.id);
    if (deposit.status === "draft") await issueInvoice(invoiceId, MASTER_PROFILE_ID);
  }
  const { data: invoice } = await supabase
    .from("invoices")
    .select("id, document_number, total_cents, currency, status")
    .eq("id", invoiceId)
    .maybeSingle();
  if (!invoice || invoice.status === "paid" || invoice.status === "void") {
    return NextResponse.json({ error: "This invoice cannot be paid." }, { status: 400 });
  }
  const publishableKey = stripePublishableKey();
  if (!publishableKey) {
    return NextResponse.json({ error: "Stripe publishable key is not configured." }, { status: 503 });
  }
  const checkout = await createCrmEmbeddedCheckout({
    invoiceId: invoice.id,
    documentNumber: invoice.document_number,
    amountCents: invoice.total_cents,
    currency: invoice.currency,
    email: account.email,
  });
  if (!checkout) return NextResponse.json({ error: "Stripe checkout is unavailable." }, { status: 503 });
  return NextResponse.json({ clientSecret: checkout.clientSecret, publishableKey });
}
