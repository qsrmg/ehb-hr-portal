"use client";

import { useState } from "react";
import Link from "next/link";
import { Alert, Button, Card, EmptyState, LinkButton, PageHeader, Spinner, StatusBadge, Table, Td } from "@/components/ui";
import { PolicyLink } from "@/components/PolicyLink";
import { post } from "@/lib/api";
import { useApi } from "@/lib/useApi";
import { fmtDate } from "@/lib/format";

type Balance = { leaveTypeId: number; code: string; name: string; hasQuota: boolean; entitled: number; carriedForward: number; used: number; pending: number; available: number | null };
type RequestRow = { id: number; title: string; status: string; currentStepLabel: string | null; createdAt: string };

function SickNotifyButton() {
  const [state, setState] = useState<"idle" | "busy" | "done" | "error">("idle");

  const notify = async () => {
    setState("busy");
    try {
      await post("/leave/sick-notify", {});
      setState("done");
    } catch {
      setState("error");
    }
  };

  if (state === "done") return <Alert kind="success">Your Line Manager has been told.</Alert>;
  return (
    <div className="flex items-center gap-2">
      <Button variant="secondary" loading={state === "busy"} onClick={notify}>Notify sickness today</Button>
      {state === "error" && <span className="text-sm text-red-700">Could not notify your Line Manager.</span>}
    </div>
  );
}

export default function LeavePage() {
  const year = new Date().getFullYear();
  const balances = useApi<Balance[]>(`/leave/balances/me?year=${year}`);
  const history = useApi<RequestRow[]>("/requests/mine?type=LEAVE");

  return (
    <div className="space-y-6">
      <PageHeader
        title="Leave"
        subtitle={`Calendar year ${year}. Quotas are pro-rated for new joiners; up to 14 unused Annual Leave days carry forward.`}
        actions={<><PolicyLink topic="leave_attendance" /><LinkButton href="/requests/new/leave">Apply for leave</LinkButton></>}
      />
      <Card title="Reporting sickness today">
        <p className="mb-3 text-sm text-slate-600">If you are sick today, tell your Line Manager straight away (within 24 hours), separately from applying for Sick Leave once you are back.</p>
        <SickNotifyButton />
      </Card>
      <Card title="Balances">
        {balances.loading ? <Spinner /> : balances.error ? <Alert>{balances.error}</Alert> : (
          <Table head={["Leave type", "Entitled", "Carried forward", "Used", "Pending", "Available"]}>
            {balances.data?.map((b) => (
              <tr key={b.leaveTypeId}>
                <Td className="font-medium text-slate-900">{b.name}</Td>
                <Td className="text-right tabular-nums">{b.hasQuota ? b.entitled : "No fixed quota"}</Td>
                <Td className="text-right tabular-nums">{b.hasQuota ? b.carriedForward : "—"}</Td>
                <Td className="text-right tabular-nums">{b.used}</Td>
                <Td className="text-right tabular-nums">{b.pending}</Td>
                <Td className="text-right font-semibold tabular-nums">{b.available ?? "—"}</Td>
              </tr>
            ))}
          </Table>
        )}
      </Card>
      <Card title="My leave requests">
        {history.loading ? <Spinner /> : (
          <Table
            head={["#", "Request", "Submitted", "Status"]}
            empty={<EmptyState title="No leave requests yet." line="Apply when you need a day off — it goes straight to your approver." action={<LinkButton href="/requests/new/leave" size="sm">Apply for leave</LinkButton>} />}
          >
            {history.data?.map((r) => (
              <tr key={r.id}>
                <Td className="text-slate-500">{r.id}</Td>
                <Td><Link href={`/requests/${r.id}`} className="font-medium text-accent hover:underline">{r.title}</Link></Td>
                <Td>{fmtDate(r.createdAt)}</Td>
                <Td><StatusBadge status={r.status} />{r.currentStepLabel && <span className="ml-2 text-xs text-slate-500">with {r.currentStepLabel}</span>}</Td>
              </tr>
            ))}
          </Table>
        )}
      </Card>
    </div>
  );
}
