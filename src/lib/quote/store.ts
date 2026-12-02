import { createHash } from "crypto";
import { headers } from "next/headers";
import { MASTER_PROFILE_ID } from "@/lib/admin-auth-constants";
import { acceptQuoteVersion, createQuoteVersion, crmClient, setOpportunityStage } from "@/lib/crm/db";
import { assertTransition } from "@/lib/crm/pipeline-map";
import { ONBOARDING_SECTIONS } from "@/lib/onboarding/policy";
import { sendPlainEmail } from "@/lib/invoice-email-server";
import {
  emptyIntake,
  mergeIntake,
  needsManualReview,
  stepError,
  type QuoteIntake,
} from "@/lib/quote/intake";
import { centsFromBudget } from "@/lib/crm/money";
import { suggestLines, type PricingRule } from "@/lib/quote/pricing";
import type { DraftState } from "@/lib/drafts";
import { deletedDocumentOpportunityIds } from "@/lib/storage/internalDatabase";

const POLICY_VERSION = createHash("sha256")
  .update(JSON.stringify(ONBOARDING_SECTIONS))
  .digest("hex")
  .slice(0, 16);

function asIntake(value: unknown, email: string, name: string): QuoteIntake {
  const base = emptyIntake({ email, name });
  if (!value || typeof value !== "object") return base;
  return mergeIntake(base, value as Partial<QuoteIntake>);
}

export type PortalQuoteDraft = {
  id: string;
  title: string;
  service: string;
  updatedAt: string;
  step: number;
};

export async function listPortalDrafts(portalUserId: string): Promise<PortalQuoteDraft[]> {
  const supabase = crmClient();
  const { data, error } = await supabase
    .from("opportunities")
    .select("id, title, service_interest, updated_at, intake_step")
    .eq("portal_user_id", portalUserId)
    .eq("lifecycle", "draft")
    .is("archived_at", null)
    .order("updated_at", { ascending: false });
  if (error) throw new Error(error.message);
  const removedJobs = await deletedDocumentOpportunityIds();
  return (data ?? [])
    .filter((row) => !removedJobs.has(String(row.id)))
    .map((row) => ({
      id: String(row.id),
      title: String(row.title ?? "").trim() || "Draft project",
      service: String(row.service_interest ?? "").trim(),
      updatedAt: String(row.updated_at ?? ""),
      step: Number(row.intake_step ?? 0),
    }));
}

export async function loadDraft(portalUserId: string, email: string, name: string) {
  const supabase = crmClient();
  const { data, error } = await supabase
    .from("opportunities")
    .select("id, lifecycle, intake, intake_step, locale")
    .eq("portal_user_id", portalUserId)
    .eq("lifecycle", "draft")
    .order("updated_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) return { id: "", step: 0, intake: emptyIntake({ email, name }) };
  return {
    id: String(data.id),
    step: Number(data.intake_step ?? 0),
    intake: asIntake(data.intake, email, name),
  };
}

export async function saveDraft(input: {
  portalUserId: string;
  email: string;
  name: string;
  intake: QuoteIntake;
  step: number;
  locale: string;
}) {
  const supabase = crmClient();
  const intake = mergeIntake(emptyIntake({ email: input.email, name: input.name }), {
    ...input.intake,
    email: input.email,
  });
  const existing = await loadDraft(input.portalUserId, input.email, input.name);
  const budgetCents = centsFromBudget(intake.budget);
  const fields = {
    intake,
    intake_step: input.step,
    locale: input.locale === "es" ? "es" : "en",
    title: intake.projectName.trim() || "Draft project",
    service_interest: intake.service,
    description: intake.description,
    preferred_contact: intake.preferredContact,
    budget_range: intake.budget,
    desired_timeline: intake.timeline,
    content_ready: !intake.business.later,
    ...(budgetCents > 0 ? { estimated_value_cents: budgetCents } : {}),
  };
  if (existing.id) {
    const { error } = await supabase.from("opportunities").update(fields).eq("id", existing.id);
    if (error) throw new Error(error.message);
    return existing.id;
  }

  const { data: existingClient } = await supabase
    .from("clients")
    .select("id")
    .eq("profile_id", MASTER_PROFILE_ID)
    .ilike("email", input.email)
    .limit(1)
    .maybeSingle();
  let clientId = existingClient?.id ? String(existingClient.id) : "";
  if (!clientId) {
    const { data: client, error: clientError } = await supabase
      .from("clients")
      .insert({
        profile_id: MASTER_PROFILE_ID,
        display_name: intake.name.trim() || input.name,
        company_name: intake.company,
        email: input.email,
        phone: intake.phone,
        website: intake.website,
      })
      .select("id")
      .single();
    if (clientError || !client) throw new Error(clientError?.message ?? "Could not save the draft.");
    clientId = String(client.id);
  }

  const { data: opportunity, error } = await supabase
    .from("opportunities")
    .insert({
      client_id: clientId,
      profile_id: MASTER_PROFILE_ID,
      portal_user_id: input.portalUserId,
      owner_profile_id: MASTER_PROFILE_ID,
      source: "manual",
      lifecycle: "draft",
      stage: "new_lead",
      ...fields,
    })
    .select("id")
    .single();
  if (error || !opportunity) throw new Error(error?.message ?? "Could not save the draft.");
  return String(opportunity.id);
}

export async function submitDraft(input: {
  portalUserId: string;
  email: string;
  name: string;
  locale: string;
}) {
  const draft = await loadDraft(input.portalUserId, input.email, input.name);
  if (!draft.id) throw new Error("Save the draft before submitting.");
  for (const step of [0, 1, 6]) {
    const message = stepError(draft.intake, step);
    if (message) throw new Error(message);
  }
  assertTransition("draft", "submitted");
  const headerStore = await headers();
  const ip = headerStore.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "";
  const userAgent = headerStore.get("user-agent") ?? "";
  const supabase = crmClient();
  const { error } = await supabase
    .from("opportunities")
    .update({
      lifecycle: "submitted",
      source: "website",
      landing_page: "/quote",
      campaign: "Request Quote",
      content_ready: !draft.intake.business.later,
      intake: {
        ...draft.intake,
        policy: {
          version: POLICY_VERSION,
          typedName: draft.intake.typedName.trim(),
          acceptedAt: new Date().toISOString(),
          ip,
          userAgent,
        },
        manualReview: needsManualReview(draft.intake),
      },
    })
    .eq("id", draft.id)
    .eq("portal_user_id", input.portalUserId);
  if (error) throw new Error(error.message);
  await setOpportunityStage({
    opportunityId: draft.id,
    profileId: MASTER_PROFILE_ID,
    stage: "new_lead",
    actor: input.email,
    reason: "Quote request submitted",
  });
  await supabase
    .from("opportunities")
    .update({ lifecycle: "submitted" })
    .eq("id", draft.id);
  const spanish = input.locale === "es";
  await sendPlainEmail({
    to: input.email,
    subject: spanish ? "Recibimos tu solicitud" : "We received your quote request",
    text: spanish
      ? `Hola ${draft.intake.name}. Revisaremos ${draft.intake.projectName} y enviaremos la cotización.`
      : `Hi ${draft.intake.name}. We received ${draft.intake.projectName} and will review it before sending a quote.`,
  }).catch(() => undefined);
  return draft.id;
}

export async function listPricingRules(): Promise<PricingRule[]> {
  const supabase = crmClient();
  const { data, error } = await supabase
    .from("pricing_rules")
    .select("service, item_key, label, amount_cents, per_unit")
    .order("service");
  if (error) throw new Error(error.message);
  return (data ?? []).map((row) => ({
    service: String(row.service),
    itemKey: String(row.item_key),
    label: String(row.label),
    amountCents: Number(row.amount_cents ?? 0),
    perUnit: row.per_unit === "page" || row.per_unit === "language" ? row.per_unit : "once",
  }));
}

export async function savePricingRule(rule: PricingRule) {
  const supabase = crmClient();
  const { error } = await supabase.from("pricing_rules").upsert(
    {
      service: rule.service,
      item_key: rule.itemKey,
      label: rule.label,
      amount_cents: rule.amountCents,
      per_unit: rule.perUnit,
    },
    { onConflict: "service,item_key" }
  );
  if (error) throw new Error(error.message);
}

export function draftFromSuggestion(input: {
  intake: QuoteIntake;
  email: string;
  lines: Array<{ label: string; amountCents: number; quantity: number }>;
}): DraftState {
  const expires = new Date();
  expires.setUTCDate(expires.getUTCDate() + 14);
  return {
    docType: "Quote",
    taxRate: 0,
    client: {
      clientName: input.intake.name,
      companyName: input.intake.company,
      email: input.email,
      phone: input.intake.phone,
      url: input.intake.website,
      addressLine1: "",
      addressLine2: "",
      city: "",
      state: "",
      zipCode: "",
      projectName: input.intake.projectName,
      documentNumber: "",
      issueDate: new Date().toISOString().slice(0, 10),
      dueDate: expires.toISOString().slice(0, 10),
    },
    services: input.lines.map((line, index) => ({
      id: index + 1,
      service: line.label,
      description: line.label,
      quantity: line.quantity,
      unitPrice: line.amountCents / 100,
    })),
    laborTitle: "",
    laborHours: 0,
    laborRate: 0,
    deposit: 50,
    notes: input.intake.customFunction,
  };
}

export async function buildSuggestedQuote(opportunityId: string, profileId: string) {
  const supabase = crmClient();
  const { data, error } = await supabase
    .from("opportunities")
    .select("id, intake, clients(email)")
    .eq("id", opportunityId)
    .eq("profile_id", profileId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) throw new Error("Opportunity not found.");
  const client = Array.isArray(data.clients) ? data.clients[0] : data.clients;
  const intake = asIntake(data.intake, String(client?.email ?? ""), "");
  const lines = suggestLines(intake, await listPricingRules());
  const expires = new Date();
  expires.setUTCDate(expires.getUTCDate() + 14);
  const version = await createQuoteVersion({
    profileId,
    opportunityId,
    state: draftFromSuggestion({ intake, email: String(client?.email ?? ""), lines }),
    depositType: "percent",
    depositPercent: 50,
    revisionAllowance: 3,
    expiresOn: expires.toISOString().slice(0, 10),
    scopeSummary: intake.description,
    scheduleNotes: "3–5 business days after readiness for qualifying scope.",
    terms: "50% deposit to start. 50% before launch. Three revision rounds included. Extra rounds are $25.",
  });
  return { version, lines };
}

export async function acknowledgeStack(input: {
  opportunityId: string;
  actor: string;
  items: Array<{ serviceKey: string; owner: string; estCost: string; notes: string }>;
}) {
  if (input.items.length === 0) throw new Error("Select the stack this quote needs.");
  const supabase = crmClient();
  const now = new Date().toISOString();
  for (const item of input.items) {
    const { error } = await supabase.from("stack_requirements").upsert(
      {
        opportunity_id: input.opportunityId,
        service_key: item.serviceKey,
        owner: item.owner || "client",
        est_cost: item.estCost,
        notes: item.notes,
        acknowledged_by: input.actor,
        acknowledged_at: now,
      },
      { onConflict: "opportunity_id,service_key" }
    );
    if (error) throw new Error(error.message);
  }
}

export async function acceptClientQuote(input: {
  email: string;
  opportunityId: string;
  typedName: string;
  ip: string;
  userAgent: string;
}) {
  if (input.typedName.trim().length < 3) throw new Error("Type your full name to accept.");
  const supabase = crmClient();
  const { data: version, error } = await supabase
    .from("quote_versions")
    .select("id, expires_on")
    .eq("opportunity_id", input.opportunityId)
    .order("version_number", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!version) throw new Error("The quote is not ready yet.");
  if (version.expires_on && String(version.expires_on) < new Date().toISOString().slice(0, 10)) {
    throw new Error("This quote has expired. Ask us to send a new one.");
  }
  const accepted = await acceptQuoteVersion({
    profileId: MASTER_PROFILE_ID,
    quoteVersionId: String(version.id),
    actor: input.typedName.trim(),
    ip: input.ip,
    userAgent: input.userAgent,
  });
  await supabase
    .from("opportunities")
    .update({ lifecycle: "deposit_pending" })
    .eq("id", input.opportunityId);
  await supabase
    .from("agreements")
    .update({
      status: "accepted",
      accepted_at: new Date().toISOString(),
      accepted_by: input.typedName.trim(),
    })
    .eq("order_id", accepted.orderId);
}

export { POLICY_VERSION };
