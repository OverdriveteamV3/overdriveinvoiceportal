import { NextResponse } from "next/server";
import { crmClient } from "@/lib/crm/db";
import { getPortalAccount } from "@/lib/crm/portal-account";
import { offeredSlots } from "@/lib/quote/delivery";

export async function GET(request: Request) {
  const account = await getPortalAccount();
  if (!account) return NextResponse.json({ error: "Sign in required." }, { status: 401 });
  const opportunityId = new URL(request.url).searchParams.get("opportunityId") ?? "";
  const supabase = crmClient();
  const { data } = await supabase
    .from("appointments")
    .select("starts_at, status")
    .eq("opportunity_id", opportunityId)
    .neq("status", "cancelled");
  const taken = new Set((data ?? []).map((row) => String(row.starts_at)));
  return NextResponse.json({
    slots: offeredSlots().filter((slot) => !taken.has(slot)),
    booked: data ?? [],
  });
}

export async function POST(request: Request) {
  const account = await getPortalAccount();
  if (!account) return NextResponse.json({ error: "Sign in required." }, { status: 401 });
  const body = (await request.json()) as { opportunityId?: string; startsAt?: string };
  const startsAt = String(body.startsAt ?? "");
  if (!offeredSlots().includes(startsAt)) {
    return NextResponse.json({ error: "Choose one of the open slots." }, { status: 400 });
  }
  const supabase = crmClient();
  const { data: opportunity } = await supabase
    .from("opportunities")
    .select("id, clients!inner(email)")
    .eq("id", String(body.opportunityId ?? ""))
    .maybeSingle();
  const client = Array.isArray(opportunity?.clients) ? opportunity.clients[0] : opportunity?.clients;
  if (!opportunity || String(client?.email ?? "").toLowerCase() !== account.email.toLowerCase()) {
    return NextResponse.json({ error: "Quote not found." }, { status: 404 });
  }
  const { error } = await supabase.from("appointments").insert({
    opportunity_id: opportunity.id,
    starts_at: startsAt,
    status: "requested",
  });
  if (error) return NextResponse.json({ error: error.message }, { status: 400 });
  await supabase.from("opportunities").update({ lifecycle: "verification_call" }).eq("id", opportunity.id);
  return NextResponse.json({ ok: true });
}
