"use client";

import { useState } from "react";
import Link from "next/link";
import { Hourglass, Layers, Upload, Users } from "lucide-react";
import { Select, Spinner } from "@/components/ui";
import { GlassCard } from "./GlassCard";
import { fmtMoney } from "@/lib/format";
import { useApi } from "@/lib/useApi";

type Month = { year: number; month: number; monthName: string };
type PayrollMonth = Month & {
  months: Month[];
  payslips: { issued: number; missing: number };
  /** Only ever sent to Finance and Management; HR never receives a money figure. */
  totals?: { gross: number; deductions: number; net: number };
};

const key = (m: { year: number; month: number }) => `${m.year}-${String(m.month).padStart(2, "0")}`;

const linkBtn = "inline-flex items-center justify-center gap-2 rounded-lg px-4 py-2 text-sm font-bold transition duration-200 motion-safe:hover:-translate-y-0.5";

/**
 * Payroll for one month, from /finance/payroll (the same data as the Finance dashboard's Payroll by month):
 * employees expected, pay slips issued (processed) and still missing (pending). The PKR total appears only
 * when the API sends it, i.e. to Finance and Management. Opens on this month, or on the latest uploaded month
 * if this month has no pay slips yet. Shown only to Finance, HR and Management.
 */
export function PayrollSummary({ canUpload }: { canUpload: boolean }) {
  const [selected, setSelected] = useState("");
  const base = useApi<PayrollMonth>("/finance/payroll");
  const latest = base.data && base.data.payslips.issued === 0 ? base.data.months[0] : undefined;
  const chosen = selected || (latest ? key(latest) : "");
  const view = useApi<PayrollMonth>(chosen ? `/finance/payroll?year=${chosen.slice(0, 4)}&month=${Number(chosen.slice(5))}` : null);
  const data = chosen ? view.data : base.data;
  const error = base.error ?? view.error;
  const options = base.data ? [...new Map([base.data, ...base.data.months].map((m) => [key(m), m])).values()].sort((a, b) => key(b).localeCompare(key(a))) : [];

  const tile = (icon: React.ReactNode, label: string, value: number) => (
    <li className="flex items-center justify-between gap-3 py-1.5 text-sm">
      <span className="inline-flex items-center gap-2 font-medium text-slate-600">{icon}{label}</span>
      <span className="text-lg font-extrabold tabular-nums text-charcoal">{value}</span>
    </li>
  );

  return (
    <GlassCard
      title="Payroll summary"
      icon="wallet"
      actions={
        data && (
          <Select value={key(data)} onChange={(e) => setSelected(e.target.value)} className="w-40!" aria-label="Payroll month">
            {options.map((m) => <option key={key(m)} value={key(m)}>{m.monthName} {m.year}</option>)}
          </Select>
        )
      }
    >
      {error ? (
        <p className="text-sm text-slate-500">{error}</p>
      ) : !data ? (
        <Spinner />
      ) : (
        <div className="flex h-full flex-col gap-4" data-testid="payroll-summary">
          <div className="grid gap-4 sm:grid-cols-2">
            {data.totals ? (
              <div className="rounded-xl bg-slate-50 p-4">
                <div className="text-2xl font-extrabold tabular-nums text-charcoal">PKR {fmtMoney(data.totals.net)}</div>
                <div className="text-xs font-medium text-slate-500">Total net pay · PKR {fmtMoney(data.totals.gross)} gross</div>
              </div>
            ) : (
              <div className="rounded-xl bg-slate-50 p-4 text-xs text-slate-500">Salary totals are shown to Finance and Management only.</div>
            )}
            <ul className="divide-y divide-slate-100">
              {tile(<Users className="h-4 w-4 text-primary" aria-hidden="true" />, "Employees", data.payslips.issued + data.payslips.missing)}
              {tile(<Layers className="h-4 w-4 text-emerald-600" aria-hidden="true" />, "Processed", data.payslips.issued)}
              {tile(<Hourglass className="h-4 w-4 text-amber-600" aria-hidden="true" />, "Pending", data.payslips.missing)}
            </ul>
          </div>
          {data.payslips.issued === 0 && <p className="text-sm text-slate-500">No pay slips uploaded for {data.monthName} {data.year}.</p>}
          <div className="mt-auto flex flex-wrap gap-2">
            {canUpload && (
              <Link href="/admin/payroll" className={`${linkBtn} bg-primary text-white shadow-[0_10px_24px_-12px_rgba(37,99,235,.55)] hover:bg-primary-hover`}>
                <Upload className="h-4 w-4" aria-hidden="true" />Upload pay slips
              </Link>
            )}
            <Link href={`/admin/finance?year=${data.year}&month=${data.month}#payroll-by-month`} className={`${linkBtn} border border-slate-300 text-charcoal hover:border-slate-400 hover:bg-slate-50`}>
              Payroll by month
            </Link>
          </div>
        </div>
      )}
    </GlassCard>
  );
}
