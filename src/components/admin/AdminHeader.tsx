"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import AdminIcon from "@/components/admin/AdminIcons";
import {
  AdminSidebarNav,
  type AdminSidebarProps,
} from "@/components/admin/AdminSidebar";

type AdminHeaderProps = {
  sidebar?: AdminSidebarProps;
};

export default function AdminHeader({
  sidebar,
}: AdminHeaderProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [mounted, setMounted] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const sheetRef = useRef<HTMLDivElement>(null);

  const router = useRouter();
  const userRef = useRef<HTMLDivElement>(null);
  const [userOpen, setUserOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [face, setFace] = useState<{ name: string; email: string } | null>(null);

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    if (!userOpen) return;
    const onPointerDown = (event: MouseEvent) => {
      if (!userRef.current?.contains(event.target as Node)) setUserOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setUserOpen(false);
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [userOpen]);

  const handleSignOut = async () => {
    setSigningOut(true);
    try {
      await fetch("/api/admin/auth/logout", { method: "POST" });
      router.replace("/admin/sign-in");
      router.refresh();
    } finally {
      setSigningOut(false);
    }
  };

  useEffect(() => {
    let stop = false;
    fetch("/api/admin/account", { cache: "no-store" })
      .then((response) => (response.ok ? response.json() : null))
      .then(
        (
          body: {
            settings?: { displayName?: string; username?: string; email?: string };
          } | null
        ) => {
          if (stop || !body?.settings) return;
          const username = body.settings.username?.trim() || "";
          const name = body.settings.displayName?.trim() || username;
          if (!name) return;
          setFace({ name, email: body.settings.email?.trim() || "" });
        }
      )
      .catch(() => undefined);
    return () => {
      stop = true;
    };
  }, []);

  useEffect(() => {
    if (!menuOpen) return;

    const handlePointerDown = (event: MouseEvent) => {
      const target = event.target as Node;
      if (
        menuRef.current?.contains(target) ||
        sheetRef.current?.contains(target)
      ) {
        return;
      }
      setMenuOpen(false);
    };

    const handleEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setMenuOpen(false);
      }
    };

    document.addEventListener("mousedown", handlePointerDown);
    document.addEventListener("keydown", handleEscape);
    document.body.style.overflow = "hidden";

    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      document.removeEventListener("keydown", handleEscape);
      document.body.style.overflow = "";
    };
  }, [menuOpen]);

  const closeMenu = () => setMenuOpen(false);

  const mobileSheet =
    menuOpen && mounted
      ? createPortal(
          <div
            ref={sheetRef}
            className="admin-header-mobile-sheet"
            role="dialog"
            aria-label="Navigation"
          >
            <div className="admin-header-mobile-sheet-body">
              <div className="admin-sidebar-card admin-header-mobile-nav-card">
                {sidebar ? (
                  <AdminSidebarNav
                    {...sidebar}
                    embedded
                    onNavigate={closeMenu}
                  />
                ) : null}
              </div>
            </div>
          </div>,
          document.body
        )
      : null;

  return (
    <header className="admin-header">
      <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-6 py-4">
        <div className="admin-header-brand hidden lg:block">
          <div className="admin-header-title">
            <img
              src="/overdrive-logo.webp"
              alt="Over Drive"
              className="admin-header-logo"
            />
          </div>
        </div>

        <div className="flex min-w-0 flex-1 items-center justify-between gap-3 lg:flex-none lg:justify-end">
          <div className="admin-header-brand min-w-0 lg:hidden">
            <div className="admin-header-title">
              <img
                src="/overdrive-logo.webp"
                alt=""
                className="admin-header-logo"
              />
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-3">
            {face ? (
              <div ref={userRef} className="relative">
                <button
                  type="button"
                  className="admin-header-user"
                  aria-expanded={userOpen}
                  aria-haspopup="menu"
                  aria-label={`Account menu for ${face.name}`}
                  onClick={() => setUserOpen((open) => !open)}
                >
                  <span className="admin-header-user-avatar">
                    <AdminIcon name="clients" size={16} />
                  </span>
                  <AdminIcon
                    name="chevron-down"
                    size={14}
                    className={`text-zinc-500 transition-transform ${userOpen ? "rotate-180" : ""}`}
                  />
                </button>
                {userOpen ? (
                  <div className="admin-header-dropdown min-w-[14rem]" role="menu">
                    <div className="border-b border-zinc-100 px-3 py-2.5">
                      <p className="truncate text-sm font-semibold text-zinc-900">{face.name}</p>
                      {face.email ? (
                        <p className="truncate text-xs text-zinc-500">{face.email}</p>
                      ) : null}
                    </div>
                    <button
                      type="button"
                      role="menuitem"
                      className="admin-header-dropdown-link w-full text-left disabled:opacity-50"
                      disabled={signingOut}
                      onClick={() => void handleSignOut()}
                    >
                      {signingOut ? "Signing out…" : "Sign out"}
                    </button>
                  </div>
                ) : null}
              </div>
            ) : null}
            <div ref={menuRef} className="lg:hidden">
              <button
                type="button"
                className="admin-header-menu-button"
                aria-expanded={menuOpen}
                aria-haspopup="dialog"
                aria-label="Open navigation menu"
                onClick={() => setMenuOpen((open) => !open)}
              >
                <AdminIcon name="menu" size={16} />
                <span>Menu</span>
                <AdminIcon
                  name="chevron-down"
                  size={14}
                  className={`transition-transform ${menuOpen ? "rotate-180" : ""}`}
                />
              </button>
            </div>
          </div>
        </div>
      </div>

      {mobileSheet}
    </header>
  );
}
