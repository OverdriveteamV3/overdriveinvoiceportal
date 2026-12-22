import {
  calculateDraftTotals,
  formatMoney,
  type DraftState,
} from "@/lib/drafts";
import {
  docIdFromStoredRecord,
  resolveStateFromDocumentRecord,
  clientCatalogFromRecord,
} from "@/lib/client-balances";
import { isDirectoryClientRecord } from "@/lib/catalog-clients";
import {
  getDocumentListRowMeta,
  type DocumentListStatus,
} from "@/lib/document-list-meta";
import { readDocumentPaymentHistory } from "@/lib/document-payment-history";
import {
  dashboardDepositTotals,
  dashboardJobPipelineTotals,
  isCrmEnabled,
  platformMoney,
} from "@/lib/crm/db";
import { readDatabase } from "@/lib/storage/internalDatabase";
import type { StoredRecord } from "@/lib/storage/dataBins";
import {
  belongsToScope,
  type StorageScope,
} from "@/lib/storage/storage-scope";

export type AdminDashboardActivity = {
  id: string;
  label: string;
  type: "Invoice" | "Quote" | "Client" | "Draft";
  date: string;
  metaLine: string;
  status: DocumentListStatus | "Client" | null;
  amount: number | null;
  amountLabel: string | null;
};

export type AdminDashboardStats = {
  openInvoices: number;
  closedInvoices: number;
  overdueInvoices: number;
  openBalance: number;
  closedBalance: number;
  overdueBalance: number;
  totalQuotes: number;
  totalInvoices: number;
  newClients: number;
  totalClients: number;
  outstandingBalance: number;
  quotePipeline: number;
  activeDrafts: number;
  draftsTotal: number;
  collectedDeposits: number;
  depositCount: number;
  productionJobs: number;
  productionTotal: number;
  jobOpenCount: number;
  jobOpenTotal: number;
  jobFinishedCount: number;
  jobFinishedTotal: number;
  recentActivity: AdminDashboardActivity[];
};

function depositsTaken(records: StoredRecord[]): { total: number; count: number } {
  const best = new Map<string, { deposit: number; priority: number }>();

  for (const record of records) {
    if (record.binId !== "drafts" && record.binId !== "documents" && record.binId !== "quotes") {
      continue;
    }
    const state = resolveStateFromDocumentRecord(record);
    if (!state) continue;
    const docId = docIdFromStoredRecord(record) ?? record.id;
    const deposit = calculateDraftTotals(state).deposit;
    const priority = recordPriority(record);
    const existing = best.get(docId);
    if (!existing || priority > existing.priority) {
      best.set(docId, { deposit, priority });
    }
  }

  let total = 0;
  let count = 0;
  for (const entry of best.values()) {
    if (entry.deposit <= 0.009) continue;
    total += entry.deposit;
    count += 1;
  }
  return { total, count };
}

function recordPriority(record: StoredRecord): number {
  if (record.binId === "documents" || record.binId === "quotes") return 3;
  if (record.binId === "drafts") return 2;
  return 1;
}

/** Payments recorded on quote/invoice documents (handoff panel), separate from Wallet CRM rows. */
function documentPaymentsRecorded(records: StoredRecord[]): { total: number; count: number } {
  const seen = new Set<string>();
  let total = 0;
  let count = 0;
  for (const record of records) {
    if (record.binId !== "drafts" && record.binId !== "documents" && record.binId !== "quotes") {
      continue;
    }
    for (const entry of readDocumentPaymentHistory(record)) {
      const key = `${record.id}:${entry.id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      total += entry.amount;
      count += 1;
    }
  }
  return { total, count };
}

function bestStatesByDocId(
  records: StoredRecord[],
  docType: DraftState["docType"]
): Map<string, DraftState> {
  const best = new Map<string, { state: DraftState; priority: number }>();

  for (const record of records) {
    if (
      record.binId !== "drafts" &&
      record.binId !== "documents" &&
      record.binId !== "quotes"
    ) {
      continue;
    }

    const state = resolveStateFromDocumentRecord(record);
    if (!state || state.docType !== docType) continue;

    const docId = docIdFromStoredRecord(record);
    if (!docId) continue;

    const priority = recordPriority(record);
    const existing = best.get(docId);
    if (!existing || priority > existing.priority) {
      best.set(docId, { state, priority });
    }
  }

  return new Map(
    [...best.entries()].map(([docId, entry]) => [docId, entry.state])
  );
}

function activityTypeForRecord(
  record: StoredRecord,
  state: DraftState | null
): AdminDashboardActivity["type"] {
  if (record.binId === "clients") return "Client";
  if (state?.docType === "Quote") return "Quote";
  if (record.binId === "drafts") return "Draft";
  if (record.binId === "quotes") return "Quote";
  return "Invoice";
}

function buildActivityFromRecord(record: StoredRecord): AdminDashboardActivity {
  const state = resolveStateFromDocumentRecord(record);
  const type = activityTypeForRecord(record, state);
  const date = record.updatedAt;

  if (record.binId === "clients") {
    const catalog = clientCatalogFromRecord(record);
    const metaParts = [
      catalog.companyName || null,
      catalog.email || null,
      catalog.phone || null,
    ].filter(Boolean);

    return {
      id: record.id,
      label: record.label,
      type: "Client",
      date,
      metaLine:
        metaParts.length > 0 ? metaParts.join(" · ") : "Client profile updated",
      status: "Client",
      amount: null,
      amountLabel: null,
    };
  }

  const rowMeta = getDocumentListRowMeta(record);
  const totals = state ? calculateDraftTotals(state) : null;

  let amount: number | null = null;
  let amountLabel: string | null = null;

  if (totals) {
    if (type === "Invoice") {
      if (rowMeta.status === "Closed") {
        amount = totals.grandTotal;
        amountLabel = "Paid in full";
      } else {
        amount = totals.balanceDue;
        amountLabel = "Balance due";
      }
    } else {
      amount = totals.grandTotal;
      amountLabel = type === "Quote" ? "Quote total" : "Draft total";
    }
  }

  let metaLine = rowMeta.metaLine;
  if (type === "Invoice" && totals) {
    const extras: string[] = [];
    if (totals.deposit > 0) {
      extras.push(`Deposit ${formatMoney(totals.deposit)}`);
    }
    if (totals.amountPaid > 0) {
      extras.push(`Received ${formatMoney(totals.amountPaid)}`);
    }
    if (extras.length > 0) {
      metaLine = `${metaLine} · ${extras.join(" · ")}`;
    }
  }

  return {
    id: record.id,
    label: record.label,
    type,
    date,
    metaLine,
    status: rowMeta.status,
    amount,
    amountLabel,
  };
}

function dedupeActivityRecords(records: StoredRecord[]): StoredRecord[] {
  const best = new Map<string, StoredRecord>();

  for (const record of records) {
    if (record.binId === "clients") {
      if (!isDirectoryClientRecord(record)) continue;
      best.set(record.id, record);
      continue;
    }

    const docId = docIdFromStoredRecord(record);
    const key = docId ?? record.id;
    const existing = best.get(key);
    if (!existing) {
      best.set(key, record);
      continue;
    }

    const recordTime = new Date(record.updatedAt).getTime();
    const existingTime = new Date(existing.updatedAt).getTime();
    if (
      recordTime > existingTime ||
      (recordTime === existingTime &&
        recordPriority(record) > recordPriority(existing))
    ) {
      best.set(key, record);
    }
  }

  return [...best.values()];
}

export async function getAdminDashboardStats(
  scope: StorageScope
): Promise<AdminDashboardStats> {
  const db = await readDatabase();
  const records = db.records.filter((record) => belongsToScope(record, scope));
  const thirtyDaysAgo = new Date();
  thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);

  const quoteStates = bestStatesByDocId(records, "Quote");

  let openInvoices = 0;
  let closedInvoices = 0;
  let overdueInvoices = 0;
  let openBalance = 0;
  let closedBalance = 0;
  let overdueBalance = 0;
  for (const record of records) {
    if (record.binId !== "documents") continue;
    const row = getDocumentListRowMeta(record);
    if (row.status === "Overdue") {
      openInvoices += 1;
      overdueInvoices += 1;
      openBalance += row.balanceDue;
      overdueBalance += row.balanceDue;
    } else if (row.status === "Open") {
      openInvoices += 1;
      openBalance += row.balanceDue;
    } else if (row.status === "Closed") {
      closedInvoices += 1;
      closedBalance += row.grandTotal;
    }
  }

  let quotePipeline = 0;
  for (const state of quoteStates.values()) {
    quotePipeline += calculateDraftTotals(state).grandTotal;
  }

  const clientRecords = records.filter(isDirectoryClientRecord);
  const newClients = clientRecords.filter(
    (record) => new Date(record.createdAt) >= thirtyDaysAgo
  ).length;

  const documentDeposits = depositsTaken(records);

  const draftRecords = records.filter((record) => record.binId === "drafts");
  const activeDrafts = draftRecords.length;
  let draftsTotal = 0;
  for (const record of draftRecords) {
    const state = resolveStateFromDocumentRecord(record);
    if (!state) continue;
    draftsTotal += calculateDraftTotals(state).grandTotal;
  }

  const crm = isCrmEnabled()
    ? await platformMoney(scope.profileId).catch(() => null)
    : null;
  const jobPipeline = isCrmEnabled()
    ? await dashboardJobPipelineTotals(scope.profileId).catch(() => ({
        openWon: { count: 0, cents: 0 },
        finished: { count: 0, cents: 0 },
        production: { count: 0, cents: 0 },
      }))
    : {
        openWon: { count: 0, cents: 0 },
        finished: { count: 0, cents: 0 },
        production: { count: 0, cents: 0 },
      };
  const jobDeposits = isCrmEnabled()
    ? await dashboardDepositTotals(scope.profileId, records).catch(() => ({
        totalCents: 0,
        count: 0,
      }))
    : { totalCents: 0, count: 0 };

  const dollars = (cents: number) => cents / 100;
  const collectedDeposits = crm
    ? dollars(jobDeposits.totalCents)
    : documentDeposits.total;
  const depositCount = crm ? jobDeposits.count : documentDeposits.count;

  const recentActivity = dedupeActivityRecords(
    records.filter((record) =>
      ["documents", "quotes", "drafts", "clients"].includes(record.binId)
    )
  )
    .sort(
      (a, b) =>
        new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
    )
    .slice(0, 8)
    .map(buildActivityFromRecord);

  return {
    openInvoices,
    closedInvoices,
    overdueInvoices,
    openBalance,
    closedBalance,
    overdueBalance,
    totalQuotes: crm ? crm.quoteCount : quoteStates.size,
    totalInvoices: openInvoices + closedInvoices,
    newClients,
    totalClients: clientRecords.length,
    outstandingBalance: openBalance,
    quotePipeline: crm ? dollars(crm.quotePipelineCents) : quotePipeline,
    activeDrafts,
    draftsTotal,
    collectedDeposits,
    depositCount,
    productionJobs: jobPipeline.production.count,
    productionTotal: dollars(jobPipeline.production.cents),
    jobOpenCount: jobPipeline.openWon.count,
    jobOpenTotal: dollars(jobPipeline.openWon.cents),
    jobFinishedCount: jobPipeline.finished.count,
    jobFinishedTotal: dollars(jobPipeline.finished.cents),
    recentActivity,
  };
}
