import { NextResponse } from "next/server";
import { getPortalAccount } from "@/lib/crm/portal-account";
import { requestClientRevision } from "@/lib/quote/delivery";

export async function POST(request: Request) {
  const account = await getPortalAccount();
  if (!account) return NextResponse.json({ error: "Sign in required." }, { status: 401 });
  const body = (await request.json()) as { projectId?: string; title?: string; kind?: string };
  try {
    const result = await requestClientRevision({
      projectId: String(body.projectId ?? ""),
      portalUserId: account.id,
      title: String(body.title ?? ""),
      kind: body.kind === "defect" ? "defect" : "included",
    });
    return NextResponse.json(result);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not request the revision.";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
