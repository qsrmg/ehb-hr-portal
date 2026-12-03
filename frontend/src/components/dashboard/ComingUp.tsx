"use client";

import Link from "next/link";
import { CalendarDays, GraduationCap, Users } from "lucide-react";
import { fmtDate, currentMonth, shiftMonth } from "@/lib/format";
import { useApi } from "@/lib/useApi";
import { GlassCard } from "./GlassCard";

export type Holiday = { id: number; date: string; name: string };
type LeaveRow = { requestId: number; status: string; employee: { id: number; fullName: string; code: string }; leaveType: string; startDate: string; endDate: string; days: number };

export type UpcomingTraining = { requestId: number; title: string; startDate: string };

const daysUntil = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
const daysLeftLabel = (n: number) => (n === 0 ? "Today" : n === 1 ? "Tomorrow" : `${n} days left`);

function DaysLeft({ n }: { n: number }) {
  return <span className="ml-auto shrink-0 self-center rounded-full bg-slate-100 px-2.5 py-1 text-xs font-bold tabular-nums text-slate-600">{daysLeftLabel(n)}</span>;
}

/**
 * Upcoming: the next public holiday and the user's own next approved training, each with days left, plus
 * upcoming approved/pending team leave from `/leave/calendar` (naturally empty for someone with no reports;
 * company-wide for HR/Management). There is no announcements module, so no HR notices appear here. Only HR
 * gets "View all" (the holiday calendar); no other role has a page listing holidays, so no dead link.
 */
export function ComingUp({ nextHoliday, today, canManageHolidays, training }: { nextHoliday: Holiday | null; today: string; canManageHolidays: boolean; training: UpcomingTraining | null }) {
  const month = currentMonth();
  const leaveThis = useApi<LeaveRow[]>(`/leave/calendar?month=${month}`);
  const leaveNext = useApi<LeaveRow[]>(`/leave/calendar?month=${shiftMonth(month, 1)}`);

  const upcomingLeave = [...(leaveThis.data ?? []), ...(leaveNext.data ?? [])]
    .filter((l) => l.endDate >= today)
    .sort((a, b) => a.startDate.localeCompare(b.startDate))
    .slice(0, 3);

  const holidayRow = (
    <div className="flex items-start gap-3">
      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-violet-50 text-violet-700">
        <CalendarDays className="h-5 w-5" aria-hidden="true" />
      </span>
      <div>
        <div className="text-sm font-semibold text-slate-600">Next public holiday</div>
        {nextHoliday ? (
          <div className="font-bold text-charcoal">{nextHoliday.name} · {fmtDate(nextHoliday.date)}</div>
        ) : (
          <p className="text-sm text-slate-500">No upcoming holiday on the calendar yet.</p>
        )}
      </div>
      {nextHoliday && <DaysLeft n={daysUntil(today, nextHoliday.date)} />}
    </div>
  );

  const trainingRow = (
    <div className="flex items-start gap-3">
      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-amber-50 text-amber-700">
        <GraduationCap className="h-5 w-5" aria-hidden="true" />
      </span>
      <div className="min-w-0">
        <div className="text-sm font-semibold text-slate-600">Training</div>
        {training ? (
          <div className="font-bold text-charcoal">{training.title} · {fmtDate(training.startDate)}</div>
        ) : (
          <p className="text-sm text-slate-500">No approved training coming up.</p>
        )}
      </div>
      {training && <DaysLeft n={daysUntil(today, training.startDate)} />}
    </div>
  );

  return (
    <GlassCard
      title="Upcoming"
      icon="calendar"
      actions={canManageHolidays ? <Link href="/admin/holidays" className="text-sm font-semibold text-accent hover:underline">View all</Link> : undefined}
    >
      <div className="space-y-5">
        {canManageHolidays ? (
          <Link href="/admin/holidays" className="-m-2 block rounded-xl p-2 transition hover:bg-slate-50">{holidayRow}</Link>
        ) : (
          holidayRow
        )}

        {training ? (
          <Link href={`/requests/${training.requestId}`} className="-m-2 block rounded-xl border-t border-slate-100 p-2 pt-4 transition hover:bg-slate-50">
            {trainingRow}
          </Link>
        ) : (
          <div className="border-t border-slate-100 pt-4">{trainingRow}</div>
        )}

        {upcomingLeave.length > 0 && (
          <Link href="/team" className="-m-2 block rounded-xl border-t border-slate-100 p-2 pt-4 transition hover:bg-slate-50">
            <div className="flex items-start gap-3">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-sky-50 text-sky-700">
                <Users className="h-5 w-5" aria-hidden="true" />
              </span>
              <div className="min-w-0 flex-1">
                <div className="text-sm font-semibold text-slate-600">Upcoming team leave</div>
                <ul className="mt-1 space-y-1">
                  {upcomingLeave.map((l) => (
                    <li key={l.requestId} className="text-sm text-slate-700">
                      <span className="font-medium">{l.employee.fullName}</span> · {l.leaveType} · {fmtDate(l.startDate)}{l.startDate !== l.endDate ? `–${fmtDate(l.endDate)}` : ""}
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          </Link>
        )}
      </div>
    </GlassCard>
  );
}
