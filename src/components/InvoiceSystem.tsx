"use client";

import Image from "next/image";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import InvoicePaperFooter from "@/components/InvoicePaperFooter";
import InvoicePaperHeader from "@/components/InvoicePaperHeader";
import EmailSetupNotice from "@/components/EmailSetupNotice";
import CatalogLineItemPicker from "@/components/CatalogLineItemPicker";
import CatalogSystemPicker from "@/components/CatalogSystemPicker";
import ClientNameAutocomplete from "@/components/ClientNameAutocomplete";
import ClientAddressFields from "@/components/ClientAddressFields";
import {
  stackHasRecurring,
  stackLines,
  systemLines,
  laborSummary,
  emptySystemLine,
  type SystemLine,
  createDefaultState,
  draftHasDocumentBody,
  calculateDraftTotals,
  formatMoney as money,
  generateDocumentNumber,
  getDraft,
  normalizeDiscountPercent,
  normalizeTaxRate,
  saveDraftToLibrary,
  type ClientInfo,
  type DocType,
  type DraftState,
  type ServiceItem,
  type TaxRatePercent,
} from "@/lib/drafts";
import {
  type CatalogGroup,
  type CatalogLineItem,
  catalogGroupsFromRecords,
  catalogGroupTotal,
  catalogLineItemsFromRecords,
  catalogStackItemsFromRecords,
} from "@/lib/catalog-line-items";
import {
  type CatalogSystem,
  catalogSystemsFromRecords,
} from "@/lib/catalog-systems";
import {
  type CatalogClient,
  catalogClientsFromRecords,
  clientFieldsFromCatalog,
} from "@/lib/catalog-clients";
import type { StoredRecord } from "@/lib/storage/dataBins";
import { downloadPdf as exportPdf } from "@/lib/pdf-export";
import { sendInvoiceEmail } from "@/lib/invoice-email-html";
import { dollarsToCents } from "@/lib/crm/money";
import {
  fetchBinRecords,
  finalizeCompletedInvoice,
  finalizeCompletedQuote,
  clearAdminReturnPath,
  clearOpenedSubmission,
  fetchJobLinkedDocument,
  mergeDraftStates,
  getAdminReturnPath,
  loadOpenedSubmission,
  notifyStorageChanged,
  syncToInternalDatabase,
  upsertStorageRecord,
} from "@/lib/storage/dbClient";

type Toast = { message: string; type: "success" | "error" } | null;

function formatMoneyInput(amount: number): string {
  return amount.toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function parseCurrencyInput(raw: string): number {
  const cleaned = raw.replace(/[^0-9.]/g, "");
  const parsed = parseFloat(cleaned);
  return Number.isFinite(parsed) ? parsed : 0;
}

function formatPhoneNumber(value: string): string {
  let digits = value.replace(/\D/g, "");
  if (digits.length === 11 && digits.startsWith("1")) {
    digits = digits.slice(1);
  }
  digits = digits.slice(0, 10);

  if (digits.length === 0) return "";
  if (digits.length <= 3) return `(${digits}`;
  if (digits.length <= 6) return `(${digits.slice(0, 3)}) ${digits.slice(3)}`;
  return `(${digits.slice(0, 3)}) ${digits.slice(3, 6)}-${digits.slice(6)}`;
}

let nextLineId = Date.now();

function createLineId(): number {
  nextLineId += 1;
  return nextLineId;
}

export default function InvoiceSystem() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const draftParam = searchParams.get("draft");
  const docParam = searchParams.get("doc");
  const opportunityId = searchParams.get("opportunity");
  const isJobDocumentEdit =
    searchParams.get("edit") === "job" && Boolean(opportunityId);
  const opportunityRef = useRef<string | null>(null);
  const seenOpportunityId = useRef(opportunityId ?? "");
  if (seenOpportunityId.current !== (opportunityId ?? "")) {
    seenOpportunityId.current = opportunityId ?? "";
    opportunityRef.current = null;
  }
  const linkedOpportunityId = opportunityRef.current || opportunityId || "";

  const [initialDraft] = useState(() => {
    const requestedDocType: DocType | null =
      docParam === "invoice" ? "Invoice" : docParam === "quote" ? "Quote" : null;
    if (requestedDocType) {
      const opened = loadOpenedSubmission();
      if (opened) {
        return {
          state: {
            ...opened.state,
            docType: opened.state.docType ?? requestedDocType,
          },
          draftId: opened.draftId,
        };
      }
      return {
        state: createDefaultState(requestedDocType),
        draftId: null as string | null,
      };
    }

    const opened = loadOpenedSubmission();
    if (opened) return opened;

    if (draftParam) {
      const draft = getDraft(draftParam);
      if (draft) return { state: draft.state, draftId: draft.id };
    }

    return { state: createDefaultState(), draftId: null as string | null };
  });
  const [state, setState] = useState<DraftState>(initialDraft.state);
  const [currentDraftId, setCurrentDraftId] = useState<string | null>(
    initialDraft.draftId
  );
  const [toast, setToast] = useState<Toast>(null);
  const [isExporting, setIsExporting] = useState(false);
  const [isSendingEmail, setIsSendingEmail] = useState(false);
  const [isGeneratingInvoice, setIsGeneratingInvoice] = useState(false);
  const [isSavingQuote, setIsSavingQuote] = useState(false);
  const [isSendingToPortal, setIsSendingToPortal] = useState(false);
  const [isSendingToPipeline, setIsSendingToPipeline] = useState(false);
  const [portalSendNote, setPortalSendNote] = useState("");
  const [isConverting, setIsConverting] = useState(false);
  const [isUpdatingJob, setIsUpdatingJob] = useState(false);
  const [showExitPrompt, setShowExitPrompt] = useState(false);
  const [emailReady, setEmailReady] = useState<boolean | null>(null);
  const [catalogItems, setCatalogItems] = useState<CatalogLineItem[]>([]);
  const [catalogGroups, setCatalogGroups] = useState<CatalogGroup[]>([]);
  const [stackCatalogItems, setStackCatalogItems] = useState<CatalogLineItem[]>([]);
  const [catalogSystems, setCatalogSystems] = useState<CatalogSystem[]>([]);
  const [catalogLoading, setCatalogLoading] = useState(true);
  const [catalogClients, setCatalogClients] = useState<CatalogClient[]>([]);
  const [adminReturnPath, setAdminReturnPath] = useState<string | null>(null);

  const {
    docType,
    taxRate,
    discountPercent,
    client,
    services,
    laborTitle,
    laborHours,
    laborRate,
    deposit,
    notes,
  } = state;
  const stack = stackLines(state);
  const systems = systemLines(state);

  useEffect(() => {
    setAdminReturnPath(getAdminReturnPath());
  }, []);

  useEffect(() => {
    const opp = opportunityId?.trim();
    if (!opp) return;

    let cancelled = false;
    void fetchJobLinkedDocument(opp).then((resolved) => {
      if (cancelled) return;
      const localDraft = getDraft(opp);
      const serverState = resolved?.state ?? null;
      const localState = localDraft?.state ?? null;
      if (!serverState && !localState) return;

      setState((current) => {
        let merged = current;
        if (serverState) merged = mergeDraftStates(merged, serverState);
        if (localState && draftHasDocumentBody(localState)) {
          merged = mergeDraftStates(merged, localState);
        }
        if (!draftHasDocumentBody(merged)) return current;
        return {
          ...merged,
          docType: current.docType || merged.docType,
        };
      });
      setCurrentDraftId((currentId) => resolved?.draftId || localDraft?.id || currentId || opp);
    });

    return () => {
      cancelled = true;
    };
  }, [opportunityId]);

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), 3000);
    return () => clearTimeout(timer);
  }, [toast]);

  useEffect(() => {
    let active = true;

    fetchBinRecords("lineItems")
      .then((data: { records?: StoredRecord[] }) => {
        if (!active) return;
        setCatalogItems(catalogLineItemsFromRecords(data.records ?? []));
        setCatalogGroups(catalogGroupsFromRecords(data.records ?? []));
        setStackCatalogItems(catalogStackItemsFromRecords(data.records ?? []));
      })
      .catch(() => {
        if (active) setCatalogItems([]);
      });

    fetchBinRecords("labor")
      .then((data: { records?: StoredRecord[] }) => {
        if (!active) return;
        setCatalogSystems(catalogSystemsFromRecords(data.records ?? []));
      })
      .catch(() => {
        if (active) setCatalogSystems([]);
      })
      .finally(() => {
        if (active) setCatalogLoading(false);
      });

    fetchBinRecords("clients")
      .then((data: { records?: StoredRecord[] }) => {
        if (!active) return;
        setCatalogClients(catalogClientsFromRecords(data.records ?? []));
      })
      .catch(() => {
        if (active) setCatalogClients([]);
      });

    return () => {
      active = false;
    };
  }, []);

  const {
    serviceSubtotal,
    stackSubtotal,
    recurringTotal,
    laborTotal,
    subtotal,
    discountAmount,
    taxAmount,
    grandTotal,
    balanceDue,
  } = useMemo(() => calculateDraftTotals(state), [state]);
  const displayDiscountPercent = normalizeDiscountPercent(discountPercent);
  const displayTotal = docType === "Invoice" ? balanceDue : grandTotal;

  const updateClient = (field: keyof ClientInfo, value: string) => {
    setState((prev) => ({
      ...prev,
      catalogClientId:
        field === "clientName" || field === "email" || field === "companyName"
          ? undefined
          : prev.catalogClientId,
      client: { ...prev.client, [field]: value },
    }));
  };

  const applyCatalogClient = (catalog: CatalogClient) => {
    setState((prev) => ({
      ...prev,
      catalogClientId: catalog.id,
      client: {
        ...prev.client,
        ...clientFieldsFromCatalog(catalog),
      },
    }));
  };

  const updateService = (
    id: number,
    field: keyof ServiceItem,
    value: string | number | boolean
  ) => {
    setState((prev) => ({
      ...prev,
      services: prev.services.map((item) =>
        item.id === id ? { ...item, [field]: value } : item
      ),
    }));
  };

  const addService = () => {
    setState((prev) => ({
      ...prev,
      services: [
        ...prev.services,
        {
          id: createLineId(),
          service: "",
          description: "",
          quantity: 1,
          unitPrice: 0,
        },
      ],
    }));
  };

  const removeService = (id: number) => {
    setState((prev) => ({
      ...prev,
      services:
        prev.services.length > 1
          ? prev.services.filter((item) => item.id !== id)
          : prev.services,
    }));
  };

  const applyCatalogToService = (
    serviceId: number,
    catalog: CatalogLineItem
  ) => {
    setState((prev) => ({
      ...prev,
      services: prev.services.map((item) =>
        item.id === serviceId
          ? {
              ...item,
              service: catalog.service,
              description: catalog.description,
              quantity: catalog.quantity,
              unitPrice: catalog.unitPrice,
            }
          : item
      ),
    }));
  };

  const commitSystems = (prev: DraftState, lines: SystemLine[]): DraftState => {
    const summary = laborSummary(lines);
    return {
      ...prev,
      systems: lines,
      laborTitle: summary.laborTitle,
      laborHours: summary.laborHours,
      laborRate: summary.laborRate,
    };
  };

  const addSystem = () => {
    setState((prev) =>
      commitSystems(prev, [...systemLines(prev), emptySystemLine(createLineId())])
    );
  };

  const removeSystem = (id: number) => {
    setState((prev) => {
      const lines = systemLines(prev);
      const next = lines.length > 1 ? lines.filter((line) => line.id !== id) : lines;
      return commitSystems(prev, next);
    });
  };

  const updateSystem = (
    id: number,
    field: keyof SystemLine,
    value: string | number
  ) => {
    setState((prev) =>
      commitSystems(
        prev,
        systemLines(prev).map((line) =>
          line.id === id ? { ...line, [field]: value } : line
        )
      )
    );
  };

  const addSystemFromCatalog = (catalog: CatalogSystem) => {
    setState((prev) => {
      const lines = systemLines(prev);
      const fields = {
        title: catalog.title,
        description: catalog.description,
        hours: catalog.hours,
        rate: catalog.rate,
      };
      const blank =
        lines.length === 1 &&
        lines[0] &&
        !lines[0].title.trim() &&
        !lines[0].description.trim() &&
        lines[0].hours === 0 &&
        lines[0].rate === 0;
      const next =
        blank && lines[0]
          ? [{ ...lines[0], ...fields }]
          : [...lines, { id: createLineId(), ...fields }];
      return commitSystems(prev, next);
    });
  };

  const applyQuoteGroup = (group: CatalogGroup) => {
    setState((prev) => {
      const place = (lines: ServiceItem[], item: CatalogGroup["items"][number], stack: boolean) => {
        const fields = {
          service: item.service,
          description: item.description,
          quantity: item.quantity,
          unitPrice: item.unitPrice,
          ...(stack ? { recurring: item.recurring === true } : {}),
        };
        const blank =
          lines.length === 1 &&
          lines[0] &&
          !lines[0].service.trim() &&
          !lines[0].description.trim() &&
          lines[0].unitPrice === 0;
        if (blank && lines[0]) return [{ ...lines[0], ...fields }];
        return [...lines, { id: createLineId(), ...fields }];
      };
      let services = prev.services;
      let stack = stackLines(prev);
      for (const item of group.items) {
        if (item.kind === "stack") stack = place(stack, item, true);
        else services = place(services, item, false);
      }
      return { ...prev, services, stack };
    });
  };

  const addServiceFromCatalog = (catalog: CatalogLineItem) => {
    setState((prev) => {
      const catalogFields = {
        service: catalog.service,
        description: catalog.description,
        quantity: catalog.quantity,
        unitPrice: catalog.unitPrice,
      };

      const isBlankRow = (item: ServiceItem) =>
        !item.service.trim() &&
        !item.description.trim() &&
        item.unitPrice === 0;

      const first = prev.services[0];
      const shouldFillFirst =
        prev.services.length === 0 ||
        (prev.services.length === 1 && first && isBlankRow(first));

      if (shouldFillFirst && first) {
        return {
          ...prev,
          services: prev.services.map((item) =>
            item.id === first.id ? { ...item, ...catalogFields } : item
          ),
        };
      }

      if (prev.services.length === 0) {
        return {
          ...prev,
          services: [{ id: createLineId(), ...catalogFields }],
        };
      }

      return {
        ...prev,
        services: [
          ...prev.services,
          { id: createLineId(), ...catalogFields },
        ],
      };
    });
  };

  const currentStack = (prev: DraftState) => stackLines(prev);

  const updateStack = (
    id: number,
    field: keyof ServiceItem,
    value: string | number | boolean
  ) => {
    setState((prev) => ({
      ...prev,
      stack: currentStack(prev).map((item) =>
        item.id === id ? { ...item, [field]: value } : item
      ),
    }));
  };

  const addStack = () => {
    setState((prev) => ({
      ...prev,
      stack: [
        ...currentStack(prev),
        {
          id: createLineId(),
          service: "",
          description: "",
          quantity: 1,
          unitPrice: 0,
        },
      ],
    }));
  };

  const removeStack = (id: number) => {
    setState((prev) => {
      const lines = currentStack(prev);
      return {
        ...prev,
        stack:
          lines.length > 1 ? lines.filter((item) => item.id !== id) : lines,
      };
    });
  };

  const applyCatalogToStack = (
    serviceId: number,
    catalog: CatalogLineItem
  ) => {
    setState((prev) => ({
      ...prev,
      stack: currentStack(prev).map((item) =>
        item.id === serviceId
          ? {
              ...item,
              service: catalog.service,
              description: catalog.description,
              quantity: catalog.quantity,
              unitPrice: catalog.unitPrice,
              recurring: catalog.recurring === true,
            }
          : item
      ),
    }));
  };

  const addStackFromCatalog = (catalog: CatalogLineItem) => {
    setState((prev) => {
      const lines = currentStack(prev);
      const catalogFields = {
        service: catalog.service,
        description: catalog.description,
        quantity: catalog.quantity,
        unitPrice: catalog.unitPrice,
        recurring: catalog.recurring === true,
      };
      const isBlankRow = (item: ServiceItem) =>
        !item.service.trim() &&
        !item.description.trim() &&
        item.unitPrice === 0;
      const first = lines[0];
      const shouldFillFirst =
        lines.length === 1 && first && isBlankRow(first);

      if (shouldFillFirst && first) {
        return {
          ...prev,
          stack: lines.map((item) =>
            item.id === first.id ? { ...item, ...catalogFields } : item
          ),
        };
      }

      return {
        ...prev,
        stack: [...lines, { id: createLineId(), ...catalogFields }],
      };
    });
  };

  const handleDocTypeChange = (next: DocType) => {
    setState((prev) => ({
      ...prev,
      docType: next,
      client: {
        ...prev.client,
        documentNumber: generateDocumentNumber(next),
      },
    }));
  };

  const goToDashboard = () => router.push("/admin");

  const leaveInvoicePage = () => {
    const path = adminReturnPath ?? getAdminReturnPath();
    clearOpenedSubmission();
    if (path) {
      clearAdminReturnPath();
      setAdminReturnPath(null);
      router.push(path);
      return;
    }
    if (typeof window !== "undefined" && window.history.length > 1) {
      router.back();
      return;
    }
    router.push("/admin");
  };

  const syncCurrentToDatabase = async (draftId: string | null) => {
    try {
      await syncToInternalDatabase({
        document: { ...state, draftId },
        source: "invoice-app",
        syncMode: "draft",
      });
    } catch {
      // silent — local draft still saved
    }
  };

  const handleSaveDraft = async () => {
    const id = saveDraftToLibrary(state, currentDraftId);
    setCurrentDraftId(id);
    await syncCurrentToDatabase(id);
    goToDashboard();
  };

  const handleDownloadPdf = async () => {
    setIsExporting(true);
    try {
      const filename = client.documentNumber || docType;
      await exportPdf("invoice-preview", filename, state);
      setToast({ message: "PDF downloaded to your device", type: "success" });
    } catch (error) {
      console.error("PDF export failed:", error);
      setToast({ message: "Failed to generate PDF", type: "error" });
    } finally {
      setIsExporting(false);
    }
  };

  useEffect(() => {
    fetch("/api/email/status", { cache: "no-store" })
      .then((response) => response.json())
      .then((data: { ready?: boolean }) => {
        setEmailReady(Boolean(data.ready));
      })
      .catch(() => {
        setEmailReady(false);
      });
  }, []);

  const handleSend = async () => {
    const recipient = client.email.trim();
    if (!recipient) {
      setToast({
        message: "Enter a client email address to send the invoice",
        type: "error",
      });
      return;
    }

    if (emailReady === false) {
      setToast({
        message:
          "Add SMTP_PASS (Google App Password) for overdriveteam.i7@gmail.com — see the setup banner below",
        type: "error",
      });
      return;
    }

    setIsSendingEmail(true);
    try {
      if (docType === "Quote") {
        const quoteOpportunity =
          window.sessionStorage.getItem("overdrive-quote-opportunity") || opportunityId;
        if (quoteOpportunity) {
          const stageResponse = await fetch(`/api/crm/opportunities/${quoteOpportunity}`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              action: "stage",
              stage: "quote_sent",
              reason: "Quote emailed to the client",
            }),
          });
          if (!stageResponse.ok) {
            const stageBody = (await stageResponse.json().catch(() => ({}))) as { error?: string };
            throw new Error(stageBody.error || "Acknowledge the stack before sending this quote.");
          }
        }
      }
      const result = await sendInvoiceEmail(state, recipient);
      if (docType === "Quote") {
        setToast({
          message: `Quote emailed to ${result.to} with PDF attached`,
          type: "success",
        });
      } else {
        setToast({
          message: result.paymentIncluded
            ? `Invoice emailed to ${result.to} with PDF attached and Stripe payment link`
            : `Invoice emailed to ${result.to} with PDF attached`,
          type: "success",
        });
      }
    } catch (error) {
      console.error("Email send failed:", error);
      setToast({
        message:
          error instanceof Error ? error.message : "Failed to send email",
        type: "error",
      });
    } finally {
      setIsSendingEmail(false);
    }
  };

  const handleGenerateInvoice = async () => {
    if (state.docType !== "Invoice") return;

    setIsGeneratingInvoice(true);
    try {
      const { draftId, savedToAdmin } = await finalizeCompletedInvoice(
        state,
        currentDraftId
      );
      setCurrentDraftId(draftId);

      if (savedToAdmin) {
        goToDashboard();
        return;
      }

      setToast({
        message: "Invoice saved locally — cloud sync failed",
        type: "error",
      });
    } catch {
      setToast({ message: "Failed to save invoice to dashboard", type: "error" });
    } finally {
      setIsGeneratingInvoice(false);
    }
  };

  const handleSendQuoteToClient = async () => {
    if (state.docType !== "Quote" || !linkedOpportunityId) return;
    const recipient = client.email.trim();
    if (!recipient) {
      setPortalSendNote("Enter a client email address before sending the quote.");
      return;
    }
    if (grandTotal <= 0) {
      setPortalSendNote("Add a price before sending the quote to the client.");
      return;
    }

    setIsSendingToPortal(true);
    setPortalSendNote("");
    try {
      const { draftId } = await finalizeCompletedQuote(state, currentDraftId);
      setCurrentDraftId(draftId);
      const expires = new Date();
      expires.setUTCDate(expires.getUTCDate() + 14);
      const quoteBody = {
        state,
        legacyRecordId: `quote-${draftId}`,
        depositType: "percent",
        depositPercent: 50,
        revisionAllowance: 3,
        expiresOn: expires.toISOString().slice(0, 10),
        scopeSummary: notes.trim() || client.projectName,
        scheduleNotes: "3–5 business days after the deposit is paid.",
        terms: "50% deposit to start. 50% before launch. Three revision rounds included.",
      };
      const postQuote = (id: string) =>
        fetch("/api/crm/quotes", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ ...quoteBody, opportunityId: id }),
        });
      const errorText = async (response: Response, fallback: string) => {
        const payload = (await response.json().catch(() => ({}))) as { error?: string };
        return payload.error || fallback;
      };

      let targetId = linkedOpportunityId;
      let versionResponse = await postQuote(targetId);
      if (!versionResponse.ok) {
        const message = await errorText(versionResponse, "The quote was not saved.");
        if (!/not found/i.test(message)) throw new Error(message);
        const createdResponse = await fetch("/api/crm/opportunities", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            displayName: client.clientName.trim() || recipient,
            title: client.projectName.trim() || "Project",
            email: recipient,
            phone: client.phone,
            companyName: client.companyName,
            source: "manual",
            serviceInterest: services.find((item) => item.service.trim())?.service ?? "",
          }),
        });
        if (!createdResponse.ok) {
          throw new Error(await errorText(createdResponse, "The job could not be opened."));
        }
        const created = (await createdResponse.json()) as { opportunityId?: string };
        if (!created.opportunityId) throw new Error("The job could not be opened.");
        targetId = created.opportunityId;
        opportunityRef.current = targetId;
        window.history.replaceState(null, "", `/invoice?opportunity=${targetId}`);
        versionResponse = await postQuote(targetId);
        if (!versionResponse.ok) {
          throw new Error(await errorText(versionResponse, "The quote was not saved."));
        }
      }

      const stageResponse = await fetch(`/api/crm/opportunities/${targetId}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "stage",
          stage: "quote_sent",
          reason: "Quote sent to the client portal",
        }),
      });
      if (!stageResponse.ok) {
        throw new Error(await errorText(stageResponse, "Acknowledge the stack before sending this quote."));
      }
      const sent = `Quote sent to ${recipient}. The price is on that client's portal.`;
      setPortalSendNote(sent);
      setToast({ message: sent, type: "success" });
    } catch (error) {
      const message = error instanceof Error ? error.message : "Could not send the quote.";
      setPortalSendNote(message);
      setToast({ message, type: "error" });
    } finally {
      setIsSendingToPortal(false);
    }
  };

  const handleSendToPipeline = async () => {
    const name = client.clientName.trim();
    const title = client.projectName.trim();
    if (!name || !title) {
      setToast({
        message: "Add a client name and project name before sending to the pipeline.",
        type: "error",
      });
      return;
    }

    setIsSendingToPipeline(true);
    try {
      const errorText = async (response: Response, fallback: string) => {
        const payload = (await response.json().catch(() => ({}))) as { error?: string };
        return payload.error || fallback;
      };
      let targetId = linkedOpportunityId;
      const listResponse = await fetch("/api/crm/opportunities", { cache: "no-store" });
      const list = (await listResponse.json().catch(() => ({}))) as {
        opportunities?: Array<{
          id: string;
          title?: string;
          stage?: string;
          archived_at?: string | null;
          clients?: { display_name?: string } | null;
        }>;
      };
      const opportunities = list.opportunities ?? [];
      if (!targetId) {
        const match = opportunities.find((item) => {
          if (item.archived_at) return false;
          const sameTitle = (item.title ?? "").trim().toLowerCase() === title.toLowerCase();
          const sameName = (item.clients?.display_name ?? "").trim().toLowerCase() === name.toLowerCase();
          return sameTitle && sameName;
        });
        targetId = match?.id ?? "";
      }
      if (!targetId) {
        const createdResponse = await fetch("/api/crm/opportunities", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            displayName: name,
            title,
            email: client.email.trim(),
            phone: client.phone,
            companyName: client.companyName,
            website: client.url,
            source: "manual",
            serviceInterest: services.find((item) => item.service.trim())?.service ?? "",
            description: notes.trim(),
            estimatedValue: grandTotal,
          }),
        });
        if (!createdResponse.ok) {
          throw new Error(await errorText(createdResponse, "The job could not be added to the pipeline."));
        }
        const created = (await createdResponse.json()) as { opportunityId?: string };
        if (!created.opportunityId) throw new Error("The job could not be added to the pipeline.");
        targetId = created.opportunityId;
        opportunityRef.current = targetId;
        window.sessionStorage.setItem("overdrive-quote-opportunity", targetId);
        window.history.replaceState(null, "", `/invoice?opportunity=${targetId}`);
      }

      const current = opportunities.find((item) => item.id === targetId)?.stage ?? "";
      if (current === "closed_won" || current === "closed_lost") {
        setToast({ message: "This job is already closed on the pipeline.", type: "success" });
        return;
      }
      if (current !== "new_lead") {
        const stageResponse = await fetch(`/api/crm/opportunities/${targetId}`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "stage",
            stage: "new_lead",
            reason: "Sent to leads from the quote editor",
          }),
        });
        if (!stageResponse.ok) {
          throw new Error(await errorText(stageResponse, "The job could not be moved to leads."));
        }
      }

      const quotesResponse = await fetch("/api/storage/bins/quotes", { cache: "no-store" });
      const quotesBody = (await quotesResponse.json().catch(() => ({}))) as {
        records?: Array<{ id: string; data?: Record<string, unknown> }>;
      };
      const docIds = new Set<string>();
      if (currentDraftId) docIds.add(currentDraftId);
      if (targetId) docIds.add(targetId);
      for (const record of quotesBody.records ?? []) {
        const data = record.data ?? {};
        const draftId = String(data.draftId ?? "");
        const linked = String(data.opportunityId ?? "");
        const number = String(data.documentNumber ?? "");
        const matches =
          linked === targetId ||
          (currentDraftId && (draftId === currentDraftId || record.id === `quote-${currentDraftId}`)) ||
          record.id === `quote-${targetId}` ||
          (client.documentNumber && number === client.documentNumber);
        if (!matches) continue;
        if (draftId) docIds.add(draftId);
        if (record.id.startsWith("quote-")) docIds.add(record.id.slice("quote-".length));
      }
      const staleDocIds = [...docIds].filter((id) => id !== targetId);
      opportunityRef.current = targetId;
      window.sessionStorage.setItem("overdrive-quote-opportunity", targetId);

      const finalizeForPipeline =
        state.docType === "Quote" ? finalizeCompletedQuote : finalizeCompletedInvoice;
      const { draftId: savedId, savedToAdmin } = await finalizeForPipeline(state, targetId);
      if (!savedToAdmin) {
        throw new Error("Could not save this document before sending to the pipeline.");
      }
      setCurrentDraftId(savedId);

      await linkDocumentToOpportunity(savedId, targetId);
      await syncJobFromDocument(targetId);

      if (state.docType === "Quote") {
        const versionResponse = await fetch("/api/crm/quotes", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            opportunityId: targetId,
            state,
            legacyRecordId: `quote-${savedId}`,
          }),
        });
        if (!versionResponse.ok) {
          throw new Error(
            await errorText(versionResponse, "Job sent, but the CRM quote snapshot failed.")
          );
        }
      }

      await Promise.all(
        staleDocIds
          .filter((id) => id !== savedId)
          .map((id) =>
            fetch(`/api/storage/documents/${encodeURIComponent(id)}`, {
              method: "DELETE",
            })
          )
      );

      setToast({
        message: "Sent to leads on the pipeline.",
        type: "success",
      });
      leaveInvoicePage();
    } catch (error) {
      setToast({
        message: error instanceof Error ? error.message : "Could not send this job to the pipeline.",
        type: "error",
      });
    } finally {
      setIsSendingToPipeline(false);
    }
  };

  const handleSaveToQuotes = async () => {
    if (state.docType !== "Quote") return;

    setIsSavingQuote(true);
    try {
      const { draftId, savedToAdmin } = await finalizeCompletedQuote(
        state,
        currentDraftId
      );
      setCurrentDraftId(draftId);

      if (savedToAdmin && opportunityId) {
        const versionResponse = await fetch("/api/crm/quotes", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            opportunityId,
            state,
            legacyRecordId: `quote-${draftId}`,
          }),
        });
        if (!versionResponse.ok) {
          const payload = await versionResponse.json().catch(() => ({}));
          setToast({
            message: payload.error || "Quote saved, but the CRM version was not created.",
            type: "error",
          });
          return;
        }
      }

      if (savedToAdmin) {
        leaveInvoicePage();
        return;
      }

      setToast({
        message: "Quote saved locally — cloud sync failed",
        type: "error",
      });
    } catch {
      setToast({ message: "Failed to save quote to dashboard", type: "error" });
    } finally {
      setIsSavingQuote(false);
    }
  };

  const syncJobFromDocument = async (opportunityIdForJob: string) => {
    const primaryService =
      services.find((item) => item.service.trim())?.service ?? "";
    const website = client.url.trim();
    const normalizedWebsite =
      website && !/^https?:\/\//i.test(website) ? `https://${website}` : website;
    const response = await fetch(
      `/api/crm/opportunities/${encodeURIComponent(opportunityIdForJob)}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "update",
          name: client.clientName.trim(),
          company: client.companyName,
          title: client.projectName.trim(),
          service: primaryService,
          budget: String(grandTotal),
          timeline: "",
          contact: notes.trim().slice(0, 200),
          email: client.email.trim(),
          phone: client.phone,
          website: normalizedWebsite,
          estimatedValueCents: dollarsToCents(grandTotal),
        }),
      }
    );
    if (!response.ok) {
      const payload = (await response.json().catch(() => ({}))) as {
        error?: string;
      };
      throw new Error(payload.error || "The job could not be updated.");
    }
  };

  const linkDocumentToOpportunity = async (
    draftId: string,
    opportunityIdOverride?: string
  ) => {
    const opportunityIdForJob =
      opportunityIdOverride ?? linkedOpportunityId ?? opportunityId;
    if (!opportunityIdForJob) return;
    const recordId =
      state.docType === "Quote" ? `quote-${draftId}` : `doc-${draftId}`;
    await upsertStorageRecord({
      id: recordId,
      binId: state.docType === "Quote" ? "quotes" : "documents",
      source: "invoice-app",
      data: {
        draftId,
        docType: state.docType,
        projectName: client.projectName,
        documentNumber: client.documentNumber,
        opportunityId: opportunityIdForJob,
        state,
      },
    });
    notifyStorageChanged();
  };

  const handleUpdateJobDocument = async () => {
    const opportunityIdForJob = linkedOpportunityId || opportunityId;
    if (!opportunityIdForJob) return;

    setIsUpdatingJob(true);
    try {
      const draftId = currentDraftId ?? opportunityIdForJob;
      const finalize =
        state.docType === "Quote" ? finalizeCompletedQuote : finalizeCompletedInvoice;
      const { draftId: savedId, savedToAdmin } = await finalize(state, draftId);
      setCurrentDraftId(savedId);

      if (!savedToAdmin) {
        setToast({
          message: "Saved locally — cloud sync failed",
          type: "error",
        });
        return;
      }

      await linkDocumentToOpportunity(savedId);
      await syncJobFromDocument(opportunityIdForJob);

      if (state.docType === "Quote") {
        const versionResponse = await fetch("/api/crm/quotes", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            opportunityId: opportunityIdForJob,
            state,
            legacyRecordId: `quote-${savedId}`,
          }),
        });
        if (!versionResponse.ok) {
          const payload = (await versionResponse.json().catch(() => ({}))) as {
            error?: string;
          };
          setToast({
            message:
              payload.error ||
              "Document saved, but the CRM quote version was not updated.",
            type: "error",
          });
          return;
        }
      }

      setToast({
        message: "Job updated with your changes.",
        type: "success",
      });
      leaveInvoicePage();
    } catch (error) {
      setToast({
        message:
          error instanceof Error ? error.message : "Could not update this job.",
        type: "error",
      });
    } finally {
      setIsUpdatingJob(false);
    }
  };

  const handleConvertToInvoice = async () => {
    setIsConverting(true);
    try {
      const invoiceState: DraftState = {
        ...state,
        docType: "Invoice",
        client: {
          ...state.client,
          documentNumber: generateDocumentNumber("Invoice"),
        },
      };

      const { draftId, savedToAdmin } = await finalizeCompletedInvoice(
        invoiceState,
        currentDraftId
      );

      if (!savedToAdmin) {
        setToast({
          message: "Invoice saved locally — cloud sync failed",
          type: "error",
        });
        return;
      }

      leaveInvoicePage();
    } catch {
      setToast({ message: "Failed to convert invoice", type: "error" });
    } finally {
      setIsConverting(false);
    }
  };

  const handleClearForm = () => {
    setState(createDefaultState(docType));
    setCurrentDraftId(null);
    setToast({ message: "Form cleared", type: "success" });
  };

  const handleExitSave = async () => {
    const id = saveDraftToLibrary(state, currentDraftId);
    await syncCurrentToDatabase(id);
    setShowExitPrompt(false);
    goToDashboard();
  };

  const handleExitDiscard = () => {
    setShowExitPrompt(false);
    router.push("/");
  };

  return (
    <main className="min-h-screen">
      {/* App navigation — not included in PDF */}
      <nav className="app-nav">
        <div className="app-nav-inner">
          <button
            type="button"
            onClick={() => setShowExitPrompt(true)}
            className="cursor-pointer rounded-md transition opacity-90 hover:opacity-100 focus:outline-none focus:ring-2 focus:ring-blue-500/30"
            aria-label="Back to home"
          >
            <Image
              src="/overdrive-logo.png"
              alt="Over Drive"
              width={800}
              height={289}
              priority
              className="h-16 w-auto md:h-20"
            />
          </button>

          <div className="flex items-center gap-2">
            <div className="segmented">
              {(["Quote", "Invoice"] as DocType[]).map((type) => (
                <button
                  key={type}
                  type="button"
                  onClick={() => handleDocTypeChange(type)}
                  className={`segmented-btn ${docType === type ? "segmented-btn-active" : ""}`}
                >
                  {type}
                </button>
              ))}
            </div>
            {adminReturnPath ? (
              <button
                type="button"
                onClick={leaveInvoicePage}
                className="btn-outline inline-flex items-center gap-1 text-xs"
              >
                ← Back
              </button>
            ) : (
              <Link href="/admin" className="btn-outline text-xs">
                Dashboard
              </Link>
            )}
          </div>
        </div>
      </nav>

      <div className="app-body">
        {/* Invoice document — exported to PDF */}
        <article id="invoice-preview" className="paper paper-letter">
          <div className="paper-inner">
            <div className="paper-flow">
            <InvoicePaperHeader
              docType={docType}
              projectName={client.projectName}
            />

            <div className="paper-divider" />

            {/* Client + meta */}
            <div className="invoice-meta-grid">
              <div className="invoice-meta-card">
                <p className="invoice-meta-card-title">Bill To</p>
                <div className="space-y-1.5">
                  <Field label="Name" compact>
                    <ClientNameAutocomplete
                      clients={catalogClients}
                      value={client.clientName}
                      onChange={(value) => updateClient("clientName", value)}
                      onSelect={applyCatalogClient}
                      compact
                    />
                  </Field>
                  <Field label="Company" compact>
                    <input
                      className="field field-compact"
                      placeholder="Company name"
                      value={client.companyName}
                      onChange={(e) =>
                        updateClient("companyName", e.target.value)
                      }
                    />
                  </Field>
                  <Field label="Email" compact>
                    <input
                      className="field field-compact"
                      type="email"
                      placeholder="email@company.com"
                      value={client.email}
                      onChange={(e) => updateClient("email", e.target.value)}
                    />
                  </Field>
                  <Field label="Phone" compact>
                    <input
                      className="field field-compact"
                      type="tel"
                      inputMode="tel"
                      placeholder="(555) 123-4567"
                      value={formatPhoneNumber(client.phone ?? "")}
                      onChange={(e) =>
                        updateClient("phone", formatPhoneNumber(e.target.value))
                      }
                    />
                  </Field>
                  <Field label="Website" compact>
                    <input
                      className="field field-compact"
                      type="url"
                      placeholder="https://example.com"
                      value={client.url ?? ""}
                      onChange={(e) => updateClient("url", e.target.value)}
                    />
                  </Field>
                </div>
              </div>

              <div className="invoice-meta-aside">
              <div className="invoice-meta-card">
                <p className="invoice-meta-card-title">Address</p>
                <ClientAddressFields
                  values={client}
                  onChange={updateClient}
                  idPrefix="invoice-address"
                  compact
                />
              </div>

              <div className="invoice-meta-card">
                <p className="invoice-meta-card-title">Project Details</p>
                <div className="space-y-1.5">
                  <div className="grid grid-cols-2 gap-1.5">
                    <Field label="Project" compact>
                      <input
                        className="field field-compact"
                        placeholder="Project name"
                        value={client.projectName}
                        onChange={(e) =>
                          updateClient("projectName", e.target.value)
                        }
                      />
                    </Field>
                    <Field label={`${docType} #`} compact>
                      <input
                        className="field field-compact"
                        placeholder="INV-000001"
                        value={client.documentNumber}
                        onChange={(e) =>
                          updateClient("documentNumber", e.target.value)
                        }
                      />
                    </Field>
                  </div>
                  <div className="grid grid-cols-2 gap-1.5">
                    <Field label="Issue Date" compact>
                      <input
                        className="field field-compact"
                        type="date"
                        value={client.issueDate}
                        onChange={(e) =>
                          updateClient("issueDate", e.target.value)
                        }
                      />
                    </Field>
                    <Field label="Due Date" compact>
                      <input
                        className="field field-compact"
                        type="date"
                        value={client.dueDate}
                        onChange={(e) => updateClient("dueDate", e.target.value)}
                      />
                    </Field>
                  </div>
                  <div className="grid gap-1.5 sm:grid-cols-2">
                    <div className="block min-w-0">
                      <span className="doc-label text-[9px]">Tax Rate</span>
                      <TaxRatePills
                        value={normalizeTaxRate(taxRate)}
                        onChange={(rate) =>
                          setState((prev) => ({ ...prev, taxRate: rate }))
                        }
                      />
                    </div>
                    <div className="block min-w-0">
                      <span className="doc-label text-[9px]">Client discount</span>
                      <ClientDiscountField
                        value={displayDiscountPercent}
                        onChange={(pct) =>
                          setState((prev) => ({
                            ...prev,
                            discountPercent: normalizeDiscountPercent(pct),
                          }))
                        }
                      />
                    </div>
                  </div>
                </div>
              </div>
              </div>
            </div>

            <div className="paper-divider" />
            </div>

            <QuoteLines
              section="lines"
              title="Line Items"
              addLabel="+ Add line item"
              items={services}
              catalogItems={catalogItems}
              catalogLoading={catalogLoading}
              onAdd={addService}
              onRemove={removeService}
              onUpdate={updateService}
              onApplyCatalog={applyCatalogToService}
              onAddFromCatalog={addServiceFromCatalog}
              groups={catalogGroups}
              onApplyGroup={applyQuoteGroup}
            />

            <QuoteLines
              section="stack"
              title="Stack"
              addLabel="+ Add stack item"
              items={stack}
              catalogItems={stackCatalogItems}
              catalogLoading={catalogLoading}
              pickerLabel="Pick a stack item"
              className="mt-1.5"
              onAdd={addStack}
              onRemove={removeStack}
              onUpdate={updateStack}
              onApplyCatalog={applyCatalogToStack}
              onAddFromCatalog={addStackFromCatalog}
            />

            <div className="paper-flow">
            <div className="paper-divider" />

            <div data-system-section>
              <div className="mb-2 flex items-center justify-between gap-3" data-line-head>
                <p className="doc-heading section-accent-title">Systems | Applications</p>
                <div className="flex items-center gap-2 no-print">
                  <CatalogSystemPicker
                    items={catalogSystems}
                    loading={catalogLoading}
                    onSelect={addSystemFromCatalog}
                  />
                  <button type="button" onClick={addSystem} className="btn-add">
                    + Add system
                  </button>
                </div>
              </div>
              <div className="hidden md:block">
                <table className="line-items">
                  <thead>
                    <tr>
                      <th className="w-[28%]">System</th>
                      <th className="w-[32%]">Description</th>
                      <th className="w-[12%]">Hours</th>
                      <th className="w-[14%]">Rate</th>
                      <th className="w-[14%] text-right">Amount</th>
                      <th className="w-[4%]" />
                    </tr>
                  </thead>
                  <tbody>
                    {systems.map((line) => (
                      <tr key={line.id}>
                        <td>
                          <input
                            className="field-table"
                            placeholder="System"
                            value={line.title}
                            onChange={(event) => updateSystem(line.id, "title", event.target.value)}
                          />
                        </td>
                        <td>
                          <input
                            className="field-table"
                            placeholder="Description"
                            value={line.description}
                            onChange={(event) =>
                              updateSystem(line.id, "description", event.target.value)
                            }
                          />
                        </td>
                        <td>
                          <input
                            className="field-table text-center"
                            type="number"
                            min={0}
                            step={1}
                            aria-label="Hours"
                            value={line.hours || ""}
                            onChange={(event) =>
                              updateSystem(line.id, "hours", Number(event.target.value))
                            }
                          />
                        </td>
                        <td>
                          <CurrencyInput
                            variant="table"
                            value={line.rate}
                            onChange={(value) => updateSystem(line.id, "rate", value)}
                          />
                        </td>
                        <td className="text-right font-medium tabular-nums text-zinc-900">
                          {money(line.hours * line.rate)}
                        </td>
                        <td>
                          <button
                            type="button"
                            className="btn-ghost no-print"
                            aria-label={`Remove ${line.title || "system"}`}
                            onClick={() => removeSystem(line.id)}
                          >
                            ✕
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="space-y-2 md:hidden">
                {systems.map((line) => (
                  <div key={line.id} className="rounded-md border border-zinc-200 bg-white p-2">
                    <input
                      className="field"
                      placeholder="System"
                      value={line.title}
                      onChange={(event) => updateSystem(line.id, "title", event.target.value)}
                    />
                    <input
                      className="field mt-1.5"
                      placeholder="Description"
                      value={line.description}
                      onChange={(event) => updateSystem(line.id, "description", event.target.value)}
                    />
                    <div className="mt-1.5 grid grid-cols-2 gap-2">
                      <input
                        className="field"
                        type="number"
                        min={0}
                        step={1}
                        aria-label="Hours"
                        placeholder="Hours"
                        value={line.hours || ""}
                        onChange={(event) =>
                          updateSystem(line.id, "hours", Number(event.target.value))
                        }
                      />
                      <CurrencyInput
                        value={line.rate}
                        onChange={(value) => updateSystem(line.id, "rate", value)}
                      />
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {/* Labor + Totals */}
            <div className="mt-2 grid gap-2 lg:grid-cols-2">
              <div className="info-card">
                <p className="info-card-heading section-accent-title">Labor Total</p>
                <div className="labor-total flex items-center justify-between rounded-md border border-zinc-200 bg-white px-3 py-1.5">
                  <div>
                    <p className="text-[11px] font-medium uppercase tracking-wide text-zinc-400">
                      {systems.length === 1 ? "1 system" : `${systems.length} systems`}
                    </p>
                    <p className="mt-0.5 text-xs text-zinc-500">
                      {laborHours || 0} hrs × {money(laborRate)}
                    </p>
                  </div>
                  <span className="text-base font-semibold tabular-nums text-zinc-900">
                    {money(laborTotal)}
                  </span>
                </div>
              </div>

              <div className="info-card">
                <p className="info-card-heading section-accent-title">Summary</p>
                <div className="totals-panel">
                  <SummaryRow
                    label="Services"
                    value={money(serviceSubtotal)}
                  />
                  <SummaryRow label="Stack" value={money(stackSubtotal)} />
                  {stackHasRecurring(state) && (
                    <SummaryRow
                      label="Recurring charges"
                      value={money(recurringTotal)}
                    />
                  )}
                  <SummaryRow label="Labor" value={money(laborTotal)} />
                  <SummaryRow label="Subtotal" value={money(subtotal)} />
                  {discountAmount > 0 && (
                    <SummaryRow
                      label={`Discount (${displayDiscountPercent}%)`}
                      value={`−${money(discountAmount)}`}
                    />
                  )}
                  <SummaryRow label="Tax" value={money(taxAmount)} />
                  <SummaryRow label="Total" value={money(grandTotal)} />
                  {docType === "Invoice" && (
                    <>
                      <div className="flex items-center justify-between gap-4 pt-1">
                        <span className="text-[13px] text-zinc-500">Deposit</span>
                        <CurrencyInput
                          value={deposit ?? 0}
                          onChange={(v) =>
                            setState((prev) => ({ ...prev, deposit: v }))
                          }
                          className="w-36"
                        />
                      </div>
                      {(deposit ?? 0) > 0 && (
                        <SummaryRow
                          label="Less Deposit"
                          value={`−${money(deposit ?? 0)}`}
                        />
                      )}
                    </>
                  )}
                  <div className="totals-grand">
                    <span className="text-sm font-semibold text-zinc-900">
                      {docType === "Invoice" ? "Total Due" : "Total"}
                    </span>
                    <span className="text-2xl font-bold tabular-nums text-zinc-900">
                      {money(displayTotal)}
                    </span>
                  </div>
                </div>
              </div>
            </div>

            <div className="paper-divider" />

            {/* Notes */}
            <div>
              <p className="doc-heading section-accent-title mb-1.5">Notes & Terms</p>
              <textarea
                className="field min-h-[32px] resize-y"
                placeholder="Payment terms, scope notes, delivery timeline…"
                value={notes}
                onChange={(e) =>
                  setState((prev) => ({ ...prev, notes: e.target.value }))
                }
              />
            </div>

            <InvoicePaperFooter />
            </div>
          </div>
        </article>

        {emailReady === false && (
          <div className="mx-auto mt-4 max-w-[816px]">
            <EmailSetupNotice />
          </div>
        )}

        {/* Actions — outside PDF */}
        <div className="action-bar">
          <button type="button" onClick={handleClearForm} className="btn-outline">
            Clear
          </button>
          <button type="button" onClick={handleSaveDraft} className="btn-outline">
            Save Draft
          </button>
          <button
            type="button"
            onClick={handleDownloadPdf}
            disabled={isExporting}
            className="btn-outline"
          >
            {isExporting ? "Generating…" : "Download PDF"}
          </button>
          <button
            type="button"
            onClick={handleSend}
            disabled={isSendingEmail}
            className="btn-outline"
          >
            {isSendingEmail ? "Sending…" : "Email"}
          </button>
          {isJobDocumentEdit ? (
            <button
              type="button"
              onClick={() => void handleUpdateJobDocument()}
              disabled={isUpdatingJob}
              className="btn"
            >
              {isUpdatingJob ? "Updating…" : "Update"}
            </button>
          ) : null}
          {docType === "Quote" && !isJobDocumentEdit ? (
            <button
              type="button"
              onClick={handleSaveToQuotes}
              disabled={isSavingQuote}
              className="btn"
            >
              {isSavingQuote ? "Saving…" : "Save to Quotes"}
            </button>
          ) : null}
          {docType === "Invoice" && !isJobDocumentEdit ? (
            <button
              type="button"
              onClick={handleGenerateInvoice}
              disabled={isGeneratingInvoice}
              className="btn"
            >
              {isGeneratingInvoice ? "Saving…" : "Generate Invoice"}
            </button>
          ) : null}
          {docType === "Quote" && (
            <button
              type="button"
              onClick={handleConvertToInvoice}
              disabled={isConverting}
              className="btn"
            >
              {isConverting ? "Converting…" : "Convert to Invoice"}
            </button>
          )}
          {docType === "Quote" && (
            <button
              type="button"
              onClick={() => void handleSendToPipeline()}
              disabled={isSendingToPipeline}
              className="btn"
            >
              {isSendingToPipeline ? "Sending…" : "Send to pipeline"}
            </button>
          )}
          {docType === "Quote" && linkedOpportunityId ? (
            <button
              type="button"
              onClick={handleSendQuoteToClient}
              disabled={isSendingToPortal}
              className="btn"
            >
              {isSendingToPortal ? "Sending…" : "Send quote to client"}
            </button>
          ) : null}
          {portalSendNote ? (
            <p className="basis-full text-center text-xs text-zinc-600" role="status">
              {portalSendNote}
            </p>
          ) : null}
        </div>
      </div>

      {showExitPrompt && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="exit-dialog-title"
            className="w-full max-w-sm rounded-xl border border-zinc-200 bg-white p-6 shadow-xl"
          >
            <h2
              id="exit-dialog-title"
              className="text-base font-semibold text-zinc-900"
            >
              Save before leaving?
            </h2>
            <p className="mt-2 text-sm leading-relaxed text-zinc-500">
              Would you like to save your current {docType.toLowerCase()} to
              drafts before returning home?
            </p>
            <div className="mt-6 flex flex-col gap-2 sm:flex-row sm:justify-end">
              <button
                type="button"
                onClick={() => setShowExitPrompt(false)}
                className="btn-outline order-3 sm:order-1"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleExitDiscard}
                className="btn-outline order-2"
              >
                Don&apos;t Save
              </button>
              <button
                type="button"
                onClick={handleExitSave}
                className="btn order-1 sm:order-3"
              >
                Save Draft
              </button>
            </div>
          </div>
        </div>
      )}

      {toast && (
        <div
          className={`fixed bottom-6 right-6 z-50 rounded-md px-4 py-2.5 text-[13px] font-medium shadow-lg ${
            toast.type === "success"
              ? "bg-zinc-900 text-white"
              : "bg-red-600 text-white"
          }`}
        >
          {toast.message}
        </div>
      )}
    </main>
  );
}

function Field({
  label,
  children,
  className,
  compact = false,
}: {
  label: string;
  children: React.ReactNode;
  className?: string;
  compact?: boolean;
}) {
  return (
    <label className={`block min-w-0 ${className ?? ""}`}>
      <span className={compact ? "doc-label text-[9px]" : "doc-label"}>
        {label}
      </span>
      {children}
    </label>
  );
}

const TAX_RATE_OPTIONS: TaxRatePercent[] = [0, 7, 8.75, 9];

const CLIENT_DISCOUNT_OPTIONS = [0, 5, 10, 15, 20] as const;

function ClientDiscountField({
  value,
  onChange,
}: {
  value: number;
  onChange: (percent: number) => void;
}) {
  const normalized = normalizeDiscountPercent(value);
  return (
    <div className="space-y-1">
      <div
        className="tax-rate-pills flex-wrap"
        role="radiogroup"
        aria-label="Client discount percent"
      >
        {CLIENT_DISCOUNT_OPTIONS.map((pct) => (
          <button
            key={pct}
            type="button"
            role="radio"
            aria-checked={normalized === pct}
            className={`tax-rate-pill ${normalized === pct ? "tax-rate-pill-active" : ""}`}
            onClick={() => onChange(pct)}
          >
            {pct === 0 ? "None" : `${pct}%`}
          </button>
        ))}
      </div>
      <div className="flex items-center gap-1">
        <input
          type="number"
          min={0}
          max={100}
          step={0.5}
          className="field field-compact w-[4.5rem] tabular-nums"
          aria-label="Custom discount percent"
          value={normalized}
          onChange={(e) =>
            onChange(normalizeDiscountPercent(Number(e.target.value)))
          }
        />
        <span className="text-[11px] text-zinc-500">%</span>
      </div>
    </div>
  );
}

function TaxRatePills({
  value,
  onChange,
}: {
  value: TaxRatePercent;
  onChange: (rate: TaxRatePercent) => void;
}) {
  return (
    <div className="tax-rate-pills" role="radiogroup" aria-label="Tax rate">
      {TAX_RATE_OPTIONS.map((rate) => (
        <button
          key={rate}
          type="button"
          role="radio"
          aria-checked={value === rate}
          className={`tax-rate-pill ${value === rate ? "tax-rate-pill-active" : ""}`}
          onClick={() => onChange(rate)}
        >
          {rate === 0 ? "None" : `${rate}%`}
        </button>
      ))}
    </div>
  );
}

function CurrencyInput({
  value,
  onChange,
  className,
  variant = "field",
}: {
  value: number;
  onChange: (value: number) => void;
  className?: string;
  variant?: "field" | "table";
}) {
  const [focused, setFocused] = useState(false);
  const [display, setDisplay] = useState("");

  const handleFocus = () => {
    setFocused(true);
    setDisplay(value ? String(value) : "");
  };

  const handleBlur = () => {
    setFocused(false);
    const parsed = parseCurrencyInput(display);
    onChange(parsed);
  };

  const handleChange = (raw: string) => {
    setDisplay(raw);
    onChange(parseCurrencyInput(raw));
  };

  return (
    <div
      className={`${variant === "table" ? "currency-wrap-table" : "currency-wrap"} ${className ?? ""}`}
    >
      <span className="currency-symbol">$</span>
      <input
        className="currency-field"
        inputMode="decimal"
        placeholder="0.00"
        value={focused ? display : value ? formatMoneyInput(value) : ""}
        onFocus={handleFocus}
        onBlur={handleBlur}
        onChange={(e) => handleChange(e.target.value)}
      />
    </div>
  );
}

function SummaryRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="totals-row">
      <span className="totals-row-label">{label}</span>
      <span className="totals-row-value">{value}</span>
    </div>
  );
}

function QuoteLines({
  title,
  addLabel,
  items,
  catalogItems,
  catalogLoading,
  pickerLabel = "Pick a Service",
  className,
  section,
  onAdd,
  onRemove,
  onUpdate,
  onApplyCatalog,
  onAddFromCatalog,
  groups = [],
  onApplyGroup,
}: {
  title: string;
  addLabel: string;
  items: ServiceItem[];
  catalogItems: CatalogLineItem[];
  catalogLoading: boolean;
  pickerLabel?: string;
  className?: string;
  section: "lines" | "stack";
  onAdd: () => void;
  onRemove: (id: number) => void;
  onUpdate: (id: number, field: keyof ServiceItem, value: string | number | boolean) => void;
  onApplyCatalog: (id: number, catalog: CatalogLineItem) => void;
  onAddFromCatalog: (catalog: CatalogLineItem) => void;
  groups?: CatalogGroup[];
  onApplyGroup?: (group: CatalogGroup) => void;
}) {
  const isStack = section === "stack";
  const [groupsOpen, setGroupsOpen] = useState(false);

  return (
    <div
      className={className}
      {...(section === "lines"
        ? { "data-line-section": "" }
        : { "data-stack-section": "" })}
    >
      <div className="mb-2 flex items-center justify-between gap-3" data-line-head>
        <p className="doc-heading section-accent-title">{title}</p>
        <div className="flex items-center gap-2 no-print">
          {onApplyGroup && (
            <div className="relative">
              <button
                type="button"
                className="btn-add"
                aria-expanded={groupsOpen}
                onClick={() => setGroupsOpen((open) => !open)}
              >
                Group
              </button>
              {groupsOpen && (
                <ul className="absolute right-0 z-30 mt-1 w-64 overflow-hidden rounded-md border border-zinc-200 bg-white shadow-lg">
                  {groups.length === 0 ? (
                    <li className="px-3 py-2 text-sm text-zinc-500">No saved groups</li>
                  ) : (
                    groups.map((group) => (
                      <li key={group.id}>
                        <button
                          type="button"
                          className="flex w-full items-center justify-between gap-3 px-3 py-2 text-left text-sm hover:bg-zinc-50"
                          onClick={() => {
                            onApplyGroup(group);
                            setGroupsOpen(false);
                          }}
                        >
                          <span className="min-w-0">
                            <span className="block truncate font-medium text-zinc-900">
                              {group.name}
                            </span>
                            <span className="block truncate text-xs text-zinc-500">
                              {group.items.length} preset {group.items.length === 1 ? "price" : "prices"}
                            </span>
                          </span>
                          <span className="shrink-0 font-semibold tabular-nums text-zinc-900">
                            {money(catalogGroupTotal(group))}
                          </span>
                        </button>
                      </li>
                    ))
                  )}
                </ul>
              )}
            </div>
          )}
          <CatalogLineItemPicker
            items={catalogItems}
            loading={catalogLoading}
            label={pickerLabel}
            onSelect={onAddFromCatalog}
          />
          <button type="button" onClick={onAdd} className="btn-add">
            {addLabel}
          </button>
        </div>
      </div>

      <div className="hidden md:block">
        <table className="line-items">
          <thead>
            <tr>
              <th className="w-[22%]">Item</th>
              <th className={isStack ? "w-[28%]" : "w-[34%]"}>Description</th>
              <th className={isStack ? "w-[16%]" : "w-[10%]"}>
                {isStack ? "Recurring" : "Qty"}
              </th>
              <th className="w-[16%]">Rate</th>
              <th className="w-[14%] text-right">Amount</th>
              <th className="w-[4%]" />
            </tr>
          </thead>
          <tbody>
            {items.map((item) => (
              <tr key={item.id}>
                <td>
                  <div className="flex items-center gap-1.5">
                    <CatalogLineItemPicker
                      variant="table"
                      items={catalogItems}
                      loading={catalogLoading}
                      label={pickerLabel}
                      onSelect={(catalog) => onApplyCatalog(item.id, catalog)}
                    />
                    <input
                      className="field-table min-w-0 flex-1"
                      placeholder="Service"
                      value={item.service}
                      onChange={(e) =>
                        onUpdate(item.id, "service", e.target.value)
                      }
                    />
                  </div>
                </td>
                <td>
                  <input
                    className="field-table"
                    placeholder="Description"
                    value={item.description}
                    onChange={(e) =>
                      onUpdate(item.id, "description", e.target.value)
                    }
                  />
                </td>
                <td>
                  {isStack ? (
                    <select
                      className="field-table"
                      aria-label="Recurring"
                      value={item.recurring ? "yes" : "no"}
                      onChange={(e) =>
                        onUpdate(item.id, "recurring", e.target.value === "yes")
                      }
                    >
                      <option value="yes">Yes</option>
                      <option value="no">No</option>
                    </select>
                  ) : (
                    <input
                      className="field-table w-16"
                      type="number"
                      min={0}
                      value={item.quantity || ""}
                      onChange={(e) =>
                        onUpdate(item.id, "quantity", Number(e.target.value))
                      }
                    />
                  )}
                </td>
                <td>
                  <CurrencyInput
                    variant="table"
                    value={item.unitPrice}
                    onChange={(v) => onUpdate(item.id, "unitPrice", v)}
                  />
                </td>
                <td className="text-right">
                  <span className="font-medium tabular-nums text-zinc-800">
                    {money(item.quantity * item.unitPrice)}
                  </span>
                </td>
                <td className="text-right">
                  <button
                    type="button"
                    onClick={() => onRemove(item.id)}
                    className="btn-ghost no-print"
                  >
                    ✕
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="space-y-0 overflow-hidden rounded-lg border border-zinc-200 md:hidden">
        {items.map((item, index) => (
          <div
            key={item.id}
            data-line-card=""
            className={`space-y-3 border-b border-zinc-100 p-4 last:border-b-0 ${
              index % 2 === 0 ? "bg-white" : "bg-zinc-50"
            }`}
          >
            <Field label="Item">
              <div className="flex items-center gap-2">
                <CatalogLineItemPicker
                  items={catalogItems}
                  loading={catalogLoading}
                  label={pickerLabel}
                  onSelect={(catalog) => onApplyCatalog(item.id, catalog)}
                />
                <input
                  className="field min-w-0 flex-1"
                  value={item.service}
                  onChange={(e) =>
                    onUpdate(item.id, "service", e.target.value)
                  }
                />
              </div>
            </Field>
            <Field label="Description">
              <input
                className="field"
                value={item.description}
                onChange={(e) =>
                  onUpdate(item.id, "description", e.target.value)
                }
              />
            </Field>
            <div className="grid grid-cols-2 gap-3">
              {isStack ? (
                <Field label="Recurring">
                  <select
                    className="field"
                    aria-label="Recurring"
                    value={item.recurring ? "yes" : "no"}
                    onChange={(e) =>
                      onUpdate(item.id, "recurring", e.target.value === "yes")
                    }
                  >
                    <option value="yes">Yes</option>
                    <option value="no">No</option>
                  </select>
                </Field>
              ) : (
                <Field label="Qty">
                  <input
                    className="field"
                    type="number"
                    min={0}
                    value={item.quantity || ""}
                    onChange={(e) =>
                      onUpdate(item.id, "quantity", Number(e.target.value))
                    }
                  />
                </Field>
              )}
              <Field label="Rate">
                <CurrencyInput
                  value={item.unitPrice}
                  onChange={(v) => onUpdate(item.id, "unitPrice", v)}
                />
              </Field>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-[13px] font-medium tabular-nums text-zinc-800">
                {money(item.quantity * item.unitPrice)}
              </span>
              <button
                type="button"
                onClick={() => onRemove(item.id)}
                className="btn-ghost"
              >
                Remove
              </button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
