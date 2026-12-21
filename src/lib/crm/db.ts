import { MASTER_PROFILE_ID } from "@/lib/admin-auth-constants";
import { getSupabaseAdmin } from "@/lib/storage/supabaseDatabaseStore";
import type { DraftState } from "@/lib/drafts";
import {
  calculateDraftTotals,
  createDefaultState,
  stackLines,
  systemLines,
} from "@/lib/drafts";
import { resolveStateFromDocumentRecord } from "@/lib/client-balances";
import {
  centsFromBudget,
  dollarsToCents,
  invoiceStatusFromMoney,
  USD,
  sumUsd,
  type InvoiceMoneyStatus,
} from "@/lib/crm/money";
import {
  inProductionFromProjectRows,
  shouldShowOnPipelineBoard,
} from "@/lib/crm/pipeline-board-visibility";
import { columnForStage, lifecycleForSalesStage } from "@/lib/crm/pipeline-map";
import { projectWorklistBucket } from "@/lib/crm/project-worklist";
import { PRODUCTION_JOB_TASK_IDS } from "@/lib/crm/pipeline-tasks";
import { isProductionJobComplete } from "@/lib/crm/project-worklist";
import { canCloseWon, isOpenPipelineStage, isSalesStage, type SalesStage } from "@/lib/crm/stages";
import { opportunityIdFromRecord } from "@/lib/document-list-meta";
import { readDocumentPaymentHistory } from "@/lib/document-payment-history";
import type { StoredRecord } from "@/lib/storage/dataBins";
import { draftStateToSyncRecords } from "@/lib/storage/dbClient";
import { bulkUpsertRecords, deletedDocumentOpportunityIds, getDeletedRecords, getRecordsByBin, promoteQuotesToInvoices, readDatabase } from "@/lib/storage/internalDatabase";
import { belongsToScope } from "@/lib/storage/storage-scope";
import { quoteFormDetails } from "@/lib/quote/intake";
import { storageScopeFromProfileId } from "@/lib/storage/storage-auth";

export function crmClient() {
  const supabase = getSupabaseAdmin();
  if (!supabase) {
    throw new Error("Supabase is not configured.");
  }
  return supabase;
}

export function isCrmEnabled(): boolean {
  const flag = process.env.CRM_ENABLED?.trim().toLowerCase();
  return flag !== "0" && flag !== "false";
}

function snapshotFromDraft(state: DraftState) {
  const totals = calculateDraftTotals(state);
  return {
    snapshot: {
      docType: state.docType,
      taxRate: state.taxRate,
      discountPercent: state.discountPercent ?? 0,
      client: state.client,
      notes: state.notes,
      services: state.services.map((item) => ({
        service: item.service,
        description: item.description,
        quantity: item.quantity,
        unitPriceCents: dollarsToCents(item.unitPrice),
      })),
      stack: stackLines(state).map((item) => ({
        service: item.service,
        description: item.description,
        quantity: item.quantity,
        unitPriceCents: dollarsToCents(item.unitPrice),
        recurring: item.recurring === true,
      })),
      systems: systemLines(state).map((line) => ({
        title: line.title,
        description: line.description,
        hours: line.hours,
        rateCents: dollarsToCents(line.rate),
      })),
      labor: {
        title: state.laborTitle,
        hours: state.laborHours,
        rateCents: dollarsToCents(state.laborRate),
      },
    },
    totalCents: dollarsToCents(totals.grandTotal),
    taxCents: dollarsToCents(totals.taxAmount),
  };
}

export async function listOpportunities(profileId: string) {
  const supabase = crmClient();
  const { data, error } = await supabase
    .from("opportunities")
    .select("*, clients(display_name, company_name, email, phone, website), opportunity_stage_events(to_stage, reason, created_at)")
    .eq("profile_id", profileId)
    .order("updated_at", { ascending: false });
  if (error) throw new Error(error.message);
  return data ?? [];
}

/** Open pipeline board — excludes archived deals and jobs already in Projects. */
export async function listPipelineBoardOpportunities(profileId: string) {
  const supabase = crmClient();
  const { data, error } = await supabase
    .from("opportunities")
    .select("*, clients(display_name, company_name, email, phone, website), opportunity_stage_events(to_stage, reason, created_at)")
    .eq("profile_id", profileId)
    .is("archived_at", null)
    .order("updated_at", { ascending: false });
  if (error) throw new Error(error.message);
  const rows = data ?? [];

  const { data: projects, error: projectError } = await supabase
    .from("projects")
    .select("orders(opportunity_id)")
    .eq("profile_id", profileId);
  if (projectError) throw new Error(projectError.message);

  const inProduction = inProductionFromProjectRows(projects ?? []);

  return rows.filter((row) => shouldShowOnPipelineBoard(row, inProduction));
}

function clampTemperature(value: number) {
  if (!Number.isFinite(value)) return 66;
  return Math.min(100, Math.max(32, Math.round(value)));
}

export async function createOpportunity(input: {
  profileId: string;
  actor: string;
  displayName: string;
  companyName?: string;
  email?: string;
  phone?: string;
  website?: string;
  title: string;
  serviceInterest?: string;
  description?: string;
  source: string;
  landingPage?: string;
  campaign?: string;
  preferredContact?: string;
  budgetRange?: string;
  desiredTimeline?: string;
  estimatedValueCents?: number;
  nextAction?: string;
  followUpOn?: string | null;
  temperatureF?: number;
  ownerProfileId?: string;
  assigneeName?: string;
  address?: string;
  socialHandle?: string;
  socialPlatform?: string;
}) {
  const supabase = crmClient();
  const email = (input.email ?? "").trim().toLowerCase();
  let possibleDuplicate: string | null = null;
  if (email) {
    const { data: matches } = await supabase
      .from("clients")
      .select("id")
      .eq("profile_id", input.profileId)
      .ilike("email", email)
      .limit(1);
    possibleDuplicate = matches?.[0]?.id ?? null;
  }

  const { data: client, error: clientError } = await supabase
    .from("clients")
    .insert({
      profile_id: input.profileId,
      display_name: input.displayName.trim(),
      company_name: input.companyName?.trim() ?? "",
      email,
      phone: input.phone?.trim() ?? "",
      website: input.website?.trim() ?? "",
      possible_duplicate_of: possibleDuplicate,
    })
    .select("id")
    .single();
  if (clientError || !client) throw new Error(clientError?.message ?? "Client was not created.");

  if (email) {
    await supabase.from("client_contacts").insert({
      client_id: client.id,
      name: input.displayName.trim(),
      email,
      phone: input.phone?.trim() ?? "",
      is_primary: true,
    });
  }

  const { data: opportunity, error } = await supabase
    .from("opportunities")
    .insert({
      client_id: client.id,
      profile_id: input.profileId,
      title: input.title.trim(),
      service_interest: input.serviceInterest?.trim() ?? "",
      description: input.description?.trim() ?? "",
      source: input.source,
      landing_page: input.landingPage?.trim() ?? "",
      campaign: input.campaign?.trim() ?? "",
      preferred_contact: input.preferredContact?.trim() ?? "",
      budget_range: input.budgetRange?.trim() ?? "",
      desired_timeline: input.desiredTimeline?.trim() ?? "",
      owner_profile_id: input.ownerProfileId?.trim() || input.profileId,
      next_action: input.nextAction?.trim() || "Qualify the lead",
      follow_up_on: input.followUpOn ?? null,
      estimated_value_cents: input.estimatedValueCents ?? 0,
      currency: USD,
    })
    .select("id")
    .single();
  if (error || !opportunity) throw new Error(error?.message ?? "Opportunity was not created.");

  const intake: Record<string, unknown> = {};
  if (input.temperatureF !== undefined) {
    intake.temperatureF = clampTemperature(input.temperatureF);
  }
  if (input.address?.trim()) intake.address = input.address.trim();
  if (input.socialPlatform?.trim()) intake.socialPlatform = input.socialPlatform.trim();
  if (input.socialHandle?.trim()) intake.socialHandle = input.socialHandle.trim();
  if (input.assigneeName?.trim()) {
    intake.pipeline = { agent: input.assigneeName.trim() };
  }
  if (Object.keys(intake).length > 0) {
    await supabase.from("opportunities").update({ intake }).eq("id", opportunity.id);
  }

  await supabase.from("opportunity_stage_events").insert({
    opportunity_id: opportunity.id,
    actor: input.actor,
    from_stage: null,
    to_stage: "new_lead",
    reason: "Created",
  });
  await supabase.from("activities").insert({
    opportunity_id: opportunity.id,
    profile_id: input.profileId,
    kind: "task",
    body: input.nextAction?.trim() || "Qualify the lead",
    due_on: input.followUpOn ?? null,
    assignee_profile_id: input.ownerProfileId?.trim() || input.profileId,
  });
  await supabase.from("audit_events").insert({
    actor: input.actor,
    action: "opportunity_created",
    entity_type: "opportunity",
    entity_id: opportunity.id,
    summary: { source: input.source, possibleDuplicate },
  });

  await ensureDirectoryClient({
    profileId: input.profileId,
    clientId: client.id as string,
    displayName: input.displayName,
    companyName: input.companyName,
    email: input.email,
    phone: input.phone,
    website: input.website,
  }).catch(() => undefined);

  return { opportunityId: opportunity.id as string, clientId: client.id as string, possibleDuplicate };
}

async function ensureDirectoryClient(input: {
  profileId: string;
  clientId: string;
  displayName: string;
  companyName?: string;
  email?: string;
  phone?: string;
  website?: string;
}) {
  const { getRecordsByBin, upsertRecord } = await import("@/lib/storage/internalDatabase");
  const { storageScopeFromProfileId } = await import("@/lib/storage/storage-auth");
  const scope = storageScopeFromProfileId(input.profileId);
  const name = input.displayName.trim();
  const email = (input.email ?? "").trim().toLowerCase();
  const records = await getRecordsByBin(scope, "clients");
  const exists = records.some((record) => {
    if (record.data.catalog !== true && record.id.startsWith("client-") && (record.data.documentId || record.data.draftId)) return false;
    const recordEmail = String(record.data.email ?? "").trim().toLowerCase();
    const recordName = String(record.data.clientName ?? "").trim().toLowerCase();
    return (email !== "" && recordEmail === email) || (name !== "" && recordName === name.toLowerCase());
  });
  if (exists) return;
  await upsertRecord(scope, {
    id: `client-catalog-${input.clientId}`,
    binId: "clients",
    label: name,
    source: "invoice-app",
    data: {
      clientName: name,
      companyName: input.companyName?.trim() ?? "",
      email: input.email?.trim() ?? "",
      phone: input.phone?.trim() ?? "",
      url: input.website?.trim() ?? "",
      catalog: true,
      crmClientId: input.clientId,
    },
  });
}

export async function decideSubmission(input: {
  opportunityId: string;
  profileId: string;
  actor: string;
  decision: "accept" | "decline";
  memo?: string;
}) {
  const supabase = crmClient();
  const { data: row, error } = await supabase
    .from("opportunities")
    .select("id, title, stage")
    .eq("id", input.opportunityId)
    .eq("profile_id", input.profileId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!row) throw new Error("Opportunity not found.");
  if (row.stage !== "new_lead") throw new Error("This request was already decided.");

  const memo = (input.memo ?? "").trim().slice(0, 2000);
  if (input.decision === "decline" && !memo) {
    throw new Error("Add a note so the client knows why this was declined.");
  }

  if (input.decision === "accept") {
    await saveApprovedJobQuote(input.opportunityId, input.profileId);
  }

  const title = String(row.title || "your project").trim().slice(0, 140);
  const stage = input.decision === "accept" ? "qualification" : "closed_lost";
  await setOpportunityStage({
    opportunityId: input.opportunityId,
    profileId: input.profileId,
    stage,
    actor: input.actor,
    reason:
      input.decision === "accept"
        ? "Accepted from a website project request"
        : memo,
  });

  const body =
    input.decision === "accept"
      ? `[portal:accepted] ${title}`
      : `[portal:declined] ${title}\n${memo}`;
  const { error: noteError } = await supabase.from("activities").insert({
    opportunity_id: input.opportunityId,
    profile_id: input.profileId,
    kind: "note",
    body,
    client_visible: true,
  });
  if (noteError) throw new Error(noteError.message);
}

function quoteBudget(value: string) {
  return centsFromBudget(value) / 100;
}

async function quoteStateFromOpportunityRow(
  profileId: string,
  opportunityId: string
): Promise<DraftState> {
  const supabase = crmClient();
  const { data: row, error } = await supabase
    .from("opportunities")
    .select(
      "id, title, service_interest, description, budget_range, desired_timeline, preferred_contact, estimated_value_cents, intake, clients(display_name, company_name, email, phone, website)"
    )
    .eq("id", opportunityId)
    .eq("profile_id", profileId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!row) throw new Error("Opportunity not found.");

  const scope = storageScopeFromProfileId(profileId);
  const quotes = await getRecordsByBin(scope, "quotes");
  const stored = quotes.find(
    (record) =>
      record.id === `quote-${opportunityId}` ||
      String(record.data.opportunityId ?? "") === opportunityId ||
      String(record.data.draftId ?? "") === opportunityId
  );
  if (stored) {
    const resolved = resolveStateFromDocumentRecord(stored);
    if (resolved) return resolved;
  }

  const client = Array.isArray(row.clients) ? row.clients[0] : row.clients;
  const intake =
    row.intake && typeof row.intake === "object" && !Array.isArray(row.intake)
      ? (row.intake as { name?: string; phone?: string; company?: string; website?: string })
      : null;
  const state = createDefaultState("Quote");
  state.client.clientName = intake?.name?.trim() || client?.display_name?.trim() || "";
  state.client.companyName = client?.company_name?.trim() || intake?.company?.trim() || "";
  state.client.email = client?.email?.trim() || "";
  state.client.phone = client?.phone?.trim() || intake?.phone?.trim() || "";
  state.client.url = String(client?.website ?? intake?.website ?? "").replace(/^https?:\/\//, "");
  state.client.projectName = String(row.title ?? "").trim();
  const pipelineDollars = Number(row.estimated_value_cents ?? 0) / 100;
  state.taxRate = 0;
  state.services = [
    {
      id: 1,
      service: String(row.service_interest ?? "").trim() || "Project",
      description: String(row.description ?? "").trim().slice(0, 500),
      quantity: 1,
      unitPrice: pipelineDollars > 0 ? pipelineDollars : quoteBudget(String(row.budget_range ?? "")),
    },
  ];
  state.notes = [row.budget_range, row.desired_timeline, row.preferred_contact]
    .map((value) => String(value ?? "").trim())
    .filter(Boolean)
    .join(" · ");
  return state;
}

async function saveApprovedJobQuote(opportunityId: string, profileId: string) {
  const state = await quoteStateFromOpportunityRow(profileId, opportunityId);

  const records = draftStateToSyncRecords(state, opportunityId, "invoice-app");
  if (records[0]) records[0].data.opportunityId = opportunityId;
  await bulkUpsertRecords(storageScopeFromProfileId(profileId), records, {
    stripClientDocIds: [opportunityId],
    stripDraftDocIds: [opportunityId],
  });
}

const APPROVED_JOB_STAGES = ["qualification", "discovery", "quote_preparation"] as const;

export async function ensureApprovedJobQuotes(profileId: string) {
  if (!isCrmEnabled() || !getSupabaseAdmin()) return;
  const supabase = crmClient();
  const { data, error } = await supabase
    .from("opportunities")
    .select("id, estimated_value_cents")
    .eq("profile_id", profileId)
    .in("stage", [...APPROVED_JOB_STAGES])
    .is("archived_at", null);
  if (error) throw new Error(error.message);
  const scope = storageScopeFromProfileId(profileId);
  const [records, deleted] = await Promise.all([
    getRecordsByBin(scope, "quotes"),
    getDeletedRecords(scope),
  ]);
  const deletedQuoteIds = new Set(
    deleted
      .filter((entry) => entry.record.binId === "quotes")
      .map((entry) => entry.record.id)
  );
  for (const row of data ?? []) {
    const id = String(row.id);
    if (deletedQuoteIds.has(`quote-${id}`)) continue;
    const record = records.find((item) => item.id === `quote-${id}`);
    if (!record) {
      await saveApprovedJobQuote(id, profileId);
      continue;
    }
    const cents = Number(row.estimated_value_cents ?? 0);
    if (cents <= 0) continue;
    const state = resolveStateFromDocumentRecord(record);
    const total = state ? calculateDraftTotals(state).grandTotal : 0;
    if (total <= 0.01) await saveApprovedJobQuote(id, profileId);
  }
}

export async function listClientDecisionNotes(email: string) {
  const target = email.trim().toLowerCase();
  if (!target) return [];
  const supabase = crmClient();
  const { data: clients, error: clientError } = await supabase
    .from("clients")
    .select("id")
    .ilike("email", target);
  if (clientError) throw new Error(clientError.message);
  const clientIds = (clients ?? []).map((client) => client.id as string);
  if (clientIds.length === 0) return [];

  const { data: opportunities, error: opportunityError } = await supabase
    .from("opportunities")
    .select("id, archived_at")
    .in("client_id", clientIds);
  if (opportunityError) throw new Error(opportunityError.message);
  const removedJobs = await deletedDocumentOpportunityIds();
  const opportunityIds = (opportunities ?? [])
    .filter((row) => !row.archived_at && !removedJobs.has(String(row.id)))
    .map((row) => row.id as string);
  if (opportunityIds.length === 0) return [];

  const { data: notes, error: noteError } = await supabase
    .from("activities")
    .select("id, body, created_at")
    .eq("kind", "note")
    .eq("client_visible", true)
    .in("opportunity_id", opportunityIds)
    .order("created_at", { ascending: false });
  if (noteError) throw new Error(noteError.message);
  return (notes ?? []).map((note) => ({
    id: String(note.id),
    body: String(note.body ?? ""),
    createdAt: String(note.created_at ?? ""),
  }));
}

const QUOTE_DECISION_STAGES = ["quote_sent", "negotiation", "accepted_pending", "closed_lost"] as const;
const PENDING_LIFECYCLES = new Set(["submitted", "in_review", "needs_info"]);
const PRICED_STAGES = new Set(["quote_sent", "negotiation", "accepted_pending"]);

export type PortalQuoteLine = {
  service: string;
  quantity: number;
  amountCents: number;
};

export type PortalQuoteView = {
  id: string;
  title: string;
  service: string;
  stage: string;
  lifecycle: string;
  quote: {
    totalCents: number;
    currency: string;
    depositCents: number;
    expiresOn: string | null;
    scope: string;
    schedule: string;
    terms: string;
    lines: PortalQuoteLine[];
  } | null;
};

type QuoteOpportunityRow = {
  id: string;
  title?: string | null;
  stage?: string | null;
  service_interest?: string | null;
  lifecycle?: string | null;
  updated_at?: string | null;
  intake?: unknown;
};

function portalQuoteDismissed(intake: unknown) {
  if (!intake || typeof intake !== "object" || Array.isArray(intake)) return false;
  return Boolean((intake as { portalDismissedAt?: unknown }).portalDismissedAt);
}

function quoteLines(snapshot: unknown): PortalQuoteLine[] {
  if (!snapshot || typeof snapshot !== "object") return [];
  const record = snapshot as {
    services?: Array<{ service?: string; quantity?: number; unitPriceCents?: number }>;
    labor?: { title?: string; hours?: number; rateCents?: number };
  };
  const lines = (record.services ?? []).flatMap((item) => {
    const quantity = Number(item.quantity ?? 0);
    const amountCents = Math.round(quantity * Number(item.unitPriceCents ?? 0));
    const service = String(item.service ?? "").trim();
    if (!service || amountCents <= 0) return [];
    return [{ service, quantity, amountCents }];
  });
  const hours = Number(record.labor?.hours ?? 0);
  const rateCents = Number(record.labor?.rateCents ?? 0);
  if (hours > 0 && rateCents > 0) {
    lines.push({
      service: String(record.labor?.title ?? "").trim() || "Labor",
      quantity: hours,
      amountCents: Math.round(hours * rateCents),
    });
  }
  return lines;
}

function depositDue(version: {
  total_cents?: number | null;
  deposit_type?: string | null;
  deposit_percent?: number | null;
  deposit_cents?: number | null;
}) {
  if (version.deposit_type === "none") return 0;
  if (version.deposit_type === "fixed" || version.deposit_type === "milestone") {
    return Number(version.deposit_cents ?? 0);
  }
  const percent = Number(version.deposit_percent ?? 50);
  return Math.round((Number(version.total_cents ?? 0) * percent) / 100);
}

export async function listPortalQuotes(input: {
  portalUserId: string;
  email: string;
}): Promise<PortalQuoteView[]> {
  const target = input.email.trim().toLowerCase();
  const supabase = crmClient();
  const [owned, emailed] = await Promise.all([
    supabase
      .from("opportunities")
      .select("id, title, stage, service_interest, lifecycle, updated_at, intake")
      .eq("portal_user_id", input.portalUserId)
      .is("archived_at", null)
      .neq("lifecycle", "draft")
      .order("updated_at", { ascending: false }),
    target
      ? supabase
          .from("opportunities")
          .select("id, title, stage, service_interest, lifecycle, updated_at, intake, clients!inner(email)")
          .is("archived_at", null)
          .neq("lifecycle", "draft")
          .ilike("clients.email", target)
          .order("updated_at", { ascending: false })
      : Promise.resolve({ data: [], error: null }),
  ]);
  if (owned.error) throw new Error(owned.error.message);
  if (emailed.error) throw new Error(emailed.error.message);
  const removedJobs = await deletedDocumentOpportunityIds();
  const rows = new Map<string, QuoteOpportunityRow>();
  for (const row of [...(owned.data ?? []), ...(emailed.data ?? [])]) {
    const lifecycle = String(row.lifecycle ?? "");
    const stage = String(row.stage ?? "");
    if (removedJobs.has(String(row.id))) continue;
    if (lifecycle === "draft") continue;
    const pending = PENDING_LIFECYCLES.has(lifecycle);
    const decided = (QUOTE_DECISION_STAGES as readonly string[]).includes(stage);
    if (!pending && !decided) continue;
    if (portalQuoteDismissed(row.intake)) continue;
    rows.set(String(row.id), row);
  }
  const pricedIds = [...rows.values()]
    .filter((row) => PRICED_STAGES.has(String(row.stage ?? "")))
    .map((row) => String(row.id));
  const versions = new Map<string, {
    total_cents?: number | null;
    currency?: string | null;
    deposit_type?: string | null;
    deposit_percent?: number | null;
    deposit_cents?: number | null;
    expires_on?: string | null;
    scope_summary?: string | null;
    schedule_notes?: string | null;
    terms?: string | null;
    snapshot?: unknown;
    version_number?: number | null;
  }>();
  if (pricedIds.length > 0) {
    const { data, error } = await supabase
      .from("quote_versions")
      .select("opportunity_id, version_number, total_cents, currency, deposit_type, deposit_percent, deposit_cents, expires_on, scope_summary, schedule_notes, terms, snapshot")
      .in("opportunity_id", pricedIds)
      .order("version_number", { ascending: false });
    if (error) throw new Error(error.message);
    for (const version of data ?? []) {
      const id = String(version.opportunity_id);
      if (!versions.has(id)) versions.set(id, version);
    }
  }
  return [...rows.values()]
    .sort((a, b) => String(b.updated_at ?? "").localeCompare(String(a.updated_at ?? "")))
    .map((row) => {
      const stage = String(row.stage ?? "");
      const version = versions.get(String(row.id));
      const showPrice = PRICED_STAGES.has(stage) && version;
      return {
        id: String(row.id),
        title: String(row.title ?? "Project"),
        service: String(row.service_interest ?? ""),
        stage,
        lifecycle: String(row.lifecycle ?? ""),
        quote: showPrice
          ? {
              totalCents: Number(version.total_cents ?? 0),
              currency: String(version.currency ?? "usd"),
              depositCents: depositDue(version),
              expiresOn: version.expires_on ? String(version.expires_on) : null,
              scope: String(version.scope_summary ?? ""),
              schedule: String(version.schedule_notes ?? ""),
              terms: String(version.terms ?? ""),
              lines: quoteLines(version.snapshot),
            }
          : null,
      };
    });
}

export async function dismissDeniedPortalQuote(input: {
  email: string;
  portalUserId: string;
  opportunityId: string;
}) {
  const target = input.email.trim().toLowerCase();
  const supabase = crmClient();
  const { data: row, error } = await supabase
    .from("opportunities")
    .select("id, stage, portal_user_id, intake, clients(email)")
    .eq("id", input.opportunityId)
    .is("archived_at", null)
    .maybeSingle();
  if (error) throw new Error(error.message);
  const client = Array.isArray(row?.clients) ? row.clients[0] : row?.clients;
  const owner = String((client as { email?: string } | null)?.email ?? "").trim().toLowerCase();
  const ownsAccount = String(row?.portal_user_id ?? "") === input.portalUserId;
  if (!row || (owner !== target && !ownsAccount)) throw new Error("Quote not found.");
  if (row.stage !== "closed_lost") throw new Error("Only a denied quote can be removed.");
  const intake =
    row.intake && typeof row.intake === "object" && !Array.isArray(row.intake)
      ? (row.intake as Record<string, unknown>)
      : {};
  const { error: updateError } = await supabase
    .from("opportunities")
    .update({ intake: { ...intake, portalDismissedAt: new Date().toISOString() } })
    .eq("id", input.opportunityId)
    .eq("stage", "closed_lost");
  if (updateError) throw new Error(updateError.message);
}

export async function decideClientQuote(input: {
  email: string;
  opportunityId: string;
  decision: "accept" | "decline" | "negotiate";
  memo?: string;
  typedName?: string;
  ip?: string;
  userAgent?: string;
}) {
  const target = input.email.trim().toLowerCase();
  const supabase = crmClient();
  const { data: row, error } = await supabase
    .from("opportunities")
    .select("id, title, stage, profile_id, lifecycle, clients!inner(email)")
    .eq("id", input.opportunityId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  const client = Array.isArray(row?.clients) ? row.clients[0] : row?.clients;
  const owner = String((client as { email?: string } | null)?.email ?? "").trim().toLowerCase();
  if (!row || owner !== target) throw new Error("Quote not found.");
  if (row.stage !== "quote_sent") throw new Error("This quote was already decided.");
  const memo = (input.memo ?? "").trim().slice(0, 2000);
  if (input.decision !== "accept" && !memo) throw new Error("Add a note for the team.");
  if (input.decision === "accept") {
    const { data: version } = await supabase
      .from("quote_versions")
      .select("id")
      .eq("opportunity_id", input.opportunityId)
      .limit(1);
    if (version?.length) {
      const { acceptClientQuote } = await import("@/lib/quote/store");
      await acceptClientQuote({
        email: target,
        opportunityId: input.opportunityId,
        typedName: input.typedName || target,
        ip: input.ip ?? "",
        userAgent: input.userAgent ?? "",
      });
      return;
    }
    if (row.lifecycle) throw new Error("A quote has not been sent yet.");
  }
  if (input.decision === "decline") {
    await supabase.from("opportunities").update({ lifecycle: "declined_by_client" }).eq("id", input.opportunityId);
  }
  const stage =
    input.decision === "accept" ? "accepted_pending" : input.decision === "decline" ? "closed_lost" : "negotiation";
  const profileId = String(row.profile_id || "master");
  await setOpportunityStage({
    opportunityId: input.opportunityId,
    profileId,
    stage,
    actor: target,
    reason: memo || "Client accepted the quote",
  });
  const title = String(row.title || "your project").trim().slice(0, 140);
  const prefix =
    input.decision === "accept" ? "[portal:accepted]" : input.decision === "decline" ? "[portal:declined]" : "[portal:negotiate]";
  const { error: noteError } = await supabase.from("activities").insert({
    opportunity_id: input.opportunityId,
    profile_id: profileId,
    kind: "note",
    body: memo ? `${prefix} ${title}\n${memo}` : `${prefix} ${title}`,
    client_visible: true,
  });
  if (noteError) throw new Error(noteError.message);
}

export async function setOpportunityStage(input: {
  opportunityId: string;
  profileId: string;
  stage: SalesStage;
  actor: string;
  reason?: string;
}) {
  const supabase = crmClient();
  const { data: row, error } = await supabase
    .from("opportunities")
    .select("id, lifecycle")
    .eq("id", input.opportunityId)
    .eq("profile_id", input.profileId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!row) throw new Error("Opportunity not found.");
  const { error: rpcError } = await supabase.rpc("crm_set_stage", {
    p_opportunity_id: input.opportunityId,
    p_stage: input.stage,
    p_actor: input.actor,
    p_reason: input.reason ?? "",
  });
  if (rpcError) throw new Error(rpcError.message);
  const lifecycle = lifecycleForSalesStage(input.stage, String(row.lifecycle ?? ""));
  if (lifecycle && lifecycle !== row.lifecycle) {
    await supabase
      .from("opportunities")
      .update({ lifecycle })
      .eq("id", input.opportunityId);
  }
}

export async function updateSubmission(input: {
  opportunityId: string;
  profileId: string;
  name: string;
  company: string;
  title: string;
  service: string;
  budget: string;
  timeline: string;
  contact: string;
  email: string;
  phone: string;
  website: string;
  address?: string;
  socialHandle?: string;
  socialPlatform?: string;
  estimatedValueCents?: number;
}) {
  const supabase = crmClient();
  const { data: row, error } = await supabase
    .from("opportunities")
    .select("id, client_id, intake")
    .eq("id", input.opportunityId)
    .eq("profile_id", input.profileId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!row) throw new Error("Opportunity not found.");

  const budgetCents = centsFromBudget(input.budget);
  const estimatedCents =
    input.estimatedValueCents !== undefined && input.estimatedValueCents > 0
      ? Math.round(input.estimatedValueCents)
      : budgetCents;
  const existingIntake =
    row.intake && typeof row.intake === "object" && !Array.isArray(row.intake)
      ? (row.intake as Record<string, unknown>)
      : {};
  const nextIntake: Record<string, unknown> = { ...existingIntake };
  if (input.address !== undefined) {
    const address = input.address.trim();
    if (address) nextIntake.address = address;
    else delete nextIntake.address;
  }
  if (input.socialPlatform !== undefined) {
    const socialPlatform = input.socialPlatform.trim();
    if (socialPlatform) nextIntake.socialPlatform = socialPlatform;
    else delete nextIntake.socialPlatform;
  }
  if (input.socialHandle !== undefined) {
    const socialHandle = input.socialHandle.trim();
    if (socialHandle) nextIntake.socialHandle = socialHandle;
    else delete nextIntake.socialHandle;
  }

  const { error: opportunityError } = await supabase
    .from("opportunities")
    .update({
      title: input.title.trim(),
      service_interest: input.service.trim(),
      budget_range: input.budget.trim(),
      desired_timeline: input.timeline.trim(),
      preferred_contact: input.contact.trim(),
      intake: nextIntake,
      ...(estimatedCents > 0 ? { estimated_value_cents: estimatedCents } : {}),
    })
    .eq("id", input.opportunityId)
    .eq("profile_id", input.profileId);
  if (opportunityError) throw new Error(opportunityError.message);

  if (!row.client_id) return;
  const { error: clientError } = await supabase
    .from("clients")
    .update({
      display_name: input.name.trim(),
      company_name: input.company.trim(),
      email: input.email.trim(),
      phone: input.phone.trim(),
      website: input.website.trim(),
    })
    .eq("id", row.client_id)
    .eq("profile_id", input.profileId);
  if (clientError) throw new Error(clientError.message);
}

export async function savePipelineBoard(input: {
  opportunityId: string;
  profileId: string;
  checks?: unknown;
  tasks?: unknown;
  agent?: string;
  files?: unknown;
  column?: string;
  note?: string;
  temperatureF?: number;
}) {
  const supabase = crmClient();
  const { data: row, error } = await supabase
    .from("opportunities")
    .select("intake")
    .eq("id", input.opportunityId)
    .eq("profile_id", input.profileId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!row) throw new Error("Opportunity not found.");
  const intake =
    row.intake && typeof row.intake === "object" && !Array.isArray(row.intake)
      ? (row.intake as Record<string, unknown>)
      : {};
  const previous =
    intake.pipeline && typeof intake.pipeline === "object" && !Array.isArray(intake.pipeline)
      ? (intake.pipeline as Record<string, unknown>)
      : {};
  const checksSource = input.checks === undefined ? previous.checks : input.checks;
  const tasksSource = input.tasks === undefined ? previous.tasks : input.tasks;
  const filesSource = input.files === undefined ? previous.files : input.files;
  const agentSource = input.agent === undefined ? previous.agent : input.agent;
  const columnSource = input.column === undefined ? previous.column : input.column;
  const noteSource = input.note === undefined ? previous.note : input.note;
  const note = String(noteSource ?? "").trim().slice(0, 2000);
  const checks: Record<string, string[]> = {};
  if (checksSource && typeof checksSource === "object" && !Array.isArray(checksSource)) {
    for (const [key, value] of Object.entries(checksSource as Record<string, unknown>)) {
      if (!Array.isArray(value)) continue;
      checks[key.slice(0, 40)] = value.map((item) => String(item).slice(0, 40)).slice(0, 24);
    }
  }
  const tasks: Record<string, Array<{ id: string; label: string }>> = {};
  if (tasksSource && typeof tasksSource === "object" && !Array.isArray(tasksSource)) {
    for (const [key, value] of Object.entries(tasksSource as Record<string, unknown>)) {
      if (!Array.isArray(value)) continue;
      tasks[key.slice(0, 40)] = value.slice(0, 24).flatMap((entry) => {
        if (!entry || typeof entry !== "object") return [];
        const task = entry as { id?: unknown; label?: unknown };
        const label = String(task.label ?? "").trim().slice(0, 120);
        const id = String(task.id ?? "").trim().slice(0, 40);
        if (!label || !id) return [];
        return [{ id, label }];
      });
    }
  }
  const files = Array.isArray(filesSource)
    ? filesSource.slice(0, 20).flatMap((entry) => {
        if (!entry || typeof entry !== "object") return [];
        const file = entry as { name?: unknown; size?: unknown };
        const name = String(file.name ?? "").trim().slice(0, 180);
        if (!name) return [];
        return [{ name, size: Math.max(0, Number(file.size) || 0) }];
      })
    : [];
  const nextIntake: Record<string, unknown> = {
    ...intake,
    pipeline: {
          checks,
          tasks,
          agent: String(agentSource ?? "").trim().slice(0, 80),
          files,
          ...(String(columnSource ?? "").trim()
            ? { column: String(columnSource).trim().slice(0, 40) }
            : {}),
          ...(note ? { note } : {}),
        },
  };
  if (input.temperatureF !== undefined) nextIntake.temperatureF = clampTemperature(input.temperatureF);
  const { error: updateError } = await supabase
    .from("opportunities")
    .update({ intake: nextIntake })
    .eq("id", input.opportunityId)
    .eq("profile_id", input.profileId);
  if (updateError) throw new Error(updateError.message);
}

export async function archiveOpportunity(input: {
  opportunityId: string;
  profileId: string;
  actor: string;
  reason: string;
  reopen?: boolean;
}) {
  const supabase = crmClient();
  const { error } = await supabase
    .from("opportunities")
    .update(
      input.reopen
        ? { archived_at: null, archive_reason: "" }
        : { archived_at: new Date().toISOString(), archive_reason: input.reason }
    )
    .eq("id", input.opportunityId)
    .eq("profile_id", input.profileId);
  if (error) throw new Error(error.message);
  await supabase.from("audit_events").insert({
    actor: input.actor,
    action: input.reopen ? "opportunity_reopened" : "opportunity_archived",
    entity_type: "opportunity",
    entity_id: input.opportunityId,
    summary: { reason: input.reason },
  });
}

export async function addTask(input: {
  profileId: string;
  opportunityId?: string;
  projectId?: string;
  body: string;
  dueOn?: string | null;
  assignee?: string;
}) {
  const supabase = crmClient();
  const { error } = await supabase.from("activities").insert({
    profile_id: input.profileId,
    opportunity_id: input.opportunityId ?? null,
    project_id: input.projectId ?? null,
    kind: "task",
    body: input.body,
    due_on: input.dueOn ?? null,
    assignee_profile_id: input.assignee ?? input.profileId,
  });
  if (error) throw new Error(error.message);
}

export async function listTasks(profileId: string) {
  const supabase = crmClient();
  const { data, error } = await supabase
    .from("activities")
    .select("*")
    .eq("profile_id", profileId)
    .eq("kind", "task")
    .is("opportunity_id", null)
    .is("project_id", null)
    .order("created_at", { ascending: false });
  if (error) throw new Error(error.message);
  return data ?? [];
}

export async function updateTask(input: {
  id: string;
  profileId: string;
  body: string;
  dueOn?: string | null;
}) {
  const supabase = crmClient();
  const { error } = await supabase
    .from("activities")
    .update({ body: input.body, due_on: input.dueOn ?? null })
    .eq("id", input.id)
    .eq("profile_id", input.profileId)
    .eq("kind", "task")
    .is("opportunity_id", null)
    .is("project_id", null);
  if (error) throw new Error(error.message);
}

export async function deleteTask(id: string, profileId: string) {
  const supabase = crmClient();
  const { error } = await supabase
    .from("activities")
    .delete()
    .eq("id", id)
    .eq("profile_id", profileId)
    .eq("kind", "task")
    .is("opportunity_id", null)
    .is("project_id", null);
  if (error) throw new Error(error.message);
}

export async function completeTask(id: string, profileId: string) {
  const supabase = crmClient();
  const { error } = await supabase
    .from("activities")
    .update({ completed_at: new Date().toISOString() })
    .eq("id", id)
    .eq("profile_id", profileId);
  if (error) throw new Error(error.message);
}

export async function setTaskDone(id: string, profileId: string, done: boolean) {
  const supabase = crmClient();
  const { error } = await supabase
    .from("activities")
    .update({ completed_at: done ? new Date().toISOString() : null })
    .eq("id", id)
    .eq("profile_id", profileId)
    .eq("kind", "task")
    .is("opportunity_id", null)
    .is("project_id", null);
  if (error) throw new Error(error.message);
}

export async function listQuoteVersions(profileId: string, opportunityId: string) {
  const supabase = crmClient();
  const { data: opp } = await supabase
    .from("opportunities")
    .select("id")
    .eq("id", opportunityId)
    .eq("profile_id", profileId)
    .maybeSingle();
  if (!opp) return [];
  const { data, error } = await supabase
    .from("quote_versions")
    .select("id, version_number, total_cents, currency")
    .eq("opportunity_id", opportunityId)
    .order("version_number", { ascending: false });
  if (error) throw new Error(error.message);
  return data ?? [];
}

export async function getLatestQuoteVersionSnapshot(
  profileId: string,
  opportunityId: string
) {
  const supabase = crmClient();
  const { data: opp } = await supabase
    .from("opportunities")
    .select("id")
    .eq("id", opportunityId)
    .eq("profile_id", profileId)
    .maybeSingle();
  if (!opp) return null;
  const { data, error } = await supabase
    .from("quote_versions")
    .select("snapshot")
    .eq("opportunity_id", opportunityId)
    .order("version_number", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return data?.snapshot ?? null;
}

export async function createQuoteVersion(input: {
  profileId: string;
  opportunityId: string;
  state: DraftState;
  legacyRecordId?: string;
  depositType?: "percent" | "fixed" | "milestone" | "none";
  depositPercent?: number;
  depositCents?: number;
  revisionAllowance?: number;
  expiresOn?: string | null;
  scopeSummary?: string;
  exclusions?: string;
  scheduleNotes?: string;
  terms?: string;
}) {
  const supabase = crmClient();
  const { data: opp, error: oppError } = await supabase
    .from("opportunities")
    .select("id")
    .eq("id", input.opportunityId)
    .eq("profile_id", input.profileId)
    .maybeSingle();
  if (oppError) throw new Error(oppError.message);
  if (!opp) throw new Error("Opportunity not found.");

  const { data: latest } = await supabase
    .from("quote_versions")
    .select("version_number")
    .eq("opportunity_id", input.opportunityId)
    .order("version_number", { ascending: false })
    .limit(1);
  const versionNumber = (latest?.[0]?.version_number ?? 0) + 1;
  const priced = snapshotFromDraft(input.state);
  const { data, error } = await supabase
    .from("quote_versions")
    .insert({
      opportunity_id: input.opportunityId,
      version_number: versionNumber,
      snapshot: priced.snapshot,
      total_cents: priced.totalCents,
      tax_cents: priced.taxCents,
      currency: USD,
      deposit_type: input.depositType ?? "percent",
      deposit_percent: input.depositPercent ?? 50,
      deposit_cents: input.depositCents ?? 0,
      revision_allowance: input.revisionAllowance ?? 3,
      expires_on: input.expiresOn ?? null,
      scope_summary: input.scopeSummary ?? input.state.notes ?? "",
      exclusions: input.exclusions ?? "",
      schedule_notes: input.scheduleNotes ?? "",
      terms: input.terms ?? "",
      legacy_record_id: input.legacyRecordId ?? null,
    })
    .select("id, version_number")
    .single();
  if (error || !data) throw new Error(error?.message ?? "Quote version was not saved.");
  return data;
}

export async function acceptQuoteVersion(input: {
  profileId: string;
  quoteVersionId: string;
  actor: string;
  ip: string;
  userAgent: string;
}) {
  const supabase = crmClient();
  const { data: version, error } = await supabase
    .from("quote_versions")
    .select("id, opportunity_id, opportunities(profile_id)")
    .eq("id", input.quoteVersionId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  const owner = (version as { opportunities?: { profile_id?: string } } | null)?.opportunities
    ?.profile_id;
  if (!version || owner !== input.profileId) throw new Error("Quote version not found.");

  const { data, error: rpcError } = await supabase.rpc("crm_accept_quote", {
    p_quote_version_id: input.quoteVersionId,
    p_actor: input.actor,
    p_ip: input.ip,
    p_user_agent: input.userAgent,
  });
  if (rpcError) throw new Error(rpcError.message);
  const orderId = (data as { orderId?: string } | null)?.orderId;
  if (!orderId) throw new Error("Order was not created.");
  await supabase.rpc("crm_prepare_billing", { p_order_id: orderId });
  await supabase.rpc("crm_open_project", { p_order_id: orderId });
  const { ensureProjectReadiness } = await import("@/lib/quote/delivery");
  await ensureProjectReadiness(orderId);
  return data as { orderId: string; created: boolean };
}

export async function startOpportunityProduction(input: {
  profileId: string;
  opportunityId: string;
  actor: string;
  skipClientEmail?: boolean;
}) {
  const supabase = crmClient();
  const { data: oppRow, error: oppError } = await supabase
    .from("opportunities")
    .select("id, archived_at")
    .eq("id", input.opportunityId)
    .eq("profile_id", input.profileId)
    .maybeSingle();
  if (oppError) throw new Error(oppError.message);
  if (!oppRow) throw new Error("Opportunity not found.");
  if (oppRow.archived_at) {
    throw new Error("This job is already off the pipeline.");
  }

  const { data: orderWithProject } = await supabase
    .from("orders")
    .select("id, projects(id)")
    .eq("opportunity_id", input.opportunityId)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  const existingProject = Array.isArray(orderWithProject?.projects)
    ? orderWithProject.projects[0]
    : orderWithProject?.projects;
  if (existingProject?.id && orderWithProject?.id) {
    await linkDepositProject(input.opportunityId, String(existingProject.id));
    await setOpportunityStage({
      opportunityId: input.opportunityId,
      profileId: input.profileId,
      stage: "closed_won",
      actor: input.actor,
      reason: "Production already started",
    });
    await supabase
      .from("opportunities")
      .update({ lifecycle: "onboarding" })
      .eq("id", input.opportunityId);
    await archiveOpportunity({
      opportunityId: input.opportunityId,
      profileId: input.profileId,
      actor: input.actor,
      reason: "Production started — moved to Projects",
    });
    return {
      ok: true,
      projectId: String(existingProject.id),
      orderId: String(orderWithProject.id),
      created: false,
    };
  }

  let orderId: string | null = null;
  const { data: order } = await supabase
    .from("orders")
    .select("id")
    .eq("opportunity_id", input.opportunityId)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (order?.id) orderId = String(order.id);

  if (!orderId) {
    const { data: latestVersion } = await supabase
      .from("quote_versions")
      .select("id")
      .eq("opportunity_id", input.opportunityId)
      .order("version_number", { ascending: false })
      .limit(1)
      .maybeSingle();
    let quoteVersionId = latestVersion?.id ? String(latestVersion.id) : "";
    if (!quoteVersionId) {
      const state = await quoteStateFromOpportunityRow(input.profileId, input.opportunityId);
      const created = await createQuoteVersion({
        profileId: input.profileId,
        opportunityId: input.opportunityId,
        state,
        legacyRecordId: `quote-${input.opportunityId}`,
        depositType: "none",
        depositPercent: 0,
        revisionAllowance: 3,
      });
      quoteVersionId = String(created.id);
    }
    const accepted = await acceptQuoteVersion({
      profileId: input.profileId,
      quoteVersionId,
      actor: input.actor,
      ip: "",
      userAgent: "admin-start-production",
    });
    orderId = accepted.orderId;
  }

  if (!orderId) throw new Error("Could not create an order for this job.");

  const { data: projectIdRaw, error: openError } = await supabase.rpc("crm_open_project", {
    p_order_id: orderId,
  });
  if (openError) throw new Error(openError.message);
  const projectId = String(projectIdRaw);

  const { ensureProjectReadiness } = await import("@/lib/quote/delivery");
  await ensureProjectReadiness(orderId);
  await linkDepositProject(input.opportunityId, projectId);

  await setOpportunityStage({
    opportunityId: input.opportunityId,
    profileId: input.profileId,
    stage: "closed_won",
    actor: input.actor,
    reason: "Production started from pipeline",
  });
  await supabase
    .from("opportunities")
    .update({ lifecycle: "onboarding" })
    .eq("id", input.opportunityId);

  await archiveOpportunity({
    opportunityId: input.opportunityId,
    profileId: input.profileId,
    actor: input.actor,
    reason: "Production started — moved to Projects",
  });

  const { data: notifyRow } = await supabase
    .from("opportunities")
    .select("title, clients(email, display_name)")
    .eq("id", input.opportunityId)
    .maybeSingle();
  const client = Array.isArray(notifyRow?.clients) ? notifyRow.clients[0] : notifyRow?.clients;
  const email = String(client?.email ?? "").trim();
  const title = String(notifyRow?.title ?? "your project").trim();
  const clientName = String(client?.display_name ?? "").trim() || "there";

  await supabase.from("activities").insert({
    opportunity_id: input.opportunityId,
    profile_id: input.profileId,
    kind: "note",
    body: `[production:started] ${title} is in production. Complete onboarding in your client portal.`,
    client_visible: true,
  });

  if (email && !input.skipClientEmail) {
    const { sendPlainEmail } = await import("@/lib/invoice-email-server");
    const appOrigin =
      process.env.NEXT_PUBLIC_APP_URL?.trim() ||
      (process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : "http://localhost:3000");
    await sendPlainEmail({
      to: email,
      subject: `Production started — ${title}`,
      text: `Hi ${clientName},\n\nYour project "${title}" is now in production.\n\nSign in to your client portal to complete onboarding and track progress:\n${appOrigin}/portal\n\n— Over Drive`,
    }).catch(() => undefined);
  }

  await promoteQuotesToInvoices(
    storageScopeFromProfileId(input.profileId),
    new Set([input.opportunityId])
  );

  return { ok: true, projectId, orderId, created: true };
}

export async function listOrders(profileId: string) {
  const supabase = crmClient();
  const { data, error } = await supabase
    .from("orders")
    .select("*, agreements(id, status, accepted_at), opportunities(title), invoices(id, kind, status, total_cents, currency, document_number, due_on)")
    .eq("profile_id", profileId)
    .order("created_at", { ascending: false });
  if (error) throw new Error(error.message);
  return data ?? [];
}

export async function acceptAgreement(input: {
  profileId: string;
  agreementId: string;
  actor: string;
}) {
  const supabase = crmClient();
  const { data: agreement, error } = await supabase
    .from("agreements")
    .select("id, order_id, orders(profile_id)")
    .eq("id", input.agreementId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  const owner = (agreement as { orders?: { profile_id?: string } } | null)?.orders?.profile_id;
  if (!agreement || owner !== input.profileId) throw new Error("Agreement not found.");
  const { error: updateError } = await supabase
    .from("agreements")
    .update({
      status: "accepted",
      accepted_at: new Date().toISOString(),
      accepted_by: input.actor,
    })
    .eq("id", input.agreementId);
  if (updateError) throw new Error(updateError.message);
  const { data: order } = await supabase
    .from("orders")
    .select("deposit_required_cents")
    .eq("id", agreement.order_id)
    .maybeSingle();
  await supabase
    .from("orders")
    .update({
      status: Number(order?.deposit_required_cents ?? 0) > 0 ? "pending_deposit" : "active",
    })
    .eq("id", agreement.order_id);
  await supabase
    .from("onboarding_items")
    .update({ state: "complete", completed_at: new Date().toISOString() })
    .eq("item_key", "signed_agreement")
    .eq(
      "project_id",
      (
        await supabase
          .from("projects")
          .select("id")
          .eq("order_id", agreement.order_id)
          .maybeSingle()
      ).data?.id ?? "00000000-0000-0000-0000-000000000000"
    );
}

const EDITABLE_INVOICE_KINDS = ["deposit", "milestone", "final", "change"] as const;
const EDITABLE_INVOICE_STATUSES = ["draft", "issued", "partial", "paid", "overdue", "void"] as const;

export async function updateInvoice(input: {
  invoiceId: string;
  profileId: string;
  documentNumber: string;
  kind: string;
  status: string;
  totalCents: number;
  dueOn: string | null;
}) {
  const documentNumber = input.documentNumber.trim();
  if (!documentNumber) throw new Error("Invoice number is required.");
  if (!EDITABLE_INVOICE_KINDS.includes(input.kind as (typeof EDITABLE_INVOICE_KINDS)[number])) {
    throw new Error("Choose a valid invoice type.");
  }
  if (!EDITABLE_INVOICE_STATUSES.includes(input.status as (typeof EDITABLE_INVOICE_STATUSES)[number])) {
    throw new Error("Choose a valid invoice status.");
  }
  if (!Number.isInteger(input.totalCents) || input.totalCents < 0) {
    throw new Error("Amount must be zero or more.");
  }
  if (input.dueOn && !/^\d{4}-\d{2}-\d{2}$/.test(input.dueOn)) {
    throw new Error("Due date must be a calendar date.");
  }

  const supabase = crmClient();
  const { data: invoice, error: lookupError } = await supabase
    .from("invoices")
    .select("id")
    .eq("id", input.invoiceId)
    .eq("profile_id", input.profileId)
    .maybeSingle();
  if (lookupError) throw new Error(lookupError.message);
  if (!invoice) throw new Error("Invoice not found.");

  const { error } = await supabase
    .from("invoices")
    .update({
      document_number: documentNumber,
      kind: input.kind,
      status: input.status,
      total_cents: input.totalCents,
      due_on: input.dueOn,
    })
    .eq("id", input.invoiceId)
    .eq("profile_id", input.profileId);
  if (error) throw new Error(error.message);

  const { data: lines, error: lineError } = await supabase
    .from("invoice_lines")
    .select("id")
    .eq("invoice_id", input.invoiceId);
  if (lineError) throw new Error(lineError.message);
  if (lines && lines.length === 1) {
    const { error: lineUpdateError } = await supabase
      .from("invoice_lines")
      .update({ quantity: 1, unit_price_cents: input.totalCents })
      .eq("id", lines[0].id);
    if (lineUpdateError) throw new Error(lineUpdateError.message);
  }

  if (input.totalCents <= 0) return;

  const { data: allocations, error: allocationError } = await supabase
    .from("payment_allocations")
    .select("id, payment_id")
    .eq("invoice_id", input.invoiceId);
  if (allocationError) throw new Error(allocationError.message);
  if (!allocations || allocations.length !== 1) return;

  const paymentId = allocations[0].payment_id;
  const { data: shared, error: sharedError } = await supabase
    .from("payment_allocations")
    .select("id")
    .eq("payment_id", paymentId)
    .neq("invoice_id", input.invoiceId);
  if (sharedError) throw new Error(sharedError.message);
  if (shared && shared.length > 0) return;

  const { error: allocationUpdateError } = await supabase
    .from("payment_allocations")
    .update({ amount_cents: input.totalCents })
    .eq("id", allocations[0].id);
  if (allocationUpdateError) throw new Error(allocationUpdateError.message);
  const { error: paymentUpdateError } = await supabase
    .from("payments")
    .update({ amount_cents: input.totalCents })
    .eq("id", paymentId)
    .eq("profile_id", input.profileId);
  if (paymentUpdateError) throw new Error(paymentUpdateError.message);
}

export async function deleteInvoice(invoiceId: string, profileId: string) {
  const supabase = crmClient();
  const { data: invoice, error: lookupError } = await supabase
    .from("invoices")
    .select("id")
    .eq("id", invoiceId)
    .eq("profile_id", profileId)
    .maybeSingle();
  if (lookupError) throw new Error(lookupError.message);
  if (!invoice) throw new Error("Invoice not found.");

  const { data: allocations, error: allocationError } = await supabase
    .from("payment_allocations")
    .select("payment_id")
    .eq("invoice_id", invoiceId);
  if (allocationError) throw new Error(allocationError.message);
  const paymentIds = [...new Set((allocations ?? []).map((row) => row.payment_id))];

  const { error: clearError } = await supabase
    .from("payment_allocations")
    .delete()
    .eq("invoice_id", invoiceId);
  if (clearError) throw new Error(clearError.message);

  for (const paymentId of paymentIds) {
    const { data: remaining, error: remainingError } = await supabase
      .from("payment_allocations")
      .select("id")
      .eq("payment_id", paymentId);
    if (remainingError) throw new Error(remainingError.message);
    if (remaining && remaining.length > 0) continue;
    const { error: refundError } = await supabase.from("refunds").delete().eq("payment_id", paymentId);
    if (refundError) throw new Error(refundError.message);
    const { error: paymentError } = await supabase
      .from("payments")
      .delete()
      .eq("id", paymentId)
      .eq("profile_id", profileId);
    if (paymentError) throw new Error(paymentError.message);
  }

  const { error } = await supabase
    .from("invoices")
    .delete()
    .eq("id", invoiceId)
    .eq("profile_id", profileId);
  if (error) throw new Error(error.message);
}

export async function issueInvoice(invoiceId: string, profileId: string) {
  const supabase = crmClient();
  const { error } = await supabase
    .from("invoices")
    .update({ status: "issued" })
    .eq("id", invoiceId)
    .eq("profile_id", profileId)
    .eq("status", "draft");
  if (error) throw new Error(error.message);
}

export async function listInvoices(profileId: string) {
  const supabase = crmClient();
  const { data, error } = await supabase
    .from("invoices")
    .select("*")
    .eq("profile_id", profileId)
    .order("created_at", { ascending: false });
  if (error) throw new Error(error.message);
  return data ?? [];
}

export async function listProjects(profileId: string) {
  const supabase = crmClient();
  const { data, error } = await supabase
    .from("projects")
    .select("*, onboarding_items(id, item_key, label, required, state, due_on, notes), revision_rounds(id, title, state, kind), clients(display_name, company_name, email, phone, website), orders(opportunity_id)")
    .eq("profile_id", profileId)
    .order("created_at", { ascending: false });
  if (error) throw new Error(error.message);
  return data ?? [];
}

type HistoryPayment = {
  id: string;
  amountCents: number;
  currency: string;
  status: string;
  method: string;
  reference: string;
  note: string;
  receivedOn: string | null;
  createdAt: string;
  allocatedCents: number;
};

type HistoryInvoice = {
  id: string;
  documentNumber: string;
  kind: string;
  status: string;
  totalCents: number;
  paidCents: number;
  balanceDueCents: number;
  currency: string;
  dueOn: string | null;
  createdAt: string;
  legacyRecordId: string | null;
  payments: HistoryPayment[];
};

export async function getProjectJobHistory(profileId: string, projectId: string) {
  const supabase = crmClient();
  const { data: project, error } = await supabase
    .from("projects")
    .select(
      "id, name, stage, created_at, updated_at, production_checks, next_action, order_id, clients(display_name, company_name, email, phone, website), orders(id, document_number, total_cents, currency, status, created_at, opportunity_id, agreements(id, status, accepted_at), invoices(id, document_number, kind, status, total_cents, currency, due_on, created_at, legacy_record_id, payment_allocations(amount_cents, payments(id, amount_cents, currency, status, method, reference, note, received_on, created_at))))"
    )
    .eq("id", projectId)
    .eq("profile_id", profileId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!project) throw new Error("Project not found.");

  const orderRaw = Array.isArray(project.orders) ? project.orders[0] : project.orders;
  const opportunityId = orderRaw?.opportunity_id ? String(orderRaw.opportunity_id) : "";

  let opportunity: Record<string, unknown> | null = null;
  let quoteVersions: Array<Record<string, unknown>> = [];
  let productionActivityAt: string | null = null;

  if (opportunityId) {
    const { data: oppRow, error: oppError } = await supabase
      .from("opportunities")
      .select(
        "id, title, stage, created_at, updated_at, archived_at, archive_reason, estimated_value_cents, currency, opportunity_stage_events(from_stage, to_stage, reason, created_at)"
      )
      .eq("id", opportunityId)
      .eq("profile_id", profileId)
      .maybeSingle();
    if (oppError) throw new Error(oppError.message);
    opportunity = oppRow;

    const { data: quotes } = await supabase
      .from("quote_versions")
      .select("id, version_number, total_cents, currency, created_at")
      .eq("opportunity_id", opportunityId)
      .order("version_number", { ascending: false })
      .limit(5);
    quoteVersions = quotes ?? [];

    const { data: activities } = await supabase
      .from("activities")
      .select("created_at, body")
      .eq("opportunity_id", opportunityId)
      .eq("profile_id", profileId)
      .ilike("body", "%[production:started]%")
      .order("created_at", { ascending: true })
      .limit(1);
    productionActivityAt = activities?.[0]?.created_at ? String(activities[0].created_at) : null;
  }

  const scope = storageScopeFromProfileId(profileId);
  const db = await readDatabase();
  const recordsById = new Map(
    db.records.filter((record) => belongsToScope(record, scope)).map((record) => [record.id, record])
  );

  function documentPaymentLines(legacyRecordId: string | null) {
    const candidateIds = [
      legacyRecordId,
      opportunityId ? `quote-${opportunityId}` : null,
    ].filter((id): id is string => Boolean(id));
    const seen = new Set<string>();
    const lines: Array<{ id: string; amountCents: number; at: string; kind: string }> = [];
    for (const recordId of candidateIds) {
      const record = recordsById.get(recordId);
      if (!record) continue;
      for (const entry of readDocumentPaymentHistory(record)) {
        if (seen.has(entry.id)) continue;
        seen.add(entry.id);
        lines.push({
          id: entry.id,
          amountCents: dollarsToCents(entry.amount),
          at: entry.at,
          kind: entry.kind,
        });
      }
    }
    return lines;
  }

  const invoicesRaw = orderRaw?.invoices ?? [];
  const invoiceList = (Array.isArray(invoicesRaw) ? invoicesRaw : [invoicesRaw]).filter(Boolean);
  const invoices: HistoryInvoice[] = invoiceList.map((row) => {
    const invoice = row as {
      id: string;
      document_number: string;
      kind: string;
      status: string;
      total_cents: number;
      currency: string;
      due_on: string | null;
      created_at: string;
      legacy_record_id: string | null;
      payment_allocations?: Array<{
        amount_cents: number;
        payments?:
          | {
              id: string;
              amount_cents: number;
              currency: string;
              status: string;
              method: string;
              reference: string;
              note: string;
              received_on: string | null;
              created_at: string;
            }
          | Array<{
              id: string;
              amount_cents: number;
              currency: string;
              status: string;
              method: string;
              reference: string;
              note: string;
              received_on: string | null;
              created_at: string;
            }>;
      }>;
    };
    const payments: HistoryPayment[] = [];
    for (const allocation of invoice.payment_allocations ?? []) {
      const paymentRaw = allocation.payments;
      const payment = Array.isArray(paymentRaw) ? paymentRaw[0] : paymentRaw;
      if (!payment?.id) continue;
      payments.push({
        id: String(payment.id),
        amountCents: Number(payment.amount_cents),
        currency: String(payment.currency ?? "usd"),
        status: String(payment.status),
        method: String(payment.method ?? ""),
        reference: String(payment.reference ?? ""),
        note: String(payment.note ?? ""),
        receivedOn: payment.received_on ? String(payment.received_on) : null,
        createdAt: String(payment.created_at),
        allocatedCents: Number(allocation.amount_cents),
      });
    }
    const docLines = documentPaymentLines(
      invoice.legacy_record_id ? String(invoice.legacy_record_id) : null
    );
    for (const line of docLines) {
      payments.push({
        id: `doc-${line.id}`,
        amountCents: line.amountCents,
        currency: String(invoice.currency ?? "usd"),
        status: "succeeded",
        method: "Document",
        reference: "",
        note: line.kind === "paid_in_full" ? "Paid in full on quote/invoice" : "Recorded on document",
        receivedOn: line.at.length >= 10 ? line.at.slice(0, 10) : null,
        createdAt: line.at,
        allocatedCents: line.amountCents,
      });
    }
    payments.sort((left, right) => right.createdAt.localeCompare(left.createdAt));
    const crmPaid = payments
      .filter((payment) => payment.status === "succeeded" && !payment.id.startsWith("doc-"))
      .reduce((sum, payment) => sum + payment.allocatedCents, 0);
    const docPaid = docLines.reduce((sum, line) => sum + line.amountCents, 0);
    const totalCents = Number(invoice.total_cents);
    const paidCents = Math.min(totalCents, crmPaid + docPaid);
    const balanceDueCents = Math.max(0, totalCents - paidCents);
    return {
      id: String(invoice.id),
      documentNumber: String(invoice.document_number),
      kind: String(invoice.kind),
      status: String(invoice.status),
      totalCents,
      paidCents,
      balanceDueCents,
      currency: String(invoice.currency ?? "usd"),
      dueOn: invoice.due_on ? String(invoice.due_on) : null,
      createdAt: String(invoice.created_at),
      legacyRecordId: invoice.legacy_record_id ? String(invoice.legacy_record_id) : null,
      payments,
    };
  });
  invoices.sort((left, right) => right.createdAt.localeCompare(left.createdAt));

  const orderPayments: HistoryPayment[] = [];
  if (opportunityId) {
    const allocatedIds = new Set(
      invoices.flatMap((invoice) =>
        invoice.payments.filter((payment) => !payment.id.startsWith("doc-")).map((payment) => payment.id)
      )
    );
    const { data: referencePayments, error: referenceError } = await supabase
      .from("payments")
      .select(
        "id, amount_cents, currency, status, method, reference, note, received_on, created_at"
      )
      .eq("profile_id", profileId)
      .eq("reference", opportunityId)
      .eq("status", "succeeded")
      .order("created_at", { ascending: false });
    if (referenceError) throw new Error(referenceError.message);
    for (const payment of referencePayments ?? []) {
      if (allocatedIds.has(String(payment.id))) continue;
      orderPayments.push({
        id: String(payment.id),
        amountCents: Number(payment.amount_cents),
        currency: String(payment.currency ?? "usd"),
        status: String(payment.status),
        method: String(payment.method ?? ""),
        reference: String(payment.reference ?? ""),
        note: String(payment.note ?? ""),
        receivedOn: payment.received_on ? String(payment.received_on) : null,
        createdAt: String(payment.created_at),
        allocatedCents: Number(payment.amount_cents),
      });
    }
  }

  const stageEventsRaw =
    (opportunity?.opportunity_stage_events as Array<{
      from_stage: string;
      to_stage: string;
      reason: string;
      created_at: string;
    }> | null) ?? [];
  const stageEvents = [...stageEventsRaw]
    .filter((event) => event.created_at)
    .sort((left, right) => String(left.created_at).localeCompare(String(right.created_at)));

  const pipelineEnteredAt = opportunity?.created_at ? String(opportunity.created_at) : null;
  const productionFromEvent = stageEvents.find((event) => event.to_stage === "closed_won")?.created_at;
  const productionStartedAt =
    productionActivityAt ??
    (opportunity?.archived_at && String(opportunity.archive_reason ?? "").includes("Production")
      ? String(opportunity.archived_at)
      : null) ??
    (productionFromEvent ? String(productionFromEvent) : null) ??
    String(project.created_at);

  const checks = Array.isArray(project.production_checks)
    ? project.production_checks.map((id) => String(id))
    : [];
  const finishedAt =
    isProductionJobComplete(checks) || String(project.stage) === "delivered" || String(project.stage) === "support"
      ? String(project.updated_at)
      : null;

  const agreementRaw = orderRaw?.agreements;
  const agreement = Array.isArray(agreementRaw) ? agreementRaw[0] : agreementRaw;

  return {
    project: {
      id: String(project.id),
      name: String(project.name),
      stage: String(project.stage),
      createdAt: String(project.created_at),
      updatedAt: String(project.updated_at),
      productionChecks: checks,
      nextAction: String(project.next_action ?? ""),
    },
    client: (() => {
      const clientRaw = project.clients;
      const client = Array.isArray(clientRaw) ? clientRaw[0] : clientRaw;
      return {
        displayName: String(client?.display_name ?? ""),
        companyName: String(client?.company_name ?? ""),
        email: String(client?.email ?? ""),
        phone: String(client?.phone ?? ""),
        website: String(client?.website ?? ""),
      };
    })(),
    opportunity: opportunity
      ? {
          id: String(opportunity.id),
          title: String(opportunity.title ?? ""),
          stage: String(opportunity.stage ?? ""),
          createdAt: String(opportunity.created_at),
          archivedAt: opportunity.archived_at ? String(opportunity.archived_at) : null,
          archiveReason: String(opportunity.archive_reason ?? ""),
          estimatedValueCents: Number(opportunity.estimated_value_cents ?? 0),
          currency: String(opportunity.currency ?? "usd"),
        }
      : null,
    order: orderRaw
      ? {
          id: String(orderRaw.id),
          documentNumber: String(orderRaw.document_number ?? ""),
          totalCents: Number(orderRaw.total_cents ?? 0),
          currency: String(orderRaw.currency ?? "usd"),
          status: String(orderRaw.status ?? ""),
          createdAt: String(orderRaw.created_at),
          opportunityId,
          agreementAcceptedAt: agreement?.accepted_at ? String(agreement.accepted_at) : null,
        }
      : null,
    quoteVersions: quoteVersions.map((row) => ({
      id: String(row.id),
      versionNumber: Number(row.version_number),
      totalCents: Number(row.total_cents),
      currency: String(row.currency ?? "usd"),
      createdAt: String(row.created_at),
    })),
    timeline: {
      pipelineEnteredAt,
      productionStartedAt,
      finishedAt,
      agreementAcceptedAt: agreement?.accepted_at ? String(agreement.accepted_at) : null,
    },
    stageEvents: stageEvents.map((event) => ({
      at: String(event.created_at),
      fromStage: String(event.from_stage ?? ""),
      toStage: String(event.to_stage),
      reason: String(event.reason ?? ""),
    })),
    invoices,
    orderPayments,
  };
}

export async function updateOnboardingItem(input: {
  profileId: string;
  itemId: string;
  state: string;
}) {
  const supabase = crmClient();
  const { data: item, error } = await supabase
    .from("onboarding_items")
    .select("id, project_id, projects(profile_id)")
    .eq("id", input.itemId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  const owner = (item as { projects?: { profile_id?: string } } | null)?.projects?.profile_id;
  if (!item || owner !== input.profileId) throw new Error("Checklist item not found.");
  const { error: updateError } = await supabase
    .from("onboarding_items")
    .update({
      state: input.state,
      completed_at: input.state === "complete" ? new Date().toISOString() : null,
    })
    .eq("id", input.itemId);
  if (updateError) throw new Error(updateError.message);
  if (input.state === "complete" && item.project_id) {
    const { maybeStartDevelopment } = await import("@/lib/quote/delivery");
    await maybeStartDevelopment(String(item.project_id));
  }
}

export async function updateOnboardingNotes(input: {
  profileId: string;
  itemId: string;
  notes: string;
}) {
  const supabase = crmClient();
  const { data: item, error } = await supabase
    .from("onboarding_items")
    .select("id, projects(profile_id)")
    .eq("id", input.itemId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  const owner = (item as { projects?: { profile_id?: string } } | null)?.projects?.profile_id;
  if (!item || owner !== input.profileId) throw new Error("Checklist item not found.");
  const notes = input.notes.trim().slice(0, 4000);
  const { error: updateError } = await supabase.from("onboarding_items").update({ notes }).eq("id", input.itemId);
  if (updateError) throw new Error(updateError.message);
}

export async function updateProject(input: {
  profileId: string;
  projectId: string;
  name?: string;
  stage?: string;
  blocker?: string;
  nextAction?: string;
  kickoffOverrideReason?: string;
}) {
  const supabase = crmClient();
  const patch: Record<string, string> = {};
  if (input.stage === "development") {
    const { data: project } = await supabase
      .from("projects")
      .select("order_id, orders(opportunity_id, agreements(status), invoices(kind, status))")
      .eq("id", input.projectId)
      .eq("profile_id", input.profileId)
      .maybeSingle();
    const order = Array.isArray(project?.orders) ? project.orders[0] : project?.orders;
    const agreement = Array.isArray(order?.agreements) ? order.agreements[0] : order?.agreements;
    const deposit = (order?.invoices ?? []).find((invoice) => invoice.kind === "deposit");
    if (agreement?.status !== "accepted" || (deposit && deposit.status !== "paid")) {
      throw new Error("Development waits for the signed agreement and the paid deposit.");
    }
    if (order?.opportunity_id) {
      const { data: opportunity } = await supabase
        .from("opportunities")
        .select("intake")
        .eq("id", order.opportunity_id)
        .maybeSingle();
      const intake = opportunity?.intake as Record<string, unknown> | null;
      if (intake && Object.keys(intake).length > 0) {
        const { data: stack } = await supabase
          .from("stack_requirements")
          .select("id")
          .eq("opportunity_id", order.opportunity_id)
          .not("acknowledged_at", "is", null)
          .limit(1);
        if (!stack?.length) throw new Error("Acknowledge the stack before development starts.");
      }
    }
  }
  if (input.stage === "ready_to_launch" || input.stage === "delivered") {
    const { data: project } = await supabase
      .from("projects")
      .select("orders(invoices(kind, status), opportunity_id)")
      .eq("id", input.projectId)
      .maybeSingle();
    const order = Array.isArray(project?.orders) ? project.orders[0] : project?.orders;
    const balance = (order?.invoices ?? []).find((invoice) => invoice.kind === "final");
    if (balance && balance.status !== "paid") {
      throw new Error("The balance invoice must be paid before handoff.");
    }
  }
  if (input.name != null) {
    const name = input.name.trim();
    if (!name) throw new Error("Project name is required.");
    patch.name = name;
  }
  if (input.stage) patch.stage = input.stage;
  if (input.blocker != null) patch.blocker = input.blocker;
  if (input.nextAction != null) patch.next_action = input.nextAction;
  if (input.kickoffOverrideReason) patch.kickoff_override_reason = input.kickoffOverrideReason;
  const { error } = await supabase
    .from("projects")
    .update(patch)
    .eq("id", input.projectId)
    .eq("profile_id", input.profileId);
  if (error) throw new Error(error.message);
  if (input.stage === "delivered" || input.stage === "support") {
    const { data: project } = await supabase
      .from("projects")
      .select("orders(opportunity_id)")
      .eq("id", input.projectId)
      .maybeSingle();
    const order = Array.isArray(project?.orders) ? project.orders[0] : project?.orders;
    if (order?.opportunity_id) {
      await supabase
        .from("opportunities")
        .update({ lifecycle: input.stage === "support" ? "completed" : "handoff" })
        .eq("id", order.opportunity_id);
    }
  }
  if (input.kickoffOverrideReason) {
    await supabase.from("audit_events").insert({
      actor: input.profileId,
      action: "kickoff_override",
      entity_type: "project",
      entity_id: input.projectId,
      summary: { reason: input.kickoffOverrideReason },
    });
  }
}

export async function updateProjectProductionChecks(input: {
  profileId: string;
  projectId: string;
  checks: string[];
}) {
  const supabase = crmClient();
  const checks = input.checks
    .map((id) => String(id).trim().slice(0, 40))
    .filter((id) => PRODUCTION_JOB_TASK_IDS.has(id))
    .slice(0, 24);
  const { data: row, error } = await supabase
    .from("projects")
    .select("id")
    .eq("id", input.projectId)
    .eq("profile_id", input.profileId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!row) throw new Error("Project not found.");
  const patch: { production_checks: string[]; stage?: string } = { production_checks: checks };
  if (isProductionJobComplete(checks)) {
    patch.stage = "delivered";
  }
  const { error: updateError } = await supabase
    .from("projects")
    .update(patch)
    .eq("id", input.projectId)
    .eq("profile_id", input.profileId);
  if (updateError) throw new Error(updateError.message);
}

export async function deleteProject(profileId: string, projectId: string) {
  const supabase = crmClient();
  const { error } = await supabase
    .from("projects")
    .delete()
    .eq("id", projectId)
    .eq("profile_id", profileId);
  if (error) throw new Error(error.message);
}

export async function saveBudget(input: {
  profileId: string;
  projectId: string;
  category: string;
  amountCents: number;
}) {
  const supabase = crmClient();
  const { data: project } = await supabase
    .from("projects")
    .select("id")
    .eq("id", input.projectId)
    .eq("profile_id", input.profileId)
    .maybeSingle();
  if (!project) throw new Error("Project not found.");
  const { error } = await supabase.from("project_budgets").upsert(
    {
      project_id: input.projectId,
      category: input.category,
      amount_cents: input.amountCents,
    },
    { onConflict: "project_id,category" }
  );
  if (error) throw new Error(error.message);
}

export async function addCost(input: {
  profileId: string;
  projectId: string;
  category: string;
  amountCents: number;
  note?: string;
}) {
  const supabase = crmClient();
  const { data: project } = await supabase
    .from("projects")
    .select("id")
    .eq("id", input.projectId)
    .eq("profile_id", input.profileId)
    .maybeSingle();
  if (!project) throw new Error("Project not found.");
  const { error } = await supabase.from("project_costs").insert({
    project_id: input.projectId,
    category: input.category,
    amount_cents: input.amountCents,
    note: input.note ?? "",
  });
  if (error) throw new Error(error.message);
}

export async function listBudgetRows(profileId: string) {
  const supabase = crmClient();
  const { data: projects, error } = await supabase
    .from("projects")
    .select("id, name, project_budgets(category, amount_cents), project_costs(category, amount_cents), time_entries(hours, rate_cents)")
    .eq("profile_id", profileId);
  if (error) throw new Error(error.message);
  return projects ?? [];
}

const INVOICE_STATUSES = new Set<InvoiceMoneyStatus>([
  "draft",
  "issued",
  "partial",
  "paid",
  "overdue",
  "void",
]);

function asInvoiceStatus(value: string): InvoiceMoneyStatus {
  return INVOICE_STATUSES.has(value as InvoiceMoneyStatus)
    ? (value as InvoiceMoneyStatus)
    : "issued";
}

export type PlatformMoney = {
  quoteCount: number;
  quotePipelineCents: number;
  openInvoiceCount: number;
  closedInvoiceCount: number;
  overdueInvoiceCount: number;
  outstandingCents: number;
  closedCents: number;
  overdueCents: number;
  invoicedCents: number;
  collectedCents: number;
  collectedPaymentCount: number;
};

export async function platformMoney(profileId: string): Promise<PlatformMoney> {
  const supabase = crmClient();
  const today = new Date().toISOString().slice(0, 10);
  const [opps, invoices, payments, refunds] = await Promise.all([
    supabase
      .from("opportunities")
      .select("stage, estimated_value_cents, currency, archived_at")
      .eq("profile_id", profileId),
    supabase
      .from("invoices")
      .select("id, status, total_cents, currency, due_on")
      .eq("profile_id", profileId),
    supabase.from("payments").select("id, amount_cents, currency, status").eq("profile_id", profileId),
    supabase.from("refunds").select("amount_cents, payment_id"),
  ]);
  if (opps.error) throw new Error(opps.error.message);
  if (invoices.error) throw new Error(invoices.error.message);

  const live = (opps.data ?? []).filter(
    (row) => !row.archived_at && isSalesStage(row.stage) && isOpenPipelineStage(row.stage)
  );
  const invoiceRows = invoices.data ?? [];
  const billable = invoiceRows.filter((row) => row.status !== "void" && row.status !== "draft");
  const { data: allocationRows } = billable.length
    ? await supabase
        .from("payment_allocations")
        .select("invoice_id, amount_cents")
        .in(
          "invoice_id",
          billable.map((row) => row.id)
        )
    : { data: [] as Array<{ invoice_id: string; amount_cents: number }> };
  const allocatedByInvoice = new Map<string, number>();
  for (const row of allocationRows ?? []) {
    allocatedByInvoice.set(row.invoice_id, (allocatedByInvoice.get(row.invoice_id) ?? 0) + row.amount_cents);
  }

  let openInvoiceCount = 0;
  let closedInvoiceCount = 0;
  let overdueInvoiceCount = 0;
  let outstandingCents = 0;
  let closedCents = 0;
  let overdueCents = 0;
  for (const row of billable) {
    if (row.currency !== USD) continue;
    const allocated = allocatedByInvoice.get(row.id) ?? 0;
    const status = invoiceStatusFromMoney({
      status: asInvoiceStatus(String(row.status)),
      totalCents: row.total_cents,
      allocatedCents: allocated,
      dueOn: row.due_on,
      today,
    });
    if (status === "paid") {
      closedInvoiceCount += 1;
      closedCents += row.total_cents;
      continue;
    }
    const balance = Math.max(0, row.total_cents - allocated);
    openInvoiceCount += 1;
    outstandingCents += balance;
    if (status === "overdue") {
      overdueInvoiceCount += 1;
      overdueCents += balance;
    }
  }

  const succeededPayments = (payments.data ?? []).filter((row) => row.status === "succeeded");
  const paymentIds = new Set(succeededPayments.map((row) => row.id));
  const refunded = (refunds.data ?? [])
    .filter((row) => paymentIds.has(row.payment_id))
    .reduce((sum, row) => sum + row.amount_cents, 0);
  const collected = sumUsd(
    succeededPayments.map((row) => ({ cents: row.amount_cents, currency: row.currency }))
  );

  return {
    quoteCount: live.length,
    quotePipelineCents: sumUsd(
      live.map((row) => ({ cents: row.estimated_value_cents, currency: row.currency }))
    ),
    openInvoiceCount,
    closedInvoiceCount,
    overdueInvoiceCount,
    outstandingCents,
    closedCents,
    overdueCents,
    invoicedCents: sumUsd(
      billable.map((row) => ({ cents: row.total_cents, currency: row.currency }))
    ),
    collectedCents: Math.max(0, collected - refunded),
    collectedPaymentCount: succeededPayments.length,
  };
}

const QUOTE_HIDDEN_LIFECYCLES = new Set(["cancelled", "denied", "declined_by_client"]);

export async function wonOpportunityIds(profileId: string): Promise<Set<string>> {
  if (!isCrmEnabled() || !getSupabaseAdmin()) return new Set();
  const supabase = crmClient();
  const { data, error } = await supabase
    .from("opportunities")
    .select("id, stage")
    .eq("profile_id", profileId)
    .in("stage", ["accepted_pending", "closed_won"])
    .is("archived_at", null);
  if (error) throw new Error(error.message);
  return new Set((data ?? []).map((row) => String(row.id)));
}

export async function promoteFinishedJobQuotes(profileId: string): Promise<void> {
  const won = await wonOpportunityIds(profileId);
  await promoteQuotesToInvoices(storageScopeFromProfileId(profileId), won);
}

export async function closedJobOpportunityIds(profileId: string): Promise<Set<string>> {
  if (!isCrmEnabled() || !getSupabaseAdmin()) return new Set();
  const supabase = crmClient();
  const { data, error } = await supabase
    .from("opportunities")
    .select("id, stage, lifecycle")
    .eq("profile_id", profileId);
  if (error) throw new Error(error.message);
  const ids = new Set<string>();
  for (const row of data ?? []) {
    const stage = String(row.stage ?? "");
    const life = String(row.lifecycle ?? "");
    if (stage === "closed_lost" || QUOTE_HIDDEN_LIFECYCLES.has(life)) {
      ids.add(String(row.id));
    }
  }
  return ids;
}

export async function wonJobTotals(profileId: string): Promise<{ count: number; cents: number }> {
  const supabase = crmClient();
  const { data, error } = await supabase
    .from("opportunities")
    .select("estimated_value_cents, currency")
    .eq("profile_id", profileId)
    .is("archived_at", null)
    .in("stage", ["accepted_pending", "closed_won"]);
  if (error) throw new Error(error.message);
  const rows = data ?? [];
  return {
    count: rows.length,
    cents: sumUsd(
      rows.map((row) => ({
        cents: Number(row.estimated_value_cents) || 0,
        currency: String(row.currency ?? USD),
      }))
    ),
  };
}

export async function productionProjectTotals(
  profileId: string
): Promise<{ count: number; cents: number }> {
  const totals = await dashboardJobPipelineTotals(profileId);
  return { count: totals.production.count, cents: totals.production.cents };
}

/** Pipeline-visible jobs plus opportunities on active production projects. */
export async function depositTrackedOpportunityIds(profileId: string): Promise<Set<string>> {
  const supabase = crmClient();
  const [{ data: projects, error: projectError }, { data: opportunities, error: oppError }] =
    await Promise.all([
      supabase
        .from("projects")
        .select("stage, orders(opportunity_id)")
        .eq("profile_id", profileId),
      supabase
        .from("opportunities")
        .select("id, archived_at, lifecycle")
        .eq("profile_id", profileId),
    ]);
  if (projectError) throw new Error(projectError.message);
  if (oppError) throw new Error(oppError.message);

  const inProduction = inProductionFromProjectRows(projects ?? []);
  const tracked = new Set<string>();
  for (const row of opportunities ?? []) {
    if (shouldShowOnPipelineBoard(row, inProduction)) {
      tracked.add(String(row.id));
    }
  }
  for (const project of projects ?? []) {
    if (projectWorklistBucket(String(project.stage)) !== "active") continue;
    const linked = project.orders;
    const order = Array.isArray(linked) ? linked[0] : linked;
    const opportunityId = (order as { opportunity_id?: string } | null)?.opportunity_id;
    if (opportunityId) tracked.add(String(opportunityId));
  }
  return tracked;
}

export async function dashboardDepositTotals(
  profileId: string,
  records: StoredRecord[]
): Promise<{ totalCents: number; count: number }> {
  const tracked = await depositTrackedOpportunityIds(profileId);
  if (tracked.size === 0) return { totalCents: 0, count: 0 };

  const supabase = crmClient();
  const [{ data: payments, error: paymentError }, { data: refunds }] = await Promise.all([
    supabase
      .from("payments")
      .select("id, amount_cents, currency, status, reference")
      .eq("profile_id", profileId)
      .eq("status", "succeeded"),
    supabase.from("refunds").select("amount_cents, payment_id"),
  ]);
  if (paymentError) throw new Error(paymentError.message);

  let count = 0;
  const succeededRows: Array<{ id: string; cents: number; currency: string }> = [];
  for (const row of payments ?? []) {
    const reference = String(row.reference ?? "").trim();
    if (!reference || !tracked.has(reference)) continue;
    succeededRows.push({
      id: String(row.id),
      cents: Number(row.amount_cents) || 0,
      currency: String(row.currency ?? USD),
    });
    count += 1;
  }
  const paymentIds = new Set(succeededRows.map((row) => row.id));
  const refunded = (refunds ?? [])
    .filter((row) => paymentIds.has(String(row.payment_id)))
    .reduce((sum, row) => sum + Number(row.amount_cents) || 0, 0);
  let totalCents = Math.max(
    0,
    sumUsd(succeededRows.map((row) => ({ cents: row.cents, currency: row.currency }))) - refunded
  );

  const seenDocumentPayments = new Set<string>();
  for (const record of records) {
    if (
      record.binId !== "drafts" &&
      record.binId !== "documents" &&
      record.binId !== "quotes"
    ) {
      continue;
    }
    const opportunityId = opportunityIdFromRecord(record);
    if (!opportunityId || !tracked.has(opportunityId)) continue;
    for (const entry of readDocumentPaymentHistory(record)) {
      const key = `${record.id}:${entry.id}`;
      if (seenDocumentPayments.has(key)) continue;
      seenDocumentPayments.add(key);
      totalCents += dollarsToCents(entry.amount);
      count += 1;
    }
  }

  return { totalCents, count };
}

/** Dashboard: won (not in Projects yet), active production, and finished jobs. */
export async function dashboardJobPipelineTotals(profileId: string) {
  const supabase = crmClient();
  const [{ data: projects, error: projectError }, { data: opportunities, error: oppError }] =
    await Promise.all([
      supabase
        .from("projects")
        .select("stage, orders(total_cents, currency, opportunity_id)")
        .eq("profile_id", profileId),
      supabase
        .from("opportunities")
        .select("id, stage, estimated_value_cents, currency, archived_at, lifecycle")
        .eq("profile_id", profileId)
        .is("archived_at", null),
    ]);
  if (projectError) throw new Error(projectError.message);
  if (oppError) throw new Error(oppError.message);

  const productionAmounts: Array<{ cents: number; currency: string }> = [];
  const finishedAmounts: Array<{ cents: number; currency: string }> = [];
  const opportunityIdsWithProject = inProductionFromProjectRows(projects ?? []);

  for (const row of projects ?? []) {
    const linked = (row as { orders?: { total_cents?: number; currency?: string; opportunity_id?: string } | Array<{ total_cents?: number; currency?: string; opportunity_id?: string }> }).orders;
    const order = Array.isArray(linked) ? linked[0] : linked;
    const cents = Number(order?.total_cents) || 0;
    const currency = String(order?.currency ?? USD);

    const bucket = projectWorklistBucket(String(row.stage));
    if (bucket === "active") {
      productionAmounts.push({ cents, currency });
    } else if (bucket === "finished") {
      finishedAmounts.push({ cents, currency });
    }
  }

  const wonAmounts: Array<{ cents: number; currency: string }> = [];
  let openWonCount = 0;
  for (const row of opportunities ?? []) {
    if (!shouldShowOnPipelineBoard(row, opportunityIdsWithProject)) continue;
    if (columnForStage(String(row.stage)) !== "won") continue;
    openWonCount += 1;
    wonAmounts.push({
      cents: Number(row.estimated_value_cents) || 0,
      currency: String(row.currency ?? USD),
    });
  }

  return {
    openWon: { count: openWonCount, cents: sumUsd(wonAmounts) },
    finished: { count: finishedAmounts.length, cents: sumUsd(finishedAmounts) },
    production: { count: productionAmounts.length, cents: sumUsd(productionAmounts) },
  };
}

export async function overview(profileId: string) {
  const supabase = crmClient();
  const [money, projects, tasks] = await Promise.all([
    platformMoney(profileId),
    supabase.from("projects").select("id, stage, rounds_used, revision_allowance").eq("profile_id", profileId),
    supabase.from("activities").select("id").eq("profile_id", profileId).eq("kind", "task").is("completed_at", null),
  ]);
  if (projects.error) throw new Error(projects.error.message);

  const { data: submissionRows, error: submissionError } = await supabase
    .from("opportunities")
    .select(
      "id, title, service_interest, description, budget_range, desired_timeline, preferred_contact, campaign, created_at, source, lifecycle, landing_page, intake, clients(display_name, company_name, email, phone, website)"
    )
    .eq("profile_id", profileId)
    .eq("stage", "new_lead")
    .is("archived_at", null)
    .or('and(source.eq.website,landing_page.eq."/quote"),lifecycle.eq.draft')
    .order("created_at", { ascending: false });
  if (submissionError) throw new Error(submissionError.message);

  return {
    openPipelineCents: money.quotePipelineCents,
    quoteCount: money.quoteCount,
    invoicedCents: money.invoicedCents,
    netCollectedCents: money.collectedCents,
    outstandingCents: money.outstandingCents,
    overdueCents: money.overdueCents,
    openInvoiceCount: money.openInvoiceCount,
    closedInvoiceCount: money.closedInvoiceCount,
    overdueInvoiceCount: money.overdueInvoiceCount,
    closedCents: money.closedCents,
    openTasks: tasks.data?.length ?? 0,
    projects: projects.data?.length ?? 0,
    projectsOverRevision: (projects.data ?? []).filter(
      (row) => row.rounds_used >= row.revision_allowance
    ).length,
    newSubmissions: (submissionRows ?? [])
      .filter((row) => {
        const websiteQuote = row.source === "website" && row.landing_page === "/quote";
        return websiteQuote || (row.lifecycle === "draft" && quoteFormDetails(row.intake).length > 0);
      })
      .map(mapNewSubmission),
  };
}

type SubmissionClient = {
  display_name?: string;
  company_name?: string;
  email?: string;
  phone?: string;
  website?: string;
};

function mapNewSubmission(row: {
  id: string;
  title: string;
  service_interest: string;
  description: string;
  budget_range: string;
  desired_timeline: string;
  preferred_contact: string;
  campaign: string;
  created_at: string;
  source?: string;
  lifecycle?: string;
  landing_page?: string;
  intake?: unknown;
  clients: SubmissionClient | SubmissionClient[] | null;
}) {
  const client = Array.isArray(row.clients) ? row.clients[0] : row.clients;
  const intake = row.intake && typeof row.intake === "object" ? (row.intake as { name?: string; phone?: string }) : null;
  return {
    id: row.id,
    title: row.title,
    service: row.service_interest,
    description: row.description,
    budget: row.budget_range,
    timeline: row.desired_timeline,
    contact: row.preferred_contact,
    request: row.campaign,
    createdAt: row.created_at,
    name: client?.display_name?.trim() || intake?.name?.trim() || "",
    formName: intake?.name?.trim() || client?.display_name?.trim() || "",
    company: client?.company_name ?? "",
    email: client?.email ?? "",
    phone: client?.phone?.trim() || intake?.phone?.trim() || "",
    website: client?.website ?? "",
    details: quoteFormDetails(row.intake),
  };
}

export async function syncPaidDeposit(invoiceId: string) {
  const supabase = crmClient();
  const { data: invoice } = await supabase
    .from("invoices")
    .select("kind, status, order_id")
    .eq("id", invoiceId)
    .maybeSingle();
  if (!invoice || invoice.status !== "paid" || !invoice.order_id) return;
  const { data: order } = await supabase
    .from("orders")
    .select("opportunity_id")
    .eq("id", invoice.order_id)
    .maybeSingle();
  if (order?.opportunity_id && invoice.kind === "deposit") {
    await supabase.from("opportunities").update({ lifecycle: "deposit_paid" }).eq("id", order.opportunity_id);
  }
  if (order?.opportunity_id && invoice.kind === "final") {
    await supabase.from("opportunities").update({ lifecycle: "balance_paid" }).eq("id", order.opportunity_id);
  }
  if (invoice.kind !== "deposit" || !order?.opportunity_id) return;
  await supabase
    .from("orders")
    .update({ status: "active" })
    .eq("id", invoice.order_id)
    .eq("status", "pending_deposit");
  const { data: project } = await supabase
    .from("projects")
    .select("id, stage")
    .eq("order_id", invoice.order_id)
    .maybeSingle();
  if (!project) return;
  await linkDepositProject(String(order.opportunity_id), String(project.id));
  if (project.stage === "awaiting_onboarding") {
    await supabase
      .from("projects")
      .update({
        stage: "ready_for_kickoff",
        next_action: "Deposit paid. Ready to start.",
      })
      .eq("id", project.id)
      .eq("stage", "awaiting_onboarding");
  }
  await supabase
    .from("onboarding_items")
    .update({ state: "complete", completed_at: new Date().toISOString() })
    .eq("project_id", project.id)
    .eq("item_key", "confirmed_deposit")
    .neq("state", "complete");
  const { maybeStartDevelopment } = await import("@/lib/quote/delivery");
  await maybeStartDevelopment(String(project.id));
}

async function linkDepositProject(opportunityId: string, projectId: string) {
  const supabase = crmClient();
  const { data: opportunity, error } = await supabase
    .from("opportunities")
    .select("id, portal_user_id, profile_id, clients(email)")
    .eq("id", opportunityId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!opportunity) return;
  const client = Array.isArray(opportunity.clients) ? opportunity.clients[0] : opportunity.clients;
  let portalUserId = opportunity.portal_user_id ? String(opportunity.portal_user_id) : "";
  const email = String(client?.email ?? "").trim();
  if (!portalUserId && email) {
    const { data: user, error: userError } = await supabase
      .from("portal_users")
      .select("id")
      .ilike("email", email)
      .maybeSingle();
    if (userError) throw new Error(userError.message);
    portalUserId = user?.id ? String(user.id) : "";
  }
  if (portalUserId) {
    const { error: memberError } = await supabase.from("portal_memberships").upsert(
      { portal_user_id: portalUserId, project_id: projectId },
      { onConflict: "portal_user_id,project_id" }
    );
    if (memberError) throw new Error(memberError.message);
  }
  const { data: versions, error: versionError } = await supabase
    .from("quote_versions")
    .select("id")
    .eq("opportunity_id", opportunityId);
  if (versionError) throw new Error(versionError.message);
  const versionIds = (versions ?? []).map((version) => String(version.id));
  const { data: acceptance, error: acceptanceError } = versionIds.length
    ? await supabase.from("quote_acceptances").select("id").in("quote_version_id", versionIds).limit(1)
    : { data: [], error: null };
  if (acceptanceError) throw new Error(acceptanceError.message);
  const accepted = (acceptance ?? []).length > 0;
  const { data: agreement } = await supabase
    .from("orders")
    .select("agreements(status)")
    .eq("opportunity_id", opportunityId)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  const agreementRow = Array.isArray(agreement?.agreements) ? agreement.agreements[0] : agreement?.agreements;
  const ready = canCloseWon({
    hasAcceptance: accepted,
    agreementAccepted: agreementRow?.status === "accepted",
    depositSatisfied: true,
  });
  if (!ready.ok) return;
  const profileId = String(opportunity.profile_id || MASTER_PROFILE_ID);
  await setOpportunityStage({
    opportunityId,
    profileId,
    stage: "closed_won",
    actor: "stripe",
    reason: "Deposit paid",
  }).catch(async (stageError: unknown) => {
    if (profileId === MASTER_PROFILE_ID) throw stageError;
    await setOpportunityStage({
      opportunityId,
      profileId: MASTER_PROFILE_ID,
      stage: "closed_won",
      actor: "stripe",
      reason: "Deposit paid",
    });
  });
}

export async function claimNotification(kind: string, entityKey: string): Promise<boolean> {
  const supabase = crmClient();
  const { error } = await supabase.from("notification_sends").insert({
    kind,
    entity_key: entityKey,
  });
  if (error?.code === "23505") return false;
  if (error) throw new Error(error.message);
  return true;
}
