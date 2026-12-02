import { ASSET_BUCKET, PLATFORM_SCOPE } from "@/lib/storage-cloud/constants";
import { BLOCKED_EXTENSIONS, EXTENSION_MIME } from "@/lib/storage-cloud/constants";

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function isUuid(value: string): boolean {
  return UUID_RE.test(value);
}

export function extensionOf(filename: string): string {
  const base = filename.split(/[/\\]/).pop() ?? "";
  const dot = base.lastIndexOf(".");
  if (dot <= 0) return "";
  return base.slice(dot + 1).toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 8);
}

export function displayNameOf(filename: string): string {
  const base = (filename.split(/[/\\]/).pop() ?? "file").replace(/[\u0000-\u001f]/g, "").trim();
  return (base || "file").slice(0, 180);
}

export function resolveMime(filename: string, browserMime: string): string | null {
  const extension = extensionOf(filename);
  if (!extension || BLOCKED_EXTENSIONS.has(extension)) return null;
  const fromName = EXTENSION_MIME[extension];
  if (!fromName) return null;
  const claimed = browserMime.trim().toLowerCase();
  if (claimed && claimed !== "application/octet-stream" && claimed !== fromName) {
    if (fromName === "image/jpeg" && claimed === "image/jpg") return fromName;
    if (fromName === "text/csv" && claimed === "application/vnd.ms-excel") return fromName;
    if (fromName === "image/x-icon" && claimed === "image/vnd.microsoft.icon") return fromName;
    if (fromName === "text/plain" && ["text/markdown", "text/x-markdown", "text/x-log"].includes(claimed)) return fromName;
    if (fromName === "application/rtf" && (claimed === "text/rtf" || claimed === "application/msword")) return fromName;
    return null;
  }
  return fromName;
}

export function objectPath(scope: string, accountId: string, fileId: string, versionId: string): string {
  return `${scope}/${accountId}/${fileId}/${versionId}`;
}

export function previewPath(assetPath: string, size: "thumbnail" | "medium"): string {
  return `${assetPath}/${size}.webp`;
}

export function scopeForAccount(scopeType: string): string {
  return scopeType === "platform" ? PLATFORM_SCOPE : scopeType;
}

export function assetBucket(): string {
  return ASSET_BUCKET;
}
