import { NextResponse } from "next/server";
import { requireActor, storageError } from "@/lib/storage-cloud/http";
import { restoreFile } from "@/lib/storage-cloud/server";

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { actor, response } = await requireActor(request);
  if (!actor) return response;
  try {
    const { id } = await params;
    return NextResponse.json(await restoreFile(actor, id));
  } catch (error) {
    return storageError(error);
  }
}
