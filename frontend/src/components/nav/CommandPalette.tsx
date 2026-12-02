"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Icon, type IconName } from "@/components/icons";

export type PaletteItem = { href: string; label: string; group: string; icon: IconName };

/**
 * Ctrl+K / Cmd+K command palette: searches only the PAGE names the signed-in user is allowed to see (the
 * same list the top nav and the mobile drawer render from) and jumps to one on Enter or click. It never
 * touches employee, salary or request data — `items` is a static list of {href, label}, nothing fetched.
 */
export function CommandPalette({ items, open, onClose }: { items: PaletteItem[]; open: boolean; onClose: () => void }) {
  const router = useRouter();
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const results = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return items;
    return items.filter((i) => i.label.toLowerCase().includes(q) || i.group.toLowerCase().includes(q));
  }, [items, query]);

  // Reset the query/selection when the palette opens, and the selection when the query changes — adjusting
  // state during render (React's documented pattern for this) rather than in an effect, since both are pure
  // resets with no external system involved; only the input focus below is a genuine side effect.
  const [prevOpen, setPrevOpen] = useState(open);
  if (open !== prevOpen) {
    setPrevOpen(open);
    if (open) {
      setQuery("");
      setActive(0);
    }
  }
  const [prevQuery, setPrevQuery] = useState(query);
  if (query !== prevQuery) {
    setPrevQuery(query);
    setActive(0);
  }

  useEffect(() => {
    if (open) requestAnimationFrame(() => inputRef.current?.focus());
  }, [open]);

  useEffect(() => {
    listRef.current?.querySelector('[data-active="true"]')?.scrollIntoView({ block: "nearest" });
  }, [active]);

  const go = (href: string) => {
    onClose();
    router.push(href);
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") {
      e.preventDefault();
      onClose();
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      setActive((a) => Math.min(a + 1, results.length - 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((a) => Math.max(a - 1, 0));
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (results[active]) go(results[active].href);
    }
  };

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center px-4 pt-[12vh]" role="dialog" aria-modal="true" aria-label="Search pages">
      <div className="absolute inset-0 bg-black/40" onClick={onClose} />
      <div className="relative w-full max-w-lg overflow-hidden rounded-2xl border border-line bg-white shadow-[0_30px_80px_-20px_rgba(16,31,58,.45)]">
        <div className="flex items-center gap-2.5 border-b border-line px-4 py-3">
          <Icon name="search" className="h-4.5 w-4.5 shrink-0 text-dim" />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={onKeyDown}
            placeholder="Search pages…"
            aria-label="Search pages"
            role="combobox"
            aria-expanded="true"
            aria-controls="palette-results"
            aria-activedescendant={results[active] ? `palette-item-${active}` : undefined}
            className="w-full border-0 bg-transparent text-sm text-charcoal placeholder:text-dim focus:outline-none"
          />
          <kbd className="hidden shrink-0 rounded border border-line bg-gray-50 px-1.5 py-0.5 text-[10px] font-semibold text-dim sm:inline">Esc</kbd>
        </div>
        <div ref={listRef} id="palette-results" role="listbox" aria-label="Pages" className="max-h-80 overflow-y-auto py-1.5">
          {results.length === 0 ? (
            <p className="px-4 py-6 text-center text-sm text-dim">No pages match &ldquo;{query}&rdquo;.</p>
          ) : (
            results.map((item, i) => (
              <button
                key={item.href}
                id={`palette-item-${i}`}
                type="button"
                role="option"
                aria-selected={i === active}
                data-active={i === active}
                onMouseEnter={() => setActive(i)}
                onClick={() => go(item.href)}
                className={`flex w-full items-center gap-3 px-4 py-2.5 text-left text-sm ${i === active ? "bg-blue-50 text-primary" : "text-slate-700 hover:bg-gray-50"}`}
              >
                <Icon name={item.icon} className="h-4 w-4 shrink-0 text-slate-400" />
                <span className="min-w-0 flex-1 truncate font-semibold">{item.label}</span>
                <span className="shrink-0 text-xs text-dim">{item.group}</span>
              </button>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
