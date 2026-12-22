"use client";

import { useEffect, useState } from "react";
import StoragePreviewModal from "@/components/storage/StoragePreviewModal";
import { externalReferenceHref } from "@/lib/client-form";
import { storageFetch, type StorageFile } from "@/components/storage/storage-client";

export default function QuoteDetailValue({ label, value }: { label: string; value: string }) {
  const [files, setFiles] = useState<Array<StorageFile | null> | null>(null);
  const [preview, setPreview] = useState<StorageFile | null>(null);
  const names = label === "Uploaded files" && value !== "—" ? value.split("\n").map((name) => name.trim()).filter(Boolean) : [];

  useEffect(() => {
    if (names.length === 0) return;
    let stop = false;
    void Promise.all(
      names.map(async (name) => {
        const body = await storageFetch<{ files: StorageFile[] }>(
          `/api/storage/files?q=${encodeURIComponent(name)}&limit=20`
        );
        return (
          body.files
            .filter((file) => file.name.toLowerCase() === name.toLowerCase())
            .sort((left, right) => right.createdAt.localeCompare(left.createdAt))[0] ?? null
        );
      })
    )
      .then((found) => {
        if (!stop) setFiles(found);
      })
      .catch(() => {
        if (!stop) setFiles(names.map(() => null));
      });
    return () => {
      stop = true;
    };
  }, [label, value]);

  if (label === "Website references" && value !== "—") {
    const links = value.split("\n").map((item) => item.trim()).filter(Boolean);
    return (
      <span className="grid gap-1">
        {links.map((link) => {
          const href = externalReferenceHref(link);
          return href ? (
            <a key={link} href={href} target="_blank" rel="noreferrer" className="text-[#0780f7] underline">
              {link}
            </a>
          ) : (
            <span key={link}>{link}</span>
          );
        })}
      </span>
    );
  }

  if (names.length > 0) {
    return (
      <>
        <span className="flex flex-wrap gap-3">
          {names.map((name, index) => {
            const file = files?.[index] ?? null;
            const extension = name.includes(".") ? name.split(".").pop() : "File";
            const tile = (
              <>
                {file?.previewUrl ? (
                  // Private signed URLs must not go through the public image optimizer.
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={file.previewUrl} alt="" className="h-20 w-full object-cover" />
                ) : (
                  <span className="grid h-20 place-items-center bg-zinc-50 text-[10px] font-semibold uppercase tracking-wide text-zinc-400">
                    {files ? extension : "…"}
                  </span>
                )}
                <span className="truncate px-2 py-1 text-xs text-zinc-700">{name}</span>
              </>
            );
            return file ? (
              <button
                key={`${name}-${file.id}`}
                type="button"
                className="w-28 overflow-hidden rounded-lg border border-zinc-200 bg-white text-left"
                onClick={() => setPreview(file)}
              >
                {tile}
              </button>
            ) : (
              <span key={name} className="w-28 overflow-hidden rounded-lg border border-zinc-200 bg-white">
                {tile}
              </span>
            );
          })}
        </span>
        {preview ? <StoragePreviewModal file={preview} onClose={() => setPreview(null)} /> : null}
      </>
    );
  }

  return <span className="whitespace-pre-wrap">{value}</span>;
}
