import { NextResponse } from "next/server";
import { getPortalAccount } from "@/lib/crm/portal-account";
import { getLocale } from "@/lib/get-locale";
import { submitDraft } from "@/lib/quote/store";

export async function POST() {
  const account = await getPortalAccount();
  if (!account) return NextResponse.json({ error: "Sign in required." }, { status: 401 });
  try {
    const id = await submitDraft({
      portalUserId: account.id,
      email: account.email,
      name: account.name,
      locale: await getLocale(),
    });
    return NextResponse.json({ id });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not submit the request.";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
