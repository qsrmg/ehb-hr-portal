import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import bcrypt from "bcryptjs";
import { prisma } from "../src/lib/prisma.js";
import { resetDatabase, startServer } from "./helpers.js";

/**
 * Defaults from env.ts (LOGIN_RATE_LIMIT_MAX=10, LOGIN_RATE_LIMIT_WINDOW_MINUTES=15), unless overridden in
 * this environment's .env — read them so this suite stays correct even if those defaults are tuned later.
 */
const MAX_ATTEMPTS = Number(process.env.LOGIN_RATE_LIMIT_MAX ?? 10);
const WINDOW_MINUTES = Number(process.env.LOGIN_RATE_LIMIT_WINDOW_MINUTES ?? 15);

describe("login rate limiting", () => {
  let api: Awaited<ReturnType<typeof startServer>>;

  before(async () => {
    await resetDatabase();
    api = await startServer();
    await prisma.employee.create({
      data: {
        code: "EHB-2026-900", email: "throttle@test.local", fullName: "Throttle Test", roles: ["EMPLOYEE"],
        passwordHash: await bcrypt.hash("CorrectPass1", 4), mustChangePassword: false, joiningDate: new Date("2024-01-01"),
      },
    });
  });

  after(async () => {
    await api.close();
  });

  async function attempt(email: string, password: string, forwardedFor?: string) {
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (forwardedFor) headers["X-Forwarded-For"] = forwardedFor;
    const res = await fetch(`${api.base}/auth/login`, { method: "POST", headers, body: JSON.stringify({ email, password }) });
    return { status: res.status, data: await res.json() };
  }

  test(`the ${MAX_ATTEMPTS + 1}th failed attempt in the window is blocked with 429 and Retry-After; earlier ones are plain 401s`, async () => {
    for (let i = 0; i < MAX_ATTEMPTS; i++) {
      const res = await attempt("throttle@test.local", "wrong", "10.0.0.1");
      assert.equal(res.status, 401, `attempt ${i + 1} should still be an ordinary wrong-password 401`);
      assert.equal(res.data.message, "Incorrect email or password");
    }
    const blocked = await attempt("throttle@test.local", "wrong", "10.0.0.1");
    assert.equal(blocked.status, 429);
    assert.match(blocked.data.message, /too many failed sign-in attempts/i);
    assert.match(blocked.data.message, /\d+ minutes?/i);

    // Even the correct password is refused while blocked — the limiter runs before the password check.
    const stillBlocked = await attempt("throttle@test.local", "CorrectPass1", "10.0.0.1");
    assert.equal(stillBlocked.status, 429);
  });

  test("a different email from the same address is not affected by another account's failed attempts", async () => {
    await prisma.employee.create({
      data: {
        code: "EHB-2026-901", email: "other@test.local", fullName: "Other Test", roles: ["EMPLOYEE"],
        passwordHash: await bcrypt.hash("CorrectPass1", 4), mustChangePassword: false, joiningDate: new Date("2024-01-01"),
      },
    });
    for (let i = 0; i < MAX_ATTEMPTS; i++) await attempt("throttle@test.local", "wrong", "10.0.0.2");
    const blocked = await attempt("throttle@test.local", "wrong", "10.0.0.2");
    assert.equal(blocked.status, 429);
    const otherAccount = await attempt("other@test.local", "wrong", "10.0.0.2");
    assert.equal(otherAccount.status, 401, "a different email at the same address must not be blocked");
  });

  test("the same email from a different address is not affected by another address's failed attempts", async () => {
    for (let i = 0; i < MAX_ATTEMPTS; i++) await attempt("throttle@test.local", "wrong", "10.0.0.3");
    const blocked = await attempt("throttle@test.local", "wrong", "10.0.0.3");
    assert.equal(blocked.status, 429);
    const fromElsewhere = await attempt("throttle@test.local", "wrong", "10.0.0.4");
    assert.equal(fromElsewhere.status, 401, "the same email from a different address must not be blocked");
  });

  test("a successful login resets the count, so it takes a fresh run of failures to block again", async (t) => {
    const forwardedFor = "10.0.0.5";
    for (let i = 0; i < MAX_ATTEMPTS - 1; i++) await attempt("throttle@test.local", "wrong", forwardedFor);
    const success = await attempt("throttle@test.local", "CorrectPass1", forwardedFor);
    assert.equal(success.status, 200);

    // Only one more failure after the reset — far fewer than MAX_ATTEMPTS — so this must not be blocked.
    const afterReset = await attempt("throttle@test.local", "wrong", forwardedFor);
    assert.equal(afterReset.status, 401);
    void t;
  });

  test("the block lifts once the window passes", async (t) => {
    const forwardedFor = "10.0.0.6";
    t.mock.timers.enable({ apis: ["Date"], now: new Date("2026-11-10T06:00:00.000Z").getTime() });
    for (let i = 0; i < MAX_ATTEMPTS; i++) await attempt("throttle@test.local", "wrong", forwardedFor);
    const blocked = await attempt("throttle@test.local", "wrong", forwardedFor);
    assert.equal(blocked.status, 429);

    t.mock.timers.tick((WINDOW_MINUTES + 1) * 60_000);
    const afterWindow = await attempt("throttle@test.local", "wrong", forwardedFor);
    assert.equal(afterWindow.status, 401, "the window should have fully reset by now");
  });
});
