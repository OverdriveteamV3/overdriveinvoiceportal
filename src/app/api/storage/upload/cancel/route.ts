import { NextResponse } from "next/server";
import { requireActor, storageError } from "@/lib/storage-cloud/http";
import { cancelSession } from "@/lib/storage-cloud/server";

export async function POST(request: Request) {
  const { actor, response } = await requireActor(request);
  if (!actor) return response;
  try {
    const body = (await request.json()) as { sessionId?: string };
    return NextResponse.json(await cancelSession(actor, String(body.sessionId ?? "")));
  } catch (error) {
    return storageError(error);
  }
}
