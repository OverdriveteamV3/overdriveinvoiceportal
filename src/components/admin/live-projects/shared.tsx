"use client";

import { useEffect, useState, type ReactNode } from "react";

export type ItemKind = "menu" | "product" | "service";

export type Category = { id: string; name: string; sortOrder: number; available: boolean; updatedAt: string };

export type CatalogItem = {
  id: string;
  kind: ItemKind;
  categoryId: string | null;
  name: string;
  description: string;
  longDescription: string;
  priceCents: number;
  available: boolean;
  stockQty: number | null;
  durationMin: number | null;
  image: string;
  featured: boolean;
  sortOrder: number;
  attributes: Record<string, unknown>;
  updatedAt: string;
};

export const FULFILLMENT_STATUSES = ["received", "preparing", "ready", "completed", "cancelled"] as const;
export type FulfillmentStatus = (typeof FULFILLMENT_STATUSES)[number];

export type Order = {
  id: string;
  customerName: string;
  email: string;
  phone: string;
  items: { itemId: string | null; name: string; unitPriceCents: number; quantity: number; notes: string }[];
  subtotalCents: number;
  taxCents: number;
  tipCents: number;
  totalCents: number;
  currency: string;
  fulfillmentType: string;
  notes: string;
  fulfillmentStatus: FulfillmentStatus;
  statusHistory: { status: FulfillmentStatus; at: string; note: string }[];
  paymentProvider: string;
  paymentStatus: "pending" | "succeeded" | "failed" | "refunded";
  cardLast4: string | null;
  createdAt: string;
};

export const BOOKING_STATUSES = ["pending", "confirmed", "completed", "cancelled", "no_show"] as const;
export type BookingStatus = (typeof BOOKING_STATUSES)[number];

export type Booking = {
  id: string;
  serviceId: string;
  serviceName: string;
  durationMin: number;
  priceCents: number;
  staffId: string;
  staffName: string;
  startAt: string;
  endAt: string;
  customerName: string;
  email: string;
  phone: string;
  notes: string;
  status: BookingStatus;
  statusHistory: { status: BookingStatus; at: string; note: string }[];
  createdAt: string;
};

export const WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"] as const;
export type DayHours = { day: (typeof WEEKDAYS)[number]; open: boolean; opens: string; closes: string; note?: string };

export type Staff = {
  id: string;
  name: string;
  title: string;
  image: string;
  serviceIds: string[];
  hours: DayHours[];
  active: boolean;
  sortOrder: number;
};

export const MESSAGE_DEPARTMENTS = ["contact", "catering", "newsletter", "booking", "support"] as const;
export type Message = {
  id: string;
  department: (typeof MESSAGE_DEPARTMENTS)[number];
  fullName: string;
  email: string;
  phone: string;
  message: string;
  payload: Record<string, unknown>;
  status: "new" | "read" | "archived";
  createdAt: string;
};

export type SiteContent = {
  business?: Record<string, unknown>;
  hours?: DayHours[];
  gallery?: Record<string, unknown>[];
  reviews?: Record<string, unknown>;
  settings?: Record<string, unknown>;
  pages?: Record<string, unknown>;
  updatedAt?: Record<string, string>;
};

export const field = "mt-1 w-full rounded-md border border-zinc-200 bg-white px-2.5 py-1.5 text-sm";
export const label = "block text-xs font-semibold text-zinc-600";

export async function api<T>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  const response = await fetch(`/api/admin/platform/${path}`, {
    method: init.method ?? "GET",
    headers: init.body !== undefined ? { "Content-Type": "application/json" } : undefined,
    body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
  });
  const body = (await response.json().catch(() => ({}))) as T & {
    error?: string;
    details?: { fieldErrors?: Record<string, string[]> } | unknown;
  };
  if (!response.ok) {
    const fields = (body.details as { fieldErrors?: Record<string, string[]> } | undefined)?.fieldErrors;
    const first = fields ? Object.entries(fields).find(([, v]) => v?.length) : undefined;
    throw new Error(first ? `${first[0]}: ${first[1]![0]}` : (body.error ?? "Request failed."));
  }
  return body;
}

/** Path to a project's data routes, e.g. `sitePath("los-compadres", "catalog/items")`. */
export function sitePath(siteId: string, path: string) {
  return `sites/${encodeURIComponent(siteId)}/site/${path}`;
}

export async function uploadImage(siteId: string, file: File, folder = "uploads"): Promise<string> {
  const presign = await api<{ uploadUrl: string; headers: Record<string, string>; publicUrl: string }>(
    sitePath(siteId, "uploads"),
    { method: "POST", body: { contentType: file.type, size: file.size, folder } },
  );
  const response = await fetch(presign.uploadUrl, { method: "PUT", headers: presign.headers, body: file });
  if (!response.ok) throw new Error("The image upload failed.");
  return presign.publicUrl;
}

/** Site-relative image paths (e.g. `/images/x.jpg`) are served by the client's own domain. */
export function imageUrl(src: string, domain: string) {
  if (!src) return "";
  if (src.startsWith("/") && domain) return `https://${domain}${src}`;
  return src;
}

export function errorText(err: unknown, fallback = "Something went wrong.") {
  return err instanceof Error ? err.message : fallback;
}

export function money(cents: number, currency = "usd") {
  return new Intl.NumberFormat(undefined, { style: "currency", currency: currency.toUpperCase() }).format(cents / 100);
}

export function when(value: string | null | undefined) {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? "—"
    : date.toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}

export function toCents(value: string) {
  const n = Number(value.replace(/[^0-9.]/g, ""));
  return Number.isFinite(n) ? Math.round(n * 100) : NaN;
}

export function titleCase(value: string) {
  return value.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}

/** Fetches `path` whenever it or `reload` changes; keeps the previous data while refreshing. */
export function useRemote<T>(path: string | null, reload = 0) {
  const key = `${path}#${reload}`;
  const [state, setState] = useState<{ key: string; data: T | null; error: string | null }>({
    key: "",
    data: null,
    error: null,
  });
  useEffect(() => {
    if (!path) return;
    let stop = false;
    api<T>(path)
      .then((data) => {
        if (!stop) setState({ key, data, error: null });
      })
      .catch((err: unknown) => {
        if (!stop) setState((prev) => ({ key, data: prev.data, error: errorText(err, "Could not load.") }));
      });
    return () => {
      stop = true;
    };
  }, [path, key]);
  return { data: state.data, error: state.error, loading: Boolean(path) && state.key !== key };
}

export function useInterval(callback: () => void, ms: number | null) {
  useEffect(() => {
    if (ms === null) return;
    const id = window.setInterval(callback, ms);
    return () => window.clearInterval(id);
  }, [callback, ms]);
}

export function useAction(onDone?: () => void) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  async function run(action: () => Promise<void>, success?: string) {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await action();
      if (success) setNotice(success);
      onDone?.();
      return true;
    } catch (err) {
      setError(errorText(err));
      return false;
    } finally {
      setBusy(false);
    }
  }

  return { busy, error, notice, run, setError, setNotice };
}

export function Feedback({ error, notice }: { error?: string | null; notice?: string | null }) {
  return (
    <>
      {notice ? <p className="rounded-md bg-emerald-50 px-3 py-2 text-xs text-emerald-800">{notice}</p> : null}
      {error ? <p className="rounded-md bg-rose-50 px-3 py-2 text-xs text-rose-700">{error}</p> : null}
    </>
  );
}

export function FilterPills<T extends string>({
  value,
  options,
  onChange,
  ariaLabel,
}: {
  value: T;
  options: readonly (readonly [T, string])[];
  onChange: (value: T) => void;
  ariaLabel: string;
}) {
  return (
    <div className="admin-doc-filter-bar" role="group" aria-label={ariaLabel}>
      {options.map(([id, text]) => (
        <button
          key={id}
          type="button"
          className={value === id ? "admin-doc-filter-pill admin-doc-filter-pill-active" : "admin-doc-filter-pill"}
          aria-pressed={value === id}
          onClick={() => onChange(id)}
        >
          {text}
        </button>
      ))}
    </div>
  );
}

export function StatusBadge({ tone, children }: { tone: "zinc" | "amber" | "sky" | "emerald" | "rose" | "violet"; children: ReactNode }) {
  const tones = {
    zinc: "bg-zinc-100 text-zinc-600",
    amber: "bg-amber-50 text-amber-800",
    sky: "bg-sky-50 text-sky-700",
    emerald: "bg-emerald-50 text-emerald-700",
    rose: "bg-rose-50 text-rose-700",
    violet: "bg-violet-50 text-violet-700",
  };
  return <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-semibold ${tones[tone]}`}>{children}</span>;
}

export function Drawer({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-zinc-900/30" onClick={onClose}>
      <div
        role="dialog"
        aria-label={title}
        className="h-full w-full max-w-lg overflow-y-auto bg-white shadow-xl"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="sticky top-0 z-10 flex items-center justify-between border-b border-zinc-100 bg-white px-5 py-3">
          <h4 className="text-sm font-bold text-zinc-900">{title}</h4>
          <button type="button" className="btn-outline text-xs" onClick={onClose}>
            Close
          </button>
        </div>
        <div className="space-y-4 p-5">{children}</div>
      </div>
    </div>
  );
}

export function ImageField({
  siteId,
  domain,
  value,
  folder,
  onChange,
}: {
  siteId: string;
  domain: string;
  value: string;
  folder: string;
  onChange: (url: string) => void;
}) {
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const preview = imageUrl(value, domain);
  return (
    <div>
      <div className="flex items-start gap-3">
        <div className="flex h-20 w-20 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-zinc-100 ring-1 ring-zinc-200">
          {preview ? (
            // eslint-disable-next-line @next/next/no-img-element -- client media lives on several hosts
            <img src={preview} alt="" className="h-full w-full object-cover" />
          ) : (
            <span className="text-[10px] text-zinc-400">No image</span>
          )}
        </div>
        <div className="min-w-0 flex-1 space-y-2">
          <input className={field} value={value} placeholder="https://…" onChange={(e) => onChange(e.target.value)} />
          <div className="flex gap-2">
            <label className="btn-outline cursor-pointer text-xs">
              {uploading ? "Uploading…" : "Upload image"}
              <input
                type="file"
                accept="image/jpeg,image/png,image/webp,image/gif,image/avif"
                className="sr-only"
                disabled={uploading}
                onChange={async (event) => {
                  const file = event.target.files?.[0];
                  event.target.value = "";
                  if (!file) return;
                  setUploading(true);
                  setError(null);
                  try {
                    onChange(await uploadImage(siteId, file, folder));
                  } catch (err) {
                    setError(errorText(err));
                  } finally {
                    setUploading(false);
                  }
                }}
              />
            </label>
            {value ? (
              <button type="button" className="btn-outline text-xs" onClick={() => onChange("")}>
                Remove
              </button>
            ) : null}
          </div>
        </div>
      </div>
      {error ? <p className="mt-1 text-xs text-rose-700">{error}</p> : null}
    </div>
  );
}

export function normalizeHours(hours: DayHours[] | undefined): DayHours[] {
  return WEEKDAYS.map((day) => {
    const found = hours?.find((h) => h.day === day);
    return found ? { ...found } : { day, open: false, opens: "09:00", closes: "17:00" };
  });
}

export function HoursEditor({ value, onChange }: { value: DayHours[]; onChange: (value: DayHours[]) => void }) {
  const set = (index: number, patch: Partial<DayHours>) =>
    onChange(value.map((row, i) => (i === index ? { ...row, ...patch } : row)));
  return (
    <div className="divide-y divide-zinc-100 rounded-lg ring-1 ring-zinc-200">
      {value.map((row, index) => (
        <div key={row.day} className="flex flex-wrap items-center gap-2 px-3 py-2 text-sm">
          <label className="flex w-32 items-center gap-2 font-medium text-zinc-800">
            <input type="checkbox" checked={row.open} onChange={(e) => set(index, { open: e.target.checked })} />
            {row.day}
          </label>
          {row.open ? (
            <>
              <input
                type="time"
                className="rounded-md border border-zinc-200 px-2 py-1 text-sm"
                value={row.opens}
                onChange={(e) => set(index, { opens: e.target.value })}
              />
              <span className="text-zinc-400">to</span>
              <input
                type="time"
                className="rounded-md border border-zinc-200 px-2 py-1 text-sm"
                value={row.closes}
                onChange={(e) => set(index, { closes: e.target.value })}
              />
              <input
                className="min-w-0 flex-1 rounded-md border border-zinc-200 px-2 py-1 text-xs"
                placeholder="Note (optional)"
                maxLength={80}
                value={row.note ?? ""}
                onChange={(e) => set(index, { note: e.target.value || undefined })}
              />
            </>
          ) : (
            <span className="text-xs text-zinc-400">Closed</span>
          )}
        </div>
      ))}
    </div>
  );
}
