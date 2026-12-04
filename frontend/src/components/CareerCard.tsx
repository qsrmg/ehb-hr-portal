"use client";

import { useState } from "react";
import Link from "next/link";
import { Alert, Badge, Button, Card, Field, Input, Select, StatusBadge, Table, Td, Textarea } from "@/components/ui";
import { PolicyLink } from "@/components/PolicyLink";
import { post, put } from "@/lib/api";
import { useApi } from "@/lib/useApi";
import { fmtDate, fmtMoney } from "@/lib/format";

type CareerType = "INCREMENT" | "PROMOTION";

type Overview = {
  monthsOfService: number;
  minMonthsService: number;
  belowMinimumService: boolean;
  canRaise: boolean;
  raiserIsHr: boolean;
  requests: {
    id: number; type: CareerType; status: string; createdAt: string; raisedBy: string; currentStepLabel: string | null;
    incrementAmount: number | null; newDesignation: string | null; newGrade: string | null; effectiveDate: string | null;
    decision: { decidedBy: string; at: string; basicSalaryBefore: number | null; designationBefore: string | null; gradeBefore: string | null } | null;
  }[];
};

const LABEL: Record<CareerType, string> = { INCREMENT: "Increment", PROMOTION: "Promotion" };

const EMPTY_FORM = { justification: "", incrementAmount: "", effectiveDate: "", newDesignation: "", newGrade: "" };

/**
 * Promotion & Increment Policy: the employee's increment and promotion requests and decisions, for HR,
 * Management, their Line Manager and their HOD (the server refuses everyone else, so the card then hides).
 * Raising sends a request to HR and then Management; approval records the decision only — salary, designation
 * and grade are updated by HR by hand.
 */
export function CareerCard({ employeeId, fullName }: { employeeId: number; fullName: string }) {
  const { data, error, reload } = useApi<Overview>(`/career/employee/${employeeId}`);
  const [open, setOpen] = useState<CareerType | null>(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ kind: "success" | "error"; text: string } | null>(null);
  const designations = useApi<string[]>(open === "PROMOTION" ? "/career/designations" : null);
  if (error || !data) return null;

  const set = (k: keyof typeof EMPTY_FORM) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setForm({ ...form, [k]: e.target.value });

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!open) return;
    setBusy(true);
    setMsg(null);
    try {
      const body: Record<string, unknown> = { employeeId, justification: form.justification };
      if (open === "PROMOTION") Object.assign(body, { newDesignation: form.newDesignation, newGrade: form.newGrade });
      if (data.raiserIsHr) Object.assign(body, { effectiveDate: form.effectiveDate, ...(open === "INCREMENT" ? { incrementAmount: form.incrementAmount } : {}) });
      const created = await post<{ id: number }>(`/requests/${open.toLowerCase()}`, body);
      setMsg({ kind: "success", text: `${LABEL[open]} request #${created.id} sent to ${data.raiserIsHr ? "Management" : "HR"} for review.` });
      setOpen(null);
      setForm(EMPTY_FORM);
      reload();
    } catch (err) {
      setMsg({ kind: "error", text: (err as Error).message });
    } finally {
      setBusy(false);
    }
  };

  const hasOpen = (type: CareerType) => data.requests.some((r) => r.type === type && (r.status === "PENDING" || r.status === "RETURNED"));

  return (
    <Card title="Increment and promotion" actions={<PolicyLink topic="promotion_increment" />}>
      <div className="space-y-4">
        <div className="flex flex-wrap items-center gap-3 text-sm text-slate-600">
          <span>{data.monthsOfService} month{data.monthsOfService === 1 ? "" : "s"} of continuous service</span>
          {data.belowMinimumService && <Badge tone="amber">Less than {data.minMonthsService} months&apos; service</Badge>}
        </div>
        {data.belowMinimumService && (
          <Alert kind="warning">
            {fullName} has less than {data.minMonthsService} months&apos; continuous service. A request can still be raised; HR and Management will see this warning.
          </Alert>
        )}

        {msg && <Alert kind={msg.kind}>{msg.text}</Alert>}

        {data.canRaise && !open && (
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="secondary" disabled={hasOpen("INCREMENT")} onClick={() => setOpen("INCREMENT")}>Raise an increment</Button>
            <Button size="sm" variant="secondary" disabled={hasOpen("PROMOTION")} onClick={() => setOpen("PROMOTION")}>Raise a promotion</Button>
            {(hasOpen("INCREMENT") || hasOpen("PROMOTION")) && <span className="self-center text-xs text-slate-500">A request of the same kind is already open.</span>}
          </div>
        )}

        {data.canRaise && open && (
          <form onSubmit={submit} className="space-y-3 rounded-md p-3 ring-1 ring-slate-200">
            <div className="text-sm font-medium text-slate-800">{LABEL[open]} for {fullName}</div>
            {open === "PROMOTION" && (
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Proposed designation">
                  <Select required value={form.newDesignation} onChange={set("newDesignation")}>
                    <option value="">Choose a designation</option>
                    {(designations.data ?? []).map((d) => <option key={d} value={d}>{d}</option>)}
                  </Select>
                </Field>
                <Field label="Proposed grade" hint="Optional"><Input value={form.newGrade} onChange={set("newGrade")} maxLength={50} /></Field>
              </div>
            )}
            {data.raiserIsHr ? (
              <div className="grid gap-3 sm:grid-cols-2">
                {open === "INCREMENT" && (
                  <Field label="Increment amount (PKR per month)"><Input type="number" min="1" step="any" required value={form.incrementAmount} onChange={set("incrementAmount")} /></Field>
                )}
                <Field label="Effective date"><Input type="date" required value={form.effectiveDate} onChange={set("effectiveDate")} /></Field>
              </div>
            ) : (
              <p className="text-xs text-slate-500">HR enters {open === "INCREMENT" ? "the amount and " : ""}the effective date when they review the request.</p>
            )}
            <Field label="Justification" hint="Performance, KPIs, responsibilities and any other reason Management should weigh. The system applies no formula.">
              <Textarea required minLength={10} value={form.justification} onChange={set("justification")} />
            </Field>
            <div className="flex gap-2">
              <Button size="sm" type="submit" loading={busy}>Submit request</Button>
              <Button size="sm" type="button" variant="ghost" onClick={() => { setOpen(null); setForm(EMPTY_FORM); }}>Cancel</Button>
            </div>
          </form>
        )}

        {data.requests.length > 0 && (
          <Table head={["Request", "Type", "Proposed", "Effective", "Status"]}>
            {data.requests.map((r) => (
              <tr key={r.id}>
                <Td><Link href={`/requests/${r.id}`} className="text-accent hover:underline">#{r.id}</Link><div className="text-xs text-slate-500">by {r.raisedBy}, {fmtDate(r.createdAt)}</div></Td>
                <Td>{LABEL[r.type]}</Td>
                <Td>
                  {r.type === "INCREMENT"
                    ? r.incrementAmount != null ? `${fmtMoney(r.incrementAmount)} per month` : "Amount to be entered by HR"
                    : `${r.newDesignation ?? "—"}${r.newGrade ? ` (grade ${r.newGrade})` : ""}`}
                </Td>
                <Td>{r.effectiveDate ? fmtDate(r.effectiveDate) : "—"}</Td>
                <Td>
                  <StatusBadge status={r.status} />
                  {r.currentStepLabel && <div className="text-xs text-slate-500">Waiting for {r.currentStepLabel}</div>}
                  {r.decision && <div className="text-xs text-slate-500">Decided by {r.decision.decidedBy}</div>}
                </Td>
              </tr>
            ))}
          </Table>
        )}
        {data.requests.some((r) => r.status === "APPROVED") && (
          <p className="text-xs text-slate-500">An approved decision is a record only. HR updates the salary, designation and grade on the employee record by hand.</p>
        )}
      </div>
    </Card>
  );
}

/** The employee's own view: the outcome only, never the amount or the proposed designation. */
export function MyCareerDecisions() {
  const { data } = useApi<{ id: number; type: CareerType; status: "APPROVED" | "REJECTED"; decidedAt: string }[]>("/career/mine");
  if (!data || data.length === 0) return null;
  return (
    <Card title="Increment and promotion decisions" actions={<PolicyLink topic="promotion_increment" />}>
      <ul className="space-y-1 text-sm text-slate-700">
        {data.map((d) => (
          <li key={d.id} className="flex flex-wrap items-center gap-2">
            <span>{LABEL[d.type]}</span>
            <Badge tone={d.status === "APPROVED" ? "green" : "slate"}>{d.status === "APPROVED" ? "Approved" : "Not approved"}</Badge>
            <span className="text-slate-500">{fmtDate(d.decidedAt)}</span>
          </li>
        ))}
      </ul>
      <p className="mt-2 text-xs text-slate-500">HR or your Line Manager will confirm the details of an approved decision with you.</p>
    </Card>
  );
}

/** Edit and resubmit a request HR returned to its raiser (same rules as raising it). */
export function CareerResubmitForm({ requestId, type, data, raiserIsHr, onDone }: {
  requestId: number; type: CareerType; raiserIsHr: boolean; onDone: (id: number) => void;
  data: { employeeId?: number; justification?: string; newDesignation?: string | null; newGrade?: string | null; incrementAmount?: number | null; effectiveDate?: string | null };
}) {
  const [form, setForm] = useState({
    justification: data.justification ?? "", newDesignation: data.newDesignation ?? "", newGrade: data.newGrade ?? "",
    incrementAmount: data.incrementAmount != null ? String(data.incrementAmount) : "", effectiveDate: data.effectiveDate ?? "",
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const designations = useApi<string[]>(type === "PROMOTION" ? "/career/designations" : null);
  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setForm({ ...form, [k]: e.target.value });

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const body: Record<string, unknown> = { employeeId: data.employeeId, justification: form.justification };
      if (type === "PROMOTION") Object.assign(body, { newDesignation: form.newDesignation, newGrade: form.newGrade });
      if (raiserIsHr) Object.assign(body, { effectiveDate: form.effectiveDate, ...(type === "INCREMENT" ? { incrementAmount: form.incrementAmount } : {}) });
      const res = await put<{ id: number }>(`/requests/${requestId}/resubmit`, body);
      onDone(res.id);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} className="space-y-4">
      {error && <Alert>{error}</Alert>}
      {type === "PROMOTION" && (
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Proposed designation">
            <Select required value={form.newDesignation} onChange={set("newDesignation")}>
              <option value="">Choose a designation</option>
              {form.newDesignation && !(designations.data ?? []).includes(form.newDesignation) && <option value={form.newDesignation}>{form.newDesignation}</option>}
              {(designations.data ?? []).map((d) => <option key={d} value={d}>{d}</option>)}
            </Select>
          </Field>
          <Field label="Proposed grade" hint="Optional"><Input value={form.newGrade} onChange={set("newGrade")} maxLength={50} /></Field>
        </div>
      )}
      {raiserIsHr && (
        <div className="grid gap-3 sm:grid-cols-2">
          {type === "INCREMENT" && <Field label="Increment amount (PKR per month)"><Input type="number" min="1" step="any" required value={form.incrementAmount} onChange={set("incrementAmount")} /></Field>}
          <Field label="Effective date"><Input type="date" required value={form.effectiveDate} onChange={set("effectiveDate")} /></Field>
        </div>
      )}
      <Field label="Justification"><Textarea required minLength={10} value={form.justification} onChange={set("justification")} /></Field>
      <Button type="submit" loading={busy}>Resubmit</Button>
    </form>
  );
}
