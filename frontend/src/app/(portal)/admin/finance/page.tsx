"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { ClipboardList, FileSpreadsheet, LogOut, Plane, Receipt, Wallet } from "lucide-react";
import { Alert, Badge, LinkButton, PageHeader, Select, Spinner, Table, Td } from "@/components/ui";
import { GlassCard } from "@/components/dashboard/GlassCard";
import { KpiCard } from "@/components/dashboard/KpiCard";
import { useApi } from "@/lib/useApi";
import { fmtDate, fmtDateTime, fmtMoney } from "@/lib/format";

type FinanceDashboard = {
  loans: { outstandingTotal: number; outstandingCount: number; pendingApprovalCount: number };
  expenses: { toPayTotal: number; toPayCount: number; pendingApprovalCount: number };
  travel: { unsettledAdvanceTotal: number; unsettledAdvanceCount: number; pendingApprovalCount: number };
  hiring: { pendingBudgetConfirmationCount: number };
  training: { pendingApprovalCount: number };
  exits: { pendingClearanceCount: number };
  payroll: {
    thisMonth: {
      year: number; month: number; monthName: string; uploaded: boolean;
      uploadedAt: string | null; uploadedBy: string | null; employeesCount: number; skippedCount: number;
    };
    payslips: { published: number; pending: number; missing: { id: number; fullName: string }[] };
    corrections: { id: number; employee: string; year: number; month: number; monthName: string; date: string; correctedBy: string }[];
    history: { year: number; month: number; monthName: string; uploaded: boolean; employeesCount: number }[];
    /** Present only for Finance/Management; absent for HR (see backend role gate). */
    totals?: { grossTotal: number; netTotal: number } | null;
  };
  needsAction: { id: number; title: string; type: string; typeLabel: string; employee: string; pendingSince: string }[];
};

type Money = { gross: number; deductions: number; net: number };
type PayrollMonth = {
  year: number; month: number; monthName: string;
  months: { year: number; month: number; monthName: string }[];
  payslips: { issued: number; missing: number };
  /** Finance and Management only; HR never receives money figures. */
  totals?: Money;
  departments: ({ department: string; issued: number; missing: number } & Partial<Money>)[];
};

/** One month's payroll: totals (Finance/Management), issued vs missing, and a department breakdown. */
function PayrollByMonth() {
  // ?year=&month= (e.g. from the dashboard's Payroll summary) preselects a month.
  const search = useSearchParams();
  const qy = Number(search.get("year"));
  const qm = Number(search.get("month"));
  const [selected, setSelected] = useState(qy >= 2000 && qm >= 1 && qm <= 12 ? `${qy}-${String(qm).padStart(2, "0")}` : "");
  useEffect(() => {
    if (window.location.hash === "#payroll-by-month") document.getElementById("payroll-by-month")?.scrollIntoView({ block: "start" });
  }, []);
  const { data, loading, error } = useApi<PayrollMonth>(`/finance/payroll${selected ? `?year=${selected.slice(0, 4)}&month=${Number(selected.slice(5))}` : ""}`);
  const key = (m: { year: number; month: number }) => `${m.year}-${String(m.month).padStart(2, "0")}`;
  const options = data ? [...new Map([data, ...data.months].map((m) => [key(m), m])).values()].sort((a, b) => key(b).localeCompare(key(a))) : [];
  const money = !!data?.totals;

  return (
    <GlassCard
      id="payroll-by-month"
      title="Payroll by month"
      actions={
        data && (
          <Select value={key(data)} onChange={(e) => setSelected(e.target.value)} className="w-44!" aria-label="Payroll month">
            {options.map((m) => <option key={key(m)} value={key(m)}>{m.monthName} {m.year}</option>)}
          </Select>
        )
      }
    >
      {error ? <Alert>{error}</Alert> : loading || !data ? <Spinner /> : (
        <>
          <div className={`grid gap-4 sm:grid-cols-2 ${money ? "lg:grid-cols-5" : ""}`}>
            {data.totals && (
              <>
                <Stat label="Gross pay" value={`PKR ${fmtMoney(data.totals.gross)}`} />
                <Stat label="Deductions" value={`PKR ${fmtMoney(data.totals.deductions)}`} />
                <Stat label="Net pay" value={`PKR ${fmtMoney(data.totals.net)}`} />
              </>
            )}
            <Stat label="Employees paid" value={String(data.payslips.issued)} hint="Pay slips issued" />
            <Stat label="Missing a pay slip" value={String(data.payslips.missing)} hint="Active employees with no pay slip for this month" />
          </div>
          <h3 className="mb-2 mt-6 text-sm font-semibold text-slate-700">By department</h3>
          <Table head={["Department", "Pay slips issued", "Missing", ...(money ? ["Gross", "Deductions", "Net"] : [])]} empty="No pay slips and no employees expected for this month.">
            {data.departments.map((d) => (
              <tr key={d.department}>
                <Td>{d.department}</Td>
                <Td className="text-right tabular-nums">{d.issued}</Td>
                <Td className="text-right tabular-nums">{d.missing}</Td>
                {money && (
                  <>
                    <Td className="text-right tabular-nums">{fmtMoney(d.gross ?? 0)}</Td>
                    <Td className="text-right tabular-nums">{fmtMoney(d.deductions ?? 0)}</Td>
                    <Td className="text-right tabular-nums">{fmtMoney(d.net ?? 0)}</Td>
                  </>
                )}
              </tr>
            ))}
          </Table>
          {!money && <p className="mt-3 text-xs text-slate-500">Salary totals are shown to Finance and Management only.</p>}
        </>
      )}
    </GlassCard>
  );
}

function Stat({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-4">
      <p className="text-xs font-medium text-slate-500">{label}</p>
      <p className="mt-1 text-lg font-semibold tabular-nums text-charcoal">{value}</p>
      {hint && <p className="mt-0.5 text-xs text-slate-500">{hint}</p>}
    </div>
  );
}

const QUICK_LINKS: { href: string; label: string }[] = [
  { href: "/admin/loans", label: "Loans" },
  { href: "/admin/expenses", label: "Expense claims" },
  { href: "/admin/travel", label: "Travel" },
  { href: "/admin/payroll", label: "Payroll upload" },
  { href: "/admin/assets", label: "Assets" },
  { href: "/admin/expense-settings", label: "Expense & travel settings" },
  { href: "/approvals", label: "Approvals" },
  { href: "/admin/employees", label: "Employees" },
  { href: "/exits", label: "Exit clearance" },
];

export default function FinanceDashboardPage() {
  const { data, loading, error } = useApi<FinanceDashboard>("/finance/dashboard");
  if (loading) return <Spinner />;
  if (error || !data) return <p className="text-sm text-red-600">{error}</p>;

  const pendingAtFinance = data.loans.pendingApprovalCount + data.expenses.pendingApprovalCount + data.travel.pendingApprovalCount + data.hiring.pendingBudgetConfirmationCount + data.training.pendingApprovalCount;
  const payroll = data.payroll;

  return (
    <div className="space-y-6">
      <PageHeader title="Finance dashboard" subtitle="Loans, expense claims, travel advances, payroll and everything else waiting on Finance — in one place." />

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <KpiCard
          label="Outstanding loans"
          value={data.loans.outstandingCount}
          icon={Wallet}
          tone="primary"
          href="/admin/loans"
          hint={`PKR ${fmtMoney(data.loans.outstandingTotal)} outstanding`}
        />
        <KpiCard
          label="Expense claims to pay"
          value={data.expenses.toPayCount}
          icon={Receipt}
          tone="sun"
          href="/admin/expenses?view=to-pay"
          hint={`PKR ${fmtMoney(data.expenses.toPayTotal)} to pay`}
        />
        <KpiCard
          label="Unsettled travel advances"
          value={data.travel.unsettledAdvanceCount}
          icon={Plane}
          tone="violet"
          href="/admin/travel?view=advances"
          hint={`PKR ${fmtMoney(data.travel.unsettledAdvanceTotal)} unpaid`}
        />
        <KpiCard
          label="Pending at Finance"
          value={pendingAtFinance}
          icon={ClipboardList}
          tone="red"
          href="/approvals"
          hint={pendingAtFinance ? "Needs a decision" : "Nothing waiting"}
        />
      </div>

      <GlassCard title="Needs Finance's action" actions={<Link href="/approvals" className="text-sm font-semibold text-accent hover:underline">All approvals</Link>}>
        <Table head={["Request", "Type", "Employee", "Pending since", ""]} empty="Nothing is waiting on Finance right now.">
          {data.needsAction.map((r) => (
            <tr key={r.id} className="hover:bg-slate-50">
              <Td><Link href={`/requests/${r.id}`} className="font-semibold text-charcoal hover:text-accent">{r.title}</Link></Td>
              <Td className="text-slate-500">{r.typeLabel}</Td>
              <Td className="text-slate-500">{r.employee}</Td>
              <Td className="text-slate-500">{fmtDateTime(r.pendingSince)}</Td>
              <Td><Link href={`/requests/${r.id}`} className="text-sm font-semibold text-accent hover:underline">View</Link></Td>
            </tr>
          ))}
        </Table>
      </GlassCard>

      <GlassCard title="Payroll" actions={<Link href="/admin/payroll" className="text-sm font-semibold text-accent hover:underline">Payroll upload</Link>}>
        <div className="grid gap-4 sm:grid-cols-3">
          <div className="flex items-start gap-3">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-blue-50 text-primary">
              <FileSpreadsheet className="h-5 w-5" aria-hidden="true" />
            </span>
            <div className="text-sm leading-relaxed text-slate-700">
              <p className="font-semibold text-charcoal">{payroll.thisMonth.monthName} {payroll.thisMonth.year}</p>
              {payroll.thisMonth.uploaded ? (
                <>
                  <p>Uploaded by {payroll.thisMonth.uploadedBy ?? "—"} on {fmtDate(payroll.thisMonth.uploadedAt!)}.</p>
                  <p className="text-slate-500">
                    {payroll.thisMonth.employeesCount} employee{payroll.thisMonth.employeesCount === 1 ? "" : "s"}
                    {payroll.thisMonth.skippedCount > 0 ? `, ${payroll.thisMonth.skippedCount} row${payroll.thisMonth.skippedCount === 1 ? "" : "s"} skipped` : ""}
                  </p>
                </>
              ) : (
                <p className="text-slate-500">No payroll uploaded for this month.</p>
              )}
            </div>
          </div>

          <div className="flex items-start gap-3">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-emerald-50 text-emerald-700">
              <Receipt className="h-5 w-5" aria-hidden="true" />
            </span>
            <div className="text-sm leading-relaxed text-slate-700">
              <p><strong>{payroll.payslips.published}</strong> pay slip{payroll.payslips.published === 1 ? "" : "s"} published, <strong>{payroll.payslips.pending}</strong> pending.</p>
              {payroll.payslips.missing.length > 0 && (
                <p className="mt-1 text-xs text-slate-500">
                  No pay slip yet: {payroll.payslips.missing.slice(0, 8).map((e) => e.fullName).join(", ")}
                  {payroll.payslips.missing.length > 8 ? `, +${payroll.payslips.missing.length - 8} more` : ""}
                </p>
              )}
            </div>
          </div>

          <div className="flex items-start gap-3">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-amber-50 text-amber-700">
              <Wallet className="h-5 w-5" aria-hidden="true" />
            </span>
            <div className="text-sm leading-relaxed text-slate-700">
              {payroll.totals === undefined ? (
                <p className="text-slate-500">Not shown for your role.</p>
              ) : payroll.totals ? (
                <>
                  <p className="font-semibold text-charcoal">PKR {fmtMoney(payroll.totals.netTotal)} net</p>
                  <p className="text-xs text-slate-500">PKR {fmtMoney(payroll.totals.grossTotal)} gross, this month</p>
                </>
              ) : (
                <p className="text-slate-500">No payroll uploaded for this month.</p>
              )}
            </div>
          </div>
        </div>

        <div className="mt-6 grid gap-6 lg:grid-cols-2">
          <div>
            <h3 className="mb-2 text-sm font-semibold text-slate-700">Recent corrections (last 30 days)</h3>
            <Table head={["Employee", "Month", "Date", "Corrected by"]} empty="No pay slip corrections in the last 30 days.">
              {payroll.corrections.map((c) => (
                <tr key={c.id}>
                  <Td>{c.employee}</Td>
                  <Td>{c.monthName} {c.year}</Td>
                  <Td>{fmtDate(c.date)}</Td>
                  <Td>{c.correctedBy}</Td>
                </tr>
              ))}
            </Table>
          </div>
          <div>
            <h3 className="mb-2 text-sm font-semibold text-slate-700">Upload history (last 6 months)</h3>
            <Table head={["Month", "Status", "Employees"]} empty="No payroll uploaded yet.">
              {payroll.history.map((h) => (
                <tr key={`${h.year}-${h.month}`}>
                  <Td>{h.monthName} {h.year}</Td>
                  <Td>{h.uploaded ? <Badge tone="green">Uploaded</Badge> : <Badge tone="slate">Not uploaded</Badge>}</Td>
                  <Td className="tabular-nums">{h.uploaded ? h.employeesCount : "—"}</Td>
                </tr>
              ))}
            </Table>
          </div>
        </div>
      </GlassCard>

      <PayrollByMonth />

      <GlassCard title="Exit clearance" actions={<Link href="/exits" className="text-sm font-semibold text-accent hover:underline">Exit clearance</Link>}>
        <div className="flex items-start gap-3">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-rose-50 text-rose-700">
            <LogOut className="h-5 w-5" aria-hidden="true" />
          </span>
          <p className="text-sm leading-relaxed text-slate-700">
            {data.exits.pendingClearanceCount === 0
              ? "No exit cases are waiting on Finance's clearance."
              : `${data.exits.pendingClearanceCount} exit case${data.exits.pendingClearanceCount === 1 ? "" : "s"} waiting on Finance's clearance.`}
          </p>
        </div>
      </GlassCard>

      <GlassCard title="Quick links">
        <div className="flex flex-wrap gap-2">
          {QUICK_LINKS.map((l) => (
            <LinkButton key={l.href} href={l.href} variant="secondary" size="sm">{l.label}</LinkButton>
          ))}
        </div>
      </GlassCard>
    </div>
  );
}
