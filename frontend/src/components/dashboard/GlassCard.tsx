import { Icon, type IconName } from "@/components/icons";

/**
 * The dashboard page's own card shell: translucent white over the page's blue-white gradient, a soft
 * blue-grey shadow — distinct from the shared `Card` (ui.tsx), which every other signed-in page keeps using
 * unchanged. Same title/actions/children API as `Card` so swapping one for the other is a drop-in change.
 * `icon` draws a small coloured glyph before a plain string title (skipped for a custom `title` node, which
 * already composes its own markup). No hover lift of its own — most of these cards hold several independent
 * links, not one big click target, so a caller that wraps the whole card in a single `<Link>` (e.g. "This
 * month") adds its own hover classes via `className` instead.
 */
export function GlassCard({
  title, icon, actions, children, className = "", id,
}: {
  title?: React.ReactNode;
  icon?: IconName;
  actions?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
  /** For linking straight to this card (e.g. /admin/finance#payroll-by-month). */
  id?: string;
}) {
  return (
    <section
      id={id}
      className={`rounded-2xl border border-[#e5e7eb] bg-white/80 shadow-[0_10px_30px_rgba(37,99,235,0.08)] ring-1 ring-inset ring-white/60 backdrop-blur-sm ${className}`}
    >
      {(title || actions) && (
        <header className="flex flex-wrap items-center justify-between gap-2 border-b border-[#e5e7eb] px-4 py-3">
          {title && (
            <h2 className="flex items-center gap-2 font-display text-base font-bold text-charcoal">
              {icon && typeof title === "string" && <Icon name={icon} className="h-[18px] w-[18px] shrink-0 text-primary" />}
              {title}
            </h2>
          )}
          {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
        </header>
      )}
      <div className="p-4">{children}</div>
    </section>
  );
}
