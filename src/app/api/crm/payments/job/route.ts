import { NextResponse } from "next/server";
import { crmClient } from "@/lib/crm/db";
import { crmError, requireCrmAdmin } from "@/lib/crm/http";
import { dollarsToCents } from "@/lib/crm/money";

export async function GET(request: Request) {
  const profile = await requireCrmAdmin();
  if (profile instanceof NextResponse) return profile;

  const opportunityId = new URL(request.url).searchParams.get("opportunityId")?.trim() ?? "";
  if (!opportunityId) {
    return NextResponse.json({ error: "Job is required." }, { status: 400 });
  }

  try {
    const supabase = crmClient();
    const { data, error } = await supabase
      .from("payments")
      .select(
        "id, amount_cents, currency, status, provider, method, note, received_on, recorded_by, created_at"
      )
      .eq("profile_id", profile.profileId)
      .eq("reference", opportunityId)
      .order("created_at", { ascending: false });
    if (error) throw new Error(error.message);
    return NextResponse.json({ payments: data ?? [] });
  } catch (error) {
    return crmError(error);
  }
}

export async function POST(request: Request) {
  const profile = await requireCrmAdmin();
  if (profile instanceof NextResponse) return profile;

  const body = await request.json().catch(() => ({}));
  const opportunityId = String(body.opportunityId ?? "").trim();
  const amountCents = dollarsToCents(Number(body.amount ?? 0));
  if (!opportunityId) {
    return NextResponse.json({ error: "Job is required." }, { status: 400 });
  }
  if (amountCents <= 0) {
    return NextResponse.json({ error: "Payment amount must be greater than zero." }, { status: 400 });
  }

  try {
    const supabase = crmClient();
    const { data: job } = await supabase
      .from("opportunities")
      .select("id, title")
      .eq("id", opportunityId)
      .eq("profile_id", profile.profileId)
      .maybeSingle();
    if (!job) {
      return NextResponse.json({ error: "Job not found." }, { status: 404 });
    }

    const { data, error } = await supabase
      .from("payments")
      .insert({
        profile_id: profile.profileId,
        provider: "manual",
        amount_cents: amountCents,
        currency: "usd",
        status: "succeeded",
        method: "job",
        reference: opportunityId,
        note: String(body.note ?? "").trim() || `Payment for ${job.title || "job"}`,
        received_on: new Date().toISOString().slice(0, 10),
        recorded_by: profile.username,
      })
      .select("id")
      .single();
    if (error) throw new Error(error.message);
    return NextResponse.json({ paymentId: data.id });
  } catch (error) {
    return crmError(error);
  }
}
