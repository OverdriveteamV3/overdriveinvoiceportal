import { NextResponse } from "next/server";
import { requireActor, storageError } from "@/lib/storage-cloud/http";
import { removeLink } from "@/lib/storage-cloud/server";

export async function DELETE(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { actor, response } = await requireActor(request);
  if (!actor) return response;
  try {
    const { id } = await params;
    return NextResponse.json(await removeLink(actor, id));
  } catch (error) {
    return storageError(error);
  }
}
