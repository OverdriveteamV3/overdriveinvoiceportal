import { Suspense } from "react";
import AdminDataBinsPanel from "@/components/admin/AdminDataBinsPanel";
import {
  isDataBinView,
  parseAdminView,
} from "@/components/admin/admin-nav";
import { getAdminDashboardStats } from "@/lib/admin-dashboard";
import { getAdminPageStorageScope } from "@/lib/admin-page-scope";
import {
  hasEmailConfig,
  hasResendConfig,
  hasSmtpConfig,
} from "@/lib/invoice-email-server";
import { hasStripeConfig } from "@/lib/stripe-checkout";
import {
  getBinSummaries,
  getRecordsByBin,
  getStorageBackend,
} from "@/lib/storage/internalDatabase";
import { closedJobOpportunityIds, ensureApprovedJobQuotes, promoteFinishedJobQuotes } from "@/lib/crm/db";
import { isQuoteForClosedJob, omitClosedJobQuotes } from "@/lib/document-list-meta";

export const metadata = {
  title: "Dashboard | Over Drive OS",
  description: "Dashboard for quotes, invoices, and clients",
};

type AdminPageProps = {
  searchParams: Promise<{ view?: string }>;
};

export default async function AdminPage({ searchParams }: AdminPageProps) {
  const { view } = await searchParams;
  const initialView = parseAdminView(view);
  const initialBin = isDataBinView(initialView) ? initialView : "clients";

  const scope = await getAdminPageStorageScope();
  await ensureApprovedJobQuotes(scope.profileId).catch(() => undefined);
  await promoteFinishedJobQuotes(scope.profileId).catch(() => undefined);

  const [rawBins, loadedRecords, dashboardStats, closedJobs] = await Promise.all([
    getBinSummaries(scope),
    getRecordsByBin(scope, initialBin),
    getAdminDashboardStats(scope),
    closedJobOpportunityIds(scope.profileId).catch(() => new Set<string>()),
  ]);
  const quoteRecords =
    initialBin === "quotes" ? loadedRecords : await getRecordsByBin(scope, "quotes");
  const hiddenQuotes = quoteRecords.filter((record) =>
    isQuoteForClosedJob(record, closedJobs)
  ).length;
  const bins = rawBins.map((bin) =>
    bin.binId === "quotes" ? { ...bin, count: Math.max(0, bin.count - hiddenQuotes) } : bin
  );
  const initialRecords =
    initialBin === "quotes" ? omitClosedJobQuotes(loadedRecords, closedJobs) : loadedRecords;

  return (
    <Suspense
      fallback={
        <div className="flex min-h-screen items-center justify-center bg-[#eceef1] text-sm text-zinc-500">
          Loading dashboard…
        </div>
      }
    >
      <AdminDataBinsPanel
        initialBins={bins}
        initialRecords={initialRecords}
        initialView={initialView}
        dashboardStats={dashboardStats}
        integrations={{
          backend: getStorageBackend(),
          stripeConfigured: hasStripeConfig(),
          emailConfigured: hasEmailConfig(),
          emailProvider: hasResendConfig()
            ? "Resend"
            : hasSmtpConfig()
              ? "SMTP"
              : null,
        }}
      />
    </Suspense>
  );
}
