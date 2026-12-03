"use client";

import Link from "next/link";
import { useEffect, useId, useRef, useState } from "react";
import { Alert, Button, Card, Field, Input, Select, Spinner } from "@/components/ui";
import { api, put } from "@/lib/api";
import { useApi } from "@/lib/useApi";
import type { Profile } from "@/lib/types";

type Option = { id: number; fullName: string; code: string; designation: string | null; unavailable: string | null };
type Step = { stepId: number; requestId: number; title: string; label: string; approver: string | null };
type Preview = {
  managerChanged: boolean;
  departmentChanged: boolean;
  newManager: { id: number; fullName: string } | null;
  oldManager: { id: number; fullName: string } | null;
  move: Step[];
  keep: (Step & { reason: string })[];
  clearance: { clearanceId: number; exitCaseId: number; move: boolean } | null;
  notified: string[];
};
type Line = {
  above: { id: number; fullName: string; designation: string | null }[];
  employee: { id: number; fullName: string; designation: string | null };
  reports: { id: number; fullName: string; designation: string | null; status: string }[];
  ceoId: number | null;
};
type Msg = { kind: "success" | "error"; text: string } | null;

/**
 * Searchable Line Manager picker (a combobox, no extra library): type to filter active employees by name, code
 * or designation; arrow keys move, Enter chooses, Escape closes. People in the employee's own team are listed
 * but cannot be chosen (that would close a loop) and say why. "No Line Manager" is always the first option.
 */
function ManagerPicker({ options, value, onChange, disabled }: { options: Option[]; value: number | null; onChange: (id: number | null) => void; disabled?: boolean }) {
  const listId = useId();
  const selected = options.find((o) => o.id === value) ?? null;
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const q = query.trim().toLowerCase();
  const matches = [
    { id: null as number | null, fullName: "No Line Manager", code: "", designation: null, unavailable: null },
    ...options.filter((o) => !q || [o.fullName, o.code, o.designation ?? ""].some((t) => t.toLowerCase().includes(q))),
  ].slice(0, 9);
  const choose = (o: (typeof matches)[number]) => {
    if (o.unavailable) return;
    onChange(o.id);
    setQuery("");
    setOpen(false);
  };
  const move = (delta: number) => {
    setOpen(true);
    setActive((i) => (i + delta + matches.length) % matches.length);
  };

  return (
    <div className="relative">
      <Input
        role="combobox"
        aria-expanded={open}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={open ? `${listId}-${active}` : undefined}
        disabled={disabled}
        placeholder={selected ? `${selected.fullName} (${selected.code})` : "No Line Manager: type a name or code"}
        value={open ? query : selected ? `${selected.fullName} (${selected.code})` : ""}
        onFocus={() => { setOpen(true); setActive(0); }}
        onBlur={() => setTimeout(() => setOpen(false), 120)}
        onChange={(e) => { setQuery(e.target.value); setOpen(true); setActive(0); }}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") { e.preventDefault(); move(1); }
          else if (e.key === "ArrowUp") { e.preventDefault(); move(-1); }
          else if (e.key === "Enter" && open) { e.preventDefault(); const o = matches[active]; if (o) choose(o); }
          else if (e.key === "Escape") { setOpen(false); setQuery(""); }
        }}
      />
      {open && (
        <ul id={listId} role="listbox" className="absolute z-20 mt-1 max-h-72 w-full overflow-auto rounded-xl border border-slate-200 bg-white py-1 text-sm shadow-lg">
          {matches.length === 1 && q && <li className="px-3 py-2 text-slate-500">No active employee matches “{query.trim()}”.</li>}
          {matches.map((o, i) => (
            <li
              key={o.id ?? "none"}
              id={`${listId}-${i}`}
              role="option"
              aria-selected={o.id === value}
              aria-disabled={Boolean(o.unavailable)}
              onMouseDown={(e) => { e.preventDefault(); choose(o); }}
              onMouseEnter={() => setActive(i)}
              className={`cursor-pointer px-3 py-2 ${i === active ? "bg-blue-50" : ""} ${o.unavailable ? "cursor-not-allowed text-slate-400" : "text-slate-800"}`}
            >
              <div className="font-medium">{o.fullName}{o.code && <span className="font-normal text-slate-500"> ({o.code})</span>}</div>
              {(o.designation || o.unavailable) && <div className={`text-xs ${o.unavailable ? "text-slate-500" : "text-slate-500"}`}>{o.unavailable ?? o.designation}</div>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** The reporting line for HR: everyone above (top first), this employee, then their direct reports. */
function ReportingLine({ line }: { line: Line }) {
  return (
    <div>
      <div className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-slate-500">Reporting line</div>
      <ol className="space-y-1" aria-label="Reporting line, from the top">
        {line.above.map((p, i) => (
          <li key={p.id} className="flex items-center gap-2 text-sm" style={{ paddingLeft: `${i * 14}px` }}>
            <span aria-hidden="true" className="text-slate-300">{i ? "└" : "●"}</span>
            <Link href={`/admin/employees/${p.id}`} className="font-medium text-slate-700 hover:text-accent hover:underline">{p.fullName}</Link>
            {p.designation && <span className="truncate text-xs text-slate-500">{p.designation}</span>}
            {p.id === line.ceoId && <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-bold text-slate-600">CEO</span>}
          </li>
        ))}
        <li className="flex items-center gap-2 text-sm" style={{ paddingLeft: `${line.above.length * 14}px` }}>
          <span aria-hidden="true" className="text-slate-300">{line.above.length ? "└" : "●"}</span>
          <span className="rounded-md bg-blue-50 px-1.5 font-bold text-[#0B1F4D]">{line.employee.fullName}</span>
          {line.employee.designation && <span className="truncate text-xs text-slate-500">{line.employee.designation}</span>}
          {line.employee.id === line.ceoId && <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-bold text-slate-600">CEO</span>}
        </li>
      </ol>
      <div className="mt-3 text-sm" style={{ paddingLeft: `${(line.above.length + 1) * 14}px` }}>
        {line.reports.length === 0 ? (
          <p className="text-xs text-slate-500">No direct reports.</p>
        ) : (
          <ul className="space-y-1" aria-label="Direct reports">
            {line.reports.map((r) => (
              <li key={r.id} className="flex items-center gap-2">
                <span aria-hidden="true" className="text-slate-300">└</span>
                <Link href={`/admin/employees/${r.id}`} className="text-slate-700 hover:text-accent hover:underline">{r.fullName}</Link>
                {r.designation && <span className="truncate text-xs text-slate-500">{r.designation}</span>}
                {r.status !== "ACTIVE" && <span className="text-xs text-slate-500">(inactive)</span>}
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

/**
 * HR's Employment card on an employee's record: department, Line Manager, designation and grade, with its own
 * Save. A change of department, Line Manager or grade first shows a confirmation with what will happen
 * (approvals that move or stay, an exit clearance card, who is told); the Line Manager rules are checked by
 * the server before anything is shown. Designation alone saves straight away.
 */
export function EmploymentCard({ emp, onSaved, onMessage }: { emp: Profile; onSaved: () => void; onMessage: (m: Msg) => void }) {
  const depts = useApi<{ id: number; name: string }[]>("/departments");
  const designations = useApi<{ id: number; name: string; active: boolean }[]>("/designations");
  const options = useApi<{ isCeo: boolean; options: Option[] }>(`/employees/${emp.id}/manager-options`);
  const line = useApi<Line>(`/employees/${emp.id}/reporting-line`);
  const initial = { departmentId: emp.department?.id ?? null, managerId: emp.manager?.id ?? null, designation: emp.designation ?? "", grade: emp.grade ?? "" };
  const [form, setForm] = useState(initial);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [moveApprovals, setMoveApprovals] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    if (preview && dialog.current && !dialog.current.open) dialog.current.showModal();
  }, [preview]);

  const offered = (designations.data ?? []).filter((d) => d.active).map((d) => d.name);
  const keepCurrent = emp.designation && !offered.includes(emp.designation) ? emp.designation : null;
  const deptName = (id: number | null) => depts.data?.find((d) => d.id === id)?.name ?? "none";
  const changed = {
    department: form.departmentId !== initial.departmentId,
    manager: form.managerId !== initial.managerId,
    grade: form.grade.trim() !== initial.grade,
    designation: form.designation !== initial.designation,
  };
  const anyChange = Object.values(changed).some(Boolean);

  const send = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await put<{ managerChange: { moved: Step[]; kept: Step[]; clearanceMoved: boolean } | null }>(`/employees/${emp.id}/employment`, {
        departmentId: form.departmentId, managerId: form.managerId, designation: form.designation || null, grade: form.grade.trim() || null, moveApprovals,
      });
      dialog.current?.close();
      setPreview(null);
      const mc = res.managerChange;
      onMessage({
        kind: "success",
        text: `Employment saved and recorded in the audit log.${mc ? ` ${mc.moved.length} pending approval${mc.moved.length === 1 ? "" : "s"} moved${mc.clearanceMoved ? ", and the exit clearance card" : ""}; ${mc.kept.length} left where they were.` : ""}`,
      });
      onSaved();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    onMessage(null);
    if (!anyChange) { setError("Nothing has changed."); return; }
    if (!changed.department && !changed.manager && !changed.grade) { await send(); return; }
    setBusy(true);
    setError(null);
    try {
      const qs = new URLSearchParams({ managerId: form.managerId == null ? "" : String(form.managerId), departmentId: form.departmentId == null ? "" : String(form.departmentId) });
      setMoveApprovals(true);
      setPreview(await api<Preview>(`/employees/${emp.id}/employment-preview?${qs}`));
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const movable = preview ? preview.move.length + (preview.clearance?.move ? 1 : 0) : 0;

  return (
    <Card title="Employment">
      <form onSubmit={save} className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,18rem)]">
        <div className="space-y-4">
          {error && <Alert>{error}</Alert>}
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Department">
              <Select value={form.departmentId ?? ""} onChange={(e) => setForm({ ...form, departmentId: e.target.value ? Number(e.target.value) : null })}>
                <option value="">—</option>
                {depts.data?.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
              </Select>
            </Field>
            <Field
              label="Line Manager"
              hint={options.data?.isCeo ? "This employee is the CEO (set in Settings), so they have no Line Manager." : "Active employees only. People in this employee's own team cannot be chosen."}
            >
              {options.loading && !options.data ? <Spinner /> : (
                <ManagerPicker options={options.data?.options ?? []} value={form.managerId} onChange={(id) => setForm({ ...form, managerId: id })} disabled={options.data?.isCeo && form.managerId == null} />
              )}
            </Field>
            <Field label="Designation" hint="Add or rename designations under Designations">
              <Select value={form.designation} onChange={(e) => setForm({ ...form, designation: e.target.value })}>
                <option value="">—</option>
                {offered.map((name) => <option key={name} value={name}>{name}</option>)}
                {keepCurrent && <option value={keepCurrent}>{keepCurrent} (not on the current list)</option>}
              </Select>
            </Field>
            <Field label="Grade" hint="Replacements keep this grade unless Finance approves a change">
              <Input value={form.grade} onChange={(e) => setForm({ ...form, grade: e.target.value })} />
            </Field>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <Button type="submit" loading={busy && !preview} disabled={!anyChange}>Save employment</Button>
            {anyChange && <Button type="button" variant="ghost" onClick={() => { setForm(initial); setError(null); }}>Undo changes</Button>}
            <span className="text-xs text-slate-500">Department, Line Manager and grade changes are confirmed before saving.</span>
          </div>
        </div>
        <div className="rounded-xl border border-slate-100 bg-slate-50/60 p-4">
          {line.data ? <ReportingLine line={line.data} /> : line.error ? <p className="text-sm text-slate-500">{line.error}</p> : <Spinner />}
        </div>
      </form>

      <dialog
        ref={dialog}
        aria-labelledby="employment-confirm-title"
        onClose={() => setPreview(null)}
        className="w-[min(40rem,calc(100vw-2rem))] rounded-2xl p-0 shadow-2xl backdrop:bg-slate-900/40"
      >
        {preview && (
          <div className="space-y-4 p-5">
            <h2 id="employment-confirm-title" className="font-display text-lg font-bold text-[#0B1F4D]">Confirm changes to {emp.fullName}&apos;s employment</h2>
            <ul className="space-y-1 text-sm text-slate-700">
              {changed.department && <li>Department: <strong>{deptName(initial.departmentId)}</strong> → <strong>{deptName(form.departmentId)}</strong></li>}
              {changed.manager && <li>Line Manager: <strong>{preview.oldManager?.fullName ?? "none"}</strong> → <strong>{preview.newManager?.fullName ?? "none"}</strong></li>}
              {changed.grade && <li>Grade: <strong>{initial.grade || "none"}</strong> → <strong>{form.grade.trim() || "none"}</strong> (audit log only, nobody is notified)</li>}
              {changed.designation && <li>Designation: <strong>{initial.designation || "none"}</strong> → <strong>{form.designation || "none"}</strong></li>}
            </ul>

            {changed.manager && (
              <div className="space-y-3 rounded-xl bg-slate-50 p-4">
                {movable > 0 ? (
                  <>
                    <label className="flex items-start gap-2 text-sm font-semibold text-slate-800">
                      <input type="checkbox" className="mt-1" checked={moveApprovals} onChange={(e) => setMoveApprovals(e.target.checked)} />
                      <span>
                        Move {preview.move.length} pending approval{preview.move.length === 1 ? "" : "s"}
                        {preview.clearance?.move ? " and the open exit clearance card" : ""} to {preview.newManager?.fullName}
                      </span>
                    </label>
                    {preview.move.length > 0 && (
                      <ul className="ml-6 list-disc space-y-0.5 text-sm text-slate-600">
                        {preview.move.map((s) => <li key={s.stepId}><Link href={`/requests/${s.requestId}`} className="hover:underline">{s.title}</Link> ({s.label} step)</li>)}
                      </ul>
                    )}
                  </>
                ) : (
                  <p className="text-sm text-slate-600">No pending Line Manager approvals to move.</p>
                )}
                {preview.keep.length > 0 && (
                  <div>
                    <div className="text-sm font-semibold text-slate-700">Staying where they are ({preview.keep.length})</div>
                    <ul className="ml-6 mt-1 list-disc space-y-0.5 text-sm text-slate-600">
                      {preview.keep.map((s) => <li key={s.stepId}><Link href={`/requests/${s.requestId}`} className="hover:underline">{s.title}</Link>, {s.label} ({s.approver ?? "—"}): {s.reason}</li>)}
                    </ul>
                  </div>
                )}
                {preview.clearance && !preview.clearance.move && <p className="text-sm text-slate-600">The open exit clearance card stays with {preview.oldManager?.fullName}.</p>}
              </div>
            )}

            <p className="text-sm text-slate-600">
              {preview.notified.length
                ? <>Told in the portal and by email (no request details): {preview.notified.join(", ")}.</>
                : <>Nobody is notified; the change is recorded in the audit log.</>}
              {changed.manager && preview.newManager && " The new Line Manager gets the Line Manager role if they do not have it. No role is removed."}
            </p>
            {error && <Alert>{error}</Alert>}
            <div className="flex flex-wrap justify-end gap-2">
              <Button type="button" variant="ghost" onClick={() => dialog.current?.close()}>Cancel</Button>
              <Button type="button" onClick={send} loading={busy}>Confirm and save</Button>
            </div>
          </div>
        )}
      </dialog>
    </Card>
  );
}
