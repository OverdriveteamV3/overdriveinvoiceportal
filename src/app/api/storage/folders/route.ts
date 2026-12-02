import { NextResponse } from "next/server";
import { requireActor, storageError } from "@/lib/storage-cloud/http";
import { createFolder, listFolders } from "@/lib/storage-cloud/server";

export async function GET(request: Request) {
  const { actor, response } = await requireActor(request);
  if (!actor) return response;
  try {
    const accountId = new URL(request.url).searchParams.get("accountId") ?? "";
    return NextResponse.json(await listFolders(actor, accountId));
  } catch (error) {
    return storageError(error);
  }
}

export async function POST(request: Request) {
  const { actor, response } = await requireActor(request);
  if (!actor) return response;
  try {
    const body = (await request.json()) as { accountId?: string; parentId?: string | null; name?: string };
    return NextResponse.json(await createFolder(actor, { accountId: body.accountId, parentId: body.parentId, name: String(body.name ?? "") }));
  } catch (error) {
    return storageError(error);
  }
}
