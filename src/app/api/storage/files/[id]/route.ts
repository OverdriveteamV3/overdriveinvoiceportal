import { NextResponse } from "next/server";
import { requireActor, storageError } from "@/lib/storage-cloud/http";
import { getFile, trashFile, updateFile } from "@/lib/storage-cloud/server";

type Params = { params: Promise<{ id: string }> };

export async function GET(request: Request, { params }: Params) {
  const { actor, response } = await requireActor(request);
  if (!actor) return response;
  try {
    const { id } = await params;
    return NextResponse.json(await getFile(actor, id));
  } catch (error) {
    return storageError(error);
  }
}

export async function PATCH(request: Request, { params }: Params) {
  const { actor, response } = await requireActor(request);
  if (!actor) return response;
  try {
    const { id } = await params;
    const body = (await request.json()) as {
      displayName?: string;
      description?: string | null;
      favorite?: boolean;
      folderId?: string | null;
    };
    return NextResponse.json(await updateFile(actor, id, body));
  } catch (error) {
    return storageError(error);
  }
}

export async function DELETE(request: Request, { params }: Params) {
  const { actor, response } = await requireActor(request);
  if (!actor) return response;
  try {
    const { id } = await params;
    return NextResponse.json(await trashFile(actor, id));
  } catch (error) {
    return storageError(error);
  }
}
