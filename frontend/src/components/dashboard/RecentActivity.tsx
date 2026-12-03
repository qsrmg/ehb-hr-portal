import Link from "next/link";
import { Bell, Building2 } from "lucide-react";
import { Empty } from "@/components/ui";
import { GlassCard } from "./GlassCard";
import { fmtDateTime } from "@/lib/format";

export type ActivityItem = { id: number; title: string; link: string | null; createdAt: string };
export type OrgEvent = { id: number; label: string; at: string; link: string };

function Row({ icon, tile, title, at, href }: { icon: React.ReactNode; tile: string; title: string; at: string; href: string | null }) {
  const body = (
    <>
      <span className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full ${tile}`}>{icon}</span>
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-semibold text-charcoal">{title}</p>
        <p className="text-xs text-slate-500">{fmtDateTime(at)}</p>
      </div>
    </>
  );
  return (
    <li>
      {href ? (
        <Link href={href} className="flex items-center gap-3 rounded-lg px-1 py-2.5 hover:bg-slate-50">{body}</Link>
      ) : (
        <div className="flex items-center gap-3 px-1 py-2.5">{body}</div>
      )}
    </li>
  );
}

/**
 * Recent activity: the user's own notifications (approvals, returns, pay slips ready, payments) — never anyone
 * else's. HR also gets organisation events (employee added or imported, pay slips uploaded, policy uploaded),
 * which the API sends to HR only, as fixed labels with no amounts. "View all" opens Notifications; HR also gets
 * the Audit log.
 */
export function RecentActivity({ rows, orgEvents }: { rows: ActivityItem[]; orgEvents?: OrgEvent[] }) {
  return (
    <GlassCard
      title="Recent activity"
      icon="eye"
      actions={
        <>
          {orgEvents && <Link href="/admin/audit" className="text-sm font-semibold text-accent hover:underline">Audit log</Link>}
          <Link href="/notifications" className="text-sm font-semibold text-accent hover:underline">View all</Link>
        </>
      }
    >
      {rows.length === 0 ? (
        <Empty>No activity yet.</Empty>
      ) : (
        <ul className="divide-y divide-slate-100">
          {rows.slice(0, 4).map((n) => (
            <Row key={n.id} icon={<Bell className="h-4 w-4" aria-hidden="true" />} tile="bg-blue-50 text-primary" title={n.title} at={n.createdAt} href={n.link} />
          ))}
        </ul>
      )}
      {orgEvents && (
        <div className="mt-4 border-t border-slate-100 pt-3">
          <div className="mb-1 text-xs font-bold uppercase tracking-wide text-slate-500">Organisation</div>
          {orgEvents.length === 0 ? (
            <p className="text-sm text-slate-500">No organisation events yet.</p>
          ) : (
            <ul className="divide-y divide-slate-100">
              {orgEvents.slice(0, 3).map((e) => (
                <Row key={e.id} icon={<Building2 className="h-4 w-4" aria-hidden="true" />} tile="bg-violet-50 text-violet-700" title={e.label} at={e.at} href={e.link} />
              ))}
            </ul>
          )}
        </div>
      )}
    </GlassCard>
  );
}
