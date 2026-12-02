import { NextResponse } from "next/server";
import { requireActor, storageError } from "@/lib/storage-cloud/http";
import { enqueueReconcile } from "@/lib/storage-cloud/server";

export async function POST(request: Request) {
  const { actor, response } = await requireActor(request);
  if (!actor) return response;
  try {
    return NextResponse.json(await enqueueReconcile(actor));
  } catch (error) {
    return storageError(error);
  }
}
