import type { StoredRecord } from "@/lib/storage/dataBins";

export type CatalogLineItem = {
  id: string;
  service: string;
  description: string;
  quantity: number;
  unitPrice: number;
  recurring?: boolean;
};

export type CatalogGroupItem = {
  kind: "line" | "stack" | "system";
  service: string;
  description: string;
  quantity: number;
  unitPrice: number;
  recurring?: boolean;
};

export type CatalogGroup = {
  id: string;
  name: string;
  items: CatalogGroupItem[];
};

export function isQuoteGroupRecord(record: StoredRecord): boolean {
  return record.data.kind === "group" || record.id.startsWith("catalog-group-");
}

export function isStackCatalogRecord(record: StoredRecord): boolean {
  if (record.data.documentId) return false;
  if (isQuoteGroupRecord(record)) return false;
  return record.data.kind === "stack" || record.id.startsWith("catalog-stack-");
}

export function isCatalogLineItemRecord(record: StoredRecord): boolean {
  if (record.data.documentId) return false;
  if (isQuoteGroupRecord(record)) return false;
  if (isStackCatalogRecord(record)) return false;
  if (record.data.catalog === true) return true;
  return record.id.startsWith("catalog-line-");
}

export function isLineItemBinCatalogRecord(record: StoredRecord): boolean {
  return (
    isCatalogLineItemRecord(record) ||
    isStackCatalogRecord(record) ||
    isQuoteGroupRecord(record)
  );
}

export function parseCatalogLineItem(
  record: StoredRecord
): CatalogLineItem | null {
  if (!isCatalogLineItemRecord(record)) return null;

  const data = record.data;
  return {
    id: record.id,
    service: String(data.service ?? data.name ?? ""),
    description: String(data.description ?? ""),
    quantity: Number(data.quantity) || 1,
    unitPrice: Number(data.unitPrice) || 0,
  };
}

export function catalogLineItemsFromRecords(
  records: StoredRecord[]
): CatalogLineItem[] {
  return records
    .map(parseCatalogLineItem)
    .filter((item): item is CatalogLineItem => item !== null && item.service.trim() !== "")
    .sort((a, b) => a.service.localeCompare(b.service));
}

export function catalogStackItemsFromRecords(
  records: StoredRecord[]
): CatalogLineItem[] {
  return records
    .filter(isStackCatalogRecord)
    .map((record) => {
      const data = record.data;
      return {
        id: record.id,
        service: String(data.service ?? data.name ?? ""),
        description: String(data.description ?? ""),
        quantity: Number(data.quantity) || 1,
        unitPrice: Number(data.unitPrice) || 0,
        recurring: data.recurring === true,
      };
    })
    .filter((item) => item.service.trim() !== "")
    .sort((a, b) => a.service.localeCompare(b.service));
}

function groupItem(value: unknown): CatalogGroupItem | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Partial<CatalogGroupItem>;
  const service = String(row.service ?? "").trim();
  if (!service) return null;
  const kind = row.kind === "stack" || row.kind === "system" ? row.kind : "line";
  return {
    kind,
    service,
    description: String(row.description ?? ""),
    quantity: Number(row.quantity) || 1,
    unitPrice: Number(row.unitPrice) || 0,
    recurring: row.recurring === true,
  };
}

export function catalogGroupsFromRecords(records: StoredRecord[]): CatalogGroup[] {
  return records
    .filter(isQuoteGroupRecord)
    .map((record) => {
      const items = Array.isArray(record.data.items)
        ? record.data.items
            .map(groupItem)
            .filter((item): item is CatalogGroupItem => item !== null)
        : [];
      return {
        id: record.id,
        name: String(record.data.name ?? record.label ?? "").trim(),
        items,
      };
    })
    .filter((group) => group.name && group.items.length > 0)
    .sort((a, b) => a.name.localeCompare(b.name));
}

export function catalogGroupTotal(group: CatalogGroup): number {
  return group.items.reduce((sum, item) => sum + item.quantity * item.unitPrice, 0);
}
