"use client";

import { useState } from "react";
import { Alert, Button, Card, Field, Input, Select, Spinner, StatusBadge, Textarea } from "@/components/ui";
import { PolicyLink } from "@/components/PolicyLink";
import { post, patch } from "@/lib/api";
import { useApi } from "@/lib/useApi";
import { fmtDateTime } from "@/lib/format";

const RELATIONSHIPS: Record<string, string> = {
  PARENT: "Parent", GRANDPARENT: "Grandparent", IN_LAW: "In-law", SPOUSE_OR_PARTNER: "Spouse or domestic partner",
  COUSIN: "Cousin", CHILD: "Child", GRANDCHILD: "Grandchild", SIBLING: "Sibling", UNCLE_OR_AUNT: "Uncle or aunt",
  NIECE_OR_NEPHEW: "Niece or nephew", STEPPARENT: "Stepparent", STEPCHILD: "Stepchild", ADOPTED_CHILD: "Adopted child", OTHER: "Other",
};

type Declaration = {
  id: number; aboutEmployeeId: number | null; relativeName?: string; relationship: string; relationshipLabel: string;
  relativeEmployee: { id: number; fullName: string; code: string; department: string | null } | null;
  isApplicant: boolean; department: string | null; notes: string | null; declaredBy: string; createdAt: string; updatedAt: string;
};
export type ConflictFull = {
  id: number; kind: "REPORTING_LINE" | "SAME_DEPARTMENT"; status: "OPEN" | "RESOLVED_TRANSFER" | "ACCEPTED_EXCEPTION"; detectedAt: string; detailsHidden: false;
  employeeA: { id: number; fullName: string }; employeeB: { id: number; fullName: string };
  hodConfirmed: { by: string | null; at: string } | null; hrConfirmed: { by: string | null; at: string } | null;
  transferredEmployee: string | null; exceptionReason: string | null; discriminationFreeStatement: string | null; resolvedAt: string | null;
};
type ConflictHidden = { id: number; kind: string; status: string; detectedAt: string; detailsHidden: true };
export type Conflict = ConflictFull | ConflictHidden;
type Summary = {
  prompt?: boolean; confirmedNoneAt: string | null; declarationCollectedAt: string | null;
  declarations: Declaration[]; conflicts: Conflict[];
};
type Option = { id: number; fullName: string; code: string };

export const KIND_LABEL = { REPORTING_LINE: "Reporting-line conflict", SAME_DEPARTMENT: "Same-department conflict" } as const;
export const STATUS_LABEL = { OPEN: "Open", RESOLVED_TRANSFER: "Resolved by transfer", ACCEPTED_EXCEPTION: "Accepted exception" } as const;

function DeclarationForm({ employeeId, canActForOthers, initial, onDone, onCancel }: {
  employeeId: number; canActForOthers: boolean; initial?: Partial<Declaration> & { id?: number };
  onDone: () => Promise<void>; onCancel: () => void;
}) {
  const people = useApi<Option[]>(canActForOthers ? "/employees" : null);
  const [form, setForm] = useState({
    relativeName: initial?.relativeName ?? "", relationship: initial?.relationship ?? "SIBLING", relationshipOther: "",
    relativeEmployeeId: initial?.relativeEmployee?.id ? String(initial.relativeEmployee.id) : "",
    isApplicant: initial?.isApplicant ?? false, department: initial?.department ?? "", notes: initial?.notes ?? "",
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const body = {
        relativeName: form.relativeName, relationship: form.relationship,
        ...(form.relationship === "OTHER" ? { relationshipOther: form.relationshipOther } : {}),
        relativeEmployeeId: form.relativeEmployeeId ? Number(form.relativeEmployeeId) : undefined,
        isApplicant: form.isApplicant, department: form.department, notes: form.notes,
      };
      if (initial?.id) await patch(`/relatives/${initial.id}`, body);
      else await post("/relatives", { ...body, employeeId });
      await onDone();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={save} className="space-y-3 rounded-md p-3 ring-1 ring-slate-200">
      {error && <Alert>{error}</Alert>}
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Relative's name"><Input required value={form.relativeName} onChange={(e) => setForm({ ...form, relativeName: e.target.value })} /></Field>
        <Field label="Relationship">
          <Select value={form.relationship} onChange={(e) => setForm({ ...form, relationship: e.target.value })}>
            {Object.entries(RELATIONSHIPS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </Select>
        </Field>
        {form.relationship === "OTHER" && (
          <Field label="Describe the relationship"><Input required value={form.relationshipOther} onChange={(e) => setForm({ ...form, relationshipOther: e.target.value })} /></Field>
        )}
        {canActForOthers && (
          <Field label="Their employee record, if they work at EHB" hint="Leave as — if they are not (yet) an employee">
            <Select value={form.relativeEmployeeId} onChange={(e) => setForm({ ...form, relativeEmployeeId: e.target.value })}>
              <option value="">—</option>
              {people.data?.filter((p) => p.id !== employeeId).map((p) => <option key={p.id} value={p.id}>{p.fullName} ({p.code})</option>)}
            </Select>
          </Field>
        )}
        {!form.relativeEmployeeId && (
          <>
            <label className="flex items-center gap-2 text-sm text-slate-700 sm:col-span-2">
              <input type="checkbox" checked={form.isApplicant} onChange={(e) => setForm({ ...form, isApplicant: e.target.checked })} />
              They have applied, or are applying, for a job at EHB
            </label>
            {form.isApplicant && (
              <Field label="Department they are in or applying to" className="sm:col-span-2"><Input value={form.department} onChange={(e) => setForm({ ...form, department: e.target.value })} /></Field>
            )}
          </>
        )}
        <Field label="Notes (optional)" className="sm:col-span-2"><Textarea value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} /></Field>
      </div>
      <div className="flex gap-2">
        <Button size="sm" type="submit" loading={busy}>{initial?.id ? "Save" : "Declare"}</Button>
        <Button size="sm" type="button" variant="ghost" onClick={onCancel}>Cancel</Button>
      </div>
    </form>
  );
}

export function ConflictRow({ conflict, canDecide, onChanged }: { conflict: Conflict; canDecide: boolean; onChanged: () => void }) {
  const [deciding, setDeciding] = useState(false);
  const [form, setForm] = useState({ outcome: "TRANSFER", transferredEmployeeId: "", exceptionReason: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (conflict.detailsHidden) {
    return (
      <li className="rounded-md bg-slate-50 p-3 text-sm text-slate-700 ring-1 ring-slate-200">
        A conflict exists on your team (Code of Conduct §19). <StatusBadge status={conflict.status} label={STATUS_LABEL[conflict.status as keyof typeof STATUS_LABEL]} /> — details are visible to HR, Management and the relevant Head of Department.
      </li>
    );
  }
  const c = conflict;
  const canAct = c.status === "OPEN" && canDecide;
  const act = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
      setDeciding(false);
      onChanged();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <li className="rounded-md bg-slate-50 p-3 text-sm ring-1 ring-slate-200">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-medium text-slate-800">{KIND_LABEL[c.kind]}: {c.employeeA.fullName} and {c.employeeB.fullName}</span>
        <StatusBadge status={c.status} label={STATUS_LABEL[c.status]} />
      </div>
      {error && <div className="mt-2"><Alert>{error}</Alert></div>}
      {c.hodConfirmed && <div className="mt-1 text-xs text-slate-500">HOD confirmed by {c.hodConfirmed.by} · {fmtDateTime(c.hodConfirmed.at)}</div>}
      {c.hrConfirmed && <div className="mt-1 text-xs text-slate-500">Head HR confirmed by {c.hrConfirmed.by} · {fmtDateTime(c.hrConfirmed.at)}</div>}
      {c.status !== "OPEN" && (
        <div className="mt-1 text-xs text-slate-600">
          {c.transferredEmployee && <>Transferred: {c.transferredEmployee}. </>}
          {c.exceptionReason && <>Reason: {c.exceptionReason}. </>}
          {c.discriminationFreeStatement}
        </div>
      )}
      {canAct && !deciding && (
        <div className="mt-2">
          {!c.hodConfirmed && !c.hrConfirmed ? (
            <Button size="sm" variant="secondary" onClick={() => setDeciding(true)}>Propose a decision</Button>
          ) : (
            <Button size="sm" variant="secondary" loading={busy} onClick={() => act(() => post(`/relatives/conflicts/${c.id}/confirm`))}>Confirm the proposed decision</Button>
          )}
        </div>
      )}
      {canAct && deciding && (
        <div className="mt-2 space-y-2 rounded-md bg-white p-2 ring-1 ring-slate-200">
          <Select value={form.outcome} onChange={(e) => setForm({ ...form, outcome: e.target.value })}>
            <option value="TRANSFER">Resolve by transfer</option>
            <option value="EXCEPTION">Accept an exception</option>
          </Select>
          {form.outcome === "TRANSFER" ? (
            <Select value={form.transferredEmployeeId} onChange={(e) => setForm({ ...form, transferredEmployeeId: e.target.value })}>
              <option value="">Who is being transferred?</option>
              <option value={c.employeeA.id}>{c.employeeA.fullName}</option>
              <option value={c.employeeB.id}>{c.employeeB.fullName}</option>
            </Select>
          ) : (
            <Textarea placeholder="Written reason for accepting this exception" value={form.exceptionReason} onChange={(e) => setForm({ ...form, exceptionReason: e.target.value })} />
          )}
          <div className="flex gap-2">
            <Button
              size="sm"
              loading={busy}
              onClick={() =>
                act(() =>
                  post(`/relatives/conflicts/${c.id}/decide`, {
                    outcome: form.outcome,
                    transferredEmployeeId: form.outcome === "TRANSFER" ? Number(form.transferredEmployeeId) : undefined,
                    exceptionReason: form.outcome === "EXCEPTION" ? form.exceptionReason : undefined,
                  }),
                )
              }
            >
              Submit (waits for the other Head to confirm)
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setDeciding(false)}>Cancel</Button>
          </div>
        </div>
      )}
    </li>
  );
}

/**
 * Code of Conduct §19 (Employment of Relatives): declarations and conflicts for one employee. Used on the
 * profile page (`isSelf`, prompts to declare or confirm none) and the admin employee record (`canAct` for
 * HR to add/edit on their behalf, mark the declaration collected, and decide conflicts as Head HR).
 */
export function RelativesCard({ employeeId, isSelf, canAct }: { employeeId: number; isSelf: boolean; canAct: boolean }) {
  const { data, loading, error, reload } = useApi<Summary>(`/relatives/summary/${employeeId}`);
  const [adding, setAdding] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [msg, setMsg] = useState<{ kind: "success" | "error"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  if (loading) return <Spinner />;
  if (error || !data) return null;

  const confirmNone = async () => {
    setBusy(true);
    setMsg(null);
    try {
      await post("/relatives/confirm-none");
      setMsg({ kind: "success", text: "Recorded: no relatives declared." });
      await reload();
    } catch (err) {
      setMsg({ kind: "error", text: (err as Error).message });
    } finally {
      setBusy(false);
    }
  };

  const markCollected = async () => {
    setBusy(true);
    setMsg(null);
    try {
      await post(`/relatives/collected/${employeeId}`);
      setMsg({ kind: "success", text: "Marked as collected." });
      await reload();
    } catch (err) {
      setMsg({ kind: "error", text: (err as Error).message });
    } finally {
      setBusy(false);
    }
  };

  const canEditDeclaration = isSelf || canAct;

  return (
    <Card title="Relatives at EHB" actions={<><PolicyLink topic="code_of_conduct" />{(isSelf || canAct) && !adding && <Button size="sm" onClick={() => setAdding(true)}>Declare a relative</Button>}</>}>
      <div className="space-y-4">
        {msg && <Alert kind={msg.kind}>{msg.text}</Alert>}

        {data.prompt && (
          <Alert kind="warning">
            Please confirm whether you have any relatives working at EHB, or applying for a role (Code of Conduct §19).
            {" "}<button type="button" className="font-semibold underline" onClick={confirmNone} disabled={busy}>I have no relatives at EHB</button>, or declare one below.
          </Alert>
        )}

        {!isSelf && canAct && (
          <div className="text-sm text-slate-600">
            {data.declarationCollectedAt ? (
              <>Declaration collected.</>
            ) : (
              <Button size="sm" variant="secondary" loading={busy} onClick={markCollected}>Mark declaration collected</Button>
            )}
          </div>
        )}

        {adding && (
          <DeclarationForm employeeId={employeeId} canActForOthers={canAct} onCancel={() => setAdding(false)} onDone={async () => { setAdding(false); await reload(); }} />
        )}

        {data.declarations.length > 0 && (
          <ul className="space-y-2">
            {data.declarations.map((d) =>
              editingId === d.id ? (
                <DeclarationForm key={d.id} employeeId={employeeId} canActForOthers={canAct} initial={d} onCancel={() => setEditingId(null)} onDone={async () => { setEditingId(null); await reload(); }} />
              ) : (
                <li key={d.id} className="rounded-md bg-slate-50 p-3 text-sm ring-1 ring-slate-200">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-medium text-slate-800">
                      {d.relativeEmployee ? d.relativeEmployee.fullName : d.relativeName} — {d.relationshipLabel}
                    </span>
                    {canEditDeclaration && <Button size="sm" variant="ghost" onClick={() => setEditingId(d.id)}>Edit</Button>}
                  </div>
                  <div className="mt-1 text-xs text-slate-500">
                    {d.relativeEmployee ? `${d.relativeEmployee.code}${d.relativeEmployee.department ? ` · ${d.relativeEmployee.department}` : ""}` : d.isApplicant ? `Applicant${d.department ? ` · ${d.department}` : ""}` : "Not an EHB employee"}
                  </div>
                  {d.notes && <div className="mt-1 text-xs text-slate-600">{d.notes}</div>}
                </li>
              ),
            )}
          </ul>
        )}

        {data.conflicts.length > 0 && (
          <div>
            <div className="mb-1 text-xs font-medium uppercase tracking-wide text-slate-500">Conflicts</div>
            <ul className="space-y-2">
              {data.conflicts.map((c) => (
                <ConflictRow key={c.id} conflict={c} canDecide={canAct && !isSelf} onChanged={reload} />
              ))}
            </ul>
          </div>
        )}
      </div>
    </Card>
  );
}
