import { NextResponse } from "next/server";
import { getPortalAccount } from "@/lib/crm/portal-account";
import { DEFAULT_TLDS, checkDomain, parseDomainInput, suggestDomains } from "@/lib/quote/domain-check";
import { clientIp, rateLimit } from "@/lib/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function handle(request: Request, input: string) {
  const parsed = parseDomainInput(input);
  if (!parsed) {
    return NextResponse.json({ error: "Enter a name like tacosnyc or tacosnyc.com." }, { status: 400 });
  }

  const account = await getPortalAccount().catch(() => null);
  const ip = clientIp(request);
  const [perUser, perIp] = await Promise.all([
    rateLimit(`domain-check:${account ? `acct:${account.id}` : `ip:${ip}`}`, 20, 60),
    rateLimit(`domain-check:ipwide:${ip}`, 60, 600),
  ]);
  if (!perUser.ok || !perIp.ok) {
    const retryAfter = Math.max(perUser.ok ? 0 : perUser.retryAfter, perIp.ok ? 0 : perIp.retryAfter);
    return NextResponse.json(
      { error: "Too many domain checks. Wait a minute and try again." },
      { status: 429, headers: { "Retry-After": String(retryAfter) } },
    );
  }

  const tlds = parsed.tld ? [parsed.tld] : [...DEFAULT_TLDS];
  const results = await Promise.all(tlds.map((tld) => checkDomain(parsed.label, tld)));
  const primary = results[0]!;
  const suggestions =
    parsed.tld && primary.status === "unavailable" ? await suggestDomains(parsed.label, parsed.tld) : [];

  return NextResponse.json(
    { query: parsed.tld ? `${parsed.label}.${parsed.tld}` : parsed.label, results, suggestions },
    { headers: { "Cache-Control": "no-store" } },
  );
}

export async function GET(request: Request) {
  return handle(request, new URL(request.url).searchParams.get("name") ?? "");
}

export async function POST(request: Request) {
  const body = (await request.json().catch(() => ({}))) as { name?: unknown };
  return handle(request, String(body.name ?? ""));
}
