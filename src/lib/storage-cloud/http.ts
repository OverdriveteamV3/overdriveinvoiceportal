import { NextResponse } from "next/server";
import { readActor, StorageError } from "@/lib/storage-cloud/server";

export async function requireActor(request: Request) {
  const actor = await readActor(request.headers.get("x-overdrive-storage-audience"));
  if (!actor) return { actor: null, response: NextResponse.json({ error: "Unauthorized." }, { status: 401 }) };
  return { actor, response: null };
}

export function storageError(error: unknown) {
  if (error instanceof StorageError) {
    return NextResponse.json({ error: error.code }, { status: error.status });
  }
  const message = error instanceof Error ? error.message : "storage_error";
  if (message.includes("Supabase is not configured")) {
    return NextResponse.json({ error: "storage_unavailable" }, { status: 503 });
  }
  return NextResponse.json({ error: "storage_error" }, { status: 500 });
}
