// Sidebar, company switcher, navigation, theme toggle.
import {
  Activity,
  Building2,
  Check,
  ChevronDown,
  CircleDollarSign,
  Cog,
  Kanban,
  LayoutGrid,
  LogOut,
  Plug,
  Plus,
  ShieldCheck,
  SquareCheck,
  SunMoon,
  Users,
} from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import type { Company } from "../api/types.ts";
import { cn } from "../lib/cn.ts";
import type { View } from "../state/store.tsx";
import { Avatar, NeedsYouContext, Tip } from "./ui.tsx";

export interface ShellProps {
  companies: Company[];
  company: Company | null;
  view: View;
  counts: { reviews: number; approvals: number };
  userName: string;
  userRole: string;
  onNavigate(view: View): void;
  onSelectCompany(id: string): void;
  onCreateCompany(): void;
  /** False when the board would refuse: the menu then offers no new company. */
  canCreateCompany?: boolean;
  onToggleTheme(): void;
  onSignOut(): void;
  children: ReactNode;
}

const NAV: { view: View; label: string; icon: ReactNode }[] = [
  { view: "company", label: "Company", icon: <Building2 size={16} /> },
  { view: "board", label: "Board", icon: <Kanban size={16} /> },
  { view: "reviews", label: "Reviews", icon: <SquareCheck size={16} /> },
  { view: "approvals", label: "Approvals", icon: <ShieldCheck size={16} /> },
  { view: "activity", label: "Activity", icon: <Activity size={16} /> },
  { view: "office", label: "Office", icon: <LayoutGrid size={16} /> },
  { view: "costs", label: "Costs", icon: <CircleDollarSign size={16} /> },
];
const STRUCTURE: { view: View; label: string; icon: ReactNode }[] = [
  { view: "org", label: "Departments", icon: <Users size={16} /> },
  { view: "team", label: "Teammates", icon: <Plug size={16} /> },
  { view: "settings", label: "Settings", icon: <Cog size={16} /> },
];

export function Shell(props: ShellProps) {
  const [menu, setMenu] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const brandRef = useRef<HTMLButtonElement>(null);
  // The company menu closes on a press outside it or on Escape, so it never sits over the nav after the
  // person has moved on (a press meant for Company, Board or Reviews would land on a menu row instead).
  useEffect(() => {
    if (!menu) return;
    const onDown = (e: PointerEvent) => {
      if (!wrapRef.current?.contains(e.target as Node)) setMenu(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setMenu(false);
      brandRef.current?.focus();
    };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [menu]);
  const badge = (view: View) => {
    const n = view === "reviews" ? props.counts.reviews : view === "approvals" ? props.counts.approvals : 0;
    if (!n) return null;
    return <span className={cn("badge", view === "approvals" && "warn")}>{n}</span>;
  };
  // Under 960 wide the sidebar is a rail of icons: each label is still read out, and shows as a tooltip on
  // hover and on keyboard focus (hidden on a wide sidebar, where the label is in sight).
  const navBtn = (item: { view: View; label: string; icon: ReactNode }) => (
    <Tip key={item.view} text={item.label} side="right" className="rail-tip">
      <button
        className={cn("nav", props.view === item.view && "active")}
        aria-current={props.view === item.view ? "page" : undefined}
        onClick={() => {
          setMenu(false);
          props.onNavigate(item.view);
        }}
      >
        <span className="l">
          {item.icon}
          <span className="nav-label">{item.label}</span>
        </span>
        {badge(item.view)}
      </button>
    </Tip>
  );
  return (
    <div className="app">
      <aside className="sidebar">
        <div className="relative mb-3" ref={wrapRef}>
          <button
            ref={brandRef}
            className={cn("brand", menu && "open")}
            onClick={() => setMenu((m) => !m)}
            aria-haspopup="menu"
            aria-expanded={menu}
            title={props.company?.name}
          >
            <span className="brand-mark">
              <svg
                width="14"
                height="14"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.2"
                strokeLinecap="round"
              >
                <path d="M4 6h16" />
                <path d="M4 12h10" />
                <path d="M4 18h7" />
              </svg>
            </span>
            <span className="brand-text flex min-w-0 grow flex-col items-start">
              <span className="brand-name">{props.company?.name ?? "No company"}</span>
              <span className="whitespace-nowrap text-[11px] text-muted">Company · RosterDock</span>
            </span>
            <ChevronDown size={14} className="brand-chev text-muted" />
          </button>
          {menu ? (
            <div className="card company-menu" role="menu">
              {props.companies.map((co) => (
                <button
                  key={co.id}
                  role="menuitemradio"
                  aria-checked={co.id === props.company?.id}
                  className={cn("nav", co.id === props.company?.id && "active")}
                  onClick={() => {
                    setMenu(false);
                    props.onSelectCompany(co.id);
                  }}
                >
                  <span className="l w-full">
                    <span className="flex min-w-0 grow flex-col items-start">
                      <span>{co.name}</span>
                      <span className="text-[11px] font-normal text-muted">
                        {co.role} · {co.template ?? "custom"}
                      </span>
                    </span>
                    {co.id === props.company?.id ? (
                      <Check size={14} className="menu-check" aria-hidden="true" />
                    ) : (
                      <span className="menu-check" aria-hidden="true" />
                    )}
                  </span>
                </button>
              ))}
              {props.canCreateCompany === false ? null : (
                <button
                  role="menuitem"
                  className="nav menu-action"
                  onClick={() => {
                    setMenu(false);
                    props.onCreateCompany();
                  }}
                >
                  <span className="l">
                    <Plus size={16} />
                    <span>Create a company</span>
                  </span>
                </button>
              )}
            </div>
          ) : null}
        </div>
        {NAV.map(navBtn)}
        <span className="eyebrow nav-group">
          <span className="nav-label">Structure</span>
        </span>
        {STRUCTURE.map(navBtn)}
        <div className="sidebar-foot">
          <Tip text="Switch theme" side="right" className="rail-tip">
            <button className="theme-toggle" onClick={props.onToggleTheme}>
              <SunMoon size={16} />
              <span className="nav-label">Switch theme</span>
            </button>
          </Tip>
          {/* A row of its own like Switch theme: beside the name in a 220px sidebar, the label wrapped and
              squeezed the name to a sliver. */}
          <Tip text="Sign out" side="right" className="rail-tip">
            <button className="theme-toggle" onClick={props.onSignOut}>
              <LogOut size={16} />
              <span className="nav-label">Sign out</span>
            </button>
          </Tip>
          <div className="me" title={`${props.userName} · ${props.userRole}`}>
            <Avatar name={props.userName} you />
            <div className="me-text flex min-w-0 flex-col">
              <span className="truncate text-[13px] font-semibold" title={props.userName}>
                {props.userName}
              </span>
              <span className="truncate text-[12px] text-muted">{props.userRole}</span>
            </div>
          </div>
        </div>
      </aside>
      <div className="main">
        {/* The topbar's Needs you chip: the count the Approvals badge shows, and never on Approvals itself. */}
        <NeedsYouContext.Provider
          value={{
            count: props.view === "approvals" ? 0 : props.counts.approvals,
            open: () => props.onNavigate("approvals"),
          }}
        >
          {props.children}
        </NeedsYouContext.Provider>
      </div>
    </div>
  );
}
