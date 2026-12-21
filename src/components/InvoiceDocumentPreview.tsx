import InvoicePaperFooter from "@/components/InvoicePaperFooter";
import InvoicePaperHeader from "@/components/InvoicePaperHeader";
import {
  calculateDraftTotals,
  formatMoney,
  normalizeDiscountPercent,
  stackHasRecurring,
  systemLines,
  type DraftState,
} from "@/lib/drafts";
import { formatClientAddress, hasClientAddress } from "@/lib/client-form";

function formatDisplayDate(value: string): string {
  if (!value) return "—";
  const date = new Date(`${value}T12:00:00`);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleDateString("en-US", {
    month: "long",
    day: "numeric",
    year: "numeric",
  });
}

function PreviewField({
  label,
  value,
  compact = false,
}: {
  label: string;
  value: string;
  compact?: boolean;
}) {
  if (!value) return null;

  return (
    <div>
      <p className={compact ? "doc-label text-[9px]" : "doc-label"}>{label}</p>
      <p className="text-[12px] text-zinc-900">{value}</p>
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

type InvoiceDocumentPreviewProps = {
  state: DraftState;
  previewId?: string;
};

export default function InvoiceDocumentPreview({
  state,
  previewId = "invoice-preview",
}: InvoiceDocumentPreviewProps) {
  const { docType, client, notes } = state;
  const services = state.services.filter(
    (item) =>
      item.service.trim() || item.description.trim() || item.unitPrice > 0 || item.quantity > 1
  );
  const stackItems = (state.stack ?? []).filter(
    (item) =>
      item.service.trim() || item.description.trim() || item.unitPrice > 0 || item.recurring
  );
  const laborLines = systemLines(state).filter(
    (line) => line.title.trim() || line.description.trim() || line.hours > 0 || line.rate > 0
  );
  const {
    serviceSubtotal,
    stackSubtotal,
    recurringTotal,
    laborTotal,
    subtotal,
    discountPercent,
    discountAmount,
    taxAmount,
    grandTotal,
    deposit,
    balanceDue,
  } = calculateDraftTotals(state);
  const displayDiscountPercent = normalizeDiscountPercent(discountPercent);

  const taxLabel = "Tax";

  return (
    <article id={previewId} className="paper paper-letter paper-fit">
      <div className="paper-inner">
        <InvoicePaperHeader
          docType={docType}
          projectName={client.projectName}
        />

        <div className="paper-divider" />

        <div className="invoice-meta-grid">
          <div className="invoice-meta-card">
            <p className="invoice-meta-card-title">Bill To</p>
            <div className="space-y-1.5">
              <PreviewField label="Name" value={client.clientName} compact />
              <PreviewField label="Company" value={client.companyName} compact />
              <PreviewField label="Email" value={client.email} compact />
              <PreviewField label="Phone" value={client.phone} compact />
              <PreviewField label="Website" value={client.url} compact />
            </div>
          </div>

          <div className="invoice-meta-aside">
          <div className="invoice-meta-card">
            <p className="invoice-meta-card-title">Address</p>
            {hasClientAddress(client) ? (
              <p className="whitespace-pre-line text-[12px] leading-relaxed text-zinc-800">
                {formatClientAddress(client)}
              </p>
            ) : (
              <p className="text-[12px] text-zinc-400">—</p>
            )}
          </div>

          <div className="invoice-meta-card">
            <p className="invoice-meta-card-title">Project Details</p>
            <div className="space-y-1.5">
              <PreviewField label="Project" value={client.projectName} compact />
              <PreviewField
                label={`${docType} #`}
                value={client.documentNumber}
                compact
              />
              <PreviewField
                label="Issue Date"
                value={formatDisplayDate(client.issueDate)}
                compact
              />
              <PreviewField
                label="Due Date"
                value={formatDisplayDate(client.dueDate)}
                compact
              />
              <PreviewField
                label="Tax Rate"
                value={
                  state.taxRate <= 0
                    ? "None"
                    : `${Number(state.taxRate.toFixed(2))}%`
                }
                compact
              />
              <PreviewField
                label="Client discount"
                value={
                  displayDiscountPercent > 0
                    ? `${displayDiscountPercent}%`
                    : "None"
                }
                compact
              />
            </div>
          </div>
          </div>
        </div>

        <div className="paper-divider" />

        {services.length > 0 ? (
        <div>
          <p className="doc-heading section-accent-title mb-2">Line Items</p>
          <table className="line-items">
            <thead>
              <tr>
                <th className="w-[24%]">Item</th>
                <th className="w-[38%]">Description</th>
                <th className="w-[10%]">Qty</th>
                <th className="w-[14%]">Rate</th>
                <th className="w-[14%] text-right">Amount</th>
              </tr>
            </thead>
            <tbody>
              {services.map((item) => (
                <tr key={item.id}>
                  <td className="text-zinc-900">{item.service || "—"}</td>
                  <td className="text-zinc-700">{item.description || "—"}</td>
                  <td className="tabular-nums text-zinc-800">{item.quantity}</td>
                  <td className="tabular-nums text-zinc-800">
                    {formatMoney(item.unitPrice)}
                  </td>
                  <td className="text-right font-medium tabular-nums text-zinc-800">
                    {formatMoney(item.quantity * item.unitPrice)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        ) : null}

        {stackItems.length > 0 ? (
          <>
            <div className="mt-1.5">
              <p className="doc-heading section-accent-title mb-2">Stack</p>
              <table className="line-items">
                <thead>
                  <tr>
                    <th className="w-[24%]">Item</th>
                    <th className="w-[32%]">Description</th>
                    <th className="w-[16%]">Recurring</th>
                    <th className="w-[14%]">Rate</th>
                    <th className="w-[14%] text-right">Amount</th>
                  </tr>
                </thead>
                <tbody>
                  {stackItems.map((item) => (
                    <tr key={item.id}>
                      <td className="text-zinc-900">{item.service || "—"}</td>
                      <td className="text-zinc-700">{item.description || "—"}</td>
                      <td className="text-zinc-800">{item.recurring ? "Yes" : "No"}</td>
                      <td className="tabular-nums text-zinc-800">
                        {formatMoney(item.unitPrice)}
                      </td>
                      <td className="text-right font-medium tabular-nums text-zinc-800">
                        {formatMoney(item.quantity * item.unitPrice)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="paper-divider" />
          </>
        ) : null}

        <div className="grid gap-2 lg:grid-cols-2">
          {laborLines.length > 0 && (
            <div className="info-card">
              <p className="info-card-heading section-accent-title">
                Systems | Applications
              </p>
              <div className="space-y-1.5">
                {laborLines.map((line) => (
                  <div key={line.id}>
                    <PreviewField
                      label={line.title || "System"}
                      value={`${line.hours || 0} hrs × ${formatMoney(line.rate)} · ${formatMoney(
                        (line.hours || 0) * (line.rate || 0)
                      )}`}
                    />
                    {line.description.trim() ? (
                      <p className="mb-1.5 text-[11px] leading-relaxed text-zinc-600">
                        {line.description}
                      </p>
                    ) : null}
                  </div>
                ))}
                <div className="labor-total flex items-center justify-between rounded-md border border-zinc-200 bg-white px-3 py-1.5">
                  <div>
                    <p className="text-[11px] font-medium uppercase tracking-wide text-zinc-400">
                      Labor Total
                    </p>
                    <p className="mt-0.5 text-xs text-zinc-500">
                      {laborLines.reduce((sum, line) => sum + line.hours, 0)} hrs
                    </p>
                  </div>
                  <span className="text-base font-semibold tabular-nums text-zinc-900">
                    {formatMoney(laborTotal)}
                  </span>
                </div>
              </div>
            </div>
          )}

          <div className="info-card">
            <p className="info-card-heading section-accent-title">Summary</p>
            <div className="totals-panel">
              <SummaryRow label="Services" value={formatMoney(serviceSubtotal)} />
              <SummaryRow label="Stack" value={formatMoney(stackSubtotal)} />
              {stackHasRecurring(state) && (
                <SummaryRow
                  label="Recurring charges"
                  value={formatMoney(recurringTotal)}
                />
              )}
              <SummaryRow label="Labor" value={formatMoney(laborTotal)} />
              <SummaryRow label="Subtotal" value={formatMoney(subtotal)} />
              {discountAmount > 0 && (
                <SummaryRow
                  label={`Discount (${displayDiscountPercent}%)`}
                  value={`−${formatMoney(discountAmount)}`}
                />
              )}
              <SummaryRow label={taxLabel} value={formatMoney(taxAmount)} />
              <SummaryRow label="Total" value={formatMoney(grandTotal)} />
              {deposit > 0 && (
                <SummaryRow
                  label="Less Deposit"
                  value={`−${formatMoney(deposit)}`}
                />
              )}
              <div className="totals-grand">
                <span className="text-sm font-semibold text-zinc-900">
                  Total Due
                </span>
                <span className="text-2xl font-bold tabular-nums text-zinc-900">
                  {formatMoney(balanceDue)}
                </span>
              </div>
            </div>
          </div>
        </div>

        {notes.trim() && (
          <>
            <div className="paper-divider" />
            <div>
              <p className="doc-heading section-accent-title mb-1.5">Notes & Terms</p>
              <p className="whitespace-pre-wrap text-[13px] leading-relaxed text-zinc-700">
                {notes}
              </p>
            </div>
          </>
        )}
        <InvoicePaperFooter />
      </div>
    </article>
  );
}
