"use client";

import { useState } from "react";
import { Alert, Button, Card, Field, Input, PageHeader, Spinner, Table, Td } from "@/components/ui";
import { del, patch, post } from "@/lib/api";
import { useApi } from "@/lib/useApi";
import { hasRole, useAuth } from "@/lib/auth";

type Designation = { id: number; name: string; active: boolean; employeeCount: number };

/** One row: rename in place, deactivate or reactivate, and delete when nobody holds it. */
function Row({ d, onChanged, onError }: { d: Designation; onChanged: (msg: string) => void; onError: (msg: string) => void }) {
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(d.name);
  const [busy, setBusy] = useState(false);

  const run = async (fn: () => Promise<string>) => {
    setBusy(true);
    try {
      onChanged(await fn());
    } catch (err) {
      onError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const rename = () =>
    run(async () => {
      const res = await patch<{ employeesUpdated: number }>(`/designations/${d.id}`, { name });
      setEditing(false);
      return `Renamed to "${name.trim()}". ${res.employeesUpdated} employee record${res.employeesUpdated === 1 ? " was" : "s were"} updated.`;
    });

  return (
    <tr>
      <Td className="min-w-[16rem]">
        {editing ? (
          <form className="flex flex-wrap items-center gap-2" onSubmit={(e) => { e.preventDefault(); rename(); }}>
            <Input value={name} onChange={(e) => setName(e.target.value)} aria-label={`New name for ${d.name}`} className="!w-56" autoFocus />
            <Button type="submit" loading={busy}>Save</Button>
            <Button variant="ghost" onClick={() => { setName(d.name); setEditing(false); }}>Cancel</Button>
          </form>
        ) : (
          <span className="font-medium text-slate-900">{d.name}</span>
        )}
      </Td>
      <Td className="tabular-nums">{d.employeeCount}</Td>
      <Td>
        <span className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-bold ${d.active ? "bg-emerald-100 text-emerald-800" : "bg-slate-100 text-slate-600"}`}>
          {d.active ? "Active" : "Inactive"}
        </span>
      </Td>
      <Td>
        {!editing && (
          <div className="flex flex-wrap gap-2">
            <Button variant="ghost" onClick={() => setEditing(true)}>Rename</Button>
            <Button
              variant="ghost"
              loading={busy}
              onClick={() => run(async () => {
                await patch(`/designations/${d.id}`, { active: !d.active });
                return d.active ? `"${d.name}" is no longer offered. Employees who hold it keep it.` : `"${d.name}" is offered again.`;
              })}
            >
              {d.active ? "Deactivate" : "Reactivate"}
            </Button>
            {d.employeeCount === 0 && (
              <Button
                variant="ghost"
                loading={busy}
                onClick={() => {
                  if (!window.confirm(`Delete "${d.name}" from the list?`)) return;
                  run(async () => {
                    await del(`/designations/${d.id}`);
                    return `"${d.name}" was deleted.`;
                  });
                }}
              >
                Delete
              </Button>
            )}
          </div>
        )}
      </Td>
    </tr>
  );
}

/**
 * HR's designation list: the job titles offered when adding or editing an employee and checked on import.
 * Employees keep their designation as text; renaming here updates everyone who holds it. HR only.
 */
export default function DesignationsPage() {
  const { user } = useAuth();
  const isHr = hasRole(user, "HR");
  const { data, loading, error, reload } = useApi<Designation[]>(isHr ? "/designations" : null);
  const [name, setName] = useState("");
  const [adding, setAdding] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  if (!isHr) return <Alert>Only HR can manage designations.</Alert>;

  const changed = (msg: string) => { setProblem(null); setNotice(msg); reload(); };
  const failed = (msg: string) => { setNotice(null); setProblem(msg); };

  const add = async (e: React.FormEvent) => {
    e.preventDefault();
    setAdding(true);
    try {
      await post("/designations", { name });
      changed(`"${name.trim()}" was added.`);
      setName("");
    } catch (err) {
      failed((err as Error).message);
    } finally {
      setAdding(false);
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Designations"
        subtitle="The job titles offered when HR adds or edits an employee, and checked when employees are imported. Renaming one updates every employee who holds it."
      />
      {notice && <Alert kind="success">{notice}</Alert>}
      {problem && <Alert>{problem}</Alert>}
      <Card title="Add designation">
        <form onSubmit={add} className="flex flex-wrap items-end gap-3">
          <Field label="Name"><Input required minLength={2} maxLength={100} value={name} onChange={(e) => setName(e.target.value)} /></Field>
          <Button type="submit" loading={adding}>Add</Button>
        </form>
      </Card>
      <Card title="Designations">
        {loading && !data ? <Spinner /> : error ? <Alert>{error}</Alert> : (
          <Table head={["Designation", "Active employees", "Status", ""]} empty="No designations yet. Add the first one above.">
            {data?.map((d) => <Row key={`${d.id}-${d.name}-${d.active}`} d={d} onChanged={changed} onError={failed} />)}
          </Table>
        )}
        <p className="mt-4 text-xs text-slate-500">
          A designation someone holds cannot be deleted; deactivate it instead, so it is no longer offered. Employees who hold it keep it.
          Hiring adds a new position title to this list automatically.
        </p>
      </Card>
    </div>
  );
}
