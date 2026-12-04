import type { NextConfig } from "next";

// Development only: extra hosts (comma-separated, e.g. a LAN IP such as 192.168.100.25) allowed to load the dev
// server's own resources, such as live reload, when the portal is opened from another PC. Unset: not added at all.
const allowedDevOrigins = (process.env.NEXT_ALLOWED_DEV_ORIGINS ?? "").split(",").map((s) => s.trim()).filter(Boolean);

const nextConfig: NextConfig = {
  // The e2e runner (e2e/run-all.mjs) starts a second dev server with its own build folder.
  distDir: process.env.NEXT_DIST_DIR || ".next",
  ...(allowedDevOrigins.length ? { allowedDevOrigins } : {}),
  cacheComponents: true,
  partialPrefetching: true,
  experimental: {
    // Signed-in pages are Client Components behind the sign-in gate, so the server never renders them and
    // they can't set `instant` themselves. Validate only segments that opt in with `export const instant`.
    instantInsights: { validationLevel: "manual-warning" },
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
