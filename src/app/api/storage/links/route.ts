import { NextResponse } from "next/server";
import { requireActor, storageError } from "@/lib/storage-cloud/http";
import { createLink } from "@/lib/storage-cloud/server";

export async function POST(request: Request) {
  const { actor, response } = await requireActor(request);
  if (!actor) return response;
  try {
    const body = (await request.json()) as { fileId?: string; entityType?: string; entityId?: string; visibility?: string };
    return NextResponse.json(
      await createLink(actor, {
        fileId: String(body.fileId ?? ""),
        entityType: String(body.entityType ?? ""),
        entityId: String(body.entityId ?? ""),
        visibility: String(body.visibility ?? "internal"),
      })
    );
  } catch (error) {
    return storageError(error);
  }
}
