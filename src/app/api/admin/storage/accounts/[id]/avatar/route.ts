import { NextResponse } from "next/server";
import { requireActor, storageError } from "@/lib/storage-cloud/http";
import { accountAvatar } from "@/lib/storage-cloud/server";

function bytesFromDb(value: unknown): Uint8Array | null {
  if (value instanceof Uint8Array) return value;
  if (typeof value !== "string" || !value) return null;
  const hex = value.startsWith("\\x") ? value.slice(2) : "";
  if (hex && /^[0-9a-fA-F]+$/.test(hex) && hex.length % 2 === 0) {
    return new Uint8Array(Buffer.from(hex, "hex"));
  }
  try {
    const decoded = Buffer.from(value, "base64");
    return decoded.byteLength ? new Uint8Array(decoded) : null;
  } catch {
    return null;
  }
}

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { actor, response } = await requireActor(request);
  if (!actor) return response;
  try {
    const { id } = await params;
    const row = await accountAvatar(actor, id);
    const bytes = bytesFromDb(row?.avatar_bytes);
    const type = typeof row?.avatar_content_type === "string" ? row.avatar_content_type : "";
    if (!bytes || !type) return NextResponse.json({ error: "not_found" }, { status: 404 });
    const body = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
    return new NextResponse(body as ArrayBuffer, {
      headers: {
        "Content-Type": type,
        "Cache-Control": "private, max-age=3600",
      },
    });
  } catch (error) {
    return storageError(error);
  }
}
