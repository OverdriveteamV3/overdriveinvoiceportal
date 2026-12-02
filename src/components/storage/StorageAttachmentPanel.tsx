"use client";

import { useEffect, useState } from "react";
import { formatBytes } from "@/lib/storage-cloud/format";
import StoragePreviewModal from "@/components/storage/StoragePreviewModal";
import { putSigned, storageFetch, type StorageFile } from "@/components/storage/storage-client";

export default function StorageAttachmentPanel({
  entityType,
  entityId,
  title = "Files",
}: {
  entityType: "lead" | "customer";
  entityId: string;
  title?: string;
}) {
  const [files, setFiles] = useState<StorageFile[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [preview, setPreview] = useState<StorageFile | null>(null);

  async function load() {
    const params = new URLSearchParams({ entityType, entityId });
    const body = await storageFetch<{ files: StorageFile[] }>(`/api/storage/files?${params.toString()}`);
    setFiles(body.files);
  }

  useEffect(() => {
    let stop = false;
    const params = new URLSearchParams({ entityType, entityId });
    void storageFetch<{ files: StorageFile[] }>(`/api/storage/files?${params.toString()}`)
      .then((body) => {
        if (!stop) setFiles(body.files);
      })
      .catch((err: unknown) => {
        if (!stop) setError(err instanceof Error ? err.message : "Could not load files.");
      });
    return () => {
      stop = true;
    };
  }, [entityId, entityType]);

  async function upload(list: File[]) {
    setError(null);
    for (const file of list) {
      try {
        const session = await storageFetch<
          | { alreadyDone: true }
          | { alreadyDone: false; sessionId: string; signedUrl: string }
        >("/api/storage/upload/init", {
          method: "POST",
          body: JSON.stringify({
            filename: file.name,
            size: file.size,
            mime: file.type,
            entityType,
            entityId,
            visibility: "internal",
            idempotencyKey: crypto.randomUUID(),
          }),
        });
        if (!session.alreadyDone) {
          await putSigned(session.signedUrl, file, () => undefined);
          await storageFetch("/api/storage/upload/finalize", {
            method: "POST",
            body: JSON.stringify({ sessionId: session.sessionId }),
          });
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : "Upload failed.");
      }
    }
    await load();
  }

  return (
    <section className="border-t border-zinc-200 px-6 py-4">
      <div className="mb-2 flex items-center justify-between">
        <h3 className="text-xs font-semibold uppercase tracking-wide text-zinc-500">
          {title} ({files.length})
        </h3>
        <label className="cursor-pointer text-xs font-medium text-zinc-700">
          Browse
          <input
            type="file"
            multiple
            className="sr-only"
            onChange={(event) => {
              const picked = Array.from(event.target.files ?? []);
              event.target.value = "";
              if (picked.length) void upload(picked);
            }}
          />
        </label>
      </div>
      <div
        className="rounded-lg border border-dashed border-zinc-300 px-3 py-4 text-center text-xs text-zinc-500"
        onDragOver={(event) => event.preventDefault()}
        onDrop={(event) => {
          event.preventDefault();
          const picked = Array.from(event.dataTransfer.files ?? []);
          if (picked.length) void upload(picked);
        }}
      >
        Drop files for this record
      </div>
      {error ? <p className="mt-2 text-xs text-rose-700">{error}</p> : null}
      <ul className="mt-3 space-y-2">
        {files.map((file) => (
          <li key={file.id} className="flex items-center justify-between gap-2 text-sm">
            <button type="button" className="min-w-0 truncate text-left" onClick={() => setPreview(file)}>
              {file.name}
              <span className="ml-2 text-xs text-zinc-400">{formatBytes(file.sizeBytes)} · {file.visibility === "customer_visible" ? "Customer" : "Internal"}</span>
            </button>
            <button
              type="button"
              className="text-xs text-zinc-500"
              onClick={() => {
                void storageFetch<{ url: string | null }>(`/api/storage/files/${file.id}/download`, { method: "POST" }).then((body) => {
                  if (body.url) window.open(body.url, "_blank", "noopener,noreferrer");
                });
              }}
            >
              Download
            </button>
          </li>
        ))}
      </ul>
      {preview ? <StoragePreviewModal file={preview} onClose={() => setPreview(null)} /> : null}
    </section>
  );
}
