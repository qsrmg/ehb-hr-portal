"use client";

import { useState } from "react";
import Link from "next/link";
import { Calendar as CalendarIcon, CheckSquare, ClipboardList, LogOut, ShieldAlert, TrendingUp, UserCheck, Users } from "lucide-react";
import { Alert, EmptyState, Spinner } from "@/components/ui";
import { Icon } from "@/components/icons";
import { GlassCard } from "@/components/dashboard/GlassCard";
import { KpiCard } from "@/components/dashboard/KpiCard";
import { AttendanceAnalytics, type AttendanceDay, type AttendanceSummary } from "@/components/dashboard/AttendanceAnalytics";
import { ComingUp, type Holiday } from "@/components/dashboard/ComingUp";
import { LeaveDoughnut, type LeaveBalance } from "@/components/dashboard/LeaveDoughnut";
import { RequestsPanel, type RequestRow } from "@/components/dashboard/RequestsPanel";
import { RecentActivity } from "@/components/dashboard/RecentActivity";
import { DashboardHeader } from "@/components/dashboard/DashboardHeader";
import { hasRole, useAuth, type User } from "@/lib/auth";
import { download, post } from "@/lib/api";
import { useApi } from "@/lib/useApi";
import { currentMonth, fmtDate, fmtDateTime, fmtMoney, MONTH_NAMES } from "@/lib/format";

// Premium dashboard: a white, card-based redesign of the same real data the previous dashboard showed
// (nothing here is demonstration/hardcoded data — see the API calls below). The top navigation and every other
// signed-in page keep the existing dark theme; this page alone switches to light, premium cards, consistent
// with how Attendance/Leave/Team etc. already render their own content as white cards on the dark shell.

type Dashboard = {
  today: string;
  todayAttendance: { checkIn: string | null; checkOut: string | null; status: string } | null;
  month: { name: string; year: number; lastImported: string | null; summary: AttendanceSummary & { leave: number; travel: number } };
  balances: (LeaveBalance & { hasQuota: boolean; used: number })[];
  myPending: { id: number; title: string; typeLabel: string; status: string; currentStepLabel: string | null; createdAt: string }[];
  recent: RequestRow[];
  tasks: { requestId: number; type: string; title: string; typeLabel: string; step: string; employee: string; pendingSince: string }[];
  latestPayslip: { id: number; monthName: string; month: number; year: number; netPay: number } | null;
  rules: { lateAfter: string; payslipsDueDay: number; annualCarryForwardMax: number | null };
  hr: { lateWarningsThisMonth: number; activeEmployees: number; onLeaveToday: number } | null;
  team: { onLeaveToday: number } | null;
  unreadNotifications: number;
  myTasks: { toDo: number; inProgress: number };
  loan: { requestId: number; outstandingBalance: number } | null;
};

type MonthAttendance = { summary: AttendanceSummary; days: AttendanceDay[]; rules: { lateAfter: string } };

const isApprover = (u: User) => u.hasTeam || u.roles.some((r) => r !== "EMPLOYEE");
/** Simple requests can be approved from the dashboard; the rest open the request (they need more than a click). */
const QUICK_APPROVE = new Set(["LEAVE", "ATTENDANCE_UPDATE"]);

/** 1 -> 1st, 2 -> 2nd, 5 -> 5th */
const ordinal = (n: number) => `${n}${[11, 12, 13].includes(n % 100) ? "th" : ({ 1: "st", 2: "nd", 3: "rd" } as Record<number, string>)[n % 10] ?? "th"}`;

/** "09:25" -> "9:25 AM" */
function clock(hm: string | null) {
  if (!hm) return null;
  const [h, m] = hm.split(":").map(Number) as [number, number];
  return `${String(h % 12 || 12).padStart(2, "0")}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
}

/** Walks back from `from` (inclusive) to the most recent day that is neither a weekend nor a holiday. */
function mostRecentWorkingDay(from: string, holidays: Set<string>): string {
  const d = new Date(`${from}T00:00:00Z`);
  for (;;) {
    const day = d.getUTCDay();
    const s = d.toISOString().slice(0, 10);
    if (day !== 0 && day !== 6 && !holidays.has(s)) return s;
    d.setUTCDate(d.getUTCDate() - 1);
  }
}

// Every possible count of KPI cards (2 for an employee; +1 for an approver; +1 for a Line Manager/HOD's
// team card; +3 for HR's three cards — HR and team are mutually exclusive, see dashboard.ts), each mapped
// to column counts that divide it evenly at every breakpoint, so no row is ever left with an orphan card.
const KPI_GRID_COLS: Record<number, string> = {
  2: "sm:grid-cols-2",
  3: "sm:grid-cols-3",
  4: "sm:grid-cols-2 lg:grid-cols-4",
  6: "sm:grid-cols-2 lg:grid-cols-3",
};

const outline = "inline-flex items-center justify-center rounded-lg border border-slate-300 px-4 py-2 text-sm font-bold text-charcoal transition duration-200 motion-safe:hover:-translate-y-0.5 hover:border-slate-400 hover:bg-slate-50";
const primaryBtn = "inline-flex items-center justify-center rounded-lg bg-primary px-4 py-2 text-sm font-bold text-white shadow-[0_10px_24px_-12px_rgba(37,99,235,.55)] transition duration-200 motion-safe:hover:-translate-y-0.5 hover:bg-primary-hover";

export default function DashboardPage() {
  const { user } = useAuth();
  const { data, error, loading, reload } = useApi<Dashboard>("/dashboard");
  const [month, setMonth] = useState(currentMonth());
  const monthData = useApi<MonthAttendance>(`/attendance/me?month=${month}`);
  const myExit = useApi<{ id: number; status: string } | null>("/exits/mine");
  const thisYear = new Date().getFullYear();
  const holidaysThis = useApi<Holiday[]>(`/holidays?year=${thisYear}`);
  const holidaysNext = useApi<Holiday[]>(`/holidays?year=${thisYear + 1}`);
  const [acting, setActing] = useState<number | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  if (loading && !data) return <Spinner />;
  if (error || !data || !user) return <Alert>{error}</Alert>;

  const holidays = [...(holidaysThis.data ?? []), ...(holidaysNext.data ?? [])];
  const nextHoliday = holidays.filter((h) => h.date >= data.today).sort((a, b) => a.date.localeCompare(b.date))[0] ?? null;
  const lastImported = data.month.lastImported;
  const checkInLabel = clock(data.todayAttendance?.checkIn ?? null);
  const dataStale = !checkInLabel && (!lastImported || lastImported < mostRecentWorkingDay(data.today, new Set(holidays.map((h) => h.date))));
  const inTimeUnavailable = checkInLabel
    ?? (dataStale ? (lastImported ? `No data since ${fmtDate(lastImported)}` : "No data imported yet") : "No check-in yet");

  const approver = isApprover(user);
  const kpiCount = 2 + (approver ? 1 : 0) + (data.team ? 1 : 0) + (data.hr ? 3 : 0);
  const quota = data.balances.filter((b) => b.hasQuota);
  const monthSummary = monthData.data?.summary;
  const monthTotal = monthSummary ? monthSummary.onTime + monthSummary.late + monthSummary.halfDay + monthSummary.absent : 0;
  const monthInsight = !monthSummary || monthTotal === 0
    ? "No attendance recorded yet this month."
    : (() => {
        const onTimePct = Math.round((monthSummary.onTime / monthTotal) * 100);
        const lateNote = monthSummary.late ? `, with ${monthSummary.late} late arrival${monthSummary.late === 1 ? "" : "s"}` : "";
        return `Attendance is ${onTimePct}% on-time this month${lateNote}.`;
      })();
  const nextPayslip = (() => {
    if (!data.latestPayslip) return null;
    const m = data.latestPayslip.month === 12 ? 1 : data.latestPayslip.month + 1;
    const y = data.latestPayslip.month === 12 ? data.latestPayslip.year + 1 : data.latestPayslip.year;
    return `${MONTH_NAMES[m - 1]} ${y}`;
  })();

  const quickApprove = async (requestId: number) => {
    setActing(requestId);
    setActionError(null);
    try {
      await post(`/requests/${requestId}/approve`, {});
      await reload();
    } catch (err) {
      setActionError((err as Error).message);
    } finally {
      setActing(null);
    }
  };

  return (
    <div className="relative isolate">
      {/* A couple of soft blurred blobs behind the banner only — the page background itself is AppShell's
          full-bleed gradient, shared by every signed-in page. */}
      <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 top-0 h-[320px] overflow-hidden">
        <div className="absolute -top-16 right-0 h-80 w-80 rounded-full bg-blue-200/30 blur-3xl" />
        <div className="absolute -left-20 top-1/3 h-64 w-64 rounded-full bg-sky-100/40 blur-3xl" />
      </div>
      <div className="relative space-y-5">
      <DashboardHeader
        user={user}
        today={data.today}
        latestPayslipId={data.latestPayslip?.id ?? null}
        onDownloadPayslip={() => download(`/payroll/payslips/${data.latestPayslip!.id}/pdf`, `payslip-${data.latestPayslip!.year}-${data.latestPayslip!.month}.pdf`)}
        activeEmployees={data.hr?.activeEmployees}
        summary={{ pendingRequests: data.myPending.length, tasksDue: data.myTasks.toDo + data.myTasks.inProgress, nextHoliday }}
      />

      {/* KPI cards: only ever real, role-appropriate data — see KpiCard for the "not shown for your role" rule. */}
      <div className={`grid gap-4 ${KPI_GRID_COLS[kpiCount] ?? "sm:grid-cols-2"}`}>
        <KpiCard
          label="Today's in-time"
          value={null}
          unavailable={inTimeUnavailable}
          unavailableMuted={dataStale}
          icon={CheckSquare}
          tone="primary"
          href={!lastImported && hasRole(user, "HR") ? "/admin/attendance" : "/attendance"}
          hint={data.todayAttendance ? `Arriving after ${clock(data.rules.lateAfter)?.replace(/^0/, "")} counts as Late` : lastImported ? `Imported up to ${lastImported}` : hasRole(user, "HR") ? "Not imported yet — import attendance" : "No attendance imported yet"}
        />
        <KpiCard label="My pending requests" value={data.myPending.length} icon={ClipboardList} tone="violet" href="/requests?status=PENDING" hint={data.myPending[0]?.currentStepLabel ? `Waiting with ${data.myPending[0].currentStepLabel}` : undefined} />
        {approver && <KpiCard label="Waiting for your approval" value={data.tasks.length} icon={UserCheck} tone="sun" href="/approvals" hint={data.tasks.length ? "Needs your decision" : "Nothing waiting"} />}
        {data.team && <KpiCard label="Team on leave today" value={data.team.onLeaveToday} icon={CalendarIcon} tone="primary" href="/team" />}
        {data.hr && <KpiCard label="Active employees" value={data.hr.activeEmployees} icon={Users} tone="emerald" href="/admin/employees" />}
        {data.hr && <KpiCard label="On leave today" value={data.hr.onLeaveToday} icon={CalendarIcon} tone="primary" href="/team" />}
        {data.hr && <KpiCard label="Late warnings this month" value={data.hr.lateWarningsThisMonth} icon={ShieldAlert} tone="red" href="/admin/late-warnings" />}
      </div>

      {data.loan && (
        <GlassCard title="Loan / salary advance" icon="wallet">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm text-slate-700">Outstanding balance: <strong>PKR {fmtMoney(data.loan.outstandingBalance)}</strong></p>
            <Link href={`/requests/${data.loan.requestId}`} className="text-sm font-semibold text-primary hover:underline">View request</Link>
          </div>
        </GlassCard>
      )}

      <AttendanceAnalytics
        month={month}
        onMonthChange={setMonth}
        summary={monthData.data?.summary ?? { onTime: 0, late: 0, halfDay: 0, absent: 0 }}
        days={monthData.data?.days ?? []}
        lateAfter={monthData.data?.rules.lateAfter ?? data.rules.lateAfter}
        loading={monthData.loading && !monthData.data}
      />

      <div className="grid items-start gap-5 lg:grid-cols-2">
        <ComingUp nextHoliday={nextHoliday} today={data.today} canManageHolidays={hasRole(user, "HR")} />
        <LeaveDoughnut balances={quota} />
      </div>

      <div className="grid items-start gap-5 lg:grid-cols-[1.4fr_1fr]">
        <RequestsPanel rows={data.recent} />

        <div className="space-y-5">
          {approver && (
            <GlassCard
              title={
                <span className="inline-flex items-center gap-2">
                  <Icon name="inbox" className="h-[18px] w-[18px] shrink-0 text-primary" />
                  Waiting for your approval
                  {data.tasks.length > 0 && (
                    <span className="inline-flex items-center rounded-full bg-sun/20 px-2 py-0.5 text-xs font-bold text-amber-800">
                      {data.tasks.length} pending approval{data.tasks.length === 1 ? "" : "s"}
                    </span>
                  )}
                </span>
              }
              actions={<Link href="/approvals" className="text-sm font-semibold text-accent hover:underline">All approvals</Link>}
            >
              {actionError && <Alert>{actionError}</Alert>}
              {data.tasks.length === 0 ? (
                <EmptyState icon={<Icon name="checkCircle" className="h-5 w-5" />} title="You're all caught up" line="Nothing is waiting for your approval right now." />
              ) : (
                <ul className="space-y-3">
                  {data.tasks.slice(0, 4).map((t) => (
                    <li key={t.requestId} className="rounded-xl border border-slate-200 bg-slate-50 p-4">
                      <div className="font-bold text-charcoal">{t.title}</div>
                      <div className="mt-0.5 text-xs text-slate-500">From {t.employee} · {t.step} · since {fmtDateTime(t.pendingSince)}</div>
                      <div className="mt-3 flex flex-wrap gap-2">
                        {QUICK_APPROVE.has(t.type) && (
                          <button className={`${primaryBtn} py-1.5`} disabled={acting === t.requestId} onClick={() => quickApprove(t.requestId)}>
                            {acting === t.requestId ? "Approving…" : "Approve"}
                          </button>
                        )}
                        <Link href={`/requests/${t.requestId}`} className={`${outline} py-1.5`}>{QUICK_APPROVE.has(t.type) ? "Review or return" : "Review"}</Link>
                      </div>
                    </li>
                  ))}
                  {data.tasks.length > 4 && <li className="text-sm text-slate-500">and {data.tasks.length - 4} more in Approvals.</li>}
                </ul>
              )}
            </GlassCard>
          )}

          {myExit.data && (myExit.data.status === "OPEN" || myExit.data.status === "COMPLETED") && (
            <GlassCard title="Your exit" icon="logout" actions={<Link href={`/exits/${myExit.data.id}`} className="text-sm font-semibold text-accent hover:underline">Open</Link>}>
              <div className="flex items-start gap-3">
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-rose-50 text-rose-700">
                  <LogOut className="h-5 w-5" aria-hidden="true" />
                </span>
                <p className="text-sm leading-relaxed text-slate-700">
                  {myExit.data.status === "OPEN" ? "Your exit clearance is in progress." : "Your exit is complete."}
                </p>
              </div>
            </GlassCard>
          )}

          <GlassCard title="Pay slips" icon="wallet" actions={<Link href="/payslips" className="text-sm font-semibold text-accent hover:underline">All pay slips</Link>}>
            {data.latestPayslip ? (
              <>
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <div className="font-bold text-charcoal">{data.latestPayslip.monthName} {data.latestPayslip.year}</div>
                    <div className="text-xs text-slate-500">PDF · net pay PKR {fmtMoney(data.latestPayslip.netPay)}</div>
                  </div>
                  <button className={outline} onClick={() => download(`/payroll/payslips/${data.latestPayslip!.id}/pdf`, `payslip-${data.latestPayslip!.year}-${data.latestPayslip!.month}.pdf`)}>
                    Download
                  </button>
                </div>
                <p className="mt-4 border-t border-slate-100 pt-3 text-xs leading-relaxed text-slate-500">
                  {nextPayslip} will be available by the {ordinal(data.rules.payslipsDueDay)}. Your yearly tax statement for July to June is also here.
                </p>
              </>
            ) : (
              <p className="text-sm text-slate-500">No pay slips uploaded yet. They are available by the {ordinal(data.rules.payslipsDueDay)} of each month.</p>
            )}
          </GlassCard>
        </div>
      </div>

      <div className="grid items-start gap-5 lg:grid-cols-[1.4fr_1fr]">
        <RecentActivity rows={data.recent} />
        <Link href="/attendance" className="group block">
          <GlassCard title="This month" icon="chart" className="transition hover:-translate-y-0.5 hover:shadow-[0_14px_34px_rgba(37,99,235,0.12)]">
            <div className="flex items-start gap-3">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-emerald-50 text-emerald-700">
                <TrendingUp className="h-5 w-5" aria-hidden="true" />
              </span>
              <p className="text-sm leading-relaxed text-slate-700">{monthInsight}</p>
              <Icon name="arrowRight" className="ml-auto h-4 w-4 shrink-0 self-center text-slate-300 opacity-0 transition group-hover:translate-x-0.5 group-hover:opacity-100" />
            </div>
          </GlassCard>
        </Link>
      </div>
      </div>
    </div>
  );
}
