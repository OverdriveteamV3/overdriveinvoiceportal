import { NextResponse } from "next/server";
import { dismissDeniedPortalQuote } from "@/lib/crm/db";
import { getPortalAccount } from "@/lib/crm/portal-account";

export async function POST(request: Request) {
  const account = await getPortalAccount();
  if (!account) return NextResponse.json({ error: "Sign in required." }, { status: 401 });
  const body = (await request.json()) as { opportunityId?: string };
  if (!body.opportunityId) {
    return NextResponse.json({ error: "Choose a denied quote." }, { status: 400 });
  }
  try {
    await dismissDeniedPortalQuote({
      email: account.email,
      portalUserId: account.id,
      opportunityId: body.opportunityId,
    });
    return NextResponse.json({ ok: true });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not remove that quote.";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
