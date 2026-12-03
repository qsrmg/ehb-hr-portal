"use client";

import { useState } from "react";
import { ChevronLeft, ChevronRight, Info, PieChart } from "lucide-react";
import { Spinner } from "@/components/ui";
import { GlassCard } from "./GlassCard";
import { StatusDoughnut } from "./StatusDoughnut";
import { currentMonth, fmtDate, shiftMonth, todayYmd } from "@/lib/format";
import { useApi } from "@/lib/useApi";

export type AttendanceSummary = { onTime: number; late: number; halfDay: number; absent: number; leave: number; travel: number; workingDays: number };
/** `status` already reflects an approved Attendance Update; only the corrected check-in time is separate. */
type Day = { date: string; status: string; checkIn: string | null; corrected: { checkIn: string | null } | null };
type MonthResponse = { lastImported: string | null; summary: AttendanceSummary; days: Day[] };
type YearResponse = { year: number; lastImported: string | null; summary: AttendanceSummary };

const STATUS: { key: keyof AttendanceSummary; label: string; color: string }[] = [
  { key: "onTime", label: "On time", color: "#10b981" },
  { key: "late", label: "Late", color: "#f59e0b" },
  { key: "halfDay", label: "Half day", color: "#fb923c" },
  { key: "absent", label: "Absent", color: "#ef4444" },
  { key: "leave", label: "On leave", color: "#0ea5e9" },
  { key: "travel", label: "Travel", color: "#14b8a6" },
];

const DAY_STYLE: Record<string, { label: string; bar: string }> = {
  ON_TIME: { label: "On time", bar: "bg-linear-to-t from-emerald-500 to-emerald-400" },
  LATE: { label: "Late", bar: "bg-linear-to-t from-amber-500 to-amber-400" },
  HALF_DAY: { label: "Half day", bar: "bg-linear-to-t from-orange-500 to-orange-300" },
  ABSENT: { label: "Absent", bar: "bg-linear-to-t from-red-500 to-red-400" },
  LEAVE: { label: "Leave", bar: "bg-linear-to-t from-sky-500 to-sky-400" },
  TRAVEL: { label: "Travel", bar: "bg-linear-to-t from-teal-500 to-teal-400" },
};
/** A day with nothing imported: a faint dashed outline, never a coloured or grey "fake" bar. */
const PLACEHOLDER_BAR = "border-2 border-dashed border-slate-200 bg-slate-50/50";

type Mode = "this" | "last" | "year" | "pick";
const TABS: { value: Exclude<Mode, "pick">; label: string }[] = [
  { value: "this", label: "This month" },
  { value: "last", label: "Last month" },
  { value: "year", label: "This year" },
];

/** On time + late + half day, over those plus absent. Leave and travel are shown, but never counted in the rate. */
export const attendanceRate = (s: AttendanceSummary) => {
  const present = s.onTime + s.late + s.halfDay;
  return present + s.absent ? Math.round((present / (present + s.absent)) * 100) : null;
};

const weekday = (ymd: string) => new Date(`${ymd}T00:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", timeZone: "UTC" });
const dayNo = (ymd: string) => ymd.slice(8, 10);
const fmtMonth = (ym: string) => new Date(`${ym}-01T00:00:00Z`).toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });

const sectionLabel = "mb-3 text-[11px] font-semibold uppercase tracking-wider text-slate-500";

/** A quiet secondary fact under an empty state, e.g. "Imported up to 6 Nov 2026". */
function HintChip({ children }: { children: React.ReactNode }) {
  return <span className="inline-flex items-center whitespace-nowrap rounded-full bg-slate-100 px-2.5 py-1 text-xs font-medium text-slate-600 ring-1 ring-inset ring-slate-200/70">{children}</span>;
}

/**
 * The user's own attendance: this month, last month, any month (the stepper) or this year so far, as a status
 * donut with counts and percentages, plus their last 7 working days. Everything comes from their own records
 * (/attendance/me and /attendance/me/year); days after the last attendance import are shown as dashed
 * placeholders, never filled in, and an empty period shows a message, never invented numbers.
 */
export function AttendanceAnalytics() {
  const thisMonth = currentMonth();
  const today = todayYmd();
  const [mode, setMode] = useState<Mode>("this");
  const [picked, setPicked] = useState(thisMonth);
  const month = mode === "last" ? shiftMonth(thisMonth, -1) : mode === "pick" ? picked : thisMonth;

  const selected = useApi<MonthResponse>(mode === "year" ? null : `/attendance/me?month=${month}`);
  const year = useApi<YearResponse>(mode === "year" ? "/attendance/me/year" : null);
  // The 7-day trend always looks back from today, so it may need the previous month as well.
  const cur = useApi<MonthResponse>(`/attendance/me?month=${thisMonth}`);
  const prev = useApi<MonthResponse>(`/attendance/me?month=${shiftMonth(thisMonth, -1)}`);

  const working = [...(prev.data?.days ?? []), ...(cur.data?.days ?? [])].filter((d) => d.date <= today && d.status !== "WEEKEND" && d.status !== "HOLIDAY");
  const last7 = working.slice(-7);
  const allMissing = last7.length > 0 && last7.every((d) => !DAY_STYLE[d.status]);
  const someMissing = !allMissing && last7.some((d) => !DAY_STYLE[d.status]);
  const lastImported = cur.data?.lastImported ?? null;
  const lastWorkingDay = working.at(-1)?.date ?? null;
  const stale = Boolean(cur.data && lastWorkingDay && (!lastImported || lastImported < lastWorkingDay));
  const importedChip = lastImported ? `Imported up to ${fmtDate(lastImported)}` : "No attendance imported yet";

  const summary = mode === "year" ? year.data?.summary : selected.data?.summary;
  const loading = mode === "year" ? year.loading && !year.data : selected.loading && !selected.data;
  const total = summary ? STATUS.reduce((s, x) => s + summary[x.key], 0) : 0;
  const rate = summary ? attendanceRate(summary) : null;
  const periodLabel = mode === "year" ? "this year" : mode === "this" ? "this month" : mode === "last" ? "last month" : fmtMonth(month);
  const tabIndex = TABS.findIndex((t) => t.value === mode);

  const goTo = (m: string) => {
    setPicked(m);
    setMode(m === thisMonth ? "this" : m === shiftMonth(thisMonth, -1) ? "last" : "pick");
  };
  const stepBtn = "flex h-7 w-7 items-center justify-center rounded-full text-slate-600 transition-colors hover:bg-slate-100 hover:text-[#0B1F4D]";

  return (
    <GlassCard
      title="Attendance analytics"
      icon="chart"
      actions={
        <>
          {/* Segmented control: equal-width segments, so one white indicator slides between them. */}
          <div className="relative grid grid-cols-3 rounded-full bg-slate-100 p-1 ring-1 ring-inset ring-slate-200/70" role="group" aria-label="Period">
            <span
              aria-hidden="true"
              className="absolute inset-y-1 left-1 w-[calc((100%-0.5rem)/3)] rounded-full bg-white shadow-[0_1px_2px_rgba(15,23,42,0.08),0_4px_10px_-4px_rgba(11,31,77,0.25)] ring-1 ring-slate-200/60 motion-safe:transition-[transform,opacity] motion-safe:duration-300 motion-safe:ease-out"
              style={{ transform: `translateX(${Math.max(tabIndex, 0) * 100}%)`, opacity: tabIndex < 0 ? 0 : 1 }}
            />
            {TABS.map((t) => (
              <button
                key={t.value}
                type="button"
                aria-pressed={mode === t.value}
                onClick={() => setMode(t.value)}
                className={`relative rounded-full px-3 py-1 text-xs font-bold transition-colors ${mode === t.value ? "text-[#0B1F4D]" : "text-slate-600 hover:text-[#0B1F4D]"}`}
              >
                {t.label}
              </button>
            ))}
          </div>
          {mode !== "year" && (
            <div className="flex items-center gap-0.5 rounded-full bg-white p-1 shadow-[0_1px_2px_rgba(15,23,42,0.05)] ring-1 ring-inset ring-slate-200">
              <button type="button" className={stepBtn} onClick={() => goTo(shiftMonth(month, -1))} aria-label="Previous month">
                <ChevronLeft className="h-4 w-4" aria-hidden="true" />
              </button>
              <span className="min-w-30 text-center text-sm font-semibold tabular-nums text-[#0B1F4D]" aria-live="polite">{fmtMonth(month)}</span>
              <button type="button" className={stepBtn} onClick={() => goTo(shiftMonth(month, 1))} aria-label="Next month">
                <ChevronRight className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          )}
        </>
      }
    >
      {stale && (
        <p className="mb-5 inline-flex max-w-full items-center gap-2 rounded-xl bg-amber-50 px-3 py-1.5 text-xs font-semibold text-amber-800 ring-1 ring-inset ring-amber-100" data-testid="attendance-stale">
          <Info className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>{lastImported ? `No data since ${fmtDate(lastImported)}` : "No attendance imported yet"}. Figures cover imported days only.</span>
        </p>
      )}
      <div className="grid gap-8 lg:grid-cols-2">
        <div className="flex flex-col">
          <div className={sectionLabel}>By status, {periodLabel}</div>
          {loading ? (
            <Spinner />
          ) : !summary || total === 0 ? (
            <div className="flex flex-1 items-center gap-5 rounded-2xl border border-dashed border-slate-200 bg-slate-50/50 p-5">
              <span aria-hidden="true" className="relative flex h-20 w-20 shrink-0 items-center justify-center">
                <svg viewBox="0 0 80 80" className="absolute inset-0 h-full w-full">
                  <circle cx="40" cy="40" r="33" fill="none" stroke="#e2e8f0" strokeWidth="8" strokeDasharray="5 6" />
                </svg>
                <PieChart className="h-6 w-6 text-slate-400" />
              </span>
              <div className="min-w-0">
                <p className="text-sm font-semibold text-slate-700">No attendance recorded for {periodLabel}.</p>
                <div className="mt-2"><HintChip>{importedChip}</HintChip></div>
              </div>
            </div>
          ) : (
            <div className="flex items-center gap-6">
              <StatusDoughnut
                segments={STATUS.map((s) => ({ key: s.key, label: s.label, color: s.color, value: summary[s.key] }))}
                size={144}
                strokeWidth={14}
                centerValue={rate == null ? "—" : `${rate}%`}
                centerLabel="Attendance rate"
                ariaLabel={`Attendance rate ${rate == null ? "not available" : `${rate}%`}. ${STATUS.map((s) => `${s.label} ${summary[s.key]}`).join(", ")}`}
              />
              <ul className="min-w-0 flex-1 space-y-1.5">
                {STATUS.map((s) => {
                  const count = summary[s.key];
                  return (
                    <li key={s.key} className="flex items-center justify-between gap-2 text-sm">
                      <span className="inline-flex items-center gap-1.5 font-medium text-slate-600">
                        <span className="h-2 w-2 rounded-full" style={{ background: s.color }} aria-hidden="true" />
                        {s.label}
                      </span>
                      <span className="tabular-nums text-slate-500">{count} ({Math.round((count / total) * 100)}%)</span>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}
          <p className="mt-3 text-xs leading-relaxed text-slate-500">Attendance rate is on time, late and half days over those plus absences; leave and travel are not counted.</p>
        </div>
        <div className="flex flex-col">
          <div className={sectionLabel}>Check-in, last 7 working days</div>
          {cur.loading && !cur.data ? (
            <Spinner />
          ) : last7.length === 0 ? (
            <p className="flex h-32 items-center text-sm text-slate-500">No working days to show yet.</p>
          ) : (
            <div className="relative">
              <ol className="grid grid-cols-7 gap-2" aria-label="Your last 7 working days">
                {last7.map((d, i) => {
                  const style = DAY_STYLE[d.status];
                  const checkIn = d.corrected?.checkIn ?? d.checkIn;
                  return (
                    <li key={d.date} className="flex flex-col items-center gap-1 text-center" title={`${fmtDate(d.date)}: ${style?.label ?? "No data"}${checkIn ? `, check-in ${checkIn}` : ""}`}>
                      <span className="h-4 text-[11px] font-semibold tabular-nums text-slate-600">{checkIn ?? ""}</span>
                      <span
                        className={`h-20 w-full max-w-9 rounded-lg ${style ? `bar-grow shadow-[inset_0_1px_0_rgba(255,255,255,0.35)] ${style.bar}` : PLACEHOLDER_BAR}`}
                        style={style ? ({ "--d": i } as React.CSSProperties) : undefined}
                        aria-hidden="true"
                      />
                      {!allMissing && <span className="h-4 text-[11px] font-semibold text-slate-600">{style?.label ?? ""}</span>}
                      <span className="text-[11px] text-slate-500">{weekday(d.date)} {dayNo(d.date)}</span>
                      {!style && <span className="sr-only">No data</span>}
                    </li>
                  );
                })}
              </ol>
              {allMissing && (
                <div className="pointer-events-none absolute inset-x-0 top-5 flex h-20 items-center justify-center" aria-hidden="true">
                  <span className="rounded-full bg-white px-3 py-1 text-xs font-semibold text-slate-600 shadow-[0_4px_12px_-6px_rgba(11,31,77,0.3)] ring-1 ring-slate-200">No data</span>
                </div>
              )}
              {(allMissing || someMissing) && (
                <div className="mt-3 flex flex-wrap items-center gap-2 text-xs text-slate-500">
                  <span>{allMissing ? "No check-ins imported for these days." : "Dashed days have no attendance imported yet."}</span>
                  <HintChip>{importedChip}</HintChip>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </GlassCard>
  );
}
