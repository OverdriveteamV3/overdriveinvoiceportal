import { NextResponse } from "next/server";
import { requireActor, storageError } from "@/lib/storage-cloud/http";
import { finalizeUpload } from "@/lib/storage-cloud/server";

export async function POST(request: Request) {
  const { actor, response } = await requireActor(request);
  if (!actor) return response;
  try {
    const body = (await request.json()) as { sessionId?: string };
    const result = await finalizeUpload(actor, String(body.sessionId ?? ""));
    return NextResponse.json(result);
  } catch (error) {
    return storageError(error);
  }
}
