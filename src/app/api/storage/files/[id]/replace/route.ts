import { NextResponse } from "next/server";
import { requireActor, storageError } from "@/lib/storage-cloud/http";
import { initUpload } from "@/lib/storage-cloud/server";

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { actor, response } = await requireActor(request);
  if (!actor) return response;
  try {
    const { id } = await params;
    const body = (await request.json()) as { filename?: string; size?: number; mime?: string; idempotencyKey?: string };
    return NextResponse.json(
      await initUpload({
        actor,
        filename: String(body.filename ?? ""),
        size: Number(body.size ?? 0),
        browserMime: String(body.mime ?? ""),
        replaceFileId: id,
        idempotencyKey: String(body.idempotencyKey ?? crypto.randomUUID()),
      })
    );
  } catch (error) {
    return storageError(error);
  }
}
