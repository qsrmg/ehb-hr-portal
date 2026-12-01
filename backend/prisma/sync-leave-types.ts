// One-off sync for the Leave & Attendance Policy (effective 5 October 2026) against a database that
// already has real data — unlike seed.ts/demo.ts, this never refuses to run on a populated database and
// never touches LeaveBalance: entitled is snapshotted onto each balance row when it is first created
// (see services/leave.ts's ensureBalance), so updating LeaveType's own quota columns here only changes what
// a *new* balance row gets from now on, exactly as DECISIONS.md records. Safe to run more than once.
//
// Run with: npm run db:sync-leave-types
import { pathToFileURL } from "node:url";
import { prisma } from "../src/lib/prisma.js";

const updates: { code: string; name: string; data: Record<string, unknown> }[] = [
  { code: "AL", name: "Annual Leave", data: { annualQuota: 10, noticeDays: 3, carryForwardMax: 14, maxPerRequest: 5, phased: true } },
  { code: "CL", name: "Casual Leave", data: { annualQuota: 5, contractQuota: 3, maxPerRequest: 3 } },
  { code: "SL", name: "Sick Leave", data: { annualQuota: 5, documentAfterDays: 2, maxPerRequest: 3 } },
  // Previously seeded inactive (the original Leave Policy sample only covered Annual, Casual and Sick); the
  // Leave & Attendance Policy brings both into force, so re-activate them if an earlier run left them off.
  { code: "ML", name: "Maternity Leave", data: { annualQuota: 90, needsHrApproval: true, noticeDays: 14, proRata: false, gender: "FEMALE", maxPerRequest: 90, active: true } },
  { code: "PL", name: "Paternity Leave", data: { annualQuota: 5, needsHrApproval: true, noticeDays: 7, proRata: false, gender: "MALE", maxPerRequest: 5, active: true } },
];

const additions: { code: string; name: string; data: Record<string, unknown> }[] = [
  { code: "HAJJ", name: "Hajj Leave", data: { annualQuota: null, proRata: false, maxPerRequest: 20 } },
  { code: "REL", name: "Religious Leave (Minorities)", data: { annualQuota: null, needsHrApproval: true, proRata: false } },
  { code: "IDDAT", name: "Iddat Leave", data: { annualQuota: 130, proRata: false, gender: "FEMALE" } }, // 4 months & 10 days
];

/** Also called directly by prisma/bootstrap-hr.ts, so a fresh production database gets the same leave types. */
export async function syncLeaveTypes() {
  const results = [];
  for (const { code, name, data } of [...updates, ...additions]) {
    results.push(await prisma.leaveType.upsert({ where: { code }, create: { code, name, ...data }, update: data }));
  }
  return results;
}

// Only run as a CLI when this file is the one invoked directly (not when imported by bootstrap-hr.ts).
if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  syncLeaveTypes()
    .then(async (results) => {
      for (const r of results) console.log(`${r.code}: ${r.name} — synced`);
      await prisma.$disconnect();
    })
    .catch(async (err) => {
      console.error(err);
      await prisma.$disconnect();
      process.exit(1);
    });
}
