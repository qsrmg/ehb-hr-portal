"use client";

import Link from "next/link";
import { EmptyState } from "@/components/ui";
import { Icon } from "@/components/icons";
import { GlassCard } from "./GlassCard";
import { fmtDate } from "@/lib/format";

/** `inProgress`: still pending, but at least one approval step is already done. */
export type RequestRow = { id: number; title: string; typeLabel: string; status: string; createdAt: string; updatedAt: string; currentStepLabel: string | null; inProgress: boolean };

// The brief's exact status colours: pending=gold, approved=green, rejected=red, "in progress" (a step
// approved but the chain isn't finished) reuses the existing PENDING status with a distinct blue pill.
const STATUS_STYLE: Record<string, string> = {
  PENDING: "bg-sun/20 text-amber-800",
  IN_PROGRESS: "bg-sky-100 text-sky-800",
  APPROVED: "bg-emerald-100 text-emerald-800",
  REJECTED: "bg-red-100 text-red-800",
  RETURNED: "bg-orange-100 text-orange-800",
  CANCELLED: "bg-slate-100 text-slate-600",
};
const STATUS_LABEL: Record<string, string> = {
  PENDING: "Pending", IN_PROGRESS: "In progress", APPROVED: "Approved", REJECTED: "Rejected", RETURNED: "Returned", CANCELLED: "Cancelled",
};

/** My requests: request, type, date submitted and status (with who has it while pending). Every row opens the
 * request; "View all" opens My requests. */
export function RequestsPanel({ rows }: { rows: RequestRow[] }) {
  return (
    <GlassCard title="My requests" icon="clipboard" actions={<Link href="/requests" className="text-sm font-semibold text-accent hover:underline">View all</Link>}>
      {rows.length === 0 ? (
        <EmptyState
          icon={<Icon name="clipboard" className="h-5 w-5" />}
          title="No requests yet"
          line="Leave, attendance updates, expense claims and more all start here."
          action={<Link href="/requests/new/leave" className="inline-flex items-center justify-center rounded-lg bg-primary px-4 py-2 text-sm font-bold text-white shadow-[0_10px_24px_-12px_rgba(37,99,235,.55)] transition hover:bg-primary-hover">Apply for leave</Link>}
        />
      ) : (
        // Not the shared Table: that one never wraps a cell and scrolls sideways, which in a one-third-width
        // card hid Date and Status. Fixed column widths with wrapping Request/Type text keep all four columns
        // inside the card at every width.
        <div className="-mx-4 -mt-4">
          <table className="w-full table-fixed text-xs sm:text-sm">
            <colgroup>
              <col className="w-[34%]" />
              <col className="w-[24%]" />
              <col className="w-[20%]" />
              <col className="w-[22%]" />
            </colgroup>
            <thead>
              <tr className="border-b border-slate-200 text-left text-xs font-medium uppercase tracking-wide text-slate-500">
                <th className="py-2.5 pl-4 pr-2">Request</th>
                <th className="px-2 py-2.5">Type</th>
                <th className="px-2 py-2.5">Date</th>
                <th className="py-2.5 pl-2 pr-4">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rows.map((r) => {
                const statusKey = r.inProgress ? "IN_PROGRESS" : r.status;
                return (
                  <tr key={r.id} className="anim-fade-in-fast align-top transition-colors hover:bg-slate-50">
                    <td className="wrap-break-word py-3 pl-4 pr-2"><Link href={`/requests/${r.id}`} className="font-semibold text-charcoal hover:text-accent">{r.title}</Link></td>
                    <td className="wrap-break-word px-2 py-3 text-slate-500">{r.typeLabel}</td>
                    <td className="px-2 py-3 text-slate-500">{fmtDate(r.createdAt)}</td>
                    <td className="py-3 pl-2 pr-4">
                      <span className={`inline-flex max-w-full items-center rounded-full px-2 py-0.5 text-xs font-bold ${STATUS_STYLE[statusKey] ?? "bg-slate-100 text-slate-600"}`}>
                        {STATUS_LABEL[statusKey] ?? r.status}
                      </span>
                      {r.status === "PENDING" && r.currentStepLabel && <div className="mt-0.5 wrap-break-word text-xs text-slate-500">with {r.currentStepLabel}</div>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </GlassCard>
  );
}
