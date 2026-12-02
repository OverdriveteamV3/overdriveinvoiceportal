import { NextResponse } from "next/server";
import { runStorageJobs } from "@/lib/storage-cloud/jobs";

function authorized(request: Request) {
  const secret = process.env.CRON_SECRET?.trim();
  if (!secret) return false;
  return (request.headers.get("authorization") ?? "") === `Bearer ${secret}`;
}

export async function GET(request: Request) {
  if (!authorized(request)) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  try {
    return NextResponse.json(await runStorageJobs());
  } catch (error) {
    const message = error instanceof Error ? error.message : "storage_error";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
