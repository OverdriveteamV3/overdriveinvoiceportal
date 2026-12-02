import { GB, KB, MB } from "@/lib/storage-cloud/constants";

export function formatBytes(bytes: number): string {
  const value = Math.max(0, Math.round(bytes));
  if (value >= GB) return `${trim(value / GB)} GB`;
  if (value >= MB) return `${trim(value / MB)} MB`;
  if (value >= KB) return `${trim(value / KB)} KB`;
  return `${value} B`;
}

function trim(value: number): string {
  const fixed = value >= 100 ? value.toFixed(0) : value.toFixed(1);
  return fixed.replace(/\.0$/, "");
}
