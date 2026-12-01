import { NextResponse } from "next/server";
import { getPortalAccount } from "@/lib/crm/portal-account";
import { getLocale } from "@/lib/get-locale";
import { emptyIntake, mergeIntake, type QuoteIntake } from "@/lib/quote/intake";
import { loadDraft, saveDraft } from "@/lib/quote/store";

export async function GET() {
  const account = await getPortalAccount();
  if (!account) return NextResponse.json({ error: "Sign in required." }, { status: 401 });
  try {
    const draft = await loadDraft(account.id, account.email, account.name);
    return NextResponse.json(draft);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not load the draft.";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}

export async function PUT(request: Request) {
  const account = await getPortalAccount();
  if (!account) return NextResponse.json({ error: "Sign in required." }, { status: 401 });
  const body = (await request.json()) as { intake?: Partial<QuoteIntake>; step?: number };
  const locale = await getLocale();
  try {
    const current = await loadDraft(account.id, account.email, account.name);
    const intake = mergeIntake(current.intake, { ...body.intake, email: account.email });
    const id = await saveDraft({
      portalUserId: account.id,
      email: account.email,
      name: account.name,
      intake: intake.email ? intake : emptyIntake({ email: account.email, name: account.name }),
      step: Number(body.step ?? current.step),
      locale,
    });
    return NextResponse.json({ id });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not save the draft.";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
