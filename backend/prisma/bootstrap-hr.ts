// One-off bootstrap for a brand-new production database: creates exactly one real HR employee plus the
// base configuration data a fresh database needs to operate (leave types, fixed public holidays) — no demo
// people, no sample documents. Refuses if any employee already exists. Credentials come from the
// environment only (HR_EMAIL, HR_NAME, HR_PASSWORD); the password is never logged.
//
// Run with: HR_EMAIL=... HR_NAME=... HR_PASSWORD=... npm run db:bootstrap-hr
import { pathToFileURL } from "node:url";
import bcrypt from "bcryptjs";
import { prisma } from "../src/lib/prisma.js";
import { toDate, todayYmd } from "../src/lib/dates.js";
import { syncLeaveTypes } from "./sync-leave-types.js";

// Same fixed-date public holidays as prisma/demo.ts, for the current and next calendar year — not seed.ts's
// hardcoded 2026 dates, which would already be wrong by the time this runs against a real production launch.
const FIXED_HOLIDAYS: [string, string][] = [
  ["02-05", "Kashmir Solidarity Day"], ["03-23", "Pakistan Day"], ["05-01", "Labour Day"], ["05-28", "Youm-e-Takbeer"],
  ["08-14", "Independence Day"], ["11-09", "Iqbal Day"], ["12-25", "Quaid-e-Azam Day"],
];

export async function bootstrapHr(opts: { email: string; name: string; password: string }) {
  if (await prisma.employee.count()) {
    throw new Error("Refusing to bootstrap: the database already has at least one employee.");
  }
  const email = opts.email.trim().toLowerCase();
  const name = opts.name.trim();
  const { password } = opts;
  if (!email || !name || !password) throw new Error("HR_EMAIL, HR_NAME and HR_PASSWORD are all required.");
  if (password.length < 8 || !/[A-Za-z]/.test(password) || !/\d/.test(password)) {
    throw new Error("HR_PASSWORD must be at least 8 characters and include a letter and a number.");
  }

  // Idempotent, so a crash after this but before the employee is created leaves a safe state to retry from.
  const leaveTypes = await syncLeaveTypes();

  const year = Number(todayYmd().slice(0, 4));
  const holidayData = [year, year + 1].flatMap((y) => FIXED_HOLIDAYS.map(([md, name_]) => ({ date: toDate(`${y}-${md}`), name: name_ })));
  await prisma.holiday.createMany({ data: holidayData, skipDuplicates: true });

  const passwordHash = await bcrypt.hash(password, 10);
  const employee = await prisma.employee.create({
    data: {
      code: `EHB-${year}-001`, email, fullName: name, passwordHash, mustChangePassword: true,
      roles: ["EMPLOYEE", "HR"], joiningDate: toDate(todayYmd()),
    },
  });

  return { employee, leaveTypeCount: leaveTypes.length, holidayCount: holidayData.length };
}

// Only run as a CLI when this file is the one invoked directly (not when imported by a test).
if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  bootstrapHr({ email: process.env.HR_EMAIL ?? "", name: process.env.HR_NAME ?? "", password: process.env.HR_PASSWORD ?? "" })
    .then(async (result) => {
      console.log(`Created HR employee #${result.employee.id} (${result.employee.code}, ${result.employee.email}).`);
      console.log(`Synced ${result.leaveTypeCount} leave types and ${result.holidayCount} fixed public holidays.`);
      console.log("No Settings rows were created: every setting already has a built-in default (see src/lib/settings.ts) — change them from Rules & settings once signed in.");
      console.log("No sample policy documents were created — upload the real ones from Admin -> Policies once signed in.");
      await prisma.$disconnect();
    })
    .catch(async (err) => {
      console.error(err instanceof Error ? err.message : err);
      await prisma.$disconnect();
      process.exit(1);
    });
}
