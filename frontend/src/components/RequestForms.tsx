"use client";

import { useEffect, useState } from "react";
import { Alert, Button, Field, Input, Select, Textarea } from "@/components/ui";
import { post, put } from "@/lib/api";
import { todayYmd } from "@/lib/format";
import { useApi } from "@/lib/useApi";

const daysBefore = (ymd: string, days: number) => {
  const d = new Date(`${ymd}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - days);
  return d.toISOString().slice(0, 10);
};

type Done = (requestId: number) => void;

async function submitForm(type: string, requestId: number | undefined, fields: Record<string, string>, files: FileList | null) {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) fd.append(k, v);
  for (const f of Array.from(files ?? [])) fd.append("attachments", f);
  return requestId ? put<{ id: number }>(`/requests/${requestId}/resubmit`, fd) : post<{ id: number }>(`/requests/${type}`, fd);
}

function useSubmit(onDone: Done) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async (fn: () => Promise<{ id: number }>) => {
    setBusy(true);
    setError(null);
    try {
      const { id } = await fn();
      onDone(id);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, run, clearError: () => setError(null) };
}

type LeaveType = {
  id: number; code: string; name: string; annualQuota: number | null; noticeDays: number; documentAfterDays: number | null;
  needsHrApproval: boolean; maxPerRequest: number | null;
};
type Preview = {
  days: number; overflow: number; available: number | null; phaseAvailable: number | null;
  documentRequired: boolean; errors: string[]; needsHrApproval: boolean; emergencyApplies: boolean;
};

const MATERNITY_REASONS: Record<string, string> = {
  "": "Ordinary maternity leave (around the expected delivery date)",
  MISCARRIAGE: "Miscarriage",
  STILLBIRTH: "Stillbirth",
  COMPLICATION: "Medical complication (extends an ordinary Maternity Leave)",
};

export function LeaveForm({ onDone, requestId, initial }: {
  onDone: Done; requestId?: number;
  initial?: {
    leaveTypeId: number; startDate: string; endDate: string; reason: string; maternityReason?: string | null;
    expectedDeliveryDate?: string | null; childBirthDate?: string | null; isEmergency?: boolean;
  };
}) {
  const { data: types } = useApi<LeaveType[]>("/leave/types");
  const [form, setForm] = useState({
    leaveTypeId: initial ? String(initial.leaveTypeId) : "",
    startDate: initial?.startDate ?? "",
    endDate: initial?.endDate ?? "",
    reason: initial?.reason ?? "",
  });
  const [maternityReason, setMaternityReason] = useState(initial?.maternityReason ?? "");
  const [expectedDeliveryDate, setExpectedDeliveryDate] = useState(initial?.expectedDeliveryDate ?? "");
  const [childBirthDate, setChildBirthDate] = useState(initial?.childBirthDate ?? "");
  const [isEmergency, setIsEmergency] = useState(initial?.isEmergency ?? false);
  const [files, setFiles] = useState<FileList | null>(null);
  const [preview, setPreview] = useState<(Preview & { key: string }) | null>(null);
  const { busy, error, run, clearError } = useSubmit(onDone);

  // Until the employee picks one, the first available leave type is selected.
  const leaveTypeId = form.leaveTypeId || (types?.[0] ? String(types[0].id) : "");
  const type = types?.find((t) => String(t.id) === leaveTypeId);
  const isMaternity = type?.code === "ML";
  const isPaternity = type?.code === "PL";

  // Maternity/Paternity Leave & Attendance Policy fields (§19-23), only sent when they apply — the backend
  // rejects an empty string for these, so an inapplicable field is left out rather than sent blank.
  const maternityPaternityFields = () => ({
    ...(isMaternity ? (maternityReason ? { maternityReason } : expectedDeliveryDate ? { expectedDeliveryDate } : {}) : {}),
    ...(isPaternity && childBirthDate ? { childBirthDate } : {}),
  });
  // The submit form posts multipart/form-data (so a boolean must be a string the backend's "true"/"on" check
  // understands); the preview posts JSON (so it must stay a real boolean) — see modules/leave.ts's previewSchema.
  const extraFields = (): Record<string, string> => ({ ...maternityPaternityFields(), isEmergency: String(isEmergency) });

  const previewKey = leaveTypeId && form.startDate && form.endDate
    ? `${leaveTypeId}|${form.startDate}|${form.endDate}|${maternityReason}|${expectedDeliveryDate}|${childBirthDate}|${isEmergency}`
    : null;
  const currentPreview = preview && preview.key === previewKey ? preview : null;

  // Live check of working days, balance, notice period and document requirement. A stale error from a
  // previous submit attempt (e.g. an overlap with another request) is cleared as soon as the employee
  // changes the type or dates, so it never outlives the dates it was reported for.
  useEffect(() => {
    clearError();
    if (!previewKey) return;
    const t = setTimeout(() => {
      post<Preview>("/leave/preview", { leaveTypeId, startDate: form.startDate, endDate: form.endDate, excludeRequestId: requestId, ...maternityPaternityFields(), isEmergency })
        .then((p) => setPreview({ ...p, key: previewKey }))
        .catch(() => setPreview(null));
    }, 250);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [previewKey, leaveTypeId, form.startDate, form.endDate, requestId]);

  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        run(() => submitForm("leave", requestId, { ...form, leaveTypeId, ...extraFields() }, files));
      }}
    >
      {error && <Alert>{error}</Alert>}
      <Field label="Leave type">
        <Select value={leaveTypeId} onChange={(e) => setForm({ ...form, leaveTypeId: e.target.value })} required>
          {types?.map((t) => (
            <option key={t.id} value={t.id}>{t.name}</option>
          ))}
        </Select>
      </Field>
      {type && (
        <p className="-mt-2 text-xs text-slate-500">
          {type.noticeDays > 0 ? `Apply at least ${type.noticeDays} days before. ` : ""}
          {type.maxPerRequest != null ? `Up to ${type.maxPerRequest} day(s) in one request${type.code === "CL" ? " (more draws from Annual Leave)" : ""}. ` : ""}
          {type.documentAfterDays != null ? `Supporting document needed for more than ${type.documentAfterDays} days. ` : ""}
          {type.code === "HAJJ" ? "Needs Line Manager and Head of Department approval." : type.needsHrApproval ? "Needs Line Manager and HR approval." : "Needs Line Manager approval."}
        </p>
      )}
      {isMaternity && (
        <Field label="Reason">
          <Select value={maternityReason} onChange={(e) => setMaternityReason(e.target.value)}>
            {Object.entries(MATERNITY_REASONS).map(([value, label]) => (
              <option key={value} value={value}>{label}</option>
            ))}
          </Select>
        </Field>
      )}
      {isMaternity && !maternityReason && (
        <Field label="Expected delivery date" hint="Maternity Leave may start up to 30 days before, and run up to 60 days after, this date.">
          <Input type="date" required value={expectedDeliveryDate} onChange={(e) => setExpectedDeliveryDate(e.target.value)} />
        </Field>
      )}
      {isPaternity && (
        <Field label="Baby's date of birth" hint="Paternity Leave must be taken within the policy's window after this date.">
          <Input type="date" required value={childBirthDate} onChange={(e) => setChildBirthDate(e.target.value)} />
        </Field>
      )}
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="From">
          <Input type="date" required value={form.startDate} onChange={(e) => setForm({ ...form, startDate: e.target.value, endDate: form.endDate || e.target.value })} />
        </Field>
        <Field label="To">
          <Input type="date" required value={form.endDate} min={form.startDate} onChange={(e) => setForm({ ...form, endDate: e.target.value })} />
        </Field>
      </div>
      {currentPreview && (
        <div className="rounded-md bg-slate-50 px-3 py-2 text-sm ring-1 ring-slate-200">
          <div>
            <strong>{currentPreview.days}</strong> working day{currentPreview.days === 1 ? "" : "s"} (weekends and holidays skipped)
            {currentPreview.available != null && <> · {currentPreview.available} available</>}
            {currentPreview.phaseAvailable != null && <> · {currentPreview.phaseAvailable} available this phase</>}
          </div>
          {currentPreview.overflow > 0 && <div className="mt-1 text-amber-800">{currentPreview.overflow} day(s) above the per-request maximum will be drawn from Annual Leave instead.</div>}
          {currentPreview.documentRequired && <div className="mt-1 text-amber-800">A supporting document (e.g. medical certificate) is required.</div>}
          {currentPreview.emergencyApplies && <div className="mt-1 text-amber-800">Approved as emergency leave: goes to your Head of Department, and may be approved even past your usual balance or notice period.</div>}
          {currentPreview.errors.map((e) => (
            <div key={e} className="mt-1 text-red-700">{e}</div>
          ))}
        </div>
      )}
      <label className="flex items-start gap-2 text-sm text-slate-700">
        <input type="checkbox" className="mt-0.5" checked={isEmergency} onChange={(e) => setIsEmergency(e.target.checked)} />
        <span>This is an emergency during my probation or my notice period</span>
      </label>
      {isEmergency && (
        <p className="-mt-2 text-xs text-slate-500">Goes to your Head of Department instead of being blocked, and may be approved even past your usual balance or notice period (Advance Leave, adjusted later). Has no effect otherwise.</p>
      )}
      <Field label="Reason">
        <Textarea required value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} />
      </Field>
      <Field label="Supporting documents" hint="PDF, JPG or PNG, up to 10 MB each">
        <Input type="file" multiple accept=".pdf,.jpg,.jpeg,.png" onChange={(e) => setFiles(e.target.files)} />
      </Field>
      <Button type="submit" loading={busy} disabled={!!currentPreview?.errors.length}>{requestId ? "Resubmit" : "Submit leave request"}</Button>
    </form>
  );
}

export function OvertimeForm({ onDone, requestId, initial }: {
  onDone: Done; requestId?: number; initial?: { date: string; startTime: string; endTime: string; reason: string };
}) {
  const [form, setForm] = useState({
    date: initial?.date ?? todayYmd(),
    startTime: initial?.startTime ?? "",
    endTime: initial?.endTime ?? "",
    reason: initial?.reason ?? "",
  });
  const { busy, error, run } = useSubmit(onDone);

  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        run(() => submitForm("overtime", requestId, form, null));
      }}
    >
      {error && <Alert>{error}</Alert>}
      <p className="-mt-2 text-xs text-slate-500">Overtime after normal office hours, approved by your Line Manager. 1.0x applies from the overtime start time, 1.5x from the higher tier time (both HR settings) — no payroll amount is calculated here.</p>
      <Field label="Date">
        <Input type="date" required max={todayYmd()} value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} />
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Start time">
          <Input type="time" required value={form.startTime} onChange={(e) => setForm({ ...form, startTime: e.target.value })} />
        </Field>
        <Field label="End time">
          <Input type="time" required value={form.endTime} onChange={(e) => setForm({ ...form, endTime: e.target.value })} />
        </Field>
      </div>
      <Field label="Reason">
        <Textarea required value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} />
      </Field>
      <Button type="submit" loading={busy}>{requestId ? "Resubmit" : "Submit overtime request"}</Button>
    </form>
  );
}

export function AttendanceUpdateForm({ onDone, requestId, initial, defaultDate }: {
  onDone: Done; requestId?: number; defaultDate?: string;
  initial?: { date: string; kind: string; checkIn: string | null; checkOut: string | null; reason: string };
}) {
  const [form, setForm] = useState({
    date: initial?.date ?? defaultDate ?? "",
    kind: initial?.kind ?? "MISSED_PUNCH",
    checkIn: initial?.checkIn ?? "",
    checkOut: initial?.checkOut ?? "",
    reason: initial?.reason ?? "",
  });
  const [files, setFiles] = useState<FileList | null>(null);
  const { busy, error, run } = useSubmit(onDone);
  const { data: me } = useApi<{ updateRequests: { windowDays: number } }>("/attendance/me");
  const windowDays = me?.updateRequests.windowDays;

  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        run(() => submitForm("attendance-update", requestId, form, files));
      }}
    >
      {error && <Alert>{error}</Alert>}
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Date" hint={windowDays != null ? `Within the last ${windowDays} days` : undefined}>
          <Input
            type="date"
            required
            value={form.date}
            max={todayYmd()}
            min={windowDays != null ? daysBefore(todayYmd(), windowDays) : undefined}
            onChange={(e) => setForm({ ...form, date: e.target.value })}
          />
        </Field>
        <Field label="Reason type">
          <Select value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value })}>
            <option value="MISSED_PUNCH">Missed punch</option>
            <option value="FIELD_VISIT">Field visit</option>
            <option value="OTHER">Other</option>
          </Select>
        </Field>
        <Field label="Actual check-in" hint="Leave blank to keep the machine time">
          <Input type="time" value={form.checkIn} onChange={(e) => setForm({ ...form, checkIn: e.target.value })} />
        </Field>
        <Field label="Actual check-out" hint="Leave blank to keep the machine time">
          <Input type="time" value={form.checkOut} onChange={(e) => setForm({ ...form, checkOut: e.target.value })} />
        </Field>
      </div>
      <Field label="Explanation">
        <Textarea required value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} />
      </Field>
      <Field label="Supporting documents (optional)">
        <Input type="file" multiple accept=".pdf,.jpg,.jpeg,.png" onChange={(e) => setFiles(e.target.files)} />
      </Field>
      <Button type="submit" loading={busy}>{requestId ? "Resubmit" : "Submit attendance update"}</Button>
    </form>
  );
}

type Notice = { onProbation: boolean; noticeDays: number; noticeEndDate: string; exitOpen: boolean };

export function ResignationForm({ onDone, requestId, initial }: { onDone: Done; requestId?: number; initial?: { reason: string; proposedLastDay: string } }) {
  const { data: notice } = useApi<Notice>(requestId ? null : "/exits/notice");
  const [form, setForm] = useState({ reason: initial?.reason ?? "", proposedLastDay: initial?.proposedLastDay ?? "" });
  const [files, setFiles] = useState<FileList | null>(null);
  const { busy, error, run } = useSubmit(onDone);
  const early = !!notice && !!form.proposedLastDay && form.proposedLastDay < notice.noticeEndDate;
  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        run(() => submitForm("resignation", requestId, form, files));
      }}
    >
      {error && <Alert>{error}</Alert>}
      {notice?.exitOpen && <Alert kind="warning">Your exit is already under way.</Alert>}
      {notice && (
        <p className="rounded-md bg-slate-50 px-3 py-2 text-sm ring-1 ring-slate-200">
          Your notice period is <strong>{notice.noticeDays} days</strong>{notice.onProbation ? " (probation)" : ""}: from today it ends on <strong>{notice.noticeEndDate}</strong>.
        </p>
      )}
      <Field label="Proposed last working day">
        <Input type="date" required value={form.proposedLastDay} onChange={(e) => setForm({ ...form, proposedLastDay: e.target.value })} />
      </Field>
      {early && (
        <Alert kind="info">
          This is before your notice period ends. Your Line Manager may recommend an early release and HR decides. Unless HR waives it, Finance deducts the notice not served from your final settlement.
        </Alert>
      )}
      <Field label="Reason for resigning">
        <Textarea required value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} />
      </Field>
      <Field label="Resignation letter (optional)" hint="PDF, JPG or PNG">
        <Input type="file" accept=".pdf,.jpg,.jpeg,.png" onChange={(e) => setFiles(e.target.files)} />
      </Field>
      <Button type="submit" loading={busy} disabled={notice?.exitOpen}>{requestId ? "Resubmit" : "Submit resignation"}</Button>
    </form>
  );
}

type LoanRules = { minMonths: number; maxMonths: number; maxPercentOfSalary: number };

export function LoanForm({ onDone, requestId, initial }: {
  onDone: Done; requestId?: number; initial?: { amount: number; months: number; reason: string };
}) {
  const { data: rules } = useApi<LoanRules>("/loans/rules");
  const [form, setForm] = useState({
    amount: initial ? String(initial.amount) : "",
    months: initial ? String(initial.months) : "",
    reason: initial?.reason ?? "",
  });
  const { busy, error, run } = useSubmit(onDone);
  const months = rules ? Array.from({ length: rules.maxMonths - rules.minMonths + 1 }, (_, i) => rules.minMonths + i) : [];
  const monthsValue = form.months || (rules ? String(rules.minMonths + Math.floor((rules.maxMonths - rules.minMonths) / 2)) : "");

  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        run(() => submitForm("loan", requestId, { ...form, months: monthsValue }, null));
      }}
    >
      {error && <Alert>{error}</Alert>}
      {rules && (
        <p className="-mt-2 text-xs text-slate-500">
          Up to {rules.maxPercentOfSalary}% of your monthly salary, repaid over {rules.minMonths} to {rules.maxMonths} months in equal monthly deductions. Goes to your Line Manager, then Finance.
        </p>
      )}
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Amount (PKR)">
          <Input type="number" required min={1} step="0.01" value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} />
        </Field>
        <Field label="Preferred repayment period (months)">
          <Select value={monthsValue} onChange={(e) => setForm({ ...form, months: e.target.value })}>
            {months.map((m) => (
              <option key={m} value={m}>{m} month{m === 1 ? "" : "s"}</option>
            ))}
          </Select>
        </Field>
      </div>
      <Field label="Reason">
        <Textarea required value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} />
      </Field>
      <Button type="submit" loading={busy}>{requestId ? "Resubmit" : "Submit loan request"}</Button>
    </form>
  );
}

export const LETTER_TYPES: Record<string, string> = {
  EXPERIENCE: "Experience Letter",
  EMPLOYMENT: "Employment Verification Letter",
  SALARY: "Salary Certificate",
  NOC: "No Objection Certificate",
};

export function LetterForm({ onDone, requestId, initial }: { onDone: Done; requestId?: number; initial?: { letterType: string; addressedTo: string; purpose: string } }) {
  const [form, setForm] = useState({
    letterType: initial?.letterType ?? "EMPLOYMENT",
    addressedTo: initial?.addressedTo ?? "To Whom It May Concern",
    purpose: initial?.purpose ?? "",
  });
  const { busy, error, run } = useSubmit(onDone);
  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        run(() => submitForm("letter", requestId, form, null));
      }}
    >
      {error && <Alert>{error}</Alert>}
      <Field label="Letter type">
        <Select value={form.letterType} onChange={(e) => setForm({ ...form, letterType: e.target.value })}>
          {Object.entries(LETTER_TYPES).map(([k, v]) => (
            <option key={k} value={k}>{v}</option>
          ))}
        </Select>
      </Field>
      <Field label="Addressed to" hint="e.g. The Manager, Meezan Bank, Gulberg Branch">
        <Input value={form.addressedTo} onChange={(e) => setForm({ ...form, addressedTo: e.target.value })} />
      </Field>
      <Field label="Purpose">
        <Textarea required value={form.purpose} onChange={(e) => setForm({ ...form, purpose: e.target.value })} placeholder="e.g. Bank account opening, visa application" />
      </Field>
      <p className="text-xs text-slate-500">Approved by HR. Once approved you can download the letter as a PDF.</p>
      <Button type="submit" loading={busy}>{requestId ? "Resubmit" : "Request letter"}</Button>
    </form>
  );
}

export function AccommodationForm({ onDone, requestId, initial }: { onDone: Done; requestId?: number; initial?: { description: string } }) {
  const [form, setForm] = useState({ description: initial?.description ?? "" });
  const { busy, error, run } = useSubmit(onDone);
  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        run(() => submitForm("religious-accommodation", requestId, form, null));
      }}
    >
      {error && <Alert>{error}</Alert>}
      <Field label="What are you asking for?" hint="Describe the accommodation you need. This is seen only by you and HR.">
        <Textarea required value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
      </Field>
      <p className="text-xs text-slate-500">Goes to HR only. Your Line Manager does not see this request.</p>
      <Button type="submit" loading={busy}>{requestId ? "Resubmit" : "Send to HR"}</Button>
    </form>
  );
}

export const TRAINING_TYPES: Record<string, string> = {
  COURSE: "Course",
  WORKSHOP: "Workshop",
  CONFERENCE: "Conference",
  CERTIFICATION: "Certification",
  OTHER: "Other",
};

type TrainingInitial = {
  programmeTitle: string; provider: string; trainingType: string; startDate: string; endDate: string;
  mode: string; location: string | null; estimatedCost: number; justification: string;
};

export function TrainingForm({ onDone, requestId, initial }: { onDone: Done; requestId?: number; initial?: TrainingInitial }) {
  const [form, setForm] = useState({
    programmeTitle: initial?.programmeTitle ?? "",
    provider: initial?.provider ?? "",
    trainingType: initial?.trainingType ?? "COURSE",
    startDate: initial?.startDate ?? "",
    endDate: initial?.endDate ?? "",
    mode: initial?.mode ?? "ONLINE",
    location: initial?.location ?? "",
    estimatedCost: initial ? String(initial.estimatedCost) : "",
    justification: initial?.justification ?? "",
  });
  const [files, setFiles] = useState<FileList | null>(null);
  const { busy, error, run } = useSubmit(onDone);

  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        run(() => submitForm("training", requestId, form, files));
      }}
    >
      {error && <Alert>{error}</Alert>}
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Programme title">
          <Input required value={form.programmeTitle} onChange={(e) => setForm({ ...form, programmeTitle: e.target.value })} />
        </Field>
        <Field label="Provider">
          <Input required value={form.provider} onChange={(e) => setForm({ ...form, provider: e.target.value })} />
        </Field>
        <Field label="Type">
          <Select value={form.trainingType} onChange={(e) => setForm({ ...form, trainingType: e.target.value })}>
            {Object.entries(TRAINING_TYPES).map(([k, v]) => (
              <option key={k} value={k}>{v}</option>
            ))}
          </Select>
        </Field>
        <Field label="Online or on-site">
          <Select value={form.mode} onChange={(e) => setForm({ ...form, mode: e.target.value })}>
            <option value="ONLINE">Online</option>
            <option value="ON_SITE">On-site</option>
          </Select>
        </Field>
        <Field label="Start date">
          <Input type="date" required min={todayYmd()} value={form.startDate} onChange={(e) => setForm({ ...form, startDate: e.target.value, endDate: form.endDate || e.target.value })} />
        </Field>
        <Field label="End date">
          <Input type="date" required min={form.startDate || todayYmd()} value={form.endDate} onChange={(e) => setForm({ ...form, endDate: e.target.value })} />
        </Field>
        {form.mode === "ON_SITE" && (
          <Field label="Location">
            <Input required value={form.location} onChange={(e) => setForm({ ...form, location: e.target.value })} />
          </Field>
        )}
        <Field label="Estimated cost (PKR)">
          <Input type="number" required min={0.01} step="0.01" value={form.estimatedCost} onChange={(e) => setForm({ ...form, estimatedCost: e.target.value })} />
        </Field>
      </div>
      <Field label="Business justification">
        <Textarea required value={form.justification} onChange={(e) => setForm({ ...form, justification: e.target.value })} />
      </Field>
      <Field label="Quotation (optional)" hint="PDF, JPG or PNG, up to 10 MB each">
        <Input type="file" multiple accept=".pdf,.jpg,.jpeg,.png" onChange={(e) => setFiles(e.target.files)} />
      </Field>
      <p className="text-xs text-slate-500">Goes to your Line Manager, Head of Department and Finance.</p>
      <Button type="submit" loading={busy}>{requestId ? "Resubmit" : "Submit training request"}</Button>
    </form>
  );
}
