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
const utc = (ymd: string) => new Date(`${ymd}T00:00:00Z`);
const weekdayLong = (ymd: string) => utc(ymd).toLocaleDateString("en-GB", { weekday: "long", timeZone: "UTC" });
const monthShort = (ymd: string) => utc(ymd).toLocaleDateString("en-GB", { month: "short", timeZone: "UTC" });

const BADGE = {
  navy: "bg-[#0B1F4D] text-white",
  gold: "bg-amber-400 text-amber-950",
} as const;

/** A small calendar-page badge: the month on a coloured band, the day number large beneath it. */
function DateBadge({ date, tone }: { date: string; tone: keyof typeof BADGE }) {
  return (
    <span aria-hidden="true" className="flex w-12 shrink-0 flex-col overflow-hidden rounded-xl bg-white text-center shadow-[0_6px_14px_-8px_rgba(11,31,77,0.45)] ring-1 ring-inset ring-slate-200">
      <span className={`py-0.5 text-[10px] font-bold uppercase tracking-wider ${BADGE[tone]}`}>{monthShort(date)}</span>
      <span className="py-1 font-display text-lg font-extrabold leading-tight tabular-nums text-[#0B1F4D]">{Number(date.slice(8, 10))}</span>
    </span>
  );
}

/** Where a badge would be, for an empty row: a quiet dashed tile with the row's icon. */
function EmptyBadge({ icon: Icon }: { icon: typeof CalendarDays }) {
  return (
    <span aria-hidden="true" className="flex h-[54px] w-12 shrink-0 items-center justify-center rounded-xl border border-dashed border-slate-300 bg-slate-50/70 text-slate-400">
      <Icon className="h-5 w-5" />
    </span>
  );
}

function DaysLeft({ n }: { n: number }) {
  return <span className="inline-flex shrink-0 items-center rounded-full bg-blue-50 px-2 py-0.5 text-[11px] font-bold tabular-nums text-blue-700 ring-1 ring-inset ring-blue-100">{daysLeftLabel(n)}</span>;
}

function Row({ badge, label, children }: { badge: React.ReactNode; label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center gap-3.5">
      {badge}
      <div className="min-w-0 flex-1">
        <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">{label}</div>
        {children}
      </div>
    </div>
  );
}

const tile = "block rounded-xl border border-slate-100 bg-white/70 p-3";
const linkTile = `${tile} transition-colors hover:border-blue-100 hover:bg-blue-50/40`;

/**
 * Upcoming: the next public holiday (and the two after it, from the same holiday list the page already
 * loads), the user's own next approved training, each with a date badge and days left, plus upcoming
 * approved/pending team leave from `/leave/calendar` (naturally empty for someone with no reports;
 * company-wide for HR/Management). There is no announcements module, so no HR notices appear here. Only HR
 * gets "View all" (the holiday calendar); no other role has a page listing holidays, so no dead link.
 */
export function ComingUp({ nextHoliday, laterHolidays = [], today, canManageHolidays, training }: {
  nextHoliday: Holiday | null; laterHolidays?: Holiday[]; today: string; canManageHolidays: boolean; training: UpcomingTraining | null;
}) {
  const month = currentMonth();
  const leaveThis = useApi<LeaveRow[]>(`/leave/calendar?month=${month}`);
  const leaveNext = useApi<LeaveRow[]>(`/leave/calendar?month=${shiftMonth(month, 1)}`);

  const upcomingLeave = [...(leaveThis.data ?? []), ...(leaveNext.data ?? [])]
    .filter((l) => l.endDate >= today)
    .sort((a, b) => a.startDate.localeCompare(b.startDate))
    .slice(0, 3);

  const holidayBody = (
    <>
      <Row badge={nextHoliday ? <DateBadge date={nextHoliday.date} tone="navy" /> : <EmptyBadge icon={CalendarDays} />} label="Next public holiday">
        {nextHoliday ? (
          <>
            <div className="font-semibold leading-snug text-[#0B1F4D]">{nextHoliday.name}</div>
            <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-slate-500">
              <span>{weekdayLong(nextHoliday.date)}, {fmtDate(nextHoliday.date)}</span>
              <DaysLeft n={daysUntil(today, nextHoliday.date)} />
            </div>
          </>
        ) : (
          <>
            <p className="text-sm font-medium text-slate-600">No upcoming holiday on the calendar yet.</p>
            <p className="mt-0.5 text-xs text-slate-500">Public holidays appear here once HR adds them.</p>
          </>
        )}
      </Row>
      {laterHolidays.length > 0 && (
        <ul className="mt-3 space-y-1.5 border-t border-slate-100 pt-3" aria-label="Later public holidays">
          {laterHolidays.map((h) => (
            <li key={h.id} className="flex items-baseline justify-between gap-3 text-sm">
              <span className="min-w-0 text-slate-700">{h.name}</span>
              <span className="shrink-0 text-xs tabular-nums text-slate-500">{fmtDate(h.date)}</span>
            </li>
          ))}
        </ul>
      )}
    </>
  );

  const trainingBody = (
    <Row badge={training ? <DateBadge date={training.startDate} tone="gold" /> : <EmptyBadge icon={GraduationCap} />} label="Training">
      {training ? (
        <>
          <div className="font-semibold leading-snug text-[#0B1F4D]">{training.title}</div>
          <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-slate-500">
            <span>Starts {fmtDate(training.startDate)}</span>
            <DaysLeft n={daysUntil(today, training.startDate)} />
          </div>
        </>
      ) : (
        <>
          <p className="text-sm font-medium text-slate-600">No approved training coming up.</p>
          <p className="mt-0.5 text-xs text-slate-500">Approved training requests appear here.</p>
        </>
      )}
    </Row>
  );

  return (
    <GlassCard
      title="Upcoming"
      icon="calendar"
      actions={canManageHolidays ? <Link href="/admin/holidays" className="text-sm font-semibold text-accent hover:underline">View all</Link> : undefined}
    >
      <div className="flex h-full flex-col gap-3">
        {canManageHolidays ? <Link href="/admin/holidays" className={linkTile}>{holidayBody}</Link> : <div className={tile}>{holidayBody}</div>}

        {training ? <Link href={`/requests/${training.requestId}`} className={linkTile}>{trainingBody}</Link> : <div className={tile}>{trainingBody}</div>}

        {upcomingLeave.length > 0 && (
          <Link href="/team" className={linkTile}>
            <Row
              badge={
                <span aria-hidden="true" className="flex h-[54px] w-12 shrink-0 items-center justify-center rounded-xl bg-linear-to-br from-sky-50 to-sky-100 text-sky-700 ring-1 ring-inset ring-sky-100">
                  <Users className="h-5 w-5" />
                </span>
              }
              label="Upcoming team leave"
            >
              <ul className="mt-1 space-y-1">
                {upcomingLeave.map((l) => (
                  <li key={l.requestId} className="text-sm text-slate-700">
                    <span className="font-medium">{l.employee.fullName}</span> · {l.leaveType} · {fmtDate(l.startDate)}{l.startDate !== l.endDate ? `–${fmtDate(l.endDate)}` : ""}
                  </li>
                ))}
              </ul>
            </Row>
          </Link>
        )}
      </div>
    </GlassCard>
  );
}
