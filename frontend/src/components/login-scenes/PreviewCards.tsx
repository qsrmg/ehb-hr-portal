import { Calendar, CheckCheck, ChevronRight, Lock, Plane, ShieldCheck, Wallet } from "lucide-react";
import type { LucideIcon } from "lucide-react";

/**
 * The sign-in page's "capability preview" row: three small illustrations of what the portal does. Every
 * number here (100%, 14 days, 26 Nov) is a fixed sample value, not fetched from anywhere — this page never
 * calls the API before sign-in. The row is marked as a sample for sighted users (the caption) and for
 * assistive tech (each card is `role="img"` with one short text alternative; the graphics inside are
 * `aria-hidden`). CSS-only 3D tilt (perspective + rotate, max ~3deg) with a small hover lift; no WebGL.
 */
function CardShell({
  icon: Icon, title, tilt, label, children,
}: {
  icon: LucideIcon;
  title: string;
  tilt: number;
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div style={{ transform: `perspective(900px) rotateX(2deg) rotateY(${tilt}deg)` }} className="group">
      <div
        role="img"
        aria-label={label}
        className="relative flex h-[156px] flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white p-3.5 shadow-[0_18px_40px_-20px_rgba(16,31,58,.25)] transition-transform duration-200 motion-safe:group-hover:-translate-y-1"
      >
        <div aria-hidden="true" className="pointer-events-none absolute inset-x-5 bottom-0 h-px bg-gradient-to-r from-transparent via-sun/80 to-transparent" />
        <div aria-hidden="true" className="pointer-events-none absolute inset-x-6 -bottom-1.5 h-4 rounded-full bg-sun/20 blur-md" />
        <div className="flex items-center justify-between gap-1">
          <div className="inline-flex min-w-0 flex-1 items-center gap-1.5">
            <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg bg-gradient-to-br from-amber-300 to-sun text-white">
              <Icon className="h-3.5 w-3.5" aria-hidden="true" />
            </span>
            <span className="whitespace-nowrap text-[10px] font-semibold leading-tight text-ink-950 sm:text-[11.5px]">{title}</span>
          </div>
          <ChevronRight className="h-3.5 w-3.5 shrink-0 text-slate-400" aria-hidden="true" />
        </div>
        <div aria-hidden="true" className="min-h-0 flex-1">{children}</div>
      </div>
    </div>
  );
}

export function PreviewCards() {
  return (
    <div className="w-full max-w-2xl">
      <p className="mb-2 text-center text-[11px] font-bold uppercase tracking-[0.14em] text-slate-500">Sample preview</p>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <CardShell icon={Calendar} title="Smart Attendance" tilt={-3} label="Smart Attendance preview: a sample 100% on-time figure, not your real data">
          <div className="mt-3 flex items-center gap-3">
            <div className="relative h-12 w-12 shrink-0">
              <svg viewBox="0 0 48 48" className="h-12 w-12 -rotate-90">
                <circle cx="24" cy="24" r="20" fill="none" stroke="#e2e8f0" strokeWidth="5" />
                <circle cx="24" cy="24" r="20" fill="none" stroke="url(#sa-ring)" strokeWidth="5" strokeLinecap="round" strokeDasharray="125.6 125.6" />
                <defs>
                  <linearGradient id="sa-ring" x1="0" y1="0" x2="1" y2="1">
                    <stop offset="0" stopColor="#10b981" />
                    <stop offset="1" stopColor="#22d3ee" />
                  </linearGradient>
                </defs>
              </svg>
              <div className="absolute inset-0 flex items-center justify-center text-[10px] font-extrabold text-ink-950">100%</div>
            </div>
            <div className="flex flex-1 items-end gap-1">
              {[40, 60, 48, 78, 58].map((h, i) => (
                <span key={i} className="w-2 rounded-full bg-gradient-to-t from-blue-600 to-sky-300" style={{ height: `${h * 0.32}px` }} />
              ))}
            </div>
          </div>
          <p className="mt-1.5 text-[11px] text-slate-500">On-Time</p>
        </CardShell>

        <CardShell icon={Wallet} title="Leave & Payroll" tilt={0} label="Leave and Payroll preview: sample figures for leave balance and next payroll date">
          <div className="mt-3 space-y-1.5">
            <div className="flex items-center justify-between gap-1.5 rounded-lg bg-mist px-2 py-1.5">
              <span className="inline-flex min-w-0 items-center gap-1 truncate text-[9.5px] text-slate-600"><Plane className="h-3 w-3 shrink-0" aria-hidden="true" /> Leave Balance</span>
              <span className="shrink-0 text-[9.5px] font-bold text-ink-950">14 days</span>
            </div>
            <div className="flex items-center justify-between gap-1.5 rounded-lg bg-mist px-2 py-1.5">
              <span className="inline-flex min-w-0 items-center gap-1 truncate text-[9.5px] text-slate-600"><Wallet className="h-3 w-3 shrink-0" aria-hidden="true" /> Next Payroll</span>
              <span className="shrink-0 text-[9.5px] font-bold text-ink-950">26 Nov</span>
            </div>
          </div>
        </CardShell>

        <CardShell icon={ShieldCheck} title="Secure Workspace" tilt={3} label="Secure Workspace preview: a shield and checklist illustration, decorative only">
          <div className="mt-3 flex items-center gap-3">
            <div className="relative flex h-12 w-12 shrink-0 items-center justify-center">
              <ShieldCheck className="h-12 w-12 text-sky-400" strokeWidth={1.2} aria-hidden="true" />
              <Lock className="absolute h-4 w-4 text-primary" aria-hidden="true" />
            </div>
            <div className="flex-1 space-y-1.5 rounded-lg bg-mist p-2">
              <div className="flex items-center gap-2"><CheckCheck className="h-3 w-3 shrink-0 text-emerald-500" aria-hidden="true" /><span className="h-1.5 flex-1 rounded-full bg-slate-200" /></div>
              <div className="flex items-center gap-2"><CheckCheck className="h-3 w-3 shrink-0 text-emerald-500" aria-hidden="true" /><span className="h-1.5 w-2/3 rounded-full bg-slate-200" /></div>
            </div>
          </div>
        </CardShell>
      </div>
    </div>
  );
}
