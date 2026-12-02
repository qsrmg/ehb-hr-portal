"use client";

import Link from "next/link";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Icon, type IconName } from "@/components/icons";

export type NavDropdownItem = { href: string; label: string; description?: string };
export type NavDropdownSection = { title?: string; items: NavDropdownItem[] };

/**
 * One tab on the dark navy top nav bar, with an optional dropdown of related pages. With no `sections` (or
 * all of them empty) it renders as a plain link — no chevron, no menu. With sections, the label itself still
 * links to `href` when given (e.g. "Attendance" opens /attendance on click); a separate chevron button opens
 * the dropdown. Full keyboard support: Enter/Space/ArrowDown on the chevron opens and focuses the first item,
 * ArrowUp/ArrowDown move between items while open, Home/End jump to the first/last, Escape closes and
 * refocuses the chevron, and an outside click or focus leaving the whole control closes it too.
 */
export function NavDropdown({
  label, icon, href, active, sections,
}: {
  label: string;
  icon: IconName;
  href?: string;
  active: boolean;
  sections?: NavDropdownSection[];
}) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const chevronBtn = useRef<HTMLButtonElement>(null);
  const hasMenu = !!sections?.some((s) => s.items.length > 0);

  // Queried live (not collected into a ref during render) so the menu items are never stale: the menu's own
  // DOM only exists while `open`, so this is always called from an event handler, after the panel renders.
  const menuItems = () => Array.from(box.current?.querySelectorAll<HTMLAnchorElement>('[role="menuitem"]') ?? []);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [open]);

  const close = (refocus = false) => {
    setOpen(false);
    if (refocus) chevronBtn.current?.focus();
  };

  // The index to focus once the menu's own DOM exists. A layout effect (synchronous, right after the DOM
  // commits) rather than requestAnimationFrame (deferred to the next paint) — otherwise a second keypress
  // fired quickly enough can still land on the trigger before focus has actually moved into the menu.
  const pendingFocus = useRef<number | null>(null);
  useLayoutEffect(() => {
    if (pendingFocus.current === null) return;
    const items = menuItems();
    const index = pendingFocus.current;
    pendingFocus.current = null;
    items[index < 0 ? items.length - 1 : index]?.focus();
  }, [open]);

  const openAndFocus = (index: number) => {
    pendingFocus.current = index;
    setOpen(true);
  };

  const onChevronKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowDown" || e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      openAndFocus(0);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      openAndFocus(-1);
    } else if (e.key === "Escape" && open) {
      close();
    }
  };

  const onMenuKeyDown = (e: React.KeyboardEvent) => {
    const items = menuItems();
    const i = items.indexOf(document.activeElement as HTMLAnchorElement);
    if (e.key === "ArrowDown") {
      e.preventDefault();
      items[(i + 1) % items.length]?.focus();
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      items[(i - 1 + items.length) % items.length]?.focus();
    } else if (e.key === "Home") {
      e.preventDefault();
      items[0]?.focus();
    } else if (e.key === "End") {
      e.preventDefault();
      items[items.length - 1]?.focus();
    } else if (e.key === "Escape") {
      e.preventDefault();
      close(true);
    } else if (e.key === "Tab") {
      close();
    }
  };

  const tabClass = `flex items-center gap-1.5 rounded-lg px-3 py-2 text-sm font-semibold transition ${
    active ? "bg-primary text-white" : "text-slate-200 hover:bg-white/10 hover:text-white"
  }`;

  const labelContent = (
    <>
      <Icon name={icon} className="h-4 w-4 shrink-0" />
      <span>{label}</span>
    </>
  );

  return (
    <div ref={box} className="relative">
      <div className="flex items-stretch">
        {href ? (
          <Link href={href} aria-current={active ? "page" : undefined} className={`${tabClass} ${hasMenu ? "pr-1.5" : ""}`}>
            {labelContent}
          </Link>
        ) : (
          <button
            type="button"
            aria-haspopup="menu"
            aria-expanded={open}
            aria-controls={`navmenu-${label}`}
            aria-current={active ? "page" : undefined}
            className={tabClass}
            onClick={() => (open ? close() : openAndFocus(0))}
            onKeyDown={onChevronKeyDown}
          >
            {labelContent}
            {hasMenu && (
              <Icon name="chevronDown" className={`h-3.5 w-3.5 transition-transform ${open ? "rotate-180" : ""}`} />
            )}
          </button>
        )}
        {hasMenu && href && (
          <button
            ref={chevronBtn}
            type="button"
            aria-haspopup="menu"
            aria-expanded={open}
            aria-controls={`navmenu-${label}`}
            aria-label={`${label} submenu`}
            onClick={() => (open ? close() : openAndFocus(0))}
            onKeyDown={onChevronKeyDown}
            className="flex items-center rounded-lg px-1 text-slate-200 hover:bg-white/10 hover:text-white"
          >
            <Icon name="chevronDown" className={`h-3.5 w-3.5 transition-transform ${open ? "rotate-180" : ""}`} />
          </button>
        )}
      </div>
      {open && hasMenu && (
        <div
          id={`navmenu-${label}`}
          role="menu"
          aria-label={`${label} pages`}
          onKeyDown={onMenuKeyDown}
          className="absolute left-0 top-full z-30 mt-2 w-72 overflow-hidden rounded-2xl border border-line bg-white py-1.5 text-charcoal shadow-[0_20px_50px_-15px_rgba(16,31,58,.25)]"
        >
          {sections!.filter((s) => s.items.length > 0).map((section, si) => (
            <div key={section.title ?? si} className={si > 0 ? "mt-1 border-t border-line pt-1" : ""}>
              {section.title && <div className="px-3 pb-1 pt-1.5 text-[11px] font-bold uppercase tracking-[0.1em] text-dim/80">{section.title}</div>}
              {section.items.map((item) => (
                <Link
                  key={item.href}
                  href={item.href}
                  role="menuitem"
                  onClick={() => close()}
                  className="block px-3 py-2 hover:bg-gray-100 focus-visible:bg-gray-100 focus-visible:outline-none"
                >
                  <div className="text-sm font-semibold text-slate-700">{item.label}</div>
                  {item.description && <div className="mt-0.5 text-xs text-dim">{item.description}</div>}
                </Link>
              ))}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
