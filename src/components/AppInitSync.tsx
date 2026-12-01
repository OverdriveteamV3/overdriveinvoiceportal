"use client";

import { useEffect } from "react";
import { runAppInitSync } from "@/lib/storage/dbClient";

function dismissCursorPickerFalseAlarm() {
  const portal = document.querySelector("nextjs-portal");
  if (!(portal instanceof HTMLElement)) return;
  const root = portal.shadowRoot;
  if (!root) return;

  const shells = root.querySelectorAll(
    "[data-nextjs-dialog-overlay], [data-nextjs-dialog-backdrop], [data-nextjs-dialog], [data-next-badge]",
  );
  const diff = root.querySelector("[data-nextjs-container-errors-pseudo-html--diff]");
  const removed = (diff?.textContent ?? "")
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.startsWith("-"));
  const falseAlarm =
    removed.length > 0 && removed.every((line) => line.includes("data-cursor-ref"));

  if (!falseAlarm) {
    for (const node of shells) {
      if (node instanceof HTMLElement) node.style.removeProperty("display");
    }
    return;
  }

  for (const node of shells) {
    if (node instanceof HTMLElement) node.style.setProperty("display", "none", "important");
  }
}

export function AppInitSync() {
  useEffect(() => {
    runAppInitSync().catch(() => {});
  }, []);

  useEffect(() => {
    if (process.env.NODE_ENV === "production") return;
    dismissCursorPickerFalseAlarm();
    const timer = window.setInterval(dismissCursorPickerFalseAlarm, 400);
    return () => window.clearInterval(timer);
  }, []);

  return null;
}
