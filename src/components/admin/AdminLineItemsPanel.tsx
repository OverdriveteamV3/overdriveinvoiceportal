"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { formatMoney } from "@/lib/drafts";
import {
  catalogGroupTotal,
  catalogGroupsFromRecords,
  catalogLineItemsFromRecords,
  catalogStackItemsFromRecords,
  type CatalogGroup,
  type CatalogGroupItem,
} from "@/lib/catalog-line-items";
import { catalogSystemsFromRecords } from "@/lib/catalog-systems";
import type { StoredRecord } from "@/lib/storage/dataBins";
import {
  deleteStoredRecord,
  fetchBinRecords,
  upsertStorageRecord,
} from "@/lib/storage/dbClient";

type AdminLineItemsPanelProps = {
  records: StoredRecord[];
  loading: boolean;
  onRefresh: () => Promise<void>;
};

const EMPTY_FORM = {
  service: "",
  description: "",
  quantity: "1",
  unitPrice: 0,
};

const EMPTY_STACK_FORM = {
  service: "",
  description: "",
  recurring: "no" as "yes" | "no",
  unitPrice: 0,
};

const EMPTY_SYSTEM_FORM = {
  title: "",
  description: "",
  hours: "1",
  rate: 0,
};

type CatalogTab = "items" | "stack" | "systems" | "group";

const ADD_TABS: Array<{ id: CatalogTab; label: string }> = [
  { id: "items", label: "Line item" },
  { id: "stack", label: "Stack" },
  { id: "systems", label: "System" },
  { id: "group", label: "Group" },
];

function catalogSystems(records: StoredRecord[]) {
  return catalogSystemsFromRecords(
    records.filter(
      (record) =>
        record.data.catalog === true || record.id.startsWith("catalog-system-")
    )
  );
}

function CategoryRow({ title, value }: { title: string; value: number }) {
  return (
    <div className="flex items-stretch border-t border-zinc-200 bg-zinc-100 first:border-t-0">
      <div className="flex min-w-0 flex-1 items-center px-4 py-2.5 text-[11px] font-extrabold uppercase tracking-[0.14em] text-zinc-900">
        {title}
      </div>
      <div className="flex items-center border-l border-zinc-300 bg-zinc-300/70 px-4 text-[12px] font-bold tabular-nums tracking-normal text-zinc-900">
        {formatMoney(value)}
      </div>
    </div>
  );
}

function shareWidth(part: number, total: number) {
  if (total <= 0 || part <= 0) return "0%";
  return `${(part / total) * 100}%`;
}

function CatalogOverview({
  counts,
  values,
}: {
  counts: { lineItems: number; stack: number; systems: number; groups?: number };
  values: { lineItems: number; stack: number; systems: number };
}) {
  const totalCount = counts.lineItems + counts.stack + counts.systems;
  const totalValue = values.lineItems + values.stack + values.systems;
  const segments = [
    {
      title: "Line items",
      count: counts.lineItems,
      value: values.lineItems,
      bar: "bg-zinc-900",
    },
    {
      title: "Stack",
      count: counts.stack,
      value: values.stack,
      bar: "bg-zinc-500",
    },
    {
      title: "Systems",
      count: counts.systems,
      value: values.systems,
      bar: "bg-zinc-300",
    },
  ];

  return (
    <div className="grid overflow-hidden rounded-lg border border-zinc-200 bg-white sm:grid-cols-[10.5rem_1fr]">
      <div className="flex flex-col justify-between gap-3 border-b border-zinc-200 bg-zinc-100 px-4 py-3 sm:border-r sm:border-b-0">
        <p className="text-[11px] font-extrabold uppercase tracking-[0.14em] text-zinc-500">
          Listed
        </p>
        <p className="text-3xl font-bold leading-none tabular-nums text-zinc-900">
          {totalCount}
        </p>
        <p className="text-[10px] font-medium leading-tight text-zinc-500">
          {counts.lineItems} line · {counts.stack} stack · {counts.systems} systems
          {counts.groups
            ? ` · ${counts.groups} ${counts.groups === 1 ? "group" : "groups"}`
            : ""}
        </p>
      </div>
      <div className="px-4 py-3">
        <div className="flex h-2 overflow-hidden rounded-full bg-zinc-100">
          {segments.map((segment) => (
            <div
              key={segment.title}
              className={segment.bar}
              style={{ width: shareWidth(segment.value, totalValue) }}
            />
          ))}
        </div>
        <div className="mt-3 grid grid-cols-3 gap-3">
          {segments.map((segment) => (
            <div key={segment.title} className="min-w-0">
              <div className="flex items-center gap-1.5">
                <span className={`h-2 w-2 shrink-0 rounded-full ${segment.bar}`} />
                <p className="truncate text-[11px] font-extrabold uppercase tracking-[0.14em] text-zinc-900">
                  {segment.title}
                </p>
              </div>
              <p className="mt-1 text-lg font-bold leading-none tabular-nums text-zinc-900">
                {formatMoney(segment.value)}
              </p>
              <p className="mt-1 text-[10px] font-medium text-zinc-500">
                {segment.count} listed
              </p>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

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

function CurrencyInput({
  id,
  value,
  onChange,
  disabled,
  compact,
}: {
  id?: string;
  value: number;
  onChange: (value: number) => void;
  disabled?: boolean;
  compact?: boolean;
}) {
  const [focused, setFocused] = useState(false);
  const [display, setDisplay] = useState("");

  const handleFocus = () => {
    setFocused(true);
    setDisplay(value ? String(value) : "");
  };

  const handleBlur = () => {
    setFocused(false);
    onChange(parseCurrencyInput(display));
  };

  const handleChange = (raw: string) => {
    setDisplay(raw);
    onChange(parseCurrencyInput(raw));
  };

  return (
    <div className={compact ? "currency-wrap py-1.5" : "currency-wrap"}>
      <span className="currency-symbol">$</span>
      <input
        id={id}
        className="currency-field"
        inputMode="decimal"
        placeholder="0.00"
        disabled={disabled}
        value={focused ? display : value ? formatMoneyInput(value) : ""}
        onFocus={handleFocus}
        onBlur={handleBlur}
        onChange={(e) => handleChange(e.target.value)}
      />
    </div>
  );
}

export default function AdminLineItemsPanel({
  records,
  loading,
  onRefresh,
}: AdminLineItemsPanelProps) {
  const [form, setForm] = useState(EMPTY_FORM);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editForm, setEditForm] = useState(EMPTY_FORM);
  const [systemForm, setSystemForm] = useState(EMPTY_SYSTEM_FORM);
  const [systemEditingId, setSystemEditingId] = useState<string | null>(null);
  const [systemEditForm, setSystemEditForm] = useState(EMPTY_SYSTEM_FORM);
  const [systemRecords, setSystemRecords] = useState<StoredRecord[]>([]);
  const [systemsLoading, setSystemsLoading] = useState(true);
  const [stackForm, setStackForm] = useState(EMPTY_STACK_FORM);
  const [stackEditingId, setStackEditingId] = useState<string | null>(null);
  const [stackEditForm, setStackEditForm] = useState(EMPTY_STACK_FORM);
  const [addTab, setAddTab] = useState<CatalogTab>("items");
  const [groupName, setGroupName] = useState("");
  const [groupPicks, setGroupPicks] = useState<Record<string, boolean>>({});
  const [groupEditingId, setGroupEditingId] = useState<string | null>(null);
  const [groupExtras, setGroupExtras] = useState<CatalogGroupItem[]>([]);
  const groupFormRef = useRef<HTMLDivElement>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const loadSystems = async () => {
    setSystemsLoading(true);
    try {
      const data = (await fetchBinRecords("labor")) as { records?: StoredRecord[] };
      setSystemRecords(data.records ?? []);
    } catch {
      setError("Could not load systems.");
    } finally {
      setSystemsLoading(false);
    }
  };

  useEffect(() => {
    void loadSystems();
  }, []);

  const lineItems = useMemo(
    () => catalogLineItemsFromRecords(records),
    [records]
  );
  const stackItems = useMemo(
    () => catalogStackItemsFromRecords(records),
    [records]
  );
  const systems = useMemo(() => catalogSystems(systemRecords), [systemRecords]);
  const groups = useMemo(() => catalogGroupsFromRecords(records), [records]);

  const catalogValues = useMemo(
    () => ({
      lineItems: lineItems.reduce(
        (sum, item) => sum + item.quantity * item.unitPrice,
        0
      ),
      stack: stackItems.reduce(
        (sum, item) => sum + item.quantity * item.unitPrice,
        0
      ),
      systems: systems.reduce((sum, item) => sum + item.hours * item.rate, 0),
    }),
    [lineItems, stackItems, systems]
  );

  const resetForm = () => {
    setForm(EMPTY_FORM);
    setEditingId(null);
    setEditForm(EMPTY_FORM);
    setError(null);
  };

  const handleAdd = async (event: React.FormEvent) => {
    event.preventDefault();
    const service = form.service.trim();
    if (!service) {
      setError("Service name is required.");
      return;
    }

    setSaving(true);
    setError(null);
    setMessage(null);

    try {
      const id = `catalog-line-${crypto.randomUUID()}`;
      await upsertStorageRecord({
        id,
        binId: "lineItems",
        source: "admin-demo",
        data: {
          service,
          description: form.description.trim(),
          quantity: parseFloat(form.quantity) || 1,
          unitPrice: form.unitPrice,
          catalog: true,
        },
      });
      resetForm();
      setMessage(`Added "${service}" to line items.`);
      await onRefresh();
    } catch {
      setError("Failed to save line item.");
    } finally {
      setSaving(false);
    }
  };

  const startEdit = (item: { id: string; service: string; description: string; quantity: number; unitPrice: number }) => {
    setEditingId(item.id);
    setEditForm({
      service: item.service,
      description: item.description,
      quantity: String(item.quantity),
      unitPrice: item.unitPrice,
    });
    setError(null);
    setMessage(null);
  };

  const handleUpdate = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!editingId) return;

    const service = editForm.service.trim();
    if (!service) {
      setError("Service name is required.");
      return;
    }

    setSaving(true);
    setError(null);
    setMessage(null);

    try {
      await upsertStorageRecord({
        id: editingId,
        binId: "lineItems",
        source: "admin-demo",
        data: {
          service,
          description: editForm.description.trim(),
          quantity: parseFloat(editForm.quantity) || 1,
          unitPrice: editForm.unitPrice,
          catalog: true,
        },
      });
      resetForm();
      setMessage(`Updated "${service}".`);
      await onRefresh();
    } catch {
      setError("Failed to update line item.");
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (id: string, label: string) => {
    if (!window.confirm(`Delete "${label}" from line items?`)) return;

    setSaving(true);
    setError(null);
    setMessage(null);

    try {
      await deleteStoredRecord(id);
      if (editingId === id) resetForm();
      setMessage(`Deleted "${label}".`);
      await onRefresh();
    } catch {
      setError("Failed to delete line item.");
    } finally {
      setSaving(false);
    }
  };

  const resetStackForm = () => {
    setStackForm(EMPTY_STACK_FORM);
    setStackEditingId(null);
    setStackEditForm(EMPTY_STACK_FORM);
    setError(null);
  };

  const handleAddStack = async (event: React.FormEvent) => {
    event.preventDefault();
    const service = stackForm.service.trim();
    if (!service) {
      setError("Stack item name is required.");
      return;
    }

    setSaving(true);
    setError(null);
    setMessage(null);

    try {
      await upsertStorageRecord({
        id: `catalog-stack-${crypto.randomUUID()}`,
        binId: "lineItems",
        source: "admin-demo",
        data: {
          kind: "stack",
          service,
          description: stackForm.description.trim(),
          quantity: 1,
          unitPrice: stackForm.unitPrice,
          recurring: stackForm.recurring === "yes",
          catalog: true,
        },
      });
      resetStackForm();
      setMessage(`Added "${service}" to stack items.`);
      await onRefresh();
    } catch {
      setError("Failed to save stack item.");
    } finally {
      setSaving(false);
    }
  };

  const startStackEdit = (item: {
    id: string;
    service: string;
    description: string;
    quantity: number;
    unitPrice: number;
    recurring?: boolean;
  }) => {
    setStackEditingId(item.id);
    setStackEditForm({
      service: item.service,
      description: item.description,
      recurring: item.recurring ? "yes" : "no",
      unitPrice: item.unitPrice,
    });
    setError(null);
    setMessage(null);
  };

  const handleUpdateStack = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!stackEditingId) return;

    const service = stackEditForm.service.trim();
    if (!service) {
      setError("Stack item name is required.");
      return;
    }

    setSaving(true);
    setError(null);
    setMessage(null);

    try {
      await upsertStorageRecord({
        id: stackEditingId,
        binId: "lineItems",
        source: "admin-demo",
        data: {
          kind: "stack",
          service,
          description: stackEditForm.description.trim(),
          quantity: 1,
          unitPrice: stackEditForm.unitPrice,
          recurring: stackEditForm.recurring === "yes",
          catalog: true,
        },
      });
      resetStackForm();
      setMessage(`Updated "${service}".`);
      await onRefresh();
    } catch {
      setError("Failed to update stack item.");
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteStack = async (id: string, label: string) => {
    if (!window.confirm(`Delete "${label}" from stack items?`)) return;

    setSaving(true);
    setError(null);
    setMessage(null);

    try {
      await deleteStoredRecord(id);
      if (stackEditingId === id) resetStackForm();
      setMessage(`Deleted "${label}".`);
      await onRefresh();
    } catch {
      setError("Failed to delete stack item.");
    } finally {
      setSaving(false);
    }
  };

  const resetSystemForm = () => {
    setSystemForm(EMPTY_SYSTEM_FORM);
    setSystemEditingId(null);
    setSystemEditForm(EMPTY_SYSTEM_FORM);
    setError(null);
  };

  const handleAddSystem = async (event: React.FormEvent) => {
    event.preventDefault();
    const title = systemForm.title.trim();
    if (!title) {
      setError("System or application name is required.");
      return;
    }

    setSaving(true);
    setError(null);
    setMessage(null);

    try {
      await upsertStorageRecord({
        id: `catalog-system-${crypto.randomUUID()}`,
        binId: "labor",
        source: "admin-demo",
        data: {
          title,
          description: systemForm.description.trim(),
          hours: parseFloat(systemForm.hours) || 1,
          rate: systemForm.rate,
          catalog: true,
        },
      });
      resetSystemForm();
      setMessage(`Added "${title}" to systems.`);
      await loadSystems();
    } catch {
      setError("Failed to save system.");
    } finally {
      setSaving(false);
    }
  };

  const startSystemEdit = (item: {
    id: string;
    title: string;
    description: string;
    hours: number;
    rate: number;
  }) => {
    setSystemEditingId(item.id);
    setSystemEditForm({
      title: item.title,
      description: item.description,
      hours: String(item.hours),
      rate: item.rate,
    });
    setError(null);
    setMessage(null);
  };

  const handleUpdateSystem = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!systemEditingId) return;

    const title = systemEditForm.title.trim();
    if (!title) {
      setError("System or application name is required.");
      return;
    }

    setSaving(true);
    setError(null);
    setMessage(null);

    try {
      await upsertStorageRecord({
        id: systemEditingId,
        binId: "labor",
        source: "admin-demo",
        data: {
          title,
          description: systemEditForm.description.trim(),
          hours: parseFloat(systemEditForm.hours) || 1,
          rate: systemEditForm.rate,
          catalog: true,
        },
      });
      resetSystemForm();
      setMessage(`Updated "${title}".`);
      await loadSystems();
    } catch {
      setError("Failed to update system.");
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteSystem = async (id: string, label: string) => {
    if (!window.confirm(`Delete "${label}" from systems?`)) return;

    setSaving(true);
    setError(null);
    setMessage(null);

    try {
      await deleteStoredRecord(id);
      if (systemEditingId === id) resetSystemForm();
      setMessage(`Deleted "${label}".`);
      await loadSystems();
    } catch {
      setError("Failed to delete system.");
    } finally {
      setSaving(false);
    }
  };

  const groupOptions = [
    ...lineItems.map((item) => ({
      key: `line:${item.id}`,
      section: "Line items",
      kind: "line" as const,
      service: item.service,
      description: item.description,
      quantity: item.quantity,
      unitPrice: item.unitPrice,
      recurring: false,
    })),
    ...stackItems.map((item) => ({
      key: `stack:${item.id}`,
      section: "Stack",
      kind: "stack" as const,
      service: item.service,
      description: item.description,
      quantity: item.quantity,
      unitPrice: item.unitPrice,
      recurring: item.recurring === true,
    })),
    ...systems.map((item) => ({
      key: `system:${item.id}`,
      section: "Systems",
      kind: "system" as const,
      service: item.title,
      description: item.description,
      quantity: item.hours,
      unitPrice: item.rate,
      recurring: false,
    })),
  ];
  const groupChoices = [
    ...groupOptions,
    ...groupExtras.map((item, index) => ({
      key: `saved:${index}`,
      section: "Saved presets",
      kind: item.kind,
      service: item.service,
      description: item.description,
      quantity: item.quantity,
      unitPrice: item.unitPrice,
      recurring: item.recurring === true,
    })),
  ];
  const selectedGroupItems = groupChoices.filter((item) => groupPicks[item.key]);
  const selectedGroupTotal = selectedGroupItems.reduce(
    (sum, item) => sum + item.quantity * item.unitPrice,
    0
  );

  const handleSaveGroup = async (event: React.FormEvent) => {
    event.preventDefault();
    const name = groupName.trim();
    if (!name) {
      setError("Group name is required.");
      return;
    }
    if (selectedGroupItems.length === 0) {
      setError("Select at least one item for the group.");
      return;
    }

    setSaving(true);
    setError(null);
    setMessage(null);

    try {
      const items: CatalogGroupItem[] = selectedGroupItems.map((item) => ({
        kind: item.kind,
        service: item.service,
        description: item.description,
        quantity: item.quantity,
        unitPrice: item.unitPrice,
        ...(item.recurring ? { recurring: true } : {}),
      }));
      await upsertStorageRecord({
        id: groupEditingId ?? `catalog-group-${crypto.randomUUID()}`,
        binId: "lineItems",
        source: "admin-demo",
        label: name,
        data: {
          kind: "group",
          name,
          items,
        },
      });
      setGroupName("");
      setGroupPicks({});
      setGroupExtras([]);
      setGroupEditingId(null);
      setMessage(groupEditingId ? `Updated “${name}”.` : `Saved “${name}” for quick quotes.`);
      await onRefresh();
    } catch {
      setError("Failed to save group.");
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteGroup = async (id: string, label: string) => {
    if (!window.confirm(`Delete the “${label}” group?`)) return;
    setSaving(true);
    setError(null);
    setMessage(null);
    try {
      await deleteStoredRecord(id);
      if (groupEditingId === id) {
        setGroupEditingId(null);
        setGroupName("");
        setGroupPicks({});
        setGroupExtras([]);
      }
      setMessage(`Deleted “${label}”.`);
      await onRefresh();
    } catch {
      setError("Failed to delete group.");
    } finally {
      setSaving(false);
    }
  };

  const startEditGroup = (group: CatalogGroup) => {
    const picks: Record<string, boolean> = {};
    const extras: CatalogGroupItem[] = [];
    for (const item of group.items) {
      const match = groupOptions.find(
        (option) => option.kind === item.kind && option.service === item.service && !picks[option.key]
      );
      if (match) picks[match.key] = true;
      else extras.push(item);
    }
    extras.forEach((_, index) => {
      picks[`saved:${index}`] = true;
    });
    setGroupExtras(extras);
    setGroupPicks(picks);
    setGroupName(group.name);
    setGroupEditingId(group.id);
    setAddTab("group");
    setError(null);
    setMessage(null);
    requestAnimationFrame(() => {
      groupFormRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    });
  };

  const cancelGroupEdit = () => {
    setGroupEditingId(null);
    setGroupName("");
    setGroupPicks({});
    setGroupExtras([]);
  };

  return (
    <div className="space-y-6 p-6">
      <CatalogOverview
        counts={{
          lineItems: lineItems.length,
          stack: stackItems.length,
          systems: systems.length,
          groups: groups.length,
        }}
        values={catalogValues}
      />

      <div ref={groupFormRef} className="overflow-hidden rounded-lg border border-zinc-200 bg-white shadow-sm">
        <div className="flex flex-col gap-3 border-b border-zinc-200 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h3 className="text-sm font-semibold text-zinc-900">
              {addTab === "group"
                ? groupEditingId
                  ? "Edit group"
                  : "Quote group"
                : addTab === "stack"
                  ? "Add stack"
                  : addTab === "systems"
                    ? "Add system"
                    : "Add line item"}
            </h3>
            <p className="mt-0.5 text-xs text-zinc-500">
              {addTab === "group"
                ? "Bundle preset prices and drop the whole group onto a quote."
                : "Save a price the quote editor can reuse."}
            </p>
          </div>
          <div
            className="flex flex-wrap gap-1 rounded-lg bg-zinc-100 p-1"
            role="tablist"
            aria-label="Catalog entry"
          >
            {ADD_TABS.map((tab) => (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={addTab === tab.id}
                onClick={() => setAddTab(tab.id)}
                className={
                  addTab === tab.id
                    ? "rounded-md bg-white px-3 py-1.5 text-xs font-semibold text-zinc-900 shadow-sm"
                    : "rounded-md px-3 py-1.5 text-xs font-medium text-zinc-500 hover:text-zinc-800"
                }
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>
        <div className="px-4 py-4">
        {addTab === "items" ? (
            <form
              onSubmit={handleAdd}
              className="grid gap-3 sm:grid-cols-2"
            >
              <div>
                <label className="doc-label text-[10px]" htmlFor="line-service">
                  Service
                </label>
                <input
                  id="line-service"
                  className="field py-1.5 text-sm"
                  placeholder="e.g. Web design"
                  value={form.service}
                  onChange={(e) => setForm((prev) => ({ ...prev, service: e.target.value }))}
                  disabled={saving || editingId !== null}
                />
              </div>
              <div>
                <label className="doc-label text-[10px]" htmlFor="line-description">
                  Description
                </label>
                <input
                  id="line-description"
                  className="field py-1.5 text-sm"
                  placeholder="Optional details"
                  value={form.description}
                  onChange={(e) =>
                    setForm((prev) => ({ ...prev, description: e.target.value }))
                  }
                  disabled={saving || editingId !== null}
                />
              </div>
              <div>
                <label className="doc-label text-[10px]" htmlFor="line-qty">
                  Default qty
                </label>
                <input
                  id="line-qty"
                  className="field py-1.5 text-sm"
                  inputMode="decimal"
                  value={form.quantity}
                  onChange={(e) => setForm((prev) => ({ ...prev, quantity: e.target.value }))}
                  disabled={saving || editingId !== null}
                />
              </div>
              <div>
                <label className="doc-label text-[10px]" htmlFor="line-price">
                  Unit price
                </label>
                <CurrencyInput
                  id="line-price"
                  value={form.unitPrice}
                  onChange={(unitPrice) =>
                    setForm((prev) => ({ ...prev, unitPrice }))
                  }
                  disabled={saving || editingId !== null}
                  compact
                />
              </div>
              <button
                type="submit"
                disabled={saving || editingId !== null}
                className="btn mt-1 w-fit px-4 py-2 text-sm sm:col-span-2"
              >
                {saving ? "Saving…" : "Add line item"}
              </button>
            </form>
        ) : addTab === "stack" ? (
            <form
              onSubmit={handleAddStack}
              className="grid gap-3 sm:grid-cols-2"
            >
              <div>
                <label className="doc-label text-[10px]" htmlFor="stack-service">
                  Service
                </label>
                <input
                  id="stack-service"
                  className="field py-1.5 text-sm"
                  placeholder="e.g. Hosting setup"
                  value={stackForm.service}
                  onChange={(e) =>
                    setStackForm((prev) => ({ ...prev, service: e.target.value }))
                  }
                  disabled={saving || stackEditingId !== null}
                />
              </div>
              <div>
                <label className="doc-label text-[10px]" htmlFor="stack-description">
                  Description
                </label>
                <input
                  id="stack-description"
                  className="field py-1.5 text-sm"
                  placeholder="Optional details"
                  value={stackForm.description}
                  onChange={(e) =>
                    setStackForm((prev) => ({ ...prev, description: e.target.value }))
                  }
                  disabled={saving || stackEditingId !== null}
                />
              </div>
              <div>
                <label className="doc-label text-[10px]" htmlFor="stack-recurring">
                  Recurring
                </label>
                <select
                  id="stack-recurring"
                  className="field py-1.5 text-sm"
                  value={stackForm.recurring}
                  onChange={(e) =>
                    setStackForm((prev) => ({
                      ...prev,
                      recurring: e.target.value === "yes" ? "yes" : "no",
                    }))
                  }
                  disabled={saving || stackEditingId !== null}
                >
                  <option value="yes">Yes</option>
                  <option value="no">No</option>
                </select>
              </div>
              <div>
                <label className="doc-label text-[10px]" htmlFor="stack-price">
                  Unit price
                </label>
                <CurrencyInput
                  id="stack-price"
                  value={stackForm.unitPrice}
                  onChange={(unitPrice) =>
                    setStackForm((prev) => ({ ...prev, unitPrice }))
                  }
                  disabled={saving || stackEditingId !== null}
                  compact
                />
              </div>
              <button
                type="submit"
                disabled={saving || stackEditingId !== null}
                className="btn mt-1 w-fit px-4 py-2 text-sm sm:col-span-2"
              >
                {saving ? "Saving…" : "Add stack"}
              </button>
            </form>
        ) : addTab === "systems" ? (
            <form
              onSubmit={handleAddSystem}
              className="grid gap-3 sm:grid-cols-2"
            >
              <div>
                <label className="doc-label text-[10px]" htmlFor="system-title">
                  Name
                </label>
                <input
                  id="system-title"
                  className="field py-1.5 text-sm"
                  placeholder="e.g. AWS hosting"
                  value={systemForm.title}
                  onChange={(e) =>
                    setSystemForm((prev) => ({ ...prev, title: e.target.value }))
                  }
                  disabled={saving || systemEditingId !== null}
                />
              </div>
              <div>
                <label className="doc-label text-[10px]" htmlFor="system-description">
                  Description
                </label>
                <input
                  id="system-description"
                  className="field py-1.5 text-sm"
                  placeholder="e.g. Development hours"
                  value={systemForm.description}
                  onChange={(e) =>
                    setSystemForm((prev) => ({ ...prev, description: e.target.value }))
                  }
                  disabled={saving || systemEditingId !== null}
                />
              </div>
              <div>
                <label className="doc-label text-[10px]" htmlFor="system-hours">
                  Hours
                </label>
                <input
                  id="system-hours"
                  className="field py-1.5 text-sm"
                  inputMode="decimal"
                  value={systemForm.hours}
                  onChange={(e) =>
                    setSystemForm((prev) => ({ ...prev, hours: e.target.value }))
                  }
                  disabled={saving || systemEditingId !== null}
                />
              </div>
              <div>
                <label className="doc-label text-[10px]" htmlFor="system-rate">
                  Rate
                </label>
                <CurrencyInput
                  id="system-rate"
                  value={systemForm.rate}
                  onChange={(rate) => setSystemForm((prev) => ({ ...prev, rate }))}
                  disabled={saving || systemEditingId !== null}
                  compact
                />
              </div>
              <button
                type="submit"
                disabled={saving || systemEditingId !== null}
                className="btn mt-1 w-fit px-4 py-2 text-sm sm:col-span-2"
              >
                {saving ? "Saving…" : "Add system"}
              </button>
            </form>
        ) : (
          <form onSubmit={handleSaveGroup} className="grid gap-4">
            <div className="max-w-sm">
              <label className="doc-label text-[10px]" htmlFor="group-name">
                Group name
              </label>
              <input
                id="group-name"
                className="field py-1.5 text-sm"
                placeholder="e.g. Starter website"
                value={groupName}
                onChange={(event) => setGroupName(event.target.value)}
                disabled={saving}
              />
            </div>
            {groupChoices.length === 0 ? (
              <p className="text-sm text-zinc-500">
                Add a line item, stack item, or system first. Their prices become the presets in this group.
              </p>
            ) : (
              <div className="overflow-hidden rounded-lg border border-zinc-200">
                {["Line items", "Stack", "Systems", "Saved presets"].map((section) => {
                  const rows = groupChoices.filter((item) => item.section === section);
                  if (rows.length === 0) return null;
                  return (
                    <div key={section}>
                      <p className="border-b border-zinc-200 bg-zinc-50 px-3 py-2 text-[10px] font-extrabold uppercase tracking-[0.14em] text-zinc-500">
                        {section}
                      </p>
                      <ul>
                        {rows.map((item) => (
                          <li key={item.key} className="border-b border-zinc-100 last:border-b-0">
                            <label className="flex cursor-pointer items-center gap-3 px-3 py-2.5">
                              <input
                                type="checkbox"
                                className="h-4 w-4"
                                checked={groupPicks[item.key] === true}
                                onChange={(event) =>
                                  setGroupPicks((prev) => ({
                                    ...prev,
                                    [item.key]: event.target.checked,
                                  }))
                                }
                                disabled={saving}
                              />
                              <span className="min-w-0 flex-1">
                                <span className="block truncate text-sm font-medium text-zinc-900">
                                  {item.service}
                                </span>
                                {item.description ? (
                                  <span className="block truncate text-xs text-zinc-500">
                                    {item.description}
                                  </span>
                                ) : null}
                              </span>
                              <span className="shrink-0 text-sm font-semibold tabular-nums text-zinc-900">
                                {formatMoney(item.quantity * item.unitPrice)}
                              </span>
                            </label>
                          </li>
                        ))}
                      </ul>
                    </div>
                  );
                })}
              </div>
            )}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-sm text-zinc-600">
                {selectedGroupItems.length} selected
                <span className="mx-2 text-zinc-300">·</span>
                <span className="font-semibold tabular-nums text-zinc-900">
                  {formatMoney(selectedGroupTotal)}
                </span>
              </p>
              <div className="flex gap-2">
                {groupEditingId ? (
                  <button type="button" className="btn-outline px-4 py-2 text-sm" onClick={cancelGroupEdit}>
                    Cancel
                  </button>
                ) : null}
                <button
                  type="submit"
                  className="btn px-4 py-2 text-sm"
                  disabled={saving || groupChoices.length === 0}
                >
                  {saving ? "Saving…" : groupEditingId ? "Save changes" : "Save group"}
                </button>
              </div>
            </div>
          </form>
        )}
        </div>
      </div>

      {(error || message) && (
        <div
          className={`rounded-md px-4 py-2 text-sm ${
            error ? "bg-red-50 text-red-700" : "bg-blue-50 text-blue-800"
          }`}
        >
          {error ?? message}
        </div>
      )}

      {groups.length > 0 && (
        <div className="overflow-hidden rounded-lg border border-zinc-200 bg-white">
          <CategoryRow
            title="Quote groups"
            value={groups.reduce((sum, group) => sum + catalogGroupTotal(group), 0)}
          />
          <ul>
            {groups.map((group) => (
              <li
                key={group.id}
                className="flex items-center gap-3 border-t border-zinc-200 px-4 py-3"
              >
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-semibold text-zinc-900">{group.name}</p>
                  <p className="mt-0.5 truncate text-xs text-zinc-500">
                    {group.items.map((item) => item.service).join(" · ")}
                  </p>
                </div>
                <p className="shrink-0 text-sm font-semibold tabular-nums text-zinc-900">
                  {formatMoney(catalogGroupTotal(group))}
                </p>
                <button
                  type="button"
                  className="btn-outline px-2 py-1 text-xs"
                  disabled={saving}
                  onClick={() => startEditGroup(group)}
                >
                  Edit
                </button>
                <button
                  type="button"
                  className="btn-outline px-2 py-1 text-xs"
                  disabled={saving}
                  onClick={() => void handleDeleteGroup(group.id, group.name)}
                >
                  Delete
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="overflow-hidden rounded-lg border border-zinc-200">
        <CategoryRow title="Line items" value={catalogValues.lineItems} />
        {loading ? (
          <p className="px-4 py-3 text-sm text-zinc-500">Loading line items…</p>
        ) : lineItems.length === 0 ? null : (
          <div className="overflow-x-auto">
            <table className="line-items w-full min-w-[640px]">
              <thead>
                <tr>
                  <th className="text-left">Service</th>
                  <th className="text-left">Description</th>
                  <th className="text-center">Qty</th>
                  <th className="text-right">Rate</th>
                  <th className="text-right">Amount</th>
                  <th className="text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {lineItems.map((item) =>
                  editingId === item.id ? (
                    <tr key={item.id}>
                      <td colSpan={6} className="!bg-blue-50/40 p-4">
                        <form
                          onSubmit={handleUpdate}
                          className="grid gap-3 sm:grid-cols-6"
                        >
                          <input
                            className="field sm:col-span-2"
                            value={editForm.service}
                            onChange={(e) =>
                              setEditForm((prev) => ({
                                ...prev,
                                service: e.target.value,
                              }))
                            }
                            placeholder="Service"
                          />
                          <input
                            className="field sm:col-span-2"
                            value={editForm.description}
                            onChange={(e) =>
                              setEditForm((prev) => ({
                                ...prev,
                                description: e.target.value,
                              }))
                            }
                            placeholder="Description"
                          />
                          <input
                            className="field"
                            value={editForm.quantity}
                            onChange={(e) =>
                              setEditForm((prev) => ({
                                ...prev,
                                quantity: e.target.value,
                              }))
                            }
                            placeholder="Qty"
                          />
                          <div className="sm:col-span-1">
                            <CurrencyInput
                              value={editForm.unitPrice}
                              onChange={(unitPrice) =>
                                setEditForm((prev) => ({ ...prev, unitPrice }))
                              }
                              disabled={saving}
                            />
                          </div>
                          <div className="flex gap-2 sm:col-span-6">
                            <button type="submit" disabled={saving} className="btn text-xs">
                              {saving ? "Saving…" : "Save"}
                            </button>
                            <button
                              type="button"
                              onClick={resetForm}
                              className="btn-outline text-xs"
                            >
                              Cancel
                            </button>
                          </div>
                        </form>
                      </td>
                    </tr>
                  ) : (
                    <tr key={item.id}>
                      <td className="font-medium text-zinc-900">{item.service}</td>
                      <td className="text-zinc-600">{item.description || "—"}</td>
                      <td className="text-center">{item.quantity}</td>
                      <td className="text-right">{formatMoney(item.unitPrice)}</td>
                      <td className="text-right font-medium">
                        {formatMoney(item.quantity * item.unitPrice)}
                      </td>
                      <td className="text-right">
                        <div className="flex justify-end gap-1">
                          <button
                            type="button"
                            onClick={() => startEdit(item)}
                            disabled={saving}
                            className="btn-outline px-2 py-1 text-xs"
                          >
                            Edit
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDelete(item.id, item.service)}
                            disabled={saving}
                            className="btn-ghost text-xs"
                          >
                            Delete
                          </button>
                        </div>
                      </td>
                    </tr>
                  )
                )}
              </tbody>
            </table>
          </div>
        )}
        <CategoryRow title="Stack" value={catalogValues.stack} />
        {loading ? (
          <p className="px-4 py-3 text-sm text-zinc-500">Loading stack…</p>
        ) : stackItems.length === 0 ? null : (
            <div className="overflow-x-auto">
              <table className="line-items w-full min-w-[640px]">
                <thead>
                  <tr>
                    <th className="text-left">Service</th>
                    <th className="text-left">Description</th>
                    <th className="text-center">Recurring</th>
                    <th className="text-right">Rate</th>
                    <th className="text-right">Amount</th>
                    <th className="text-right">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {stackItems.map((item) =>
                    stackEditingId === item.id ? (
                      <tr key={item.id}>
                        <td colSpan={6} className="!bg-blue-50/40 p-4">
                          <form
                            onSubmit={handleUpdateStack}
                            className="grid gap-3 sm:grid-cols-6"
                          >
                            <input
                              className="field sm:col-span-2"
                              value={stackEditForm.service}
                              onChange={(e) =>
                                setStackEditForm((prev) => ({
                                  ...prev,
                                  service: e.target.value,
                                }))
                              }
                              disabled={saving}
                            />
                            <input
                              className="field sm:col-span-2"
                              value={stackEditForm.description}
                              onChange={(e) =>
                                setStackEditForm((prev) => ({
                                  ...prev,
                                  description: e.target.value,
                                }))
                              }
                              disabled={saving}
                            />
                            <select
                              className="field"
                              value={stackEditForm.recurring}
                              onChange={(e) =>
                                setStackEditForm((prev) => ({
                                  ...prev,
                                  recurring: e.target.value === "yes" ? "yes" : "no",
                                }))
                              }
                              disabled={saving}
                              aria-label="Recurring"
                            >
                              <option value="yes">Yes</option>
                              <option value="no">No</option>
                            </select>
                            <CurrencyInput
                              value={stackEditForm.unitPrice}
                              onChange={(unitPrice) =>
                                setStackEditForm((prev) => ({ ...prev, unitPrice }))
                              }
                              disabled={saving}
                            />
                            <div className="flex gap-2 sm:col-span-6">
                              <button type="submit" disabled={saving} className="btn text-xs">
                                Save
                              </button>
                              <button
                                type="button"
                                onClick={resetStackForm}
                                disabled={saving}
                                className="btn-ghost text-xs"
                              >
                                Cancel
                              </button>
                            </div>
                          </form>
                        </td>
                      </tr>
                    ) : (
                      <tr key={item.id}>
                        <td>{item.service}</td>
                        <td className="text-zinc-500">{item.description || "—"}</td>
                        <td className="text-center">{item.recurring ? "Yes" : "No"}</td>
                        <td className="text-right">{formatMoney(item.unitPrice)}</td>
                        <td className="text-right">
                          {formatMoney(item.quantity * item.unitPrice)}
                        </td>
                        <td>
                          <div className="flex justify-end gap-2">
                            <button
                              type="button"
                              onClick={() => startStackEdit(item)}
                              disabled={saving}
                              className="btn-ghost text-xs"
                            >
                              Edit
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeleteStack(item.id, item.service)}
                              disabled={saving}
                              className="btn-ghost text-xs"
                            >
                              Delete
                            </button>
                          </div>
                        </td>
                      </tr>
                    )
                  )}
                </tbody>
              </table>
            </div>
        )}
        <CategoryRow title="Systems" value={catalogValues.systems} />
        {systemsLoading ? (
          <p className="px-4 py-3 text-sm text-zinc-500">Loading systems…</p>
        ) : systems.length === 0 ? null : (
          <div className="overflow-x-auto">
            <table className="line-items w-full min-w-[640px]">
              <thead>
                <tr>
                  <th className="text-left">Name</th>
                  <th className="text-left">Description</th>
                  <th className="text-center">Hours</th>
                  <th className="text-right">Rate</th>
                  <th className="text-right">Amount</th>
                  <th className="text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {systems.map((item) =>
                  systemEditingId === item.id ? (
                    <tr key={item.id}>
                      <td colSpan={6} className="!bg-blue-50/40 p-4">
                        <form
                          onSubmit={handleUpdateSystem}
                          className="grid gap-3 sm:grid-cols-6"
                        >
                          <input
                            className="field sm:col-span-2"
                            value={systemEditForm.title}
                            onChange={(e) =>
                              setSystemEditForm((prev) => ({ ...prev, title: e.target.value }))
                            }
                            placeholder="Name"
                          />
                          <input
                            className="field sm:col-span-2"
                            value={systemEditForm.description}
                            onChange={(e) =>
                              setSystemEditForm((prev) => ({
                                ...prev,
                                description: e.target.value,
                              }))
                            }
                            placeholder="Description"
                          />
                          <input
                            className="field"
                            value={systemEditForm.hours}
                            onChange={(e) =>
                              setSystemEditForm((prev) => ({ ...prev, hours: e.target.value }))
                            }
                            placeholder="Hours"
                          />
                          <CurrencyInput
                            value={systemEditForm.rate}
                            onChange={(rate) =>
                              setSystemEditForm((prev) => ({ ...prev, rate }))
                            }
                            disabled={saving}
                          />
                          <div className="flex gap-2 sm:col-span-6">
                            <button type="submit" disabled={saving} className="btn text-xs">
                              {saving ? "Saving…" : "Save"}
                            </button>
                            <button
                              type="button"
                              onClick={resetSystemForm}
                              className="btn-outline text-xs"
                            >
                              Cancel
                            </button>
                          </div>
                        </form>
                      </td>
                    </tr>
                  ) : (
                    <tr key={item.id}>
                      <td className="font-medium text-zinc-900">{item.title}</td>
                      <td className="text-zinc-600">{item.description || "—"}</td>
                      <td className="text-center">{item.hours}</td>
                      <td className="text-right">{formatMoney(item.rate)}</td>
                      <td className="text-right font-medium">
                        {formatMoney(item.hours * item.rate)}
                      </td>
                      <td className="text-right">
                        <div className="flex justify-end gap-1">
                          <button
                            type="button"
                            onClick={() => startSystemEdit(item)}
                            disabled={saving}
                            className="btn-outline px-2 py-1 text-xs"
                          >
                            Edit
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteSystem(item.id, item.title)}
                            disabled={saving}
                            className="btn-ghost text-xs"
                          >
                            Delete
                          </button>
                        </div>
                      </td>
                    </tr>
                  )
                )}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
