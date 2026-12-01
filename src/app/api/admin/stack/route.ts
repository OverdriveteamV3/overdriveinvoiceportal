import { NextResponse } from "next/server";
import { crmError, requireCrmAdmin } from "@/lib/crm/http";
import { acknowledgeStack } from "@/lib/quote/store";

export async function POST(request: Request) {
  const profile = await requireCrmAdmin();
  if (profile instanceof NextResponse) return profile;
  const body = (await request.json()) as {
    opportunityId?: string;
    items?: Array<{ serviceKey?: string; owner?: string; estCost?: string; notes?: string }>;
  };
  try {
    await acknowledgeStack({
      opportunityId: String(body.opportunityId ?? ""),
      actor: profile.username,
      items: (body.items ?? [])
        .filter((item) => item.serviceKey)
        .map((item) => ({
          serviceKey: String(item.serviceKey),
          owner: String(item.owner ?? "client"),
          estCost: String(item.estCost ?? ""),
          notes: String(item.notes ?? ""),
        })),
    });
    return NextResponse.json({ ok: true });
  } catch (error) {
    return crmError(error);
  }
}
