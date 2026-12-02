import { NextResponse } from "next/server";
import { requireActor, storageError } from "@/lib/storage-cloud/http";
import { deleteFolder, updateFolder } from "@/lib/storage-cloud/server";

type Params = { params: Promise<{ id: string }> };

export async function PATCH(request: Request, { params }: Params) {
  const { actor, response } = await requireActor(request);
  if (!actor) return response;
  try {
    const { id } = await params;
    const body = (await request.json()) as { name?: string; parentId?: string | null };
    return NextResponse.json(await updateFolder(actor, id, body));
  } catch (error) {
    return storageError(error);
  }
}

export async function DELETE(request: Request, { params }: Params) {
  const { actor, response } = await requireActor(request);
  if (!actor) return response;
  try {
    const { id } = await params;
    return NextResponse.json(await deleteFolder(actor, id));
  } catch (error) {
    return storageError(error);
  }
}
