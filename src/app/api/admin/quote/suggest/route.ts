import { NextResponse } from "next/server";
import { crmError, requireCrmAdmin } from "@/lib/crm/http";
import { buildSuggestedQuote, listPricingRules, savePricingRule } from "@/lib/quote/store";

export async function GET() {
  const profile = await requireCrmAdmin();
  if (profile instanceof NextResponse) return profile;
  try {
    return NextResponse.json({ rules: await listPricingRules() });
  } catch (error) {
    return crmError(error);
  }
}

export async function POST(request: Request) {
  const profile = await requireCrmAdmin();
  if (profile instanceof NextResponse) return profile;
  const body = (await request.json()) as {
    action?: string;
    opportunityId?: string;
    service?: string;
    itemKey?: string;
    label?: string;
    amountCents?: number;
    perUnit?: "once" | "page" | "language";
  };
  try {
    if (body.action === "save-rule") {
      await savePricingRule({
        service: String(body.service ?? "*"),
        itemKey: String(body.itemKey ?? ""),
        label: String(body.label ?? "Line"),
        amountCents: Number(body.amountCents ?? 0),
        perUnit: body.perUnit === "page" || body.perUnit === "language" ? body.perUnit : "once",
      });
      return NextResponse.json({ ok: true });
    }
    if (!body.opportunityId) {
      return NextResponse.json({ error: "Opportunity is required." }, { status: 400 });
    }
    const result = await buildSuggestedQuote(body.opportunityId, profile.profileId);
    return NextResponse.json(result);
  } catch (error) {
    return crmError(error);
  }
}
