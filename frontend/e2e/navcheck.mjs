// No-dead-links check: for an HR user, a Line Manager, an employee and Finance, clicks every top-bar tab,
// every item in every dropdown (including "More"), and every working link/card on the dashboard, asserting
// each one lands on a real page (a <main> heading, not a 404 or an error boundary). Run with `npm run e2e`.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const env = process.env;
const BASE = env.E2E_BASE_URL ?? "http://localhost:3000";
const PASSWORD = env.E2E_PASSWORD ?? "Password@123";
const OUT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../test-screenshots/navcheck");
fs.mkdirSync(OUT, { recursive: true });
for (const f of fs.readdirSync(OUT)) if (/\.(png|json)$/.test(f)) fs.rmSync(path.join(OUT, f));

const USERS = [
  { who: "hr", email: "hr@ehb.local" },
  { who: "line-manager", email: "manager@ehb.local" },
  { who: "employee", email: "employee@ehb.local" },
  { who: "finance", email: "finance@ehb.local" },
];

const results = [];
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
  for (const c of checks) console.log(`   - ${c}`);
}

/** A real page always has a heading in <main>; a thrown error or Next's 404 never does. Also rejects the
 * handful of telltale error/404 strings outright, in case a page ever renders a heading AND an error. */
async function assertPageOk(page, label) {
  const ok = await page.locator("main h1, main h2").first().waitFor({ timeout: 10000 }).then(() => true).catch(() => false);
  if (!ok) throw new Error(`${label}: no heading in <main> at ${page.url()} — looks broken`);
  const text = (await page.locator("body").innerText().catch(() => "")).slice(0, 4000);
  if (/application error|this page could not be found|cannot get \/|internal server error/i.test(text)) {
    throw new Error(`${label}: error page at ${page.url()} — "${text.slice(0, 140).replace(/\s+/g, " ")}"`);
  }
}

async function signIn(page, email) {
  await page.goto(`${BASE}/login`);
  await page.getByLabel("Work email").fill(email);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in securely" }).click();
  await page.waitForURL(/\/dashboard$/);
  await page.locator("main h1").first().waitFor();
}

/** A primary tab's own trigger is either a link (plain, or the label half of a link-with-dropdown) or a
 * button (a dropdown-only trigger like Reports) — exact-match so it never also catches its own
 * "<name> submenu" chevron button, which carries a different, longer accessible name. */
const primaryTab = (page, name) => {
  const nav = page.locator("header nav[aria-label='Primary']");
  return nav.getByRole("link", { name, exact: true }).or(nav.getByRole("button", { name, exact: true }));
};

const TAB_NAMES = ["Dashboard", "Attendance", "Leave", "Requests", "Payroll", "Employees", "Team", "HR forms", "Reports"];

const browser = await chromium.launch();

for (const { who, email } of USERS) {
  await step(who, `${who}: every top-bar tab, every dropdown item, "More", and the dashboard's own links/cards`, async (check) => {
    const context = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
    const page = await context.newPage();
    page.setDefaultTimeout(15000);
    await signIn(page, email);

    let visited = 0;
    const visitedHrefs = new Set();
    const goHome = () => page.goto(`${BASE}/dashboard`).then(() => page.locator("main h1").first().waitFor());

    /** Opens a dropdown (by clicking `trigger`), reads every item's href, closes it, then — for each href
     * not seen before — goes home, reopens the same dropdown and clicks that exact item. */
    async function walkDropdown(menuId, openTrigger, label) {
      await openTrigger();
      const menu = page.locator(`#${menuId}`);
      await menu.waitFor();
      const hrefs = await menu.locator("a").evaluateAll((as) => as.map((a) => a.getAttribute("href")));
      await page.keyboard.press("Escape");
      for (const href of hrefs) {
        if (!href || visitedHrefs.has(href)) continue;
        visitedHrefs.add(href);
        await goHome();
        await openTrigger();
        await page.locator(`#${menuId} a[href="${href}"]`).click();
        await assertPageOk(page, `${label} → ${href}`);
        visited++;
      }
    }

    // ---- 1. Primary tabs (plain links and dropdown triggers) ----
    const tabsSeen = [];
    for (const name of TAB_NAMES) {
      await goHome();
      const tab = primaryTab(page, name);
      if (!(await tab.count())) continue; // this role/width doesn't have this tab
      tabsSeen.push(name);

      const submenuBtn = page.getByRole("button", { name: `${name} submenu` });
      const menuId = `navmenu-${name}`;
      if (await submenuBtn.count()) {
        // A link tab with its own dropdown: the label navigates, the chevron opens the menu.
        await walkDropdown(menuId, () => submenuBtn.click(), name);
        const href = await tab.first().getAttribute("href");
        if (href && !visitedHrefs.has(href)) {
          visitedHrefs.add(href);
          await goHome();
          await tab.first().click();
          await assertPageOk(page, name);
          visited++;
        }
      } else if ((await tab.first().evaluate((el) => el.tagName)) === "A") {
        // A plain link tab with no dropdown at all (Dashboard, HR forms).
        const href = await tab.first().getAttribute("href");
        if (href && !visitedHrefs.has(href)) {
          visitedHrefs.add(href);
          await tab.first().click();
          await assertPageOk(page, name);
          visited++;
        }
      } else {
        // A dropdown-only trigger with no page of its own (Reports): the whole button opens the menu.
        await walkDropdown(menuId, () => tab.first().click(), name);
      }
    }
    check(`Primary tabs for ${who}: ${tabsSeen.join(", ")}`);

    // ---- 2. "More" panel: every link ----
    await walkDropdown("more-panel", () => page.getByRole("button", { name: "More", exact: true }).click(), "More");
    const moreCount = await (async () => {
      await goHome();
      await page.getByRole("button", { name: "More", exact: true }).click();
      await page.locator("#more-panel").waitFor();
      const n = await page.locator("#more-panel a").count();
      await page.keyboard.press("Escape");
      return n;
    })();
    check(`More panel for ${who} lists ${moreCount} pages`);

    // ---- 3. Dashboard's own cards and links ----
    await goHome();
    let cardsVisited = 0;
    const kpiLabels = ["Today's in-time", "My pending requests", "Waiting for your approval", "Active employees", "On leave today", "Late warnings this month"];
    for (const label of kpiLabels) {
      await goHome();
      const link = page.locator("main").getByText(label, { exact: false }).locator("xpath=ancestor::a[1]");
      if (!(await link.count())) continue;
      const href = await link.first().getAttribute("href");
      if (!href || visitedHrefs.has(href)) continue;
      visitedHrefs.add(href);
      await link.first().click();
      await assertPageOk(page, label);
      cardsVisited++;
    }
    for (const label of ["Next public holiday", "Upcoming team leave", "Annual Leave", "This month"]) {
      await goHome();
      const link = page.locator("main").getByText(label, { exact: false }).locator("xpath=ancestor::a[1]");
      if (!(await link.count())) continue;
      await link.first().click();
      await assertPageOk(page, label);
      cardsVisited++;
    }
    for (const label of ["All requests", "All approvals", "All pay slips", "Details"]) {
      await goHome();
      const link = page.getByRole("link", { name: label }).first();
      if (!(await link.count())) continue;
      await link.click();
      await assertPageOk(page, label);
      cardsVisited++;
    }
    check(`Dashboard cards/links for ${who}: ${cardsVisited} visited`);

    await context.close();
    check(`${who}: ${visited} distinct nav/dropdown pages reached with no dead link or error page`);
  });
}

await browser.close();
const failed = results.some((r) => r.status === "FAIL");
fs.writeFileSync(path.join(OUT, "results.json"), JSON.stringify(results, null, 2));
console.log(`\n${results.filter((r) => r.status === "PASS").length} of ${results.length} users passed. Details: ${OUT}`);
process.exit(failed ? 1 : 0);
