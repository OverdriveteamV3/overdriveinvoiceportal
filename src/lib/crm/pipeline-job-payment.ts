import {
  calculateDraftTotals,
  createDefaultState,
  draftHasDocumentBody,
  getDraft,
  type DraftState,
} from "@/lib/drafts";
import {
  fetchBinRecords,
  fetchJobLinkedDocument,
  fetchRecordById,
  mergeDraftStates,
  notifyStorageChanged,
  resolveDraftStateForOpen,
  upsertStorageRecord,
} from "@/lib/storage/dbClient";
import type { StoredRecord } from "@/lib/storage/dataBins";

export type PipelineJobPaymentRow = {
  id: string;
  title: string;
  estimated_value_cents: number;
  description?: string;
  service_interest?: string;
  budget_range?: string;
  desired_timeline?: string;
  preferred_contact?: string;
  clients?: {
    display_name?: string;
    company_name?: string;
    email?: string;
    phone?: string;
    website?: string;
  } | null;
};

function jobDraft(row: PipelineJobPaymentRow) {
  return {
    name: row.clients?.display_name ?? "",
    company: row.clients?.company_name ?? "",
    title: row.title ?? "",
    service: row.service_interest ?? "",
    budget: row.budget_range ?? "",
    timeline: row.desired_timeline ?? "",
    contact: row.preferred_contact ?? "",
    email: row.clients?.email ?? "",
    phone: row.clients?.phone ?? "",
    website: row.clients?.website ?? "",
  };
}

function stubQuoteFromLead(row: PipelineJobPaymentRow): DraftState {
  const details = jobDraft(row);
  const state = createDefaultState("Quote");
  state.taxRate = 0;
  state.client.clientName = details.name;
  state.client.companyName = details.company;
  state.client.email = details.email;
  state.client.phone = details.phone;
  state.client.url = details.website.replace(/^https?:\/\//, "");
  state.client.projectName = details.title;
  state.services = [
    {
      id: 1,
      service: details.service || "Project",
      description: String(row.description ?? "").slice(0, 500),
      quantity: 1,
      unitPrice: row.estimated_value_cents / 100,
    },
  ];
  state.notes = [details.budget, details.timeline, details.contact].filter(Boolean).join(" · ");
  return state;
}

export async function resolveJobDocumentState(row: PipelineJobPaymentRow): Promise<DraftState> {
  const loaded = await fetchJobLinkedDocument(row.id);
  const localDraft = getDraft(row.id);
  let state = loaded?.state ?? null;
  if (localDraft?.state) {
    state = state ? mergeDraftStates(state, localDraft.state) : localDraft.state;
  }
  if (state && draftHasDocumentBody(state)) return state;
  return stubQuoteFromLead(row);
}

function recordMatchesOpportunity(record: StoredRecord, jobId: string): boolean {
  if (record.id === `quote-${jobId}` || record.id === `doc-${jobId}`) return true;
  if (String(record.data.opportunityId ?? "") === jobId) return true;
  if (String(record.data.draftId ?? "") === jobId) return true;
  return record.id.endsWith(jobId);
}

async function payTargetFromRecord(record: StoredRecord) {
  const resolved = await resolveDraftStateForOpen(record);
  if (!resolved?.state) return null;
  return {
    id: record.id,
    balanceDue: calculateDraftTotals(resolved.state).balanceDue,
  };
}

export async function projectPayTarget(
  opportunityId: string
): Promise<{ id: string; balanceDue: number } | null> {
  for (const id of [`quote-${opportunityId}`, `doc-${opportunityId}`]) {
    try {
      const loaded = await fetchRecordById(id);
      const target = await payTargetFromRecord(loaded.record);
      if (target) return target;
    } catch {
      // no saved quote or invoice yet
    }
  }

  for (const binId of ["documents", "quotes", "drafts"] as const) {
    try {
      const body = (await fetchBinRecords(binId)) as { records?: StoredRecord[] };
      const matches = (body.records ?? []).filter((record) =>
        recordMatchesOpportunity(record, opportunityId)
      );
      matches.sort((left, right) => {
        const rank = (record: StoredRecord) =>
          record.binId === "documents" ? 3 : record.binId === "quotes" ? 2 : 1;
        const byBin = rank(right) - rank(left);
        if (byBin !== 0) return byBin;
        return new Date(right.updatedAt).getTime() - new Date(left.updatedAt).getTime();
      });
      for (const record of matches) {
        const target = await payTargetFromRecord(record);
        if (target) return target;
      }
    } catch {
      // bin scan is best-effort
    }
  }

  return null;
}

export async function ensureJobPaymentTarget(
  row: PipelineJobPaymentRow
): Promise<{ id: string; balanceDue: number }> {
  const existing = await projectPayTarget(row.id);
  if (existing) return existing;

  const state = await resolveJobDocumentState(row);
  const id = `quote-${row.id}`;
  await upsertStorageRecord({
    id,
    binId: "quotes",
    source: "invoice-app",
    data: {
      draftId: row.id,
      docType: "Quote",
      projectName: state.client.projectName,
      documentNumber: state.client.documentNumber,
      opportunityId: row.id,
      state,
    },
  });
  notifyStorageChanged();
  return { id, balanceDue: calculateDraftTotals(state).balanceDue };
}

export function stripeDocumentPayUrl(state: DraftState, email: string, amount: number): string | null {
  const to = email.trim();
  if (!to || !Number.isFinite(amount) || amount < 0.5) return null;
  const params = new URLSearchParams({
    to,
    amount: String(amount),
    doc: state.client.documentNumber || "Quote",
    project: state.client.projectName || "Project",
    docType: state.docType,
  });
  return `/api/stripe/pay?${params.toString()}`;
}