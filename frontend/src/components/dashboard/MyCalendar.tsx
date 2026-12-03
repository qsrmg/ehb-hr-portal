"use client";

import { useState } from "react";
import Link from "next/link";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { Spinner } from "@/components/ui";
import { GlassCard } from "./GlassCard";
import { currentMonth, fmtDate, shiftMonth, todayYmd } from "@/lib/format";
import { useApi } from "@/lib/useApi";

type Day = { date: string; status: string; note: string | null };
type OwnLeave = { requestId: number; status: "APPROVED" | "PENDING"; leaveType: string; startDate: string; endDate: string };

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

/**
 * The user's own month: today, public holidays, and their own leave (approved solid, pending dashed). A
 * leave day opens My leave; a holiday opens the holiday calendar for HR (others have no holiday page, so it
 * is not a link for them); any other day opens Attendance for that month.
 */
export function MyCalendar({ canManageHolidays }: { canManageHolidays: boolean }) {
  const [month, setMonth] = useState(currentMonth());
  const today = todayYmd();
  const days = useApi<{ days: Day[] }>(`/attendance/me?month=${month}`);
  const leave = useApi<OwnLeave[]>(`/leave/calendar?month=${month}&mine=1`);

  const [y, m] = month.split("-").map(Number) as [number, number];
  const label = new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString("en-GB", { month: "short", year: "numeric", timeZone: "UTC" });
  const first = new Date(Date.UTC(y, m - 1, 1));
  const lead = (first.getUTCDay() + 6) % 7; // Monday first
  const daysInMonth = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const byDate = new Map((days.data?.days ?? []).map((d) => [d.date, d]));
  const leaveOn = (date: string) => (leave.data ?? []).find((l) => l.startDate <= date && l.endDate >= date) ?? null;

  const cells: (string | null)[] = [...Array(lead).fill(null), ...Array.from({ length: daysInMonth }, (_, i) => `${month}-${String(i + 1).padStart(2, "0")}`)];

  return (
    <GlassCard
      title="My calendar"
      icon="calendar"
      actions={
        <div className="flex items-center gap-0.5 rounded-full bg-white p-1 shadow-[0_1px_2px_rgba(15,23,42,0.05)] ring-1 ring-inset ring-slate-200">
          <button type="button" onClick={() => setMonth(shiftMonth(month, -1))} aria-label="Previous month" className="flex h-7 w-7 items-center justify-center rounded-full text-slate-600 transition-colors hover:bg-slate-100 hover:text-[#0B1F4D]"><ChevronLeft className="h-4 w-4" aria-hidden="true" /></button>
          <span className="min-w-20 text-center text-sm font-semibold tabular-nums text-[#0B1F4D]" aria-live="polite">{label}</span>
          <button type="button" onClick={() => setMonth(shiftMonth(month, 1))} aria-label="Next month" className="flex h-7 w-7 items-center justify-center rounded-full text-slate-600 transition-colors hover:bg-slate-100 hover:text-[#0B1F4D]"><ChevronRight className="h-4 w-4" aria-hidden="true" /></button>
        </div>
      }
    >
      {days.loading && !days.data ? (
        <Spinner />
      ) : days.error ? (
        <p className="text-sm text-slate-500">{days.error}</p>
      ) : (
        <>
          <div className="grid grid-cols-7 gap-1 text-center text-xs font-semibold text-slate-500">
            {WEEKDAYS.map((d) => <div key={d} className="py-1">{d}</div>)}
          </div>
          <div className="grid grid-cols-7 gap-1 text-center text-sm">
            {cells.map((date, i) => {
              if (!date) return <div key={`blank-${i}`} />;
              const day = byDate.get(date);
              const holiday = day?.status === "HOLIDAY" ? day.note ?? "Public holiday" : null;
              const own = leaveOn(date);
              const isToday = date === today;
              const tone = isToday
                ? "bg-primary font-bold text-white"
                : holiday
                  ? "bg-rose-100 font-semibold text-rose-700"
                  : own?.status === "APPROVED"
                    ? "bg-sky-100 font-semibold text-sky-800"
                    : own
                      ? "border border-dashed border-sky-500 font-semibold text-sky-800"
                      : day?.status === "WEEKEND" ? "text-slate-400" : "text-slate-700";
              const title = [fmtDate(date), holiday, own && `${own.leaveType} (${own.status === "APPROVED" ? "approved" : "pending"})`].filter(Boolean).join(" · ");
              const href = own ? "/leave" : holiday ? (canManageHolidays ? "/admin/holidays" : null) : `/attendance?month=${month}`;
              const cls = `flex h-8 items-center justify-center rounded-full ${tone}`;
              return href ? (
                <Link key={date} href={href} title={title} aria-label={title} className={`${cls} transition hover:ring-2 hover:ring-primary/30`}>
                  {Number(date.slice(8))}
                </Link>
              ) : (
                <span key={date} title={title} aria-label={title} className={cls}>{Number(date.slice(8))}</span>
              );
            })}
          </div>
          <ul className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-500">
            <li className="inline-flex items-center gap-1.5"><span className="h-3 w-3 rounded-full bg-primary" aria-hidden="true" />Today</li>
            <li className="inline-flex items-center gap-1.5"><span className="h-3 w-3 rounded-full bg-rose-100 ring-1 ring-rose-300" aria-hidden="true" />Public holiday</li>
            <li className="inline-flex items-center gap-1.5"><span className="h-3 w-3 rounded-full bg-sky-100 ring-1 ring-sky-300" aria-hidden="true" />My leave</li>
            <li className="inline-flex items-center gap-1.5"><span className="h-3 w-3 rounded-full border border-dashed border-sky-500" aria-hidden="true" />Leave pending approval</li>
          </ul>
        </>
      )}
    </GlassCard>
  );
}
