import { NextResponse } from "next/server";
import { requireActor, storageError } from "@/lib/storage-cloud/http";
import { listStorageAccounts } from "@/lib/storage-cloud/server";

export async function GET(request: Request) {
  const { actor, response } = await requireActor(request);
  if (!actor) return response;
  try {
    return NextResponse.json(await listStorageAccounts(actor));
  } catch (error) {
    return storageError(error);
  }
}
