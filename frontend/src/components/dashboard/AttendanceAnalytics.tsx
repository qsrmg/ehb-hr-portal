"use client";

import { useState } from "react";
import { Spinner } from "@/components/ui";
import { GlassCard } from "./GlassCard";
import { MonthPicker } from "@/components/AttendanceMonth";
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
  ON_TIME: { label: "On time", bar: "bg-emerald-500" },
  LATE: { label: "Late", bar: "bg-amber-500" },
  HALF_DAY: { label: "Half day", bar: "bg-orange-400" },
  ABSENT: { label: "Absent", bar: "bg-red-500" },
  LEAVE: { label: "Leave", bar: "bg-sky-500" },
  TRAVEL: { label: "Travel", bar: "bg-teal-500" },
  NO_DATA: { label: "No data", bar: "bg-slate-200" },
};

type Mode = "this" | "last" | "year" | "pick";

/** On time + late + half day, over those plus absent. Leave and travel are shown, but never counted in the rate. */
export const attendanceRate = (s: AttendanceSummary) => {
  const present = s.onTime + s.late + s.halfDay;
  return present + s.absent ? Math.round((present / (present + s.absent)) * 100) : null;
};

const weekday = (ymd: string) => new Date(`${ymd}T00:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", timeZone: "UTC" });
const dayNo = (ymd: string) => ymd.slice(8, 10);

/**
 * The user's own attendance: this month, last month, any month (picker) or this year so far, as a status
 * donut with counts and percentages, plus their last 7 working days. Everything comes from their own records
 * (/attendance/me and /attendance/me/year); days after the last attendance import are shown as "No data",
 * never filled in.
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
  const lastImported = cur.data?.lastImported ?? null;
  const lastWorkingDay = working.at(-1)?.date ?? null;
  const staleNote = cur.data && lastWorkingDay && (!lastImported || lastImported < lastWorkingDay)
    ? (lastImported ? `No data since ${fmtDate(lastImported)}` : "No attendance imported yet")
    : null;

  const summary = mode === "year" ? year.data?.summary : selected.data?.summary;
  const loading = mode === "year" ? year.loading && !year.data : selected.loading && !selected.data;
  const total = summary ? STATUS.reduce((s, x) => s + summary[x.key], 0) : 0;
  const rate = summary ? attendanceRate(summary) : null;
  const periodLabel = mode === "year" ? "this year" : mode === "this" ? "this month" : mode === "last" ? "last month" : fmtMonth(month);

  const tab = (value: Mode, label: string) => (
    <button
      type="button"
      aria-pressed={mode === value}
      onClick={() => setMode(value)}
      className={`rounded-full px-3 py-1 text-xs font-bold transition ${mode === value ? "bg-primary text-white shadow-sm" : "text-slate-600 hover:bg-white hover:text-charcoal"}`}
    >
      {label}
    </button>
  );

  return (
    <GlassCard
      title="Attendance analytics"
      icon="chart"
      actions={
        <>
          <div className="flex gap-1 rounded-full bg-slate-100 p-1" role="group" aria-label="Period">
            {tab("this", "This month")}
            {tab("last", "Last month")}
            {tab("year", "This year")}
          </div>
          {mode !== "year" && <MonthPicker month={month} onChange={(m) => { setPicked(m); setMode(m === thisMonth ? "this" : m === shiftMonth(thisMonth, -1) ? "last" : "pick"); }} />}
        </>
      }
    >
      {staleNote && (
        <p className="mb-4 rounded-lg bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-500" data-testid="attendance-stale">
          {staleNote}. Figures below cover imported days only.
        </p>
      )}
      <div className="grid gap-8 lg:grid-cols-2">
        <div>
          <div className="mb-3 text-sm font-semibold text-slate-600">By status, {periodLabel}</div>
          {loading ? (
            <Spinner />
          ) : !summary || total === 0 ? (
            <p className="flex h-32 items-center text-sm text-slate-500">No attendance recorded for this period.</p>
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
          <p className="mt-3 text-xs text-slate-500">Attendance rate is on time, late and half days over those plus absences; leave and travel are not counted.</p>
        </div>
        <div>
          <div className="mb-3 text-sm font-semibold text-slate-600">Check-in, last 7 working days</div>
          {cur.loading && !cur.data ? (
            <Spinner />
          ) : last7.length === 0 ? (
            <p className="flex h-32 items-center text-sm text-slate-500">No working days to show yet.</p>
          ) : (
            <ol className="grid grid-cols-7 gap-2" aria-label="Your last 7 working days">
              {last7.map((d) => {
                const status = d.status;
                const style = DAY_STYLE[status] ?? DAY_STYLE.NO_DATA!;
                const checkIn = d.corrected?.checkIn ?? d.checkIn;
                return (
                  <li key={d.date} className="flex flex-col items-center gap-1 text-center" title={`${fmtDate(d.date)}: ${style.label}${checkIn ? `, check-in ${checkIn}` : ""}`}>
                    <span className="h-4 text-[11px] font-semibold tabular-nums text-slate-600">{checkIn ?? ""}</span>
                    <span className={`h-20 w-full max-w-9 rounded-md ${style.bar}`} aria-hidden="true" />
                    <span className={`text-[11px] font-semibold ${status === "NO_DATA" ? "text-slate-400" : "text-slate-600"}`}>{style.label}</span>
                    <span className="text-[11px] text-slate-500">{weekday(d.date)} {dayNo(d.date)}</span>
                  </li>
                );
              })}
            </ol>
          )}
        </div>
      </div>
    </GlassCard>
  );
}

const fmtMonth = (ym: string) => new Date(`${ym}-01T00:00:00Z`).toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });
