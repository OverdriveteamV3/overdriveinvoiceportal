import { NextResponse } from "next/server";
import { requireActor, storageError } from "@/lib/storage-cloud/http";
import { listFiles } from "@/lib/storage-cloud/server";

export async function GET(request: Request) {
  const { actor, response } = await requireActor(request);
  if (!actor) return response;
  try {
    const url = new URL(request.url);
    return NextResponse.json(await listFiles(actor, url.searchParams));
  } catch (error) {
    return storageError(error);
  }
}
