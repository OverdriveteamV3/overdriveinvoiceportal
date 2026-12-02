export type QuotaAccount = {
  quotaBytes: number | null;
  usedBytes: number;
  reservedBytes: number;
  maxFileBytes: number;
  suspended: boolean;
};

export type ReserveDecision =
  | { ok: true }
  | { ok: false; reason: "suspended" | "file_too_large" | "quota_exceeded" | "invalid" };

export function decideReserve(account: QuotaAccount, bytes: number): ReserveDecision {
  if (!Number.isFinite(bytes) || bytes <= 0) return { ok: false, reason: "invalid" };
  if (account.suspended) return { ok: false, reason: "suspended" };
  if (bytes > account.maxFileBytes) return { ok: false, reason: "file_too_large" };
  if (
    account.quotaBytes !== null &&
    account.usedBytes + account.reservedBytes + bytes > account.quotaBytes
  ) {
    return { ok: false, reason: "quota_exceeded" };
  }
  return { ok: true };
}

export function usagePercent(used: number, quota: number | null): number | null {
  if (quota === null || quota <= 0) return null;
  return Math.min(999, Math.round((used / quota) * 100));
}

export function quotaBand(percent: number | null): "ok" | "approaching" | "near" | "full" | "unlimited" {
  if (percent === null) return "unlimited";
  if (percent >= 100) return "full";
  if (percent >= 90) return "near";
  if (percent >= 75) return "approaching";
  return "ok";
}

export function commitFits(account: QuotaAccount, reserved: number, actual: number): boolean {
  if (actual < 0 || reserved < 0) return false;
  if (account.quotaBytes === null) return true;
  const nextReserved = Math.max(0, account.reservedBytes - reserved);
  return account.usedBytes + actual + nextReserved <= account.quotaBytes;
}
