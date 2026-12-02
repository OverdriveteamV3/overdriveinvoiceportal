import { NextResponse } from "next/server";
import { requireActor, storageError } from "@/lib/storage-cloud/http";
import { signedDownload } from "@/lib/storage-cloud/server";

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { actor, response } = await requireActor(request);
  if (!actor) return response;
  try {
    const { id } = await params;
    const result = await signedDownload(actor, id, false);
    return NextResponse.json(result, { headers: { "cache-control": "no-store" } });
  } catch (error) {
    return storageError(error);
  }
}
