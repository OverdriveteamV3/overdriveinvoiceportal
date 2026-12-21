import { NextResponse } from "next/server";
import {
  createOpportunity,
  listOpportunities,
  listPipelineBoardOpportunities,
} from "@/lib/crm/db";
import { crmError, requireCrmAdmin } from "@/lib/crm/http";
import { dollarsToCents } from "@/lib/crm/money";

const SOURCES = new Set([
  "website",
  "phone",
  "referral",
  "email",
  "social",
  "existing_client",
  "manual",
]);

export async function GET(request: Request) {
  const profile = await requireCrmAdmin();
  if (profile instanceof NextResponse) return profile;
  const scope = new URL(request.url).searchParams.get("scope");
  try {
    const opportunities =
      scope === "pipeline"
        ? await listPipelineBoardOpportunities(profile.profileId)
        : await listOpportunities(profile.profileId);
    return NextResponse.json({ opportunities });
  } catch (error) {
    return crmError(error);
  }
}

export async function POST(request: Request) {
  const profile = await requireCrmAdmin();
  if (profile instanceof NextResponse) return profile;
  const body = await request.json();
  const displayName = String(body.displayName ?? "").trim();
  const title = String(body.title ?? body.displayName ?? "").trim();
  const source = String(body.source ?? "manual");
  if (!displayName || !title || !SOURCES.has(source)) {
    return NextResponse.json({ error: "Name, title, and source are required." }, { status: 400 });
  }
  try {
    const created = await createOpportunity({
      profileId: profile.profileId,
      actor: profile.username,
      displayName,
      companyName: body.companyName,
      email: body.email,
      phone: body.phone,
      website: body.website,
      address: typeof body.address === "string" ? body.address : "",
      socialHandle:
        typeof body.socialHandle === "string"
          ? body.socialHandle
          : typeof body.social === "string"
            ? body.social
            : "",
      socialPlatform: typeof body.socialPlatform === "string" ? body.socialPlatform : "",
      ownerProfileId:
        typeof body.ownerProfileId === "string" ? body.ownerProfileId.trim() : "",
      assigneeName: typeof body.assigneeName === "string" ? body.assigneeName.trim() : "",
      title,
      serviceInterest: body.serviceInterest,
      description: body.description,
      source,
      campaign: typeof body.campaign === "string" ? body.campaign : "",
      estimatedValueCents:
        typeof body.estimatedValue === "number"
          ? dollarsToCents(body.estimatedValue)
          : Number(body.estimatedValueCents ?? 0),
      nextAction: body.nextAction,
      followUpOn: body.followUpOn || null,
      temperatureF:
        body.temperatureF === undefined || body.temperatureF === ""
          ? undefined
          : Number(body.temperatureF),
    });
    return NextResponse.json(created);
  } catch (error) {
    return crmError(error);
  }
}
