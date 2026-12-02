"use client";

import Link from "next/link";
import { ClipboardList, FileSpreadsheet, LogOut, Plane, Receipt, Wallet } from "lucide-react";
import { LinkButton, PageHeader, Spinner, Table, Td } from "@/components/ui";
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
  payroll: { latest: { year: number; month: number; monthName: string; rowsImported: number; createdAt: string } | null };
  needsAction: { id: number; title: string; type: string; typeLabel: string; employee: string; pendingSince: string }[];
};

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

      <div className="grid gap-6 lg:grid-cols-2">
        <GlassCard title="Payroll" actions={<Link href="/admin/payroll" className="text-sm font-semibold text-accent hover:underline">Payroll upload</Link>}>
          <div className="flex items-start gap-3">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-blue-50 text-primary">
              <FileSpreadsheet className="h-5 w-5" aria-hidden="true" />
            </span>
            {data.payroll.latest ? (
              <p className="text-sm leading-relaxed text-slate-700">
                Latest upload: <strong>{data.payroll.latest.monthName} {data.payroll.latest.year}</strong>, {data.payroll.latest.rowsImported} row{data.payroll.latest.rowsImported === 1 ? "" : "s"} imported on {fmtDate(data.payroll.latest.createdAt)}.
              </p>
            ) : (
              <p className="text-sm text-slate-500">No payroll has been uploaded yet.</p>
            )}
          </div>
        </GlassCard>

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
      </div>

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
