import { NextResponse } from "next/server";
import { getAdminSessionProfile } from "@/lib/admin-auth-server";
import { PlatformError, platformFetch } from "@/lib/platform/client";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type RouteContext = { params: Promise<{ path: string[] }> };

const SEGMENT = /^[A-Za-z0-9._-]+$/;

/** Writes that move money or hand out credentials are limited to the master admin. */
function masterOnly(method: string, segments: string[]) {
  if (method === "GET") return false;
  const last = segments[segments.length - 1];
  return segments[0] === "sites" && (last === "keys" || last === "subscription");
}

async function forward(request: Request, context: RouteContext) {
  const profile = await getAdminSessionProfile();
  if (!profile) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });

  const { path } = await context.params;
  const segments = path ?? [];
  if (!segments.length || !["sites", "subscriptions"].includes(segments[0]!) || !segments.every((s) => SEGMENT.test(s))) {
    return NextResponse.json({ error: "Not found." }, { status: 404 });
  }
  if (masterOnly(request.method, segments) && profile.role !== "master") {
    return NextResponse.json({ error: "Only the master admin can do this." }, { status: 403 });
  }

  const search = new URL(request.url).search;
  let body: unknown;
  if (request.method !== "GET" && request.method !== "DELETE") {
    body = await request.json().catch(() => undefined);
  }
  try {
    const result = await platformFetch<unknown>(`/${segments.join("/")}${search}`, { method: request.method, body });
    return NextResponse.json(result);
  } catch (error) {
    if (error instanceof PlatformError) {
      return NextResponse.json({ error: error.message, details: error.details }, { status: error.status });
    }
    return NextResponse.json({ error: "The platform API is unreachable." }, { status: 502 });
  }
}

export const GET = forward;
export const POST = forward;
export const PUT = forward;
export const PATCH = forward;
export const DELETE = forward;
