import { NextResponse } from "next/server";
import { requireActor, storageError } from "@/lib/storage-cloud/http";
import { myAccount, publicAccount } from "@/lib/storage-cloud/server";

export async function GET(request: Request) {
  const { actor, response } = await requireActor(request);
  if (!actor) return response;
  try {
    return NextResponse.json({ account: await publicAccount(await myAccount(actor)) });
  } catch (error) {
    return storageError(error);
  }
}
