"use client";

import { useEffect, useLayoutEffect, useRef } from "react";
import { Icon, type IconName } from "@/components/icons";

const useIsoLayoutEffect = typeof window === "undefined" ? useEffect : useLayoutEffect;

/** Tilt only for a real mouse on a wide screen, and never for people who prefer reduced motion. */
const TILT_QUERY = "(hover: hover) and (pointer: fine) and (min-width: 1024px) and (prefers-reduced-motion: no-preference)";
const MAX_TILT_DEG = 5;
/** The entrance stagger (40 ms a card, see globals.css) stops growing after this many cards. */
const STAGGER_CAP = 12;

/**
 * The dashboard's 3D card behaviour, shared by GlassCard and KpiCard. Put the returned ref on the card and
 * give it `data-tilt`; everything visual lives in globals.css under `.dash-3d`, so the hook does nothing on
 * any page that isn't the dashboard (e.g. the Finance dashboard, which also uses GlassCard).
 *
 * - Entrance: sets `--i`, the card's place among the dashboard's cards, before the first paint, so the CSS
 *   entrance is staggered. The animation runs once, when the card mounts; re-renders never replay it.
 * - Tilt: while a mouse is over the card, writes `--rx`/`--ry` (at most 5 degrees, less on very large cards
 *   so their far edge never swings far) and `--mx`/`--my` (the highlight's position) straight to the
 *   element's style in an animation frame: no React state, so no re-render per mouse move. Touch, pens,
 *   screens under 1024 px and reduced motion are ignored, and the card stays flat.
 * Purely visual: nothing here changes focus order, roles or what a screen reader announces.
 */
export function useTilt<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  useIsoLayoutEffect(() => {
    const el = ref.current;
    const scope = el?.closest(".dash-3d");
    if (!el || !scope) return;
    const order = Array.from(scope.querySelectorAll("[data-tilt]")).indexOf(el);
    el.style.setProperty("--i", String(Math.min(Math.max(order, 0), STAGGER_CAP)));

    const mq = window.matchMedia(TILT_QUERY);
    let frame = 0;
    const set = (rx: number, ry: number, mx: number, my: number) => {
      el.style.setProperty("--rx", `${rx.toFixed(2)}deg`);
      el.style.setProperty("--ry", `${ry.toFixed(2)}deg`);
      el.style.setProperty("--mx", `${mx.toFixed(1)}%`);
      el.style.setProperty("--my", `${my.toFixed(1)}%`);
    };
    const onMove = (e: PointerEvent) => {
      if (e.pointerType !== "mouse" || !mq.matches) return;
      // The tilted box's bounding rectangle is slightly larger than the card, but its centre is the card's
      // centre, so measure from the centre with the untransformed size.
      const r = el.getBoundingClientRect();
      const w = el.offsetWidth || r.width;
      const h = el.offsetHeight || r.height;
      const x = Math.min(1, Math.max(0, (e.clientX - (r.left + r.width / 2)) / w + 0.5));
      const y = Math.min(1, Math.max(0, (e.clientY - (r.top + r.height / 2)) / h + 0.5));
      const maxY = MAX_TILT_DEG * Math.min(1, 420 / w);
      const maxX = MAX_TILT_DEG * Math.min(1, 260 / h);
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        el.setAttribute("data-tilting", "");
        set((0.5 - y) * 2 * maxX, (x - 0.5) * 2 * maxY, x * 100, y * 100);
      });
    };
    const onLeave = () => {
      cancelAnimationFrame(frame);
      el.removeAttribute("data-tilting");
      set(0, 0, 50, 0);
    };
    el.addEventListener("pointermove", onMove);
    el.addEventListener("pointerleave", onLeave);
    mq.addEventListener("change", onLeave);
    return () => {
      cancelAnimationFrame(frame);
      el.removeEventListener("pointermove", onMove);
      el.removeEventListener("pointerleave", onLeave);
      mq.removeEventListener("change", onLeave);
    };
  }, []);
  return ref;
}

/**
 * The dashboard page's own card shell: translucent white over the page's blue-white gradient, a soft
 * blue-grey shadow — distinct from the shared `Card` (ui.tsx), which every other signed-in page keeps using
 * unchanged. Same title/actions/children API as `Card` so swapping one for the other is a drop-in change.
 * `icon` draws the same small blue icon chip before every title (a plain string or a custom node), so all
 * dashboard headers share one icon, weight and spacing. On the dashboard (`.dash-3d`) it also tilts toward the mouse and enters
 * with a short staggered rise (see useTilt); the card fills its grid cell, so cards in a row are equally tall.
 */
export function GlassCard({
  title, icon, actions, children, className = "", id,
}: {
  title?: React.ReactNode;
  icon?: IconName;
  actions?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
  /** For linking straight to this card (e.g. /admin/finance#payroll-by-month). */
  id?: string;
}) {
  const ref = useTilt<HTMLElement>();
  return (
    <section
      ref={ref}
      id={id}
      data-tilt=""
      className={`flex flex-col rounded-2xl border border-[#e5e7eb] bg-white/80 shadow-[0_10px_30px_rgba(37,99,235,0.08)] ring-1 ring-inset ring-white/60 backdrop-blur-sm ${className}`}
    >
      {(title || actions) && (
        <header className="flex min-h-15 flex-wrap items-center justify-between gap-x-3 gap-y-2 border-b border-slate-100 px-4 py-3">
          {title && (
            <h2 className="tilt-lift flex min-w-0 items-center gap-2.5 font-display text-[15px] font-bold tracking-tight text-[#0B1F4D]">
              {icon && (
                <span aria-hidden="true" className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-linear-to-br from-blue-50 to-blue-100 text-primary shadow-[inset_0_1px_0_rgba(255,255,255,0.9)] ring-1 ring-inset ring-blue-100">
                  <Icon name={icon} className="h-4 w-4" />
                </span>
              )}
              {title}
            </h2>
          )}
          {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
        </header>
      )}
      <div className="flex-1 p-4">{children}</div>
    </section>
  );
}
