import { NextResponse } from "next/server";
import { requireActor, storageError } from "@/lib/storage-cloud/http";
import { initUpload } from "@/lib/storage-cloud/server";
import type { LinkVisibility, StorageEntityType } from "@/lib/storage-cloud/constants";

export async function POST(request: Request) {
  const { actor, response } = await requireActor(request);
  if (!actor) return response;
  try {
    const body = (await request.json()) as {
      filename?: string;
      size?: number;
      mime?: string;
      accountId?: string;
      entityType?: StorageEntityType;
      entityId?: string;
      folderId?: string;
      visibility?: LinkVisibility;
      idempotencyKey?: string;
      replaceFileId?: string;
    };
    const result = await initUpload({
      actor,
      filename: String(body.filename ?? ""),
      size: Number(body.size ?? 0),
      browserMime: String(body.mime ?? ""),
      accountId: body.accountId,
      entityType: body.entityType,
      entityId: body.entityId,
      folderId: body.folderId,
      visibility: body.visibility,
      idempotencyKey: String(body.idempotencyKey ?? crypto.randomUUID()),
      replaceFileId: body.replaceFileId,
    });
    return NextResponse.json(result);
  } catch (error) {
    return storageError(error);
  }
}
