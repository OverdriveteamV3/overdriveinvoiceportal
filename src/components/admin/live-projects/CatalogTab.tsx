"use client";

import { useMemo, useState } from "react";
import {
  Drawer,
  Feedback,
  FilterPills,
  ImageField,
  StatusBadge,
  api,
  field,
  imageUrl,
  label,
  money,
  sitePath,
  toCents,
  useAction,
  useRemote,
  type CatalogItem,
  type Category,
  type ItemKind,
} from "./shared";

type Props = { siteId: string; domain: string; defaultKind: ItemKind; nouns: { one: string; many: string } };

type Draft = {
  id?: string;
  kind: ItemKind;
  categoryId: string;
  name: string;
  description: string;
  longDescription: string;
  price: string;
  available: boolean;
  trackStock: boolean;
  stockQty: string;
  durationMin: string;
  image: string;
  featured: boolean;
  sortOrder: string;
  attributes: string;
};

function toDraft(item: CatalogItem | null, kind: ItemKind, categoryId: string): Draft {
  return {
    id: item?.id,
    kind: item?.kind ?? kind,
    categoryId: item ? (item.categoryId ?? "") : categoryId,
    name: item?.name ?? "",
    description: item?.description ?? "",
    longDescription: item?.longDescription ?? "",
    price: item ? (item.priceCents / 100).toFixed(2) : "",
    available: item?.available ?? true,
    trackStock: item ? item.stockQty !== null : false,
    stockQty: item?.stockQty != null ? String(item.stockQty) : "0",
    durationMin: item?.durationMin != null ? String(item.durationMin) : kind === "service" ? "30" : "",
    image: item?.image ?? "",
    featured: item?.featured ?? false,
    sortOrder: String(item?.sortOrder ?? 0),
    attributes: item && Object.keys(item.attributes ?? {}).length ? JSON.stringify(item.attributes, null, 2) : "",
  };
}

function ItemEditor({
  siteId,
  domain,
  draft: initial,
  categories,
  nouns,
  onClose,
  onSaved,
}: {
  siteId: string;
  domain: string;
  draft: Draft;
  categories: Category[];
  nouns: Props["nouns"];
  onClose: () => void;
  onSaved: (message: string) => void;
}) {
  const [draft, setDraft] = useState(initial);
  const { busy, error, run, setError } = useAction();
  const set = (patch: Partial<Draft>) => setDraft((d) => ({ ...d, ...patch }));

  function save() {
    const priceCents = toCents(draft.price);
    if (!draft.name.trim()) return setError("Name is required.");
    if (!Number.isFinite(priceCents)) return setError("Enter a valid price.");
    let attributes: Record<string, unknown> = {};
    if (draft.attributes.trim()) {
      try {
        attributes = JSON.parse(draft.attributes) as Record<string, unknown>;
      } catch {
        return setError("Extra details must be valid JSON.");
      }
    }
    const body = {
      kind: draft.kind,
      categoryId: draft.categoryId || null,
      name: draft.name.trim(),
      description: draft.description,
      longDescription: draft.longDescription,
      priceCents,
      available: draft.available,
      stockQty: draft.trackStock ? Math.max(0, Math.floor(Number(draft.stockQty) || 0)) : null,
      durationMin: draft.kind === "service" ? Math.max(5, Math.floor(Number(draft.durationMin) || 30)) : null,
      image: draft.image,
      featured: draft.featured,
      sortOrder: Math.floor(Number(draft.sortOrder) || 0),
      attributes,
    };
    void run(async () => {
      if (draft.id) {
        await api(sitePath(siteId, `catalog/items/${encodeURIComponent(draft.id)}`), { method: "PATCH", body });
        onSaved(`${body.name} updated. The live site shows it right away.`);
      } else {
        await api(sitePath(siteId, "catalog/items"), { method: "POST", body });
        onSaved(`${body.name} added to the ${nouns.one.toLowerCase()} list.`);
      }
    });
  }

  return (
    <Drawer title={draft.id ? `Edit ${draft.name || nouns.one.toLowerCase()}` : `New ${nouns.one.toLowerCase()}`} onClose={onClose}>
      <label className={label}>
        Name
        <input className={field} value={draft.name} onChange={(e) => set({ name: e.target.value })} autoFocus />
      </label>
      <div className="grid grid-cols-2 gap-3">
        <label className={label}>
          Price
          <input className={field} inputMode="decimal" placeholder="0.00" value={draft.price} onChange={(e) => set({ price: e.target.value })} />
        </label>
        <label className={label}>
          Type
          <select className={field} value={draft.kind} onChange={(e) => set({ kind: e.target.value as ItemKind })}>
            <option value="menu">Menu item</option>
            <option value="product">Product</option>
            <option value="service">Bookable service</option>
          </select>
        </label>
        <label className={label}>
          Category
          <select className={field} value={draft.categoryId} onChange={(e) => set({ categoryId: e.target.value })}>
            <option value="">No category</option>
            {categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
        <label className={label}>
          Sort order
          <input className={field} inputMode="numeric" value={draft.sortOrder} onChange={(e) => set({ sortOrder: e.target.value })} />
        </label>
        {draft.kind === "service" ? (
          <label className={label}>
            Duration (minutes)
            <input className={field} inputMode="numeric" value={draft.durationMin} onChange={(e) => set({ durationMin: e.target.value })} />
          </label>
        ) : null}
      </div>

      <label className={label}>
        Short description
        <input className={field} value={draft.description} maxLength={2000} onChange={(e) => set({ description: e.target.value })} />
      </label>
      <label className={label}>
        Full description
        <textarea
          className={`${field} min-h-20`}
          value={draft.longDescription}
          maxLength={10000}
          onChange={(e) => set({ longDescription: e.target.value })}
        />
      </label>

      <div>
        <p className={label}>Image</p>
        <div className="mt-1">
          <ImageField siteId={siteId} domain={domain} value={draft.image} folder={draft.kind === "menu" ? "menu" : "catalog"} onChange={(image) => set({ image })} />
        </div>
      </div>

      <div className="space-y-2 rounded-lg bg-zinc-50 p-3 text-sm text-zinc-800">
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={draft.available} onChange={(e) => set({ available: e.target.checked })} />
          Available on the website
        </label>
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={draft.featured} onChange={(e) => set({ featured: e.target.checked })} />
          Featured
        </label>
        {draft.kind !== "service" ? (
          <div className="flex flex-wrap items-center gap-2">
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={draft.trackStock} onChange={(e) => set({ trackStock: e.target.checked })} />
              Track stock
            </label>
            {draft.trackStock ? (
              <input
                className="w-24 rounded-md border border-zinc-200 bg-white px-2 py-1 text-sm"
                inputMode="numeric"
                value={draft.stockQty}
                onChange={(e) => set({ stockQty: e.target.value })}
                aria-label="Units in stock"
              />
            ) : (
              <span className="text-xs text-zinc-500">Unlimited</span>
            )}
          </div>
        ) : null}
      </div>

      <details className="rounded-lg ring-1 ring-zinc-200">
        <summary className="cursor-pointer px-3 py-2 text-xs font-semibold text-zinc-600">Extra details (site-specific)</summary>
        <div className="p-3 pt-0">
          <p className="mb-1 text-[11px] text-zinc-500">
            Fields the client&apos;s site reads, such as heat level or allergens. Leave as is unless you know the site uses them.
          </p>
          <textarea
            className={`${field} min-h-28 font-mono text-xs`}
            value={draft.attributes}
            placeholder="{}"
            onChange={(e) => set({ attributes: e.target.value })}
          />
        </div>
      </details>

      <Feedback error={error} />
      <div className="flex justify-end gap-2">
        <button type="button" className="btn-outline text-xs" onClick={onClose}>
          Cancel
        </button>
        <button type="button" className="btn text-xs" disabled={busy} onClick={save}>
          {busy ? "Saving…" : draft.id ? "Save changes" : `Add ${nouns.one.toLowerCase()}`}
        </button>
      </div>
    </Drawer>
  );
}

function CategoryManager({
  siteId,
  categories,
  itemCounts,
  onClose,
  onChanged,
}: {
  siteId: string;
  categories: Category[];
  itemCounts: Map<string, number>;
  onClose: () => void;
  onChanged: () => void;
}) {
  const [names, setNames] = useState<Record<string, string>>({});
  const [newName, setNewName] = useState("");
  const { busy, error, notice, run } = useAction(onChanged);
  const nextSort = categories.reduce((max, c) => Math.max(max, c.sortOrder), -1) + 1;

  const save = (category: Category, patch: Partial<Category>) =>
    run(
      () =>
        api(sitePath(siteId, `catalog/categories/${encodeURIComponent(category.id)}`), {
          method: "PUT",
          body: { name: patch.name ?? category.name, sortOrder: patch.sortOrder ?? category.sortOrder, available: patch.available ?? category.available },
        }).then(() => undefined),
      "Category saved.",
    );

  const move = (index: number, dir: -1 | 1) => {
    const order = [...categories];
    const [moved] = order.splice(index, 1);
    if (!moved) return;
    order.splice(index + dir, 0, moved);
    void run(async () => {
      await Promise.all(
        order
          .map((category, sortOrder) => ({ category, sortOrder }))
          .filter(({ category, sortOrder }) => category.sortOrder !== sortOrder)
          .map(({ category, sortOrder }) =>
            api(sitePath(siteId, `catalog/categories/${encodeURIComponent(category.id)}`), {
              method: "PUT",
              body: { name: category.name, available: category.available, sortOrder },
            }),
          ),
      );
    });
  };

  return (
    <Drawer title="Categories" onClose={onClose}>
      <Feedback error={error} notice={notice} />
      <ul className="divide-y divide-zinc-100 rounded-lg ring-1 ring-zinc-200">
        {categories.map((category, index) => (
          <li key={category.id} className="flex flex-wrap items-center gap-2 px-3 py-2">
            <div className="flex flex-col">
              <button type="button" className="text-[10px] text-zinc-500 disabled:opacity-30" disabled={busy || index === 0} onClick={() => move(index, -1)} aria-label="Move up">
                ▲
              </button>
              <button
                type="button"
                className="text-[10px] text-zinc-500 disabled:opacity-30"
                disabled={busy || index === categories.length - 1}
                onClick={() => move(index, 1)}
                aria-label="Move down"
              >
                ▼
              </button>
            </div>
            <input
              className="min-w-0 flex-1 rounded-md border border-zinc-200 px-2 py-1 text-sm"
              value={names[category.id] ?? category.name}
              onChange={(e) => setNames((n) => ({ ...n, [category.id]: e.target.value }))}
              onBlur={() => {
                const next = names[category.id]?.trim();
                if (next && next !== category.name) void save(category, { name: next });
              }}
            />
            <span className="text-[11px] text-zinc-500">{itemCounts.get(category.id) ?? 0} items</span>
            <label className="flex items-center gap-1 text-xs text-zinc-600">
              <input type="checkbox" checked={category.available} disabled={busy} onChange={(e) => void save(category, { available: e.target.checked })} />
              Shown
            </label>
            <button
              type="button"
              className="text-xs font-semibold text-rose-600 disabled:opacity-40"
              disabled={busy}
              onClick={() => {
                const count = itemCounts.get(category.id) ?? 0;
                const warning = count ? ` Its ${count} item(s) will be left without a category.` : "";
                if (!window.confirm(`Delete the "${category.name}" category?${warning}`)) return;
                void run(
                  () => api(sitePath(siteId, `catalog/categories/${encodeURIComponent(category.id)}`), { method: "DELETE" }).then(() => undefined),
                  "Category deleted.",
                );
              }}
            >
              Delete
            </button>
          </li>
        ))}
        {!categories.length ? <li className="px-3 py-3 text-sm text-zinc-500">No categories yet.</li> : null}
      </ul>
      <form
        className="flex gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          const name = newName.trim();
          if (!name) return;
          void run(async () => {
            await api(sitePath(siteId, "catalog/categories"), { method: "POST", body: { name, sortOrder: nextSort } });
            setNewName("");
          }, `${name} added.`);
        }}
      >
        <input className={`${field} mt-0`} placeholder="New category name" value={newName} onChange={(e) => setNewName(e.target.value)} />
        <button type="submit" className="btn shrink-0 text-xs" disabled={busy || !newName.trim()}>
          Add
        </button>
      </form>
    </Drawer>
  );
}

function StockCell({ siteId, item, onChanged }: { siteId: string; item: CatalogItem; onChanged: () => void }) {
  const { busy, run } = useAction(onChanged);
  if (item.kind === "service") return <span className="text-xs text-zinc-500">{item.durationMin ? `${item.durationMin} min` : "—"}</span>;
  if (item.stockQty === null) return <span className="text-xs text-zinc-400">Unlimited</span>;
  const adjust = (delta: number) =>
    run(() => api(sitePath(siteId, `catalog/items/${encodeURIComponent(item.id)}/stock`), { method: "POST", body: { delta } }).then(() => undefined));
  return (
    <div className="inline-flex items-center gap-1">
      <button type="button" className="h-6 w-6 rounded bg-zinc-100 text-sm font-bold text-zinc-700 disabled:opacity-40" disabled={busy || item.stockQty <= 0} onClick={() => void adjust(-1)} aria-label="Remove one">
        −
      </button>
      <span className={`w-8 text-center text-sm font-semibold tabular-nums ${item.stockQty === 0 ? "text-rose-600" : item.stockQty <= 5 ? "text-amber-700" : "text-zinc-800"}`}>
        {item.stockQty}
      </span>
      <button type="button" className="h-6 w-6 rounded bg-zinc-100 text-sm font-bold text-zinc-700 disabled:opacity-40" disabled={busy} onClick={() => void adjust(1)} aria-label="Add one">
        +
      </button>
    </div>
  );
}

export default function CatalogTab({ siteId, domain, defaultKind, nouns }: Props) {
  const [reload, setReload] = useState(0);
  const refresh = () => setReload((n) => n + 1);
  const { data, error: loadError, loading } = useRemote<{ categories: Category[]; items: CatalogItem[] }>(
    sitePath(siteId, "catalog?includeUnavailable=1"),
    reload,
  );
  const [kind, setKind] = useState<"all" | ItemKind>("all");
  const [query, setQuery] = useState("");
  const [editing, setEditing] = useState<Draft | null>(null);
  const [managingCategories, setManagingCategories] = useState(false);
  const { busy, error, notice, run, setNotice } = useAction(refresh);

  const categories = useMemo(() => [...(data?.categories ?? [])].sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name)), [data]);
  const items = useMemo(() => data?.items ?? [], [data]);
  const itemCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const item of items) if (item.categoryId) counts.set(item.categoryId, (counts.get(item.categoryId) ?? 0) + 1);
    return counts;
  }, [items]);
  const kindsPresent = useMemo(() => new Set(items.map((i) => i.kind)), [items]);

  const q = query.trim().toLowerCase();
  const visible = items.filter(
    (item) => (kind === "all" || item.kind === kind) && (!q || item.name.toLowerCase().includes(q) || item.description.toLowerCase().includes(q)),
  );
  const groups = [
    ...categories.map((c) => ({ id: c.id, name: c.name, hidden: !c.available, items: visible.filter((i) => i.categoryId === c.id) })),
    {
      id: "",
      name: "No category",
      hidden: false,
      items: visible.filter((i) => !i.categoryId || !categories.some((c) => c.id === i.categoryId)),
    },
  ].filter((g) => g.items.length);

  const patch = (item: CatalogItem, body: Partial<CatalogItem>, message: string) =>
    run(
      () => api(sitePath(siteId, `catalog/items/${encodeURIComponent(item.id)}`), { method: "PATCH", body }).then(() => undefined),
      message,
    );

  const totals = {
    items: items.length,
    hidden: items.filter((i) => !i.available).length,
    out: items.filter((i) => i.stockQty === 0).length,
    low: items.filter((i) => i.stockQty !== null && i.stockQty > 0 && i.stockQty <= 5).length,
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-2 text-xs">
          <StatusBadge tone="zinc">{totals.items} {nouns.many.toLowerCase()}</StatusBadge>
          {totals.hidden ? <StatusBadge tone="zinc">{totals.hidden} hidden</StatusBadge> : null}
          {totals.low ? <StatusBadge tone="amber">{totals.low} low stock</StatusBadge> : null}
          {totals.out ? <StatusBadge tone="rose">{totals.out} sold out</StatusBadge> : null}
        </div>
        <div className="flex gap-2">
          <button type="button" className="btn-outline text-xs" onClick={() => setManagingCategories(true)}>
            Categories ({categories.length})
          </button>
          <button
            type="button"
            className="btn text-xs"
            onClick={() => setEditing(toDraft(null, kind === "all" ? defaultKind : kind, ""))}
          >
            + Add {nouns.one.toLowerCase()}
          </button>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <input className={`${field} mt-0 max-w-xs`} placeholder={`Search ${nouns.many.toLowerCase()}`} value={query} onChange={(e) => setQuery(e.target.value)} />
        {kindsPresent.size > 1 ? (
          <FilterPills
            ariaLabel="Item type"
            value={kind}
            onChange={setKind}
            options={[
              ["all", "All"],
              ["menu", "Menu"],
              ["product", "Products"],
              ["service", "Services"],
            ]}
          />
        ) : null}
      </div>

      <Feedback error={loadError ?? error} notice={notice} />
      {loading && !data ? <p className="text-sm text-zinc-500">Loading {nouns.many.toLowerCase()}…</p> : null}
      {data && !items.length ? (
        <div className="rounded-xl bg-zinc-50 px-4 py-8 text-center text-sm text-zinc-500">
          No {nouns.many.toLowerCase()} yet. Add the first one to put it on the site.
        </div>
      ) : null}

      {groups.map((group) => (
        <section key={group.id || "none"} className="overflow-hidden rounded-xl ring-1 ring-zinc-200">
          <header className="flex items-center justify-between bg-zinc-50 px-3 py-2">
            <h4 className="text-xs font-bold uppercase tracking-[0.08em] text-zinc-600">
              {group.name} <span className="font-medium text-zinc-400">· {group.items.length}</span>
            </h4>
            {group.hidden ? <StatusBadge tone="zinc">Category hidden</StatusBadge> : null}
          </header>
          <ul className="divide-y divide-zinc-100 bg-white">
            {group.items.map((item) => (
              <li key={item.id} className={`flex flex-wrap items-center gap-3 px-3 py-2.5 ${item.available ? "" : "opacity-60"}`}>
                <div className="h-12 w-12 shrink-0 overflow-hidden rounded-md bg-zinc-100">
                  {item.image ? (
                    // eslint-disable-next-line @next/next/no-img-element -- client media lives on several hosts
                    <img src={imageUrl(item.image, domain)} alt="" className="h-full w-full object-cover" loading="lazy" />
                  ) : null}
                </div>
                <button type="button" className="min-w-0 flex-1 text-left" onClick={() => setEditing(toDraft(item, item.kind, item.categoryId ?? ""))}>
                  <p className="truncate text-sm font-semibold text-zinc-900">
                    {item.name}
                    {item.featured ? <span className="ml-2 text-[10px] font-bold uppercase text-[#0560b5]">Featured</span> : null}
                  </p>
                  <p className="truncate text-xs text-zinc-500">{item.description || "No description"}</p>
                </button>
                <span className="w-20 text-right text-sm font-semibold tabular-nums text-zinc-900">{money(item.priceCents)}</span>
                <div className="w-28 text-center">
                  <StockCell siteId={siteId} item={item} onChanged={refresh} />
                </div>
                <label className="flex w-24 items-center gap-1.5 text-xs text-zinc-600">
                  <input
                    type="checkbox"
                    checked={item.available}
                    disabled={busy}
                    onChange={(e) => void patch(item, { available: e.target.checked }, `${item.name} is ${e.target.checked ? "back on" : "hidden from"} the site.`)}
                  />
                  {item.available ? "Available" : "Hidden"}
                </label>
                <div className="flex gap-1">
                  <button type="button" className="btn-outline px-2 py-1 text-xs" onClick={() => setEditing(toDraft(item, item.kind, item.categoryId ?? ""))}>
                    Edit
                  </button>
                  <button
                    type="button"
                    className="rounded-md px-2 py-1 text-xs font-semibold text-rose-600 hover:bg-rose-50 disabled:opacity-40"
                    disabled={busy}
                    onClick={() => {
                      if (!window.confirm(`Delete ${item.name}? It disappears from the live site.`)) return;
                      void run(
                        () => api(sitePath(siteId, `catalog/items/${encodeURIComponent(item.id)}`), { method: "DELETE" }).then(() => undefined),
                        `${item.name} deleted.`,
                      );
                    }}
                  >
                    Delete
                  </button>
                </div>
              </li>
            ))}
          </ul>
        </section>
      ))}

      {editing ? (
        <ItemEditor
          siteId={siteId}
          domain={domain}
          draft={editing}
          categories={categories}
          nouns={nouns}
          onClose={() => setEditing(null)}
          onSaved={(message) => {
            setEditing(null);
            setNotice(message);
            refresh();
          }}
        />
      ) : null}
      {managingCategories ? (
        <CategoryManager siteId={siteId} categories={categories} itemCounts={itemCounts} onClose={() => setManagingCategories(false)} onChanged={refresh} />
      ) : null}
    </div>
  );
}
