"use client";

import { useEffect, useState } from "react";
import { formatBytes } from "@/lib/storage-cloud/format";
import { storageFetch, type StorageFile } from "@/components/storage/storage-client";

type Preview =
  | { kind: "image" | "pdf"; url: string; name: string }
  | { kind: "text"; name: string; text: string }
  | { kind: "table"; name: string; rows: string[][] }
  | { kind: "sheets"; name: string; sheets: Array<{ name: string; rows: string[][] }> }
  | { kind: "icon"; name: string; mime?: string };

export default function StoragePreviewModal({
  file,
  audience,
  onClose,
}: {
  file: StorageFile;
  audience?: "portal";
  onClose: () => void;
}) {
  const [preview, setPreview] = useState<Preview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [zoom, setZoom] = useState(1);
  const [turn, setTurn] = useState(0);
  const [sheet, setSheet] = useState(0);

  useEffect(() => {
    let stop = false;
    storageFetch<Preview>(`/api/storage/files/${file.id}/preview`, { method: "POST" }, audience)
      .then((body) => {
        if (!stop) setPreview(body);
      })
      .catch((err: unknown) => {
        if (!stop) setError(err instanceof Error ? err.message : "Preview is unavailable.");
      });
    return () => {
      stop = true;
    };
  }, [audience, file.id]);

  async function download() {
    const body = await storageFetch<{ url: string | null }>(`/api/storage/files/${file.id}/download`, { method: "POST" }, audience);
    if (body.url) window.open(body.url, "_blank", "noopener,noreferrer");
  }

  const rows = preview?.kind === "sheets" ? preview.sheets[sheet]?.rows ?? [] : preview?.kind === "table" ? preview.rows : [];

  return (
    <div className="fixed inset-0 z-[80] flex items-center justify-center bg-zinc-950/50 p-4" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label={file.name}
        className="flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-zinc-200 bg-white text-zinc-900 shadow-xl"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-3 border-b border-zinc-200 px-4 py-3">
          <div className="min-w-0">
            <h2 className="truncate text-sm font-semibold">{file.name}</h2>
            <p className="text-xs text-zinc-500">{formatBytes(file.sizeBytes)} · {file.extension || file.category}</p>
          </div>
          <div className="flex items-center gap-2">
            <button type="button" className="btn-outline text-xs" onClick={() => void download()}>Download</button>
            <button type="button" className="btn-outline text-xs" onClick={onClose}>Close</button>
          </div>
        </div>
        <div className="min-h-0 flex-1 overflow-auto bg-zinc-50 p-4">
          {error ? <p className="text-sm text-rose-700">{error}</p> : null}
          {!preview && !error ? <p className="text-sm text-zinc-500">Loading preview…</p> : null}
          {preview?.kind === "image" && preview.url ? (
            <div className="space-y-3">
              <div className="flex gap-2">
                <button type="button" className="btn-outline text-xs" onClick={() => setZoom((value) => Math.min(3, value + 0.25))}>Zoom in</button>
                <button type="button" className="btn-outline text-xs" onClick={() => setZoom((value) => Math.max(0.5, value - 0.25))}>Zoom out</button>
                <button type="button" className="btn-outline text-xs" onClick={() => setTurn((value) => value + 90)}>Rotate</button>
              </div>
              {/* Private signed URLs must not go through the public image optimizer. */}
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={preview.url}
                alt={file.name}
                className="mx-auto max-w-full"
                style={{ transform: `scale(${zoom}) rotate(${turn}deg)`, transformOrigin: "center" }}
              />
            </div>
          ) : null}
          {preview?.kind === "pdf" && preview.url ? (
            <iframe title={file.name} src={preview.url} className="h-[70vh] w-full rounded-lg border border-zinc-200 bg-white" />
          ) : null}
          {preview?.kind === "text" ? (
            <pre className="whitespace-pre-wrap break-words text-sm">{preview.text}</pre>
          ) : null}
          {preview?.kind === "sheets" ? (
            <div className="mb-3 flex flex-wrap gap-2">
              {preview.sheets.map((item, index) => (
                <button key={item.name} type="button" className={index === sheet ? "btn text-xs" : "btn-outline text-xs"} onClick={() => setSheet(index)}>
                  {item.name}
                </button>
              ))}
            </div>
          ) : null}
          {preview?.kind === "table" || preview?.kind === "sheets" ? (
            <div className="overflow-auto">
              <table className="min-w-full border-collapse text-left text-xs">
                <tbody>
                  {rows.map((row, index) => (
                    <tr key={index} className="border-b border-zinc-200">
                      <th className="px-2 py-1 text-zinc-400">{index + 1}</th>
                      {row.map((cell, cellIndex) => (
                        <td key={cellIndex} className="px-2 py-1">{cell}</td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}
          {preview?.kind === "icon" ? (
            <p className="text-sm text-zinc-600">No inline preview for this file. Download the original.</p>
          ) : null}
        </div>
      </div>
    </div>
  );
}
