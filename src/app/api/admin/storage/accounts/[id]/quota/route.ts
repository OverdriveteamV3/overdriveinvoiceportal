import { NextResponse } from "next/server";
import { requireActor, storageError } from "@/lib/storage-cloud/http";
import { updateQuota } from "@/lib/storage-cloud/server";

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { actor, response } = await requireActor(request);
  if (!actor) return response;
  try {
    const { id } = await params;
    const body = (await request.json()) as {
      quotaMb?: number | null;
      maxFileMb?: number;
      mimeTypes?: string[];
      warning?: number;
      suspended?: boolean;
      reason?: string;
    };
    return NextResponse.json(await updateQuota(actor, id, body));
  } catch (error) {
    return storageError(error);
  }
}
