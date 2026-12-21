export type MagicResult = { ok: true } | { ok: false; reason: string };

function plainText(bytes: Uint8Array): boolean {
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) return utf16Text(bytes, true);
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) return utf16Text(bytes, false);
  let start = 0;
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) start = 3;
  const sample = bytes.slice(start, Math.min(bytes.length, 8000));
  return !sample.includes(0);
}

function utf16Text(bytes: Uint8Array, little: boolean): boolean {
  const sample = bytes.slice(0, Math.min(bytes.length, 8000));
  const text = new TextDecoder(little ? "utf-16le" : "utf-16be", { fatal: false }).decode(sample);
  return ![...text].some((char) => {
    const code = char.charCodeAt(0);
    return code < 32 && code !== 9 && code !== 10 && code !== 13;
  });
}

function startsWith(bytes: Uint8Array, signature: number[]): boolean {
  if (bytes.length < signature.length) return false;
  return signature.every((value, index) => bytes[index] === value);
}

function ascii(bytes: Uint8Array, length: number): string {
  return new TextDecoder().decode(bytes.slice(0, length));
}

export function svgIsUnsafe(text: string): boolean {
  const sample = text.slice(0, 200_000).toLowerCase();
  return /<script|foreignobject|\son[a-z]+\s*=|javascript:|data:text\/html/.test(sample);
}

export function checkMagic(mime: string, bytes: Uint8Array, svgText?: string): MagicResult {
  if (mime === "image/jpeg") {
    return startsWith(bytes, [0xff, 0xd8, 0xff]) ? { ok: true } : { ok: false, reason: "not a jpeg" };
  }
  if (mime === "image/png") {
    return startsWith(bytes, [0x89, 0x50, 0x4e, 0x47]) ? { ok: true } : { ok: false, reason: "not a png" };
  }
  if (mime === "image/gif") {
    const head = ascii(bytes, 6);
    return head === "GIF87a" || head === "GIF89a" ? { ok: true } : { ok: false, reason: "not a gif" };
  }
  if (mime === "image/heic" || mime === "image/heif") {
    return bytes.length >= 12 && ascii(bytes.slice(4, 8), 4) === "ftyp"
      ? { ok: true }
      : { ok: false, reason: "not a heic" };
  }
  if (mime === "image/webp") {
    const riff = ascii(bytes, 4) === "RIFF";
    const webp = bytes.length >= 12 && ascii(bytes.slice(8, 12), 4) === "WEBP";
    return riff && webp ? { ok: true } : { ok: false, reason: "not a webp" };
  }
  if (mime === "application/pdf") {
    return ascii(bytes, 5) === "%PDF-" ? { ok: true } : { ok: false, reason: "not a pdf" };
  }
  if (
    mime === "application/vnd.openxmlformats-officedocument.wordprocessingml.document" ||
    mime === "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
  ) {
    return startsWith(bytes, [0x50, 0x4b, 0x03, 0x04])
      ? { ok: true }
      : { ok: false, reason: "not an office file" };
  }
  if (mime === "application/msword" || mime === "application/vnd.ms-excel") {
    return startsWith(bytes, [0xd0, 0xcf, 0x11, 0xe0])
      ? { ok: true }
      : { ok: false, reason: "not an office file" };
  }
  if (mime === "image/svg+xml") {
    const text = svgText ?? ascii(bytes, Math.min(bytes.length, 4000));
    const trimmed = text.trimStart().toLowerCase();
    if (!trimmed.startsWith("<svg") && !trimmed.startsWith("<?xml")) {
      return { ok: false, reason: "not an svg" };
    }
    if (svgIsUnsafe(text)) return { ok: false, reason: "unsafe svg" };
    return { ok: true };
  }
  if (mime === "application/rtf") {
    const head = ascii(bytes, Math.min(bytes.length, 64)).trimStart().toLowerCase();
    return head.startsWith("{\\rtf") ? { ok: true } : { ok: false, reason: "not an rtf" };
  }
  if (mime === "text/plain" || mime === "text/csv") {
    return plainText(bytes) ? { ok: true } : { ok: false, reason: "not plain text" };
  }
  if (mime === "image/x-icon" || mime === "image/vnd.microsoft.icon") {
    return startsWith(bytes, [0x00, 0x00, 0x01, 0x00]) ? { ok: true } : { ok: false, reason: "not an icon" };
  }
  return { ok: true };
}

export function escapePreviewCell(value: string): string {
  const text = value.replace(/\u0000/g, "");
  if (/^[=+\-@]/.test(text)) return `'${text}`;
  return text;
}
