import { before, describe, test } from "node:test";
import assert from "node:assert/strict";
import bcrypt from "bcryptjs";
import { prisma } from "../src/lib/prisma.js";
import { bootstrapHr } from "../prisma/bootstrap-hr.js";
import { resetDatabase } from "./helpers.js";

describe("db:bootstrap-hr", () => {
  before(resetDatabase);

  test("creates exactly one HR employee, with a hashed password and mustChangePassword, plus leave types and holidays", async () => {
    const result = await bootstrapHr({ email: "Real.HR@EHB.example", name: "Real HR Person", password: "Str0ngPass" });

    assert.equal(result.employee.email, "real.hr@ehb.example");
    assert.equal(result.employee.fullName, "Real HR Person");
    assert.equal(result.employee.mustChangePassword, true);
    assert.deepEqual(result.employee.roles.sort(), ["EMPLOYEE", "HR"].sort());
    assert.notEqual(result.employee.passwordHash, "Str0ngPass");
    assert.ok(await bcrypt.compare("Str0ngPass", result.employee.passwordHash));

    assert.equal(await prisma.employee.count(), 1);
    assert.equal(result.leaveTypeCount, 8); // AL, CL, SL, ML, PL, HAJJ, REL, IDDAT (same set as db:sync-leave-types; LWP is deliberately out of scope there)
    assert.equal(await prisma.leaveType.count(), 8);
    assert.equal(result.holidayCount, 14); // 7 fixed holidays x 2 years
    assert.equal(await prisma.holiday.count(), 14);

    // No sample policy documents or demo-only Settings rows.
    assert.equal(await prisma.document.count(), 0);
    assert.equal(await prisma.setting.count(), 0);
  });

  test("refuses when an employee already exists", async () => {
    await assert.rejects(
      bootstrapHr({ email: "another@ehb.example", name: "Another", password: "Str0ngPass" }),
      /already has at least one employee/,
    );
    assert.equal(await prisma.employee.count(), 1, "the existing employee must be untouched");
  });
});

describe("db:bootstrap-hr input validation", () => {
  before(resetDatabase);

  test("refuses a missing field", async () => {
    await assert.rejects(bootstrapHr({ email: "", name: "HR", password: "Str0ngPass" }), /are all required/);
    await assert.rejects(bootstrapHr({ email: "hr@ehb.example", name: "", password: "Str0ngPass" }), /are all required/);
    await assert.rejects(bootstrapHr({ email: "hr@ehb.example", name: "HR", password: "" }), /are all required/);
  });

  test("refuses a weak password", async () => {
    await assert.rejects(bootstrapHr({ email: "hr@ehb.example", name: "HR", password: "short1" }), /at least 8 characters/);
    await assert.rejects(bootstrapHr({ email: "hr@ehb.example", name: "HR", password: "alllettersnodigits" }), /letter and a number/);
    await assert.rejects(bootstrapHr({ email: "hr@ehb.example", name: "HR", password: "12345678" }), /letter and a number/);
    assert.equal(await prisma.employee.count(), 0, "no employee should be created by a rejected attempt");
  });
});
