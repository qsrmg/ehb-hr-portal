"use client";

import Image from "next/image";
import { useState } from "react";

// EHB HRMS lockup (icon + wordmark) is 1893x484; the icon alone is a 512x512 square. Both PNGs are made
// for a light background (the "EHB" letters are black) — never place either on a dark background. The one
// place in this app that still needs a logo on a dark surface is the 3D orbit hub (login page and the
// dashboard header banner), which keeps using the old /ehb-logo.png and /ehb-hub-logo.svg untouched; see
// README.md / DECISIONS.md for why.
const LOCKUP_RATIO = 1893 / 484;
const LOCKUP_HEIGHT = { sm: 32, md: 48, lg: 64 } as const;
const ICON_SIZE = { sm: 28, md: 36, lg: 48 } as const;

/** The EHB HRMS logo: the icon+wordmark lockup by default, or just the icon when `iconOnly` (tight spaces,
 * e.g. the mobile top bar). Falls back to a lettered placeholder if the asset is ever missing. */
export function Logo({ size = "md", iconOnly = false }: { size?: "sm" | "md" | "lg"; iconOnly?: boolean }) {
  const [missing, setMissing] = useState(false);

  if (missing) {
    const h = iconOnly ? ICON_SIZE[size] : LOCKUP_HEIGHT[size];
    return (
      <span
        className="inline-flex shrink-0 items-center justify-center rounded-lg bg-white px-2"
        style={{ height: h, width: iconOnly ? h : Math.round(h * LOCKUP_RATIO) }}
        aria-label="EHB HRMS"
      >
        <span className="font-display text-lg font-extrabold leading-none tracking-tight text-ink-950">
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
      src="/brand/ehb-hrms-logo-lockup.png"
      alt="EHB HRMS"
      width={Math.round(h * LOCKUP_RATIO)}
      height={h}
      className="shrink-0 object-contain"
      onError={() => setMissing(true)}
    />
  );
}
