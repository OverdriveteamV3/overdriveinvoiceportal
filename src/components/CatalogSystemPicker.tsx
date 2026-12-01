"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { formatMoney } from "@/lib/drafts";
import type { CatalogSystem } from "@/lib/catalog-systems";

type CatalogSystemPickerProps = {
  items: CatalogSystem[];
  onSelect: (item: CatalogSystem) => void;
  disabled?: boolean;
  loading?: boolean;
};

type MenuPosition = {
  top: number;
  left: number;
  minWidth: number;
};

function computeMenuPosition(button: HTMLButtonElement): MenuPosition {
  const rect = button.getBoundingClientRect();
  const minWidth = Math.max(rect.width, 220);
  const maxMenuHeight = 208;
  const gap = 4;
  const spaceBelow = window.innerHeight - rect.bottom;
  const openUp = spaceBelow < maxMenuHeight && rect.top > maxMenuHeight;

  return {
    top: openUp ? rect.top - maxMenuHeight - gap : rect.bottom + gap,
    left: Math.max(8, rect.right - minWidth),
    minWidth,
  };
}

export default function CatalogSystemPicker({
  items,
  onSelect,
  disabled = false,
  loading = false,
}: CatalogSystemPickerProps) {
  const [open, setOpen] = useState(false);
  const [menuPosition, setMenuPosition] = useState<MenuPosition | null>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLUListElement>(null);

  useLayoutEffect(() => {
    if (!open || !buttonRef.current) {
      setMenuPosition(null);
      return;
    }

    const updatePosition = () => {
      if (!buttonRef.current) return;
      setMenuPosition(computeMenuPosition(buttonRef.current));
    };

    updatePosition();
    window.addEventListener("scroll", updatePosition, true);
    window.addEventListener("resize", updatePosition);
    return () => {
      window.removeEventListener("scroll", updatePosition, true);
      window.removeEventListener("resize", updatePosition);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;

    const handlePointerDown = (event: MouseEvent) => {
      const target = event.target as Node;
      if (!wrapRef.current?.contains(target) && !menuRef.current?.contains(target)) {
        setOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };

    window.addEventListener("mousedown", handlePointerDown);
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("mousedown", handlePointerDown);
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [open]);

  const title = loading ? "Loading catalog…" : "Pick a system or application";

  const menu =
    open && menuPosition ? (
      <ul
        ref={menuRef}
        role="listbox"
        aria-label="Pick system or application from catalog"
        className="catalog-picker-menu catalog-picker-menu-floating"
        style={{
          top: menuPosition.top,
          left: menuPosition.left,
          minWidth: menuPosition.minWidth,
        }}
      >
        <li className="catalog-picker-menu-heading" aria-hidden>
          Systems | Applications
        </li>
        {items.length === 0 ? (
          <li className="px-3 py-2 text-sm text-zinc-500">No saved systems yet.</li>
        ) : (
          items.map((item) => (
            <li key={item.id} role="option">
              <button
                type="button"
                className="catalog-picker-menu-option"
                onClick={() => {
                  onSelect(item);
                  setOpen(false);
                }}
              >
                {item.title} — {formatMoney(item.rate)}/hr
              </button>
            </li>
          ))
        )}
      </ul>
    ) : null;

  return (
    <div ref={wrapRef} className="catalog-picker-wrap no-print" title={title}>
      <button
        ref={buttonRef}
        type="button"
        className="catalog-picker-square"
        onClick={() => setOpen((value) => !value)}
        disabled={disabled || loading}
        aria-label="Pick system or application from catalog"
        aria-expanded={open}
        aria-haspopup="listbox"
      />
      {typeof document !== "undefined" && menu ? createPortal(menu, document.body) : null}
    </div>
  );
}
