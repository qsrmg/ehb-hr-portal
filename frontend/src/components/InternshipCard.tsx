"use client";

import { useState } from "react";
import { Alert, Badge, Button, Card, Field, Input, Textarea } from "@/components/ui";
import { PolicyLink } from "@/components/PolicyLink";
import { post } from "@/lib/api";
import { fmtDate, fmtDateTime } from "@/lib/format";
import type { Profile } from "@/lib/types";

/**
 * Employment Eligibility Policy §7-9, slice 3: an intern's employment type, internship end date and decision
 * history — the same audience as probation status (self, Line Manager, HR, Management). Unlike probation,
 * extension and conversion are not a direct HR action: HR raises a request and a single Management step
 * decides it, so the forms here send to the approval engine rather than acting immediately.
 */
export function InternshipCard({ emp, canAct, onChanged }: { emp: Profile; canAct: boolean; onChanged?: () => void }) {
  const history = emp.internshipHistory;
  const [open, setOpen] = useState<"extend" | "convert" | null>(null);
  const [extendForm, setExtendForm] = useState({ newEndDate: "", reason: "" });
  const [convertNote, setConvertNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ kind: "success" | "error"; text: string } | null>(null);
  if (emp.employmentType == null) return null;
  if (emp.employmentType !== "INTERN" && !(history && history.length > 0)) return null;

  const extend = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setMsg(null);
    try {
      await post(`/hiring/internship/${emp.id}/extend`, extendForm);
      setMsg({ kind: "success", text: "Sent to Management for a decision." });
      setOpen(null);
      setExtendForm({ newEndDate: "", reason: "" });
      onChanged?.();
    } catch (err) {
      setMsg({ kind: "error", text: (err as Error).message });
    } finally {
      setBusy(false);
    }
  };

  const convert = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setMsg(null);
    try {
      await post(`/hiring/internship/${emp.id}/convert`, { note: convertNote });
      setMsg({ kind: "success", text: "Sent to Management for a decision." });
      setOpen(null);
      setConvertNote("");
      onChanged?.();
    } catch (err) {
      setMsg({ kind: "error", text: (err as Error).message });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card title="Internship" actions={<PolicyLink topic="internship" />}>
      <div className="space-y-4">
        <div className="flex flex-wrap items-center gap-3">
          <Badge tone={emp.employmentType === "INTERN" ? "amber" : "green"}>{emp.employmentType === "INTERN" ? "Intern" : "Permanent"}</Badge>
          {emp.employmentType === "INTERN" && (
            <span className="text-sm text-slate-600">{emp.internshipEndDate ? `Internship ends ${fmtDate(emp.internshipEndDate)}` : "No internship end date on record"}</span>
          )}
        </div>

        {msg && <Alert kind={msg.kind}>{msg.text}</Alert>}

        {canAct && emp.employmentType === "INTERN" && !open && (
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="secondary" onClick={() => setOpen("extend")}>Extend internship</Button>
            <Button size="sm" onClick={() => setOpen("convert")}>Convert to permanent</Button>
          </div>
        )}

        {canAct && open === "extend" && (
          <form onSubmit={extend} className="space-y-3 rounded-md p-3 ring-1 ring-slate-200">
            <Field label="New internship end date">
              <Input type="date" required value={extendForm.newEndDate} onChange={(e) => setExtendForm({ ...extendForm, newEndDate: e.target.value })} />
            </Field>
            <Field label="Reason" hint="Management decides from this reason"><Textarea required value={extendForm.reason} onChange={(e) => setExtendForm({ ...extendForm, reason: e.target.value })} /></Field>
            <div className="flex gap-2">
              <Button size="sm" type="submit" loading={busy}>Send to Management</Button>
              <Button size="sm" type="button" variant="ghost" onClick={() => setOpen(null)}>Cancel</Button>
            </div>
          </form>
        )}

        {canAct && open === "convert" && (
          <form onSubmit={convert} className="space-y-3 rounded-md p-3 ring-1 ring-slate-200">
            <Field label="Note for Management" hint="Performance, KPIs, attendance and position availability are not checked by the system — write them here for Management to judge">
              <Textarea required value={convertNote} onChange={(e) => setConvertNote(e.target.value)} />
            </Field>
            <div className="flex gap-2">
              <Button size="sm" type="submit" loading={busy}>Send to Management</Button>
              <Button size="sm" type="button" variant="ghost" onClick={() => setOpen(null)}>Cancel</Button>
            </div>
          </form>
        )}

        {history && history.length > 0 && (
          <div>
            <div className="mb-1 text-xs font-medium uppercase tracking-wide text-slate-500">History</div>
            <ul className="space-y-1 text-sm text-slate-600">
              {history.map((d) => (
                <li key={d.id}>
                  {d.kind === "CONVERTED" ? "Converted to permanent" : `Extended to ${fmtDate(d.newInternshipEndDate)}`} by {d.decidedBy}, {fmtDateTime(d.at)}
                  {d.reason && <> — {d.reason}</>}
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </Card>
  );
}
