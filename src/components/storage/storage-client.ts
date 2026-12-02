"use client";

export type StorageFile = {
  id: string;
  name: string;
  description: string | null;
  category: string;
  status: string;
  favorite: boolean;
  folderId: string | null;
  accountId: string;
  accountName: string;
  accountRole: string;
  uploadedBy: string | null;
  createdAt: string;
  mime: string;
  sizeBytes: number;
  extension: string;
  version: number;
  hasThumbnail: boolean;
  previewUrl: string | null;
  links: number;
  visibility: string;
};

export type StorageUsage = {
  account: {
    id: string;
    role: string;
    name: string;
    quotaBytes: number | null;
    usedBytes: number;
    reservedBytes: number;
    maxFileBytes: number;
    suspended: boolean;
    unlimited: boolean;
    percent: number | null;
  };
  fileCount: number;
};

const ERRORS: Record<string, string> = {
  quota_exceeded: "This upload is over the storage allowance.",
  file_too_large: "That file is larger than the allowed size.",
  unsupported_type: "That file type is not allowed.",
  suspended: "Uploads are suspended for this account.",
  session_expired: "The upload session expired. Try again.",
  size_mismatch: "The uploaded file did not match the request.",
  forbidden: "You cannot use that file.",
  rate_limited: "Too many uploads just now. Wait a moment.",
  storage_unavailable: "Storage is not connected on this server yet.",
  not_found: "This record is not linked to a storage account yet.",
  circular_folder: "That folder move would loop.",
};

export function storageMessage(code: string): string {
  return ERRORS[code] ?? "Storage could not complete that action.";
}

export function storageHeaders(audience?: "portal"): HeadersInit {
  return audience === "portal" ? { "x-overdrive-storage-audience": "portal" } : {};
}

export async function storageFetch<T>(url: string, init: RequestInit = {}, audience?: "portal"): Promise<T> {
  const response = await fetch(url, {
    ...init,
    headers: {
      ...storageHeaders(audience),
      ...(init.body ? { "content-type": "application/json" } : {}),
      ...(init.headers ?? {}),
    },
  });
  const body = (await response.json().catch(() => ({}))) as T & { error?: string };
  if (!response.ok) throw new Error(storageMessage(body.error ?? "storage_error"));
  return body;
}

export function putSigned(url: string, file: File, onProgress: (ratio: number) => void) {
  return new Promise<void>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", url);
    xhr.setRequestHeader("x-upsert", "false");
    xhr.setRequestHeader("content-type", file.type || "application/octet-stream");
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable) onProgress(event.loaded / event.total);
    };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) resolve();
      else reject(new Error("The upload did not finish."));
    };
    xhr.onerror = () => reject(new Error("The upload did not finish."));
    xhr.send(file);
  });
}
