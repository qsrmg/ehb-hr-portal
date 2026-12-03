"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { hasRole, ROLE_LABELS, useAuth, type Role, type User } from "@/lib/auth";
import { api } from "@/lib/api";
import { Logo } from "@/components/brand";
import { Icon, type IconName } from "@/components/icons";
import { ActivityStrip } from "@/components/ActivityStrip";
import { Avatar } from "@/components/Avatar";
import { NavDropdown, type NavDropdownSection } from "@/components/nav/NavDropdown";
import { CommandPalette, type PaletteItem } from "@/components/nav/CommandPalette";
import { NotificationsBell } from "@/components/nav/NotificationsBell";

// Signed-in layout: a dark navy top nav bar (logo, primary tabs with dropdowns, search, notifications, user
// menu) spanning the full width, with a thin yellow accent line beneath it. There is no sidebar — every page
// that used to live in the sidebar is reachable from a primary tab's dropdown and, always, from "More" (and
// from the mobile drawer, which renders the same grouped list).

type NavItem = { href: string; label: string; icon: IconName; show?: (u: User) => boolean };
type NavGroup = { title: string | null; items: NavItem[] };

const isApprover = (u: User) => u.hasTeam || u.roles.some((r) => r !== "EMPLOYEE");
const any = (...roles: Role[]) => (u: User) => hasRole(u, ...roles);
const isHrAdmin = any("HR", "MANAGEMENT", "FINANCE", "ADMIN");
const isTeamLead = (u: User) => u.hasTeam || hasRole(u, "HR", "MANAGEMENT");

// The full, unchanged set of pages — same hrefs, labels, icons and role predicates as the previous sidebar.
// Every tab's dropdown below pulls its items from here (by href) rather than retyping them, so a tab's
// dropdown can never drift from this list, and "More" / the mobile drawer render it in full, unchanged.
const NAV: NavGroup[] = [
  {
    title: null,
    items: [
      { href: "/dashboard", label: "Dashboard", icon: "grid" },
      { href: "/attendance", label: "Attendance", icon: "clock" },
      { href: "/leave", label: "Leave", icon: "calendar" },
      { href: "/payslips", label: "Pay slips & tax", icon: "wallet" },
      { href: "/requests", label: "Requests", icon: "clipboard" },
      { href: "/tasks", label: "My tasks", icon: "checkCircle" },
      { href: "/performance", label: "Performance", icon: "chart" },
      { href: "/hiring", label: "Jobs and hiring", icon: "users" },
      { href: "/inventory", label: "My inventory", icon: "box" },
      { href: "/activity", label: "My activity", icon: "eye" },
      { href: "/policies", label: "Policies", icon: "shield" },
      { href: "/documents", label: "HR forms", icon: "file" },
      { href: "/profile", label: "My profile", icon: "user" },
    ],
  },
  {
    title: "Manage",
    items: [
      { href: "/approvals", label: "Approvals", icon: "inbox", show: isApprover },
      { href: "/team", label: "Team", icon: "users", show: (u) => u.hasTeam || hasRole(u, "HR", "MANAGEMENT") },
      { href: "/tasks/team", label: "Team tasks", icon: "checkCircle", show: (u) => u.hasTeam || hasRole(u, "HR") },
      { href: "/exits", label: "Exit clearance", icon: "logout", show: (u) => u.hasTeam || hasRole(u, "HR", "MANAGEMENT", "ADMIN", "FINANCE") },
    ],
  },
  {
    title: "HR Admin",
    items: [
      { href: "/admin/employees", label: "Employees", icon: "users", show: any("HR", "MANAGEMENT", "FINANCE", "ADMIN") },
      { href: "/admin/finance", label: "Finance dashboard", icon: "chart", show: any("FINANCE", "HR", "MANAGEMENT") },
      { href: "/admin/relatives", label: "Relatives", icon: "users", show: any("HR", "MANAGEMENT") },
      { href: "/admin/departments", label: "Departments", icon: "flow", show: any("HR", "HOD") },
      { href: "/admin/designations", label: "Designations", icon: "layers", show: any("HR") },
      { href: "/admin/attendance", label: "Attendance import", icon: "clock", show: any("HR") },
      { href: "/admin/late-warnings", label: "Late warnings", icon: "bell", show: any("HR", "MANAGEMENT") },
      { href: "/admin/leave-types", label: "Leave types & quotas", icon: "calendar", show: any("HR") },
      { href: "/admin/holidays", label: "Holiday calendar", icon: "calendar", show: any("HR") },
      { href: "/admin/payroll", label: "Payroll upload", icon: "wallet", show: any("FINANCE", "HR") },
      { href: "/admin/expenses", label: "Expense claims", icon: "file", show: any("FINANCE", "HR", "MANAGEMENT") },
      { href: "/admin/travel", label: "Travel", icon: "arrowRight", show: any("ADMIN", "FINANCE", "HR", "MANAGEMENT") },
      { href: "/admin/loans", label: "Loans", icon: "wallet", show: any("FINANCE", "HR", "MANAGEMENT") },
      { href: "/admin/assets", label: "Assets", icon: "box", show: any("ADMIN", "HR", "FINANCE", "MANAGEMENT") },
      { href: "/admin/activity", label: "Activity monitoring", icon: "eye", show: any("HR") },
      { href: "/admin/expense-settings", label: "Expense & travel settings", icon: "settings", show: any("FINANCE", "HR") },
      { href: "/admin/requests", label: "All requests", icon: "list", show: any("HR", "MANAGEMENT") },
      { href: "/admin/settings", label: "Rules & settings", icon: "settings", show: any("HR") },
      { href: "/admin/audit", label: "Audit log", icon: "shield", show: any("HR", "MANAGEMENT") },
    ],
  },
];

const ALL_ITEMS = NAV.flatMap((g) => g.items.map((i) => ({ ...i, group: g.title ?? "Personal" })));
const itemByHref = (href: string) => ALL_ITEMS.find((i) => i.href === href)!;

function visible(hrefs: string[], user: User): NavItem[] {
  return hrefs.map(itemByHref).filter((i) => !i.show || i.show(user));
}
// One short line per page, shown under its label in a primary tab's dropdown (not in the much longer
// "More" panel, which stays label-only for density). Covers only the items used in such a dropdown below.
const DESCRIPTIONS: Record<string, string> = {
  "/admin/attendance": "Import the biometric machine's daily sheet or punch log",
  "/admin/late-warnings": "Employees with 3 or more late arrivals this month",
  "/admin/leave-types": "Quotas, carry-forward and notice periods per leave type",
  "/admin/holidays": "The public holiday calendar for the year",
  "/admin/payroll": "Upload each month's pay slips",
  "/admin/expenses": "Expense claims waiting on Finance",
  "/admin/travel": "Trip requests, bookings and settlements",
  "/admin/loans": "Salary advances and their repayments",
  "/admin/expense-settings": "Limits and approval thresholds for claims and travel",
  "/tasks": "Your own to-do list",
  "/approvals": "Requests waiting for your decision",
  "/admin/requests": "Every request across the company",
  "/exits": "Resignation and termination clearance",
  "/tasks/team": "Assign and track your team's tasks",
  "/admin/relatives": "Declared relatives working at EHB",
  "/admin/departments": "The department list and reporting lines",
  "/admin/designations": "The job titles HR assigns to employees",
  "/admin/finance": "Loans, claims, travel and payroll in one view",
  "/admin/activity": "Company-wide tracked time and Active %",
};
function section(hrefs: string[], user: User, title?: string): NavDropdownSection {
  return { title, items: visible(hrefs, user).map((i) => ({ href: i.href, label: i.label, description: DESCRIPTIONS[i.href] })) };
}

/** The top bar's user menu: avatar (+ name/role on desktop), opening a dropdown with My profile, Change
 * password and Sign out. Same outside-click/Escape pattern as NavDropdown/MoreRequests. */
function UserMenu({ user, roles, photoVersion, onLogout, onNavigate }: {
  user: User; roles: string; photoVersion: number; onLogout: () => void; onNavigate: () => void;
}) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
        button.current?.focus();
      }
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const close = () => setOpen(false);
  const item = "flex items-center gap-3 px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-gray-100 hover:text-charcoal focus-visible:bg-gray-100 focus-visible:outline-none";

  return (
    <div ref={box} className="relative">
      <button
        ref={button}
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls="user-menu"
        onClick={() => setOpen((v) => !v)}
        className="flex items-center gap-2 rounded-lg p-1 pr-1.5 text-slate-200 hover:bg-white/10 lg:pr-2"
      >
        <Avatar src={user.hasPhoto ? `/employees/${user.id}/photo` : null} fullName={user.fullName} size="sm" refreshKey={photoVersion} />
        <span className="hidden text-left leading-tight xl:block">
          <span className="block max-w-[140px] truncate text-sm font-bold text-white">{user.fullName}</span>
          <span className="block max-w-[140px] truncate text-xs text-slate-300">{roles}</span>
        </span>
        <Icon name="chevronDown" className={`hidden h-4 w-4 shrink-0 text-slate-300 transition-transform xl:block ${open ? "rotate-180" : ""}`} />
      </button>
      {open && (
        <div id="user-menu" role="menu" aria-label="User menu" className="absolute right-0 top-full z-30 mt-2 w-60 overflow-hidden rounded-xl border border-line bg-white py-1 text-charcoal shadow-[0_20px_50px_-15px_rgba(16,31,58,.3)]">
          <div className="border-b border-line px-4 py-3">
            <div className="truncate text-sm font-bold text-charcoal">{user.fullName}</div>
            <div className="mt-0.5 text-xs text-dim">Employee code {user.code}</div>
            <div className="mt-0.5 truncate text-xs text-dim/80">{roles}</div>
          </div>
          <Link href="/profile" role="menuitem" onClick={() => { close(); onNavigate(); }} className={item}>
            <Icon name="user" className="h-[18px] w-[18px] text-slate-400" /> My profile
          </Link>
          <Link href="/change-password" role="menuitem" onClick={() => { close(); onNavigate(); }} className={item}>
            <Icon name="key" className="h-[18px] w-[18px] text-slate-400" /> Change password
          </Link>
          <button type="button" role="menuitem" onClick={() => { close(); onLogout(); }} className={`w-full text-left ${item}`}>
            <Icon name="logout" className="h-[18px] w-[18px] text-slate-400" /> Sign out
          </button>
        </div>
      )}
    </div>
  );
}

/** The mobile drawer / desktop "More" panel's shared content: the full grouped list, unchanged from the
 * old sidebar, so every page stays reachable regardless of which primary tabs the viewport has room for. */
function GroupedLinks({ user, pathname, onNavigate, variant }: { user: User; pathname: string; onNavigate: () => void; variant: "drawer" | "panel" }) {
  const isActive = (href: string) => pathname === href || pathname.startsWith(`${href}/`);
  return (
    <div className={variant === "panel" ? "grid max-h-[75vh] w-[min(90vw,46rem)] grid-cols-1 gap-x-8 overflow-y-auto p-4 sm:grid-cols-3" : "space-y-4 px-3 py-3"}>
      {NAV.map((group) => {
        const items = group.items.filter((i) => !i.show || i.show(user));
        if (!items.length) return null;
        return (
          <div key={group.title ?? "mine"} className="space-y-0.5">
            {group.title && <div className="px-3 pb-1 text-[11px] font-bold uppercase tracking-[0.14em] text-dim/80">{group.title}</div>}
            {!group.title && variant === "panel" && <div className="px-3 pb-1 text-[11px] font-bold uppercase tracking-[0.14em] text-dim/80">Personal</div>}
            {items.map((item) => {
              const active = isActive(item.href);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  onClick={onNavigate}
                  role={variant === "panel" ? "menuitem" : undefined}
                  aria-current={active ? "page" : undefined}
                  className={`group relative flex items-center gap-3 rounded-lg px-3 py-1.5 text-sm font-semibold transition ${active ? "bg-blue-50 text-primary" : "text-dim hover:bg-gray-100 hover:text-charcoal"}`}
                >
                  <Icon name={item.icon} className={`h-[18px] w-[18px] shrink-0 ${active ? "text-primary" : "text-slate-400 group-hover:text-charcoal"}`} />
                  <span className="min-w-0 flex-1 leading-snug">{item.label}</span>
                </Link>
              );
            })}
          </div>
        );
      })}
    </div>
  );
}

export function AppShell({ children }: { children: React.ReactNode }) {
  const { user, logout, photoVersion } = useAuth();
  const pathname = usePathname();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [unread, setUnread] = useState(0);
  const moreBox = useRef<HTMLDivElement>(null);
  const moreBtn = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    api<{ unread: number }>("/notifications").then((r) => setUnread(r.unread)).catch(() => {});
  }, [pathname]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPaletteOpen(true);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    if (!moreOpen) return;
    const onDown = (e: MouseEvent) => !moreBox.current?.contains(e.target as Node) && setMoreOpen(false);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setMoreOpen(false);
        moreBtn.current?.focus();
      }
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [moreOpen]);

  if (!user) return null;

  const isActive = (href: string) => pathname === href || pathname.startsWith(`${href}/`);
  const activeAny = (hrefs: string[]) => hrefs.some(isActive);
  const roles = user.roles.filter((r) => r !== "EMPLOYEE").map((r) => ROLE_LABELS[r]).join(", ") || "Employee";
  const closeDrawer = () => setDrawerOpen(false);

  const employeesHref = isHrAdmin(user) ? "/admin/employees" : "/team";
  const employeesLabel = isHrAdmin(user) ? "Employees" : "Team";
  const employeesShown = isHrAdmin(user) || isTeamLead(user);

  const reportsSections: NavDropdownSection[] = [
    section(["/admin/finance"], user),
    section(["/admin/activity"], user),
  ];
  const reportsShown = reportsSections.some((s) => s.items.length > 0);

  const paletteItems: PaletteItem[] = ALL_ITEMS.filter((i) => !i.show || i.show(user)).map((i) => ({ href: i.href, label: i.label, group: i.group, icon: i.icon }));

  return (
    <div data-testid="app-shell" className="min-h-screen bg-[#f7f9ff] bg-gradient-to-b from-[#f7f9ff] via-[#f9fbff] to-white">
      <header className="sticky top-0 z-30 w-full bg-ink-950">
        <div className="flex h-16 w-full items-center gap-1.5 px-3 sm:px-4 lg:px-6">
          <button className="rounded-md p-1.5 text-slate-200 hover:bg-white/10 md:hidden" onClick={() => setDrawerOpen(true)} aria-label="Open menu">
            <Icon name="menu" />
          </button>
          <Link href="/dashboard" aria-label="EHB HRMS, dashboard" className="mr-2 shrink-0">
            <span className="hidden md:inline-flex"><Logo size="topbar" variant="light" /></span>
            <span className="md:hidden"><Logo size="topbar" iconOnly /></span>
          </Link>

          <nav aria-label="Primary" className="hidden min-w-0 flex-1 items-center gap-1 md:flex">
            <NavDropdown icon="grid" label="Dashboard" href="/dashboard" active={isActive("/dashboard")} />
            <div className="hidden lg:contents">
              <NavDropdown
                icon="clock" label="Attendance" href="/attendance"
                active={activeAny(["/attendance", "/admin/attendance", "/admin/late-warnings"])}
                sections={[section(["/admin/attendance", "/admin/late-warnings"], user)]}
              />
              <NavDropdown
                icon="calendar" label="Leave" href="/leave"
                active={activeAny(["/leave", "/admin/leave-types", "/admin/holidays"])}
                sections={[section(["/admin/leave-types", "/admin/holidays"], user)]}
              />
              <NavDropdown
                icon="clipboard" label="Requests" href="/requests"
                active={activeAny(["/requests", "/tasks", "/approvals", "/admin/requests", "/exits"])}
                sections={[section(["/tasks", "/approvals", "/admin/requests", "/exits"], user)]}
              />
            </div>
            <div className="hidden xl:contents">
              <NavDropdown
                icon="wallet" label="Payroll" href="/payslips"
                active={activeAny(["/payslips", "/admin/payroll", "/admin/expenses", "/admin/travel", "/admin/loans", "/admin/expense-settings"])}
                sections={[section(["/admin/payroll", "/admin/expenses", "/admin/travel", "/admin/loans", "/admin/expense-settings"], user)]}
              />
              {employeesShown && (
                <NavDropdown
                  icon="users" label={employeesLabel} href={employeesHref}
                  active={activeAny([employeesHref, "/tasks/team", "/admin/relatives", "/admin/departments", "/admin/designations"])}
                  sections={[section(["/tasks/team", "/admin/relatives", "/admin/departments", "/admin/designations"], user)]}
                />
              )}
            </div>
            <div className="hidden 2xl:contents">
              <NavDropdown icon="file" label="HR forms" href="/documents" active={isActive("/documents")} />
              {reportsShown && <NavDropdown icon="chart" label="Reports" active={activeAny(["/admin/finance", "/admin/activity"])} sections={reportsSections} />}
            </div>

            <div className="relative ml-auto" ref={moreBox}>
              <button
                ref={moreBtn}
                type="button"
                aria-haspopup="menu"
                aria-expanded={moreOpen}
                aria-controls="more-panel"
                onClick={() => setMoreOpen((v) => !v)}
                className="flex items-center gap-1.5 rounded-lg px-3 py-2 text-sm font-semibold text-slate-200 transition hover:bg-white/10 hover:text-white"
              >
                <Icon name="list" className="h-4 w-4" />
                More
                <Icon name="chevronDown" className={`h-3.5 w-3.5 transition-transform ${moreOpen ? "rotate-180" : ""}`} />
              </button>
              {moreOpen && (
                <div id="more-panel" role="menu" aria-label="All pages" className="absolute right-0 top-full z-30 mt-2 rounded-xl border border-line bg-white shadow-[0_20px_50px_-15px_rgba(16,31,58,.3)]">
                  <GroupedLinks user={user} pathname={pathname} onNavigate={() => setMoreOpen(false)} variant="panel" />
                </div>
              )}
            </div>
          </nav>

          <div className="ml-auto flex shrink-0 items-center gap-1 md:ml-0">
            <button onClick={() => setPaletteOpen(true)} className="rounded-md p-1.5 text-slate-200 hover:bg-white/10" aria-label="Search pages (Ctrl+K)">
              <Icon name="search" />
            </button>
            <NotificationsBell unread={unread} />
            <UserMenu user={user} roles={roles} photoVersion={photoVersion} onLogout={logout} onNavigate={() => {}} />
          </div>
        </div>
        <div aria-hidden="true" className="h-[3px] w-full bg-sun" />
      </header>

      {drawerOpen && (
        <div className="fixed inset-0 z-40 md:hidden" role="dialog" aria-modal="true" aria-label="Menu">
          <div className="absolute inset-0 bg-black/50" onClick={closeDrawer} />
          <aside className="absolute inset-y-0 left-0 flex w-72 max-w-[85vw] flex-col border-r border-line bg-white font-display">
            <div className="flex h-16 shrink-0 items-center justify-between border-b border-line px-4">
              <Logo size="sm" iconOnly />
              <button onClick={closeDrawer} className="rounded-md p-1.5 text-dim hover:bg-gray-100 hover:text-charcoal" aria-label="Close menu">
                <Icon name="close" />
              </button>
            </div>
            <nav aria-label="Main" className="no-scrollbar flex-1 overflow-y-auto">
              <GroupedLinks user={user} pathname={pathname} onNavigate={closeDrawer} variant="drawer" />
            </nav>
          </aside>
        </div>
      )}

      <CommandPalette items={paletteItems} open={paletteOpen} onClose={() => setPaletteOpen(false)} />

      <div className="relative z-10 mx-auto w-full max-w-[1320px] px-6 pt-6 lg:pt-8">
        <ActivityStrip />
      </div>
      <main className="mx-auto w-full max-w-[1320px] flex-1 px-6 py-6 lg:py-8">
        {children}
      </main>
    </div>
  );
}
