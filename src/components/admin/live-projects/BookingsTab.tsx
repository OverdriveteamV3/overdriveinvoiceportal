"use client";

import { useCallback, useState } from "react";
import {
  BOOKING_STATUSES,
  Drawer,
  Feedback,
  FilterPills,
  HoursEditor,
  ImageField,
  StatusBadge,
  api,
  field,
  imageUrl,
  label,
  money,
  normalizeHours,
  sitePath,
  titleCase,
  useAction,
  useInterval,
  useRemote,
  type Booking,
  type BookingStatus,
  type CatalogItem,
  type Staff,
} from "./shared";

const TONE: Record<BookingStatus, "amber" | "emerald" | "zinc" | "rose" | "violet"> = {
  pending: "amber",
  confirmed: "emerald",
  completed: "zinc",
  cancelled: "rose",
  no_show: "violet",
};

function isoDay(date: Date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function addDays(date: Date, days: number) {
  const next = new Date(date);
  next.setDate(next.getDate() + days);
  return next;
}

function bookingWindow(range: "upcoming" | "today" | "past") {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  if (range === "today") return { from: today.toISOString(), to: addDays(today, 1).toISOString() };
  if (range === "past") return { from: addDays(today, -60).toISOString(), to: today.toISOString() };
  return { from: today.toISOString(), to: addDays(today, 90).toISOString() };
}

function formatIn(timezone: string, value: string, options: Intl.DateTimeFormatOptions) {
  try {
    return new Intl.DateTimeFormat(undefined, { timeZone: timezone, ...options }).format(new Date(value));
  } catch {
    return new Date(value).toLocaleString();
  }
}

function NewBooking({
  siteId,
  timezone,
  services,
  staff,
  onClose,
  onCreated,
}: {
  siteId: string;
  timezone: string;
  services: CatalogItem[];
  staff: Staff[];
  onClose: () => void;
  onCreated: (message: string) => void;
}) {
  const [serviceId, setServiceId] = useState(services[0]?.id ?? "");
  const [staffId, setStaffId] = useState("");
  const [date, setDate] = useState(isoDay(new Date()));
  const [slot, setSlot] = useState<{ startAt: string; staffId: string } | null>(null);
  const [customer, setCustomer] = useState({ customerName: "", email: "", phone: "", notes: "" });
  const [status, setStatus] = useState<"confirmed" | "pending">("confirmed");
  const { busy, error, run } = useAction();

  const query = serviceId
    ? sitePath(siteId, `availability?${new URLSearchParams({ serviceId, date, ...(staffId ? { staffId } : {}) }).toString()}`)
    : null;
  const { data: availability, error: slotError, loading } = useRemote<{
    staff: { staffId: string; staffName: string; slots: string[] }[];
  }>(query);
  const eligibleStaff = staff.filter((s) => s.active && (!s.serviceIds.length || s.serviceIds.includes(serviceId)));

  return (
    <Drawer title="New booking" onClose={onClose}>
      {!services.length ? (
        <p className="rounded-md bg-amber-50 px-3 py-2 text-xs text-amber-800">
          This project has no bookable services yet. Add one in the services tab with the type &quot;Bookable service&quot;.
        </p>
      ) : null}
      <div className="grid grid-cols-2 gap-3">
        <label className={`${label} col-span-2`}>
          Service
          <select
            className={field}
            value={serviceId}
            onChange={(e) => {
              setServiceId(e.target.value);
              setSlot(null);
            }}
          >
            {services.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name} · {s.durationMin ?? 30} min · {money(s.priceCents)}
              </option>
            ))}
          </select>
        </label>
        <label className={label}>
          Staff
          <select
            className={field}
            value={staffId}
            onChange={(e) => {
              setStaffId(e.target.value);
              setSlot(null);
            }}
          >
            <option value="">Anyone available</option>
            {eligibleStaff.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </label>
        <label className={label}>
          Date
          <input
            type="date"
            className={field}
            value={date}
            min={isoDay(new Date())}
            onChange={(e) => {
              setDate(e.target.value);
              setSlot(null);
            }}
          />
        </label>
      </div>

      <div>
        <p className={label}>Open times ({timezone})</p>
        {loading ? <p className="mt-1 text-xs text-zinc-500">Checking availability…</p> : null}
        {slotError ? <p className="mt-1 text-xs text-rose-700">{slotError}</p> : null}
        {!loading && availability
          ? availability.staff.map((row) => (
              <div key={row.staffId} className="mt-2">
                {availability.staff.length > 1 || row.staffId !== "default" ? <p className="text-xs font-semibold text-zinc-700">{row.staffName}</p> : null}
                <div className="mt-1 flex flex-wrap gap-1.5">
                  {row.slots.map((startAt) => {
                    const active = slot?.startAt === startAt && slot.staffId === row.staffId;
                    return (
                      <button
                        key={startAt}
                        type="button"
                        className={`rounded-md px-2 py-1 text-xs font-semibold ring-1 ${active ? "bg-[#0560b5] text-white ring-[#0560b5]" : "bg-white text-zinc-700 ring-zinc-200 hover:ring-[#0560b5]"}`}
                        onClick={() => setSlot({ startAt, staffId: row.staffId })}
                      >
                        {formatIn(timezone, startAt, { hour: "numeric", minute: "2-digit" })}
                      </button>
                    );
                  })}
                  {!row.slots.length ? <span className="text-xs text-zinc-400">No open times this day.</span> : null}
                </div>
              </div>
            ))
          : null}
      </div>

      <div className="grid grid-cols-2 gap-3">
        <label className={`${label} col-span-2`}>
          Customer name
          <input className={field} value={customer.customerName} onChange={(e) => setCustomer({ ...customer, customerName: e.target.value })} />
        </label>
        <label className={label}>
          Email
          <input type="email" className={field} value={customer.email} onChange={(e) => setCustomer({ ...customer, email: e.target.value })} />
        </label>
        <label className={label}>
          Phone
          <input className={field} value={customer.phone} onChange={(e) => setCustomer({ ...customer, phone: e.target.value })} />
        </label>
        <label className={`${label} col-span-2`}>
          Notes
          <textarea className={`${field} min-h-16`} value={customer.notes} onChange={(e) => setCustomer({ ...customer, notes: e.target.value })} />
        </label>
        <label className={label}>
          Status
          <select className={field} value={status} onChange={(e) => setStatus(e.target.value as "confirmed" | "pending")}>
            <option value="confirmed">Confirmed</option>
            <option value="pending">Pending</option>
          </select>
        </label>
      </div>

      <Feedback error={error} />
      <div className="flex justify-end gap-2">
        <button type="button" className="btn-outline text-xs" onClick={onClose}>
          Cancel
        </button>
        <button
          type="button"
          className="btn text-xs"
          disabled={busy || !slot || !customer.customerName.trim() || !customer.email.trim()}
          onClick={() =>
            void run(async () => {
              if (!slot) return;
              await api(sitePath(siteId, "bookings"), {
                method: "POST",
                body: {
                  serviceId,
                  staffId: slot.staffId === "default" ? undefined : slot.staffId,
                  startAt: slot.startAt,
                  customerName: customer.customerName.trim(),
                  email: customer.email.trim(),
                  ...(customer.phone.trim() ? { phone: customer.phone.trim() } : {}),
                  ...(customer.notes.trim() ? { notes: customer.notes.trim() } : {}),
                  status,
                },
              });
              onCreated(`Booked ${customer.customerName.trim()} for ${formatIn(timezone, slot.startAt, { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}.`);
            })
          }
        >
          {busy ? "Booking…" : "Create booking"}
        </button>
      </div>
    </Drawer>
  );
}

function StaffEditor({
  siteId,
  domain,
  staff,
  services,
  onClose,
  onSaved,
}: {
  siteId: string;
  domain: string;
  staff: Staff | null;
  services: CatalogItem[];
  onClose: () => void;
  onSaved: (message: string) => void;
}) {
  const [draft, setDraft] = useState({
    name: staff?.name ?? "",
    title: staff?.title ?? "",
    image: staff?.image ?? "",
    serviceIds: staff?.serviceIds ?? [],
    customHours: Boolean(staff?.hours.length),
    hours: normalizeHours(staff?.hours),
    active: staff?.active ?? true,
    sortOrder: String(staff?.sortOrder ?? 0),
  });
  const { busy, error, run, setError } = useAction();
  const toggleService = (id: string) =>
    setDraft((d) => ({ ...d, serviceIds: d.serviceIds.includes(id) ? d.serviceIds.filter((s) => s !== id) : [...d.serviceIds, id] }));

  return (
    <Drawer title={staff ? `Edit ${staff.name}` : "Add staff member"} onClose={onClose}>
      <div className="grid grid-cols-2 gap-3">
        <label className={label}>
          Name
          <input className={field} value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} autoFocus />
        </label>
        <label className={label}>
          Title
          <input className={field} placeholder="Senior stylist" value={draft.title} onChange={(e) => setDraft({ ...draft, title: e.target.value })} />
        </label>
      </div>
      <div>
        <p className={label}>Photo</p>
        <div className="mt-1">
          <ImageField siteId={siteId} domain={domain} value={draft.image} folder="staff" onChange={(image) => setDraft({ ...draft, image })} />
        </div>
      </div>
      <div>
        <p className={label}>Services offered</p>
        <p className="text-[11px] text-zinc-500">Leave all unchecked to offer every service.</p>
        <div className="mt-1 grid grid-cols-2 gap-1">
          {services.map((s) => (
            <label key={s.id} className="flex items-center gap-2 text-sm text-zinc-800">
              <input type="checkbox" checked={draft.serviceIds.includes(s.id)} onChange={() => toggleService(s.id)} />
              {s.name}
            </label>
          ))}
          {!services.length ? <span className="text-xs text-zinc-400">No bookable services yet.</span> : null}
        </div>
      </div>
      <div className="space-y-2">
        <label className="flex items-center gap-2 text-sm text-zinc-800">
          <input type="checkbox" checked={draft.customHours} onChange={(e) => setDraft({ ...draft, customHours: e.target.checked })} />
          Custom working hours (otherwise uses the business hours)
        </label>
        {draft.customHours ? <HoursEditor value={draft.hours} onChange={(hours) => setDraft({ ...draft, hours })} /> : null}
      </div>
      <div className="flex items-center gap-4">
        <label className="flex items-center gap-2 text-sm text-zinc-800">
          <input type="checkbox" checked={draft.active} onChange={(e) => setDraft({ ...draft, active: e.target.checked })} />
          Taking bookings
        </label>
        <label className="flex items-center gap-2 text-xs font-semibold text-zinc-600">
          Sort order
          <input className="w-16 rounded-md border border-zinc-200 px-2 py-1 text-sm" value={draft.sortOrder} onChange={(e) => setDraft({ ...draft, sortOrder: e.target.value })} />
        </label>
      </div>
      <Feedback error={error} />
      <div className="flex justify-end gap-2">
        <button type="button" className="btn-outline text-xs" onClick={onClose}>
          Cancel
        </button>
        <button
          type="button"
          className="btn text-xs"
          disabled={busy}
          onClick={() => {
            if (!draft.name.trim()) return setError("Name is required.");
            const body = {
              name: draft.name.trim(),
              title: draft.title,
              image: draft.image,
              serviceIds: draft.serviceIds,
              hours: draft.customHours ? draft.hours : [],
              active: draft.active,
              sortOrder: Math.floor(Number(draft.sortOrder) || 0),
            };
            void run(async () => {
              if (staff) await api(sitePath(siteId, `staff/${encodeURIComponent(staff.id)}`), { method: "PUT", body });
              else await api(sitePath(siteId, "staff"), { method: "POST", body });
              onSaved(`${body.name} saved.`);
            });
          }}
        >
          {busy ? "Saving…" : "Save"}
        </button>
      </div>
    </Drawer>
  );
}

function BookingRow({ siteId, timezone, booking, onChanged }: { siteId: string; timezone: string; booking: Booking; onChanged: () => void }) {
  const [open, setOpen] = useState(false);
  const { busy, error, run } = useAction(onChanged);
  const setStatus = (status: BookingStatus) => {
    if (status === "cancelled" && !window.confirm(`Cancel ${booking.customerName}'s booking? The time slot opens up again.`)) return;
    void run(() => api(sitePath(siteId, `bookings/${encodeURIComponent(booking.id)}`), { method: "PATCH", body: { status, note: "Updated from Overdrive" } }).then(() => undefined));
  };
  return (
    <li className="bg-white">
      <div className="flex flex-wrap items-center gap-3 px-3 py-2.5">
        <span className="w-20 text-sm font-bold tabular-nums text-zinc-900">{formatIn(timezone, booking.startAt, { hour: "numeric", minute: "2-digit" })}</span>
        <button type="button" className="min-w-0 flex-1 text-left" onClick={() => setOpen((v) => !v)} aria-expanded={open}>
          <p className="truncate text-sm font-semibold text-zinc-900">{booking.customerName}</p>
          <p className="truncate text-xs text-zinc-500">
            {booking.serviceName} · {booking.durationMin} min{booking.staffName ? ` · with ${booking.staffName}` : ""}
          </p>
        </button>
        <span className="w-16 text-right text-sm tabular-nums text-zinc-700">{money(booking.priceCents)}</span>
        <StatusBadge tone={TONE[booking.status]}>{titleCase(booking.status)}</StatusBadge>
        <select
          className="rounded-md border border-zinc-200 px-2 py-1 text-xs font-semibold"
          value={booking.status}
          disabled={busy}
          onChange={(e) => setStatus(e.target.value as BookingStatus)}
          aria-label="Booking status"
        >
          {BOOKING_STATUSES.map((s) => (
            <option key={s} value={s}>
              {titleCase(s)}
            </option>
          ))}
        </select>
        {booking.status === "pending" ? (
          <button type="button" className="btn px-2 py-1 text-xs" disabled={busy} onClick={() => setStatus("confirmed")}>
            Confirm
          </button>
        ) : null}
      </div>
      {error ? <p className="px-3 pb-2 text-xs text-rose-700">{error}</p> : null}
      {open ? (
        <div className="space-y-1 border-t border-zinc-100 bg-zinc-50 px-4 py-3 text-xs text-zinc-700">
          <p>
            <a className="font-semibold text-[#0560b5]" href={`mailto:${booking.email}`}>
              {booking.email}
            </a>
            {booking.phone ? (
              <>
                {" · "}
                <a className="font-semibold text-[#0560b5]" href={`tel:${booking.phone}`}>
                  {booking.phone}
                </a>
              </>
            ) : null}
          </p>
          {booking.notes ? <p>Note: {booking.notes}</p> : null}
          <ol className="space-y-0.5 border-l border-zinc-300 pl-3">
            {booking.statusHistory.map((h, i) => (
              <li key={`${h.at}-${i}`}>
                <span className="font-semibold">{titleCase(h.status)}</span> · {formatIn(timezone, h.at, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}
                {h.note ? <span className="text-zinc-500"> — {h.note}</span> : null}
              </li>
            ))}
          </ol>
        </div>
      ) : null}
    </li>
  );
}

export default function BookingsTab({ siteId, domain, timezone }: { siteId: string; domain: string; timezone: string }) {
  const [section, setSection] = useState<"bookings" | "staff">("bookings");
  const [reload, setReload] = useState(0);
  const refresh = useCallback(() => setReload((n) => n + 1), []);
  const [range, setRange] = useState<"upcoming" | "today" | "past">("upcoming");
  const [status, setStatus] = useState<"active" | BookingStatus | "all">("active");
  const [creating, setCreating] = useState(false);
  const [editingStaff, setEditingStaff] = useState<Staff | "new" | null>(null);
  const { busy, error, notice, run, setNotice } = useAction(refresh);

  const bounds = bookingWindow(range);
  const bookingsRes = useRemote<{ bookings: Booking[] }>(sitePath(siteId, `bookings?${new URLSearchParams(bounds).toString()}`), reload);
  const staffRes = useRemote<{ staff: Staff[] }>(sitePath(siteId, "staff?includeInactive=1"), reload);
  const servicesRes = useRemote<{ items: CatalogItem[] }>(sitePath(siteId, "catalog/items?kind=service&includeUnavailable=1"), reload);
  useInterval(refresh, section === "bookings" ? 30_000 : null);

  const staff = staffRes.data?.staff ?? [];
  const services = servicesRes.data?.items ?? [];
  const bookings = (bookingsRes.data?.bookings ?? [])
    .filter((b) => (status === "all" ? true : status === "active" ? b.status === "pending" || b.status === "confirmed" : b.status === status))
    .sort((a, b) => (range === "past" ? b.startAt.localeCompare(a.startAt) : a.startAt.localeCompare(b.startAt)));
  const byDay = new Map<string, Booking[]>();
  for (const booking of bookings) {
    const day = formatIn(timezone, booking.startAt, { weekday: "long", month: "short", day: "numeric" });
    byDay.set(day, [...(byDay.get(day) ?? []), booking]);
  }
  const pending = (bookingsRes.data?.bookings ?? []).filter((b) => b.status === "pending").length;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <FilterPills
          ariaLabel="Bookings section"
          value={section}
          onChange={setSection}
          options={[
            ["bookings", pending ? `Bookings (${pending} pending)` : "Bookings"],
            ["staff", `Staff (${staff.length})`],
          ]}
        />
        {section === "bookings" ? (
          <button type="button" className="btn text-xs" onClick={() => setCreating(true)}>
            + New booking
          </button>
        ) : (
          <button type="button" className="btn text-xs" onClick={() => setEditingStaff("new")}>
            + Add staff
          </button>
        )}
      </div>
      <Feedback error={bookingsRes.error ?? staffRes.error ?? error} notice={notice} />

      {section === "bookings" ? (
        <>
          <div className="flex flex-wrap items-center gap-3">
            <FilterPills
              ariaLabel="Date range"
              value={range}
              onChange={setRange}
              options={[
                ["upcoming", "Next 90 days"],
                ["today", "Today"],
                ["past", "Past 60 days"],
              ]}
            />
            <select
              className="rounded-md border border-zinc-200 px-2 py-1 text-xs"
              value={status}
              onChange={(e) => setStatus(e.target.value as typeof status)}
              aria-label="Status filter"
            >
              <option value="active">Pending + confirmed</option>
              {BOOKING_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {titleCase(s)}
                </option>
              ))}
              <option value="all">All statuses</option>
            </select>
            <span className="text-[11px] text-zinc-400">Times shown in {timezone}</span>
          </div>
          {bookingsRes.loading && !bookingsRes.data ? <p className="text-sm text-zinc-500">Loading bookings…</p> : null}
          {bookingsRes.data && !bookings.length ? (
            <div className="rounded-xl bg-zinc-50 px-4 py-8 text-center text-sm text-zinc-500">No bookings in this range.</div>
          ) : null}
          {[...byDay.entries()].map(([day, rows]) => (
            <section key={day} className="overflow-hidden rounded-xl ring-1 ring-zinc-200">
              <header className="bg-zinc-50 px-3 py-2 text-xs font-bold uppercase tracking-[0.08em] text-zinc-600">
                {day} <span className="font-medium text-zinc-400">· {rows.length}</span>
              </header>
              <ul className="divide-y divide-zinc-100">
                {rows.map((booking) => (
                  <BookingRow key={booking.id} siteId={siteId} timezone={timezone} booking={booking} onChanged={refresh} />
                ))}
              </ul>
            </section>
          ))}
        </>
      ) : (
        <ul className="divide-y divide-zinc-100 overflow-hidden rounded-xl bg-white ring-1 ring-zinc-200">
          {staff.map((member) => (
            <li key={member.id} className={`flex flex-wrap items-center gap-3 px-3 py-2.5 ${member.active ? "" : "opacity-60"}`}>
              <div className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-full bg-zinc-100 text-sm font-bold text-zinc-500">
                {member.image ? (
                  // eslint-disable-next-line @next/next/no-img-element -- client media lives on several hosts
                  <img src={imageUrl(member.image, domain)} alt="" className="h-full w-full object-cover" />
                ) : (
                  member.name.slice(0, 1)
                )}
              </div>
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold text-zinc-900">{member.name}</p>
                <p className="truncate text-xs text-zinc-500">
                  {member.title || "Staff"} ·{" "}
                  {member.serviceIds.length
                    ? member.serviceIds.map((id) => services.find((s) => s.id === id)?.name ?? id).join(", ")
                    : "All services"}
                  {member.hours.length ? " · custom hours" : ""}
                </p>
              </div>
              <label className="flex items-center gap-1.5 text-xs text-zinc-600">
                <input
                  type="checkbox"
                  checked={member.active}
                  disabled={busy}
                  onChange={(e) =>
                    void run(
                      () =>
                        api(sitePath(siteId, `staff/${encodeURIComponent(member.id)}`), {
                          method: "PUT",
                          body: { name: member.name, active: e.target.checked },
                        }).then(() => undefined),
                      `${member.name} is ${e.target.checked ? "taking" : "not taking"} bookings.`,
                    )
                  }
                />
                Taking bookings
              </label>
              <button type="button" className="btn-outline px-2 py-1 text-xs" onClick={() => setEditingStaff(member)}>
                Edit
              </button>
              <button
                type="button"
                className="rounded-md px-2 py-1 text-xs font-semibold text-rose-600 hover:bg-rose-50"
                disabled={busy}
                onClick={() => {
                  if (!window.confirm(`Remove ${member.name}? Existing bookings stay on the calendar.`)) return;
                  void run(() => api(sitePath(siteId, `staff/${encodeURIComponent(member.id)}`), { method: "DELETE" }).then(() => undefined), `${member.name} removed.`);
                }}
              >
                Remove
              </button>
            </li>
          ))}
          {staffRes.data && !staff.length ? (
            <li className="px-4 py-6 text-center text-sm text-zinc-500">
              No staff yet. Without staff, bookings use the business hours and one booking at a time.
            </li>
          ) : null}
        </ul>
      )}

      {creating ? (
        <NewBooking
          siteId={siteId}
          timezone={timezone}
          services={services.filter((s) => s.available)}
          staff={staff}
          onClose={() => setCreating(false)}
          onCreated={(message) => {
            setCreating(false);
            setNotice(message);
            refresh();
          }}
        />
      ) : null}
      {editingStaff ? (
        <StaffEditor
          siteId={siteId}
          domain={domain}
          staff={editingStaff === "new" ? null : editingStaff}
          services={services}
          onClose={() => setEditingStaff(null)}
          onSaved={(message) => {
            setEditingStaff(null);
            setNotice(message);
            refresh();
          }}
        />
      ) : null}
    </div>
  );
}
