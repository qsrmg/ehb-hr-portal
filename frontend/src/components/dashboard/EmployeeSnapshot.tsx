import Link from "next/link";
import { CalendarX2, UserCheck, UserX, Users } from "lucide-react";
import { GlassCard } from "./GlassCard";

export type Snapshot = { totalEmployees: number; activeEmployees: number; onLeaveToday: number; inactiveEmployees: number };

/** HR only: headcount at a glance. Each tile opens the Employees list filtered the same way. */
export function EmployeeSnapshot({ data }: { data: Snapshot }) {
  const tiles = [
    { label: "Total employees", value: data.totalEmployees, href: "/admin/employees?status=ALL", icon: Users, tone: "bg-teal-50 text-teal-700" },
    { label: "Active", value: data.activeEmployees, href: "/admin/employees?status=ACTIVE", icon: UserCheck, tone: "bg-emerald-50 text-emerald-700" },
    { label: "On leave today", value: data.onLeaveToday, href: "/admin/employees?status=ALL&onLeave=today", icon: CalendarX2, tone: "bg-rose-50 text-rose-700" },
    { label: "Inactive", value: data.inactiveEmployees, href: "/admin/employees?status=INACTIVE", icon: UserX, tone: "bg-amber-50 text-amber-700" },
  ];
  return (
    <GlassCard title="Employee snapshot" icon="users">
      <ul className="grid h-full auto-rows-fr grid-cols-2 gap-3">
        {tiles.map(({ label, value, href, icon: Icon, tone }) => (
          <li key={label}>
            <Link href={href} className={`flex h-full flex-col items-center justify-center gap-1 rounded-xl p-3 text-center transition motion-safe:hover:-translate-y-0.5 hover:shadow-md ${tone}`}>
              <Icon className="h-5 w-5" aria-hidden="true" />
              <span className="text-2xl font-extrabold tabular-nums">{value}</span>
              <span className="text-xs font-semibold">{label}</span>
            </Link>
          </li>
        ))}
      </ul>
    </GlassCard>
  );
}
