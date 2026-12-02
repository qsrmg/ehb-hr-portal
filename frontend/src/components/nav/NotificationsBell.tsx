"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { Icon } from "@/components/icons";
import { api, post } from "@/lib/api";
import { fmtDateTime } from "@/lib/format";

type NotificationItem = { id: number; title: string; body: string; link: string | null; read: boolean; createdAt: string };
type Notifications = { unread: number; items: NotificationItem[] };

/**
 * The top bar's bell: a panel with the 5 most recent notifications (same `/notifications` data and
 * mark-as-read behaviour as the full Notifications page), unread ones marked, and a "View all" link. The
 * unread count badge is refreshed by the parent (AppShell already polls it on navigation); opening the
 * panel reloads the list itself so it's never stale.
 */
export function NotificationsBell({ unread }: { unread: number }) {
  const [open, setOpen] = useState(false);
  const [data, setData] = useState<Notifications | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const loading = open && data === null;

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    api<Notifications>("/notifications").then((d) => { if (!cancelled) setData(d); }).catch(() => {});
    return () => { cancelled = true; };
  }, [open]);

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

  const openItem = (id: number) => {
    post(`/notifications/${id}/read`).catch(() => {});
    setData((d) => (d ? { ...d, items: d.items.map((n) => (n.id === id ? { ...n, read: true } : n)) } : d));
    setOpen(false);
  };
  const markAll = async () => {
    await post("/notifications/read-all").catch(() => {});
    setData((d) => (d ? { unread: 0, items: d.items.map((n) => ({ ...n, read: true })) } : d));
  };

  const items = data?.items.slice(0, 5) ?? [];

  return (
    <div ref={box} className="relative">
      <button
        ref={button}
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls="notifications-panel"
        onClick={() => setOpen((v) => !v)}
        className="relative shrink-0 rounded-md p-1.5 text-slate-200 hover:bg-white/10"
        aria-label={`Notifications (${unread} unread)`}
      >
        <Icon name="bell" />
        {unread > 0 && <span className="absolute -right-0.5 -top-0.5 min-w-4 rounded-full bg-sun px-1 text-center text-[10px] font-bold leading-4 text-ink-950">{unread > 99 ? "99+" : unread}</span>}
      </button>
      {open && (
        <div
          id="notifications-panel"
          role="menu"
          aria-label="Notifications"
          className="absolute right-0 top-full z-30 mt-2 w-80 overflow-hidden rounded-2xl border border-line bg-white text-charcoal shadow-[0_20px_50px_-15px_rgba(16,31,58,.3)]"
        >
          <div className="flex items-center justify-between gap-2 border-b border-line px-4 py-2.5">
            <span className="text-sm font-bold text-charcoal">Notifications</span>
            {!!data?.unread && (
              <button type="button" onClick={markAll} className="text-xs font-semibold text-primary hover:underline">
                Mark all as read
              </button>
            )}
          </div>
          <div className="max-h-96 overflow-y-auto">
            {loading && !data ? (
              <div className="px-4 py-8 text-center text-sm text-dim">Loading…</div>
            ) : items.length === 0 ? (
              <div className="px-4 py-8 text-center text-sm text-dim">No notifications yet.</div>
            ) : (
              <ul className="divide-y divide-line">
                {items.map((n) => {
                  const row = (
                    <div className={`flex gap-2.5 px-4 py-3 ${n.read ? "" : "bg-blue-50/40"}`}>
                      <span className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${n.read ? "bg-transparent" : "bg-accent"}`} aria-hidden="true" />
                      <div className="min-w-0">
                        <div className={`text-sm text-charcoal ${n.read ? "" : "font-semibold"}`}>{n.title}</div>
                        <div className="truncate text-xs text-slate-500">{n.body}</div>
                        <div className="mt-0.5 text-[11px] text-dim">{fmtDateTime(n.createdAt)}</div>
                      </div>
                    </div>
                  );
                  return (
                    <li key={n.id} role="menuitem">
                      {n.link ? (
                        <Link href={n.link} onClick={() => openItem(n.id)} className="block hover:bg-gray-50">
                          {row}
                        </Link>
                      ) : (
                        row
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
          <Link href="/notifications" onClick={() => setOpen(false)} className="block border-t border-line px-4 py-2.5 text-center text-sm font-semibold text-primary hover:bg-gray-50">
            View all
          </Link>
        </div>
      )}
    </div>
  );
}
