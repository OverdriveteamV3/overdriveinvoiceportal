"use client";

import { useEffect } from "react";
import { runAppInitSync } from "@/lib/storage/dbClient";

const OVERLAY_SHELLS = [
  "[data-nextjs-dialog-overlay]",
  "[data-nextjs-dialog-backdrop]",
  "[data-nextjs-dialog-root]",
  "[data-nextjs-dialog]",
  "[data-next-badge]",
].join(",");

function dismissCursorPickerFalseAlarm() {
  const portal = document.querySelector("nextjs-portal");
  if (!(portal instanceof HTMLElement)) return;
  const root = portal.shadowRoot;
  if (!root) return;

  const removed = [
    ...root.querySelectorAll("[data-nextjs-container-errors-pseudo-html--diff='remove']"),
  ];
  if (removed.length === 0) return;
  const falseAlarm = removed.every((node) => /data-cursor-/.test(node.textContent ?? ""));
  const shells = root.querySelectorAll(OVERLAY_SHELLS);

  if (!falseAlarm) {
    for (const node of shells) {
      if (node instanceof HTMLElement) {
        node.style.removeProperty("display");
        node.style.removeProperty("pointer-events");
      }
    }
    return;
  }

  for (const node of shells) {
    if (node instanceof HTMLElement) {
      node.style.setProperty("display", "none", "important");
      node.style.setProperty("pointer-events", "none", "important");
    }
  }
  document.body.style.overflow = "";
  document.body.style.paddingRight = "";
  document.documentElement.style.overflow = "";
}

export function AppInitSync() {
  useEffect(() => {
    runAppInitSync().catch(() => {});
  }, []);

  useEffect(() => {
    if (process.env.NODE_ENV === "production") return;
    const restore = (window as Window & { __odRestoreCursorAttrs?: () => void }).__odRestoreCursorAttrs;
    restore?.();
    const watchedShadows = new WeakSet<ShadowRoot>();
    const shadowObservers: MutationObserver[] = [];
    const watchPortals = () => {
      for (const portal of document.querySelectorAll("nextjs-portal")) {
        if (!(portal instanceof HTMLElement) || !portal.shadowRoot || watchedShadows.has(portal.shadowRoot)) continue;
        watchedShadows.add(portal.shadowRoot);
        const shadowObserver = new MutationObserver(dismissCursorPickerFalseAlarm);
        shadowObserver.observe(portal.shadowRoot, { childList: true, subtree: true });
        shadowObservers.push(shadowObserver);
      }
      dismissCursorPickerFalseAlarm();
    };
    watchPortals();
    const timer = window.setInterval(watchPortals, 200);
    const observer = new MutationObserver(watchPortals);
    observer.observe(document.documentElement, { childList: true, subtree: true });
    return () => {
      window.clearInterval(timer);
      observer.disconnect();
      for (const shadowObserver of shadowObservers) shadowObserver.disconnect();
    };
  }, []);

  return null;
}
