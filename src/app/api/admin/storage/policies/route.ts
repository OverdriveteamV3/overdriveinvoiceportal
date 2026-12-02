import { NextResponse } from "next/server";
import { requireActor, storageError } from "@/lib/storage-cloud/http";
import { storagePolicies, updatePolicies } from "@/lib/storage-cloud/server";

export async function GET(request: Request) {
  const { actor, response } = await requireActor(request);
  if (!actor) return response;
  try {
    return NextResponse.json(await storagePolicies(actor));
  } catch (error) {
    return storageError(error);
  }
}

export async function PATCH(request: Request) {
  const { actor, response } = await requireActor(request);
  if (!actor) return response;
  try {
    const body = (await request.json()) as {
      allowanceGb?: number | null;
      overageCentsPerGb?: number | null;
      roles?: Array<{ role: string; quotaMb?: number | null; maxFileMb?: number; mimeTypes?: string[] }>;
    };
    return NextResponse.json(await updatePolicies(actor, body));
  } catch (error) {
    return storageError(error);
  }
}
