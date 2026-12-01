// In-memory login throttling, keyed by IP + email: no new dependency, so this holds state only for the
// current process. That matches pg-boss's own single-instance expectation for this app (see jobs/queue.ts) —
// do not run more than one backend instance without moving this to a shared store.
import { env } from "../config/env.js";

const WINDOW_MS = env.LOGIN_RATE_LIMIT_WINDOW_MINUTES * 60_000;
const MAX_ATTEMPTS = env.LOGIN_RATE_LIMIT_MAX;

type Entry = { count: number; resetAt: number };
const attempts = new Map<string, Entry>();

const keyFor = (ip: string, email: string) => `${ip}:${email.trim().toLowerCase()}`;

/** Seconds until the next attempt is allowed, or null if this IP+email is not currently blocked. */
export function loginRateLimitRetryAfter(ip: string, email: string): number | null {
  const entry = attempts.get(keyFor(ip, email));
  if (!entry || entry.resetAt <= Date.now()) return null;
  if (entry.count < MAX_ATTEMPTS) return null;
  return Math.ceil((entry.resetAt - Date.now()) / 1000);
}

/** Call after a failed login so the next attempt counts toward the limit. */
export function recordLoginFailure(ip: string, email: string): void {
  const key = keyFor(ip, email);
  const now = Date.now();
  const entry = attempts.get(key);
  if (!entry || entry.resetAt <= now) {
    attempts.set(key, { count: 1, resetAt: now + WINDOW_MS });
  } else {
    entry.count++;
  }
}

/** Call after a successful login so earlier failures stop counting against this account. */
export function recordLoginSuccess(ip: string, email: string): void {
  attempts.delete(keyFor(ip, email));
}

/** Test-only: clears all throttling state between test files sharing this process. */
export function resetLoginRateLimitForTests(): void {
  attempts.clear();
}
