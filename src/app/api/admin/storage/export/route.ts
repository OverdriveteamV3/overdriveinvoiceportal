import { NextResponse } from "next/server";
import { requireActor, storageError } from "@/lib/storage-cloud/http";
import { listStorageAccounts } from "@/lib/storage-cloud/server";

export async function GET(request: Request) {
  const { actor, response } = await requireActor(request);
  if (!actor) return response;
  try {
    const { accounts } = await listStorageAccounts(actor);
    const header = "name,role,used_bytes,quota_bytes,reserved_bytes,suspended";
    const lines = accounts.map((account) =>
      [account.name, account.role, account.usedBytes, account.quotaBytes ?? "", account.reservedBytes, account.suspended].join(",")
    );
    return new NextResponse([header, ...lines].join("\n"), {
      headers: {
        "content-type": "text/csv; charset=utf-8",
        "content-disposition": "attachment; filename=storage-accounts.csv",
      },
    });
  } catch (error) {
    return storageError(error);
  }
}