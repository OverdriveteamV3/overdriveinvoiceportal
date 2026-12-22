import { NextResponse } from "next/server";
import {
  parseBinId,
  updateBinListOrder,
} from "@/lib/storage/internalDatabase";
import { isDocumentListBin } from "@/lib/document-list-meta";
import { requireStorageScope } from "@/lib/storage/storage-auth";

type RouteContext = { params: Promise<{ binId: string }> };

export async function PATCH(request: Request, context: RouteContext) {
  const scopeResult = await requireStorageScope();
  if (scopeResult instanceof NextResponse) return scopeResult;

  const { binId: rawBinId } = await context.params;
  const binId = parseBinId(rawBinId);
  if (!binId || !isDocumentListBin(binId)) {
    return NextResponse.json({ error: "Invalid bin ID" }, { status: 400 });
  }

  const body = (await request.json().catch(() => null)) as {
    orderedIds?: unknown;
  } | null;
  const orderedIds = body?.orderedIds;
  if (!Array.isArray(orderedIds) || orderedIds.some((id) => typeof id !== "string")) {
    return NextResponse.json({ error: "orderedIds must be a string array" }, { status: 400 });
  }

  try {
    await updateBinListOrder(scopeResult, binId, orderedIds);
    return NextResponse.json({ ok: true });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not save order";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}