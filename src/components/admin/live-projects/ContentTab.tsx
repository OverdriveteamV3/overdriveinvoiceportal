"use client";

import { useState } from "react";
import {
  Feedback,
  FilterPills,
  HoursEditor,
  ImageField,
  api,
  field,
  label,
  normalizeHours,
  sitePath,
  titleCase,
  useAction,
  useRemote,
  when,
  type DayHours,
  type SiteContent,
} from "./shared";

type Section = "business" | "hours" | "gallery" | "advanced";

function Saver({ busy, dirty, onSave, updatedAt }: { busy: boolean; dirty: boolean; onSave: () => void; updatedAt?: string }) {
  return (
    <div className="flex items-center justify-end gap-3">
      {updatedAt ? <span className="text-[11px] text-zinc-400">Last saved {when(updatedAt)}</span> : null}
      <button type="button" className="btn text-xs" disabled={busy || !dirty} onClick={onSave}>
        {busy ? "Saving…" : "Save and publish"}
      </button>
    </div>
  );
}

function isScalar(value: unknown): value is string | number | boolean {
  return typeof value === "string" || typeof value === "number" || typeof value === "boolean";
}

function BusinessEditor({ initial, save, busy, updatedAt }: { initial: Record<string, unknown>; save: (value: Record<string, unknown>) => Promise<boolean>; busy: boolean; updatedAt?: string }) {
  const [values, setValues] = useState<Record<string, unknown>>(initial);
  const [json, setJson] = useState<Record<string, string>>(() =>
    Object.fromEntries(Object.entries(initial).filter(([, v]) => !isScalar(v)).map(([k, v]) => [k, JSON.stringify(v, null, 2)])),
  );
  const [newKey, setNewKey] = useState("");
  const [dirty, setDirty] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (key: string, value: unknown) => {
    setValues((v) => ({ ...v, [key]: value }));
    setDirty(true);
  };

  return (
    <div className="space-y-3">
      <p className="text-xs text-zinc-500">Name, contact details, address, social links and other text the site shows. Changes go live when you save.</p>
      <div className="grid gap-3 sm:grid-cols-2">
        {Object.entries(values).map(([key, value]) => (
          <div key={key} className={isScalar(value) && String(value).length < 90 ? "" : "sm:col-span-2"}>
            <div className="flex items-center justify-between">
              <span className={label}>{titleCase(key.replace(/([a-z])([A-Z])/g, "$1 $2"))}</span>
              <button
                type="button"
                className="text-[11px] text-zinc-400 hover:text-rose-600"
                onClick={() => {
                  setValues((v) => Object.fromEntries(Object.entries(v).filter(([k]) => k !== key)));
                  setDirty(true);
                }}
              >
                Remove
              </button>
            </div>
            {typeof value === "boolean" ? (
              <label className="mt-1 flex items-center gap-2 text-sm">
                <input type="checkbox" checked={value} onChange={(e) => set(key, e.target.checked)} /> {value ? "Yes" : "No"}
              </label>
            ) : typeof value === "number" ? (
              <input className={field} inputMode="decimal" value={value} onChange={(e) => set(key, Number(e.target.value) || 0)} />
            ) : typeof value === "string" ? (
              value.length > 90 || value.includes("\n") ? (
                <textarea className={`${field} min-h-20`} value={value} onChange={(e) => set(key, e.target.value)} />
              ) : (
                <input className={field} value={value} onChange={(e) => set(key, e.target.value)} />
              )
            ) : (
              <textarea
                className={`${field} min-h-24 font-mono text-xs`}
                value={json[key] ?? ""}
                onChange={(e) => {
                  setJson((j) => ({ ...j, [key]: e.target.value }));
                  setDirty(true);
                }}
              />
            )}
          </div>
        ))}
      </div>
      <form
        className="flex gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          const key = newKey.trim().replace(/\s+(\w)/g, (_, c: string) => c.toUpperCase());
          if (!key || key in values) return;
          set(key, "");
          setNewKey("");
        }}
      >
        <input className={`${field} mt-0 max-w-xs`} placeholder="New field name (e.g. tiktok)" value={newKey} onChange={(e) => setNewKey(e.target.value)} />
        <button type="submit" className="btn-outline text-xs" disabled={!newKey.trim()}>
          Add field
        </button>
      </form>
      {error ? <p className="rounded-md bg-rose-50 px-3 py-2 text-xs text-rose-700">{error}</p> : null}
      <Saver
        busy={busy}
        dirty={dirty}
        updatedAt={updatedAt}
        onSave={() => {
          const out: Record<string, unknown> = {};
          for (const [key, value] of Object.entries(values)) {
            if (isScalar(value)) out[key] = value;
            else {
              try {
                out[key] = JSON.parse(json[key] ?? "null");
              } catch {
                setError(`"${key}" must be valid JSON.`);
                return;
              }
            }
          }
          setError(null);
          void save(out).then((ok) => ok && setDirty(false));
        }}
      />
    </div>
  );
}

function GalleryEditor({
  siteId,
  domain,
  initial,
  save,
  busy,
  updatedAt,
}: {
  siteId: string;
  domain: string;
  initial: Record<string, unknown>[];
  save: (value: Record<string, unknown>[]) => Promise<boolean>;
  busy: boolean;
  updatedAt?: string;
}) {
  const [items, setItems] = useState(initial);
  const [dirty, setDirty] = useState(false);
  const update = (next: Record<string, unknown>[]) => {
    setItems(next);
    setDirty(true);
  };
  const move = (index: number, dir: -1 | 1) => {
    const next = [...items];
    const [moved] = next.splice(index, 1);
    if (!moved) return;
    next.splice(index + dir, 0, moved);
    update(next);
  };

  return (
    <div className="space-y-3">
      <ul className="space-y-3">
        {items.map((item, index) => (
          <li key={String(item.id ?? index)} className="flex gap-3 rounded-lg p-3 ring-1 ring-zinc-200">
            <div className="flex flex-col justify-center gap-1">
              <button type="button" className="text-xs text-zinc-500 disabled:opacity-30" disabled={index === 0} onClick={() => move(index, -1)} aria-label="Move up">
                ▲
              </button>
              <button type="button" className="text-xs text-zinc-500 disabled:opacity-30" disabled={index === items.length - 1} onClick={() => move(index, 1)} aria-label="Move down">
                ▼
              </button>
            </div>
            <div className="min-w-0 flex-1 space-y-2">
              <ImageField
                siteId={siteId}
                domain={domain}
                folder="gallery"
                value={String(item.image ?? item.src ?? item.url ?? "")}
                onChange={(url) => update(items.map((it, i) => (i === index ? { ...it, image: url } : it)))}
              />
              <input
                className={field}
                placeholder="Description (alt text)"
                value={String(item.alt ?? item.caption ?? "")}
                onChange={(e) => update(items.map((it, i) => (i === index ? { ...it, alt: e.target.value } : it)))}
              />
            </div>
            <button type="button" className="self-start text-xs font-semibold text-rose-600" onClick={() => update(items.filter((_, i) => i !== index))}>
              Remove
            </button>
          </li>
        ))}
      </ul>
      {!items.length ? <p className="text-sm text-zinc-500">No gallery photos yet.</p> : null}
      <button type="button" className="btn-outline text-xs" onClick={() => update([...items, { id: `g${Date.now()}`, image: "", alt: "" }])}>
        + Add photo
      </button>
      <Saver busy={busy} dirty={dirty} updatedAt={updatedAt} onSave={() => void save(items.filter((it) => it.image || it.src || it.url)).then((ok) => ok && setDirty(false))} />
    </div>
  );
}

function JsonSection({ name, initial, save, busy, updatedAt }: { name: string; initial: unknown; save: (value: unknown) => Promise<boolean>; busy: boolean; updatedAt?: string }) {
  const [text, setText] = useState(() => (initial === undefined ? "" : JSON.stringify(initial, null, 2)));
  const [dirty, setDirty] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <details className="rounded-lg ring-1 ring-zinc-200" open={initial !== undefined}>
      <summary className="cursor-pointer px-3 py-2 text-sm font-semibold text-zinc-800">
        {titleCase(name)} {initial === undefined ? <span className="text-xs font-normal text-zinc-400">(empty)</span> : null}
      </summary>
      <div className="space-y-2 p-3 pt-0">
        <textarea
          className={`${field} min-h-40 font-mono text-xs`}
          value={text}
          placeholder="{}"
          onChange={(e) => {
            setText(e.target.value);
            setDirty(true);
          }}
        />
        {error ? <p className="text-xs text-rose-700">{error}</p> : null}
        <Saver
          busy={busy}
          dirty={dirty}
          updatedAt={updatedAt}
          onSave={() => {
            let value: unknown;
            try {
              value = JSON.parse(text || "{}");
            } catch {
              setError("This must be valid JSON.");
              return;
            }
            if (!value || typeof value !== "object" || Array.isArray(value)) {
              setError("This section must be a JSON object.");
              return;
            }
            setError(null);
            void save(value).then((ok) => ok && setDirty(false));
          }}
        />
      </div>
    </details>
  );
}

export default function ContentTab({ siteId, domain }: { siteId: string; domain: string }) {
  const [reload, setReload] = useState(0);
  const [section, setSection] = useState<Section>("business");
  const { data, error: loadError } = useRemote<SiteContent>(sitePath(siteId, "content"), reload);
  const { busy, error, notice, run } = useAction(() => setReload((n) => n + 1));
  const [hours, setHours] = useState<DayHours[] | null>(null);

  const save = (patch: Partial<SiteContent>, what: string) =>
    run(() => api(sitePath(siteId, "content"), { method: "PUT", body: patch }).then(() => undefined), `${what} saved. The live site uses it right away.`);

  if (!data) {
    return loadError ? <Feedback error={loadError} /> : <p className="text-sm text-zinc-500">Loading content…</p>;
  }
  const updatedAt = data.updatedAt ?? {};
  const hoursValue = hours ?? normalizeHours(data.hours);

  return (
    <div className="space-y-4">
      <FilterPills
        ariaLabel="Content section"
        value={section}
        onChange={setSection}
        options={[
          ["business", "Business info"],
          ["hours", "Hours"],
          ["gallery", `Gallery (${data.gallery?.length ?? 0})`],
          ["advanced", "Advanced"],
        ]}
      />
      <Feedback error={error} notice={notice} />

      {section === "business" ? (
        <BusinessEditor
          key={updatedAt.business ?? "new"}
          initial={data.business ?? { name: "", phone: "", email: "", address: "" }}
          busy={busy}
          updatedAt={updatedAt.business}
          save={(business) => save({ business }, "Business info")}
        />
      ) : null}

      {section === "hours" ? (
        <div className="space-y-3">
          <p className="text-xs text-zinc-500">Opening hours shown on the site. Bookings also use these unless a staff member has custom hours.</p>
          <HoursEditor value={hoursValue} onChange={setHours} />
          <Saver
            busy={busy}
            dirty={hours !== null}
            updatedAt={updatedAt.hours}
            onSave={() => void save({ hours: hoursValue }, "Hours").then((ok) => ok && setHours(null))}
          />
        </div>
      ) : null}

      {section === "gallery" ? (
        <GalleryEditor
          key={updatedAt.gallery ?? "new"}
          siteId={siteId}
          domain={domain}
          initial={data.gallery ?? []}
          busy={busy}
          updatedAt={updatedAt.gallery}
          save={(gallery) => save({ gallery }, "Gallery")}
        />
      ) : null}

      {section === "advanced" ? (
        <div className="space-y-3">
          <p className="text-xs text-zinc-500">Raw site data for reviews, settings and page copy. Edit carefully; the site reads these exactly as saved.</p>
          {(["reviews", "settings", "pages"] as const).map((name) => (
            <JsonSection
              key={`${name}-${updatedAt[name] ?? "new"}`}
              name={name}
              initial={data[name]}
              busy={busy}
              updatedAt={updatedAt[name]}
              save={(value) => save({ [name]: value }, titleCase(name))}
            />
          ))}
        </div>
      ) : null}
    </div>
  );
}
