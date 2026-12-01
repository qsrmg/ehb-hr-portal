import { after, before, describe, mock, test } from "node:test";
import assert from "node:assert/strict";
import bcrypt from "bcryptjs";
import { prisma } from "../src/lib/prisma.js";
import { addDays, isWeekend, toDate, ymd } from "../src/lib/dates.js";
import { balancesFor, ensureBalance, evaluateLeave } from "../src/services/leave.js";
import { settlementDraft } from "../src/services/exits.js";
import { outbox, PASSWORD, resetDatabase, startServer, useMemoryTransport } from "./helpers.js";

/**
 * Every date this file builds is derived from a fixed anchor, never the real "today" — so the suite stays
 * reproducible on any run date, including right across a real year-end, instead of depending on how many
 * weeks of runway were left before 31 December when it happened to run. The server's own clock is frozen to
 * that same anchor (below, in `before()`) so the few checks that do read the real clock directly — the
 * resignation flow's "last working day cannot be in the past", probation status — agree with it too.
 */
const ANCHOR_YMD = "2026-01-05"; // a Monday, far from any year boundary for every offset this file uses
const anchor = () => toDate(ANCHOR_YMD);
const ANCHOR_YEAR = Number(ANCHOR_YMD.slice(0, 4));
/** The n-th working day after the fixed anchor (skips weekends). */
const day = (n: number) => {
  let d = anchor();
  let count = 0;
  while (count < n) {
    d = addDays(d, 1);
    if (!isWeekend(d)) count++;
  }
  return ymd(d);
};

/** Leave & Attendance Policy (effective 5 October 2026) — one test group per implemented slice. */
describe("Leave & Attendance Policy", () => {
  let api: Awaited<ReturnType<typeof startServer>>;
  const id: Record<string, number> = {};
  const token: Record<string, string> = {};
  const type: Record<string, number> = {};
  let n = 0;

  const person = async (key: string, fullName: string, roles: string[], managerId: number | null, extra: Record<string, unknown> = {}) => {
    const passwordHash = await bcrypt.hash(PASSWORD, 4);
    const e = await prisma.employee.create({
      data: {
        code: `EHB-2024-${String(++n).padStart(3, "0")}`, email: `${key}@test.local`, fullName, passwordHash, mustChangePassword: false,
        joiningDate: toDate("2024-01-01"), departmentId: (await dept()).id, managerId, roles: ["EMPLOYEE", ...roles] as never, ...extra,
      },
    });
    id[key] = e.id;
    token[key] = await api.login(`${key}@test.local`);
    return e.id;
  };
  let deptId: number;
  const dept = async () => (deptId ? { id: deptId } : prisma.department.create({ data: { name: "Engineering" } }).then((d) => { deptId = d.id; return d; }));

  const as = (who: string) => ({
    get: (path: string) => api.call(token[who]!, "GET", path),
    post: (path: string, body: Record<string, unknown> = {}) => api.call(token[who]!, "POST", path, body),
  });

  before(async () => {
    // Freezes the server's clock (Date only — real timers still run) to the same fixed anchor every
    // `day()` call above is built from. Reset in `after()` — this file's tests share a process with every
    // other test file (`--test-isolation=none`), so leaving it enabled would freeze the real clock for them.
    mock.timers.enable({ apis: ["Date"], now: new Date(`${ANCHOR_YMD}T06:00:00.000Z`).getTime() });
    await resetDatabase();
    useMemoryTransport();
    api = await startServer();

    const al = await prisma.leaveType.create({ data: { code: "AL", name: "Annual Leave", annualQuota: 10, noticeDays: 0, proRata: false, carryForwardMax: 14, maxPerRequest: 5, phased: true } });
    const cl = await prisma.leaveType.create({ data: { code: "CL", name: "Casual Leave", annualQuota: 5, contractQuota: 3, noticeDays: 0, proRata: false, maxPerRequest: 3 } });
    const sl = await prisma.leaveType.create({ data: { code: "SL", name: "Sick Leave", annualQuota: 5, noticeDays: 0, proRata: false, documentAfterDays: 2, maxPerRequest: 3 } });
    const ml = await prisma.leaveType.create({ data: { code: "ML", name: "Maternity Leave", annualQuota: 90, noticeDays: 0, proRata: false, needsHrApproval: true, gender: "FEMALE", maxPerRequest: 90 } });
    const pl = await prisma.leaveType.create({ data: { code: "PL", name: "Paternity Leave", annualQuota: 5, noticeDays: 0, proRata: false, needsHrApproval: true, gender: "MALE", maxPerRequest: 5 } });
    const hajj = await prisma.leaveType.create({ data: { code: "HAJJ", name: "Hajj Leave", annualQuota: null, noticeDays: 0, proRata: false, maxPerRequest: 20 } });
    const rel = await prisma.leaveType.create({ data: { code: "REL", name: "Religious Leave (Minorities)", annualQuota: null, noticeDays: 0, proRata: false, needsHrApproval: true } });
    const iddat = await prisma.leaveType.create({ data: { code: "IDDAT", name: "Iddat Leave", annualQuota: 130, noticeDays: 0, proRata: false, gender: "FEMALE" } });
    type.AL = al.id; type.CL = cl.id; type.SL = sl.id; type.ML = ml.id; type.PL = pl.id; type.HAJJ = hajj.id; type.REL = rel.id; type.IDDAT = iddat.id;

    // Far enough out that no other test's anchor-derived dates (the latest lands in October 2026 — see the
    // `day()` helper above) accidentally trigger phase enforcement; only Slice 13's own test below moves this
    // into the past, and restores it afterward.
    await prisma.setting.upsert({ where: { key: "leave.phaseLogicEffectiveFrom" }, create: { key: "leave.phaseLogicEffectiveFrom", value: "2099-01-01" }, update: { value: "2099-01-01" } });

    const engDept = await dept();
    const hod = await prisma.employee.create({
      data: { code: "EHB-2024-000", email: "hod@test.local", fullName: "Nadia Khan", passwordHash: await bcrypt.hash(PASSWORD, 4), mustChangePassword: false, joiningDate: toDate("2024-01-01"), departmentId: engDept.id, roles: ["EMPLOYEE", "HOD"] },
    });
    id.hod = hod.id;
    token.hod = await api.login("hod@test.local");
    await prisma.department.update({ where: { id: engDept.id }, data: { hodId: hod.id } });

    await person("hr", "Ayesha Siddiqui", ["HR"], null);
    await person("mgr", "Hamza Malik", ["LINE_MANAGER"], null);
    await person("emp", "Ali Raza", [], id.mgr!);
    await person("contract", "Bilal Contractor", [], id.mgr!, { employmentType: "CONTRACT" });
    await person("intern", "Sana Intern", [], id.mgr!, { employmentType: "INTERN" });
    await person("probie", "Zara Probationary", [], id.mgr!, { probationEndDate: toDate(day(30)) });
    await person("woman", "Mariam Khan", [], id.mgr!, { gender: "FEMALE" });
    await person("man", "Omar Sheikh", [], id.mgr!, { gender: "MALE" });
    await person("alfresh", "Hassan Phase", [], id.mgr!);
  });

  after(async () => {
    await api.close();
    mock.timers.reset();
  });

  describe("Slice 1/3: quotas and the Permanent/Contractual/Intern Casual Leave variance", () => {
    test("Permanent: Annual 10, Casual 5, Sick 5", async () => {
      const b = await balancesFor(id.emp!, ANCHOR_YEAR);
      const byCode = Object.fromEntries(b.map((x) => [x.code, x.entitled]));
      assert.equal(byCode.AL, 10);
      assert.equal(byCode.CL, 5);
      assert.equal(byCode.SL, 5);
    });

    test("Contractual employee: Casual Leave is 3, not 5", async () => {
      const b = await balancesFor(id.contract!, ANCHOR_YEAR);
      assert.equal(b.find((x) => x.code === "CL")!.entitled, 3);
    });

    test("Intern follows the Contractual table (3) by default; the setting can switch it to the Employee table (5)", async () => {
      const year = ANCHOR_YEAR;
      const before = await balancesFor(id.intern!, year);
      assert.equal(before.find((x) => x.code === "CL")!.entitled, 3);

      await prisma.setting.upsert({ where: { key: "leave.internFollowsContractual" }, create: { key: "leave.internFollowsContractual", value: "0" }, update: { value: "0" } });
      // A fresh employee avoids the already-created balance row for the intern above.
      await person("intern2", "Hina Intern", [], id.mgr!, { employmentType: "INTERN" });
      const after = await balancesFor(id.intern2!, year);
      assert.equal(after.find((x) => x.code === "CL")!.entitled, 5);
      await prisma.setting.upsert({ where: { key: "leave.internFollowsContractual" }, create: { key: "leave.internFollowsContractual", value: "1" }, update: { value: "1" } });
    });
  });

  describe("Slice 2: per-request maximum, and Casual Leave overflow into Annual Leave", () => {
    test("Annual Leave above its 5-day maximum is refused outright (no overflow for AL)", async () => {
      const start = day(5);
      const end = day(10); // 6 working days
      const r = await evaluateLeave(id.emp!, { leaveTypeId: type.AL!, startDate: start, endDate: end });
      assert.ok(r.errors.some((e) => /Annual Leave cannot exceed 5 day\(s\) in one request/.test(e)), r.errors.join("; "));
    });

    test("Casual Leave above its 3-day maximum draws the excess from Annual Leave instead of being refused", async () => {
      const start = day(16);
      const end = day(19); // 4 working days, within the same year as `start`
      const r = await evaluateLeave(id.emp!, { leaveTypeId: type.CL!, startDate: start, endDate: end });
      assert.deepEqual(r.errors, []);
      assert.equal(r.days, 4);
      assert.equal(r.overflow, 1);
    });

    test("submitting and approving a Casual Leave overflow deducts Casual Leave up to its cap, and the rest from Annual Leave", async () => {
      const start = day(30);
      const end = day(33); // 4 working days: 3 Casual + 1 Annual
      const res = await as("emp").post("/requests/leave", { leaveTypeId: type.CL, startDate: start, endDate: end, reason: "Family event" });
      assert.equal(res.status, 201, JSON.stringify(res.data));
      assert.equal((await as("mgr").post(`/requests/${res.data.id}/approve`, {})).status, 200);

      const year = Number(start.slice(0, 4)); // same as ANCHOR_YEAR; derived from `start` since that's what the balance row is keyed on
      const clBalance = await prisma.leaveBalance.findUniqueOrThrow({ where: { employeeId_leaveTypeId_year: { employeeId: id.emp!, leaveTypeId: type.CL!, year } } });
      const alBalance = await prisma.leaveBalance.findUniqueOrThrow({ where: { employeeId_leaveTypeId_year: { employeeId: id.emp!, leaveTypeId: type.AL!, year } } });
      assert.equal(Number(clBalance.used), 3);
      assert.equal(Number(alBalance.used), 1);
    });

    test("the Annual Leave overflow is itself refused once Annual Leave has no balance left for it", async () => {
      // Exhausts the remaining 9 days of Annual Leave (10 total, 1 already used above).
      const burn = await as("emp").post("/requests/leave", { leaveTypeId: type.AL, startDate: day(40), endDate: day(44), reason: "Trip" });
      assert.equal(burn.status, 201, JSON.stringify(burn.data));
      assert.equal((await as("mgr").post(`/requests/${burn.data.id}/approve`, {})).status, 200);
      const more = await as("emp").post("/requests/leave", { leaveTypeId: type.AL, startDate: day(50), endDate: day(53), reason: "Trip 2" });
      assert.equal(more.status, 201, JSON.stringify(more.data));
      assert.equal((await as("mgr").post(`/requests/${more.data.id}/approve`, {})).status, 200);

      const r = await evaluateLeave(id.emp!, { leaveTypeId: type.CL!, startDate: day(60), endDate: day(63) });
      assert.ok(r.errors.some((e) => /draw from Annual Leave: only 0 day\(s\) available there/.test(e)), r.errors.join("; "));
    });
  });

  describe("Slice 4: no ordinary leave before probation is confirmed", () => {
    test("a probationary employee is blocked", async () => {
      const r = await evaluateLeave(id.probie!, { leaveTypeId: type.AL!, startDate: day(2), endDate: day(2) });
      assert.ok(r.errors.some((e) => /probation can be confirmed/i.test(e) || /probation is confirmed/.test(e)), r.errors.join("; "));
    });

    test("a confirmed employee is unaffected", async () => {
      const r = await evaluateLeave(id.emp!, { leaveTypeId: type.AL!, startDate: day(2), endDate: day(2) });
      assert.ok(!r.errors.some((e) => /probation/.test(e)), r.errors.join("; "));
    });
  });

  describe("Slice 8: 24-hour sickness notification", () => {
    test("notifies the Line Manager and is audited, separately from a leave request", async () => {
      outbox.length = 0;
      const res = await as("emp").post("/leave/sick-notify", {});
      assert.equal(res.status, 201);
      const note = await prisma.notification.findFirst({ where: { employeeId: id.mgr, title: "Sickness reported" } });
      assert.ok(note);
      assert.match(note!.body, /Ali Raza/);
      const log = await prisma.auditLog.findFirst({ where: { entity: "SicknessNotification", actorId: id.emp } });
      assert.ok(log);
    });

    test("an employee with no Line Manager on record cannot notify", async () => {
      const res = await as("hr").post("/leave/sick-notify", {});
      assert.equal(res.status, 400);
    });
  });

  describe("Slice 9: Maternity and Paternity Leave", () => {
    test("activated at the policy's own quotas: Maternity 90, Paternity 5", async () => {
      const year = ANCHOR_YEAR;
      assert.equal((await balancesFor(id.woman!, year)).find((x) => x.code === "ML")!.entitled, 90);
      assert.equal((await balancesFor(id.man!, year)).find((x) => x.code === "PL")!.entitled, 5);
    });

    test("ordinary Maternity Leave: must fall within 30 days before and 60 days after the expected delivery date", async () => {
      const delivery = addDays(anchor(), 100);
      const tooEarly = await evaluateLeave(id.woman!, {
        leaveTypeId: type.ML!, startDate: ymd(addDays(delivery, -40)), endDate: ymd(addDays(delivery, -35)), expectedDeliveryDate: ymd(delivery),
      });
      assert.ok(tooEarly.errors.some((e) => /cannot start more than 30 days before/.test(e)), tooEarly.errors.join("; "));

      const tooLate = await evaluateLeave(id.woman!, {
        leaveTypeId: type.ML!, startDate: ymd(addDays(delivery, 65)), endDate: ymd(addDays(delivery, 70)), expectedDeliveryDate: ymd(delivery),
      });
      assert.ok(tooLate.errors.some((e) => /cannot run more than 60 days after/.test(e)), tooLate.errors.join("; "));

      const missing = await evaluateLeave(id.woman!, { leaveTypeId: type.ML!, startDate: ymd(addDays(delivery, -10)), endDate: ymd(addDays(delivery, -5)) });
      assert.ok(missing.errors.some((e) => /Give the expected delivery date/.test(e)), missing.errors.join("; "));

      const ok = await evaluateLeave(id.woman!, {
        leaveTypeId: type.ML!, startDate: ymd(addDays(delivery, -10)), endDate: ymd(addDays(delivery, 10)), expectedDeliveryDate: ymd(delivery),
      });
      assert.deepEqual(ok.errors, []);
    });

    test("Paternity Leave: must be taken within leave.paternityWindowDays (10) of the birth", async () => {
      const birth = addDays(anchor(), 50);
      const tooLate = await evaluateLeave(id.man!, { leaveTypeId: type.PL!, startDate: ymd(addDays(birth, 15)), endDate: ymd(addDays(birth, 15)), childBirthDate: ymd(birth) });
      assert.ok(tooLate.errors.some((e) => /must be taken within 10 days of the birth/.test(e)), tooLate.errors.join("; "));

      const missing = await evaluateLeave(id.man!, { leaveTypeId: type.PL!, startDate: ymd(addDays(birth, 2)), endDate: ymd(addDays(birth, 2)) });
      assert.ok(missing.errors.some((e) => /Give the baby's date of birth/.test(e)), missing.errors.join("; "));

      const ok = await evaluateLeave(id.man!, { leaveTypeId: type.PL!, startDate: ymd(addDays(birth, 2)), endDate: ymd(addDays(birth, 2)), childBirthDate: ymd(birth) });
      assert.deepEqual(ok.errors, []);
    });

    test("Miscarriage (1 week), Stillbirth (4 weeks) and medical Complication (20 days, document required) are separate, capped, paid allowances outside the ordinary balance", async () => {
      const miscarriageOver = await evaluateLeave(id.woman!, {
        leaveTypeId: type.ML!, startDate: day(70), endDate: day(78), maternityReason: "MISCARRIAGE", // 7 working days is the cap; this spans 8
      });
      assert.ok(miscarriageOver.errors.some((e) => /Miscarriage leave cannot exceed 7 working day\(s\)/.test(e)), miscarriageOver.errors.join("; "));

      const stillbirthOk = await evaluateLeave(id.woman!, { leaveTypeId: type.ML!, startDate: day(80), endDate: day(107), maternityReason: "STILLBIRTH" }); // 28 working days
      assert.deepEqual(stillbirthOk.errors, []);
      assert.equal(stillbirthOk.documentRequired, false);

      const complication = await evaluateLeave(id.woman!, { leaveTypeId: type.ML!, startDate: day(110), endDate: day(110), maternityReason: "COMPLICATION" });
      assert.equal(complication.documentRequired, true, "a medical complication always needs a document, regardless of length");

      // Approving a miscarriage/stillbirth/complication request never touches the ordinary 90-day balance.
      const miscarriageDate = day(72);
      const year = Number(miscarriageDate.slice(0, 4));
      const before = await prisma.leaveBalance.findUnique({ where: { employeeId_leaveTypeId_year: { employeeId: id.woman!, leaveTypeId: type.ML!, year } } });
      const usedBefore = Number(before?.used ?? 0);
      const submit = await as("woman").post("/requests/leave", {
        leaveTypeId: type.ML, startDate: miscarriageDate, endDate: miscarriageDate, maternityReason: "MISCARRIAGE", reason: "Medical",
      });
      assert.equal(submit.status, 201, JSON.stringify(submit.data));
      await as("mgr").post(`/requests/${submit.data.id}/approve`, {});
      await as("hr").post(`/requests/${submit.data.id}/approve`, {});
      const after = await prisma.leaveBalance.findUniqueOrThrow({ where: { employeeId_leaveTypeId_year: { employeeId: id.woman!, leaveTypeId: type.ML!, year } } });
      assert.equal(Number(after.used), usedBefore, "a maternity sub-case does not deduct from the ordinary balance");
    });

    test("Maternity/Paternity Leave may be used at most leave.maternityPaternityMaxUses (3) times during service", async () => {
      for (let i = 0; i < 3; i++) {
        const start = day(130 + i * 3);
        const submit = await as("man").post("/requests/leave", { leaveTypeId: type.PL, startDate: start, endDate: start, childBirthDate: start, reason: "Birth of a child" });
        assert.equal(submit.status, 201, JSON.stringify(submit.data));
        await as("mgr").post(`/requests/${submit.data.id}/approve`, {});
        assert.equal((await as("hr").post(`/requests/${submit.data.id}/approve`, {})).status, 200);
      }
      const fourth = await evaluateLeave(id.man!, { leaveTypeId: type.PL!, startDate: day(150), endDate: day(150), childBirthDate: day(150) });
      assert.ok(fourth.errors.some((e) => /already been used 3 time\(s\)/.test(e)), fourth.errors.join("; "));
    });
  });

  describe("Slice 10: Hajj Leave — paid, capped at 20 days, Line Manager and HOD approval", () => {
    test("a request over the 20-day cap draws the rest from Annual Leave instead of being refused (clause 24)", async () => {
      // "emp" has no Annual Leave left at this point (exhausted in the Slice 2 tests above), so the overflow
      // is refused for lack of balance there — not because Hajj itself caps at 20.
      const r = await evaluateLeave(id.emp!, { leaveTypeId: type.HAJJ!, startDate: day(160), endDate: day(180) }); // 21 working days
      assert.equal(r.days, 21);
      assert.equal(r.overflow, 1);
      assert.ok(!r.errors.some((e) => /Hajj Leave cannot exceed/.test(e)), r.errors.join("; "));
      assert.ok(r.errors.some((e) => /draw from Annual Leave: only 0 day\(s\) available there/.test(e)), r.errors.join("; "));
    });

    test("submitting and approving an over-cap Hajj request deducts 20 days from Hajj and the rest from Annual Leave", async () => {
      const start = day(190);
      const end = day(210); // 21 working days: 20 Hajj + 1 Annual Leave
      const res = await as("woman").post("/requests/leave", { leaveTypeId: type.HAJJ, startDate: start, endDate: end, reason: "Hajj" });
      assert.equal(res.status, 201, JSON.stringify(res.data));
      assert.equal((await as("mgr").post(`/requests/${res.data.id}/approve`, {})).status, 200);
      assert.equal((await as("hod").post(`/requests/${res.data.id}/approve`, {})).status, 200);

      const year = Number(start.slice(0, 4));
      const alBalance = await prisma.leaveBalance.findUniqueOrThrow({ where: { employeeId_leaveTypeId_year: { employeeId: id.woman!, leaveTypeId: type.AL!, year } } });
      assert.equal(Number(alBalance.used), 1);
    });

    test("the approval chain is Line Manager then HOD", async () => {
      const res = await as("emp").post("/requests/leave", { leaveTypeId: type.HAJJ, startDate: day(160), endDate: day(165), reason: "Hajj" });
      assert.equal(res.status, 201, JSON.stringify(res.data));
      const detail = (await as("emp").get(`/requests/${res.data.id}`)).data;
      assert.deepEqual(detail.steps.map((s: { label: string }) => s.label), ["Line Manager", "HOD"]);
      assert.equal((await as("mgr").post(`/requests/${res.data.id}/approve`, {})).status, 200);
      assert.equal((await as("hod").post(`/requests/${res.data.id}/approve`, {})).status, 200);
    });
  });

  describe("Slice 11: Religious Leave for Minorities — paid, HR decides the day count per request", () => {
    test("no fixed quota; chain is Line Manager then HR", async () => {
      const res = await as("emp").post("/requests/leave", { leaveTypeId: type.REL, startDate: day(170), endDate: day(171), reason: "Religious festival" });
      assert.equal(res.status, 201, JSON.stringify(res.data));
      const detail = (await as("emp").get(`/requests/${res.data.id}`)).data;
      assert.deepEqual(detail.steps.map((s: { label: string }) => s.label), ["Line Manager", "HR"]);
    });
  });

  describe("Slice 12: Iddat Leave — 130 days, female employees only", () => {
    test("entitlement is 130 days for a female employee", async () => {
      const b = await balancesFor(id.woman!, ANCHOR_YEAR);
      assert.equal(b.find((x) => x.code === "IDDAT")!.entitled, 130);
    });

    test("does not apply to a male employee", async () => {
      const b = await balancesFor(id.man!, ANCHOR_YEAR);
      assert.ok(!b.some((x) => x.code === "IDDAT"));
    });
  });

  describe("Slice 15: Overtime — logged, Line Manager approval only, 1.0x then 1.5x", () => {
    test("overtime cannot start before the configured start time (18:00)", async () => {
      const res = await as("emp").post("/requests/overtime", { date: day(2), startTime: "17:30", endTime: "19:00", reason: "Month-end close" });
      assert.equal(res.status, 400);
      assert.match(res.data.message, /Overtime can only be logged from 18:00/);
    });

    test("end time must be after start time", async () => {
      const res = await as("emp").post("/requests/overtime", { date: day(2), startTime: "19:00", endTime: "18:30", reason: "Month-end close" });
      assert.equal(res.status, 400);
    });

    test("1.0x from 18:00-19:00, 1.5x from 19:00: a 18:00-19:30 session is 1.5 raw hours, 1.75 weighted", async () => {
      const res = await as("emp").post("/requests/overtime", { date: day(2), startTime: "18:00", endTime: "19:30", reason: "Month-end close" });
      assert.equal(res.status, 201, JSON.stringify(res.data));
      const detail = (await as("emp").get(`/requests/${res.data.id}`)).data;
      assert.deepEqual(detail.steps.map((s: { label: string }) => s.label), ["Line Manager"]);
      assert.equal(detail.overtime.rawHours, 1.5);
      assert.equal(detail.overtime.weightedHours, 1.75);

      assert.equal((await as("mgr").post(`/requests/${res.data.id}/approve`, {})).status, 200);
      const final = (await as("emp").get(`/requests/${res.data.id}`)).data;
      assert.equal(final.status, "APPROVED");
    });
  });

  describe("Slice 13: Annual Leave allocated and lapsing twice a year (clauses 1, 9)", () => {
    test("before the effective date, Annual Leave still uses one yearly pool, not a phase cap", async () => {
      const r = await evaluateLeave(id.alfresh!, { leaveTypeId: type.AL!, startDate: day(1), endDate: day(4) }); // 4 days
      assert.deepEqual(r.errors, []);
      assert.equal(r.phaseAvailable, null);
    });

    test("once active, a phase's own half-quota caps requests within it, separately from the year total and the per-request maximum", async () => {
      await prisma.setting.upsert({ where: { key: "leave.phaseLogicEffectiveFrom" }, create: { key: "leave.phaseLogicEffectiveFrom", value: "2020-01-01" }, update: { value: "2020-01-01" } });
      try {
        // Annual Leave: entitled 10, so 5 per phase. A 4-day request uses most of the phase (not the per-request
        // cap of 5, and not the year total of 10) — leaving only 1 day for a second request in the same phase.
        const first = await evaluateLeave(id.alfresh!, { leaveTypeId: type.AL!, startDate: day(1), endDate: day(4) });
        assert.deepEqual(first.errors, []);
        assert.equal(first.phaseAvailable, 5);
        const submit = await as("alfresh").post("/requests/leave", { leaveTypeId: type.AL, startDate: day(1), endDate: day(4), reason: "Short break" });
        assert.equal(submit.status, 201, JSON.stringify(submit.data));
        assert.equal((await as("mgr").post(`/requests/${submit.data.id}/approve`, {})).status, 200);

        // A 2-day second request in the same phase: well under the per-request max (5) and the year total
        // (10 - 4 = 6 left), but only 1 day is left in this phase (5 - 4) — the phase cap is what refuses it.
        const second = await evaluateLeave(id.alfresh!, { leaveTypeId: type.AL!, startDate: day(6), endDate: day(7) });
        assert.ok(second.errors.some((e) => /Only 1 day\(s\) of Annual Leave remain in this phase/.test(e)), second.errors.join("; "));
        assert.ok(!second.errors.some((e) => /Not enough Annual Leave balance/.test(e)), second.errors.join("; "));

        // Crossing from one phase into the next in a single request is refused outright, even within one year.
        const crossing = await evaluateLeave(id.alfresh!, { leaveTypeId: type.AL!, startDate: "2027-06-29", endDate: "2027-07-02" });
        assert.ok(crossing.errors.some((e) => /cannot cross from one phase into the next/.test(e)), crossing.errors.join("; "));
      } finally {
        await prisma.setting.upsert({ where: { key: "leave.phaseLogicEffectiveFrom" }, create: { key: "leave.phaseLogicEffectiveFrom", value: "2099-01-01" }, update: { value: "2099-01-01" } });
      }
    });
  });

  describe("Slice 6: emergency leave during probation or an open notice period (clauses 2-3)", () => {
    test("probation: an ordinary request is blocked, but an emergency goes to the HOD and may run the balance negative (Advance Leave)", async () => {
      const al = await prisma.leaveType.findUniqueOrThrow({ where: { id: type.AL } });
      const year = ANCHOR_YEAR;
      const balance = await ensureBalance(prisma, id.probie!, al, year);
      // Pre-exhaust the balance so an ordinary request would also fail for insufficient balance, not just probation.
      await prisma.leaveBalance.update({ where: { id: balance.id }, data: { used: 10 } });

      const blocked = await evaluateLeave(id.probie!, { leaveTypeId: type.AL!, startDate: day(1), endDate: day(1) });
      assert.ok(blocked.errors.some((e) => /probation is confirmed/.test(e)), blocked.errors.join("; "));
      assert.ok(blocked.errors.some((e) => /Not enough Annual Leave balance/.test(e)), blocked.errors.join("; "));

      const emergency = await evaluateLeave(id.probie!, { leaveTypeId: type.AL!, startDate: day(1), endDate: day(1), isEmergency: true });
      assert.deepEqual(emergency.errors, []);
      assert.equal(emergency.emergencyApplies, true);

      const res = await as("probie").post("/requests/leave", { leaveTypeId: type.AL, startDate: day(1), endDate: day(1), reason: "Family emergency", isEmergency: "true" });
      assert.equal(res.status, 201, JSON.stringify(res.data));
      const detail = (await as("probie").get(`/requests/${res.data.id}`)).data;
      assert.deepEqual(detail.steps.map((s: { label: string }) => s.label), ["Line Manager", "HOD"]);
      assert.equal(detail.leave.isEmergency, true);

      assert.equal((await as("mgr").post(`/requests/${res.data.id}/approve`, {})).status, 200);
      assert.equal((await as("hod").post(`/requests/${res.data.id}/approve`, {})).status, 200);

      const after = await prisma.leaveBalance.findUniqueOrThrow({ where: { id: balance.id } });
      assert.equal(Number(after.used), 11, "used can exceed entitled: a negative available balance, adjusted later by HR");
    });

    test("notice period: an ordinary request is blocked, but an emergency goes to the HOD and is flagged in the exit settlement draft for Finance", async () => {
      const resign = await as("emp").post("/requests/resignation", { reason: "Family relocation", proposedLastDay: day(90) });
      assert.equal(resign.status, 201, JSON.stringify(resign.data));
      assert.equal((await as("mgr").post(`/requests/${resign.data.id}/approve`, {})).status, 200);
      assert.equal((await as("hod").post(`/requests/${resign.data.id}/approve`, {})).status, 200);
      assert.equal((await as("hr").post(`/requests/${resign.data.id}/approve`, {})).status, 200);
      const exitCase = await prisma.exitCase.findUniqueOrThrow({ where: { requestId: resign.data.id } });

      const blocked = await evaluateLeave(id.emp!, { leaveTypeId: type.CL!, startDate: day(2), endDate: day(2) });
      assert.ok(blocked.errors.some((e) => /notice period/.test(e)), blocked.errors.join("; "));

      const res = await as("emp").post("/requests/leave", { leaveTypeId: type.CL, startDate: day(2), endDate: day(2), reason: "Urgent family matter", isEmergency: "true" });
      assert.equal(res.status, 201, JSON.stringify(res.data));
      const detail = (await as("emp").get(`/requests/${res.data.id}`)).data;
      assert.deepEqual(detail.steps.map((s: { label: string }) => s.label), ["Line Manager", "HOD"]);
      assert.equal((await as("mgr").post(`/requests/${res.data.id}/approve`, {})).status, 200);
      assert.equal((await as("hod").post(`/requests/${res.data.id}/approve`, {})).status, 200);

      const draft = await settlementDraft(exitCase.id);
      const emergencyItem = draft.items.find((i) => i.kind === "EMERGENCY_LEAVE");
      assert.ok(emergencyItem, JSON.stringify(draft.items));
      assert.equal(emergencyItem!.days, 1);
      assert.equal(emergencyItem!.direction, "DEDUCT");
    });
  });

  describe("Slice 7: Sick Leave over the certificate threshold with no certificate (clause 16)", () => {
    test("adjusts to Annual Leave instead of being refused, and flags HR/Finance once approved", async () => {
      const start = day(1);
      const end = day(3); // 3 working days, over the 2-day certificate threshold, no attachment
      const res = await as("contract").post("/requests/leave", { leaveTypeId: type.SL, startDate: start, endDate: end, reason: "Fever" });
      assert.equal(res.status, 201, JSON.stringify(res.data));
      const detail = (await as("contract").get(`/requests/${res.data.id}`)).data;
      assert.equal(detail.leave.noDocumentAdjusted, true);
      assert.match(detail.title, /no certificate, adjusted to Annual Leave/);

      assert.equal((await as("mgr").post(`/requests/${res.data.id}/approve`, {})).status, 200);

      const year = Number(start.slice(0, 4));
      const slBalance = await prisma.leaveBalance.findUnique({ where: { employeeId_leaveTypeId_year: { employeeId: id.contract!, leaveTypeId: type.SL!, year } } });
      assert.equal(Number(slBalance?.used ?? 0), 0, "Sick Leave itself is untouched");
      const alBalance = await prisma.leaveBalance.findUniqueOrThrow({ where: { employeeId_leaveTypeId_year: { employeeId: id.contract!, leaveTypeId: type.AL!, year } } });
      assert.equal(Number(alBalance.used), 3, "the days are deducted from Annual Leave instead");

      const note = await prisma.notification.findFirst({ where: { employeeId: id.hr, title: { startsWith: "Salary deduction to review" } } });
      assert.ok(note);
    });
  });

  describe("Slice 14: unapproved absence converted to Annual Leave (clause 4)", () => {
    test("HR converts an Absent day to Annual Leave, Finance is flagged, and it cannot be converted twice", async () => {
      const date = "2026-11-02";
      await prisma.attendanceRecord.create({ data: { employeeId: id.intern!, date: toDate(date), checkIn: null, checkOut: null, status: "ABSENT" } });

      const res = await as("hr").post(`/attendance/employee/${id.intern}/convert-absence`, { date, reason: "No leave applied for; confirmed with the team" });
      assert.equal(res.status, 201, JSON.stringify(res.data));

      const year = Number(date.slice(0, 4));
      const alBalance = await prisma.leaveBalance.findUniqueOrThrow({ where: { employeeId_leaveTypeId_year: { employeeId: id.intern!, leaveTypeId: type.AL!, year } } });
      assert.equal(Number(alBalance.used), 1);

      const note = await prisma.notification.findFirst({ where: { employeeId: id.hr, title: { startsWith: "Salary deduction to review" } } });
      assert.ok(note);

      const repeat = await as("hr").post(`/attendance/employee/${id.intern}/convert-absence`, { date, reason: "Trying again" });
      assert.equal(repeat.status, 400);
      assert.match(repeat.data.message, /already been converted/);
    });

    test("a non-HR user cannot convert an absence", async () => {
      const res = await as("mgr").post(`/attendance/employee/${id.intern}/convert-absence`, { date: "2026-11-03", reason: "No leave" });
      assert.equal(res.status, 403);
    });

    test("a date not recorded as Absent is refused", async () => {
      const res = await as("hr").post(`/attendance/employee/${id.intern}/convert-absence`, { date: "2026-11-04", reason: "No leave" });
      assert.equal(res.status, 400);
      assert.match(res.data.message, /not recorded as Absent/);
    });
  });
});
