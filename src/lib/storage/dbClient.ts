import type { DraftState, SavedDraft, ServiceItem, SystemLine } from "@/lib/drafts";
import {
  createDefaultState,
  normalizeDiscountPercent,
  saveDraftToLibrary,
  systemLines,
} from "@/lib/drafts";
import type { DataBinId, StoredRecord } from "./dataBins";

function parseStoredSystems(value: unknown): SystemLine[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const lines = value.flatMap((entry) => {
    if (!entry || typeof entry !== "object") return [];
    const row = entry as Partial<SystemLine>;
    return [
      {
        id: Number(row.id) || 1,
        title: String(row.title ?? ""),
        description: String(row.description ?? ""),
        hours: Number(row.hours) || 0,
        rate: Number(row.rate) || 0,
      },
    ];
  });
  return lines.length > 0 ? lines : undefined;
}

const OPEN_SUBMISSION_KEY = "overdrive-open-submission";
const ADMIN_RETURN_KEY = "overdrive-admin-return";

let openedSubmissionMemory: { state: DraftState; draftId: string } | null = null;
let openedSubmissionPending: { state: DraftState; draftId: string } | null = null;

function serviceLineScore(services: DraftState["services"] | undefined): number {
  return (services ?? []).reduce((score, item) => {
    let value = 0;
    if (item.service.trim()) value += 2;
    if (item.description.trim()) value += 2;
    if (item.unitPrice > 0) value += 1;
    if (item.quantity > 1) value += 1;
    return score + value;
  }, 0);
}

function combineServiceLines(
  ...sources: (DraftState["services"] | undefined)[]
): DraftState["services"] {
  const merged: ServiceItem[] = [];
  const keys = new Set<string>();

  for (const source of sources) {
    if (!Array.isArray(source)) continue;
    for (const item of source) {
      if (
        !item.service.trim() &&
        !item.description.trim() &&
        item.unitPrice <= 0 &&
        item.quantity <= 1
      ) {
        continue;
      }
      const key = `${item.service.trim().toLowerCase()}\0${item.description.trim().toLowerCase()}\0${item.unitPrice}\0${item.quantity}`;
      if (keys.has(key)) continue;
      keys.add(key);
      merged.push({ ...item, id: merged.length + 1 });
    }
  }

  if (merged.length > 0) return merged;

  for (const source of sources) {
    if (Array.isArray(source) && source.length > 0) return source;
  }

  return [{ id: 1, service: "", description: "", quantity: 1, unitPrice: 0 }];
}

function combineStackLines(
  ...sources: (DraftState["stack"] | undefined)[]
): DraftState["stack"] {
  const merged: ServiceItem[] = [];
  const keys = new Set<string>();

  for (const source of sources) {
    if (!Array.isArray(source)) continue;
    for (const item of source) {
      if (
        !item.service.trim() &&
        !item.description.trim() &&
        item.unitPrice <= 0 &&
        !item.recurring
      ) {
        continue;
      }
      const key = `${item.service.trim().toLowerCase()}\0${item.description.trim().toLowerCase()}\0${item.unitPrice}\0${item.recurring ? 1 : 0}`;
      if (keys.has(key)) continue;
      keys.add(key);
      merged.push({ ...item, id: merged.length + 2 });
    }
  }

  return merged.length > 0
    ? merged
    : [{ id: 2, service: "", description: "", quantity: 1, unitPrice: 0 }];
}

function draftStateFromQuoteSnapshot(snapshot: unknown): DraftState | null {
  if (!snapshot || typeof snapshot !== "object") return null;
  const row = snapshot as {
    docType?: DraftState["docType"];
    taxRate?: number;
    discountPercent?: number;
    client?: Partial<DraftState["client"]>;
    notes?: string;
    services?: Array<{
      service?: string;
      description?: string;
      quantity?: number;
      unitPriceCents?: number;
    }>;
    labor?: { title?: string; hours?: number; rateCents?: number };
    stack?: Array<{
      service?: string;
      description?: string;
      quantity?: number;
      unitPriceCents?: number;
      recurring?: boolean;
    }>;
    systems?: Array<{
      title?: string;
      description?: string;
      hours?: number;
      rateCents?: number;
    }>;
  };

  const base = createDefaultState(row.docType === "Invoice" ? "Invoice" : "Quote");
  const services = (row.services ?? []).map((item, index) => ({
    id: index + 1,
    service: String(item.service ?? ""),
    description: String(item.description ?? ""),
    quantity: Number(item.quantity) || 1,
    unitPrice: Number(item.unitPriceCents ?? 0) / 100,
  }));
  const stack = (row.stack ?? []).map((item, index) => ({
    id: index + 2,
    service: String(item.service ?? ""),
    description: String(item.description ?? ""),
    quantity: Number(item.quantity) || 1,
    unitPrice: Number(item.unitPriceCents ?? 0) / 100,
    recurring: item.recurring === true,
  }));
  const systems = (row.systems ?? []).map((line, index) => ({
    id: index + 1,
    title: String(line.title ?? ""),
    description: String(line.description ?? ""),
    hours: Number(line.hours ?? 0),
    rate: Number(line.rateCents ?? 0) / 100,
  }));

  const hasStack = serviceLineScore(stack as DraftState["services"]) > 0;
  const hasSystems =
    systems.filter((line) => line.title.trim() || line.description.trim()).length >
    0;

  if (
    serviceLineScore(services) === 0 &&
    !hasStack &&
    !hasSystems &&
    !row.client?.clientName
  ) {
    return null;
  }

  return {
    ...base,
    docType: row.docType === "Invoice" ? "Invoice" : "Quote",
    taxRate: Number(row.taxRate ?? base.taxRate),
    discountPercent: Number(row.discountPercent ?? base.discountPercent ?? 0),
    client: { ...base.client, ...(row.client ?? {}) },
    services: services.length > 0 ? services : base.services,
    stack: hasStack ? stack : base.stack,
    systems: hasSystems ? systems : base.systems,
    laborTitle: String(row.labor?.title ?? ""),
    laborHours: Number(row.labor?.hours ?? 0),
    laborRate: Number(row.labor?.rateCents ?? 0) / 100,
    notes: String(row.notes ?? ""),
  };
}

async function fetchCrmQuoteSnapshotState(
  opportunityId: string
): Promise<DraftState | null> {
  const response = await fetch(
    `/api/crm/quotes?opportunityId=${encodeURIComponent(opportunityId)}&includeSnapshot=1`,
    { cache: "no-store" }
  );
  if (!response.ok) return null;
  const body = (await response.json().catch(() => ({}))) as {
    latestSnapshot?: unknown;
  };
  return draftStateFromQuoteSnapshot(body.latestSnapshot);
}

export interface SyncPayload {
  drafts?: SavedDraft[];
  document?: DraftState & { draftId?: string | null };
  source?: StoredRecord["source"];
  syncMode?: "draft" | "complete";
}

export interface SyncResult {
  upserted: number;
  lastSyncedAt: string;
}

export function primaryDocBinForDocType(
  docType: DraftState["docType"]
): "documents" | "quotes" {
  return docType === "Quote" ? "quotes" : "documents";
}

export function draftOnlySyncRecords(
  state: DraftState,
  draftId?: string | null,
  source: StoredRecord["source"] = "sync"
) {
  const docId = draftId ?? crypto.randomUUID();

  return [
    {
      id: `draft-${docId}`,
      binId: "drafts" as const,
      data: {
        draftId: docId,
        docType: state.docType,
        projectName: state.client.projectName,
        documentNumber: state.client.documentNumber,
        state,
      },
      source,
    },
  ];
}

export function draftStateToSyncRecords(
  state: DraftState,
  draftId?: string | null,
  source: StoredRecord["source"] = "sync",
  options?: { primaryDocBin?: "documents" | "quotes" }
) {
  const docId = draftId ?? crypto.randomUUID();
  const primaryDocBin =
    options?.primaryDocBin ?? primaryDocBinForDocType(state.docType);
  const primaryDocRecordId =
    primaryDocBin === "quotes" ? `quote-${docId}` : `doc-${docId}`;
  const records: Array<{
    id: string;
    binId: DataBinId;
    data: Record<string, unknown>;
    label?: string;
    source: StoredRecord["source"];
  }> = [];

  const clientSnapshot = {
    clientName: state.client.clientName,
    companyName: state.client.companyName,
    email: state.client.email,
    phone: state.client.phone,
    url: state.client.url,
    addressLine1: state.client.addressLine1,
    addressLine2: state.client.addressLine2,
    city: state.client.city,
    state: state.client.state,
    zipCode: state.client.zipCode,
  };

  records.push({
    id: primaryDocRecordId,
    binId: primaryDocBin,
    data: {
      docType: state.docType,
      documentNumber: state.client.documentNumber,
      projectName: state.client.projectName,
      issueDate: state.client.issueDate,
      dueDate: state.client.dueDate,
      taxRate: state.taxRate,
      discountPercent: state.discountPercent ?? 0,
      deposit: state.deposit ?? 0,
      amountPaid: state.amountPaid ?? 0,
      draftId: docId,
      catalogClientId: state.catalogClientId ?? null,
      clientName: state.client.clientName,
      companyName: state.client.companyName,
      email: state.client.email,
      phone: state.client.phone,
      addressLine1: state.client.addressLine1,
      addressLine2: state.client.addressLine2,
      city: state.client.city,
      clientState: state.client.state,
      zipCode: state.client.zipCode,
      url: state.client.url,
      clientSnapshot,
      state,
    },
    source,
  });

  const savedSystems = systemLines(state).filter(
    (line) => line.title.trim() || line.description.trim() || line.hours > 0 || line.rate > 0
  );
  if (savedSystems.length > 0) {
    records.push({
      id: `labor-${docId}`,
      binId: "labor",
      data: {
        title: state.laborTitle,
        hours: state.laborHours,
        rate: state.laborRate,
        systems: savedSystems,
        documentId: docId,
      },
      source,
    });
  }

  if (state.notes.trim()) {
    records.push({
      id: `notes-${docId}`,
      binId: "notes",
      data: { notes: state.notes, documentId: docId },
      source,
    });
  }

  return records;
}

export function savedDraftsToSyncRecords(drafts: SavedDraft[]) {
  return drafts.flatMap((draft) =>
    draftOnlySyncRecords(draft.state, draft.id)
  );
}

export const STORAGE_CHANGED_EVENT = "overdrive-storage-changed";

export function notifyStorageChanged() {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(STORAGE_CHANGED_EVENT));
}

export async function syncToInternalDatabase(
  payload: SyncPayload
): Promise<SyncResult> {
  const syncMode = payload.syncMode ?? "complete";
  const records: Array<{
    id: string;
    binId: DataBinId;
    data: Record<string, unknown>;
    label?: string;
    source: StoredRecord["source"];
  }> = [];
  const draftOnlyDocIds: string[] = [];
  const stripClientDocIds: string[] = [];
  const stripDraftDocIds: string[] = [];

  if (payload.drafts?.length) {
    records.push(...savedDraftsToSyncRecords(payload.drafts));
    for (const draft of payload.drafts) {
      draftOnlyDocIds.push(draft.id);
    }
  }

  if (payload.document) {
    const { draftId, ...state } = payload.document;
    const source = payload.source ?? "sync";

    if (syncMode === "draft") {
      const draftRecords = draftOnlySyncRecords(state, draftId, source);
      records.push(...draftRecords);
      draftOnlyDocIds.push(
        draftId ?? draftRecords[0].id.replace(/^draft-/, "")
      );
    } else {
      const docId = draftId ?? crypto.randomUUID();
      records.push(
        ...draftStateToSyncRecords(state, docId, source, {
          primaryDocBin: primaryDocBinForDocType(state.docType),
        })
      );
      stripClientDocIds.push(docId);
      stripDraftDocIds.push(docId);
    }
  }

  const response = await fetch("/api/storage/sync", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    credentials: "same-origin",
    body: JSON.stringify({
      records,
      draftOnlyDocIds,
      stripClientDocIds,
      stripDraftDocIds,
    }),
  });

  if (!response.ok) {
    throw new Error("Failed to sync to internal database");
  }

  return response.json() as Promise<SyncResult>;
}

export async function fetchBinSummaries() {
  const response = await fetch("/api/storage/bins", { cache: "no-store" });
  if (!response.ok) throw new Error("Failed to load bins");
  return response.json();
}

export async function fetchBinRecords(binId: string) {
  const response = await fetch(`/api/storage/bins/${binId}`, {
    cache: "no-store",
  });
  if (!response.ok) throw new Error("Failed to load bin records");
  return response.json();
}

export async function fetchRecordById(id: string) {
  const response = await fetch(`/api/storage/records/${id}`, {
    cache: "no-store",
  });
  if (!response.ok) throw new Error("Failed to load record");
  return response.json() as Promise<{ record: StoredRecord }>;
}

function filledServiceLines(services: DraftState["services"] | undefined): number {
  return (services ?? []).filter(
    (item) =>
      item.service.trim() || item.description.trim() || item.unitPrice > 0 || item.quantity > 1
  ).length;
}

function filledStackLines(stack: DraftState["stack"] | undefined): number {
  return (stack ?? []).filter(
    (item) =>
      item.service.trim() || item.description.trim() || item.unitPrice > 0 || item.quantity > 1
  ).length;
}

function filledSystemLines(
  systems: DraftState["systems"] | undefined,
  state: DraftState
): number {
  const lines = systems?.length ? systems : systemLines(state);
  return lines.filter(
    (line) =>
      line.title.trim() ||
      line.description.trim() ||
      line.hours > 0 ||
      line.rate > 0
  ).length;
}

export function mergeDraftStates(primary: DraftState, secondary: DraftState): DraftState {
  const services = combineServiceLines(primary.services, secondary.services);
  const stack = combineStackLines(primary.stack, secondary.stack);
  const systems =
    filledSystemLines(secondary.systems, secondary) >
    filledSystemLines(primary.systems, primary)
      ? secondary.systems
      : primary.systems ?? secondary.systems;

  return {
    ...primary,
    docType: secondary.docType || primary.docType,
    taxRate: secondary.taxRate ?? primary.taxRate,
    discountPercent:
      normalizeDiscountPercent(secondary.discountPercent) > 0
        ? normalizeDiscountPercent(secondary.discountPercent)
        : normalizeDiscountPercent(primary.discountPercent),
    client: { ...primary.client, ...secondary.client },
    services: services ?? primary.services,
    stack: stack ?? primary.stack,
    systems,
    laborTitle: secondary.laborTitle.trim() || primary.laborTitle,
    laborHours: secondary.laborHours || primary.laborHours,
    laborRate: secondary.laborRate || primary.laborRate,
    deposit: secondary.deposit ?? primary.deposit,
    amountPaid: secondary.amountPaid ?? primary.amountPaid,
    notes:
      secondary.notes.trim().length >= primary.notes.trim().length
        ? secondary.notes
        : primary.notes,
    catalogClientId: secondary.catalogClientId ?? primary.catalogClientId,
  };
}

function docIdFromRecord(record: StoredRecord): string | null {
  if (record.data.draftId) return String(record.data.draftId);
  if (record.data.documentId) return String(record.data.documentId);

  const match = record.id.match(/^(?:doc|quote|draft)-(.+)$/);
  return match?.[1] ?? null;
}

function clientInfoFromData(
  clientData: Record<string, unknown>,
  docData: Record<string, unknown>
): DraftState["client"] {
  const snapshot =
    docData.clientSnapshot && typeof docData.clientSnapshot === "object"
      ? (docData.clientSnapshot as Record<string, unknown>)
      : {};

  return {
    clientName: String(
      clientData.clientName ?? docData.clientName ?? snapshot.clientName ?? ""
    ),
    companyName: String(
      clientData.companyName ?? docData.companyName ?? snapshot.companyName ?? ""
    ),
    email: String(clientData.email ?? docData.email ?? snapshot.email ?? ""),
    phone: String(clientData.phone ?? docData.phone ?? snapshot.phone ?? ""),
    url: String(clientData.url ?? docData.url ?? snapshot.url ?? ""),
    addressLine1: String(
      clientData.addressLine1 ??
        docData.addressLine1 ??
        snapshot.addressLine1 ??
        ""
    ),
    addressLine2: String(
      clientData.addressLine2 ??
        docData.addressLine2 ??
        snapshot.addressLine2 ??
        ""
    ),
    city: String(clientData.city ?? docData.city ?? snapshot.city ?? ""),
    state: String(
      clientData.state ??
        docData.clientState ??
        snapshot.state ??
        ""
    ),
    zipCode: String(
      clientData.zipCode ?? docData.zipCode ?? snapshot.zipCode ?? ""
    ),
    projectName: String(docData.projectName ?? clientData.projectName ?? ""),
    documentNumber: String(docData.documentNumber ?? ""),
    issueDate: String(docData.issueDate ?? ""),
    dueDate: String(docData.dueDate ?? ""),
  };
}

export function reconstructDraftStateFromBundle(
  docId: string,
  docRecord: StoredRecord,
  bundle: StoredRecord[]
): DraftState | null {
  const docData = docRecord.data;
  const docType: DraftState["docType"] =
    docData.docType === "Quote" ? "Quote" : "Invoice";

  const clientRecord = bundle.find((entry) => entry.id === `client-${docId}`);
  const client = clientInfoFromData(clientRecord?.data ?? {}, docData);

  const lineRecords = bundle
    .filter(
      (entry) =>
        entry.id.startsWith(`line-${docId}-`) ||
        (entry.binId === "lineItems" && entry.data.documentId === docId)
    )
    .sort((a, b) => {
      const aSuffix = a.id.split("-").pop() ?? "0";
      const bSuffix = b.id.split("-").pop() ?? "0";
      return Number(aSuffix) - Number(bSuffix);
    });

  const embeddedState =
    docData.state && typeof docData.state === "object"
      ? (docData.state as DraftState)
      : undefined;

  const servicesFromLines = lineRecords.map((entry, index) => ({
    id: Number(entry.data.id) || index + 1,
    service: String(entry.data.service ?? ""),
    description: String(entry.data.description ?? ""),
    quantity: Number(entry.data.quantity) || 1,
    unitPrice: Number(entry.data.unitPrice) || 0,
    recurring:
      entry.data.recurring === true
        ? true
        : entry.data.recurring === false
          ? false
          : undefined,
  }));

  const draftRecord = bundle.find((entry) => entry.id === `draft-${docId}`);
  const draftEmbedded =
    draftRecord?.data.state && typeof draftRecord.data.state === "object"
      ? (draftRecord.data.state as DraftState)
      : undefined;

  const services = combineServiceLines(
    embeddedState?.services,
    servicesFromLines,
    draftEmbedded?.services
  );

  const stack = combineStackLines(embeddedState?.stack, draftEmbedded?.stack);

  const laborRecord = bundle.find((entry) => entry.id === `labor-${docId}`);
  const notesRecord = bundle.find((entry) => entry.id === `notes-${docId}`);

  return {
    docType,
    taxRate: Number(docData.taxRate ?? 8),
    discountPercent: Number(
      docData.discountPercent ??
        embeddedState?.discountPercent ??
        draftEmbedded?.discountPercent ??
        0
    ),
    client,
    services,
    stack,
    systems:
      parseStoredSystems(laborRecord?.data.systems) ??
      parseStoredSystems(embeddedState?.systems) ??
      parseStoredSystems(draftEmbedded?.systems),
    laborTitle: String(
      laborRecord?.data.title ??
        laborRecord?.data.laborTitle ??
        embeddedState?.laborTitle ??
        draftEmbedded?.laborTitle ??
        ""
    ),
    laborHours: Number(
      laborRecord?.data.hours ??
        laborRecord?.data.laborHours ??
        embeddedState?.laborHours ??
        draftEmbedded?.laborHours ??
        0
    ),
    laborRate: Number(
      laborRecord?.data.rate ??
        laborRecord?.data.laborRate ??
        embeddedState?.laborRate ??
        draftEmbedded?.laborRate ??
        0
    ),
    deposit: Number(docData.deposit ?? 0),
    amountPaid: Number(docData.amountPaid ?? 0),
    notes: String(
      notesRecord?.data.notes ??
        (docData.state as DraftState | undefined)?.notes ??
        ""
    ),
    catalogClientId: docData.catalogClientId
      ? String(docData.catalogClientId)
      : undefined,
  };
}

export async function fetchDocumentBundle(docId: string): Promise<StoredRecord[]> {
  const response = await fetch(`/api/storage/documents/${docId}`, {
    cache: "no-store",
  });
  if (!response.ok) throw new Error("Failed to load document bundle");
  const data = (await response.json()) as { records: StoredRecord[] };
  return data.records;
}

export async function resolveDraftStateForOpen(
  record: StoredRecord
): Promise<{ state: DraftState; draftId: string } | null> {
  if (record.binId === "drafts" && record.data.state) {
    return {
      state: record.data.state as DraftState,
      draftId:
        (record.data.draftId as string) ||
        record.id.replace(/^draft-/, ""),
    };
  }

  const draftId = docIdFromRecord(record);
  if (!draftId) return null;

  let merged: DraftState | null = null;

  if (record.binId === "documents" || record.binId === "quotes") {
    try {
      const bundle = await fetchDocumentBundle(draftId);
      const docRecord =
        bundle.find((entry) => entry.id === record.id) ?? record;
      merged = reconstructDraftStateFromBundle(draftId, docRecord, bundle);
    } catch {
      // Bundle may be missing; fall back to embedded or draft records.
    }
  }

  try {
    const { record: draftRecord } = await fetchRecordById(`draft-${draftId}`);
    if (draftRecord?.data.state) {
      const draftState = draftRecord.data.state as DraftState;
      merged = merged ? mergeDraftStates(merged, draftState) : draftState;
    }
  } catch {
    // Draft was removed after finalize — reconstruct from related records.
  }

  const embeddedState = record.data.state;
  if (embeddedState && typeof embeddedState === "object") {
    const embedded = embeddedState as DraftState;
    merged = merged ? mergeDraftStates(merged, embedded) : embedded;
  }

  if (merged) {
    return { state: merged, draftId };
  }

  return null;
}

export function storeAdminReturnPath(path?: string): void {
  if (typeof window === "undefined") return;
  const resolved =
    path ??
    `${window.location.pathname}${window.location.search}`;
  sessionStorage.setItem(ADMIN_RETURN_KEY, resolved);
}

export function getAdminReturnPath(): string | null {
  if (typeof window === "undefined") return null;
  return sessionStorage.getItem(ADMIN_RETURN_KEY);
}

export function clearAdminReturnPath(): void {
  if (typeof window === "undefined") return;
  sessionStorage.removeItem(ADMIN_RETURN_KEY);
}

export function primeOpenedSubmission(payload: {
  state: DraftState;
  draftId: string;
}): void {
  openedSubmissionMemory = payload;
  openedSubmissionPending = payload;
  if (typeof window !== "undefined") {
    sessionStorage.setItem(OPEN_SUBMISSION_KEY, JSON.stringify(payload));
  }
  saveDraftToLibrary(payload.state, payload.draftId);
}

export async function openSubmissionInEditor(
  record: StoredRecord
): Promise<boolean> {
  const resolved = await resolveDraftStateForOpen(record);
  if (!resolved) return false;

  storeAdminReturnPath();
  primeOpenedSubmission(resolved);
  return true;
}

export function loadOpenedSubmission(): {
  state: DraftState;
  draftId: string;
} | null {
  if (typeof window === "undefined") return null;

  if (openedSubmissionPending) {
    return openedSubmissionPending;
  }

  if (openedSubmissionMemory) {
    openedSubmissionPending = openedSubmissionMemory;
    return openedSubmissionPending;
  }

  const raw = sessionStorage.getItem(OPEN_SUBMISSION_KEY);
  if (!raw) return null;

  try {
    const parsed = JSON.parse(raw) as { state: DraftState; draftId: string };
    openedSubmissionMemory = parsed;
    openedSubmissionPending = parsed;
    return parsed;
  } catch {
    return null;
  }
}

export function clearOpenedSubmission(): void {
  openedSubmissionMemory = null;
  openedSubmissionPending = null;
  if (typeof window !== "undefined") {
    sessionStorage.removeItem(OPEN_SUBMISSION_KEY);
  }
}

function recordMatchesOpportunity(record: StoredRecord, opportunityId: string): boolean {
  if (record.id === `quote-${opportunityId}` || record.id === `doc-${opportunityId}`) {
    return true;
  }
  if (String(record.data.opportunityId ?? "") === opportunityId) return true;
  if (String(record.data.draftId ?? "") === opportunityId) return true;
  return record.id.endsWith(opportunityId);
}

export async function fetchJobLinkedDocument(opportunityId: string) {
  const resolvedDocs: Array<{ state: DraftState; draftId: string }> = [];

  const consider = (resolved: { state: DraftState; draftId: string } | null) => {
    if (resolved?.state) resolvedDocs.push(resolved);
  };

  for (const id of [
    `quote-${opportunityId}`,
    `doc-${opportunityId}`,
    `draft-${opportunityId}`,
  ]) {
    try {
      const { record } = await fetchRecordById(id);
      consider(await resolveDraftStateForOpen(record));
    } catch {
      // Try the next linked record id.
    }
  }

  for (const binId of ["quotes", "documents", "drafts"] as const) {
    try {
      const body = (await fetchBinRecords(binId)) as { records?: StoredRecord[] };
      for (const record of body.records ?? []) {
        if (!recordMatchesOpportunity(record, opportunityId)) continue;
        consider(await resolveDraftStateForOpen(record));
      }
    } catch {
      // Bin scan is best-effort.
    }
  }

  const crmState = await fetchCrmQuoteSnapshotState(opportunityId);
  if (crmState) {
    resolvedDocs.push({ state: crmState, draftId: opportunityId });
  }

  if (resolvedDocs.length === 0) return null;

  let draftId = opportunityId;
  let state = resolvedDocs[0].state;
  draftId = resolvedDocs[0].draftId || draftId;

  for (let index = 1; index < resolvedDocs.length; index += 1) {
    const next = resolvedDocs[index];
    draftId = draftId || next.draftId || opportunityId;
    state = mergeDraftStates(state, next.state);
  }

  return { state, draftId };
}

export async function finalizeCompletedInvoice(
  state: DraftState,
  draftId?: string | null
): Promise<{ draftId: string; savedToAdmin: boolean }> {
  const id = draftId ?? crypto.randomUUID();

  try {
    await syncToInternalDatabase({
      document: { ...state, draftId: id },
      source: "invoice-app",
      syncMode: "complete",
    });
    return { draftId: id, savedToAdmin: true };
  } catch {
    return { draftId: id, savedToAdmin: false };
  }
}

export async function finalizeCompletedQuote(
  state: DraftState,
  draftId?: string | null
): Promise<{ draftId: string; savedToAdmin: boolean }> {
  if (state.docType !== "Quote") {
    throw new Error("Only quotes can be saved to the Quotes bin.");
  }

  const id = draftId ?? crypto.randomUUID();

  try {
    await syncToInternalDatabase({
      document: { ...state, draftId: id },
      source: "invoice-app",
      syncMode: "complete",
    });
    return { draftId: id, savedToAdmin: true };
  } catch {
    return { draftId: id, savedToAdmin: false };
  }
}

export async function fetchServerDrafts(): Promise<SavedDraft[]> {
  const response = await fetch("/api/drafts", { cache: "no-store" });
  if (!response.ok) throw new Error("Failed to load cloud drafts");
  const data = (await response.json()) as { drafts: SavedDraft[] };
  return data.drafts;
}

export function mergeDraftLists(
  localDrafts: SavedDraft[],
  serverDrafts: SavedDraft[]
): SavedDraft[] {
  const merged = new Map<string, SavedDraft>();

  for (const draft of [...serverDrafts, ...localDrafts]) {
    const existing = merged.get(draft.id);
    if (!existing) {
      merged.set(draft.id, draft);
      continue;
    }

    const existingTime = new Date(existing.savedAt).getTime();
    const draftTime = new Date(draft.savedAt).getTime();
    if (draftTime >= existingTime) {
      merged.set(draft.id, draft);
    }
  }

  const byDocumentNumber = new Map<string, SavedDraft>();
  for (const draft of merged.values()) {
    const docNumber = draft.state.client.documentNumber.trim();
    if (!docNumber) {
      byDocumentNumber.set(draft.id, draft);
      continue;
    }

    const existing = byDocumentNumber.get(docNumber);
    if (!existing) {
      byDocumentNumber.set(docNumber, draft);
      continue;
    }

    const existingTime = new Date(existing.savedAt).getTime();
    const draftTime = new Date(draft.savedAt).getTime();
    if (draftTime >= existingTime) {
      byDocumentNumber.set(docNumber, draft);
    }
  }

  return Array.from(byDocumentNumber.values()).sort(
    (a, b) => new Date(b.savedAt).getTime() - new Date(a.savedAt).getTime()
  );
}

export async function loadAllDrafts(): Promise<SavedDraft[]> {
  const { listDrafts } = await import("@/lib/drafts");
  const localDrafts = listDrafts();

  try {
    const serverDrafts = await fetchServerDrafts();
    return mergeDraftLists(localDrafts, serverDrafts);
  } catch {
    return localDrafts;
  }
}

export async function deleteStoredRecord(id: string) {
  const response = await fetch(`/api/storage/records/${id}`, {
    method: "DELETE",
  });
  if (!response.ok) throw new Error("Failed to delete record");
  return response.json();
}

export async function fetchDeletedRecords(): Promise<{
  deleted: import("@/lib/storage/dataBins").DeletedRecord[];
}> {
  const response = await fetch("/api/storage/trash", { cache: "no-store" });
  if (!response.ok) throw new Error("Failed to load deleted records");
  return response.json();
}

async function fetchCsvExport(bin: DataBinId | "all") {
  const response = await fetch(`/api/storage/export?bin=${bin}`, {
    cache: "no-store",
  });

  if (!response.ok) {
    throw new Error("Failed to generate CSV export");
  }

  const blob = await response.blob();
  const disposition = response.headers.get("Content-Disposition");
  const filename =
    disposition?.match(/filename="([^"]+)"/)?.[1] ??
    `overdrive-export-${bin === "all" ? `all-${new Date().toISOString().slice(0, 10)}` : bin}.csv`;

  return { blob, filename };
}

function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}

export async function downloadCsvExport(bin: DataBinId | "all" = "all"): Promise<void> {
  const { blob, filename } = await fetchCsvExport(bin);
  downloadBlob(blob, filename);
}

export async function promptSaveCsvExport(bin: DataBinId | "all" = "all"): Promise<boolean> {
  const suggestedName = `overdrive-export-${bin === "all" ? "all" : bin}-${new Date().toISOString().slice(0, 10)}.csv`;
  const showSaveFilePicker = (
    window as Window & {
      showSaveFilePicker?: (options: {
        suggestedName?: string;
        types?: Array<{ description?: string; accept: Record<string, string[]> }>;
      }) => Promise<{
        createWritable: () => Promise<{
          write: (data: Blob) => Promise<void>;
          close: () => Promise<void>;
        }>;
      }>;
    }
  ).showSaveFilePicker;

  if (!showSaveFilePicker) {
    await downloadCsvExport(bin);
    return true;
  }

  let handle: Awaited<ReturnType<typeof showSaveFilePicker>>;
  try {
    handle = await showSaveFilePicker({
      suggestedName,
      types: [{ description: "CSV file", accept: { "text/csv": [".csv"] } }],
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") return false;
    await downloadCsvExport(bin);
    return true;
  }

  const { blob } = await fetchCsvExport(bin);
  const writable = await handle.createWritable();
  await writable.write(blob);
  await writable.close();
  return true;
}

export async function uploadCsvImport(file: File): Promise<{ imported: number }> {
  const csv = await file.text();
  const response = await fetch("/api/storage/import", {
    method: "POST",
    headers: { "Content-Type": "text/csv; charset=utf-8" },
    body: csv,
  });

  const data = (await response.json().catch(() => ({}))) as {
    error?: string;
    imported?: number;
  };

  if (!response.ok) {
    throw new Error(data.error || "Failed to import CSV");
  }

  return { imported: data.imported ?? 0 };
}

export async function restoreDeletedRecord(id: string) {
  const response = await fetch(`/api/storage/trash/${id}`, {
    method: "POST",
  });
  if (!response.ok) throw new Error("Failed to restore record");
  return response.json();
}

export async function purgeDeletedRecord(id: string) {
  const response = await fetch(`/api/storage/trash/${id}`, {
    method: "DELETE",
  });
  if (!response.ok) throw new Error("Failed to permanently delete record");
  return response.json();
}

export async function purgeAllDeletedRecords() {
  const response = await fetch("/api/storage/trash", {
    method: "DELETE",
  });
  if (!response.ok) throw new Error("Failed to empty trash");
  return response.json() as Promise<{ removed: number }>;
}

export async function upsertStorageRecord(input: {
  binId: DataBinId;
  data: Record<string, unknown>;
  id?: string;
  label?: string;
  source?: StoredRecord["source"];
}) {
  const response = await fetch("/api/storage/records", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  if (!response.ok) throw new Error("Failed to save record");
  return response.json() as Promise<{ record: StoredRecord }>;
}

export async function persistBinListOrder(records: StoredRecord[]) {
  const binId = records[0]?.binId;
  if (!binId || records.length === 0) return;

  const response = await fetch(`/api/storage/bins/${binId}/order`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ orderedIds: records.map((record) => record.id) }),
  });
  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as { error?: string } | null;
    throw new Error(body?.error || "Failed to save list order");
  }
  notifyStorageChanged();
}

export async function seedDemoDatabase(): Promise<SyncResult> {
  const { createDemoDraftState } = await import("@/lib/drafts");
  const demoId = crypto.randomUUID();
  const state = createDemoDraftState("Quote");

  return syncToInternalDatabase({
    document: { ...state, draftId: demoId },
    source: "admin-demo",
  });
}

export async function fetchStorageStatus(): Promise<{
  backend: "supabase" | "redis" | "local";
  cloud: boolean;
}> {
  const response = await fetch("/api/storage/status", { cache: "no-store" });
  if (!response.ok) throw new Error("Failed to load storage status");
  return response.json();
}

export async function masterResetDatabase(): Promise<void> {
  const response = await fetch("/api/storage/reset", { method: "POST" });
  if (!response.ok) throw new Error("Failed to reset database");

  const { clearAllDrafts } = await import("@/lib/drafts");
  clearAllDrafts();

  if (typeof window !== "undefined") {
    sessionStorage.removeItem("overdrive-open-submission");
    localStorage.removeItem("overdrive-invoice-draft");
  }
}

export async function deleteDraftEverywhere(id: string): Promise<void> {
  const { deleteDraft } = await import("@/lib/drafts");
  deleteDraft(id);

  const response = await fetch(`/api/storage/documents/${encodeURIComponent(id)}`, {
    method: "DELETE",
  });

  if (!response.ok) {
    throw new Error("Failed to delete draft records");
  }
}

export async function pullServerDraftsToLocal(): Promise<number> {
  const { saveDraftToLibrary, listDrafts, clearAllDrafts } = await import(
    "@/lib/drafts"
  );
  const serverDrafts = await fetchServerDrafts();
  const merged = mergeDraftLists(listDrafts(), serverDrafts);

  clearAllDrafts();
  for (const draft of merged) {
    saveDraftToLibrary(draft.state, draft.id);
  }

  return merged.length;
}

export async function runAppInitSync(): Promise<SyncResult | null> {
  if (typeof window === "undefined") return null;

  try {
    const pulled = await pullServerDraftsToLocal();
    if (pulled > 0) {
      return {
        upserted: pulled,
        lastSyncedAt: new Date().toISOString(),
      };
    }
  } catch {
    // cloud may be unavailable locally
  }

  return null;
}
