import { NextResponse } from "next/server";
import { crmClient } from "@/lib/crm/db";
import { getPortalAccount } from "@/lib/crm/portal-account";
import { getLocale } from "@/lib/get-locale";
import { postProjectMessage } from "@/lib/quote/delivery";

async function owns(email: string, opportunityId: string) {
  const supabase = crmClient();
  const { data } = await supabase
    .from("opportunities")
    .select("id, clients!inner(email)")
    .eq("id", opportunityId)
    .maybeSingle();
  const client = Array.isArray(data?.clients) ? data.clients[0] : data?.clients;
  return Boolean(data && String(client?.email ?? "").toLowerCase() === email.toLowerCase());
}

export async function GET(request: Request) {
  const account = await getPortalAccount();
  if (!account) return NextResponse.json({ error: "Sign in required." }, { status: 401 });
  const opportunityId = new URL(request.url).searchParams.get("opportunityId") ?? "";
  if (!(await owns(account.email, opportunityId))) {
    return NextResponse.json({ error: "Project not found." }, { status: 404 });
  }
  const supabase = crmClient();
  const { data, error } = await supabase
    .from("project_messages")
    .select("id, sender_role, sender_label, body, created_at")
    .eq("opportunity_id", opportunityId)
    .order("created_at", { ascending: true });
  if (error) return NextResponse.json({ error: error.message }, { status: 400 });
  return NextResponse.json({ messages: data ?? [] });
}

export async function POST(request: Request) {
  const account = await getPortalAccount();
  if (!account) return NextResponse.json({ error: "Sign in required." }, { status: 401 });
  const body = (await request.json()) as { opportunityId?: string; body?: string };
  const opportunityId = String(body.opportunityId ?? "");
  if (!(await owns(account.email, opportunityId))) {
    return NextResponse.json({ error: "Project not found." }, { status: 404 });
  }
  try {
    await postProjectMessage({
      opportunityId,
      senderRole: "client",
      senderLabel: account.name,
      body: String(body.body ?? ""),
      locale: await getLocale(),
    });
    return NextResponse.json({ ok: true });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not send the message.";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
