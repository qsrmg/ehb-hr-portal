"use client";

import { useState } from "react";
import { Alert, Badge, Button, Card, Field, Input, Select, Spinner } from "@/components/ui";
import { api, del, download, post } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useApi } from "@/lib/useApi";
import { fmtDateTime } from "@/lib/format";

type EmployeeDoc = {
  id: number; category: string; title: string; fileName: string; mimeType: string; size: number;
  uploadedBy: string; verifiedAt: string | null; verifiedBy: string | null; verified: boolean; createdAt: string;
};

const CATEGORIES: Record<string, string> = {
  CV: "CV", CNIC_COPY: "CNIC copy", DEGREE_CERTIFICATE: "Degree certificate", EXPERIENCE_LETTER: "Experience letter", OTHER: "Other",
};

const fmtBytes = (n: number) => (n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / (1024 * 1024)).toFixed(1)} MB`);

function AddDocumentForm({ employeeId, onDone }: { employeeId: number; onDone: () => Promise<void> }) {
  const [category, setCategory] = useState("CV");
  const [title, setTitle] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const save = async () => {
    if (!title.trim()) { setError("Give the document a title"); return; }
    if (!file) { setError("Choose a file"); return; }
    setBusy(true);
    setError(null);
    try {
      const fd = new FormData();
      fd.append("category", category);
      fd.append("title", title);
      fd.append("file", file);
      await post(`/employees/${employeeId}/documents`, fd);
      setTitle("");
      setFile(null);
      await onDone();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-3 rounded-md p-3 ring-1 ring-slate-200">
      {error && <Alert>{error}</Alert>}
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Category">
          <Select value={category} onChange={(e) => setCategory(e.target.value)}>
            {Object.entries(CATEGORIES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </Select>
        </Field>
        <Field label="Title"><Input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. My CV (2026)" /></Field>
        <Field label="File" className="sm:col-span-2" hint="PDF, JPG or PNG, up to 5 MB">
          <Input type="file" accept=".pdf,.jpg,.jpeg,.png" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
        </Field>
      </div>
      <Button size="sm" loading={busy} onClick={save}>Upload document</Button>
    </div>
  );
}

function DocRow({ employeeId, d, canDelete, canVerify, onChanged }: {
  employeeId: number; d: EmployeeDoc; canDelete: boolean; canVerify: boolean; onChanged: () => Promise<void>;
}) {
  const [busy, setBusy] = useState<string | null>(null);

  const remove = async () => {
    if (!confirm(`Delete "${d.title}"?`)) return;
    setBusy("delete");
    try {
      await del(`/employees/${employeeId}/documents/${d.id}`);
      await onChanged();
    } finally {
      setBusy(null);
    }
  };

  const toggleVerified = async () => {
    setBusy("verify");
    try {
      await api(`/employees/${employeeId}/documents/${d.id}`, { method: "PATCH", body: JSON.stringify({ verified: !d.verified }) });
      await onChanged();
    } finally {
      setBusy(null);
    }
  };

  return (
    <li className="rounded-md bg-slate-50 p-3 text-sm ring-1 ring-slate-200">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <span className="font-medium text-slate-900">{d.title}</span>
          <span className="ml-2 text-xs text-slate-500">{CATEGORIES[d.category] ?? d.category} · {fmtBytes(d.size)}</span>
        </div>
        <Badge tone={d.verified ? "green" : "amber"}>{d.verified ? "Verified" : "Not verified"}</Badge>
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500">
        <span>Uploaded by {d.uploadedBy}, {fmtDateTime(d.createdAt)}</span>
        {d.verifiedAt && <span>Verified by {d.verifiedBy}, {fmtDateTime(d.verifiedAt)}</span>}
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <Button size="sm" variant="secondary" onClick={() => download(`/employees/${employeeId}/documents/${d.id}/file`, d.fileName)}>Download</Button>
        {canDelete && !d.verified && (
          <Button size="sm" variant="ghost" className="text-red-600" loading={busy === "delete"} onClick={remove}>Delete</Button>
        )}
        {canDelete && d.verified && <span className="text-xs text-slate-400">Verified — ask HR to un-verify before deleting</span>}
        {canVerify && (
          <Button size="sm" variant={d.verified ? "ghost" : "primary"} loading={busy === "verify"} onClick={toggleVerified}>
            {d.verified ? "Unverify" : "Mark verified"}
          </Button>
        )}
      </div>
    </li>
  );
}

/**
 * My profile → My documents: the employee's own CV, CNIC copy, degree certificates, experience letters and
 * other files. The employee uploads, views and deletes their own (only while not yet HR-verified); HR sees
 * the same list on the employee's admin page and can mark one verified. Nobody else can open this at all —
 * the card simply renders nothing once the server refuses the list (Line Manager, HOD, Finance, Admin and
 * Management included), the same pattern QualificationCard already uses.
 */
export function DocumentsCard({ employeeId, canVerify }: { employeeId: number; canVerify: boolean }) {
  const { user } = useAuth();
  const self = user?.id === employeeId;
  const { data, loading, error, reload } = useApi<EmployeeDoc[]>(`/employees/${employeeId}/documents`);
  const [adding, setAdding] = useState(false);
  if (loading) return <Spinner />;
  if (error || !data) return null;

  return (
    <Card title="My documents" actions={self && !adding ? <Button size="sm" onClick={() => setAdding(true)}>Upload document</Button> : null}>
      <div className="space-y-4">
        {self && adding && <AddDocumentForm employeeId={employeeId} onDone={async () => { setAdding(false); await reload(); }} />}
        {data.length > 0 ? (
          <ul className="space-y-2">
            {data.map((d) => (
              <DocRow key={d.id} employeeId={employeeId} d={d} canDelete={self} canVerify={canVerify} onChanged={reload} />
            ))}
          </ul>
        ) : (
          <p className="text-sm text-slate-500">No documents uploaded yet.</p>
        )}
      </div>
    </Card>
  );
}
