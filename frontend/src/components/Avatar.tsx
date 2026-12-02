"use client";

import { useEffect, useState } from "react";
import { fetchBlobUrl } from "@/lib/api";

const SIZE = {
  sm: "h-8 w-8 text-xs",
  md: "h-12 w-12 text-sm",
  lg: "h-20 w-20 text-xl",
} as const;

function initialsOf(name: string) {
  return name.trim().split(/\s+/).slice(0, 2).map((p) => p[0]?.toUpperCase()).join("") || "?";
}

function Initials({ fullName, size }: { fullName: string; size: keyof typeof SIZE }) {
  return (
    <span className={`inline-flex shrink-0 items-center justify-center rounded-full bg-primary/10 font-bold text-primary ${SIZE[size]}`} title={fullName} aria-hidden="true">
      {initialsOf(fullName)}
    </span>
  );
}

/** Fetches `src` as a blob (so the auth token travels with it) and shows it once loaded; initials until
 * then. Remounted (via the `key` the exported Avatar gives it below) whenever `src` or `refreshKey` change,
 * so each fetch starts from a clean `useState(null)` instead of resetting state inside the effect. */
function AvatarImage({ src, fullName, size }: { src: string; fullName: string; size: keyof typeof SIZE }) {
  const [url, setUrl] = useState<string | null>(null);

  useEffect(() => {
    let objectUrl: string | null = null;
    let cancelled = false;
    fetchBlobUrl(src).then((u) => {
      if (cancelled) return URL.revokeObjectURL(u);
      objectUrl = u;
      setUrl(u);
    }).catch(() => {});
    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [src]);

  if (!url) return <Initials fullName={fullName} size={size} />;
  // eslint-disable-next-line @next/next/no-img-element -- a blob: URL from an authenticated fetch, not a fit for next/image
  return <img src={url} alt={fullName} className={`${SIZE[size]} shrink-0 rounded-full object-cover ring-1 ring-slate-200`} />;
}

/**
 * The profile photo at `src` (an authenticated API path, e.g. `/employees/3/photo`), fetched as a blob so
 * the auth token travels with it — a plain `<img src>` can't carry an Authorization header. Falls back to
 * initials while loading, with no photo, or if the fetch fails (e.g. a 404 when none is set).
 */
export function Avatar({ src, fullName, size = "md", refreshKey }: {
  src?: string | null; fullName: string; size?: keyof typeof SIZE;
  /** Bump this (e.g. a global "photo changed" counter) to refetch the same src after a replace. */
  refreshKey?: string | number;
}) {
  if (!src) return <Initials fullName={fullName} size={size} />;
  return <AvatarImage key={`${src}|${refreshKey ?? ""}`} src={src} fullName={fullName} size={size} />;
}
