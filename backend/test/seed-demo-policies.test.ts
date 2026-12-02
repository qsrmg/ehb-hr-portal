import { describe, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

/**
 * Checks the sample policy documents registered in the seed and demo generators (backend/prisma/seed.ts,
 * backend/prisma/demo.ts), without running either generator (demo.ts drops the schema — far too heavy and
 * destructive for a unit test). Each generator's document list is a plain array literal of
 * [file, title, category, body, requiresAcknowledgement, topic] tuples, one per line; this reads the source
 * as text and checks each title appears exactly once, as a POLICY, with acknowledgement required. The
 * trailing `topic` element (added for the "Applies to" feature) is a string literal or `null`, so the
 * acknowledgement check tolerates whatever follows `true` up to the closing bracket.
 */
const seedSource = fs.readFileSync(path.join(import.meta.dirname, "../prisma/seed.ts"), "utf8");
const demoSource = fs.readFileSync(path.join(import.meta.dirname, "../prisma/demo.ts"), "utf8");

/** The line(s) in `source` that register a document with this exact title. */
function entryLines(source: string, title: string) {
  return source.split("\n").filter((l) => l.includes(`"${title}"`));
}

function assertAcknowledgedPolicy(source: string, title: string) {
  const lines = entryLines(source, title);
  assert.equal(lines.length, 1, `expected exactly one "${title}" document entry, found ${lines.length}`);
  assert.match(lines[0]!, /"POLICY"/, `"${title}" should be a POLICY document`);
  assert.match(lines[0]!, /,\s*true\s*(,\s*(null|"\w+"))?\s*\]/, `"${title}" should require acknowledgement`);
}

const NEWLY_REGISTERED = ["Promotion & Increment Policy", "Employee Resignation & Exit Policy", "Employee Assets Management Policy", "Cyber Security Incident Response Policy"];

describe("Seed and demo policy documents", () => {
  for (const title of NEWLY_REGISTERED) {
    test(`seed.ts registers "${title}" once, as an acknowledged POLICY`, () => {
      assertAcknowledgedPolicy(seedSource, title);
    });
    test(`demo.ts registers "${title}" once, as an acknowledged POLICY`, () => {
      assertAcknowledgedPolicy(demoSource, title);
    });
  }

  test("none of the newly-registered titles are duplicated across unrelated entries", () => {
    for (const source of [seedSource, demoSource]) {
      for (const title of NEWLY_REGISTERED) assert.equal(entryLines(source, title).length, 1);
    }
  });

  // Not registered yet, per instruction: their source PDFs still have title or placeholder errors.
  test("Loan, Email and Communication, Expense Claim and Reimbursement, and Employee Code of Conduct are not registered", () => {
    for (const source of [seedSource, demoSource]) {
      for (const title of ["Loan Policy", "Email and Communication Policy", "Expense Claim and Reimbursement Policy", "Employee Code of Conduct"]) {
        assert.equal(entryLines(source, title).length, 0, `"${title}" should not be registered yet`);
      }
    }
  });
});
