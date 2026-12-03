"use client";

import Link from "next/link";
import type { LucideIcon } from "lucide-react";
import { CountUp } from "@/components/landing/motion";
import { Icon as LineIcon } from "@/components/icons";
import { useTilt } from "./GlassCard";

/**
 * Per tone: the icon chip (a gradient in the card's own colour, a white inner highlight along the top edge
 * and a soft coloured glow beneath), the thin accent along the card's top, and the hover border. The icon is
 * decorative; every piece of text sits on the white card in navy or slate-500/600 (at least 4.5:1).
 */
const TONE: Record<string, { chip: string; accent: string; hover: string }> = {
  primary: {
    chip: "from-blue-500 to-blue-700 text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.35),0_8px_16px_-8px_rgba(37,99,235,0.7)]",
    accent: "from-blue-500/0 via-blue-500 to-blue-500/0",
    hover: "hover:border-blue-200",
  },
  sun: {
    chip: "from-amber-300 to-amber-500 text-amber-950 shadow-[inset_0_1px_0_rgba(255,255,255,0.5),0_8px_16px_-8px_rgba(245,183,0,0.8)]",
    accent: "from-amber-400/0 via-amber-400 to-amber-400/0",
    hover: "hover:border-amber-200",
  },
  emerald: {
    chip: "from-emerald-400 to-emerald-600 text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.35),0_8px_16px_-8px_rgba(16,185,129,0.7)]",
    accent: "from-emerald-500/0 via-emerald-500 to-emerald-500/0",
    hover: "hover:border-emerald-200",
  },
  red: {
    chip: "from-rose-400 to-red-600 text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.35),0_8px_16px_-8px_rgba(239,68,68,0.7)]",
    accent: "from-red-500/0 via-red-500 to-red-500/0",
    hover: "hover:border-red-200",
  },
  violet: {
    chip: "from-violet-500 to-indigo-600 text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.35),0_8px_16px_-8px_rgba(124,58,237,0.7)]",
    accent: "from-violet-500/0 via-violet-500 to-violet-500/0",
    hover: "hover:border-violet-200",
  },
};

/**
 * One premium KPI card. `value` is the real number from the backend; when it's `null` (the data does not
 * apply to this user's role, e.g. HR-only stats for a regular employee) a plain "Not shown for your role"
 * state is used instead of a fabricated number. The count-up only plays once, when the card first has a
 * real value to show (see CountUp — it fires once on first appearing in view, and skips itself under
 * prefers-reduced-motion). No chart or sparkline here, decorative or otherwise: this card has no genuine
 * small time series behind it. On the dashboard it tilts toward the mouse and enters with the other cards
 * (useTilt, globals.css `.dash-3d`); the icon chip lifts forward while it tilts.
 *
 * Hierarchy: a small muted label, the number large in tabular figures (navy), then one soft caption line.
 */
export function KpiCard({
  label, value, icon: Icon, tone = "primary", hint, href, unavailable, unavailableMuted,
}: {
  label: string;
  value: number | null;
  icon: LucideIcon;
  tone?: keyof typeof TONE;
  hint?: string;
  href?: string;
  unavailable?: string;
  /** For a known-stale state (e.g. "No data since …") rather than a plain not-applicable/no-data message. */
  unavailableMuted?: boolean;
}) {
  const ref = useTilt<HTMLDivElement>();
  const t = TONE[tone] ?? TONE.primary!;
  const body = (
    <div
      ref={ref}
      data-tilt=""
      className={`group relative flex h-full min-h-[116px] items-center gap-4 rounded-2xl border border-[#e5e7eb] bg-white/85 px-5 py-4 shadow-[0_1px_2px_rgba(15,23,42,0.04),0_10px_28px_-12px_rgba(11,31,77,0.18)] ring-1 ring-inset ring-white/70 backdrop-blur-sm transition-colors duration-200 ${
        href ? t.hover : ""
      }`}
    >
      {/* Thin top accent in the card's own colour, fading out towards the corners. */}
      <span aria-hidden="true" className={`pointer-events-none absolute inset-x-5 top-0 h-[3px] rounded-b-full bg-linear-to-r ${t.accent}`} />
      <span className={`tilt-lift flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-linear-to-br ring-1 ring-inset ring-white/20 ${t.chip}`}>
        <Icon className="h-[22px] w-[22px]" aria-hidden="true" />
      </span>
      <div className="min-w-0 flex-1">
        <div className="truncate text-[13px] font-medium text-slate-500">{label}</div>
        <div data-testid="kpi-value" className="mt-0.5 truncate font-display text-[32px] font-extrabold leading-tight tracking-tight tabular-nums text-[#0B1F4D]">
          {value == null ? (
            <span className={`block truncate py-1.5 text-[15px] leading-snug tracking-normal ${unavailableMuted ? "font-medium text-slate-500" : "font-semibold text-slate-600"}`}>
              {unavailable ?? "Not shown for your role"}
            </span>
          ) : (
            <CountUp value={value} />
          )}
        </div>
        {hint && <div className="mt-0.5 truncate text-xs text-slate-500">{hint}</div>}
      </div>
      {href && (
        <span aria-hidden="true" className="flex h-8 w-8 shrink-0 items-center justify-center self-center rounded-full bg-slate-50 text-slate-400 opacity-0 transition-opacity duration-200 group-hover:opacity-100 [a:focus-visible_&]:opacity-100">
          <LineIcon name="arrowRight" className="h-4 w-4" />
        </span>
      )}
    </div>
  );
  return href ? (
    <Link href={href} className="block h-full rounded-2xl focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary">
      {body}
    </Link>
  ) : (
    body
  );
}
