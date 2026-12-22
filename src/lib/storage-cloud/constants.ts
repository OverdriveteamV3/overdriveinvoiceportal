export const BYTE = 1;
export const KB = 1_000;
export const MB = 1_000_000;
export const GB = 1_000_000_000;

export const ASSET_BUCKET = "overdrive-assets";
export const PREVIEW_BUCKET = "overdrive-previews";
export const PLATFORM_SCOPE = "platform";
export const SIGNED_URL_SECONDS = 60 * 10;
export const UPLOAD_URL_SECONDS = 60 * 60 * 2;
export const VERSION_KEEP = 5;
export const TRASH_DAYS = 30;
export const PREVIEW_ROW_LIMIT = 200;
export const PREVIEW_COL_LIMIT = 30;
export const UPLOAD_RATE_LIMIT = 30;

export const DEFAULT_FOLDERS = ["Files", "Documents", "Images"] as const;

export const STORAGE_ROLES = ["lead", "customer", "agent", "admin", "tech", "master"] as const;
export type StorageRole = (typeof STORAGE_ROLES)[number];

export const FILE_CATEGORIES = ["image", "document", "spreadsheet", "branding", "other"] as const;
export type FileCategory = (typeof FILE_CATEGORIES)[number];

export const FILE_STATUSES = [
  "pending",
  "processing",
  "ready",
  "quarantined",
  "failed",
  "trashed",
  "purging",
  "deleted",
] as const;
export type FileStatus = (typeof FILE_STATUSES)[number];

export const LINK_VISIBILITY = ["internal", "customer_visible", "restricted"] as const;
export type LinkVisibility = (typeof LINK_VISIBILITY)[number];

export const ENTITY_TYPES = ["lead", "customer", "project", "invoice", "user"] as const;
export type StorageEntityType = (typeof ENTITY_TYPES)[number];

const BASE_MIME = [
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/gif",
  "image/heic",
  "image/heif",
  "image/svg+xml",
  "image/x-icon",
  "image/vnd.microsoft.icon",
  "application/pdf",
  "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "text/plain",
  "application/rtf",
  "text/csv",
  "application/vnd.ms-excel",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
] as const;

export const OPTIONAL_MIME = [
  "image/vnd.adobe.photoshop",
  "application/postscript",
  "application/illustrator",
] as const;

export const BLOCKED_EXTENSIONS = new Set([
  "exe",
  "dmg",
  "apk",
  "bat",
  "sh",
  "js",
  "html",
  "htm",
  "zip",
  "rar",
  "mp4",
  "mov",
]);

export const EXTENSION_MIME: Record<string, string> = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  gif: "image/gif",
  heic: "image/heic",
  heif: "image/heif",
  svg: "image/svg+xml",
  ico: "image/x-icon",
  pdf: "application/pdf",
  doc: "application/msword",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  txt: "text/plain",
  text: "text/plain",
  log: "text/plain",
  md: "text/plain",
  markdown: "text/plain",
  utf8: "text/plain",
  rtf: "application/rtf",
  csv: "text/csv",
  xls: "application/vnd.ms-excel",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  psd: "image/vnd.adobe.photoshop",
  ai: "application/illustrator",
  eps: "application/postscript",
};

export const ROLE_DEFAULTS: Record<
  StorageRole,
  { quotaBytes: number | null; maxFileBytes: number; mime: string[] }
> = {
  lead: { quotaBytes: 50 * MB, maxFileBytes: 10 * MB, mime: [...BASE_MIME] },
  customer: { quotaBytes: 250 * MB, maxFileBytes: 25 * MB, mime: [...BASE_MIME] },
  agent: { quotaBytes: 500 * MB, maxFileBytes: 25 * MB, mime: [...BASE_MIME] },
  admin: { quotaBytes: 1 * GB, maxFileBytes: 50 * MB, mime: [...BASE_MIME] },
  tech: { quotaBytes: 1 * GB, maxFileBytes: 50 * MB, mime: [...BASE_MIME] },
  master: { quotaBytes: null, maxFileBytes: 50 * MB, mime: [...BASE_MIME] },
};

export function categoryForMime(mime: string): FileCategory {
  if (mime === "image/svg+xml" || mime === "image/x-icon" || mime === "image/vnd.microsoft.icon") {
    return "branding";
  }
  if (mime.startsWith("image/")) return "image";
  if (
    mime === "application/pdf" ||
    mime === "application/msword" ||
    mime === "application/vnd.openxmlformats-officedocument.wordprocessingml.document" ||
    mime === "text/plain" ||
    mime === "application/rtf"
  ) {
    return "document";
  }
  if (
    mime === "text/csv" ||
    mime === "application/vnd.ms-excel" ||
    mime === "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
  ) {
    return "spreadsheet";
  }
  return "other";
}
