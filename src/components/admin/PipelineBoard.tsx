"use client";

import { useEffect, useRef, useState, type DragEvent } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import AdminIcon from "@/components/admin/AdminIcons";
import StoragePreviewModal from "@/components/storage/StoragePreviewModal";
import { putSigned, storageFetch, type StorageFile } from "@/components/storage/storage-client";
import { formatBytes } from "@/lib/storage-cloud/format";
import InvoiceDocumentPreview from "@/components/InvoiceDocumentPreview";
import { downloadPdf } from "@/lib/pdf-export";
import AdminPaymentControls from "@/components/admin/AdminPaymentControls";
import ProductionHandoffModal from "@/components/admin/ProductionHandoffModal";
import { ensureJobPaymentTarget, projectPayTarget } from "@/lib/crm/pipeline-job-payment";
import { formatCents } from "@/lib/crm/money";
import {
  PIPELINE_COLUMNS,
  columnForStage,
  stageForColumn,
  type PipelineColumnId,
} from "@/lib/crm/pipeline-map";
import { PIPELINE_TASKS } from "@/lib/crm/pipeline-tasks";
import type { SalesStage } from "@/lib/crm/stages";
import { externalReferenceHref, formatPhoneNumber } from "@/lib/client-form";
import { quoteFormDetails } from "@/lib/quote/intake";
import QuoteDetailValue from "@/components/admin/QuoteDetailValue";
import { submitDocumentPayment } from "@/lib/document-payment-api";
import {
  calculateDraftTotals,
  createDefaultState,
  draftHasDocumentBody,
  formatMoney,
  getDraft,
  saveDraftToLibrary,
  type DraftState,
} from "@/lib/drafts";
import {
  fetchRecordById,
  fetchJobLinkedDocument,
  finalizeCompletedQuote,
  mergeDraftStates,
  notifyStorageChanged,
  openSubmissionInEditor,
  primeOpenedSubmission,
  resolveDraftStateForOpen,
  storeAdminReturnPath,
  upsertStorageRecord,
} from "@/lib/storage/dbClient";

const SOURCE_LABELS: Record<string, string> = {
  manual: "Manual",
  phone: "Phone",
  referral: "Referral",
  email: "Email",
  social: "Social",
  existing_client: "Existing client",
  website: "Website",
};

const SOURCE_OPTIONS = Object.entries(SOURCE_LABELS).filter(([value]) => value !== "website");

const SOCIAL_PLATFORMS = [
  { id: "instagram", label: "Instagram" },
  { id: "tiktok", label: "TikTok" },
  { id: "x", label: "X" },
  { id: "youtube", label: "YouTube" },
  { id: "facebook", label: "Facebook" },
] as const;

const JOB_FIELDS = [
  ["name", "Name"],
  ["company", "Company"],
  ["title", "Project"],
  ["service", "Service"],
  ["budget", "Budget"],
  ["timeline", "Timeline"],
  ["contact", "Prefers"],
  ["email", "Email"],
  ["phone", "Phone"],
  ["address", "Address"],
  ["website", "Website / Google"],
  ["social", "Social"],
] as const;

export type PipelineLead = {
  id: string;
  title: string;
  stage: SalesStage;
  source: string;
  estimated_value_cents: number;
  currency: string;
  follow_up_on: string | null;
  archived_at: string | null;
  lifecycle?: string;
  intake?: Record<string, unknown> | null;
  service_interest: string;
  budget_range?: string;
  desired_timeline?: string;
  preferred_contact?: string;
  description?: string;
  owner_profile_id?: string;
  created_at?: string;
  updated_at: string;
  opportunity_stage_events?: Array<{
    to_stage?: string;
    reason?: string;
    created_at?: string;
  }> | null;
  clients?: {
    display_name?: string;
    company_name?: string;
    email?: string;
    phone?: string;
    website?: string;
  } | null;
};

type JobDraft = {
  name: string;
  company: string;
  title: string;
  service: string;
  budget: string;
  timeline: string;
  contact: string;
  email: string;
  phone: string;
  address: string;
  website: string;
  social: string;
};

type PipelineAssignee = { id: string; name: string; role: string };

const MASTER_PIPELINE_ASSIGNEE: PipelineAssignee = {
  id: "master",
  name: "Master admin",
  role: "master",
};

function teamMemberMatchesMaster(
  member: { email: string },
  masterEmail: string
): boolean {
  const email = member.email.trim().toLowerCase();
  return Boolean(masterEmail && email && email === masterEmail);
}

async function fetchPipelineAssignees(): Promise<PipelineAssignee[]> {
  const [team, account] = await Promise.all([
    fetch("/api/admin/team").then((response) => (response.ok ? response.json() : null)),
    fetch("/api/admin/account").then((response) => (response.ok ? response.json() : null)),
  ]);
  const members = Array.isArray(team?.members) ? team.members : [];
  const settings = account?.settings as { displayName?: string; email?: string } | undefined;
  const masterEmail = settings?.email?.trim().toLowerCase() || "";

  const people: PipelineAssignee[] = members.flatMap(
    (member: { id?: unknown; name?: unknown; email?: unknown; role?: unknown }) => {
      const role = String(member.role ?? "");
      const name = String(member.name ?? "").trim();
      const email = String(member.email ?? "").trim().toLowerCase();
      if ((role !== "admin" && role !== "agent") || !name) return [];
      if (teamMemberMatchesMaster({ email }, masterEmail)) return [];
      return [{ id: String(member.id ?? name), name, role }];
    }
  );

  const rank = (role: string) => (role === "admin" ? 1 : 2);
  people.sort((a, b) => rank(a.role) - rank(b.role) || a.name.localeCompare(b.name));
  return [MASTER_PIPELINE_ASSIGNEE, ...people];
}

type PipelineBoardProps = {
  opportunities: PipelineLead[];
  onCreate: (body: Record<string, string>) => Promise<{ opportunityId: string } | null>;
  onStage: (id: string, stage: string) => Promise<boolean>;
  onSave: (id: string, draft: JobDraft) => Promise<boolean>;
  onDelete: (id: string) => Promise<boolean>;
  onNote: (id: string, note: string) => Promise<boolean>;
  onStartProduction: (
    id: string,
    options?: { skipClientEmail?: boolean }
  ) => Promise<boolean>;
};

type BoardColumn = {
  id: string;
  label: string;
  stage: SalesStage | null;
};

type CustomPhase = { id: string; label: string };

type BoardSettings = {
  phases: Record<string, CheckItem[]>;
  order: string[];
  hidden: string[];
  custom: CustomPhase[];
  colors: Record<string, string>;
  locked: string[];
};

const COLD_F = 32;
const HOT_F = 100;

function clampHeat(value: unknown) {
  const next = Math.round(Number(value));
  if (!Number.isFinite(next)) return 66;
  return Math.min(HOT_F, Math.max(COLD_F, next));
}

function leadHeat(row: PipelineLead) {
  const raw = row.intake && typeof row.intake === "object" ? row.intake.temperatureF : undefined;
  if (raw === undefined || raw === null || raw === "") return 66;
  return clampHeat(raw);
}

function heatShade(fahrenheit: number) {
  const t = (clampHeat(fahrenheit) - COLD_F) / (HOT_F - COLD_F);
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
    border: `rgb(${border.join(", ")})`,
  };
}

function HeatSlider({
  value,
  onChange,
  disabled,
}: {
  value: number;
  onChange: (value: number) => void;
  disabled?: boolean;
}) {
  const shade = heatShade(value);
  return (
    <label className="block min-w-0 flex-1">
      <span className="flex items-center justify-between text-[10px] font-semibold uppercase tracking-wide text-zinc-500">
        <span>Hot</span>
        <span className="tabular-nums normal-case tracking-normal text-zinc-800">{value}°F</span>
        <span>Cold</span>
      </span>
      <input
        type="range"
        min={COLD_F}
        max={HOT_F}
        value={HOT_F + COLD_F - value}
        aria-label="Lead temperature"
        disabled={disabled}
        onChange={(event) => onChange(HOT_F + COLD_F - Number(event.target.value))}
        className="heat-slider mt-1 w-full"
        style={{ ["--heat-thumb" as string]: shade.border }}
      />
    </label>
  );
}

function daysInStage(updatedAt: string) {
  return Math.max(0, Math.floor((Date.now() - new Date(updatedAt).getTime()) / 86400000));
}

function todayIso() {
  return new Date().toISOString().slice(0, 10);
}

function needsNudge(row: PipelineLead) {
  const followUp = Boolean(row.follow_up_on && row.follow_up_on <= todayIso());
  return followUp || daysInStage(row.updated_at) >= 7;
}

function jobDraft(row: PipelineLead): JobDraft {
  const intake =
    row.intake && typeof row.intake === "object" && !Array.isArray(row.intake) ? row.intake : {};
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
    address: String(intake.address ?? ""),
    website: row.clients?.website ?? "",
    social: formatLeadSocial(intake),
  };
}

function ExternalReferenceLink({
  value,
  className = "break-all font-medium text-[#0780f7] underline decoration-[#0780f7]/35 underline-offset-2 hover:text-[#0560b5]",
}: {
  value: string;
  className?: string;
}) {
  const text = value.trim();
  if (!text) return <>—</>;
  const href = externalReferenceHref(text);
  if (!href) return <span className="break-all text-zinc-900">{text}</span>;
  return (
    <a href={href} target="_blank" rel="noreferrer" className={className}>
      {text}
    </a>
  );
}

function formatLeadSocial(intake: Record<string, unknown>): string {
  const handle = String(intake.socialHandle ?? intake.social ?? "").trim();
  const platform = String(intake.socialPlatform ?? "").trim();
  if (platform && handle) {
    const label =
      SOCIAL_PLATFORMS.find((entry) => entry.id === platform)?.label ??
      platform.charAt(0).toUpperCase() + platform.slice(1);
    return `${label} · ${handle}`;
  }
  return handle;
}

function stubQuoteFromLead(row: PipelineLead): DraftState {
  const details = jobDraft(row);
  const state = createDefaultState("Quote");
  state.taxRate = 0;
  state.client.clientName = details.name;
  state.client.companyName = details.company;
  state.client.email = details.email;
  state.client.phone = details.phone;
  state.client.addressLine1 = details.address;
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

async function resolveJobDocumentState(row: PipelineLead): Promise<DraftState> {
  const loaded = await fetchJobLinkedDocument(row.id);
  const localDraft = getDraft(row.id);
  let state = loaded?.state ?? null;
  if (localDraft?.state) {
    state = state ? mergeDraftStates(state, localDraft.state) : localDraft.state;
  }
  if (state && draftHasDocumentBody(state)) return state;
  return stubQuoteFromLead(row);
}

async function quoteDraftForLead(row: PipelineLead): Promise<DraftState> {
  return resolveJobDocumentState(row);
}

async function recordWalletCollection(opportunityId: string, amount: number, note: string) {
  await readJson(
    await fetch("/api/crm/payments/job", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ opportunityId, amount, note }),
    })
  );
}

async function readJson(response: Response) {
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error || "Request failed.");
  return body;
}

export default function PipelineBoard({
  opportunities,
  onCreate,
  onStage,
  onSave,
  onDelete,
  onNote,
  onStartProduction,
}: PipelineBoardProps) {
  const [query, setQuery] = useState("");
  const [nudgeOnly, setNudgeOnly] = useState(false);
  const [adding, setAdding] = useState(false);
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({ won: true, lost: true });
  const [dragOver, setDragOver] = useState<string | null>(null);
  const [overrides, setOverrides] = useState<Record<string, SalesStage>>({});
  const [heatOverrides, setHeatOverrides] = useState<Record<string, number>>({});
  const [placements, setPlacements] = useState<Record<string, string>>({});
  const [openId, setOpenId] = useState<string | null>(null);
  const [handoffId, setHandoffId] = useState<string | null>(null);
  const [closedColumn, setClosedColumn] = useState<"won" | "lost" | null>(null);
  const [presets, setPresets] = useState<Record<string, CheckItem[]>>(STAGE_CHECKS);
  const [columnOrder, setColumnOrder] = useState<string[]>(DEFAULT_COLUMN_ORDER);
  const [hiddenColumns, setHiddenColumns] = useState<string[]>([]);
  const [customColumns, setCustomColumns] = useState<CustomPhase[]>([]);
  const [phaseColors, setPhaseColors] = useState<Record<string, string>>({});
  const [lockedColumns, setLockedColumns] = useState<string[]>(["won", "lost"]);
  const [presetColumn, setPresetColumn] = useState<string | null>(null);
  const [phasesOpen, setPhasesOpen] = useState(false);
  const [phaseNote, setPhaseNote] = useState("");
  const [pulling, setPulling] = useState(false);
  const [phasePages, setPhasePages] = useState<Record<string, number>>({});
  const draggingId = useRef<string | null>(null);
  const draggingColumn = useRef<string | null>(null);
  const phaseMenuRef = useRef<HTMLDivElement>(null);
  const boardSettings = useRef<BoardSettings>({
    phases: STAGE_CHECKS,
    order: DEFAULT_COLUMN_ORDER,
    hidden: [],
    custom: [],
    colors: {},
    locked: ["won", "lost"],
  });
  const boardReady = useRef(false);
  const scrollerRef = useRef<HTMLDivElement>(null);
  const pullCards = useRef(false);

  const open = opportunities.filter((row) => {
    if (row.archived_at) return false;
    const lifecycle = String(row.lifecycle ?? "");
    if (lifecycle === "onboarding" || lifecycle === "deposit_paid" || lifecycle === "balance_paid") {
      return false;
    }
    return true;
  });

  useEffect(() => {
    setPhasePages({});
  }, [query, nudgeOnly]);

  useEffect(() => {
    setOverrides((current) => {
      let changed = false;
      const next = { ...current };
      for (const [id, stage] of Object.entries(current)) {
        const row = opportunities.find((item) => item.id === id && !item.archived_at);
        if (!row || row.stage === stage) {
          delete next[id];
          changed = true;
        }
      }
      return changed ? next : current;
    });
  }, [opportunities]);

  useEffect(() => {
    let cancelled = false;
    void fetchRecordById(PRESET_RECORD_ID)
      .then(({ record }) => {
        if (cancelled || boardReady.current) return;
        const custom = parseCustomPhases(record.data.custom);
        const phases = parsePhasePresets(record.data.phases);
        const order = parseColumnOrder(record.data.order, custom);
        const hidden = parseHiddenColumns(record.data.hidden, order);
        const colors = parsePhaseColors(record.data.colors);
        const locked = parseLockedColumns(record.data.locked, order);
        boardSettings.current = { phases, order, hidden, custom, colors, locked };
        setPresets(phases);
        setColumnOrder(order);
        setHiddenColumns(hidden);
        setCustomColumns(custom);
        setPhaseColors(colors);
        setLockedColumns(locked);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  function saveBoard(next: Partial<BoardSettings>) {
    const phases = next.phases ?? boardSettings.current.phases;
    const order = next.order ?? boardSettings.current.order;
    const hidden = next.hidden ?? boardSettings.current.hidden;
    const custom = next.custom ?? boardSettings.current.custom;
    const colors = next.colors ?? boardSettings.current.colors;
    const locked = next.locked ?? boardSettings.current.locked;
    boardReady.current = true;
    boardSettings.current = { phases, order, hidden, custom, colors, locked };
    if (next.phases) setPresets(phases);
    if (next.order) setColumnOrder(order);
    if (next.hidden) setHiddenColumns(hidden);
    if (next.custom) setCustomColumns(custom);
    if (next.colors) setPhaseColors(colors);
    if (next.locked) setLockedColumns(locked);
    void upsertStorageRecord({
      id: PRESET_RECORD_ID,
      binId: "notes",
      label: "Pipeline phase presets",
      source: "sync",
      data: { kind: "pipeline-presets", phases, order, hidden, custom, colors, locked },
    }).catch(() => undefined);
  }

  function savePresets(next: Record<string, CheckItem[]>) {
    saveBoard({ phases: next });
  }

  const columns = assembleColumns(columnOrder, customColumns);
  const hiddenSet = new Set(hiddenColumns);
  const visibleColumns = columns.filter((column) => !hiddenSet.has(column.id));

  function stageOf(row: PipelineLead): SalesStage {
    return overrides[row.id] ?? row.stage;
  }

  function columnIdOf(row: PipelineLead): string {
    const placed = row.id in placements ? placements[row.id] : storedBoardColumn(row);
    if (placed && columns.some((column) => column.id === placed && column.stage === null)) return placed;
    return columnForStage(stageOf(row));
  }

  function phaseIsLocked(id: string) {
    return id === "won" || id === "lost" || lockedColumns.includes(id);
  }

  function reorderColumns(fromId: string, toId: string) {
    if (fromId === toId || phaseIsLocked(fromId) || phaseIsLocked(toId)) return;
    if (!columns.some((column) => column.id === fromId) || !columns.some((column) => column.id === toId)) return;
    const order = [...boardSettings.current.order];
    const from = order.indexOf(fromId);
    if (from < 0) return;
    order.splice(from, 1);
    const to = order.indexOf(toId);
    order.splice(to < 0 ? order.length : to, 0, fromId);
    saveBoard({ order });
  }

  async function placeOnColumn(id: string, column: string) {
    await readJson(
      await fetch(`/api/crm/opportunities/${id}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "pipeline", column }),
      })
    );
  }

  async function move(id: string, columnId: string) {
    const row = open.find((item) => item.id === id);
    const column = columns.find((item) => item.id === columnId);
    if (!row || !column) return false;
    if (columnIdOf(row) === columnId) return true;
    const previousPlacement = row.id in placements ? placements[row.id] : storedBoardColumn(row);
    const previousStage = stageOf(row);
    const leavingNew = columnIdOf(row) === "new" || previousStage === "new_lead";
    if (column.stage) {
      setPlacements((prev) => ({ ...prev, [id]: "" }));
      setOverrides((prev) => ({ ...prev, [id]: column.stage as SalesStage }));
      const ok = await onStage(id, column.stage as SalesStage);
      if (!ok) {
        setPlacements((prev) => ({ ...prev, [id]: previousPlacement }));
        setOverrides((prev) => ({ ...prev, [id]: previousStage }));
        return false;
      }
      try {
        await placeOnColumn(id, "");
      } catch {
        return true;
      }
      return true;
    }
    if (leavingNew && previousStage === "new_lead") {
      setOverrides((prev) => ({ ...prev, [id]: "qualification" }));
      const ok = await onStage(id, "qualification");
      if (!ok) {
        setOverrides((prev) => ({ ...prev, [id]: previousStage }));
        return false;
      }
    }
    setPlacements((prev) => ({ ...prev, [id]: columnId }));
    try {
      await placeOnColumn(id, columnId);
      return true;
    } catch {
      setPlacements((prev) => ({ ...prev, [id]: previousPlacement }));
      return false;
    }
  }

  function togglePhase(id: string) {
    if (phaseIsLocked(id)) return;
    const hidden = new Set(boardSettings.current.hidden);
    if (hidden.has(id)) {
      hidden.delete(id);
    } else if (visibleColumns.length <= 1) {
      setPhaseNote("Keep at least one phase on the pipeline.");
      return;
    } else {
      hidden.add(id);
    }
    setPhaseNote("");
    saveBoard({ hidden: [...hidden] });
  }

  function deletePhase(id: string) {
    if (phaseIsLocked(id)) return;
    const column = columns.find((item) => item.id === id);
    if (!column) return;
    const count = open.filter((row) => columnIdOf(row) === id).length;
    if (count > 0) {
      setPhaseNote(`Move the leads out of ${column.label} before deleting it.`);
      return;
    }
    if (column.stage) {
      if (hiddenSet.has(id)) {
        setPhaseNote("This phase stays in the list. Use the eye to show it again.");
        return;
      }
      if (visibleColumns.length <= 1) {
        setPhaseNote("Keep at least one phase on the pipeline.");
        return;
      }
      setPhaseNote("");
      saveBoard({ hidden: [...hiddenSet, id] });
      return;
    }
    const phases = { ...boardSettings.current.phases };
    const colors = { ...boardSettings.current.colors };
    delete phases[id];
    delete colors[id];
    setPhaseNote("");
    saveBoard({
      phases,
      colors,
      locked: boardSettings.current.locked.filter((item) => item !== id),
      custom: boardSettings.current.custom.filter((item) => item.id !== id),
      order: boardSettings.current.order.filter((item) => item !== id),
      hidden: boardSettings.current.hidden.filter((item) => item !== id),
    });
  }

  function setPhaseColor(id: string, color: string) {
    if (phaseIsLocked(id) || !PHASE_PALETTE.some((item) => item.id === color)) return;
    setPhaseNote("");
    saveBoard({ colors: { ...boardSettings.current.colors, [id]: color } });
  }

  function setPhaseLock(id: string, locked: boolean) {
    if (id === "won" || id === "lost") return;
    const next = new Set(boardSettings.current.locked);
    if (locked) next.add(id);
    else next.delete(id);
    next.add("won");
    next.add("lost");
    saveBoard({ locked: [...next] });
  }

  function addPhase(label: string) {
    const name = label.trim().slice(0, 40);
    if (!name) return false;
    if (columns.some((column) => column.label.toLowerCase() === name.toLowerCase())) {
      setPhaseNote("That phase is already on the board.");
      return false;
    }
    const id = `phase-${Date.now().toString(36)}`;
    const order = [...boardSettings.current.order];
    const anchor = order.findIndex((item) => item === "won");
    order.splice(anchor < 0 ? order.length : anchor, 0, id);
    setPhaseNote("");
    saveBoard({
      custom: [...boardSettings.current.custom, { id, label: name }],
      order,
      phases: {
        ...boardSettings.current.phases,
        [id]: [{ id: "started", label: "Started this phase" }],
      },
    });
    return true;
  }

  const needle = query.trim().toLowerCase();
  const openLead = open.find((row) => row.id === openId) ?? null;
  const handoffLead = open.find((row) => row.id === handoffId) ?? null;

  useEffect(() => {
    if (handoffId && !handoffLead) setHandoffId(null);
  }, [handoffId, handoffLead]);

  useEffect(() => {
    if (!phasesOpen) return;
    function onPointer(event: PointerEvent) {
      if (!phaseMenuRef.current?.contains(event.target as Node)) setPhasesOpen(false);
    }
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") setPhasesOpen(false);
    }
    window.addEventListener("pointerdown", onPointer);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("pointerdown", onPointer);
      window.removeEventListener("keydown", onKey);
    };
  }, [phasesOpen]);

  useEffect(() => {
    setPlacements((current) => {
      let changed = false;
      const next = { ...current };
      for (const [id, column] of Object.entries(current)) {
        const row = opportunities.find((item) => item.id === id && !item.archived_at);
        const stored = row ? storedBoardColumn(row) : "";
        if (!row || column === stored || (column === "" && !stored)) {
          delete next[id];
          changed = true;
        }
      }
      return changed ? next : current;
    });
  }, [opportunities]);

  function beginColumnDrag(event: DragEvent<HTMLButtonElement>, id: string) {
    if (phaseIsLocked(id)) {
      event.preventDefault();
      return;
    }
    draggingColumn.current = id;
    draggingId.current = null;
    event.dataTransfer.setData("application/x-pipeline-column", id);
    event.dataTransfer.setData("text/plain", `column:${id}`);
    event.dataTransfer.effectAllowed = "move";
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <input
          className="field max-w-xs"
          placeholder="Search leads"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          aria-label="Search leads"
        />
        <button
          type="button"
          className={`btn-outline text-xs ${nudgeOnly ? "border-amber-300 bg-amber-50 text-amber-900" : ""}`}
          aria-pressed={nudgeOnly}
          onClick={() => setNudgeOnly((value) => !value)}
        >
          Nudge
        </button>
        <div ref={phaseMenuRef} className="relative ml-auto">
          <button
            type="button"
            className="btn-outline text-xs"
            aria-expanded={phasesOpen}
            aria-haspopup="menu"
            onClick={() => setPhasesOpen((value) => !value)}
          >
            Add Phase
          </button>
          {phasesOpen ? (
            <PhaseMenu
              columns={columns}
              hidden={hiddenSet}
              note={phaseNote}
              onToggle={togglePhase}
              colors={phaseColors}
              onDelete={deletePhase}
              onColor={setPhaseColor}
              locked={lockedColumns}
              onEdit={(id) => {
                setPresetColumn(id);
                setPhasesOpen(false);
              }}
              onAdd={addPhase}
            />
          ) : null}
        </div>
        <button
          type="button"
          className="btn text-xs"
          aria-expanded={adding}
          onClick={() => setAdding((value) => !value)}
        >
          Add lead
        </button>
      </div>
      {adding ? (
        <AddLeadForm
          onCreate={onCreate}
          onDone={() => setAdding(false)}
        />
      ) : null}
      <div
        ref={scrollerRef}
        className={`pipeline-carousel flex gap-3 overflow-x-auto pb-2 ${pulling ? "cursor-grabbing select-none" : "cursor-grab"}`}
        onPointerDown={(event) => {
          if (event.button !== 0) return;
          const target = event.target as HTMLElement;
          if (target.closest("button, a, input, textarea, select, label")) return;
          const scroller = scrollerRef.current;
          if (!scroller) return;
          const startX = event.clientX;
          const startLeft = scroller.scrollLeft;
          let moved = false;
          const move = (pointer: PointerEvent) => {
            const dx = pointer.clientX - startX;
            if (!moved && Math.abs(dx) < 4) return;
            moved = true;
            pullCards.current = true;
            setPulling(true);
            scroller.scrollLeft = startLeft - dx;
          };
          const up = () => {
            window.removeEventListener("pointermove", move);
            window.removeEventListener("pointerup", up);
            setPulling(false);
            if (moved) {
              const swallow = (click: Event) => {
                click.preventDefault();
                click.stopPropagation();
                window.removeEventListener("click", swallow, true);
              };
              window.addEventListener("click", swallow, true);
              window.setTimeout(() => {
                pullCards.current = false;
              }, 0);
            }
          };
          window.addEventListener("pointermove", move);
          window.addEventListener("pointerup", up);
        }}
      >
        {visibleColumns.map((column) => {
          const rows = open.filter((row) => columnIdOf(row) === column.id);
          const visible = rows.filter((row) => {
            if (!needle) return true;
            const hay = [row.clients?.display_name, row.clients?.company_name, row.title]
              .filter(Boolean)
              .join(" ")
              .toLowerCase();
            return hay.includes(needle);
          });
          const value = rows.reduce((sum, row) => sum + row.estimated_value_cents, 0);
          const isCollapsed = Boolean(collapsed[column.id]);
          const hot = dragOver === column.id;
          return (
            <section
              key={column.id}
              aria-label={column.label}
              onDragOver={(event) => {
                event.preventDefault();
                setDragOver(column.id);
              }}
              onDragLeave={() => setDragOver((current) => (current === column.id ? null : current))}
              onDrop={(event) => {
                event.preventDefault();
                setDragOver(null);
                const plain = event.dataTransfer.getData("text/plain");
                const phase =
                  event.dataTransfer.getData("application/x-pipeline-column") ||
                  (plain.startsWith("column:") ? plain.slice("column:".length) : "") ||
                  draggingColumn.current ||
                  "";
                if (columns.some((item) => item.id === phase)) {
                  reorderColumns(phase, column.id);
                  draggingColumn.current = null;
                  return;
                }
                const id = plain || draggingId.current;
                if (id) void move(id, column.id);
              }}
              className={`flex shrink-0 flex-col overflow-hidden rounded-xl border ${themeFor(column.id, phaseColors).column} ${
                isCollapsed ? "w-28 self-start" : "w-72"
              } ${hot ? "ring-2 ring-zinc-900/20" : ""}`}
            >
              <header className={`px-3 py-2.5 ${isCollapsed ? "" : `border-b ${themeFor(column.id, phaseColors).line}`}`}>
                {isCollapsed ? (
                  <div className="flex flex-col items-stretch gap-2 text-center">
                    <div className="flex items-center gap-1">
                      <PhaseGrip
                        label={column.label}
                        onDragStart={(event) => beginColumnDrag(event, column.id)}
                        onDragEnd={() => {
                          draggingColumn.current = null;
                          setDragOver(null);
                        }}
                      />
                      <h3 className={`min-w-0 flex-1 text-[11px] font-extrabold uppercase tracking-[0.14em] ${themeFor(column.id, phaseColors).title}`}>
                        {column.label}
                      </h3>
                    </div>
                    <p className={`text-xs font-medium tabular-nums ${themeFor(column.id, phaseColors).meta}`}>
                      {rows.length} · {formatCents(value)}
                    </p>
                    <button
                      type="button"
                      className={`rounded-md bg-white/80 px-2 py-1 text-[10px] font-semibold ${themeFor(column.id, phaseColors).meta}`}
                      onClick={() =>
                        setCollapsed((current) => ({ ...current, [column.id]: !current[column.id] }))
                      }
                    >
                      Show
                    </button>
                    <button
                      type="button"
                      className={`text-[10px] font-semibold underline-offset-2 hover:underline ${themeFor(column.id, phaseColors).meta}`}
                      onClick={() => setPresetColumn(column.id)}
                    >
                      Preset
                    </button>
                  </div>
                ) : (
                  <div className="flex items-start gap-1.5">
                    <PhaseGrip
                      label={column.label}
                      onDragStart={(event) => beginColumnDrag(event, column.id)}
                      onDragEnd={() => {
                        draggingColumn.current = null;
                        setDragOver(null);
                      }}
                    />
                    <div className="min-w-0 flex-1">
                    <div className="flex items-start justify-between gap-2">
                      <h3 className={`text-[11px] font-extrabold uppercase tracking-[0.14em] ${themeFor(column.id, phaseColors).title}`}>
                        {column.label}
                      </h3>
                      <span className="flex shrink-0 items-center gap-2">
                        <button
                          type="button"
                          className={`text-[10px] font-semibold underline-offset-2 hover:underline ${themeFor(column.id, phaseColors).meta}`}
                          onClick={() => setPresetColumn(column.id)}
                        >
                          Preset
                        </button>
                        {column.id === "won" || column.id === "lost" ? (
                          <button
                            type="button"
                            className={`text-[10px] font-semibold ${themeFor(column.id, phaseColors).meta}`}
                            onClick={() =>
                              setCollapsed((current) => ({ ...current, [column.id]: !current[column.id] }))
                            }
                          >
                            Hide
                          </button>
                        ) : null}
                      </span>
                    </div>
                    <p className={`mt-1 text-xs font-medium tabular-nums ${themeFor(column.id, phaseColors).meta}`}>
                      {rows.length} · {formatCents(value)}
                    </p>
                    </div>
                  </div>
                )}
              </header>
              {isCollapsed ? null : (
                <div className="flex flex-1 flex-col gap-2 p-2">
                  {visible.length === 0 ? (
                    <p className="px-1 py-4 text-center text-xs text-zinc-400">No leads</p>
                  ) : (
                    <>
                      {slicePhasePage(visible, phasePages[column.id] ?? 0).map((row) => (
                        <LeadCard
                          key={row.id}
                          row={row}
                          stage={stageOf(row)}
                          columnId={columnIdOf(row)}
                          phases={visibleColumns.map((column) => ({ id: column.id, label: column.label }))}
                          dimmed={nudgeOnly && !needsNudge(row)}
                          onDragStart={(id) => {
                            draggingId.current = id;
                            draggingColumn.current = null;
                          }}
                          onSave={onSave}
                          onDelete={onDelete}
                          onStage={onStage}
                          onMove={move}
                          onHeat={(value) => setHeatOverrides((current) => ({ ...current, [row.id]: value }))}
                          onOpen={() => setOpenId(row.id)}
                          onOpenHandoff={() => setHandoffId(row.id)}
                        />
                      ))}
                      <PhaseColumnPagination
                        page={phasePages[column.id] ?? 0}
                        total={visible.length}
                        metaClassName={themeFor(column.id, phaseColors).meta}
                        onPage={(nextPage) =>
                          setPhasePages((current) => ({ ...current, [column.id]: nextPage }))
                        }
                      />
                    </>
                  )}
                </div>
              )}
            </section>
          );
        })}
      </div>
      <PipelineGraphics
        leads={open.map((row) => ({ ...row, stage: stageOf(row), boardColumn: columnIdOf(row) }))}
        columns={visibleColumns}
        colors={phaseColors}
        onOpenClosed={setClosedColumn}
      />
      <PhaseWork
        leads={open.map((row) => ({ ...row, stage: stageOf(row), boardColumn: columnIdOf(row) }))}
        columns={visibleColumns}
        colors={phaseColors}
        presets={presets}
        heats={heatOverrides}
        onOpen={setOpenId}
        onEdit={setPresetColumn}
      />
      {closedColumn ? (
        <ClosedDealsOverlay
          columnId={closedColumn}
          label={columns.find((column) => column.id === closedColumn)?.label ?? (closedColumn === "won" ? "Won" : "Lost")}
          leads={open
            .filter((row) => columnIdOf(row) === closedColumn)
            .map((row) => ({ ...row, stage: stageOf(row) }))}
          onClose={() => setClosedColumn(null)}
          onSaveNote={onNote}
          onDelete={onDelete}
        />
      ) : null}
      {openLead ? (
        <LeadOverlay
          key={openLead.id}
          row={openLead}
          columnId={columnIdOf(openLead)}
          columns={
            visibleColumns.some((column) => column.id === columnIdOf(openLead))
              ? visibleColumns
              : columns.filter((column) => !hiddenSet.has(column.id) || column.id === columnIdOf(openLead))
          }
          presets={presets}
          onClose={() => setOpenId(null)}
          onMove={move}
          onStage={onStage}
          onSave={onSave}
          onDelete={onDelete}
        />
      ) : null}
      {handoffLead ? (
        <ProductionHandoffModal
          row={handoffLead}
          onClose={() => setHandoffId(null)}
          onStartProduction={async (options) => {
            const ok = await onStartProduction(handoffLead.id, options);
            if (ok) {
              setHandoffId(null);
              setOpenId(null);
            }
            return ok;
          }}
          onComplete={() => {
            setHandoffId(null);
            setOpenId(null);
          }}
        />
      ) : null}
      {presetColumn ? (
        <PhasePresetOverlay
          label={columns.find((column) => column.id === presetColumn)?.label ?? "Phase"}
          colorId={themeFor(presetColumn, phaseColors).id}
          locked={phaseIsLocked(presetColumn)}
          fixed={presetColumn === "won" || presetColumn === "lost"}
          items={presets[presetColumn] ?? []}
          onChange={(items) => {
            if (phaseIsLocked(presetColumn)) return;
            savePresets({ ...presets, [presetColumn]: items });
          }}
          onColor={(color) => setPhaseColor(presetColumn, color)}
          onLock={(locked) => setPhaseLock(presetColumn, locked)}
          onClose={() => setPresetColumn(null)}
        />
      ) : null}
    </div>
  );
}

type PhaseTheme = {
  id: string;
  label: string;
  swatch: string;
  column: string;
  line: string;
  title: string;
  meta: string;
  bar: string;
};

const PHASE_PALETTE: PhaseTheme[] = [
  { id: "sky", label: "Sky", swatch: "bg-sky-400", column: "border-sky-200 bg-sky-50", line: "border-sky-200", title: "text-sky-950", meta: "text-sky-800", bar: "bg-sky-300" },
  { id: "violet", label: "Violet", swatch: "bg-violet-400", column: "border-violet-200 bg-violet-50", line: "border-violet-200", title: "text-violet-950", meta: "text-violet-800", bar: "bg-violet-300" },
  { id: "amber", label: "Amber", swatch: "bg-amber-400", column: "border-amber-200 bg-amber-50", line: "border-amber-200", title: "text-amber-950", meta: "text-amber-800", bar: "bg-amber-300" },
  { id: "teal", label: "Teal", swatch: "bg-teal-400", column: "border-teal-200 bg-teal-50", line: "border-teal-200", title: "text-teal-950", meta: "text-teal-800", bar: "bg-teal-300" },
  { id: "rose", label: "Rose", swatch: "bg-rose-400", column: "border-rose-200 bg-rose-50", line: "border-rose-200", title: "text-rose-950", meta: "text-rose-800", bar: "bg-rose-300" },
  { id: "emerald", label: "Emerald", swatch: "bg-emerald-400", column: "border-emerald-200 bg-emerald-50", line: "border-emerald-200", title: "text-emerald-950", meta: "text-emerald-800", bar: "bg-emerald-300" },
  { id: "slate", label: "Slate", swatch: "bg-slate-400", column: "border-slate-200 bg-slate-100", line: "border-slate-200", title: "text-slate-800", meta: "text-slate-600", bar: "bg-slate-300" },
  { id: "indigo", label: "Indigo", swatch: "bg-indigo-400", column: "border-indigo-200 bg-indigo-50", line: "border-indigo-200", title: "text-indigo-950", meta: "text-indigo-800", bar: "bg-indigo-300" },
  { id: "orange", label: "Orange", swatch: "bg-orange-400", column: "border-orange-200 bg-orange-50", line: "border-orange-200", title: "text-orange-950", meta: "text-orange-800", bar: "bg-orange-300" },
  { id: "lime", label: "Lime", swatch: "bg-lime-400", column: "border-lime-200 bg-lime-50", line: "border-lime-200", title: "text-lime-950", meta: "text-lime-800", bar: "bg-lime-300" },
  { id: "fuchsia", label: "Fuchsia", swatch: "bg-fuchsia-400", column: "border-fuchsia-200 bg-fuchsia-50", line: "border-fuchsia-200", title: "text-fuchsia-950", meta: "text-fuchsia-800", bar: "bg-fuchsia-300" },
  { id: "cyan", label: "Cyan", swatch: "bg-cyan-400", column: "border-cyan-200 bg-cyan-50", line: "border-cyan-200", title: "text-cyan-950", meta: "text-cyan-800", bar: "bg-cyan-300" },
];

const DEFAULT_PHASE_COLOR: Record<string, string> = {
  new: "sky",
  qualified: "violet",
  discovery: "amber",
  quote: "teal",
  negotiation: "rose",
  won: "emerald",
  lost: "slate",
};

function shareWidth(part: number, total: number) {
  if (total <= 0 || part <= 0) return "0%";
  return `${(part / total) * 100}%`;
}

const PIPELINE_LEADS_PER_PAGE = 10;
const PHASE_WORK_LEADS_PER_PAGE = 12;

function phasePageCount(total: number, pageSize: number) {
  if (total <= 0) return 1;
  return Math.ceil(total / pageSize);
}

function clampPhasePage(page: number, total: number, pageSize: number) {
  return Math.min(Math.max(0, page), phasePageCount(total, pageSize) - 1);
}

function slicePhasePage<T>(items: T[], page: number, pageSize = PIPELINE_LEADS_PER_PAGE): T[] {
  const safePage = clampPhasePage(page, items.length, pageSize);
  const start = safePage * pageSize;
  return items.slice(start, start + pageSize);
}

function PhaseColumnPagination({
  page,
  total,
  onPage,
  pageSize = PIPELINE_LEADS_PER_PAGE,
  metaClassName = "text-zinc-600",
}: {
  page: number;
  total: number;
  onPage: (page: number) => void;
  pageSize?: number;
  metaClassName?: string;
}) {
  const pages = phasePageCount(total, pageSize);
  if (pages <= 1) return null;

  const safePage = clampPhasePage(page, total, pageSize);
  const from = safePage * pageSize + 1;
  const to = Math.min(total, (safePage + 1) * pageSize);

  return (
    <div
      className={`flex items-center justify-between gap-2 border-t border-black/5 pt-2 ${metaClassName}`}
    >
      <button
        type="button"
        className="rounded-md bg-white/90 px-2 py-1 text-[10px] font-semibold text-zinc-800 shadow-sm ring-1 ring-zinc-200/80 disabled:cursor-not-allowed disabled:opacity-40"
        disabled={safePage <= 0}
        onClick={() => onPage(safePage - 1)}
      >
        Prev
      </button>
      <p className="text-center text-[10px] font-medium tabular-nums">
        {from}–{to} of {total}
        <span className="mx-1 text-zinc-400">·</span>
        {safePage + 1}/{pages}
      </p>
      <button
        type="button"
        className="rounded-md bg-white/90 px-2 py-1 text-[10px] font-semibold text-zinc-800 shadow-sm ring-1 ring-zinc-200/80 disabled:cursor-not-allowed disabled:opacity-40"
        disabled={safePage >= pages - 1}
        onClick={() => onPage(safePage + 1)}
      >
        Next
      </button>
    </div>
  );
}

function PipelineGraphics({
  leads,
  columns: pipelineColumns,
  colors: phaseColors,
  onOpenClosed,
}: {
  leads: Array<PipelineLead & { boardColumn: string }>;
  columns: BoardColumn[];
  colors: Record<string, string>;
  onOpenClosed: (columnId: "won" | "lost") => void;
}) {
  const visibleIds = new Set(pipelineColumns.map((column) => column.id));
  const columns = pipelineColumns.map((column) => {
    const rows = leads.filter((row) => row.boardColumn === column.id);
    return {
      ...column,
      count: rows.length,
      value: rows.reduce((sum, row) => sum + row.estimated_value_cents, 0),
    };
  });
  const openColumns = columns.filter((column) => column.id !== "won" && column.id !== "lost");
  const closedColumns = columns.filter((column) => column.id === "won" || column.id === "lost");
  const live = leads.filter(
    (row) => visibleIds.has(row.boardColumn) && row.boardColumn !== "won" && row.boardColumn !== "lost"
  );
  const total = live.length;
  const totalValue = live.reduce((sum, row) => sum + row.estimated_value_cents, 0);
  const followUps = leads.filter((row) => row.follow_up_on && row.follow_up_on <= todayIso()).length;
  const stale = leads.filter((row) => daysInStage(row.updated_at) >= 7).length;
  const nudge = leads.filter(needsNudge).length;
  const sources = Object.entries(
    leads.reduce<Record<string, number>>((counts, row) => {
      const label = SOURCE_LABELS[row.source] ?? (row.source || "Unknown");
      counts[label] = (counts[label] ?? 0) + 1;
      return counts;
    }, {})
  ).sort((a, b) => b[1] - a[1]);

  return (
    <section className="overflow-hidden rounded-lg border border-zinc-200 bg-white">
      <div className="grid sm:grid-cols-[11rem_1fr]">
        <div className="flex flex-col justify-between gap-3 border-b border-zinc-200 bg-zinc-100 px-4 py-3 sm:border-r sm:border-b-0">
          <div>
            <p className="text-[11px] font-extrabold uppercase tracking-[0.14em] text-zinc-500">Open</p>
            <p className="mt-1 text-3xl font-bold leading-none tabular-nums text-zinc-900">{total}</p>
            <p className="mt-1 text-sm font-semibold tabular-nums text-zinc-900">{formatCents(totalValue)}</p>
          </div>
          <p className="text-[10px] font-medium leading-tight text-zinc-500">
            {nudge} need a nudge
            <span className="mt-1 block">
              {followUps} follow-ups · {stale} sitting 7+ days
            </span>
          </p>
        </div>
        <div className="px-4 py-3">
          <div className="flex h-2 overflow-hidden rounded-full bg-zinc-100">
            {openColumns.map((column) => (
              <div
                key={column.id}
                className={themeFor(column.id, phaseColors).bar}
                style={{ width: shareWidth(column.count, total) }}
              />
            ))}
          </div>
          <div className="mt-3 grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-3">
            {openColumns.map((column) => (
              <div key={column.id}>
                <div className="flex items-center gap-1.5">
                  <span className={`h-2 w-2 shrink-0 rounded-full ${themeFor(column.id, phaseColors).bar}`} />
                  <p className="text-[11px] font-extrabold uppercase tracking-wide text-zinc-900">
                    {column.label}
                  </p>
                </div>
                <p className="mt-1 text-sm font-bold tabular-nums text-zinc-900">{column.count}</p>
                <p className="text-[10px] font-medium tabular-nums text-zinc-500">{formatCents(column.value)}</p>
              </div>
            ))}
          </div>
          <div className="mt-3 grid grid-cols-2 gap-2">
            {closedColumns.map((column) => (
              <button
                key={column.id}
                type="button"
                className={`rounded-lg border px-3 py-2.5 text-left ${themeFor(column.id, phaseColors).column}`}
                onClick={() => onOpenClosed(column.id === "lost" ? "lost" : "won")}
              >
                <p className={`text-[11px] font-extrabold uppercase tracking-wide ${themeFor(column.id, phaseColors).title}`}>
                  {column.label}
                </p>
                <p className={`mt-1 text-lg font-semibold tabular-nums leading-none ${themeFor(column.id, phaseColors).title}`}>
                  {column.count}
                </p>
                <p className={`mt-1 text-[11px] font-medium tabular-nums ${themeFor(column.id, phaseColors).meta}`}>
                  {formatCents(column.value)}
                </p>
              </button>
            ))}
          </div>
        </div>
      </div>
      <div className="border-t border-zinc-200 px-4 py-3">
        <p className="text-[11px] font-extrabold uppercase tracking-[0.14em] text-zinc-500">Sources</p>
        {sources.length === 0 ? (
          <p className="mt-2 text-xs text-zinc-400">No leads yet.</p>
        ) : (
          <>
            <div className="mt-2 flex h-2 overflow-hidden rounded-full bg-zinc-100">
              {sources.map(([label, count], index) => (
                <div
                  key={label}
                  className={index % 2 === 0 ? "bg-zinc-800" : "bg-zinc-400"}
                  style={{ width: shareWidth(count, total) }}
                />
              ))}
            </div>
            <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1">
              {sources.map(([label, count], index) => (
                <p key={label} className="flex items-center gap-1.5 text-[11px] font-medium text-zinc-600">
                  <span className={`h-2 w-2 rounded-full ${index % 2 === 0 ? "bg-zinc-800" : "bg-zinc-400"}`} />
                  {label}
                  <span className="tabular-nums text-zinc-900">{count}</span>
                </p>
              ))}
            </div>
          </>
        )}
      </div>
    </section>
  );
}

function phaseChecklist(row: PipelineLead, columnId: string, presets: Record<string, CheckItem[]>) {
  const meta = pipelineMeta(row);
  const items =
    meta.tasks[columnId] ??
    presets[columnId] ??
    (columnId in STAGE_CHECKS ? STAGE_CHECKS[columnId as PipelineColumnId] : []);
  return { items, done: new Set(meta.checks[columnId] ?? []) };
}

function PhaseWork({
  leads,
  columns,
  colors: phaseColors,
  presets,
  heats,
  onOpen,
  onEdit,
}: {
  leads: Array<PipelineLead & { boardColumn: string }>;
  columns: BoardColumn[];
  colors: Record<string, string>;
  presets: Record<string, CheckItem[]>;
  heats: Record<string, number>;
  onOpen: (id: string) => void;
  onEdit: (columnId: string) => void;
}) {
  const presetFor = (columnId: string) =>
    presets[columnId] ??
    (columnId in STAGE_CHECKS ? STAGE_CHECKS[columnId as PipelineColumnId] : []);

  return (
    <section className="overflow-hidden rounded-lg border border-zinc-200 bg-white" data-phase-work>
      <div className="border-b border-zinc-200 px-4 py-3">
        <p className="text-[11px] font-extrabold uppercase tracking-[0.14em] text-zinc-500">Phase work</p>
        <p className="mt-1 text-sm text-zinc-600">Each phase, the jobs in it, and the checklist to finish.</p>
      </div>
      <div className="flex flex-col gap-2 p-3">
        {columns.map((column) => {
          const theme = themeFor(column.id, phaseColors);
          const rows = leads.filter((row) => row.boardColumn === column.id);
          const lists = rows.map((row) => phaseChecklist(row, column.id, presets));
          const total = lists.reduce((sum, list) => sum + list.items.length, 0);
          const finished = lists.reduce(
            (sum, list) => sum + list.items.filter((item) => list.done.has(item.id)).length,
            0
          );
          const checklist = rows.length === 0 ? presetFor(column.id) : [];
          return (
            <PhaseRow
              key={column.id}
              column={column}
              theme={theme}
              rows={rows}
              lists={lists}
              finished={finished}
              total={total}
              checklist={checklist}
              heats={heats}
              onOpen={onOpen}
              onEdit={onEdit}
            />
          );
        })}
      </div>
    </section>
  );
}

function PhaseRow({
  column,
  theme,
  rows,
  lists,
  finished,
  total,
  checklist,
  heats,
  onOpen,
  onEdit,
}: {
  column: BoardColumn;
  theme: { column: string; title: string; meta: string; bar: string };
  rows: Array<PipelineLead & { boardColumn: string }>;
  lists: Array<{ items: CheckItem[]; done: Set<string> }>;
  finished: number;
  total: number;
  checklist: CheckItem[];
  heats: Record<string, number>;
  onOpen: (id: string) => void;
  onEdit: (columnId: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [page, setPage] = useState(0);

  useEffect(() => {
    setPage(0);
  }, [column.id, rows.length]);

  const pagedRows = slicePhasePage(rows, page, PHASE_WORK_LEADS_PER_PAGE);

  return (
    <article className={`flex flex-col gap-3 rounded-lg border px-3 py-2 ${theme.column}`}>
      <div className="flex items-center gap-3">
        <button
          type="button"
          className="flex w-36 shrink-0 items-center gap-1.5 text-left"
          aria-expanded={open}
          aria-label={open ? `Collapse ${column.label}` : `Expand ${column.label}`}
          onClick={() => setOpen((value) => !value)}
        >
          <AdminIcon name="chevron-down" size={13} className={`shrink-0 text-zinc-500 transition-transform ${open ? "rotate-180" : ""}`} />
          <span className="min-w-0">
            <span className={`block text-[11px] font-extrabold uppercase tracking-wide ${theme.title}`}>{column.label}</span>
            <span className={`block text-[11px] font-medium tabular-nums ${theme.meta}`}>
              {rows.length === 1 ? "1 job" : `${rows.length} jobs`}
              {" · "}
              {rows.length === 0 ? "—" : `${finished}/${total}`}
            </span>
          </span>
        </button>
        <div className="h-1.5 w-16 shrink-0 overflow-hidden rounded-full bg-white/80">
          <div
            className={`h-full ${theme.bar}`}
            style={{ width: total > 0 ? `${Math.round((finished / total) * 100)}%` : "0%" }}
          />
        </div>
        {open || rows.length === 0 ? <span className="min-w-0 flex-1" /> : (
          <ul className="flex min-w-0 flex-1 items-center gap-2 overflow-x-auto">
            {rows.map((row) => {
              const details = jobDraft(row);
              const fahrenheit = heats[row.id] ?? leadHeat(row);
              const shade = heatShade(fahrenheit);
              return (
                <li key={row.id} className="shrink-0">
                  <button
                    type="button"
                    className="rounded-md border px-2 py-1 text-left text-[11px] font-semibold text-zinc-900"
                    style={{ backgroundColor: shade.background, borderColor: shade.border }}
                    onClick={() => onOpen(row.id)}
                  >
                    {details.name || "Client"}
                    <span className="ml-1.5 font-medium tabular-nums text-zinc-700">{fahrenheit}°F</span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
        <button
          type="button"
          className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-zinc-500 hover:bg-white hover:text-zinc-900"
          aria-label={`Edit ${column.label} tasks`}
          onClick={() => onEdit(column.id)}
        >
          <AdminIcon name="pencil" size={14} />
        </button>
      </div>
      {open && rows.length === 0 ? (
        <ul className="flex flex-wrap gap-x-4 gap-y-2">
          {checklist.map((item) => (
            <li key={item.id} className="flex items-center gap-1.5 text-[12px] text-zinc-600">
              <span className="h-2 w-2 shrink-0 rounded-full border border-zinc-400 bg-white" />
              <span>{item.label}</span>
            </li>
          ))}
        </ul>
      ) : null}
      {open && rows.length > 0 ? (
        <>
          <ul className="grid grid-cols-[repeat(auto-fit,minmax(11rem,1fr))] gap-3">
            {pagedRows.map((row) => {
              const index = rows.findIndex((item) => item.id === row.id);
              return (
                <PhaseJob
                  key={row.id}
                  row={row}
                  fahrenheit={heats[row.id] ?? leadHeat(row)}
                  items={lists[index]?.items ?? []}
                  done={lists[index]?.done ?? new Set()}
                  onOpen={onOpen}
                />
              );
            })}
          </ul>
          <PhaseColumnPagination
            page={page}
            total={rows.length}
            pageSize={PHASE_WORK_LEADS_PER_PAGE}
            onPage={setPage}
          />
        </>
      ) : null}
    </article>
  );
}

function PhaseJob({
  row,
  fahrenheit,
  items,
  done,
  onOpen,
}: {
  row: PipelineLead;
  fahrenheit: number;
  items: CheckItem[];
  done: Set<string>;
  onOpen: (id: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const details = jobDraft(row);
  const title = details.title || "Untitled project";
  const doneCount = items.filter((item) => done.has(item.id)).length;
  const shade = heatShade(fahrenheit);

  return (
    <li className="min-w-0 rounded-md border" style={{ backgroundColor: shade.background, borderColor: shade.border }}>
      <div className="flex items-center gap-1 px-2 py-1.5">
        <button
          type="button"
          className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded text-zinc-500 hover:bg-white hover:text-zinc-900"
          aria-expanded={open}
          aria-label={open ? `Collapse ${title}` : `Expand ${title}`}
          onClick={() => setOpen((value) => !value)}
        >
          <AdminIcon name="chevron-down" size={13} className={`transition-transform ${open ? "rotate-180" : ""}`} />
        </button>
        <button type="button" className="min-w-0 flex-1 text-left" onClick={() => onOpen(row.id)}>
          <span className="flex items-baseline justify-between gap-2">
            <span className="truncate text-[13px] font-semibold text-zinc-900">{details.name || "Client"}</span>
            <span className="shrink-0 text-[11px] font-semibold tabular-nums text-zinc-700">
              {doneCount}/{items.length}
            </span>
          </span>
          <span className="mt-0.5 flex items-baseline justify-between gap-2">
            <span className="min-w-0 truncate text-[11px] text-zinc-500">{title}</span>
            <span className="shrink-0 text-[11px] font-semibold tabular-nums text-zinc-800">{fahrenheit}°F</span>
          </span>
        </button>
      </div>
      {open ? (
        <ul className="space-y-1 px-2.5 pb-2 pl-9">
          {items.map((item) => {
            const complete = done.has(item.id);
            return (
              <li key={item.id} className="flex items-start gap-2 text-[12px]">
                <span
                  className={`mt-0.5 inline-flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-full border text-[9px] ${
                    complete
                      ? "border-zinc-900 bg-zinc-900 text-white"
                      : "border-zinc-300 bg-white text-transparent"
                  }`}
                  aria-hidden
                >
                  ✓
                </span>
                <span className={complete ? "text-zinc-400 line-through" : "text-zinc-700"}>{item.label}</span>
              </li>
            );
          })}
        </ul>
      ) : null}
    </li>
  );
}

function closedStamp(row: PipelineLead) {
  const events = (row.opportunity_stage_events ?? [])
    .filter((event) => event.to_stage === row.stage && event.created_at)
    .sort((left, right) => String(right.created_at).localeCompare(String(left.created_at)));
  return events[0]?.created_at || row.updated_at;
}

function recordedReason(row: PipelineLead) {
  const events = (row.opportunity_stage_events ?? [])
    .filter((event) => event.to_stage === row.stage && event.reason && event.reason !== "Created")
    .sort((left, right) => String(right.created_at).localeCompare(String(left.created_at)));
  return events[0]?.reason?.trim() ?? "";
}

function savedOutcomeNote(row: PipelineLead) {
  const intake = row.intake;
  const pipeline =
    intake && typeof intake.pipeline === "object" && intake.pipeline && !Array.isArray(intake.pipeline)
      ? (intake.pipeline as { note?: unknown })
      : null;
  return String(pipeline?.note ?? "").trim();
}

function formatClosedDate(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

function ClosedDealNote({
  row,
  zebra,
  onSaveNote,
  onDelete,
}: {
  row: PipelineLead;
  zebra: boolean;
  onSaveNote: (id: string, note: string) => Promise<boolean>;
  onDelete: (id: string) => Promise<boolean>;
}) {
  const stored = savedOutcomeNote(row);
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState(stored || recordedReason(row));
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [status, setStatus] = useState("");
  const details = jobDraft(row);
  const name = details.name || "Client";
  const title = details.title || "Untitled project";
  const reason = stored || recordedReason(row);

  return (
    <li className={zebra ? "bg-zinc-50" : "bg-white"}>
      <div className="flex items-center gap-2 px-3 py-2.5">
        <button
          type="button"
          className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-zinc-500 hover:bg-zinc-200/70 hover:text-zinc-900"
          aria-expanded={open}
          aria-label={open ? `Collapse ${title}` : `Expand ${title}`}
          onClick={() => setOpen((value) => !value)}
        >
          <AdminIcon name="chevron-down" size={14} className={`transition-transform ${open ? "rotate-180" : ""}`} />
        </button>
        <button type="button" className="min-w-0 flex-1 text-left" onClick={() => setOpen((value) => !value)}>
          <span className="flex items-baseline justify-between gap-3">
            <span className="truncate text-sm font-semibold text-zinc-900">{name}</span>
            <span className="shrink-0 text-sm font-semibold tabular-nums text-zinc-900">
              {formatCents(row.estimated_value_cents)}
            </span>
          </span>
          <span className="mt-0.5 flex items-baseline justify-between gap-3 text-xs text-zinc-500">
            <span className="truncate">
              {title}
              {details.company ? ` · ${details.company}` : ""}
            </span>
            <span className="shrink-0">{formatClosedDate(closedStamp(row))}</span>
          </span>
        </button>
        <button
          type="button"
          className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-zinc-500 hover:bg-red-50 hover:text-red-600 disabled:opacity-60"
          aria-label={`Delete ${title}`}
          disabled={deleting}
          onClick={() => {
            if (!window.confirm(`Delete ${title}?`)) return;
            setDeleting(true);
            void onDelete(row.id).finally(() => setDeleting(false));
          }}
        >
          <AdminIcon name="trash" size={14} />
        </button>
      </div>
      {open ? (
        <div className="space-y-3 border-t border-zinc-200 px-3 py-3 pl-12">
          <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-xs">
            <div>
              <dt className="font-semibold uppercase tracking-wide text-zinc-400">Email</dt>
              <dd className="mt-0.5 truncate text-zinc-800">{details.email || "—"}</dd>
            </div>
            <div>
              <dt className="font-semibold uppercase tracking-wide text-zinc-400">Phone</dt>
              <dd className="mt-0.5 text-zinc-800">{details.phone || "—"}</dd>
            </div>
            <div>
              <dt className="font-semibold uppercase tracking-wide text-zinc-400">Source</dt>
              <dd className="mt-0.5 text-zinc-800">{SOURCE_LABELS[row.source] ?? (row.source || "—")}</dd>
            </div>
            <div>
              <dt className="font-semibold uppercase tracking-wide text-zinc-400">Budget</dt>
              <dd className="mt-0.5 text-zinc-800">{details.budget || "—"}</dd>
            </div>
          </dl>
          {reason && reason !== note ? (
            <p className="text-xs text-zinc-500">Recorded: {reason}</p>
          ) : null}
          <label className="block">
            <span className="text-[11px] font-semibold uppercase tracking-wide text-zinc-500">Reason</span>
            <textarea
              className="field mt-1 min-h-20 resize-y"
              value={note}
              onChange={(event) => {
                setNote(event.target.value);
                setStatus("");
              }}
              placeholder="Why this deal closed"
            />
          </label>
          <div className="flex items-center gap-2">
            <button
              type="button"
              className="btn text-xs"
              disabled={saving || note.trim() === stored}
              onClick={() => {
                setSaving(true);
                setStatus("");
                void onSaveNote(row.id, note).then((ok) => {
                  setSaving(false);
                  setStatus(ok ? "Saved" : "Could not save the note.");
                });
              }}
            >
              {saving ? "Saving…" : "Save note"}
            </button>
            {status ? (
              <p className={`text-xs ${status === "Saved" ? "text-emerald-700" : "text-red-600"}`}>{status}</p>
            ) : null}
          </div>
        </div>
      ) : null}
    </li>
  );
}

function ClosedDealsOverlay({
  columnId,
  label,
  leads,
  onClose,
  onSaveNote,
  onDelete,
}: {
  columnId: "won" | "lost";
  label: string;
  leads: PipelineLead[];
  onClose: () => void;
  onSaveNote: (id: string, note: string) => Promise<boolean>;
  onDelete: (id: string) => Promise<boolean>;
}) {
  const [page, setPage] = useState(0);

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") onClose();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  useEffect(() => {
    setPage(0);
  }, [columnId, leads.length]);

  const pagedLeads = slicePhasePage(leads, page);

  const totalCents = leads.reduce((sum, row) => sum + row.estimated_value_cents, 0);
  const currency = leads.find((row) => row.currency)?.currency;

  const overlay = (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-zinc-950/40 p-4 sm:p-8"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="closed-deals-title"
        className="my-auto w-full max-w-lg rounded-2xl border border-zinc-200 bg-white shadow-xl"
        onClick={(event) => event.stopPropagation()}
      >
        <header className="flex items-start justify-between gap-4 border-b border-zinc-200 px-5 py-4">
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-zinc-500">
              {columnId === "won" ? "Won" : "Lost"}
            </p>
            <h2 id="closed-deals-title" className="mt-1 text-lg font-semibold text-zinc-900">
              {label}
            </h2>
            <p className="mt-1 text-sm text-zinc-500">
              {leads.length} {leads.length === 1 ? "deal" : "deals"}
            </p>
          </div>
          <div className="rounded-lg border border-zinc-200 bg-zinc-50 px-3 py-2 text-right">
            <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-zinc-400">Total</p>
            <p className="mt-1 text-base font-semibold tabular-nums text-zinc-900">
              {formatCents(totalCents, currency)}
            </p>
          </div>
          <button type="button" className="btn-outline text-xs" onClick={onClose}>
            Close
          </button>
        </header>
        <div className="px-5 py-4">
          {leads.length === 0 ? (
            <p className="text-sm text-zinc-500">No {label.toLowerCase()} deals.</p>
          ) : (
            <>
              <ul className="divide-y divide-zinc-200 overflow-hidden rounded-lg border border-zinc-200">
                {pagedLeads.map((row, index) => (
                  <ClosedDealNote
                    key={row.id}
                    row={row}
                    zebra={index % 2 === 1}
                    onSaveNote={onSaveNote}
                    onDelete={onDelete}
                  />
                ))}
              </ul>
              <div className="mt-3">
                <PhaseColumnPagination page={page} total={leads.length} onPage={setPage} />
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );

  if (typeof document === "undefined") return null;
  return createPortal(overlay, document.body);
}

function isImageMime(mime: string, name: string) {
  if (mime.startsWith("image/")) return true;
  return /\.(webp|png|jpe?g|gif|avif|svg)$/i.test(name);
}

function isPdfMime(mime: string, name: string) {
  if (mime === "application/pdf") return true;
  return name.toLowerCase().endsWith(".pdf");
}

function downloadLocalFile(file: File) {
  const url = URL.createObjectURL(file);
  const link = document.createElement("a");
  link.href = url;
  link.download = file.name;
  link.click();
  URL.revokeObjectURL(url);
}

function LocalFilePreviewModal({
  file,
  onClose,
}: {
  file: File;
  onClose: () => void;
}) {
  const [objectUrl, setObjectUrl] = useState<string | null>(null);

  useEffect(() => {
    const url = URL.createObjectURL(file);
    setObjectUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") onClose();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const image = isImageMime(file.type, file.name);
  const pdf = isPdfMime(file.type, file.name);

  return createPortal(
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center bg-zinc-950/50 p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={file.name}
        className="flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-zinc-200 bg-white shadow-xl"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-3 border-b border-zinc-200 px-4 py-3">
          <div className="min-w-0">
            <h2 className="truncate text-sm font-semibold text-zinc-900">{file.name}</h2>
            <p className="text-xs text-zinc-500">{formatBytes(file.size)}</p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              className="btn-outline text-xs"
              onClick={() => downloadLocalFile(file)}
            >
              Download
            </button>
            <button type="button" className="btn-outline text-xs" onClick={onClose}>
              Close
            </button>
          </div>
        </div>
        <div className="min-h-[200px] flex-1 overflow-auto bg-zinc-50 p-4">
          {image && objectUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={objectUrl}
              alt={file.name}
              className="mx-auto max-h-[70vh] max-w-full rounded-lg object-contain"
            />
          ) : pdf && objectUrl ? (
            <iframe title={file.name} src={objectUrl} className="h-[70vh] w-full rounded-lg bg-white" />
          ) : (
            <div className="flex flex-col items-center justify-center gap-3 py-12 text-center text-sm text-zinc-600">
              <AdminIcon name="documents" size={32} />
              <p>Preview is not available for this file type.</p>
              <button
                type="button"
                className="btn text-xs"
                onClick={() => downloadLocalFile(file)}
              >
                Download file
              </button>
            </div>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
}

function AddLeadFileThumb({
  file,
  onOpen,
}: {
  file: File;
  onOpen: () => void;
}) {
  const [thumbUrl, setThumbUrl] = useState<string | null>(null);

  useEffect(() => {
    if (!isImageMime(file.type, file.name)) {
      setThumbUrl(null);
      return;
    }
    const url = URL.createObjectURL(file);
    setThumbUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  return (
    <button
      type="button"
      className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-md border border-zinc-200 bg-zinc-50 hover:border-zinc-300"
      onClick={onOpen}
      aria-label={`Preview ${file.name}`}
    >
      {thumbUrl ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={thumbUrl} alt="" className="h-full w-full object-cover" />
      ) : (
        <AdminIcon name="documents" size={18} />
      )}
    </button>
  );
}

function AddLeadForm({
  onCreate,
  onDone,
}: {
  onCreate: PipelineBoardProps["onCreate"];
  onDone: () => void;
}) {
  const [saving, setSaving] = useState(false);
  const [files, setFiles] = useState<File[]>([]);
  const [error, setError] = useState("");
  const [createdId, setCreatedId] = useState<string | null>(null);
  const [heatF, setHeatF] = useState(66);
  const [previewFile, setPreviewFile] = useState<File | null>(null);
  const [assignees, setAssignees] = useState<PipelineAssignee[]>([]);
  const [assigneeId, setAssigneeId] = useState("");
  const [socialPlatform, setSocialPlatform] = useState<(typeof SOCIAL_PLATFORMS)[number]["id"]>(
    "instagram"
  );
  const [phone, setPhone] = useState("");

  useEffect(() => {
    let cancelled = false;
    void fetchPipelineAssignees()
      .then((people) => {
        if (cancelled) return;
        setAssignees(people);
        setAssigneeId((current) => current || MASTER_PIPELINE_ASSIGNEE.id);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  function addFiles(list: File[]) {
    setFiles((current) => [...current, ...list].slice(0, 20));
  }

  return createPortal(
    <div
      className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-zinc-950/40 p-4 sm:p-8"
      onClick={onDone}
    >
      <form
        className="w-full max-w-lg space-y-3 rounded-2xl border border-zinc-200 bg-white p-5 shadow-xl"
        onClick={(event) => event.stopPropagation()}
        onSubmit={(event) => {
          event.preventDefault();
          const form = new FormData(event.currentTarget);
          setSaving(true);
          setError("");
          void (async () => {
            const assignee = assignees.find((person) => person.id === assigneeId);
            const id = createdId ?? (await onCreate({
              displayName: String(form.get("displayName") ?? ""),
              title: String(form.get("title") ?? ""),
              email: String(form.get("email") ?? ""),
              phone,
              address: String(form.get("address") ?? ""),
              website: String(form.get("website") ?? ""),
              socialPlatform: String(form.get("socialPlatform") ?? socialPlatform),
              socialHandle: String(form.get("socialHandle") ?? ""),
              ownerProfileId: assigneeId,
              assigneeName: assignee?.name ?? "",
              source: String(form.get("source") ?? "manual"),
              temperatureF: String(heatF),
            }))?.opportunityId ?? null;
            if (!id) {
              setSaving(false);
              setError("Could not add this lead.");
              return;
            }
            setCreatedId(id);
            try {
              for (const file of files) {
                const session = await storageFetch<
                  | { alreadyDone: true }
                  | { alreadyDone: false; sessionId: string; signedUrl: string }
                >("/api/storage/upload/init", {
                  method: "POST",
                  body: JSON.stringify({
                    filename: file.name,
                    size: file.size,
                    mime: file.type,
                    entityType: "lead",
                    entityId: id,
                    visibility: "internal",
                    idempotencyKey: crypto.randomUUID(),
                  }),
                });
                if (!session.alreadyDone) {
                  await putSigned(session.signedUrl, file, () => undefined);
                  await storageFetch("/api/storage/upload/finalize", {
                    method: "POST",
                    body: JSON.stringify({ sessionId: session.sessionId }),
                  });
                }
              }
              onDone();
            } catch (uploadError) {
              setError(uploadError instanceof Error ? uploadError.message : "The lead was saved, but a file did not upload.");
            } finally {
              setSaving(false);
            }
          })();
        }}
      >
        <div>
          <h2 className="text-lg font-semibold text-zinc-900">New lead</h2>
          <p className="text-sm text-zinc-500">Add the lead, then attach files for this record.</p>
        </div>
        <input name="displayName" required className="field" placeholder="Name" aria-label="Lead name" disabled={saving || Boolean(createdId)} />
        <input name="title" required className="field" placeholder="Project" aria-label="Project" disabled={saving || Boolean(createdId)} />
        <div className="flex min-w-0 items-stretch gap-2">
          <input
            name="email"
            type="email"
            className="field min-w-0 flex-1 basis-0"
            placeholder="Email"
            aria-label="Email"
            disabled={saving || Boolean(createdId)}
          />
          <input
            name="phone"
            type="tel"
            inputMode="tel"
            autoComplete="tel"
            className="field min-w-0 flex-1 basis-0"
            placeholder="(555) 555-5555"
            aria-label="Phone"
            value={phone}
            disabled={saving || Boolean(createdId)}
            onChange={(event) => setPhone(formatPhoneNumber(event.target.value))}
          />
        </div>
        <input
          name="address"
          className="field"
          placeholder="Street address, city, state"
          aria-label="Address"
          disabled={saving || Boolean(createdId)}
        />
        <input
          name="website"
          className="field"
          placeholder="Website or Google Business / Maps link"
          aria-label="Website or Google link"
          disabled={saving || Boolean(createdId)}
        />
        <div className="flex min-w-0 items-stretch gap-2">
          <div className="w-[8.75rem] shrink-0 sm:w-[9.25rem]">
            <select
              name="socialPlatform"
              className="select-field h-full"
              aria-label="Social platform"
              value={socialPlatform}
              disabled={saving || Boolean(createdId)}
              onChange={(event) =>
                setSocialPlatform(event.target.value as (typeof SOCIAL_PLATFORMS)[number]["id"])
              }
            >
              {SOCIAL_PLATFORMS.map((platform) => (
                <option key={platform.id} value={platform.id}>
                  {platform.label}
                </option>
              ))}
            </select>
          </div>
          <input
            name="socialHandle"
            className="field min-w-0 flex-1 basis-0"
            placeholder="@handle or profile URL"
            aria-label="Social media handle"
            disabled={saving || Boolean(createdId)}
          />
        </div>
        <label className="block text-xs font-medium text-zinc-600">
          Assign to
          <select
            className="select-field mt-1"
            aria-label="Team member"
            value={assigneeId}
            disabled={saving || Boolean(createdId) || assignees.length === 0}
            onChange={(event) => setAssigneeId(event.target.value)}
          >
            {assignees.length === 0 ? (
              <option value="">Loading team…</option>
            ) : (
              assignees.map((person) => (
                <option key={person.id} value={person.id}>
                  {person.name}
                </option>
              ))
            )}
          </select>
        </label>
        <HeatSlider value={heatF} onChange={setHeatF} disabled={saving || Boolean(createdId)} />
        <label className="block text-xs font-medium text-zinc-600">
          Form of Communication
          <select
            name="source"
            className="select-field mt-1"
            aria-label="Form of communication"
            defaultValue="manual"
            disabled={saving || Boolean(createdId)}
          >
            {SOURCE_OPTIONS.map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <div
          className="rounded-lg border border-dashed border-zinc-300 px-3 py-4 text-center text-xs text-zinc-500"
          onDragOver={(event) => event.preventDefault()}
          onDrop={(event) => {
            event.preventDefault();
            addFiles(Array.from(event.dataTransfer.files ?? []));
          }}
        >
          Drop files for this lead
          <label className="mt-2 block cursor-pointer font-medium text-zinc-700">
            Browse
            <input
              type="file"
              multiple
              className="sr-only"
              disabled={saving}
              onChange={(event) => {
                addFiles(Array.from(event.target.files ?? []));
                event.target.value = "";
              }}
            />
          </label>
        </div>
        {files.length ? (
          <ul className="divide-y divide-zinc-100 rounded-xl border border-zinc-200 text-sm text-zinc-700">
            {files.map((file, index) => (
              <li
                key={`${file.name}-${file.size}-${index}`}
                className="flex items-center gap-3 px-3 py-2"
              >
                <AddLeadFileThumb file={file} onOpen={() => setPreviewFile(file)} />
                <button
                  type="button"
                  className="min-w-0 flex-1 truncate text-left text-zinc-800 hover:text-blue-700"
                  onClick={() => setPreviewFile(file)}
                >
                  {file.name}
                  <span className="ml-2 text-xs text-zinc-400">{formatBytes(file.size)}</span>
                </button>
                <button
                  type="button"
                  className="text-xs text-zinc-500 hover:text-zinc-900"
                  onClick={() => downloadLocalFile(file)}
                >
                  Download
                </button>
                <button
                  type="button"
                  className="text-xs text-zinc-500 hover:text-rose-700"
                  disabled={saving}
                  onClick={() =>
                    setFiles((current) => current.filter((_, itemIndex) => itemIndex !== index))
                  }
                >
                  Remove
                </button>
              </li>
            ))}
          </ul>
        ) : null}
        {previewFile ? (
          <LocalFilePreviewModal file={previewFile} onClose={() => setPreviewFile(null)} />
        ) : null}
        {error ? <p className="text-sm text-rose-700">{error}</p> : null}
        <div className="flex justify-end gap-2">
          <button type="button" className="btn-outline text-xs" onClick={onDone} disabled={saving}>Cancel</button>
          <button type="submit" className="btn text-xs" disabled={saving}>
            {saving ? "Adding…" : "Add lead"}
          </button>
        </div>
      </form>
    </div>,
    document.body
  );
}

function LeadCard({
  row,
  stage,
  columnId,
  phases,
  dimmed,
  onDragStart,
  onSave,
  onDelete,
  onStage,
  onMove,
  onHeat,
  onOpen,
  onOpenHandoff,
}: {
  row: PipelineLead;
  stage: SalesStage;
  columnId: string;
  phases: Array<{ id: string; label: string }>;
  dimmed: boolean;
  onDragStart: (id: string) => void;
  onSave: PipelineBoardProps["onSave"];
  onDelete: PipelineBoardProps["onDelete"];
  onStage: PipelineBoardProps["onStage"];
  onMove: (id: string, columnId: string) => Promise<boolean>;
  onHeat: (value: number) => void;
  onOpen: () => void;
  onOpenHandoff: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<JobDraft>(() => jobDraft(row));
  const [saving, setSaving] = useState(false);
  const [deleteStep, setDeleteStep] = useState<null | "warn" | "confirm">(null);
  const [message, setMessage] = useState("");
  const [paying, setPaying] = useState(false);
  const [openingPayment, setOpeningPayment] = useState(false);
  const [payRecordId, setPayRecordId] = useState("");
  const [balanceDue, setBalanceDue] = useState<number | null>(null);
  const [heatF, setHeatF] = useState(() => leadHeat(row));
  const heatSave = useRef<number | null>(null);
  const savedHeat = leadHeat(row);
  useEffect(() => {
    setHeatF(savedHeat);
  }, [row.id, savedHeat]);
  const phaseIndex = phases.findIndex((phase) => phase.id === columnId);
  const previousPhase = phaseIndex > 0 ? phases[phaseIndex - 1] : null;
  const nextPhase = phaseIndex >= 0 && phaseIndex < phases.length - 1 ? phases[phaseIndex + 1] : null;
  const isWonColumn = columnId === "won";
  const age = daysInStage(row.updated_at);
  const followUp = Boolean(row.follow_up_on && row.follow_up_on <= todayIso());
  const stale = age >= 7;
  const dragged = useRef(false);
  const details = jobDraft(row);
  const detailRows: Array<[string, string]> = [
    ["Company", details.company],
    ["Service", details.service],
    ["Budget", details.budget],
    ["Timeline", details.timeline],
    ["Prefers", details.contact],
    ["Email", details.email],
    ["Phone", details.phone],
    ["Website", details.website],
    ["Source", SOURCE_LABELS[row.source] ?? row.source],
    ["In stage", `${age} day${age === 1 ? "" : "s"}`],
    ["Follow-up", row.follow_up_on || ""],
    ["Value", formatCents(row.estimated_value_cents, row.currency)],
    ["Stage", stage.replaceAll("_", " ")],
    ["Temperature", `${heatF}°F`],
  ];

  function updateHeat(next: number) {
    const value = clampHeat(next);
    setHeatF(value);
    onHeat(value);
    if (heatSave.current) window.clearTimeout(heatSave.current);
    heatSave.current = window.setTimeout(() => {
      void fetch(`/api/crm/opportunities/${row.id}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "pipeline", temperatureF: value }),
      })
        .then((response) => readJson(response))
        .then(() => setMessage(""))
        .catch((error: unknown) => {
          setMessage(error instanceof Error ? error.message : "Could not save the temperature.");
        });
    }, 300);
  }

  async function shiftPhase(phase: { id: string; label: string } | null) {
    if (!phase || saving) return;
    setSaving(true);
    setMessage("");
    const ok = await onMove(row.id, phase.id);
    setSaving(false);
    if (!ok) setMessage(`Could not move this job to ${phase.label}.`);
  }

  async function openCardPayment() {
    if (paying) {
      setPaying(false);
      return;
    }
    setOpeningPayment(true);
    setMessage("");
    try {
      const target = await ensureJobPaymentTarget(row);
      setPayRecordId(target.id);
      setBalanceDue(target.balanceDue);
      setPaying(true);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Could not open the payment.");
    } finally {
      setOpeningPayment(false);
    }
  }

  async function finishJob() {
    setSaving(true);
    setMessage("");
    try {
      const target = await ensureJobPaymentTarget(row);
      if (target.balanceDue > 0.01) {
        await submitDocumentPayment(target.id, { markPaid: true });
        await recordWalletCollection(row.id, target.balanceDue, "Finished job");
      }
      const ok = await onMove(row.id, "won");
      setMessage(
        ok
          ? "Paid the remaining balance to the wallet and marked this job as a win."
          : "The balance was paid, but this job could not be marked as a win."
      );
    } catch (error) {
      const text = error instanceof Error ? error.message : "Could not finish this job.";
      if (/already paid/i.test(text)) {
        const ok = await onMove(row.id, "won");
        setMessage(ok ? "Marked this job as a win." : "Could not mark this job as a win.");
      } else {
        setMessage(text);
      }
    } finally {
      setSaving(false);
    }
  }

  const shade = heatShade(heatF);

  return (
    <article
      className={`rounded-lg border text-xs ${open ? "p-2.5" : "px-2 py-1.5"} ${dimmed ? "opacity-40" : ""}`}
      style={{ backgroundColor: shade.background, borderColor: shade.border }}
    >
      <div className="flex items-center gap-1">
        <button
          type="button"
          draggable={!editing}
          aria-label={`Drag ${row.title}`}
          onDragStart={(event) => {
            dragged.current = true;
            onDragStart(row.id);
            event.dataTransfer.setData("text/plain", row.id);
            event.dataTransfer.effectAllowed = "move";
          }}
          onDragEnd={() => {
            window.setTimeout(() => {
              dragged.current = false;
            }, 0);
          }}
          className="inline-flex h-6 w-6 shrink-0 cursor-grab items-center justify-center rounded text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700 active:cursor-grabbing"
        >
          <AdminIcon name="grip" size={12} />
        </button>
        <button
          type="button"
          className="min-w-0 flex-1 text-left"
          aria-expanded={open}
          aria-label={open ? `Collapse ${row.title}` : `Expand ${row.title}`}
          onClick={() => {
            if (dragged.current || editing) return;
            setOpen((value) => !value);
          }}
        >
          <span className="flex items-baseline justify-between gap-2">
            <span className="truncate font-semibold text-zinc-900">{details.name || "Client"}</span>
            <span className="shrink-0 font-semibold tabular-nums text-zinc-900">
              {formatCents(row.estimated_value_cents, row.currency)}
            </span>
          </span>
          <span className="block truncate text-[11px] text-zinc-500">{details.title || "Untitled project"}</span>
        </button>
        <button
          type="button"
          className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded text-zinc-400 hover:bg-zinc-100 hover:text-zinc-800"
          aria-expanded={open}
          aria-label={open ? `Collapse ${row.title}` : `Expand ${row.title}`}
          onClick={() => {
            if (!editing) setOpen((value) => !value);
          }}
        >
          <AdminIcon name="chevron-down" size={13} className={`transition-transform ${open ? "rotate-180" : ""}`} />
        </button>
      </div>
      {open ? (
        <div className="mt-2 border-t border-zinc-100 pt-2">
          <dl className="grid grid-cols-2 gap-x-3 gap-y-1.5">
            {detailRows.map(([label, value]) => (
              <div key={label} className="min-w-0">
                <dt className="text-[10px] font-semibold uppercase tracking-wide text-zinc-400">{label}</dt>
                <dd className={label === "Website" ? "min-w-0 text-zinc-800" : "truncate text-zinc-800"}>
                  {label === "Website" ? (
                    <ExternalReferenceLink
                      value={value}
                      className="block truncate text-[#0780f7] underline decoration-[#0780f7]/35 underline-offset-2 hover:text-[#0560b5]"
                    />
                  ) : (
                    value || "—"
                  )}
                </dd>
              </div>
            ))}
          </dl>
          {row.description ? <p className="mt-2 text-zinc-600">{row.description}</p> : null}
          {followUp || stale ? (
            <p className="mt-2 text-[10px] font-semibold uppercase tracking-wide text-amber-700">
              {followUp ? "Follow up" : ""}
              {followUp && stale ? " · " : ""}
              {stale ? "7+ days" : ""}
            </p>
          ) : null}
          <div className="mt-2 space-y-2">
            <HeatSlider value={heatF} onChange={updateHeat} />
            <div className="flex items-center justify-end">
            <button
              type="button"
              draggable={false}
              aria-label={`Edit ${row.title}`}
              onClick={() => {
                setDraft(jobDraft(row));
                setEditing((value) => !value);
              }}
              className="inline-flex h-7 w-7 items-center justify-center rounded-md text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900"
            >
              <AdminIcon name="pencil" size={14} />
            </button>
            <button
              type="button"
              draggable={false}
              aria-label={`Delete ${row.title}`}
              disabled={saving}
              onClick={() => setDeleteStep("warn")}
              className="inline-flex h-7 w-7 items-center justify-center rounded-md text-zinc-500 hover:bg-red-50 hover:text-red-600 disabled:opacity-60"
            >
              <AdminIcon name="trash" size={14} />
            </button>
            <button type="button" className="btn-outline ml-1 text-[11px]" onClick={onOpen}>
              Open
            </button>
            </div>
            <div className="flex flex-wrap items-center gap-1">
              <button
                type="button"
                disabled={saving}
                onClick={() => {
                  setSaving(true);
                  void onStage(row.id, "closed_lost").then((ok) => {
                    setSaving(false);
                    if (!ok) setMessage("Could not close this job.");
                  });
                }}
                className="inline-flex items-center gap-1 rounded-md bg-red-50 px-1.5 py-1 text-[10px] font-semibold text-red-700 hover:bg-red-100 disabled:opacity-60"
              >
                <AdminIcon name="x-circle" size={12} />
                Close Job
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => {
                  setSaving(true);
                  void onStage(row.id, "negotiation").then((ok) => {
                    setSaving(false);
                    if (!ok) setMessage("Could not move this job to negotiation.");
                  });
                }}
                className="inline-flex items-center gap-1 rounded-md bg-blue-50 px-1.5 py-1 text-[10px] font-semibold text-blue-700 hover:bg-blue-100 disabled:opacity-60"
              >
                <AdminIcon name="negotiate" size={12} />
                Negotiate
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => {
                  setSaving(true);
                  setMessage("");
                  void quoteDraftForLead(row)
                    .then(async (state) => {
                      saveDraftToLibrary(state, row.id);
                      await upsertStorageRecord({
                        id: `draft-${row.id}`,
                        binId: "drafts",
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
                      setMessage("Saved to Drafts as a quote.");
                    })
                    .catch((error: unknown) => {
                      setMessage(error instanceof Error ? error.message : "Could not save the draft.");
                    })
                    .finally(() => setSaving(false));
                }}
                className="inline-flex items-center gap-1 rounded-md bg-zinc-100 px-1.5 py-1 text-[10px] font-semibold text-zinc-600 hover:bg-zinc-200 disabled:opacity-60"
              >
                <AdminIcon name="drafts" size={12} />
                Draft
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => void finishJob()}
                className="inline-flex items-center gap-1 rounded-md bg-emerald-50 px-1.5 py-1 text-[10px] font-semibold text-emerald-800 hover:bg-emerald-100 disabled:opacity-60"
              >
                {saving ? "Finishing…" : "Finish job"}
              </button>
            </div>
          </div>
      {editing ? (
        <form
          className="mt-2 space-y-2 border-t border-zinc-100 pt-2"
          onClick={(event) => event.stopPropagation()}
          onSubmit={(event) => {
            event.preventDefault();
            setSaving(true);
            void onSave(row.id, draft).then((ok) => {
              setSaving(false);
              if (ok) setEditing(false);
            });
          }}
        >
          {JOB_FIELDS.map(([key, label]) => (
            <label key={key} className="block text-[10px] font-semibold uppercase tracking-wide text-zinc-400">
              {label}
              <input
                value={draft[key]}
                onChange={(event) => setDraft((current) => ({ ...current, [key]: event.target.value }))}
                className="field mt-1 font-medium normal-case tracking-normal"
              />
            </label>
          ))}
          <div className="flex justify-end gap-2">
            <button type="button" className="btn-outline text-xs" onClick={() => setEditing(false)}>
              Cancel
            </button>
            <button type="submit" className="btn text-xs" disabled={saving || !draft.name.trim() || !draft.title.trim()}>
              {saving ? "Saving…" : "Save"}
            </button>
          </div>
        </form>
      ) : null}
      <div className="mt-2 space-y-2 text-xs" onClick={(event) => event.stopPropagation()}>
        <div className="flex gap-1.5">
          <button
            type="button"
            className="btn-outline min-w-0 flex-1 whitespace-nowrap px-2 py-1 text-[11px]"
            disabled={saving || !previousPhase}
            onClick={() => void shiftPhase(previousPhase)}
          >
            Previous
          </button>
          <button
            type="button"
            className="btn-outline min-w-0 flex-1 whitespace-nowrap px-2 py-1 text-[11px]"
            disabled={openingPayment}
            onClick={() => void openCardPayment()}
          >
            {openingPayment ? "Opening…" : "Payment"}
          </button>
          {isWonColumn ? (
            <button
              type="button"
              className="btn min-w-0 flex-1 truncate px-1.5 py-1 text-[10px] leading-tight"
              disabled={saving}
              title="Start production — opens Projects and leaves the pipeline"
              aria-label="Start production"
              onClick={() => onOpenHandoff()}
            >
              Produce
            </button>
          ) : (
            <button
              type="button"
              className="btn-outline min-w-0 flex-1 whitespace-nowrap px-2 py-1 text-[11px]"
              disabled={saving || !nextPhase}
              onClick={() => void shiftPhase(nextPhase)}
            >
              Next
            </button>
          )}
        </div>
        {paying && payRecordId ? (
          <AdminPaymentControls
            key={`${payRecordId}-${balanceDue}`}
            recordId={payRecordId}
            invoiceLabel={details.title || details.name || "Job"}
            balanceDue={balanceDue ?? 0}
            compact
            onApplied={async () => {
              const next = await projectPayTarget(row.id);
              const paid = (balanceDue ?? 0) - (next?.balanceDue ?? 0);
              if (paid > 0.009) {
                await recordWalletCollection(row.id, paid, "Job payment");
              }
              setBalanceDue(next?.balanceDue ?? 0);
            }}
          />
        ) : null}
        {message ? <p className="text-zinc-600">{message}</p> : null}
      </div>
        </div>
      ) : null}
      {deleteStep && typeof document !== "undefined"
        ? createPortal(
            <div
              className="fixed inset-0 z-50 flex items-center justify-center bg-zinc-950/40 p-4"
              onClick={() => setDeleteStep(null)}
            >
              <div
                role="alertdialog"
                aria-modal="true"
                aria-labelledby="delete-job-title"
                className="w-full max-w-sm rounded-2xl border border-zinc-200 bg-white p-5 shadow-xl"
                onClick={(event) => event.stopPropagation()}
              >
                <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-amber-700">Warning</p>
                <h2 id="delete-job-title" className="mt-1 text-lg font-semibold text-zinc-900">
                  {deleteStep === "warn" ? "This job will leave the pipeline" : `Delete ${details.title || details.name || "this job"}?`}
                </h2>
                <p className="mt-2 text-sm text-zinc-600">
                  {deleteStep === "warn"
                    ? `${details.title || details.name || "This job"} will be removed from the board. Continue only if that is what you want.`
                    : "Confirm to delete it. Cancel to keep the job."}
                </p>
                <div className="mt-4 flex justify-end gap-2">
                  <button type="button" className="btn-outline text-xs" onClick={() => setDeleteStep(null)}>
                    Cancel
                  </button>
                  {deleteStep === "warn" ? (
                    <button type="button" className="btn text-xs" onClick={() => setDeleteStep("confirm")}>
                      Continue
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="btn bg-red-600 text-xs hover:bg-red-700"
                      disabled={saving}
                      onClick={() => {
                        setSaving(true);
                        void onDelete(row.id).finally(() => {
                          setSaving(false);
                          setDeleteStep(null);
                        });
                      }}
                    >
                      {saving ? "Deleting…" : "Delete"}
                    </button>
                  )}
                </div>
              </div>
            </div>,
            document.body
          )
        : null}
    </article>
  );
}

const PRESET_RECORD_ID = "pipeline-phase-presets";
const DEFAULT_COLUMN_ORDER: PipelineColumnId[] = PIPELINE_COLUMNS.map((column) => column.id);

function themeFor(id: string, colors: Record<string, string> = {}) {
  const chosen = colors[id] || DEFAULT_PHASE_COLOR[id];
  const match = PHASE_PALETTE.find((item) => item.id === chosen);
  if (match) return match;
  let hash = 0;
  for (const char of id) hash = (hash + char.charCodeAt(0)) % PHASE_PALETTE.length;
  return PHASE_PALETTE[hash];
}

function parseLockedColumns(value: unknown, order: string[]): string[] {
  const allowed = new Set(order);
  const locked = new Set<string>(["won", "lost"]);
  if (Array.isArray(value)) {
    for (const entry of value) {
      const id = String(entry ?? "");
      if (allowed.has(id)) locked.add(id);
    }
  }
  return [...locked];
}

function parsePhaseColors(value: unknown): Record<string, string> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const allowed = new Set(PHASE_PALETTE.map((item) => item.id));
  const colors: Record<string, string> = {};
  for (const [key, raw] of Object.entries(value as Record<string, unknown>)) {
    const color = String(raw ?? "");
    const id = key.trim().slice(0, 40);
    if (!id || !allowed.has(color)) continue;
    colors[id] = color;
  }
  return colors;
}

function storedBoardColumn(row: PipelineLead): string {
  const intake = row.intake;
  const pipeline =
    intake && typeof intake.pipeline === "object" && intake.pipeline && !Array.isArray(intake.pipeline)
      ? (intake.pipeline as { column?: unknown })
      : null;
  return String(pipeline?.column ?? "").trim();
}

function parseCustomPhases(value: unknown): CustomPhase[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const phases: CustomPhase[] = [];
  for (const entry of value) {
    if (!entry || typeof entry !== "object") continue;
    const item = entry as { id?: unknown; label?: unknown };
    const id = String(item.id ?? "").trim().slice(0, 40);
    const label = String(item.label ?? "").trim().slice(0, 40);
    if (!id || !label || seen.has(id) || DEFAULT_COLUMN_ORDER.includes(id as PipelineColumnId)) continue;
    seen.add(id);
    phases.push({ id, label });
  }
  return phases.slice(0, 24);
}

function parseColumnOrder(value: unknown, custom: CustomPhase[]): string[] {
  const allowed = new Set<string>([...DEFAULT_COLUMN_ORDER, ...custom.map((item) => item.id)]);
  const seen = new Set<string>();
  const order: string[] = [];
  if (Array.isArray(value)) {
    for (const entry of value) {
      const id = String(entry ?? "");
      if (!allowed.has(id) || seen.has(id)) continue;
      seen.add(id);
      order.push(id);
    }
  }
  for (const id of allowed) {
    if (!seen.has(id)) order.push(id);
  }
  return order;
}

function parseHiddenColumns(value: unknown, order: string[]): string[] {
  const allowed = new Set(order);
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const hidden: string[] = [];
  for (const entry of value) {
    const id = String(entry ?? "");
    if (!allowed.has(id) || seen.has(id) || id === "won" || id === "lost") continue;
    seen.add(id);
    hidden.push(id);
  }
  if (hidden.length >= order.length) return hidden.slice(0, Math.max(0, order.length - 1));
  return hidden;
}

function assembleColumns(order: string[], custom: CustomPhase[]): BoardColumn[] {
  const catalog = new Map<string, BoardColumn>();
  for (const column of PIPELINE_COLUMNS) {
    catalog.set(column.id, { id: column.id, label: column.label, stage: column.stage });
  }
  for (const column of custom) {
    if (!catalog.has(column.id)) catalog.set(column.id, { id: column.id, label: column.label, stage: null });
  }
  const rank = new Map(order.map((id, index) => [id, index]));
  return [...catalog.values()].sort(
    (a, b) => (rank.get(a.id) ?? order.length) - (rank.get(b.id) ?? order.length)
  );
}

function PhaseMenu({
  columns,
  hidden,
  colors: phaseColors,
  locked: lockedIds,
  note,
  onToggle,
  onDelete,
  onColor,
  onEdit,
  onAdd,
}: {
  columns: BoardColumn[];
  hidden: Set<string>;
  colors: Record<string, string>;
  locked: string[];
  note: string;
  onToggle: (id: string) => void;
  onDelete: (id: string) => void;
  onColor: (id: string, color: string) => void;
  onEdit: (id: string) => void;
  onAdd: (label: string) => boolean;
}) {
  const [name, setName] = useState("");
  const [paletteFor, setPaletteFor] = useState<string | null>(null);

  return (
    <div
      role="menu"
      className="absolute right-0 z-30 mt-2 w-80 rounded-xl border border-zinc-200 bg-white p-2 shadow-xl"
    >
      <p className="px-2 py-1 text-[11px] font-semibold uppercase tracking-[0.14em] text-zinc-500">Phases</p>
      <ul className="mt-1 max-h-80 space-y-1 overflow-y-auto">
        {columns.map((column) => {
          const locked = lockedIds.includes(column.id) || column.id === "won" || column.id === "lost";
          const off = hidden.has(column.id);
          return (
            <li
              key={column.id}
              className={`rounded-lg border px-2 py-1.5 ${themeFor(column.id, phaseColors).column} ${
                off ? "opacity-50" : ""
              }`}
            >
              <div className="flex items-center gap-2">
              {locked ? (
                <span
                  className={`h-5 w-5 shrink-0 rounded-full border border-black/10 ${themeFor(column.id, phaseColors).swatch}`}
                  aria-hidden
                />
              ) : (
                <button
                  type="button"
                  aria-label={`Color for ${column.label}`}
                  aria-expanded={paletteFor === column.id}
                  onClick={() => setPaletteFor((current) => (current === column.id ? null : column.id))}
                  className={`h-5 w-5 shrink-0 rounded-full border border-black/10 ${themeFor(column.id, phaseColors).swatch}`}
                />
              )}
              <span className={`min-w-0 flex-1 truncate text-sm font-semibold ${themeFor(column.id, phaseColors).title}`}>
                {column.label}
              </span>
              <button
                type="button"
                aria-label={`Edit ${column.label} tasks`}
                onClick={() => onEdit(column.id)}
                className="inline-flex h-7 w-7 items-center justify-center rounded-md text-zinc-600 hover:bg-white/80"
              >
                <AdminIcon name="pencil" size={14} />
              </button>
              {locked ? null : (
                <>
                  <button
                    type="button"
                    aria-label={off ? `Show ${column.label}` : `Hide ${column.label}`}
                    aria-pressed={!off}
                    onClick={() => onToggle(column.id)}
                    className="inline-flex h-7 w-7 items-center justify-center rounded-md text-zinc-600 hover:bg-white/80"
                  >
                    <AdminIcon name={off ? "eye-off" : "eye"} size={14} />
                  </button>
                  <button
                    type="button"
                    aria-label={`Delete ${column.label}`}
                    onClick={() => onDelete(column.id)}
                    className="inline-flex h-7 w-7 items-center justify-center rounded-md text-zinc-500 hover:bg-white/80 hover:text-red-600"
                  >
                    <AdminIcon name="trash" size={14} />
                  </button>
                </>
              )}
              </div>
              {paletteFor === column.id ? (
                <div className="mt-2 flex flex-wrap gap-1.5" role="listbox" aria-label={`${column.label} colors`}>
                  {PHASE_PALETTE.map((color) => {
                    const selected = themeFor(column.id, phaseColors).id === color.id;
                    return (
                      <button
                        key={color.id}
                        type="button"
                        role="option"
                        aria-selected={selected}
                        aria-label={color.label}
                        onClick={() => {
                          onColor(column.id, color.id);
                          setPaletteFor(null);
                        }}
                        className={`h-6 w-6 rounded-full border border-black/10 ${color.swatch} ${
                          selected ? "ring-2 ring-zinc-900 ring-offset-1" : ""
                        }`}
                      />
                    );
                  })}
                </div>
              ) : null}
            </li>
          );
        })}
      </ul>
      <form
        className="mt-2 flex gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          if (onAdd(name)) setName("");
        }}
      >
        <input
          value={name}
          onChange={(event) => setName(event.target.value)}
          placeholder="New phase"
          aria-label="New phase"
          className="field"
        />
        <button type="submit" className="btn text-xs" disabled={!name.trim()}>
          Add
        </button>
      </form>
      {note ? <p className="px-1 pt-2 text-xs text-zinc-600">{note}</p> : null}
    </div>
  );
}

function PhaseGrip({
  label,
  onDragStart,
  onDragEnd,
}: {
  label: string;
  onDragStart: (event: DragEvent<HTMLButtonElement>) => void;
  onDragEnd: () => void;
}) {
  return (
    <button
      type="button"
      draggable
      aria-label={`Reorder ${label}`}
      onClick={(event) => event.stopPropagation()}
      onDragStart={onDragStart}
      onDragEnd={onDragEnd}
      className="inline-flex h-6 w-6 shrink-0 cursor-grab items-center justify-center rounded-md text-zinc-500 hover:bg-white/80 hover:text-zinc-900 active:cursor-grabbing"
    >
      <AdminIcon name="grip" size={14} />
    </button>
  );
}

const STAGE_CHECKS = PIPELINE_TASKS as Record<PipelineColumnId, Array<{ id: string; label: string }>>;

type PipelineFile = { name: string; size: number };
type CheckItem = { id: string; label: string };

function parseTaskList(value: unknown): CheckItem[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry) => {
    if (!entry || typeof entry !== "object") return [];
    const task = entry as { id?: unknown; label?: unknown };
    const id = String(task.id ?? "").trim().slice(0, 40);
    const label = String(task.label ?? "").trim().slice(0, 120);
    if (!id || !label) return [];
    return [{ id, label }];
  });
}

function parsePhasePresets(value: unknown): Record<string, CheckItem[]> {
  const stored = value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
  const next: Record<string, CheckItem[]> = { ...STAGE_CHECKS };
  for (const key of Object.keys(stored)) {
    const tasks = parseTaskList(stored[key]).slice(0, 24);
    if (!Array.isArray(stored[key])) continue;
    next[key.slice(0, 40)] = tasks;
  }
  return next;
}

function PhasePresetOverlay({
  label,
  colorId,
  locked,
  fixed,
  items,
  onChange,
  onColor,
  onLock,
  onClose,
}: {
  label: string;
  colorId: string;
  locked: boolean;
  fixed: boolean;
  items: CheckItem[];
  onChange: (items: CheckItem[]) => void;
  onColor: (color: string) => void;
  onLock: (locked: boolean) => void;
  onClose: () => void;
}) {
  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState("");

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") onClose();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  function addTask() {
    const label = draft.trim();
    if (!label) return;
    onChange([...items, { id: `task-${Date.now()}`, label }]);
    setDraft("");
    setAdding(false);
  }

  const overlay = (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-zinc-950/40 p-4 sm:p-8"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="phase-preset-title"
        className="my-auto w-full max-w-lg rounded-2xl border border-zinc-200 bg-white shadow-xl"
        onClick={(event) => event.stopPropagation()}
      >
        <header className="flex items-start justify-between gap-4 border-b border-zinc-200 px-5 py-4">
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-zinc-500">Preset</p>
            <h2 id="phase-preset-title" className="mt-1 text-lg font-semibold text-zinc-900">
              {label}
            </h2>
            <p className="text-sm text-zinc-500">These tasks load for every job in this phase.</p>
            <div className="mt-3 flex flex-wrap items-center gap-3">
              <div className="flex flex-wrap gap-1.5" role="listbox" aria-label={`${label} colors`}>
                {PHASE_PALETTE.map((color) => (
                  <button
                    key={color.id}
                    type="button"
                    role="option"
                    aria-selected={color.id === colorId}
                    aria-label={color.label}
                    disabled={locked}
                    onClick={() => onColor(color.id)}
                    className={`h-6 w-6 rounded-full border border-black/10 ${color.swatch} ${
                      color.id === colorId ? "ring-2 ring-zinc-900 ring-offset-1" : ""
                    } disabled:cursor-not-allowed disabled:opacity-40`}
                  />
                ))}
              </div>
              <label className="ml-auto flex items-center gap-2 text-sm font-medium text-zinc-800">
                <input
                  type="checkbox"
                  className="h-4 w-4 accent-zinc-900"
                  checked={locked}
                  disabled={fixed}
                  onChange={(event) => onLock(event.target.checked)}
                />
                Lock
              </label>
            </div>
          </div>
          <button type="button" className="btn-outline text-xs" onClick={onClose}>
            Close
          </button>
        </header>
        <div className="px-5 py-5">
          <div className="flex items-center justify-between gap-3">
            <h3 className="text-sm font-semibold text-zinc-900">{label} list</h3>
            <button
              type="button"
              className="inline-flex h-7 w-7 items-center justify-center rounded-md text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900 disabled:cursor-not-allowed disabled:opacity-40"
              aria-label="Add task"
              disabled={locked}
              onClick={() => setAdding(true)}
            >
              <AdminIcon name="plus" size={16} />
            </button>
          </div>
          <ul className="mt-2 divide-y divide-zinc-100 rounded-xl border border-zinc-200">
            {items.length === 0 ? (
              <li className="px-3 py-3 text-sm text-zinc-500">No tasks in this preset yet.</li>
            ) : (
              items.map((item) => (
                <li key={item.id} className="flex items-center justify-between gap-3 px-3 py-2.5">
                  <span className="min-w-0 text-sm text-zinc-800">{item.label}</span>
                  <button
                    type="button"
                    className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-zinc-400 hover:bg-red-50 hover:text-red-600 disabled:cursor-not-allowed disabled:opacity-40"
                    aria-label={`Remove ${item.label}`}
                    disabled={locked}
                    onClick={() => onChange(items.filter((task) => task.id !== item.id))}
                  >
                    <AdminIcon name="trash" size={14} />
                  </button>
                </li>
              ))
            )}
          </ul>
          {adding ? (
            <form
              className="mt-2 flex gap-2"
              onSubmit={(event) => {
                event.preventDefault();
                addTask();
              }}
            >
              <input
                autoFocus
                value={draft}
                onChange={(event) => setDraft(event.target.value)}
                placeholder="New task"
                aria-label="New task"
                className="field"
              />
              <button type="submit" className="btn text-xs" disabled={!draft.trim()}>
                Add
              </button>
              <button
                type="button"
                className="btn-outline text-xs"
                onClick={() => {
                  setAdding(false);
                  setDraft("");
                }}
              >
                Cancel
              </button>
            </form>
          ) : null}
        </div>
      </div>
    </div>
  );

  if (typeof document === "undefined") return null;
  return createPortal(overlay, document.body);
}

type PipelineMeta = {
  checks: Record<string, string[]>;
  tasks: Record<string, CheckItem[]>;
  agent: string;
  files: PipelineFile[];
};

function pipelineMeta(row: PipelineLead): PipelineMeta {
  const intake = row.intake;
  const pipeline =
    intake && typeof intake.pipeline === "object" && intake.pipeline && !Array.isArray(intake.pipeline)
      ? (intake.pipeline as { checks?: unknown; tasks?: unknown; agent?: unknown; files?: unknown })
      : null;
  const checks: Record<string, string[]> = {};
  if (pipeline?.checks && typeof pipeline.checks === "object" && !Array.isArray(pipeline.checks)) {
    for (const [key, value] of Object.entries(pipeline.checks as Record<string, unknown>)) {
      if (Array.isArray(value)) checks[key] = value.map(String);
    }
  }
  const tasks: Record<string, CheckItem[]> = {};
  if (pipeline?.tasks && typeof pipeline.tasks === "object" && !Array.isArray(pipeline.tasks)) {
    for (const [key, value] of Object.entries(pipeline.tasks as Record<string, unknown>)) {
      if (!Array.isArray(value)) continue;
      tasks[key] = value.flatMap((entry) => {
        if (!entry || typeof entry !== "object") return [];
        const task = entry as { id?: unknown; label?: unknown };
        const id = String(task.id ?? "").trim();
        const label = String(task.label ?? "").trim();
        if (!id || !label) return [];
        return [{ id, label }];
      });
    }
  }
  const files = Array.isArray(pipeline?.files)
    ? pipeline.files.flatMap((entry) => {
        if (!entry || typeof entry !== "object") return [];
        const file = entry as { name?: unknown; size?: unknown };
        const name = String(file.name ?? "").trim();
        if (!name) return [];
        return [{ name, size: Number(file.size) || 0 }];
      })
    : [];
  const storedAgent = String(pipeline?.agent ?? "").trim();
  const owner = String(row.owner_profile_id ?? "").trim();
  return {
    checks,
    tasks,
    agent: storedAgent || (owner && owner !== "master" ? owner : ""),
    files,
  };
}

function fileSize(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function LeadDomains({ intake }: { intake: PipelineLead["intake"] }) {
  if (!intake) return null;
  const checks = Array.isArray(intake.domainChecks)
    ? (intake.domainChecks as Array<{ domain?: unknown; status?: unknown; priceUsd?: unknown }>).filter(
        (check) => typeof check?.domain === "string",
      )
    : [];
  if (!checks.length) return null;
  return (
    <div className="sm:col-span-2">
      <dt className="text-[10px] font-semibold uppercase tracking-wide text-zinc-400">Domain availability</dt>
      <dd className="mt-1 flex flex-wrap gap-1.5 text-sm text-zinc-900">
        {checks.map((check) => {
          const status = String(check.status);
          const tone =
            status === "available"
              ? "bg-emerald-50 text-emerald-800"
              : status === "unavailable"
                ? "bg-rose-50 text-rose-700"
                : "bg-zinc-100 text-zinc-600";
          const label = status === "available" ? "available" : status === "unavailable" ? "taken" : "unconfirmed";
          const price = status === "available" && typeof check.priceUsd === "number" ? ` · $${check.priceUsd}/yr` : "";
          return (
            <span key={String(check.domain)} className={`rounded-full px-2 py-0.5 text-xs font-medium ${tone}`}>
              {String(check.domain)} {label}
              {price}
            </span>
          );
        })}
      </dd>
    </div>
  );
}

function quoteHasDocument(state: DraftState): boolean {
  return draftHasDocumentBody(state) || calculateDraftTotals(state).grandTotal > 0;
}

function JobQuoteSummary({
  state,
  previewKey,
  printing,
  onPrint,
  onEditDocument,
  editingDocument,
}: {
  state: DraftState;
  previewKey: string;
  printing: boolean;
  onPrint: () => void;
  onEditDocument: () => void;
  editingDocument: boolean;
}) {
  const [previewOpen, setPreviewOpen] = useState(false);

  if (!quoteHasDocument(state)) {
    return (
      <div className="mt-3 rounded-xl border border-dashed border-zinc-200 px-4 py-3 text-sm text-zinc-500">
        <p>No line items yet.</p>
        <button
          type="button"
          className="btn mt-2 text-xs"
          disabled={editingDocument}
          onClick={onEditDocument}
        >
          {editingDocument ? "Opening…" : `Open ${state.docType.toLowerCase()} editor`}
        </button>
      </div>
    );
  }

  const docLabel = `${state.docType} · ${state.client.documentNumber || "Draft"}`;

  return (
    <div className="mt-3 overflow-hidden rounded-xl border border-zinc-200 bg-zinc-100">
      <div
        className={`flex flex-wrap items-center justify-between gap-2 bg-white px-4 py-3 ${
          previewOpen ? "border-b border-zinc-200" : ""
        }`}
      >
        <button
          type="button"
          className="flex min-w-0 flex-1 items-center gap-2 text-left"
          aria-expanded={previewOpen}
          aria-label={previewOpen ? `Collapse ${docLabel}` : `Expand ${docLabel}`}
          onClick={() => setPreviewOpen((value) => !value)}
        >
          <AdminIcon
            name="chevron-down"
            size={14}
            className={`shrink-0 text-zinc-500 transition-transform ${previewOpen ? "rotate-180" : ""}`}
          />
          <p className="truncate text-[10px] font-semibold uppercase tracking-wide text-zinc-500">
            {docLabel}
          </p>
        </button>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            className="btn-outline text-xs"
            disabled={printing}
            onClick={onPrint}
          >
            {printing ? "Preparing…" : "Print / PDF"}
          </button>
          <button
            type="button"
            className="btn text-xs"
            disabled={editingDocument}
            onClick={onEditDocument}
          >
            {editingDocument ? "Opening…" : "Edit quote / invoice"}
          </button>
        </div>
      </div>
      {previewOpen ? (
        <div className="max-h-[min(70vh,820px)] overflow-y-auto p-3 sm:p-4">
          <InvoiceDocumentPreview
            state={state}
            previewId={`job-document-preview-${previewKey}`}
          />
        </div>
      ) : null}
    </div>
  );
}

function LeadOverlay({
  row,
  columnId,
  columns: pipelineColumns,
  presets,
  onClose,
  onMove,
  onStage,
  onSave,
  onDelete,
}: {
  row: PipelineLead;
  columnId: string;
  columns: BoardColumn[];
  presets: Record<string, CheckItem[]>;
  onClose: () => void;
  onMove: (id: string, columnId: string) => Promise<boolean>;
  onStage: PipelineBoardProps["onStage"];
  onSave: PipelineBoardProps["onSave"];
  onDelete: PipelineBoardProps["onDelete"];
}) {
  const router = useRouter();
  const initial = pipelineMeta(row);
  const [checks, setChecks] = useState(initial.checks);
  const [tasks, setTasks] = useState(initial.tasks);
  const [agent, setAgent] = useState(initial.agent);
  const [assignees, setAssignees] = useState<Array<{ id: string; name: string; role: string }>>([]);
  const [files, setFiles] = useState(initial.files);
  const [moving, setMoving] = useState(false);
  const [drafting, setDrafting] = useState(false);
  const [editingDoc, setEditingDoc] = useState(false);
  const [jobDocument, setJobDocument] = useState<{
    id: string;
    docType: "Quote" | "Invoice";
  } | null>(null);
  const [sendingQuote, setSendingQuote] = useState(false);
  const [addingTask, setAddingTask] = useState(false);
  const [taskDraft, setTaskDraft] = useState("");
  const [note, setNote] = useState("");
  const [editingJob, setEditingJob] = useState(false);
  const [jobEdit, setJobEdit] = useState<JobDraft>(() => jobDraft(row));
  const [savingJob, setSavingJob] = useState(false);
  const [deleteStep, setDeleteStep] = useState<null | "warn" | "confirm">(null);
  const [paying, setPaying] = useState(false);
  const [openingPayment, setOpeningPayment] = useState(false);
  const [payRecordId, setPayRecordId] = useState<string | null>(null);
  const [balanceDue, setBalanceDue] = useState<number | null>(null);
  const [quoteState, setQuoteState] = useState<DraftState | null>(null);
  const [printingQuote, setPrintingQuote] = useState(false);
  const [storageFiles, setStorageFiles] = useState<StorageFile[]>([]);
  const [storagePreview, setStoragePreview] = useState<StorageFile | null>(null);
  const [storageFileError, setStorageFileError] = useState("");
  const [uploadingFiles, setUploadingFiles] = useState(false);
  const index = pipelineColumns.findIndex((column) => column.id === columnId);
  const column = pipelineColumns[index] ??
    pipelineColumns[0] ?? { id: columnId, label: "Phase", stage: null };
  const items =
    tasks[column.id] ??
    presets[column.id] ??
    (column.id in STAGE_CHECKS ? STAGE_CHECKS[column.id as PipelineColumnId] : []);
  const done = new Set(checks[column.id] ?? []);
  const ready = items.every((item) => done.has(item.id));
  const details = jobDraft(row);

  useEffect(() => {
    let stop = false;
    void fetchPipelineAssignees()
      .then((people) => {
        if (!stop) setAssignees(people);
      })
      .catch(() => undefined);
    return () => {
      stop = true;
    };
  }, []);

  useEffect(() => {
    let stop = false;
    void (async () => {
      const target = await projectPayTarget(row.id);
      if (stop) return;
      if (!target) {
        setJobDocument(null);
        return;
      }
      setPayRecordId(target.id);
      setBalanceDue(target.balanceDue);
      try {
        const loaded = await fetchRecordById(target.id);
        const docType =
          loaded.record.data.docType === "Invoice" ? "Invoice" : "Quote";
        setJobDocument({ id: target.id, docType });
      } catch {
        setJobDocument({
          id: target.id,
          docType: target.id.startsWith("doc-") ? "Invoice" : "Quote",
        });
      }
    })();
    return () => {
      stop = true;
    };
  }, [row.id]);

  useEffect(() => {
    let stop = false;
    void (async () => {
      const state = await resolveJobDocumentState(row);
      if (!stop) setQuoteState(state);
    })();
    return () => {
      stop = true;
    };
  }, [row.id, row.updated_at]);

  useEffect(() => {
    let stop = false;
    const params = new URLSearchParams({ entityType: "lead", entityId: row.id });
    void storageFetch<{ files: StorageFile[] }>(`/api/storage/files?${params.toString()}`)
      .then((body) => {
        if (!stop) setStorageFiles(body.files);
      })
      .catch((err: unknown) => {
        if (!stop) {
          setStorageFileError(err instanceof Error ? err.message : "Could not load files.");
        }
      });
    return () => {
      stop = true;
    };
  }, [row.id]);

  async function loadLeadStorageFiles() {
    const params = new URLSearchParams({ entityType: "lead", entityId: row.id });
    const body = await storageFetch<{ files: StorageFile[] }>(
      `/api/storage/files?${params.toString()}`
    );
    setStorageFiles(body.files);
  }

  async function uploadLeadFiles(list: File[]) {
    if (list.length === 0) return;
    setUploadingFiles(true);
    setStorageFileError("");
    try {
      for (const file of list) {
        const session = await storageFetch<
          | { alreadyDone: true }
          | { alreadyDone: false; sessionId: string; signedUrl: string }
        >("/api/storage/upload/init", {
          method: "POST",
          body: JSON.stringify({
            filename: file.name,
            size: file.size,
            mime: file.type,
            entityType: "lead",
            entityId: row.id,
            visibility: "internal",
            idempotencyKey: crypto.randomUUID(),
          }),
        });
        if (!session.alreadyDone) {
          await putSigned(session.signedUrl, file, () => undefined);
          await storageFetch("/api/storage/upload/finalize", {
            method: "POST",
            body: JSON.stringify({ sessionId: session.sessionId }),
          });
        }
      }
      await loadLeadStorageFiles();
    } catch (err: unknown) {
      setStorageFileError(err instanceof Error ? err.message : "Upload failed.");
    } finally {
      setUploadingFiles(false);
    }
  }

  async function downloadStorageFile(file: StorageFile) {
    const body = await storageFetch<{ url: string | null }>(
      `/api/storage/files/${file.id}/download`,
      { method: "POST" }
    );
    if (body.url) window.open(body.url, "_blank", "noopener,noreferrer");
  }

  async function printJobQuote() {
    if (!quoteState) return;
    setPrintingQuote(true);
    try {
      await downloadPdf(`job-document-preview-${row.id}`, "", quoteState);
    } catch (error) {
      setNote(error instanceof Error ? error.message : "Could not prepare the PDF.");
    } finally {
      setPrintingQuote(false);
    }
  }

  async function openJobDocumentEditor() {
    setEditingDoc(true);
    setNote("");
    try {
      const state = quoteState ?? (await resolveJobDocumentState(row));
      const linked = await fetchJobLinkedDocument(row.id);
      const draftId = linked?.draftId ?? row.id;

      storeAdminReturnPath();
      window.sessionStorage.setItem("overdrive-quote-opportunity", row.id);
      primeOpenedSubmission({ state, draftId });
      const docParam = state.docType === "Invoice" ? "invoice" : "quote";
      router.push(`/invoice?doc=${docParam}&opportunity=${row.id}&edit=job`);
    } catch {
      setNote("Could not open this document for editing.");
    } finally {
      setEditingDoc(false);
    }
  }

  async function openPayment() {
    if (paying) {
      setPaying(false);
      return;
    }
    setOpeningPayment(true);
    try {
      let target = payRecordId ? { id: payRecordId, balanceDue: balanceDue ?? 0 } : await projectPayTarget(row.id);
      if (!target) {
        const state = await quoteDraftForLead(row);
        await upsertStorageRecord({
          id: `quote-${row.id}`,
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
        target = { id: `quote-${row.id}`, balanceDue: calculateDraftTotals(state).balanceDue };
      }
      setPayRecordId(target.id);
      setBalanceDue(target.balanceDue);
      setPaying(true);
    } catch (error) {
      setNote(error instanceof Error ? error.message : "Could not open the payment.");
    } finally {
      setOpeningPayment(false);
    }
  }

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") onClose();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  async function persist(next: PipelineMeta) {
    await readJson(
      await fetch(`/api/crm/opportunities/${row.id}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "pipeline", ...next }),
      })
    );
  }

  function toggle(itemId: string) {
    const current = checks[column.id] ?? [];
    const nextChecks = {
      ...checks,
      [column.id]: current.includes(itemId)
        ? current.filter((id) => id !== itemId)
        : [...current, itemId],
    };
    setChecks(nextChecks);
    void persist({ checks: nextChecks, tasks, agent, files }).catch((error: unknown) => {
      setNote(error instanceof Error ? error.message : "Could not save the list.");
    });
  }

  function saveTasks(nextTasks: Record<string, CheckItem[]>, nextChecks = checks) {
    setTasks(nextTasks);
    setChecks(nextChecks);
    void persist({ checks: nextChecks, tasks: nextTasks, agent, files }).catch((error: unknown) => {
      setNote(error instanceof Error ? error.message : "Could not save the list.");
    });
  }

  function addTask(label: string) {
    const text = label.trim();
    if (!text) return;
    const next = [...items, { id: `task-${Date.now()}`, label: text }];
    saveTasks({ ...tasks, [column.id]: next });
    setTaskDraft("");
    setAddingTask(false);
  }

  function removeTask(itemId: string) {
    const next = items.filter((item) => item.id !== itemId);
    const nextChecks = {
      ...checks,
      [column.id]: (checks[column.id] ?? []).filter((id) => id !== itemId),
    };
    saveTasks({ ...tasks, [column.id]: next }, nextChecks);
  }

  async function step(direction: -1 | 1) {
    const next = pipelineColumns[index + direction];
    if (!next || moving) return;
    if (direction > 0 && !ready) return;
    setMoving(true);
    const ok = await onMove(row.id, next.id);
    setMoving(false);
    if (!ok) setNote("Could not move this job.");
  }

  async function sendQuoteToClient() {
    const email = details.email.trim();
    if (!email) {
      setNote("Add a client email before sending the quote.");
      return;
    }
    setSendingQuote(true);
    setNote("");
    try {
      const state = await quoteDraftForLead(row);
      if (calculateDraftTotals(state).grandTotal <= 0) {
        setNote("Add a price before sending the quote to the client.");
        return;
      }
      const { draftId } = await finalizeCompletedQuote(state, row.id);
      const expires = new Date();
      expires.setUTCDate(expires.getUTCDate() + 14);
      await readJson(
        await fetch("/api/crm/quotes", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            opportunityId: row.id,
            state,
            legacyRecordId: `quote-${draftId}`,
            depositType: "percent",
            depositPercent: 50,
            revisionAllowance: 3,
            expiresOn: expires.toISOString().slice(0, 10),
            scopeSummary: state.notes.trim() || state.client.projectName,
            scheduleNotes: "3–5 business days after the deposit is paid.",
            terms: "50% deposit to start. 50% before launch. Three revision rounds included.",
          }),
        })
      );
      const moved = await onStage(row.id, "quote_sent");
      if (!moved) {
        setNote("The quote was saved, but the job could not be marked sent.");
        return;
      }
      setNote(`Quote sent to ${email}. The price is on that client's portal.`);
    } catch (error) {
      setNote(error instanceof Error ? error.message : "Could not send the quote.");
    } finally {
      setSendingQuote(false);
    }
  }

  async function openDraft() {
    setDrafting(true);
    storeAdminReturnPath();
    window.sessionStorage.setItem("overdrive-quote-opportunity", row.id);
    try {
      const linked = await fetchJobLinkedDocument(row.id);
      if (linked) {
        primeOpenedSubmission(linked);
        router.push(`/invoice?doc=quote&opportunity=${row.id}&edit=job`);
        return;
      }
      const loaded = await fetchRecordById(`quote-${row.id}`);
      const opened = await openSubmissionInEditor(loaded.record);
      if (opened) {
        router.push(`/invoice?doc=quote&opportunity=${row.id}`);
        return;
      }
    } catch {
      const state = createDefaultState("Quote");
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
      primeOpenedSubmission({ state, draftId: row.id });
      router.push(`/invoice?doc=quote&opportunity=${row.id}`);
      return;
    }
    setDrafting(false);
  }

  const overlay = (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-zinc-950/40 p-4 sm:p-8"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="lead-job-title"
        className="w-full max-w-5xl rounded-2xl border border-zinc-200 bg-white shadow-xl"
        onClick={(event) => event.stopPropagation()}
      >
        <header className="flex items-start justify-between gap-4 border-b border-zinc-200 px-5 py-4">
          <div className="min-w-0">
            <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-zinc-500">{column.label}</p>
            <h2 id="lead-job-title" className="mt-1 truncate text-lg font-semibold text-zinc-900">
              {details.name || "Client"}
            </h2>
            <p className="truncate text-sm text-zinc-600">{details.title}</p>
          </div>
          <div className="flex shrink-0 flex-wrap items-center justify-end gap-2">
            <button
              type="button"
              className="btn text-xs"
              disabled={sendingQuote}
              onClick={() => void sendQuoteToClient()}
            >
              {sendingQuote ? "Sending…" : "Send quote to client"}
            </button>
            <button
              type="button"
              className="btn-outline text-xs"
              disabled={editingDoc || drafting}
              onClick={() => void openJobDocumentEditor()}
            >
              {editingDoc || drafting
                ? "Opening…"
                : jobDocument
                  ? `Edit ${jobDocument.docType.toLowerCase()}`
                  : "Edit"}
            </button>
            <button
              type="button"
              className="btn-outline text-xs text-red-600 hover:bg-red-50"
              disabled={savingJob}
              onClick={() => setDeleteStep("warn")}
            >
              Delete
            </button>
            <button type="button" className="btn text-xs" disabled={drafting} onClick={() => void openDraft()}>
              {drafting ? "Opening…" : "Draft"}
            </button>
            <button type="button" className="btn-outline text-xs" onClick={onClose}>
              Close
            </button>
          </div>
        </header>

        <div className="space-y-5 px-5 py-5">
          <section>
            <div className="flex items-center gap-3">
              <button
                type="button"
                className="btn-outline text-xs"
                disabled={index <= 0 || moving}
                onClick={() => void step(-1)}
              >
                Previous
              </button>
              <div className="min-w-0 flex-1">
                <div className="flex h-2 overflow-hidden rounded-full bg-zinc-100">
                  {pipelineColumns.map((item, itemIndex) => (
                    <div
                      key={item.id}
                      className={itemIndex <= index ? "bg-blue-500" : "bg-transparent"}
                      style={{ width: `${100 / pipelineColumns.length}%` }}
                    />
                  ))}
                </div>
                <div className="mt-2 flex justify-between gap-1">
                  {pipelineColumns.map((item, itemIndex) => (
                    <span
                      key={item.id}
                      className={`truncate text-[10px] font-semibold uppercase tracking-wide ${
                        itemIndex === index ? "text-zinc-900" : "text-zinc-400"
                      }`}
                    >
                      {item.label}
                    </span>
                  ))}
                </div>
              </div>
              <button
                type="button"
                className="btn text-xs"
                disabled={index >= pipelineColumns.length - 1 || moving || !ready}
                onClick={() => void step(1)}
              >
                Next
              </button>
            </div>
            <p className="mt-2 text-xs text-zinc-500">
              {ready
                ? `${column.label} is ready to move ahead.`
                : `Check every item in ${column.label} to move this job ahead.`}
            </p>
          </section>

          <section>
            <h3 className="text-sm font-semibold text-zinc-900">Quote / invoice</h3>
            <p className="mt-1 text-xs text-zinc-500">
              Same document as in the editor — line items, stack, systems, and totals.
            </p>
            {quoteState ? (
              <JobQuoteSummary
                state={quoteState}
                previewKey={row.id}
                printing={printingQuote}
                onPrint={() => void printJobQuote()}
                onEditDocument={() => void openJobDocumentEditor()}
                editingDocument={editingDoc || drafting}
              />
            ) : (
              <p className="mt-3 text-sm text-zinc-500">Loading document…</p>
            )}
          </section>

          <section>
            <div className="flex items-center justify-between gap-3">
              <h3 className="text-sm font-semibold text-zinc-900">{column.label} list</h3>
              <button
                type="button"
                className="inline-flex h-7 w-7 items-center justify-center rounded-md text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900"
                aria-label="Add task"
                onClick={() => setAddingTask(true)}
              >
                <AdminIcon name="plus" size={16} />
              </button>
            </div>
            <ul className="mt-2 divide-y divide-zinc-100 rounded-xl border border-zinc-200">
              {items.map((item) => (
                <li key={item.id} className="flex items-center gap-1 pr-1">
                  <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-3 px-3 py-2.5 text-sm text-zinc-800">
                    <input
                      type="checkbox"
                      className="h-4 w-4"
                      checked={done.has(item.id)}
                      onChange={() => toggle(item.id)}
                    />
                    <span className="min-w-0">{item.label}</span>
                  </label>
                  <button
                    type="button"
                    className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-zinc-400 hover:bg-red-50 hover:text-red-600"
                    aria-label={`Remove ${item.label}`}
                    onClick={() => removeTask(item.id)}
                  >
                    <AdminIcon name="trash" size={14} />
                  </button>
                </li>
              ))}
            </ul>
            {addingTask ? (
              <form
                className="mt-2 flex gap-2"
                onSubmit={(event) => {
                  event.preventDefault();
                  addTask(taskDraft);
                }}
              >
                <input
                  autoFocus
                  value={taskDraft}
                  onChange={(event) => setTaskDraft(event.target.value)}
                  placeholder="New task"
                  aria-label="New task"
                  className="field"
                />
                <button type="submit" className="btn text-xs" disabled={!taskDraft.trim()}>
                  Add
                </button>
                <button
                  type="button"
                  className="btn-outline text-xs"
                  onClick={() => {
                    setAddingTask(false);
                    setTaskDraft("");
                  }}
                >
                  Cancel
                </button>
              </form>
            ) : null}
          </section>

          <section className="grid gap-3 sm:grid-cols-2">
            <div className="rounded-xl border border-zinc-200 px-4 py-3">
              <button
                type="button"
                className="w-full text-left"
                aria-expanded={paying}
                disabled={openingPayment}
                onClick={() => void openPayment()}
              >
                <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-zinc-500">Project balance</p>
                <p className="mt-1 text-2xl font-semibold tabular-nums text-zinc-900">
                  {balanceDue === null
                    ? formatCents(row.estimated_value_cents, row.currency)
                    : formatMoney(balanceDue)}
                </p>
                <p className="mt-1 text-[11px] font-medium text-zinc-500">
                  {openingPayment ? "Opening…" : "Make a payment"}
                </p>
              </button>
              {paying && payRecordId ? (
                <div className="mt-3 border-t border-zinc-100 pt-3">
                  <AdminPaymentControls
                    key={`${payRecordId}-${balanceDue}`}
                    recordId={payRecordId}
                    invoiceLabel={details.title || details.name || "Project"}
                    balanceDue={balanceDue ?? 0}
                    onApplied={async () => {
                      const target = await projectPayTarget(row.id);
                      if (!target) return;
                      setPayRecordId(target.id);
                      setBalanceDue(target.balanceDue);
                      notifyStorageChanged();
                    }}
                  />
                </div>
              ) : null}
            </div>
            <label className="rounded-xl border border-zinc-200 px-4 py-3 text-sm">
              <span className="text-[11px] font-semibold uppercase tracking-[0.12em] text-zinc-500">Agent</span>
              <select
                value={agent}
                onChange={(event) => {
                  const next = event.target.value;
                  setAgent(next);
                  void persist({ checks, tasks, agent: next, files }).catch((error: unknown) => {
                    setNote(error instanceof Error ? error.message : "Could not save the agent.");
                  });
                }}
                className="select-field mt-2"
                aria-label="Assign an agent"
              >
                <option value="">Assign an agent</option>
                {agent && !assignees.some((person) => person.name === agent) ? (
                  <option value={agent}>{agent}</option>
                ) : null}
                {[
                  { label: "Admin", roles: ["master", "admin"] },
                  { label: "Agent", roles: ["agent"] },
                ].map((group) => {
                  const people = assignees.filter((person) => group.roles.includes(person.role));
                  if (!people.length) return null;
                  return (
                    <optgroup key={group.label} label={group.label}>
                      {people.map((person) => (
                        <option key={person.id} value={person.name}>
                          {person.name}
                        </option>
                      ))}
                    </optgroup>
                  );
                })}
              </select>
            </label>
          </section>

          <section>
            <div className="flex items-center justify-between gap-3">
              <h3 className="text-sm font-semibold text-zinc-900">Job details</h3>
              <button
                type="button"
                className="inline-flex h-8 w-8 items-center justify-center rounded-md text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900"
                aria-label={`Edit ${details.name || details.title || "lead"}`}
                onClick={() => {
                  setJobEdit(jobDraft(row));
                  setEditingJob((value) => !value);
                }}
              >
                <AdminIcon name="pencil" size={14} />
              </button>
            </div>
            {editingJob ? (
              <form
                className="mt-2 grid gap-3 rounded-xl border border-zinc-200 px-4 py-3 sm:grid-cols-2"
                onSubmit={(event) => {
                  event.preventDefault();
                  setSavingJob(true);
                  void onSave(row.id, jobEdit).then((ok) => {
                    setSavingJob(false);
                    if (ok) setEditingJob(false);
                  });
                }}
              >
                {JOB_FIELDS.map(([key, label]) => (
                  <label key={key} className="block text-[10px] font-semibold uppercase tracking-wide text-zinc-400">
                    {label}
                    <input
                      value={jobEdit[key]}
                      onChange={(event) => setJobEdit((current) => ({ ...current, [key]: event.target.value }))}
                      className="field mt-1 font-medium normal-case tracking-normal"
                    />
                  </label>
                ))}
                <div className="flex justify-end gap-2 sm:col-span-2">
                  <button type="button" className="btn-outline text-xs" onClick={() => setEditingJob(false)}>
                    Cancel
                  </button>
                  <button type="submit" className="btn text-xs" disabled={savingJob || !jobEdit.name.trim() || !jobEdit.title.trim()}>
                    {savingJob ? "Saving…" : "Save"}
                  </button>
                </div>
              </form>
            ) : (
              <dl className="mt-2 grid gap-x-4 gap-y-3 rounded-xl border border-zinc-200 px-4 py-3 sm:grid-cols-2">
                {JOB_FIELDS.map(([key, label]) => (
                  <div key={key} className={key === "website" ? "sm:col-span-2" : undefined}>
                    <dt className="text-[10px] font-semibold uppercase tracking-wide text-zinc-400">{label}</dt>
                    <dd className="text-sm text-zinc-900">
                      {key === "website" ? (
                        <ExternalReferenceLink value={details.website} />
                      ) : (
                        details[key] || "—"
                      )}
                    </dd>
                  </div>
                ))}
                <div className="sm:col-span-2">
                  <dt className="text-[10px] font-semibold uppercase tracking-wide text-zinc-400">Description</dt>
                  <dd className="text-sm text-zinc-900">{row.description?.trim() || "—"}</dd>
                </div>
                {quoteFormDetails(row.intake)
                  .filter((detail) => !["Name", "Email", "Phone", "Service", "Project", "Description", "Prefers", "Timeline", "Budget", "Website", "Company"].includes(detail.label))
                  .map((detail) => (
                    <div key={detail.label} className={detail.value.includes("\n") ? "sm:col-span-2" : undefined}>
                      <dt className="text-[10px] font-semibold uppercase tracking-wide text-zinc-400">{detail.label}</dt>
                      <dd className="text-sm text-zinc-900">
                        <QuoteDetailValue label={detail.label} value={detail.value} />
                      </dd>
                    </div>
                  ))}
                <LeadDomains intake={row.intake} />
              </dl>
            )}
          </section>

          <section>
            <div className="flex items-center justify-between gap-3">
              <h3 className="text-sm font-semibold text-zinc-900">Job files</h3>
              <label className={`btn-outline cursor-pointer text-xs ${uploadingFiles ? "pointer-events-none opacity-60" : ""}`}>
                {uploadingFiles ? "Uploading…" : "Add file"}
                <input
                  type="file"
                  multiple
                  className="sr-only"
                  disabled={uploadingFiles}
                  onChange={(event) => {
                    const picked = Array.from(event.target.files ?? []);
                    event.target.value = "";
                    if (picked.length === 0) return;
                    void uploadLeadFiles(picked);
                  }}
                />
              </label>
            </div>
            {storageFileError ? (
              <p className="mt-2 text-xs text-rose-700">{storageFileError}</p>
            ) : null}
            {storageFiles.length === 0 &&
            files.filter(
              (legacy) => !storageFiles.some((stored) => stored.name === legacy.name)
            ).length === 0 ? (
              <p className="mt-2 text-sm text-zinc-500">No files on this job yet.</p>
            ) : (
              <ul className="mt-2 divide-y divide-zinc-100 rounded-xl border border-zinc-200">
                {storageFiles.map((file) => (
                  <li key={file.id} className="flex items-center gap-3 px-3 py-2 text-sm">
                    <button
                      type="button"
                      className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-md border border-zinc-200 bg-zinc-50"
                      onClick={() => setStoragePreview(file)}
                      aria-label={`Preview ${file.name}`}
                    >
                      {file.previewUrl ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={file.previewUrl} alt="" className="h-full w-full object-cover" />
                      ) : (
                        <AdminIcon name="documents" size={18} />
                      )}
                    </button>
                    <button
                      type="button"
                      className="min-w-0 flex-1 truncate text-left text-zinc-800 hover:text-blue-700"
                      onClick={() => setStoragePreview(file)}
                    >
                      {file.name}
                      <span className="ml-2 text-xs text-zinc-400">{formatBytes(file.sizeBytes)}</span>
                    </button>
                    <button
                      type="button"
                      className="text-xs text-zinc-500 hover:text-zinc-900"
                      onClick={() => void downloadStorageFile(file)}
                    >
                      Download
                    </button>
                  </li>
                ))}
                {files
                  .filter((legacy) => !storageFiles.some((stored) => stored.name === legacy.name))
                  .map((file, fileIndex) => (
                    <li
                      key={`legacy-${file.name}-${fileIndex}`}
                      className="flex items-center gap-3 px-3 py-2 text-sm text-zinc-600"
                    >
                      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md border border-zinc-200 bg-zinc-50">
                        <AdminIcon name="documents" size={18} />
                      </span>
                      <span className="min-w-0 flex-1 truncate">
                        {file.name}
                        <span className="ml-2 text-xs text-zinc-400">{fileSize(file.size)}</span>
                      </span>
                      <span className="text-xs text-zinc-400">Listed only</span>
                    </li>
                  ))}
              </ul>
            )}
          </section>
          {storagePreview ? (
            <StoragePreviewModal file={storagePreview} onClose={() => setStoragePreview(null)} />
          ) : null}
          {note ? (
            <p className={`text-sm ${note.startsWith("Quote sent") ? "text-zinc-700" : "text-rose-700"}`}>{note}</p>
          ) : null}
        </div>
      </div>
      {deleteStep ? (
        <div
          className="fixed inset-0 z-[60] flex items-center justify-center bg-zinc-950/40 p-4"
          onClick={(event) => {
            event.stopPropagation();
            setDeleteStep(null);
          }}
        >
          <div
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="overlay-delete-job-title"
            className="w-full max-w-sm rounded-2xl border border-zinc-200 bg-white p-5 shadow-xl"
            onClick={(event) => event.stopPropagation()}
          >
            <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-amber-700">Warning</p>
            <h2 id="overlay-delete-job-title" className="mt-1 text-lg font-semibold text-zinc-900">
              {deleteStep === "warn" ? "This job will leave the pipeline" : `Delete ${details.title || details.name || "this job"}?`}
            </h2>
            <p className="mt-2 text-sm text-zinc-600">
              {deleteStep === "warn"
                ? `${details.title || details.name || "This job"} will be removed from the board. Continue only if that is what you want.`
                : "Confirm to delete it. Cancel to keep the job."}
            </p>
            <div className="mt-4 flex justify-end gap-2">
              <button type="button" className="btn-outline text-xs" onClick={() => setDeleteStep(null)}>
                Cancel
              </button>
              {deleteStep === "warn" ? (
                <button type="button" className="btn text-xs" onClick={() => setDeleteStep("confirm")}>
                  Continue
                </button>
              ) : (
                <button
                  type="button"
                  className="btn bg-red-600 text-xs hover:bg-red-700"
                  disabled={savingJob}
                  onClick={() => {
                    setSavingJob(true);
                    void onDelete(row.id).then((ok) => {
                      setSavingJob(false);
                      setDeleteStep(null);
                      if (ok) onClose();
                    });
                  }}
                >
                  {savingJob ? "Deleting…" : "Delete"}
                </button>
              )}
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );

  if (typeof document === "undefined") return null;
  return createPortal(overlay, document.body);
}
