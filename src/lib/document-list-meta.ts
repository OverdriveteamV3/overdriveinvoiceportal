import { resolveStateFromDocumentRecord } from "@/lib/client-balances";
import { calculateDraftTotals, formatMoney, getTodayDate } from "@/lib/drafts";
import type { StoredRecord } from "@/lib/storage/dataBins";

export type DocumentListStatus =
  | "Open"
  | "Closed"
  | "Overdue"
  | "Quote"
  | "Draft"
  | "Lost";

export type DocumentStatusFilter =
  | "all"
  | "open"
  | "closed"
  | "overdue"
  | "quote"
  | "draft";

export type DocumentListRowMeta = {
  clientName: string;
  projectName: string;
  grandTotal: number;
  balanceDue: number;
  status: DocumentListStatus;
  metaLine: string;
};

function clientNameFromRecord(record: StoredRecord): string {
  const snapshot =
    record.data.clientSnapshot && typeof record.data.clientSnapshot === "object"
      ? (record.data.clientSnapshot as Record<string, unknown>)
      : {};

  return String(
    record.data.clientName ?? snapshot.clientName ?? ""
  ).trim();
}

export function isQuoteForClosedJob(
  record: StoredRecord,
  closedJobIds: ReadonlySet<string>
): boolean {
  if (record.binId !== "quotes") return false;
  const opportunityId = opportunityIdFromRecord(record);
  return Boolean(opportunityId && closedJobIds.has(opportunityId));
}

export function omitClosedJobQuotes(
  records: StoredRecord[],
  closedJobIds: ReadonlySet<string>
): StoredRecord[] {
  return records.filter((record) => !isQuoteForClosedJob(record, closedJobIds));
}

export function opportunityIdFromRecord(record: StoredRecord): string | null {
  const explicit = record.data.opportunityId;
  if (typeof explicit === "string" && explicit.trim()) return explicit.trim();
  const match = record.id.match(/^(?:doc|quote|draft)-(.+)$/);
  return match?.[1] ?? null;
}

export function getDocumentListStatus(
  record: StoredRecord,
  lostOpportunityIds?: ReadonlySet<string>
): DocumentListStatus {
  const opportunityId = opportunityIdFromRecord(record);
  if (opportunityId && lostOpportunityIds?.has(opportunityId)) return "Lost";

  if (record.binId === "drafts") return "Draft";

  const state = resolveStateFromDocumentRecord(record);
  if (!state) {
    return record.binId === "quotes" ? "Quote" : "Open";
  }

  if (state.docType === "Quote") return "Quote";

  const totals = calculateDraftTotals(state);
  if (totals.balanceDue <= 0.01) return "Closed";

  const today = getTodayDate();
  if (state.client.dueDate && state.client.dueDate < today) {
    return "Overdue";
  }

  return "Open";
}

export function getDocumentListRowMeta(
  record: StoredRecord,
  lostOpportunityIds?: ReadonlySet<string>
): DocumentListRowMeta {
  const state = resolveStateFromDocumentRecord(record);
  const totals = state ? calculateDraftTotals(state) : null;
  const status = getDocumentListStatus(record, lostOpportunityIds);

  const clientName =
    clientNameFromRecord(record) ||
    String(state?.client.clientName ?? "").trim();
  const projectName = String(
    record.data.projectName ?? state?.client.projectName ?? ""
  ).trim();
  const grandTotal = totals?.grandTotal ?? 0;
  const balanceDue = totals?.balanceDue ?? 0;

  const metaParts = [
    projectName || null,
    clientName || null,
    grandTotal > 0 ? formatMoney(grandTotal) : null,
  ].filter(Boolean);

  return {
    clientName,
    projectName,
    grandTotal,
    balanceDue,
    status,
    metaLine: metaParts.length > 0 ? metaParts.join(" · ") : "No project details",
  };
}

export function documentMatchesStatusFilter(
  record: StoredRecord,
  filter: DocumentStatusFilter,
  lostOpportunityIds?: ReadonlySet<string>
): boolean {
  if (filter === "all") return true;

  const status = getDocumentListStatus(record, lostOpportunityIds);
  switch (filter) {
    case "open":
      return status === "Open";
    case "closed":
      return status === "Closed";
    case "overdue":
      return status === "Overdue";
    case "quote":
      return status === "Quote";
    case "draft":
      return status === "Draft" || status === "Lost";
    default:
      return true;
  }
}

export function statusTabClass(status: DocumentListStatus): string {
  switch (status) {
    case "Open":
      return "admin-client-tab admin-client-tab-open";
    case "Closed":
      return "admin-client-tab admin-client-tab-closed";
    case "Overdue":
      return "admin-client-tab admin-client-tab-overdue";
    case "Quote":
      return "admin-client-tab admin-client-tab-quote";
    case "Lost":
      return "admin-client-tab admin-client-tab-lost";
    default:
      return "admin-client-tab admin-client-tab-open-zero";
  }
}

export function isDocumentListBin(
  binId: string
): binId is "documents" | "quotes" | "drafts" {
  return binId === "documents" || binId === "quotes" || binId === "drafts";
}

function listSortOrderValue(record: StoredRecord): number | null {
  const raw = record.data.listSortOrder;
  if (typeof raw === "number" && Number.isFinite(raw)) return raw;
  return null;
}

/** Manual order first (ascending), then newest `updatedAt` for unset rows. */
export function sortDocumentBinRecords(records: StoredRecord[]): StoredRecord[] {
  return [...records].sort((left, right) => {
    const orderLeft = listSortOrderValue(left);
    const orderRight = listSortOrderValue(right);
    if (orderLeft !== null && orderRight !== null) {
      return orderLeft - orderRight;
    }
    if (orderLeft !== null) return -1;
    if (orderRight !== null) return 1;
    return (
      new Date(right.updatedAt).getTime() - new Date(left.updatedAt).getTime()
    );
  });
}

/** Reorder within a filtered subset while preserving positions of hidden rows. */
export function reorderDocumentBinRecords(
  allOrdered: StoredRecord[],
  visibleIds: string[],
  draggedId: string,
  targetId: string
): StoredRecord[] {
  if (draggedId === targetId) return allOrdered;
  const visibleSet = new Set(visibleIds);
  const visibleOrder = allOrdered
    .filter((record) => visibleSet.has(record.id))
    .map((record) => record.id);
  const from = visibleOrder.indexOf(draggedId);
  const to = visibleOrder.indexOf(targetId);
  if (from < 0 || to < 0) return allOrdered;

  const nextVisibleOrder = [...visibleOrder];
  const [moved] = nextVisibleOrder.splice(from, 1);
  nextVisibleOrder.splice(to, 0, moved);

  const byId = new Map(allOrdered.map((record) => [record.id, record]));
  let visibleIndex = 0;
  return allOrdered.map((record) => {
    if (!visibleSet.has(record.id)) return record;
    return byId.get(nextVisibleOrder[visibleIndex++]) ?? record;
  });
}
