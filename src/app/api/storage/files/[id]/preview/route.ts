import { NextResponse } from "next/server";
import { escapePreviewCell } from "@/lib/storage-cloud/magic";
import { PREVIEW_COL_LIMIT, PREVIEW_ROW_LIMIT } from "@/lib/storage-cloud/constants";
import { requireActor, storageError } from "@/lib/storage-cloud/http";
import { signedDownload } from "@/lib/storage-cloud/server";

function parseCsv(text: string) {
  const rows: string[][] = [];
  let cell = "";
  let row: string[] = [];
  let quoted = false;
  for (let i = 0; i < text.length && rows.length < PREVIEW_ROW_LIMIT; i += 1) {
    const char = text[i];
    if (quoted) {
      if (char === '"') quoted = false;
      else cell += char;
      continue;
    }
    if (char === '"') quoted = true;
    else if (char === ",") {
      row.push(escapePreviewCell(cell));
      cell = "";
    } else if (char === "\n") {
      row.push(escapePreviewCell(cell));
      rows.push(row.slice(0, PREVIEW_COL_LIMIT));
      row = [];
      cell = "";
    } else if (char !== "\r") cell += char;
  }
  if (rows.length < PREVIEW_ROW_LIMIT && (cell || row.length)) {
    row.push(escapePreviewCell(cell));
    rows.push(row.slice(0, PREVIEW_COL_LIMIT));
  }
  return rows;
}

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { actor, response } = await requireActor(request);
  if (!actor) return response;
  try {
    const { id } = await params;
    const signed = await signedDownload(actor, id, false);
    if (!signed.url) return NextResponse.json({ kind: "icon", mime: signed.mime, name: signed.name });
    if (signed.mime === "text/csv" || signed.mime === "text/plain") {
      const file = await fetch(signed.url);
      const text = (await file.text()).slice(0, 400_000);
      if (signed.mime === "text/plain") {
        return NextResponse.json({ kind: "text", name: signed.name, text: escapePreviewCell(text) });
      }
      return NextResponse.json({ kind: "table", name: signed.name, rows: parseCsv(text) });
    }
    if (
      signed.mime === "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" ||
      signed.mime === "application/vnd.ms-excel"
    ) {
      const bytes = Buffer.from(await (await fetch(signed.url)).arrayBuffer());
      const xlsx = await import("xlsx");
      const book = xlsx.read(bytes, { type: "buffer", sheetRows: PREVIEW_ROW_LIMIT, cellFormula: false });
      const sheets = book.SheetNames.slice(0, 8).map((name) => {
        const grid = xlsx.utils.sheet_to_json<(string | number | boolean | null)[]>(book.Sheets[name], {
          header: 1,
          raw: false,
          blankrows: false,
        });
        return {
          name,
          rows: grid.slice(0, PREVIEW_ROW_LIMIT).map((line) =>
            line.slice(0, PREVIEW_COL_LIMIT).map((value) => escapePreviewCell(String(value ?? "")))
          ),
        };
      });
      return NextResponse.json({ kind: "sheets", name: signed.name, sheets });
    }
    if (signed.mime === "image/heic" || signed.mime === "image/heif") {
      try {
        const bytes = Buffer.from(await (await fetch(signed.url)).arrayBuffer());
        const sharp = (await import("sharp")).default;
        const webp = await sharp(bytes, { limitInputPixels: 40_000_000 })
          .rotate()
          .resize(1600, 1600, { fit: "inside", withoutEnlargement: true })
          .webp({ quality: 80 })
          .toBuffer();
        return NextResponse.json({
          kind: "image",
          url: `data:image/webp;base64,${webp.toString("base64")}`,
          mime: "image/webp",
          name: signed.name,
        });
      } catch {
        return NextResponse.json({ kind: "icon", mime: signed.mime, name: signed.name });
      }
    }
    if (signed.mime.startsWith("image/") || signed.mime === "application/pdf") {
      return NextResponse.json({ kind: signed.mime === "application/pdf" ? "pdf" : "image", url: signed.url, mime: signed.mime, name: signed.name });
    }
    return NextResponse.json({ kind: "icon", mime: signed.mime, name: signed.name });
  } catch (error) {
    return storageError(error);
  }
}
