"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { DATA_BINS, type BinSummary, type DataBinId } from "@/lib/storage/dataBins";
import {
  ADMIN_NAV_GROUPS,
  CRM_NAV,
  type AdminView,
  type CrmView,
} from "@/components/admin/admin-nav";
import AdminIcon from "@/components/admin/AdminIcons";
import AdminSidebarSignOut from "@/components/admin/AdminSidebarSignOut";
import type { AdminIconName } from "@/lib/admin-icons";

const WORKSPACE_ICONS: Record<CrmView, AdminIconName> = {
  pipeline: "quotes",
  projects: "folder-open",
  wallet: "credit-card",
  tasks: "clock",
  messages: "mail",
};

export type AdminSidebarProps = {
  bins: BinSummary[];
  activeView: AdminView;
  onSelectHome: () => void;
  onSelectBin: (binId: DataBinId) => void;
  onSelectIntegrations: () => void;
  onSelectCrm?: (view: CrmView) => void;
  onSelectTeam?: () => void;
  onSelectSites?: () => void;
  onSelectLiveProjects?: () => void;
  onSelectStorage?: () => void;
  onNavigate?: () => void;
  embedded?: boolean;
};

function countForBin(bins: BinSummary[], binId: DataBinId): number {
  return bins.find((bin) => bin.binId === binId)?.count ?? 0;
}

function NavItem({
  active,
  label,
  description,
  icon,
  count,
  onClick,
}: {
  active: boolean;
  label: string;
  description: string;
  icon: AdminIconName;
  count?: number;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`admin-nav-item ${active ? "admin-nav-item-active" : ""}`}
    >
      <span className="admin-nav-icon" aria-hidden>
        <AdminIcon name={icon} size={16} />
      </span>
      <span className="min-w-0 flex-1 truncate text-left text-[13px] font-semibold leading-none text-zinc-800">
        {label}
      </span>
      <span className="sr-only">{description}</span>
      {count !== undefined && (
        <span className={`admin-nav-badge ${active ? "admin-nav-badge-active" : ""}`}>
          {count}
        </span>
      )}
    </button>
  );
}

export function AdminSidebarNav({
  bins,
  activeView,
  onSelectHome,
  onSelectBin,
  onSelectIntegrations,
  onSelectCrm,
  onSelectTeam,
  onSelectSites,
  onSelectLiveProjects,
  onSelectStorage,
  onNavigate,
  embedded = false,
}: AdminSidebarProps) {
  const pathname = usePathname();
  const settingsActive = pathname === "/admin/settings";
  const [supportAlerts, setSupportAlerts] = useState(0);
  const [teamCount, setTeamCount] = useState(0);

  useEffect(() => {
    let stop = false;
    async function loadAlerts() {
      let nextAlerts = 0;
      let nextTeam = 0;
      try {
        const response = await fetch("/api/crm/support");
        if (response.ok) {
          const body = await response.json();
          nextAlerts = Number(body.unread) || 0;
        }
      } catch {
        // The nav still works when the support desk is unavailable.
      }
      try {
        const response = await fetch("/api/admin/team");
        if (response.ok) {
          const body = await response.json();
          nextTeam = Array.isArray(body.members) ? body.members.length : 0;
        }
      } catch {
        // The Team item still opens when the roster cannot load.
      }
      if (stop) return;
      setSupportAlerts(nextAlerts);
      setTeamCount(nextTeam);
    }
    void loadAlerts();
    const timer = window.setInterval(loadAlerts, 15000);
    return () => {
      stop = true;
      window.clearInterval(timer);
    };
  }, [activeView]);

  const navigate = (action: () => void) => {
    action();
    onNavigate?.();
  };

  const navContent = (
    <>
      <h1 className="truncate px-5 pb-1 pt-4 text-2xl font-bold tracking-tight text-zinc-900">
        Admin Dashboard
      </h1>
      <nav className="space-y-1">
        <NavItem
          active={activeView === "home"}
          label="Home"
          description="Dashboard and business metrics"
          icon="home"
          onClick={() => navigate(onSelectHome)}
        />
        {ADMIN_NAV_GROUPS.map((group) => (
          <div key={group.title} className="space-y-1">
            {group.items.map((binId) => {
              const meta = DATA_BINS[binId];
              return (
                <NavItem
                  key={binId}
                  active={activeView === binId}
                  label={meta.label}
                  description={meta.description}
                  icon={meta.icon}
                  count={countForBin(bins, binId)}
                  onClick={() => navigate(() => onSelectBin(binId))}
                />
              );
            })}
            {group.title === "People" ? (
              <NavItem
                active={activeView === "team"}
                label="Team"
                description="Admins, agents, and tech seats"
                icon="user-plus"
                count={teamCount > 0 ? teamCount : undefined}
                onClick={() => navigate(() => onSelectTeam?.())}
              />
            ) : null}
          </div>
        ))}
        <NavItem
          active={activeView === "sites"}
          label="Client Sites"
          description="Client website builds, billing, and site keys"
          icon="globe"
          onClick={() => navigate(() => onSelectSites?.())}
        />
        <NavItem
          active={activeView === "liveProjects"}
          label="Live Projects"
          description="Manage each client's products, orders, bookings, messages, and content"
          icon="activity"
          onClick={() => navigate(() => onSelectLiveProjects?.())}
        />
        <NavItem
          active={activeView === "storage" || activeView === "storageCloud"}
          label="My Storage"
          description="Manage, monitor and control storage across the Overdrive IO platform."
          icon="folder-open"
          onClick={() => navigate(() => onSelectStorage?.())}
        />
        {CRM_NAV.map((item) => (
          <NavItem
            key={item.id}
            active={activeView === item.id}
            label={item.label}
            description={item.description}
            icon={WORKSPACE_ICONS[item.id]}
            count={item.id === "messages" && supportAlerts > 0 ? supportAlerts : undefined}
            onClick={() => navigate(() => onSelectCrm?.(item.id))}
          />
        ))}
      </nav>

      <div className="admin-sidebar-footer">
        <div className="rounded-lg">
          <Link
            href="/admin/settings"
            className={`admin-sidebar-link ${settingsActive ? "admin-sidebar-link-active" : ""}`}
            onClick={() => onNavigate?.()}
          >
            <span className="admin-nav-icon admin-nav-icon-muted" aria-hidden>
              <AdminIcon name="settings" size={16} />
            </span>
            <span className="flex-1 text-left text-[13px] font-medium text-zinc-700">
              Settings
            </span>
            <AdminIcon name="chevron-right" size={14} className="text-zinc-300" />
          </Link>
          <button
            type="button"
            className={`admin-sidebar-link w-full pl-9 ${activeView === "integrations" ? "admin-sidebar-link-active" : ""}`}
            onClick={() => navigate(onSelectIntegrations)}
          >
            <span className="admin-nav-icon admin-nav-icon-muted" aria-hidden>
              <AdminIcon name="integrations" size={16} />
            </span>
            <span className="flex-1 text-left text-[13px] font-medium text-zinc-700">
              Integrations
            </span>
            <span className="sr-only">Email, payments, and cloud storage</span>
          </button>
        </div>
        <AdminSidebarSignOut />
      </div>
    </>
  );

  if (embedded) {
    return <div className="admin-sidebar-embedded">{navContent}</div>;
  }

  return <div className="admin-sidebar-card">{navContent}</div>;
}

export default function AdminSidebar(props: AdminSidebarProps) {
  return (
    <aside className="admin-sidebar hidden lg:block">
      <AdminSidebarNav {...props} />
    </aside>
  );
}
