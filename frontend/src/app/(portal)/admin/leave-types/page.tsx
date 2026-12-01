"use client";

import { useState } from "react";
import { Alert, Button, Card, Input, PageHeader, Select, Spinner, Table, Td } from "@/components/ui";
import { post, put } from "@/lib/api";
import { useApi } from "@/lib/useApi";

type LeaveType = {
  id: number; code: string; name: string; annualQuota: number | null; paid: boolean; needsHrApproval: boolean; noticeDays: number;
  documentAfterDays: number | null; carryForwardMax: number | null; proRata: boolean; gender: "MALE" | "FEMALE" | "OTHER" | null; active: boolean;
  maxPerRequest: number | null; contractQuota: number | null; phased: boolean;
};
const BLANK_TYPE: Omit<LeaveType, "id"> = {
  code: "", name: "", annualQuota: null, paid: true, needsHrApproval: false, noticeDays: 0, documentAfterDays: null,
  carryForwardMax: null, proRata: true, gender: null, active: true, maxPerRequest: null, contractQuota: null, phased: false,
};

const numOrNull = (v: string) => (v === "" ? null : Number(v));

function Row({ type, onSaved }: { type: LeaveType; onSaved: (message: string | null) => void }) {
  const [t, setT] = useState(type);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const dirty = JSON.stringify(t) !== JSON.stringify(type);

  const save = async () => {
    setBusy(true);
    setErr(null);
    try {
      const { id, ...body } = t;
      const r = await put<{ recalculated: { updated: number; keptManual: number } | null }>(`/leave/types/${id}`, body);
      onSaved(
        r.recalculated
          ? `${t.name}: ${r.recalculated.updated} balance(s) recalculated for this year onward${r.recalculated.keptManual ? `; ${r.recalculated.keptManual} adjusted by hand were kept` : ""}.`
          : null,
      );
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const numInput = (key: "annualQuota" | "noticeDays" | "documentAfterDays" | "carryForwardMax" | "maxPerRequest" | "contractQuota", placeholder = "") => (
    <Input type="number" min={0} step={key === "noticeDays" ? 1 : 0.5} className="!h-9 !w-20" placeholder={placeholder} value={t[key] ?? ""} onChange={(e) => setT({ ...t, [key]: key === "noticeDays" ? Number(e.target.value || 0) : numOrNull(e.target.value) })} />
  );
  const check = (key: "paid" | "needsHrApproval" | "proRata" | "active" | "phased") => (
    <input type="checkbox" checked={t[key]} onChange={(e) => setT({ ...t, [key]: e.target.checked })} aria-label={key} />
  );

  return (
    <tr>
      <Td className="px-2"><div className="font-medium text-slate-900">{t.name}</div><div className="text-xs text-slate-500">{t.code}</div>{err && <div className="text-xs text-red-600">{err}</div>}</Td>
      <Td className="px-2">{numInput("annualQuota", "none")}</Td>
      <Td className="px-2">{numInput("contractQuota", "same")}</Td>
      <Td className="px-2">{numInput("maxPerRequest", "none")}</Td>
      <Td className="px-2">{numInput("noticeDays")}</Td>
      <Td className="px-2">{numInput("documentAfterDays", "—")}</Td>
      <Td className="px-2">{numInput("carryForwardMax", "—")}</Td>
      <Td className="px-2 text-center">{check("phased")}</Td>
      <Td className="px-2 text-center">{check("proRata")}</Td>
      <Td className="px-2 text-center">{check("paid")}</Td>
      <Td className="px-2 text-center">{check("needsHrApproval")}</Td>
      <Td className="px-2">
        <Select value={t.gender ?? ""} onChange={(e) => setT({ ...t, gender: (e.target.value || null) as LeaveType["gender"] })} className="!h-9 !w-24">
          <option value="">All</option>
          <option value="FEMALE">Female</option>
          <option value="MALE">Male</option>
        </Select>
      </Td>
      <Td className="px-2 text-center">{check("active")}</Td>
      <Td className="px-2"><Button size="sm" disabled={!dirty} loading={busy} onClick={save}>Save</Button></Td>
    </tr>
  );
}

/** Creates a new leave type (e.g. Hajj, Religious Leave for Minorities, Iddat) from Leave & Attendance Policy
 * clauses not covered by an existing row. Safe to use more than once: the leave type's code is unique, so a
 * repeat attempt with the same code fails with a clear error rather than creating a duplicate. */
function AddType({ onAdded }: { onAdded: () => void }) {
  const [open, setOpen] = useState(false);
  const [t, setT] = useState(BLANK_TYPE);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const numInput = (key: "annualQuota" | "noticeDays" | "documentAfterDays" | "carryForwardMax" | "maxPerRequest" | "contractQuota", placeholder = "") => (
    <Input type="number" min={0} step={key === "noticeDays" ? 1 : 0.5} placeholder={placeholder} value={t[key] ?? ""} onChange={(e) => setT({ ...t, [key]: key === "noticeDays" ? Number(e.target.value || 0) : numOrNull(e.target.value) })} />
  );
  const check = (key: "paid" | "needsHrApproval" | "proRata" | "active" | "phased", label: string) => (
    <label className="flex items-center gap-1.5 text-sm text-slate-700"><input type="checkbox" checked={t[key]} onChange={(e) => setT({ ...t, [key]: e.target.checked })} /> {label}</label>
  );

  if (!open) return <Button variant="secondary" onClick={() => setOpen(true)}>Add a leave type</Button>;

  const create = async () => {
    setBusy(true);
    setErr(null);
    try {
      await post("/leave/types", t);
      setT(BLANK_TYPE);
      setOpen(false);
      onAdded();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-3 rounded-md bg-slate-50 p-4 ring-1 ring-slate-200">
      {err && <Alert>{err}</Alert>}
      <div className="grid gap-3 sm:grid-cols-3">
        <label className="text-sm text-slate-700">Code <Input className="mt-1" value={t.code} onChange={(e) => setT({ ...t, code: e.target.value.toUpperCase() })} placeholder="e.g. HAJJ" /></label>
        <label className="text-sm text-slate-700 sm:col-span-2">Name <Input className="mt-1" value={t.name} onChange={(e) => setT({ ...t, name: e.target.value })} placeholder="e.g. Hajj Leave" /></label>
        <label className="text-sm text-slate-700">Days / year <div className="mt-1">{numInput("annualQuota", "none")}</div></label>
        <label className="text-sm text-slate-700">Contractual/Intern days / year <div className="mt-1">{numInput("contractQuota", "same")}</div></label>
        <label className="text-sm text-slate-700">Max in one go <div className="mt-1">{numInput("maxPerRequest", "none")}</div></label>
        <label className="text-sm text-slate-700">Notice days <div className="mt-1">{numInput("noticeDays")}</div></label>
        <label className="text-sm text-slate-700">Document after (days) <div className="mt-1">{numInput("documentAfterDays", "—")}</div></label>
        <label className="text-sm text-slate-700">Carry forward max <div className="mt-1">{numInput("carryForwardMax", "—")}</div></label>
        <label className="text-sm text-slate-700">
          Applies to
          <Select className="mt-1" value={t.gender ?? ""} onChange={(e) => setT({ ...t, gender: (e.target.value || null) as LeaveType["gender"] })}>
            <option value="">All</option>
            <option value="FEMALE">Female</option>
            <option value="MALE">Male</option>
          </Select>
        </label>
      </div>
      <div className="flex flex-wrap gap-4">
        {check("paid", "Paid")}
        {check("needsHrApproval", "Needs HR approval")}
        {check("proRata", "Pro-rata for new joiners")}
        {check("phased", "Two phases a year (Jan-Jun / Jul-Dec)")}
        {check("active", "Active")}
      </div>
      <div className="flex gap-2">
        <Button loading={busy} disabled={!t.code.trim() || t.name.trim().length < 2} onClick={create}>Create leave type</Button>
        <Button variant="ghost" onClick={() => { setOpen(false); setErr(null); }}>Cancel</Button>
      </div>
    </div>
  );
}

export default function LeaveTypesPage() {
  const { data, loading, error, reload } = useApi<LeaveType[]>("/leave/types/all");
  const [year, setYear] = useState(String(new Date().getFullYear() - 1));
  const [cfMsg, setCfMsg] = useState<string | null>(null);
  const [savedMsg, setSavedMsg] = useState<string | null>(null);

  const carry = async () => {
    if (!confirm(`Carry unused balances from ${year} into ${Number(year) + 1}?`)) return;
    const r = await post<{ updated: number }>("/leave/carry-forward", { fromYear: Number(year) });
    setCfMsg(`Updated ${r.updated} balances for ${Number(year) + 1}.`);
  };

  return (
    <div className="space-y-6">
      <PageHeader title="Leave types and quotas" subtitle="Every quota, notice period and limit is a setting. Changing a quota or pro-rata recalculates this year's balances (hand-adjusted balances are kept)." />
      <Alert kind="warning">These quotas follow the Leave &amp; Attendance Policy (effective 5 October 2026). Check maternity and paternity days against the federal Maternity and Paternity Leave Act before go-live — see DECISIONS.md.</Alert>
      {savedMsg && <Alert kind="success">{savedMsg}</Alert>}
      <Card title="Leave types">
        {loading ? <Spinner /> : error ? <Alert>{error}</Alert> : (
          <div className="[&_th]:px-2">
            <p className="mb-2 text-xs text-slate-500">Untick &ldquo;Active&rdquo; to stop a leave type being applied for; existing requests and balance history stay visible.</p>
            <Table head={["Type", "Days / year", "Contractual/Intern days / year", "Max in one go", "Notice days", "Document after (days)", "Carry forward max", "Two phases (Jan-Jun / Jul-Dec)", "Pro-rata", "Paid", "HR approval", "Applies to", "Active", ""]}>
              {data?.map((t) => <Row key={`${t.id}-${JSON.stringify(t)}`} type={t} onSaved={(m) => { setSavedMsg(m); reload(); }} />)}
            </Table>
            <div className="mt-4">
              <AddType onAdded={() => { setSavedMsg(null); reload(); }} />
            </div>
          </div>
        )}
      </Card>
      <Card title="Year-end carry forward">
        <div className="flex flex-wrap items-end gap-3">
          <label className="text-sm text-slate-700">From year <Input type="number" value={year} onChange={(e) => setYear(e.target.value)} className="mt-1 !w-28" /></label>
          <Button variant="secondary" onClick={carry}>Carry forward unused leave</Button>
        </div>
        <p className="mt-2 text-xs text-slate-500">Runs automatically at 00:05 on 1 January. Unused balance up to each type&apos;s carry-forward max (Annual Leave: 14 days) moves into the next year. Running it again gives the same result, so use the button after correcting last year&apos;s leave.</p>
        {cfMsg && <div className="mt-3"><Alert kind="success">{cfMsg}</Alert></div>}
      </Card>
    </div>
  );
}
