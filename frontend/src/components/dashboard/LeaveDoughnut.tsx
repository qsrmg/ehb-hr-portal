"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Empty } from "@/components/ui";
import { GlassCard } from "./GlassCard";

export type LeaveBalance = { leaveTypeId: number; name: string; code: string; available: number | null; entitled: number; carriedForward: number; pending: number };

// Blue/gold (the EHB brand pair) plus purple and teal for additional leave types, as requested; anything
// beyond these four categories cycles back through the same palette rather than inventing new colours.
const PALETTE: Record<string, string> = { AL: "#2563eb", CL: "#f5b700", SL: "#8b5cf6", ML: "#14b8a6", PL: "#14b8a6" };
const FALLBACK = ["#2563eb", "#f5b700", "#8b5cf6", "#14b8a6", "#64748b"];
const colorFor = (code: string, i: number) => PALETTE[code] ?? FALLBACK[i % FALLBACK.length]!;

/**
 * Each segment's size is the employee's *remaining* days for that leave type, as a share of their total
 * remaining days across every type that carries a quota — entitlement and days-used are shown separately
 * (the legend) but never blended into the segment math itself, so no percentage here mixes those up.
 */
export function LeaveDoughnut({ balances }: { balances: LeaveBalance[] }) {
  const rows = balances.filter((b) => b.available != null);
  const total = rows.reduce((s, b) => s + (b.available ?? 0), 0);
  // The centre shows only the Annual Leave balance, never a sum across different leave types (misleading,
  // since a day of Sick Leave and a day of Annual Leave are not interchangeable).
  const annual = rows.find((b) => b.code === "AL") ?? null;
  const size = 144;
  const strokeWidth = 18;
  const r = (size - strokeWidth) / 2;
  const c = 2 * Math.PI * r;

  const [animated, setAnimated] = useState(0); // 0..1, how much of the final arcs to show
  useEffect(() => {
    const id = requestAnimationFrame(() => setAnimated(1));
    return () => cancelAnimationFrame(id);
  }, [total]);

  const segments = rows.reduce<{ cumulative: number; list: Array<LeaveBalance & { color: string; frac: number; startFrac: number }> }>(
    (acc, b, i) => {
      const value = b.available ?? 0;
      const frac = total ? value / total : 0;
      const startFrac = total ? acc.cumulative / total : 0;
      return { cumulative: acc.cumulative + value, list: [...acc.list, { ...b, color: colorFor(b.code, i), frac, startFrac }] };
    },
    { cumulative: 0, list: [] },
  ).list;

  return (
    <GlassCard title="Leave balance" icon="layers" actions={<Link href="/leave" className="text-sm font-semibold text-accent hover:underline">Details</Link>}>
      {rows.length === 0 ? (
        <Empty>No leave quotas apply to your record.</Empty>
      ) : (
        <div className="flex h-full flex-col items-center justify-center gap-5 sm:flex-row">
          <div className="relative shrink-0" style={{ width: size, height: size }}>
            <svg width={size} height={size} className="-rotate-90" aria-hidden="true">
              <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--color-track)" strokeWidth={strokeWidth} />
              {segments.map((s) => (
                <circle
                  key={s.leaveTypeId}
                  cx={size / 2}
                  cy={size / 2}
                  r={r}
                  fill="none"
                  stroke={s.color}
                  strokeWidth={strokeWidth}
                  strokeDasharray={`${s.frac * c * animated} ${c}`}
                  strokeDashoffset={-s.startFrac * c}
                  className="motion-safe:transition-[stroke-dasharray] motion-safe:duration-[1100ms] motion-safe:ease-out"
                >
                  <title>{`${s.name}: ${s.available} day${s.available === 1 ? "" : "s"} left`}</title>
                </circle>
              ))}
            </svg>
            <div className="absolute inset-0 flex flex-col items-center justify-center">
              {annual && (
                <>
                  <span className="text-2xl font-extrabold tabular-nums text-charcoal">{annual.available}</span>
                  <span className="text-xs font-medium text-slate-500">Annual leave</span>
                </>
              )}
            </div>
          </div>
          <div className="w-full min-w-0 space-y-3">
            {segments.map((s) => {
              const entitledTotal = s.entitled + s.carriedForward;
              const usedPct = entitledTotal ? Math.min(100, ((entitledTotal - (s.available ?? 0)) / entitledTotal) * 100) : 0;
              return (
                <Link key={s.leaveTypeId} href="/leave" className="-mx-2 block rounded-lg px-2 py-0.5 transition hover:bg-slate-50">
                  <div className="flex items-baseline justify-between gap-2 text-sm">
                    <span className="inline-flex min-w-0 items-center gap-1.5 font-semibold text-slate-700">
                      <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: s.color }} aria-hidden="true" />
                      <span className="wrap-break-word">{s.name}</span>
                    </span>
                    <span className="shrink-0 text-xs tabular-nums text-slate-500">{s.available} of {entitledTotal} days left</span>
                  </div>
                  {s.pending > 0 && <div className="text-xs text-slate-500">{s.pending} pending</div>}
                  <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-slate-100">
                    <div
                      className="h-full w-full origin-left rounded-full motion-safe:transition-transform motion-safe:duration-[1100ms] motion-safe:ease-out"
                      style={{ transform: `scaleX(${(animated * usedPct) / 100})`, background: s.color }}
                    />
                  </div>
                </Link>
              );
            })}
          </div>
        </div>
      )}
    </GlassCard>
  );
}
