"use client";

import { useState } from "react";
import { Alert, Button, Card, Field, Info, Input, StatusBadge, Table, Td, Textarea } from "@/components/ui";
import { post } from "@/lib/api";
import { fmtDateTime, fmtMoney } from "@/lib/format";

type AttendanceSummary = { onTime: number; late: number; halfDay: number; absent: number; leave: number; travel: number; workingDays: number };

export type LoanDetail =
  | { monthsRequested: number; facilityWithdrawn: boolean; attendanceSummary: AttendanceSummary }
  | {
      monthsRequested: number;
      amountRequested: number;
      reason: string;
      monthlySalaryAtRequest: number | null;
      salaryBasis: number | null;
      needsSalaryBasis: boolean;
      amountApproved: number | null;
      monthsApproved: number | null;
      instalments: { order: number; amount: number; recoveredAt: string | null; recoveredBy: string | null }[];
      outstandingBalance: number;
      facilityWithdrawn: { at: string; by: string | null; note: string | null } | null;
      settledEarly: { at: string; by: string | null; amount: number | null } | null;
      attendanceSummary: AttendanceSummary;
    };

const attendanceLine = (s: AttendanceSummary) => `This month: ${s.onTime} on time, ${s.late} late, ${s.halfDay} half day, ${s.absent} absent (of ${s.workingDays} working days).`;

/** Loan request details and Finance's follow-on actions (instalment recovery, early settlement, withdrawal). */
export function LoanDetails({ requestId, loan, canFinanceAct, onChanged }: { requestId: number; loan: LoanDetail; canFinanceAct: boolean; onChanged: () => void }) {
  const [settleAmount, setSettleAmount] = useState("");
  const [withdrawNote, setWithdrawNote] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const run = async (key: string, fn: () => Promise<unknown>) => {
    setBusy(key);
    setError(null);
    try {
      await fn();
      onChanged();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(null);
    }
  };

  if (!("amountRequested" in loan)) {
    return (
      <Card title="Loan / salary advance">
        <p className="text-sm text-slate-600">Repayment period: {loan.monthsRequested} month{loan.monthsRequested === 1 ? "" : "s"}.</p>
        <p className="text-sm text-slate-600">{attendanceLine(loan.attendanceSummary)}</p>
        {loan.facilityWithdrawn && <Alert kind="warning">The loan facility has been withdrawn.</Alert>}
        <p className="mt-2 text-xs text-slate-500">Amounts are visible to the employee, Finance, HR and Management only.</p>
      </Card>
    );
  }

  const open = !loan.settledEarly && !loan.facilityWithdrawn && loan.instalments.some((i) => !i.recoveredAt);

  return (
    <Card title="Loan / salary advance">
      {error && <Alert>{error}</Alert>}
      <dl className="grid gap-4 sm:grid-cols-2">
        <Info label="Amount requested" value={`PKR ${fmtMoney(loan.amountRequested)} over ${loan.monthsRequested} month${loan.monthsRequested === 1 ? "" : "s"}`} />
        <Info label="Amount approved" value={loan.amountApproved != null ? `PKR ${fmtMoney(loan.amountApproved)} over ${loan.monthsApproved} month${loan.monthsApproved === 1 ? "" : "s"}` : "Not yet decided"} />
        <Info label="Monthly salary used" value={loan.monthlySalaryAtRequest != null ? `PKR ${fmtMoney(loan.monthlySalaryAtRequest)}` : loan.salaryBasis != null ? `PKR ${fmtMoney(loan.salaryBasis)} (entered by Finance)` : "Not on file yet"} />
        <Info label="Outstanding balance" value={`PKR ${fmtMoney(loan.outstandingBalance)}`} />
        <div className="sm:col-span-2"><Info label="Reason" value={loan.reason} /></div>
      </dl>
      <p className="mt-3 text-xs text-slate-500">{attendanceLine(loan.attendanceSummary)} (Not an automatic check — shown for context.)</p>

      {loan.needsSalaryBasis && !loan.amountApproved && (
        <Alert kind="warning">This employee has no salary on file. Finance must enter their monthly salary when approving this request.</Alert>
      )}

      {loan.instalments.length > 0 && (
        <div className="mt-4 border-t border-slate-100 pt-4">
          <Table head={["Month", "Amount", "Status", ...(canFinanceAct ? [""] : [])]} empty="No instalments.">
            {loan.instalments.map((i) => (
              <tr key={i.order}>
                <Td>{i.order}</Td>
                <Td className="tabular-nums">PKR {fmtMoney(i.amount)}</Td>
                <Td>
                  {i.recoveredAt ? (
                    <>
                      <StatusBadge status="APPROVED" />
                      <div className="text-xs text-slate-500">{i.recoveredBy} · {fmtDateTime(i.recoveredAt)}</div>
                    </>
                  ) : (
                    <StatusBadge status="PENDING" />
                  )}
                </Td>
                {canFinanceAct && (
                  <Td>
                    {!i.recoveredAt && !loan.settledEarly && (
                      <Button size="sm" variant="secondary" loading={busy === `recover-${i.order}`} onClick={() => run(`recover-${i.order}`, () => post(`/loans/${requestId}/instalments/${i.order}/recover`, {}))}>
                        Mark recovered
                      </Button>
                    )}
                  </Td>
                )}
              </tr>
            ))}
          </Table>
        </div>
      )}

      {loan.settledEarly && (
        <Alert kind="success">Settled early: PKR {fmtMoney(loan.settledEarly.amount ?? 0)} recorded by {loan.settledEarly.by} on {fmtDateTime(loan.settledEarly.at)}.</Alert>
      )}
      {loan.facilityWithdrawn && (
        <Alert kind="warning">
          Facility withdrawn by {loan.facilityWithdrawn.by} on {fmtDateTime(loan.facilityWithdrawn.at)}: {loan.facilityWithdrawn.note}. The outstanding balance is still recoverable.
        </Alert>
      )}

      {canFinanceAct && open && (
        <div className="mt-4 space-y-4 border-t border-slate-100 pt-4">
          <form className="flex flex-wrap items-end gap-3" onSubmit={(e) => { e.preventDefault(); run("settle", () => post(`/loans/${requestId}/settle-early`, { amount: settleAmount })); }}>
            <Field label="Early settlement amount (PKR)"><Input type="number" required min={0} step="0.01" value={settleAmount} onChange={(e) => setSettleAmount(e.target.value)} className="w-48" /></Field>
            <Button type="submit" variant="secondary" loading={busy === "settle"}>Record early settlement</Button>
          </form>
          <form className="flex flex-wrap items-end gap-3" onSubmit={(e) => { e.preventDefault(); run("withdraw", () => post(`/loans/${requestId}/withdraw-facility`, { note: withdrawNote })); }}>
            <Field label="Withdraw the facility (clause 9: misrepresentation or misuse)"><Textarea required value={withdrawNote} onChange={(e) => setWithdrawNote(e.target.value)} className="w-72" /></Field>
            <Button type="submit" variant="danger" loading={busy === "withdraw"}>Withdraw facility</Button>
          </form>
        </div>
      )}
    </Card>
  );
}
