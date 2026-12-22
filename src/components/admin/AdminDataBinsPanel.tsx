"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import AdminClientOnboardModal from "@/components/admin/AdminClientOnboardModal";
import AdminClientsPanel from "@/components/admin/AdminClientsPanel";
import AdminDashboardPanel from "@/components/admin/AdminDashboardPanel";
import AdminDocumentDetailModal from "@/components/admin/AdminDocumentDetailModal";
import AdminIntegrationsPanel, {
  type AdminIntegrationsInfo,
} from "@/components/admin/AdminIntegrationsPanel";
import AdminLineItemsPanel from "@/components/admin/AdminLineItemsPanel";
import AdminSystemsApplicationsPanel from "@/components/admin/AdminSystemsApplicationsPanel";
import AdminHeader from "@/components/admin/AdminHeader";
import AdminIcon from "@/components/admin/AdminIcons";
import AdminSidebar from "@/components/admin/AdminSidebar";
import AdminCrmPanel from "@/components/admin/AdminCrmPanel";
import { OPEN_PROJECT_ARCHIVE_EVENT } from "@/lib/crm/project-worklist";
import StorageCloudPage from "@/components/storage/StorageCloudPage";
import AdminTeamPanel from "@/components/admin/AdminTeamPanel";
import AdminSitesPanel from "@/components/admin/AdminSitesPanel";
import AdminLiveProjectsPanel from "@/components/admin/live-projects/AdminLiveProjectsPanel";
import {
  adminReturnHref,
  adminReturnLabel,
  adminViewPath,
  CRM_NAV,
  isCrmView,
  isDataBinView,
  isDocumentBin,
  parseAdminReturnFrom,
  type AdminReturnFrom,
  type AdminView,
  type CrmView,
} from "@/components/admin/admin-nav";
import { activityIconName } from "@/lib/admin-icons";
import type { AdminDashboardStats } from "@/lib/admin-dashboard";
import { formatMoney } from "@/lib/drafts";
import { quoteRecordTitle } from "@/lib/storage/dataBins";
import {
  documentMatchesStatusFilter,
  getDocumentListRowMeta,
  isQuoteForClosedJob,
  opportunityIdFromRecord,
  reorderDocumentBinRecords,
  sortDocumentBinRecords,
  statusTabClass,
  type DocumentStatusFilter,
} from "@/lib/document-list-meta";
import {
  DATA_BINS,
  type BinSummary,
  type DataBinId,
  type StoredRecord,
} from "@/lib/storage/dataBins";
import {
  deleteStoredRecord,
  fetchBinRecords,
  fetchBinSummaries,
  persistBinListOrder,
  STORAGE_CHANGED_EVENT,
  storeAdminReturnPath,
} from "@/lib/storage/dbClient";

function pipelineHeat(intake: unknown): number {
  const raw = intake && typeof intake === "object" ? (intake as { temperatureF?: unknown }).temperatureF : undefined;
  const next = raw === undefined || raw === null || raw === "" ? 66 : Math.round(Number(raw));
  if (!Number.isFinite(next)) return 66;
  return Math.min(100, Math.max(32, next));
}

function heatChipStyle(fahrenheit: number): { background: string; borderColor: string } {
  const t = (fahrenheit - 32) / 68;
  const stop = t < 0.5 ? 0 : 1;
  const amount = stop === 0 ? t / 0.5 : (t - 0.5) / 0.5;
  const mix = (from: number, to: number) => Math.round(from + (to - from) * amount);
  const background = stop === 0
    ? [mix(219, 254), mix(234, 249), mix(254, 195)]
    : [mix(254, 254), mix(249, 226), mix(195, 226)];
  const border = stop === 0
    ? [mix(147, 253), mix(197, 224), mix(253, 71)]
    : [mix(253, 252), mix(224, 165), mix(71, 165)];
  return {
    background: `rgb(${background.join(", ")})`,
    borderColor: `rgb(${border.join(", ")})`,
  };
}

type AdminDataBinsPanelProps = {
  initialBins: BinSummary[];
  initialRecords: StoredRecord[];
  initialView?: AdminView;
  dashboardStats: AdminDashboardStats;
  integrations: AdminIntegrationsInfo;
};

export default function AdminDataBinsPanel({
  initialBins,
  initialRecords,
  initialView = "home",
  dashboardStats,
  integrations,
}: AdminDataBinsPanelProps) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const returnFrom = parseAdminReturnFrom(searchParams.get("from"));
  const [bins, setBins] = useState<BinSummary[]>(initialBins);
  const [activeView, setActiveView] = useState<AdminView>(initialView);
  const liveProjectOpen = activeView === "liveProjects" && Boolean(searchParams.get("project"));
  const [records, setRecords] = useState<StoredRecord[]>(initialRecords);
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [clientModalOpen, setClientModalOpen] = useState(false);
  const [selectedDocument, setSelectedDocument] = useState<StoredRecord | null>(
    null
  );
  const [deletingDocumentId, setDeletingDocumentId] = useState<string | null>(
    null
  );
  const [pendingDelete, setPendingDelete] = useState<StoredRecord | null>(null);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [documentFilter, setDocumentFilter] =
    useState<DocumentStatusFilter>("all");
  const [lostOpportunityIds, setLostOpportunityIds] = useState<Set<string>>(
    () => new Set()
  );
  const [quoteHeat, setQuoteHeat] = useState<Record<string, number>>({});
  const [lostReload, setLostReload] = useState(0);
  const [returningId, setReturningId] = useState<string | null>(null);
  const draggingRecordId = useRef<string | null>(null);
  const [dragOverRecordId, setDragOverRecordId] = useState<string | null>(null);
  const [savingDocumentOrder, setSavingDocumentOrder] = useState(false);

  const selectedBin = isDataBinView(activeView) ? activeView : null;

  useEffect(() => {
    setDocumentFilter("all");
  }, [selectedBin]);

  useEffect(() => {
    if (!selectedBin || !isDocumentBin(selectedBin)) return;
    let stop = false;
    void fetch("/api/crm/opportunities", { cache: "no-store" })
      .then((response) => (response.ok ? response.json() : null))
      .then((body: { opportunities?: Array<{ id?: string; stage?: string; intake?: unknown }> } | null) => {
        if (stop || !body) return;
        const ids = new Set<string>();
        const heats: Record<string, number> = {};
        for (const row of body.opportunities ?? []) {
          const life = String((row as { lifecycle?: string }).lifecycle ?? "");
          const closed =
            row.stage === "closed_lost" ||
            life === "cancelled" ||
            life === "denied" ||
            life === "declined_by_client";
          if (closed && row.id) ids.add(row.id);
          if (row.id) heats[row.id] = pipelineHeat(row.intake);
        }
        setLostOpportunityIds(ids);
        setQuoteHeat(heats);
      })
      .catch(() => {
        if (!stop) {
          setLostOpportunityIds(new Set());
          setQuoteHeat({});
        }
      });
    return () => {
      stop = true;
    };
  }, [selectedBin, lostReload]);

  const documentFilterOptions = useMemo((): Array<{
    id: DocumentStatusFilter;
    label: string;
  }> => {
    if (selectedBin === "documents") {
      return [
        { id: "all", label: "All" },
        { id: "open", label: "Open" },
        { id: "closed", label: "Closed" },
        { id: "overdue", label: "Overdue" },
      ];
    }
    if (selectedBin === "quotes") {
      return [
        { id: "all", label: "All" },
        { id: "quote", label: "Quotes" },
      ];
    }
    if (selectedBin === "drafts") {
      return [
        { id: "all", label: "All" },
        { id: "draft", label: "Drafts" },
      ];
    }
    return [];
  }, [selectedBin]);

  const sortedBinRecords = useMemo(() => {
    if (!selectedBin || !isDocumentBin(selectedBin)) return records;
    return sortDocumentBinRecords(records);
  }, [records, selectedBin]);

  const filteredDocumentRecords = useMemo(() => {
    if (!selectedBin || !isDocumentBin(selectedBin)) return records;
    return sortedBinRecords.filter((record) => {
      if (isQuoteForClosedJob(record, lostOpportunityIds)) return false;
      return documentMatchesStatusFilter(record, documentFilter, lostOpportunityIds);
    });
  }, [documentFilter, lostOpportunityIds, selectedBin, sortedBinRecords]);

  const documentListTotal = useMemo(() => {
    if (selectedBin !== "drafts" && selectedBin !== "quotes" && selectedBin !== "documents") return 0;
    return filteredDocumentRecords.reduce((sum, record) => {
      return sum + getDocumentListRowMeta(record, lostOpportunityIds).grandTotal;
    }, 0);
  }, [filteredDocumentRecords, lostOpportunityIds, selectedBin]);

  useEffect(() => {
    setActiveView(initialView);
    if (isDataBinView(initialView)) {
      setRecords(initialRecords);
    }
  }, [initialView, initialRecords]);

  const loadBins = useCallback(async () => {
    const data = await fetchBinSummaries();
    setBins(data.bins);
  }, []);

  useEffect(() => {
    function onStorageChanged() {
      void loadBins();
      if (activeView === "home") {
        router.refresh();
      }
    }
    window.addEventListener(STORAGE_CHANGED_EVENT, onStorageChanged);
    return () => window.removeEventListener(STORAGE_CHANGED_EVENT, onStorageChanged);
  }, [loadBins, activeView, router]);

  const loadRecords = useCallback(async (binId: DataBinId) => {
    const data = await fetchBinRecords(binId);
    setRecords(data.records);
  }, []);

  const commitDocumentOrder = useCallback(
    async (draggedId: string, targetId: string) => {
      if (
        !selectedBin ||
        !isDocumentBin(selectedBin) ||
        draggedId === targetId ||
        savingDocumentOrder
      ) {
        return;
      }
      const visibleIds = filteredDocumentRecords.map((record) => record.id);
      const reordered = reorderDocumentBinRecords(
        sortedBinRecords,
        visibleIds,
        draggedId,
        targetId
      );
      const nextSorted = reordered.map((record, index) => ({
        ...record,
        data: { ...record.data, listSortOrder: index },
      }));
      setRecords(nextSorted);
      setSavingDocumentOrder(true);
      try {
        await persistBinListOrder(nextSorted);
      } catch {
        setMessage("Could not save list order. Reloading…");
        await loadRecords(selectedBin);
      } finally {
        setSavingDocumentOrder(false);
      }
    },
    [
      filteredDocumentRecords,
      loadRecords,
      savingDocumentOrder,
      selectedBin,
      sortedBinRecords,
    ]
  );

  const refresh = useCallback(async () => {
    if (!selectedBin) return;
    setLoading(true);
    try {
      await loadBins();
      await loadRecords(selectedBin);
    } finally {
      setLoading(false);
    }
  }, [loadBins, loadRecords, selectedBin]);

  const handleDashboardRefresh = useCallback(async () => {
    await loadBins();
    if (selectedBin) {
      await loadRecords(selectedBin);
    }
    router.refresh();
  }, [loadBins, loadRecords, selectedBin, router]);

  const handleSelectBin = async (
    binId: DataBinId,
    from?: AdminReturnFrom | null
  ) => {
    setActiveView(binId);
    setExpandedId(null);
    setSelectedDocument(null);
    setMessage(null);
    router.replace(adminViewPath(binId, from));
    setLoading(true);
    try {
      await Promise.all([loadBins(), loadRecords(binId)]);
    } finally {
      setLoading(false);
    }
  };

  const handleSelectBinFromSidebar = (binId: DataBinId) => {
    void handleSelectBin(binId);
  };

  const handleSelectBinFromDashboard = (binId: DataBinId) => {
    void handleSelectBin(binId, "dashboard");
  };

  const handleSelectHome = () => {
    setActiveView("home");
    setExpandedId(null);
    setSelectedDocument(null);
    setMessage(null);
    router.replace("/admin");
  };

  const handleSelectIntegrations = (from?: AdminReturnFrom | null) => {
    setActiveView("integrations");
    setExpandedId(null);
    setSelectedDocument(null);
    setMessage(null);
    router.replace(adminViewPath("integrations", from));
  };

  const handleSelectIntegrationsFromSidebar = () => {
    handleSelectIntegrations();
  };

  const handleSelectStorage = (cloud = false) => {
    const next = cloud ? "storageCloud" : "storage";
    setActiveView(next);
    setExpandedId(null);
    setSelectedDocument(null);
    setMessage(null);
    router.replace(adminViewPath(next));
  };

  const handleSelectSites = () => {
    const origin: AdminReturnFrom | null =
      activeView === "sites"
        ? returnFrom
        : activeView === "home"
          ? "dashboard"
          : activeView;
    setActiveView("sites");
    setExpandedId(null);
    setSelectedDocument(null);
    setMessage(null);
    router.replace(adminViewPath("sites", origin));
  };

  const handleSelectLiveProjects = () => {
    const origin: AdminReturnFrom | null =
      activeView === "liveProjects"
        ? returnFrom
        : activeView === "home"
          ? "dashboard"
          : activeView;
    setActiveView("liveProjects");
    setExpandedId(null);
    setSelectedDocument(null);
    setMessage(null);
    router.replace(adminViewPath("liveProjects", origin));
  };

  const handleSelectTeam = () => {
    const origin: AdminReturnFrom | null =
      activeView === "team"
        ? returnFrom
        : activeView === "home"
          ? "dashboard"
          : activeView;
    setActiveView("team");
    setExpandedId(null);
    setSelectedDocument(null);
    setMessage(null);
    router.replace(adminViewPath("team", origin));
  };

  const handleSelectCrm = (view: CrmView) => {
    const origin: AdminReturnFrom | null =
      activeView === view
        ? returnFrom
        : activeView === "home"
          ? "dashboard"
          : activeView;
    setActiveView(view);
    setExpandedId(null);
    setSelectedDocument(null);
    setMessage(null);
    router.replace(adminViewPath(view, origin));
  };

  const handleBackNavigation = () => {
    if (liveProjectOpen) {
      window.history.pushState(null, "", adminViewPath("liveProjects", returnFrom));
      return;
    }
    if (returnFrom) {
      router.push(adminReturnHref(returnFrom));
      return;
    }
    router.back();
  };

  const handleDelete = async (id: string) => {
    if (!window.confirm("Delete this record from the internal database?")) return;
    await deleteStoredRecord(id);
    await refresh();
  };

  const handleDocumentQuickDelete = async (record: StoredRecord) => {
    setDeletingDocumentId(record.id);
    setMessage(null);
    try {
      await deleteStoredRecord(record.id);
      if (selectedDocument?.id === record.id) {
        setSelectedDocument(null);
      }
      setPendingDelete(null);
      await refresh();
    } catch {
      setMessage("Failed to delete record.");
    } finally {
      setDeletingDocumentId(null);
    }
  };

  const handleDocumentDeleted = useCallback(async () => {
    await refresh();
    router.refresh();
  }, [refresh, router]);

  const handleDocumentUpdated = useCallback(async () => {
    if (!selectedBin || !selectedDocument) {
      await refresh();
      router.refresh();
      return;
    }

    setLoading(true);
    try {
      await loadBins();
      const data = await fetchBinRecords(selectedBin);
      setRecords(data.records);
      const fresh = data.records.find(
        (entry: StoredRecord) => entry.id === selectedDocument.id
      );
      if (fresh) setSelectedDocument(fresh);
    } finally {
      setLoading(false);
    }
    router.refresh();
  }, [
    loadBins,
    refresh,
    router,
    selectedBin,
    selectedDocument,
  ]);

  const handleClientSaved = useCallback(async () => {
    await loadBins();
    if (selectedBin === "clients") {
      await loadRecords("clients");
    }
    router.refresh();
  }, [loadBins, loadRecords, router, selectedBin]);

  const crmNav = isCrmView(activeView)
    ? CRM_NAV.find((item) => item.id === activeView)
    : null;

  const mainTitle =
    activeView === "home" ? (
      "Dashboard"
    ) : activeView === "integrations" ? (
      "Integrations"
    ) : isDataBinView(activeView) ? (
      <span className="inline-flex items-center gap-2">
        <AdminIcon name={DATA_BINS[activeView].icon} size={18} />
        {DATA_BINS[activeView].label}
      </span>
    ) : activeView === "team" ? (
      "Team"
    ) : activeView === "sites" ? (
      "Client Sites"
    ) : activeView === "liveProjects" ? (
      "Live Projects"
    ) : activeView === "storage" || activeView === "storageCloud" ? (
      "Storage Cloud"
    ) : (
      crmNav?.label ?? "Workspace"
    );

  const mainDescription =
    activeView === "home"
      ? "Metrics, balances, and recent activity"
      : activeView === "integrations"
        ? "Email, payments, and cloud storage"
        : isDataBinView(activeView)
          ? DATA_BINS[activeView].description
          : activeView === "team" || activeView === "sites" || activeView === "liveProjects"
            ? ""
            : activeView === "storage" || activeView === "storageCloud"
              ? "Manage, monitor and control storage across the Overdrive IO platform."
              : crmNav?.description ?? "";

  const showPanelHeader = activeView !== "home" && activeView !== "storage" && activeView !== "storageCloud";

  return (
    <div className="admin-shell">
      <AdminClientOnboardModal
        open={clientModalOpen}
        onClose={() => setClientModalOpen(false)}
        onSaved={handleClientSaved}
      />
      <AdminDocumentDetailModal
        record={selectedDocument}
        onClose={() => setSelectedDocument(null)}
        onDeleted={handleDocumentDeleted}
        onUpdated={handleDocumentUpdated}
      />
      <AdminHeader
        sidebar={{
          bins,
          activeView,
          onSelectHome: handleSelectHome,
          onSelectBin: handleSelectBinFromSidebar,
          onSelectIntegrations: handleSelectIntegrationsFromSidebar,
          onSelectCrm: handleSelectCrm,
          onSelectTeam: handleSelectTeam,
          onSelectSites: handleSelectSites,
          onSelectLiveProjects: handleSelectLiveProjects,
          onSelectStorage: () => handleSelectStorage(true),
        }}
      />

      <div className="admin-shell-body">
        <AdminSidebar
          bins={bins}
          activeView={activeView}
          onSelectHome={handleSelectHome}
          onSelectBin={handleSelectBinFromSidebar}
          onSelectIntegrations={handleSelectIntegrationsFromSidebar}
          onSelectCrm={handleSelectCrm}
          onSelectTeam={handleSelectTeam}
          onSelectSites={handleSelectSites}
          onSelectLiveProjects={handleSelectLiveProjects}
          onSelectStorage={() => handleSelectStorage(true)}
        />

        <main className="admin-shell-main">
          {showPanelHeader && (
            <div className="flex items-start justify-between gap-4 border-b border-zinc-100 px-6 py-4">
              <div className="min-w-0">
                {liveProjectOpen || (activeView !== "liveProjects" && (returnFrom || activeView === "pipeline")) ? (
                  <button
                    type="button"
                    onClick={handleBackNavigation}
                    className="admin-back-button mb-2"
                  >
                    <AdminIcon name="chevron-left" size={14} />
                    {liveProjectOpen
                      ? "Back to Live Projects"
                      : returnFrom
                        ? `Back to ${adminReturnLabel(returnFrom)}`
                        : "Back"}
                  </button>
                ) : null}
                <h2 className="text-base font-semibold text-zinc-900">{mainTitle}</h2>
                {mainDescription ? (
                  <p className="text-sm text-zinc-500">{mainDescription}</p>
                ) : null}
                {selectedBin && isDocumentBin(selectedBin) ? (
                  <div
                    className="admin-doc-filter-bar"
                    role="group"
                    aria-label="Filter documents by status"
                  >
                    {documentFilterOptions.map((option) => (
                      <button
                        key={option.id}
                        type="button"
                        className={
                          documentFilter === option.id
                            ? "admin-doc-filter-pill admin-doc-filter-pill-active"
                            : "admin-doc-filter-pill"
                        }
                        aria-pressed={documentFilter === option.id}
                        onClick={() => setDocumentFilter(option.id)}
                      >
                        {option.label}
                      </button>
                    ))}
                  </div>
                ) : null}
                {selectedBin && isDocumentBin(selectedBin) ? (
                  <p className="mt-2 text-xs text-zinc-500">
                    Drag the grip to reorder{selectedBin === "documents" ? " invoices" : ""}.
                  </p>
                ) : null}
              </div>
              <div className="flex shrink-0 items-center gap-4">
                {activeView === "drafts" || activeView === "quotes" || activeView === "documents" ? (
                  <p className="text-right">
                    <span className="block text-[10px] font-semibold uppercase tracking-[0.07em] text-zinc-500">
                      Total
                    </span>
                    <span className="text-xl font-bold tabular-nums tracking-tight text-zinc-900">
                      {formatMoney(documentListTotal)}
                    </span>
                  </p>
                ) : null}
                {activeView === "clients" ? (
                  <button
                    type="button"
                    onClick={() => setClientModalOpen(true)}
                    className="btn shrink-0 text-xs"
                  >
                    + Add new client
                  </button>
                ) : activeView === "quotes" || activeView === "documents" ? (
                  <button
                    type="button"
                    onClick={() => {
                      storeAdminReturnPath();
                      router.push(
                        activeView === "documents"
                          ? "/invoice?doc=invoice"
                          : "/invoice?doc=quote"
                      );
                    }}
                    className="btn shrink-0 text-xs"
                  >
                    {activeView === "documents" ? "+ New invoice" : "+ New quote"}
                  </button>
                ) : activeView === "projects" ? (
                  <button
                    type="button"
                    className="btn-outline shrink-0 text-xs"
                    onClick={() => window.dispatchEvent(new CustomEvent(OPEN_PROJECT_ARCHIVE_EVENT))}
                  >
                    Finished jobs
                  </button>
                ) : null}
              </div>
            </div>
          )}

          {message && selectedBin && (
            <div className="mx-6 mt-4 rounded-md bg-blue-50 px-4 py-2 text-sm text-blue-800">
              {message}
            </div>
          )}

          {activeView === "home" ? (
            <AdminDashboardPanel
              stats={dashboardStats}
              onClientSaved={handleDashboardRefresh}
              onSelectBin={handleSelectBinFromDashboard}
            />
          ) : activeView === "integrations" ? (
            <AdminIntegrationsPanel integrations={integrations} />
          ) : isCrmView(activeView) ? (
            <AdminCrmPanel view={activeView} />
          ) : activeView === "team" ? (
            <AdminTeamPanel />
          ) : activeView === "sites" ? (
            <AdminSitesPanel />
          ) : activeView === "liveProjects" ? (
            <AdminLiveProjectsPanel />
          ) : activeView === "storage" || activeView === "storageCloud" ? (
            <StorageCloudPage mode="cloud" />
          ) : (
            <div
              className={
                selectedBin === "lineItems" || selectedBin === "labor" || selectedBin === "clients"
                  ? ""
                  : "p-6"
              }
            >
              {selectedBin === "lineItems" ? (
                <AdminLineItemsPanel
                  records={records}
                  loading={loading}
                  onRefresh={refresh}
                />
              ) : selectedBin === "labor" ? (
                <AdminSystemsApplicationsPanel
                  records={records}
                  loading={loading}
                  onRefresh={refresh}
                />
              ) : selectedBin === "clients" ? (
                <AdminClientsPanel
                  records={records}
                  loading={loading}
                  onRefresh={refresh}
                />
              ) : loading ? (
                <p className="text-sm text-zinc-500">Loading records…</p>
              ) : records.length === 0 ? (
                <div className="rounded-lg border border-dashed border-zinc-200 bg-zinc-50 px-6 py-12 text-center">
                  <p className="text-sm font-medium text-zinc-700">Bin is empty</p>
                  <p className="mt-1 text-sm text-zinc-500">
                    Save data from the invoice app to add records.
                  </p>
                </div>
              ) : selectedBin && isDocumentBin(selectedBin) ? (
                filteredDocumentRecords.length === 0 ? (
                  <div className="rounded-lg border border-dashed border-zinc-200 bg-zinc-50 px-6 py-12 text-center">
                    <p className="text-sm font-medium text-zinc-700">
                      No matching records
                    </p>
                    <p className="mt-1 text-sm text-zinc-500">
                      Try a different status filter.
                    </p>
                  </div>
                ) : (
                <ul
                  className="space-y-2"
                  onDragOver={(event) => {
                    event.preventDefault();
                    event.dataTransfer.dropEffect = "move";
                  }}
                >
                  {filteredDocumentRecords.map((record) => {
                    const rowMeta = getDocumentListRowMeta(record, lostOpportunityIds);
                    const opportunityId = opportunityIdFromRecord(record);
                    const heat = record.binId === "quotes" && opportunityId ? quoteHeat[opportunityId] : undefined;
                    const iconName = activityIconName(
                      record.binId === "quotes"
                        ? "Quote"
                        : record.binId === "drafts"
                          ? "Draft"
                          : "Invoice"
                    );

                    return (
                      <li
                        key={record.id}
                        onDragEnter={(event) => {
                          event.preventDefault();
                          setDragOverRecordId(record.id);
                        }}
                        onDragOver={(event) => {
                          event.preventDefault();
                          event.dataTransfer.dropEffect = "move";
                          setDragOverRecordId(record.id);
                        }}
                        onDragLeave={() => {
                          setDragOverRecordId((current) =>
                            current === record.id ? null : current
                          );
                        }}
                        onDrop={(event) => {
                          event.preventDefault();
                          setDragOverRecordId(null);
                          const id =
                            event.dataTransfer.getData(
                              "application/x-overdrive-record-id"
                            ) ||
                            event.dataTransfer.getData("text/plain") ||
                            draggingRecordId.current;
                          draggingRecordId.current = null;
                          if (id) void commitDocumentOrder(id, record.id);
                        }}
                        className={`admin-client-row group flex items-center gap-1 transition ${
                          dragOverRecordId === record.id
                            ? "ring-2 ring-inset ring-zinc-900/15"
                            : ""
                        } ${savingDocumentOrder ? "pointer-events-none opacity-80" : ""}`}
                      >
                        <span
                          role="button"
                          tabIndex={0}
                          draggable={!savingDocumentOrder}
                          aria-label={`Drag to reorder ${record.label}`}
                          onKeyDown={(event) => event.stopPropagation()}
                          onDragStart={(event) => {
                            draggingRecordId.current = record.id;
                            event.dataTransfer.clearData();
                            event.dataTransfer.setData("text/plain", record.id);
                            event.dataTransfer.setData(
                              "application/x-overdrive-record-id",
                              record.id
                            );
                            event.dataTransfer.effectAllowed = "move";
                          }}
                          onDragEnd={() => {
                            draggingRecordId.current = null;
                            setDragOverRecordId(null);
                          }}
                          className="ml-1 inline-flex h-8 w-7 shrink-0 cursor-grab select-none items-center justify-center rounded-md text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700 active:cursor-grabbing"
                        >
                          <AdminIcon name="grip" size={14} />
                        </span>
                        <button
                          type="button"
                          onClick={() => setSelectedDocument(record)}
                          className="flex min-w-0 flex-1 items-center gap-3 text-left sm:gap-4"
                        >
                          <span className="admin-dash-action-icon shrink-0">
                            <AdminIcon name={iconName} size={18} />
                          </span>
                          <span className="admin-client-info">
                            <span className="admin-client-name">
                              {record.binId === "quotes"
                                ? quoteRecordTitle(record.data, record.label)
                                : record.label}
                            </span>
                            <span className="admin-client-meta">
                              {rowMeta.metaLine}
                            </span>
                          </span>
                          {heat !== undefined ? (
                            <span
                              className="shrink-0 rounded-full border px-2 py-0.5 text-[11px] font-semibold tabular-nums text-zinc-900"
                              style={heatChipStyle(heat)}
                            >
                              {heat}°F
                            </span>
                          ) : null}
                          <span className={statusTabClass(rowMeta.status)}>
                            {rowMeta.status}
                          </span>
                          <AdminIcon
                            name="chevron-right"
                            size={16}
                            className="admin-client-chevron"
                          />
                        </button>
                        {selectedBin === "drafts" && rowMeta.status === "Lost" ? (
                          <button
                            type="button"
                            className="btn shrink-0 text-xs"
                            disabled={returningId === record.id}
                            onClick={() => {
                              const opportunityId = opportunityIdFromRecord(record);
                              if (!opportunityId) return;
                              setReturningId(record.id);
                              void fetch(`/api/crm/opportunities/${opportunityId}`, {
                                method: "POST",
                                headers: { "Content-Type": "application/json" },
                                body: JSON.stringify({ action: "return" }),
                              })
                                .then(async (response) => {
                                  if (!response.ok) {
                                    const body = (await response.json().catch(() => null)) as { error?: string } | null;
                                    setMessage(body?.error || "Could not return this job to the pipeline.");
                                    return;
                                  }
                                  setMessage("Returned to the pipeline. It can enter from New again.");
                                  setLostReload((value) => value + 1);
                                })
                                .catch(() => setMessage("Could not return this job to the pipeline."))
                                .finally(() => setReturningId(null));
                            }}
                          >
                            {returningId === record.id ? "Sending…" : "To pipeline"}
                          </button>
                        ) : null}
                        <button
                          type="button"
                          onClick={() => setPendingDelete(record)}
                          disabled={deletingDocumentId === record.id}
                          className="mr-2 shrink-0 rounded-lg p-2 text-zinc-400 transition hover:bg-red-50 hover:text-red-600 disabled:opacity-40"
                          aria-label={`Delete ${record.label}`}
                          title="Delete"
                        >
                          <AdminIcon name="trash" size={16} />
                        </button>
                      </li>
                    );
                  })}
                </ul>
                )
              ) : (
                <ul className="space-y-2">
                  {records.map((record) => (
                    <li
                      key={record.id}
                      className="rounded-lg border border-zinc-100 bg-zinc-50/50 transition hover:border-zinc-200 hover:bg-zinc-50"
                    >
                      <div className="flex items-start justify-between gap-4 px-4 py-3">
                        <button
                          type="button"
                          className="min-w-0 flex-1 text-left"
                          onClick={() =>
                            setExpandedId(
                              expandedId === record.id ? null : record.id
                            )
                          }
                        >
                          <p className="truncate text-sm font-medium text-zinc-900">
                            {record.label}
                          </p>
                          <p className="mt-0.5 text-xs text-zinc-400">
                            {record.source} ·{" "}
                            {new Date(record.updatedAt).toLocaleString()}
                          </p>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDelete(record.id)}
                          className="btn-ghost text-xs"
                        >
                          Delete
                        </button>
                      </div>
                      {expandedId === record.id && (
                        <pre className="overflow-x-auto border-t border-zinc-100 bg-white px-4 py-3 text-xs text-zinc-700">
                          {JSON.stringify(record.data, null, 2)}
                        </pre>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </main>
      </div>
      {pendingDelete ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-zinc-900/40 p-4"
          onClick={() => {
            if (!deletingDocumentId) setPendingDelete(null);
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="delete-record-title"
            className="w-full max-w-md rounded-xl border border-zinc-200 bg-white p-6 shadow-xl"
            onClick={(event) => event.stopPropagation()}
          >
            <h2 id="delete-record-title" className="text-base font-semibold text-zinc-900">
              Delete this record?
            </h2>
            <p className="mt-2 text-sm leading-6 text-zinc-600">
              Deleting “{pendingDelete.label}” removes it from the platform and the client portal.
            </p>
            {message ? <p className="mt-3 text-sm text-red-700">{message}</p> : null}
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                className="btn-outline text-sm"
                disabled={Boolean(deletingDocumentId)}
                onClick={() => setPendingDelete(null)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="inline-flex items-center justify-center rounded-md bg-red-600 px-4 py-2 text-[13px] font-medium text-white hover:bg-red-700 disabled:opacity-50"
                disabled={Boolean(deletingDocumentId)}
                onClick={() => void handleDocumentQuickDelete(pendingDelete)}
              >
                {deletingDocumentId ? "Deleting…" : "Delete"}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
