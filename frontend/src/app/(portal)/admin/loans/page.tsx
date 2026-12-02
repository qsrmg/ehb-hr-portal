"use client";

import Link from "next/link";
import { useState } from "react";
import { Alert, Card, Info, PageHeader, Spinner, StatusBadge, Table, Tabs, Td } from "@/components/ui";
import { PolicyLink } from "@/components/PolicyLink";
import { useApi } from "@/lib/useApi";
import { fmtMoney } from "@/lib/format";

type Loan = {
  requestId: number;
  status: string;
  employee: { fullName: string; code: string; department: string | null };
  amountRequested: number;
  monthsRequested: number;
  amountApproved: number | null;
  monthsApproved: number | null;
  outstandingBalance: number;
  instalmentsTotal: number;
  instalmentsRecovered: number;
  facilityWithdrawn: boolean;
  settledEarly: boolean;
};

type View = "active" | "withdrawn" | "all";

export default function LoansAdminPage() {
  const [view, setView] = useState<View>("active");
  const { data, loading, error } = useApi<Loan[]>(`/loans?view=${view}`);
  const outstandingTotal = data?.reduce((sum, l) => sum + l.outstandingBalance, 0) ?? 0;

  const options: { value: View; label: string }[] = [
    { value: "active", label: "Active (outstanding balance)" },
    { value: "withdrawn", label: "Facility withdrawn" },
    { value: "all", label: "All loans" },
  ];

  return (
    <div className="space-y-6">
      <PageHeader title="Loans" subtitle="Loan / salary advance requests, repayment schedules and outstanding balances. Open a request to record an instalment recovered, an early settlement, or to withdraw the facility." actions={<PolicyLink topic="loan" />} />
      {view === "active" && <Card><Info label="Outstanding total" value={`PKR ${fmtMoney(outstandingTotal)}`} /></Card>}
      <Card>
        <Tabs value={view} onChange={setView} options={options} />
        {loading ? <Spinner /> : error ? <Alert>{error}</Alert> : (
          <Table head={["#", "Employee", "Amount", "Months", "Instalments", "Outstanding", "Status"]} empty="No loans here.">
            {data?.map((l) => (
              <tr key={l.requestId} className="hover:bg-slate-50">
                <Td className="text-slate-500">
                  <Link href={`/requests/${l.requestId}`} className="font-medium text-accent hover:underline">{l.requestId}</Link>
                </Td>
                <Td>
                  <div className="font-medium text-slate-900">{l.employee.fullName}</div>
                  <div className="text-xs text-slate-500">{l.employee.code}{l.employee.department ? ` · ${l.employee.department}` : ""}</div>
                </Td>
                <Td className="tabular-nums">
                  PKR {fmtMoney(l.amountApproved ?? l.amountRequested)}
                  {l.amountApproved != null && l.amountApproved !== l.amountRequested && <div className="text-xs text-slate-500">requested PKR {fmtMoney(l.amountRequested)}</div>}
                </Td>
                <Td>{l.monthsApproved ?? l.monthsRequested}</Td>
                <Td>{l.instalmentsTotal ? `${l.instalmentsRecovered} of ${l.instalmentsTotal} recovered` : "—"}</Td>
                <Td className="tabular-nums">PKR {fmtMoney(l.outstandingBalance)}</Td>
                <Td>
                  {l.settledEarly ? <StatusBadge status="APPROVED" /> : l.facilityWithdrawn ? <StatusBadge status="REJECTED" /> : <StatusBadge status={l.status} />}
                  {l.settledEarly && <div className="text-xs text-slate-500">Settled early</div>}
                  {l.facilityWithdrawn && <div className="text-xs text-slate-500">Facility withdrawn</div>}
                </Td>
              </tr>
            ))}
          </Table>
        )}
      </Card>
    </div>
  );
}
