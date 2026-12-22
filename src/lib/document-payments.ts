import {
  docIdFromStoredRecord,
  resolveStateFromDocumentRecord,
} from "@/lib/client-balances";
import {
  applyPaymentToState,
  markInvoicePaid,
} from "@/lib/invoice-payments";
import {
  appendDocumentPaymentHistory,
  readDocumentPaymentHistory,
} from "@/lib/document-payment-history";
import { calculateDraftTotals, type DraftState } from "@/lib/drafts";
import { reconstructDraftStateFromBundle } from "@/lib/storage/dbClient";
import {
  getRecordById,
  getRecordsForDocument,
  resolvePaymentRecord,
  upsertRecord,
} from "@/lib/storage/internalDatabase";
import type { StoredRecord } from "@/lib/storage/dataBins";
import type { StorageScope } from "@/lib/storage/storage-scope";

async function resolveStateForRecord(
  scope: StorageScope,
  record: StoredRecord
): Promise<DraftState | null> {
  if (record.data.state && typeof record.data.state === "object") {
    return record.data.state as DraftState;
  }

  const docId = docIdFromStoredRecord(record);
  if (
    docId &&
    (record.binId === "documents" || record.binId === "quotes")
  ) {
    const bundle = await getRecordsForDocument(scope, docId);
    const reconstructed = reconstructDraftStateFromBundle(
      docId,
      record,
      bundle
    );
    if (reconstructed) return reconstructed;
  }

  return resolveStateFromDocumentRecord(record);
}

async function persistDocumentPayment(
  scope: StorageScope,
  record: StoredRecord,
  state: DraftState,
  paymentHistory?: ReturnType<typeof readDocumentPaymentHistory>
): Promise<StoredRecord> {
  const totals = calculateDraftTotals(state);
  const history = paymentHistory ?? readDocumentPaymentHistory(record);

  return upsertRecord(scope, {
    id: record.id,
    binId: record.binId,
    source: record.source,
    data: {
      ...record.data,
      state,
      docType: state.docType,
      documentNumber: state.client.documentNumber,
      projectName: state.client.projectName,
      issueDate: state.client.issueDate,
      dueDate: state.client.dueDate,
      taxRate: state.taxRate,
      discountPercent: state.discountPercent ?? 0,
      deposit: state.deposit ?? 0,
      amountPaid: state.amountPaid ?? 0,
      balanceDue: totals.balanceDue,
      paymentHistory: history,
    },
  });
}

export async function recordDocumentPayment(
  scope: StorageScope,
  recordId: string,
  options: { amount?: number; markPaid?: boolean }
): Promise<
  | { record: StoredRecord; state: DraftState; balanceDue: number }
  | { error: string }
> {
  const record = await resolvePaymentRecord(scope, recordId);
  if (!record) {
    return { error: "Document not found." };
  }

  if (record.binId !== "documents" && record.binId !== "drafts" && record.binId !== "quotes") {
    return { error: "Payments apply to invoices and quotes only." };
  }

  const state = await resolveStateForRecord(scope, record);
  if (!state) {
    return { error: "Could not load invoice details." };
  }

  if (state.docType !== "Invoice" && state.docType !== "Quote") {
    return { error: "Payments apply to invoices and quotes only." };
  }

  const before = calculateDraftTotals(state);
  if (before.balanceDue <= 0.01) {
    return { error: "This invoice is already paid in full." };
  }

  let nextState = state;

  if (options.markPaid) {
    nextState = markInvoicePaid(state);
  } else {
    const amount = Number(options.amount);
    if (!Number.isFinite(amount) || amount <= 0) {
      return { error: "Enter a payment amount greater than zero." };
    }
    nextState = applyPaymentToState(state, amount);
  }

  const after = calculateDraftTotals(nextState);
  if (after.balanceDue === before.balanceDue) {
    return { error: "No payment was applied." };
  }

  const appliedAmount = Math.max(0, before.balanceDue - after.balanceDue);
  const paymentHistory = appendDocumentPaymentHistory(record, {
    id: `pay-${Date.now()}`,
    amount: appliedAmount,
    at: new Date().toISOString(),
    kind: options.markPaid ? "paid_in_full" : "partial",
  });

  const updated = await persistDocumentPayment(scope, record, nextState, paymentHistory);

  const docId = docIdFromStoredRecord(record);
  if (docId) {
    const draftRecord = await getRecordById(scope, `draft-${docId}`);
    if (draftRecord) {
      await upsertRecord(scope, {
        id: draftRecord.id,
        binId: draftRecord.binId,
        source: draftRecord.source,
        data: {
          ...draftRecord.data,
          state: nextState,
        },
      });
    }
  }

  return {
    record: updated,
    state: nextState,
    balanceDue: after.balanceDue,
  };
}
