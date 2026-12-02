"use client";

import Image from "next/image";
import { useState } from "react";

// EHB HRMS lockup (icon + wordmark) is 1893x484; the icon alone is a 512x512 square. The default lockup PNG
// is made for a light background (the "EHB" letters are black) — never place it on a dark surface. A second
// "-light" lockup (white "EHB", light-blue "HRMS") exists for dark surfaces, namely the navy top nav bar —
// see `variant="light"` below. The 3D orbit hub (login page and the dashboard header banner) uses the icon
// alone, self-contained on its own blue face regardless of page background, so it never needs this variant
// — see components/orbit/OrbitSceneContent.tsx.
const LOCKUP_RATIO = 1893 / 484;
const LOCKUP_HEIGHT = { sm: 32, topbar: 38, md: 48, lg: 64 } as const;
const ICON_SIZE = { sm: 28, topbar: 32, md: 36, lg: 48 } as const;
const LOCKUP_SRC = { dark: "/brand/ehb-hrms-logo-lockup.png", light: "/brand/ehb-hrms-logo-lockup-light.png" } as const;

/** The EHB HRMS logo: the icon+wordmark lockup by default, or just the icon when `iconOnly` (tight spaces,
 * e.g. the mobile top bar). `variant="light"` swaps in the dark-surface lockup (white "EHB") — use it only
 * on a dark background, e.g. the navy top nav bar; `iconOnly` ignores it since the icon suits either surface.
 * `size="topbar"` is sized for the nav bar specifically (38px), distinct from `sm` (used by the landing
 * header and the sign-in page's preview) so tuning one never shifts the other. Falls back to a lettered
 * placeholder if the asset is ever missing. */
export function Logo({ size = "md", iconOnly = false, variant = "dark" }: { size?: "sm" | "topbar" | "md" | "lg"; iconOnly?: boolean; variant?: "dark" | "light" }) {
  const [missing, setMissing] = useState(false);

  if (missing) {
    const h = iconOnly ? ICON_SIZE[size] : LOCKUP_HEIGHT[size];
    return (
      <span
        className={`inline-flex shrink-0 items-center justify-center rounded-lg px-2 ${variant === "light" && !iconOnly ? "bg-transparent" : "bg-white"}`}
        style={{ height: h, width: iconOnly ? h : Math.round(h * LOCKUP_RATIO) }}
        aria-label="EHB HRMS"
      >
        <span className={`font-display text-lg font-extrabold leading-none tracking-tight ${variant === "light" && !iconOnly ? "text-white" : "text-ink-950"}`}>
          E<span className="text-sun">H</span>B
        </span>
      </span>
    );
  }

  if (iconOnly) {
    const px = ICON_SIZE[size];
    return (
      <Image
        src="/brand/ehb-hrms-icon-512.png"
        alt="EHB HRMS"
        width={px}
        height={px}
        className="shrink-0 object-contain"
        onError={() => setMissing(true)}
      />
    );
  }

  const h = LOCKUP_HEIGHT[size];
  return (
    <Image
      src={LOCKUP_SRC[variant]}
      alt="EHB HRMS"
      width={Math.round(h * LOCKUP_RATIO)}
      height={h}
      className="shrink-0 object-contain"
      onError={() => setMissing(true)}
    />
  );
}
