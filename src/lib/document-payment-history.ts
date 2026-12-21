import type { StoredRecord } from "@/lib/storage/dataBins";

export type DocumentPaymentHistoryEntry = {
  id: string;
  amount: number;
  at: string;
  kind: "partial" | "paid_in_full";
  source: "admin";
};

export function readDocumentPaymentHistory(record: StoredRecord): DocumentPaymentHistoryEntry[] {
  const raw = record.data.paymentHistory;
  if (!Array.isArray(raw)) return [];
  return raw
    .map((row) => {
      if (!row || typeof row !== "object") return null;
      const item = row as Record<string, unknown>;
      const amount = Number(item.amount);
      const at = String(item.at ?? "");
      const id = String(item.id ?? "");
      if (!id || !at || !Number.isFinite(amount) || amount <= 0) return null;
      const kind = item.kind === "paid_in_full" ? "paid_in_full" : "partial";
      return {
        id,
        amount,
        at,
        kind,
        source: "admin" as const,
      };
    })
    .filter((row): row is DocumentPaymentHistoryEntry => row !== null);
}

export function appendDocumentPaymentHistory(
  record: StoredRecord,
  entry: Omit<DocumentPaymentHistoryEntry, "source"> & { source?: DocumentPaymentHistoryEntry["source"] }
): DocumentPaymentHistoryEntry[] {
  const next = [
    ...readDocumentPaymentHistory(record),
    {
      id: entry.id,
      amount: entry.amount,
      at: entry.at,
      kind: entry.kind,
      source: entry.source ?? "admin",
    },
  ];
  return next;
}