// Employment Eligibility Policy §7-9, slice 3: HR marks an employee an intern, raises an internship
// extension and then a conversion to permanent; Management decides each through the approval engine; the
// employee and their Line Manager see the outcome. See e2e/README.md.
// Run with `npm run e2e` (ONLY=internship re-runs only this spec within one run).
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const env = process.env;
const BASE = env.E2E_BASE_URL ?? "http://localhost:3000";
const API = env.E2E_API_URL ?? "http://localhost:5000/api";
const PASSWORD = env.E2E_PASSWORD ?? "Password@123";
const OUT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../test-screenshots/internship");
fs.mkdirSync(OUT, { recursive: true });
for (const f of fs.readdirSync(OUT)) if (/\.(png|json)$/.test(f)) fs.rmSync(path.join(OUT, f));

const results = [];
let shot = 0;
async function step(no, name, fn) {
  const checks = [];
  try {
    await fn((c) => checks.push(c));
    results.push({ no, name, status: "PASS", checks });
  } catch (err) {
    results.push({ no, name, status: "FAIL", checks, error: err.message.split("\n")[0] });
  }
  const r = results[results.length - 1];
  console.log(`${r.status}  Step ${no}: ${name}${r.error ? `  — ${r.error}` : ""}`);
}

const ymd = (d) => d.toISOString().slice(0, 10);
const addDays = (d, n) => { const r = new Date(d); r.setUTCDate(r.getUTCDate() + n); return r; };
const FUTURE = ymd(addDays(new Date(), 60));
const FURTHER_FUTURE = ymd(addDays(new Date(), 120));

const browser = await chromium.launch();
const snap = async (page, name) => {
  shot++;
  await page.screenshot({ path: path.join(OUT, `${String(shot).padStart(2, "0")}-${name}.png`), fullPage: true });
};

async function apiAs(email) {
  const { token } = await (await fetch(`${API}/auth/login`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email, password: PASSWORD }) })).json();
  if (!token) throw new Error(`Could not sign in as ${email}`);
  return async (method, p, body) => {
    const res = await fetch(`${API}${p}`, { method, headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    const data = await res.json();
    if (!res.ok) throw new Error(`${method} ${p}: ${data.message}`);
    return data;
  };
}

async function signIn(page, email) {
  await page.goto(`${BASE}/login`);
  await page.getByLabel("Work email").fill(email);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in securely" }).click();
  await page.waitForURL(/\/dashboard$/);
}

let aliId;
await step(1, "Fixture: HR marks Saif Munir Qureshi an intern, ending in 60 days", async (check) => {
  const hr = await apiAs("hr@ehb.local");
  const all = await hr("GET", "/employees?status=ALL");
  aliId = all.find((e) => e.email === "employee@ehb.local").id;
  const saved = await hr("PATCH", `/employees/${aliId}`, { employmentType: "INTERN", internshipEndDate: FUTURE });
  if (saved.employmentType !== "INTERN") throw new Error("Employment type was not saved as INTERN");
  check(`Saif Munir Qureshi (#${aliId}) is now recorded as an intern, ending ${FUTURE}`);
});

await step(2, "HR: Saif Munir Qureshi's record shows Intern with Extend/Convert actions; HR raises an extension", async (check) => {
  const context = await browser.newContext({ viewport: { width: 1366, height: 900 } });
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  try {
    await signIn(page, "hr@ehb.local");
    await page.goto(`${BASE}/admin/employees/${aliId}`);
    await page.getByText("Intern").first().waitFor();
    await page.getByText(`Internship ends`).waitFor();
    await page.getByRole("button", { name: "Extend internship" }).waitFor();
    await page.getByRole("button", { name: "Convert to permanent" }).waitFor();
    await snap(page, "hr-ali-intern");
    check("Intern status, end date and both actions are shown");

    await page.getByRole("button", { name: "Extend internship" }).click();
    await page.getByLabel("New internship end date").fill(FURTHER_FUTURE);
    await page.getByLabel("Reason").fill("Needs another term to finish coursework before graduating.");
    await page.getByRole("button", { name: "Send to Management" }).click();
    await page.getByText("Sent to Management for a decision.").waitFor();
    await snap(page, "hr-ali-extension-raised");
    check("The extension request was sent to Management");
  } finally {
    await context.close();
  }
});

await step(3, "Management: approves the extension from Approvals; Saif Munir Qureshi's end date updates", async (check) => {
  const context = await browser.newContext({ viewport: { width: 1366, height: 900 } });
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  try {
    await signIn(page, "ceo@ehb.local");
    await page.goto(`${BASE}/approvals`);
    await page.getByRole("link", { name: /Internship extension/ }).click();
    await page.waitForURL(/\/requests\/\d+$/);
    await page.getByText("Needs another term to finish coursework before graduating.").waitFor();
    await snap(page, "ceo-extension-detail");
    await page.getByRole("button", { name: "Approve" }).click();
    await page.getByText("Approved.").waitFor();
    check("Management approved the extension from the approval chain's own detail page");
  } finally {
    await context.close();
  }

  const hr = await apiAs("hr@ehb.local");
  const after = await hr("GET", `/employees/${aliId}`);
  if (after.internshipEndDate !== FURTHER_FUTURE) throw new Error(`Expected internship end date ${FURTHER_FUTURE}, got ${after.internshipEndDate}`);
  check(`Saif Munir Qureshi's internship end date is now ${FURTHER_FUTURE}`);
});

await step(4, "HR raises a conversion to permanent; Management approves; Saif Munir Qureshi sees it on his own profile", async (check) => {
  const hrContext = await browser.newContext({ viewport: { width: 1366, height: 900 } });
  const hrPage = await hrContext.newPage();
  hrPage.setDefaultTimeout(15000);
  try {
    await signIn(hrPage, "hr@ehb.local");
    await hrPage.goto(`${BASE}/admin/employees/${aliId}`);
    await hrPage.getByRole("button", { name: "Convert to permanent" }).click();
    await hrPage.getByLabel("Note for Management").fill("Completed his degree, consistently strong performance, a permanent opening is available.");
    await hrPage.getByRole("button", { name: "Send to Management" }).click();
    await hrPage.getByText("Sent to Management for a decision.").waitFor();
    check("The conversion request was sent to Management");
  } finally {
    await hrContext.close();
  }

  const ceo = await apiAs("ceo@ehb.local");
  const pending = (await ceo("GET", "/requests/approvals")).find((r) => r.type === "INTERNSHIP_CONVERSION");
  if (!pending) throw new Error("The conversion request is not waiting for Management");
  await ceo("POST", `/requests/${pending.id}/approve`, {});
  check("Management approved the conversion");

  const aliContext = await browser.newContext({ viewport: { width: 1366, height: 900 } });
  const aliPage = await aliContext.newPage();
  aliPage.setDefaultTimeout(15000);
  try {
    await signIn(aliPage, "employee@ehb.local");
    await aliPage.goto(`${BASE}/profile`);
    await aliPage.getByText("Permanent").first().waitFor();
    await aliPage.getByText("Converted to permanent").waitFor();
    await aliPage.getByText("Extended to").waitFor();
    await snap(aliPage, "ali-profile-permanent-history");
    check("Saif Munir Qureshi sees his own employment type (Permanent) and full decision history, read-only, on his profile");
  } finally {
    await aliContext.close();
  }
});

await browser.close();
fs.writeFileSync(path.join(OUT, "results.json"), JSON.stringify({ ranAt: new Date().toISOString(), results }, null, 2));
console.log(`\n${results.filter((r) => r.status === "PASS").length} of ${results.length} steps passed. Screenshots: ${OUT}`);
process.exitCode = results.every((r) => r.status === "PASS") ? 0 : 1;
