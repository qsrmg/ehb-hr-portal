"use client";

import Link from "next/link";
import { useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Alert, Button, Card, Field, Input, PageHeader, Select, Spinner, StatusBadge, Table, Td } from "@/components/ui";
import { ImportForm } from "@/components/ImportResult";
import { post } from "@/lib/api";
import { hasRole, ROLE_LABELS, useAuth, type Role } from "@/lib/auth";
import { useApi } from "@/lib/useApi";
import { fmtDate } from "@/lib/format";

type Row = {
  id: number; code: string; fullName: string; email: string; designation: string | null; department: string | null; manager: string | null;
  roles: Role[]; status: string; joiningDate: string; probationStatus?: "ON_PROBATION" | "DUE" | "CONFIRMED";
};
type Dept = { id: number; name: string };
type ImportResult = { rowsRead: number; created: { code: string; fullName: string; email: string }[]; skipped: { row: number; reason: string }[]; managersLinked: number; managerProblems?: { row: number; reason: string }[]; initialPassword: string };

type HireContext = {
  id: number; title: string; grade: string | null; department: { id: number; name: string }; reportsTo: { id: number; fullName: string } | null; targetStartDate: string;
  applications: { id: number; name: string; email: string | null; internal: boolean; stage: string }[];
};

type DesignationItem = { id: number; name: string; active: boolean };
/** The active designations on HR's list (only HR can read it, and only HR sees these forms). */
const activeNames = (list: DesignationItem[] | null) => (list ?? []).filter((d) => d.active).map((d) => d.name);

/** Add employee for an external candidate hired through a requisition: pre-filled, and the candidate is marked hired. */
function HireForm({ ctx, applicationId }: { ctx: HireContext; applicationId: number }) {
  const router = useRouter();
  const app = ctx.applications.find((a) => a.id === applicationId);
  const [f, setF] = useState({ fullName: app?.name ?? "", email: "", personalEmail: app?.email ?? "", joiningDate: ctx.targetStartDate, designation: ctx.title, grade: ctx.grade ?? "" });
  const designations = useApi<DesignationItem[]>("/designations");
  const offered = activeNames(designations.data);
  // A brand-new position's title may not be on the list yet; hiring adds it (server side, audited).
  const titleIsNew = !(designations.data ?? []).some((d) => d.name.toLowerCase() === ctx.title.trim().toLowerCase());
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  if (!app || app.internal) return <Alert>That candidate cannot be hired through Add employee.</Alert>;
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value });
  return (
    <Card title={`New employee from requisition #${ctx.id}: ${ctx.title}`}>
      <form
        className="grid gap-4 sm:grid-cols-2"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          setError(null);
          try {
            const created = await post<{ id: number }>("/employees", {
              ...f, grade: f.grade || null, personalEmail: f.personalEmail || null, departmentId: ctx.department.id, managerId: ctx.reportsTo?.id ?? null, applicationId,
            });
            router.push(`/admin/employees/${created.id}?created=1`);
          } catch (err) {
            setError((err as Error).message);
          } finally {
            setBusy(false);
          }
        }}
      >
        {error && <div className="sm:col-span-2"><Alert>{error}</Alert></div>}
        <p className="text-sm text-slate-600 sm:col-span-2">{ctx.department.name}, reporting to {ctx.reportsTo?.fullName ?? "—"}. Creating the record marks {app.name} as hired on the requisition.</p>
        <Field label="Full name"><Input required value={f.fullName} onChange={set("fullName")} /></Field>
        <Field label="Work email" hint="Their new company email"><Input type="email" required value={f.email} onChange={set("email")} /></Field>
        <Field label="Personal email"><Input type="email" value={f.personalEmail} onChange={set("personalEmail")} /></Field>
        <Field label="Joining date"><Input type="date" required value={f.joiningDate} onChange={set("joiningDate")} /></Field>
        <Field label="Designation" hint={titleIsNew && f.designation === ctx.title ? "This position title is added to the designation list when you create the employee." : undefined}>
          <Select value={f.designation} onChange={(e) => setF({ ...f, designation: e.target.value })}>
            <option value="">—</option>
            {titleIsNew && <option value={ctx.title}>{ctx.title} (new position)</option>}
            {offered.map((name) => <option key={name} value={name}>{name}</option>)}
          </Select>
        </Field>
        <Field label="Grade"><Input value={f.grade} onChange={set("grade")} /></Field>
        <div className="flex items-end"><Button type="submit" loading={busy}>Create employee</Button></div>
      </form>
    </Card>
  );
}

export default function EmployeesPage() {
  const { user } = useAuth();
  const router = useRouter();
  const isHr = hasRole(user, "HR");
  const canSeeDueCount = hasRole(user, "HR", "MANAGEMENT", "FINANCE", "ADMIN");
  const dueCount = useApi<{ count: number }>(canSeeDueCount ? "/employees/probation-due-count" : null);
  const search = useSearchParams();
  const [q, setQ] = useState("");
  // ?status= and ?onLeave=today (e.g. from the dashboard's Employee snapshot) set the starting filters.
  const [status, setStatus] = useState(["ACTIVE", "INACTIVE", "ALL"].includes(search.get("status") ?? "") ? search.get("status")! : "ACTIVE");
  const [onLeaveToday, setOnLeaveToday] = useState(search.get("onLeave") === "today");
  const [departmentId, setDepartmentId] = useState("");
  const { data, loading, error, reload } = useApi<Row[]>(`/employees?status=${status}&q=${encodeURIComponent(q)}${departmentId ? `&departmentId=${departmentId}` : ""}${onLeaveToday ? "&onLeave=today" : ""}`);
  const depts = useApi<Dept[]>("/departments");
  const [result, setResult] = useState<ImportResult | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [showNew, setShowNew] = useState(false);
  const [newEmp, setNewEmp] = useState({ fullName: "", email: "", joiningDate: "", designation: "", departmentId: "" });
  const [createError, setCreateError] = useState<string | null>(null);
  const hireId = Number(search.get("hire")) || null;
  const requisitionId = Number(search.get("requisition")) || null;
  const hireCtx = useApi<HireContext>(isHr && hireId && requisitionId ? `/hiring/requisitions/${requisitionId}` : null);
  const designations = useApi<DesignationItem[]>(isHr && showNew ? "/designations" : null);

  const create = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreateError(null);
    try {
      const created = await post<{ id: number; initialPassword: string }>("/employees", {
        ...newEmp, departmentId: newEmp.departmentId ? Number(newEmp.departmentId) : null, designation: newEmp.designation || null,
      });
      router.push(`/admin/employees/${created.id}?created=1`);
    } catch (err) {
      setCreateError((err as Error).message);
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader title="Employees" subtitle="Employee records. HR changes job, department, manager and salary fields." actions={isHr && <Button onClick={() => setShowNew(!showNew)}>Add employee</Button>} />

      {!!dueCount.data?.count && (
        <Alert kind="warning">
          {dueCount.data.count} employee{dueCount.data.count === 1 ? "" : "s"} {dueCount.data.count === 1 ? "is" : "are"} waiting on a confirmation decision — look for <StatusBadge status="DUE" /> below.
        </Alert>
      )}

      {hireId && hireCtx.error && <Alert>{hireCtx.error}</Alert>}
      {hireId && hireCtx.data && <HireForm ctx={hireCtx.data} applicationId={hireId} />}

      {isHr && showNew && (
        <Card title="New employee">
          <form onSubmit={create} className="grid gap-4 sm:grid-cols-2">
            {createError && <div className="sm:col-span-2"><Alert>{createError}</Alert></div>}
            <Field label="Full name"><Input required value={newEmp.fullName} onChange={(e) => setNewEmp({ ...newEmp, fullName: e.target.value })} /></Field>
            <Field label="Work email"><Input type="email" required value={newEmp.email} onChange={(e) => setNewEmp({ ...newEmp, email: e.target.value })} /></Field>
            <Field label="Joining date" hint="The code is generated from the joining year, e.g. EHB-2026-008"><Input type="date" required value={newEmp.joiningDate} onChange={(e) => setNewEmp({ ...newEmp, joiningDate: e.target.value })} /></Field>
            <Field label="Designation" hint="Add new designations under Designations">
              <Select value={newEmp.designation} onChange={(e) => setNewEmp({ ...newEmp, designation: e.target.value })}>
                <option value="">—</option>
                {activeNames(designations.data).map((name) => <option key={name} value={name}>{name}</option>)}
              </Select>
            </Field>
            <Field label="Department">
              <Select value={newEmp.departmentId} onChange={(e) => setNewEmp({ ...newEmp, departmentId: e.target.value })}>
                <option value="">—</option>
                {depts.data?.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
              </Select>
            </Field>
            <div className="flex items-end"><Button type="submit">Create and edit details</Button></div>
          </form>
        </Card>
      )}

      {isHr && !importOpen && (
        <div><Button variant="secondary" onClick={() => setImportOpen(true)}>Import from Google Form</Button></div>
      )}
      {isHr && importOpen && (
        <Card title="Import from the Employee Personal Information Google Form" actions={<Button variant="ghost" size="sm" onClick={() => setImportOpen(false)}>Close</Button>}>
          <p className="mb-3 text-sm text-slate-600">
            Export the form responses as CSV or Excel. Columns are matched by name (Full Name, Work Email, CNIC, Phone, Department, Designation, Date of Joining, Machine ID, Line Manager Email, Bank Name, Account Number…). Existing emails are skipped. Sample: <code className="text-xs">backend/samples/employees-google-form.csv</code>
          </p>
          <ImportForm<ImportResult> path="/employees/import" onDone={(r) => { setResult(r); reload(); }} />
          {result && (
            <div className="mt-4 space-y-2">
              <Alert kind="success">
                Read {result.rowsRead} rows · created {result.created.length} employees · linked {result.managersLinked} managers. New employees log in with <strong>{result.initialPassword}</strong> and must change it.
              </Alert>
              {result.created.length > 0 && <p className="text-sm text-slate-600">Created: {result.created.map((c) => `${c.fullName} (${c.code})`).join(", ")}</p>}
              {result.skipped.length > 0 && <Alert kind="warning">Skipped: {result.skipped.map((s) => `row ${s.row}: ${s.reason}`).join("; ")}</Alert>}
              {!!result.managerProblems?.length && <Alert kind="warning">Line Manager not linked: {result.managerProblems.map((s) => `row ${s.row}: ${s.reason}`).join("; ")} Set it on their Employment card.</Alert>}
            </div>
          )}
        </Card>
      )}

      <Card
        title={`Employees${data ? ` (${data.length})` : ""}`}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Input placeholder="Search name, code, email" value={q} onChange={(e) => setQ(e.target.value)} className="!w-56" />
            <Select value={departmentId} onChange={(e) => setDepartmentId(e.target.value)} className="!w-44" aria-label="Department">
              <option value="">All departments</option>
              {depts.data?.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
            </Select>
            <Select value={status} onChange={(e) => setStatus(e.target.value)} className="!w-32" aria-label="Status">
              <option value="ACTIVE">Active</option>
              <option value="INACTIVE">Inactive</option>
              <option value="ALL">All</option>
            </Select>
          </div>
        }
      >
        {onLeaveToday && (
          <div className="mb-3 flex flex-wrap items-center gap-2 text-sm text-slate-600">
            Showing employees on approved leave today.
            <Button variant="ghost" size="sm" onClick={() => setOnLeaveToday(false)}>Show everyone</Button>
          </div>
        )}
        {loading ? <Spinner /> : error ? <Alert>{error}</Alert> : (
          <Table head={["Code", "Name", "Department", "Manager", "Roles", "Joined", "Status"]} empty="No employees match.">
            {data?.map((e) => (
              <tr key={e.id} className="hover:bg-slate-50">
                <Td className="font-mono text-xs">{e.code}</Td>
                <Td>
                  <Link href={`/admin/employees/${e.id}`} className="font-medium text-accent hover:underline">{e.fullName}</Link>
                  <div className="text-xs text-slate-500">{e.designation ?? e.email}</div>
                </Td>
                <Td>{e.department ?? "—"}</Td>
                <Td>{e.manager ?? "—"}</Td>
                <Td className="text-xs text-slate-500">{e.roles.filter((r) => r !== "EMPLOYEE").map((r) => ROLE_LABELS[r]).join(", ") || "Employee"}</Td>
                <Td>{fmtDate(e.joiningDate)}</Td>
                <Td>
                  <StatusBadge status={e.status} />
                  {e.probationStatus === "DUE" && <span className="ml-1"><StatusBadge status="DUE" /></span>}
                </Td>
              </tr>
            ))}
          </Table>
        )}
      </Card>
    </div>
  );
}
