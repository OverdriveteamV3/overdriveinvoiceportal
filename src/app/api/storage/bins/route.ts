import { NextResponse } from "next/server";
import { requireStorageScope } from "@/lib/storage/storage-auth";
import { getBinSummaries, getDatabaseStats, getRecordsByBin } from "@/lib/storage/internalDatabase";
import { closedJobOpportunityIds, ensureApprovedJobQuotes, promoteFinishedJobQuotes } from "@/lib/crm/db";
import { isQuoteForClosedJob } from "@/lib/document-list-meta";

export async function GET() {
  const scopeResult = await requireStorageScope();
  if (scopeResult instanceof NextResponse) return scopeResult;

  await ensureApprovedJobQuotes(scopeResult.profileId).catch(() => undefined);
  await promoteFinishedJobQuotes(scopeResult.profileId).catch(() => undefined);
  const [bins, stats, quotes, closedJobs] = await Promise.all([
    getBinSummaries(scopeResult),
    getDatabaseStats(scopeResult),
    getRecordsByBin(scopeResult, "quotes"),
    closedJobOpportunityIds(scopeResult.profileId).catch(() => new Set<string>()),
  ]);
  const hiddenQuotes = quotes.filter((record) => isQuoteForClosedJob(record, closedJobs)).length;
  const visibleBins = bins.map((bin) =>
    bin.binId === "quotes"
      ? { ...bin, count: Math.max(0, bin.count - hiddenQuotes) }
      : bin
  );
  return NextResponse.json({ bins: visibleBins, stats });
}
