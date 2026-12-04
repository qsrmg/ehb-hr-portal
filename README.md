# EHB HR Self-Service Portal

Phase 1 of the portal described in `EHB_HR_Portal_Project_Overview11.pdf`: login and dashboard, employee profiles, attendance import, Attendance Update, leave, pay slips and tax statement, policies and HR documents. It also includes the shared approval engine and the Letter Request form.

| Part      | Stack                                              | Folder      | Port |
|-----------|----------------------------------------------------|-------------|------|
| Frontend  | Next.js 16 (App Router, TypeScript, Tailwind v4)   | `frontend/` | 3000 |
| Backend   | Node.js + Express 5 + TypeScript + Prisma 7        | `backend/`  | 5000 |
| Database  | PostgreSQL 18 (local, port 5433)                   | —           | —    |

## Setup

1. In `backend/.env`, set `DATABASE_URL` to your Postgres user and password (see `backend/.env.example`).
2. Backend:
   ```
   cd backend
   npm install
   npm run db:migrate      # creates the hr_ms database and tables
   npm run db:seed         # demo data (only runs on an empty database)
   npm run dev             # http://localhost:5000/api/health
   ```
3. Frontend (second terminal):
   ```
   cd frontend
   npm install
   npm run dev             # http://localhost:3000
   ```

`npm run db:reset` in `backend/` drops all data, re-applies migrations and re-seeds.

## Demo for HR

- **Demo data:** `npm run db:demo -- --yes` (in `backend/`, with the backend stopped) **wipes** the database in `backend/.env` and the `uploads` folder, then loads realistic fake data: 15 employees in 7 departments, a month of attendance, leave, an expense claim, a trip, assets, a resignation in progress, a performance cycle at goal setting and an open internal job. Logins: `<name>@ehb.demo` / `Password@123`.
- **[DEMO.md](DEMO.md):** the 20-minute demo script.
- **[DECISIONS.md](DECISIONS.md):** the printable checklist of settings HR and Finance must decide before go-live.

## Landing page and HR email

`/` is the public landing page; signed-in users go straight to `/dashboard`. *Sign in* and *Access HR Portal* open `/login`.

The HR contact address on the landing and sign-in pages comes from `NEXT_PUBLIC_HR_EMAIL` in `frontend/.env.local` (default `hr@ehb.local`; restart `npm run dev` in `frontend/` after changing it).

**Logo (EHB HRMS):** `frontend/public/brand/` holds the current set — `ehb-hrms-logo-lockup.png` (icon + wordmark, black "EHB", for light surfaces: page headers, the footer, the mobile drawer header), `ehb-hrms-logo-lockup-light.png` (the same lockup with white "EHB", for the dark navy top nav bar only), `ehb-hrms-logo-full.png` (the full logo with tagline, used only in the large brand area on the sign-in page), and `ehb-hrms-icon-512.png`/`ehb-hrms-icon-192.png` (the icon alone — the mobile top bar when space is tight, `src/app/icon.png`, `apple-icon.png` and `favicon.ico`). All are served through `next/image` at their real display size (sharp on retina, without shipping the full ~1900px file), via the shared `Logo` component (`frontend/src/components/brand.tsx`) — pass `iconOnly` for the icon-alone form, or `variant="light"` for the dark-surface lockup. If any of these ever goes missing, `Logo` falls back to a lettered "EHB" placeholder rather than a broken image.

**The 3D "hub" sphere** (`frontend/src/components/orbit/OrbitSceneContent.tsx`, used on both the sign-in page's illustration and the signed-in `/dashboard` page's header banner) renders `ehb-hrms-icon-512.png` onto its own blue gradient face (`#3b82f6` → `#1e40af`) — self-contained regardless of the surrounding page's background, so it never needed the light lockup variant above.

**Top navigation** (`frontend/src/components/AppShell.tsx`): a dark navy bar replaces the old sidebar entirely. Primary tabs (Dashboard, Attendance, Leave, Payroll, Requests, Employees/Team, HR forms, Reports) collapse progressively into "More" as the viewport narrows (`md`/`lg`/`xl`/`2xl`); "More" and the phone drawer always render the complete role-filtered page list, grouped exactly as the old sidebar was, so every page stays reachable at every width. **Reports** has no page of its own — there is no real "reports" module in the app — so it's a dropdown straight to the two analytics pages that do exist, Finance dashboard and Activity monitoring, and disappears entirely for a role that can open neither; it does not get invented. The bell opens a panel with the 5 most recent notifications (same `/notifications` API and mark-as-read as the full Notifications page). The search icon / Ctrl+K opens a command palette that only searches page names the signed-in user may open (`components/nav/CommandPalette.tsx`) — never employee, salary or request data. `e2e/navcheck.mjs` clicks every tab, every dropdown item and every dashboard link for HR, a Line Manager, an employee and Finance, and fails if any of them lands on a 404 or an error page.

## Demo accounts

Password for all accounts: `Password@123`

| Email                 | Name            | Roles                    | Use it to test |
|-----------------------|-----------------|--------------------------|----------------|
| `employee@ehb.local`  | Saif Munir Qureshi | Employee                 | Has late arrivals, a half day, an absence and a missed punch this month |
| `employee2@ehb.local` | Sara Javed      | Employee                 | Joined April 2026 (pro-rated leave); has approved Annual Leave |
| `manager@ehb.local`   | Hamza Malik     | Line Manager, HOD        | Approves Saif Munir Qureshi's and Sara's leave and attendance updates; Team page |
| `hr@ehb.local`        | Ayesha Siddiqui | HR, HOD                  | Employee records, imports, holidays, leave quotas, letters, settings, audit |
| `finance@ehb.local`   | Bilal Ahmed     | Finance, HOD             | Payroll upload |
| `admin@ehb.local`     | Usman Tariq     | Admin                    | Read-only employee list |
| `ceo@ehb.local`       | Imran Qureshi   | Management               | All requests, audit log, salary data |

## Test script

1. **Dashboard**: log in as Saif Munir Qureshi. You should see this month's On Time / Late / Half Day / Absent counts, leave balances, open requests and the latest pay slip.
2. **Attendance Update**: on *Attendance*, click **Fix** on the last day (missed punch). Enter a check-out time and submit. Log in as Hamza; it appears under *Approvals*. Approve it. Back as Saif Munir Qureshi, the day shows the corrected status, with the machine values struck through. The original record is kept.
3. **Leave**: as Saif Munir Qureshi, apply for Annual Leave over a range that includes a weekend. The form counts working days only and checks the balance and the 3-day notice period. Try Sick Leave for 3+ days without an attachment; it asks for a medical certificate. Hamza approves; the balance drops.
4. **Return and resubmit**: Hamza returns a request with a comment. Saif Munir Qureshi sees *Returned*, edits it and resubmits, and the chain restarts.
5. **Leave Without Pay**: needs Line Manager **and** HR approval (two-step chain).
6. **Letter Request**: Saif Munir Qureshi requests a Salary Certificate. Ayesha (HR) approves. Saif Munir Qureshi downloads the PDF letter.
7. **Attendance import**: as Ayesha, open *Attendance Import* and upload `backend/samples/attendance-daily.csv` or `attendance-punch-log.csv`. Machine ID 999 is reported as unmatched. Saif Munir Qureshi already has 3 late arrivals, so a late warning appears under *Late Warnings*.
8. **Payroll**: as Bilal, open *Payroll Upload* and upload `backend/samples/payroll-october-2026.csv` for October 2026. Employees get pay slips (PDF) and a July–June tax statement.
9. **Employee import**: as Ayesha, open *Employees* and import `backend/samples/employees-google-form.csv`. Codes such as EHB-2026-008 are generated, and the new employees must change the initial password `Welcome@123`.
10. **Privacy**: as Hamza, open Saif Munir Qureshi's profile from *Team*. Only work information is shown. As Ayesha, the CNIC, bank and family fields are visible, and the view is logged in *Audit Log*.
11. **Settings**: as Ayesha, change the late cutoff, Attendance Update limit or reminder interval under *Rules & Settings*.

## Emails

Every approval step sends an email to the employee and to the next approver: submitted, approved at a step, final approval, returned, rejected, resubmitted, and cancelled (the approver is told). While a request waits, the current approver gets a reminder every 3 hours, Monday to Friday 09:00–18:00 Pakistan time, skipping public holidays. The interval and office hours are HR settings. The same messages appear under the bell icon.

Emails go through a background job queue ([pg-boss](https://github.com/timgit/pg-boss)), which keeps its jobs in the same PostgreSQL database (schema `pgboss`). Failed emails are retried up to 5 times with increasing delays, and the reminder check runs every 10 minutes on a schedule.

**Seeing emails locally (Mailpit).** Nothing reaches real inboxes in development:

```
cd backend
npm run mailpit          # third terminal; keep it running
```

Open http://localhost:8025 to read every email the portal sends. Mailpit is in `tools/mailpit/` and listens on this computer only. To skip Mailpit, set `SMTP_HOST=` (empty) in `backend/.env` and emails are printed in the backend console instead. In production, put your real SMTP server in `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS` and `MAIL_FROM`.

## Tests

```
cd backend
npm test
```

The tests use a separate `hr_ms_test` database (created automatically), so your demo data is never touched. They cover:

- the emails at every approval step, and retries when the mail server fails;
- the 3-hour reminders: office hours, weekends, holidays and the interval;
- pro-rata entitlement and Annual Leave carry forward, including the automatic run on 1 January;
- recalculation of balances when HR changes a joining date or a quota;
- Leave & Attendance Policy: Permanent/Contractual/Intern quotas, the per-request maximum and Casual/Hajj Leave's overflow into Annual Leave, the probation gate, 24-hour sickness notification, Maternity and Paternity Leave (the ordinary date window, the Miscarriage/Stillbirth/Complication sub-cases, the lifetime-use cap), Hajj Leave's Line Manager + HOD chain, Religious Leave for Minorities, Iddat Leave, Overtime's two pay tiers, Annual Leave's two-phase allocation and lapsing, emergency ("Advance") leave during probation and notice, Sick Leave adjusted to Annual Leave without a certificate, and converting an unapproved absence to Annual Leave;
- resignation and exit clearance: notice periods, early release, the four clearances, the final settlement, letters, deactivation and handover;
- performance (BSC) — these backend tests: settings, templates, cycle eligibility, goals with and without the HOD step, confidentiality, self and manager review, calibration, appeal, the cycle overview. The browser test below (e2e) separately walks through one scorecard once end to end, including the live score calculation, calibration and an appeal, but not every branch above (e.g. it never exercises the separate-HOD approval step, only the HOD-is-also-Line-Manager case);
- hiring: who can raise requisitions, the three approval routes, Finance's budget confirmation, headcount, returned/rejected/withdrawn requisitions, posting windows, eligibility, confidentiality until shortlisting, external candidates, internal and external hires, the draft replacement;
- Loan / Salary Advance Policy: the salary and repayment-period limits, the probation gate, blocking a new request while an earlier one is outstanding, the approval chain and its two settings, the self-decision guard and Management stand-in, the equal-instalment schedule (including the policy's own worked example), partial approval, entering a missing salary basis, instalment recovery, early settlement, withdrawing the facility, the exit settlement pre-fill, and the Line-Manager-sees-status-only privacy rule with its audit entry.

### Browser tests (e2e)

```
cd frontend
npm run e2e
```

One command runs every browser test (design screenshots, a no-dead-links click-through of every top-nav tab/dropdown/dashboard link for HR, a Line Manager, an employee and Finance, Travel, My Inventory, Resignation & exit clearance, Performance, Hiring, Apply for leave, Probation confirmation, then the demo walk-through on the demo data). Before **each** test it drops, migrates and seeds a separate `hr_ms_e2e` database, so the tests never touch `hr_ms` and don't depend on each other or on earlier runs. It starts its own backend (port 5100), frontend (3100) and Mailpit (8125) and stops them at the end. You don't need to start anything, and your own dev servers on 3000/5000/8025 can stay running. Details are in [frontend/e2e/README.md](frontend/e2e/README.md).

## Resignation & exit clearance

- **Resignation** (My Requests → Resignation): Line Manager → HOD → HR. For an HOD's own resignation, Management takes the HOD step. The employee can withdraw it until HR's final approval; after that only HR can cancel the exit.
- **Notice period:** 60 days for confirmed staff, 7 days on probation (until the *On probation until* date on the employee record). Both are in *Rules & Settings*.
- **Early release:** if the proposed last day is before the notice ends, the Line Manager recommends (or not) and HR sets the last working day. Finance deducts the days not served unless HR waives them.
- **Exit clearance** opens on HR's approval, or when HR starts an exit for a termination, end of contract or other reason (*Exit Clearance → Start an exit*):
  - IT / Admin, the Line Manager and HR clear in parallel;
  - IT / Admin can only clear once My Inventory shows the employee as cleared and no asset incident is waiting for a decision;
  - Finance clears last, by recording the final settlement. It comes pre-filled with asset recoveries, unsettled travel advances, an outstanding loan/salary advance balance, approved claims not yet paid, notice days not served, and unused Annual Leave days (leave encashment can be switched off in *Rules & Settings*). Finance enters the amounts; the portal does not calculate salary.
- **Letters:** once all four have cleared, HR issues the experience and relieving letters. They are emailed as PDFs to the employee's personal email, and HR can download them.
- **Deactivation:** the login is switched off automatically at the end of the last working day (hourly job), even if clearance is not finished. HR then completes the exit. *Complete exit* is blocked until every card is cleared and the leaver's team, departments, pending approvals and clearance cards are reassigned (one click on the exit page). HR is warned about this when approving the resignation, including about an outstanding loan/salary advance.
- **Exit interview:** optional, filled in by the employee (or recorded by HR) and visible to HR only.

## Loan / salary advance

- **Apply** (More requests → Loan / salary advance): amount and preferred repayment period (2 to 4 months, a setting), up to 50% of monthly salary (a setting, from the employee record). Blocked while probation is not yet confirmed, or an earlier loan/advance still has an outstanding balance.
- **Approval chain:** Line Manager, then Finance as the final approver. *Rules & Settings* can add an HR step before Finance, and can limit the Line Manager step to an employee's first request only. The usual self-decision guard and Management stand-in apply — Finance can never approve their own loan/advance.
- **Attendance is not an automatic check:** the approver sees the employee's current-month attendance summary for context instead.
- **Decision:** Finance can approve the amount and repayment period as requested, or a lower amount or different period (partial approval). If the employee has no salary on file, Finance enters it at this step so the 50% limit can be checked.
- **Repayment:** equal monthly instalments, rounded to the nearest PKR (the last one takes the remainder). Finance records each instalment as recovered (*Loans* page or the request itself) — no payroll calculation, the portal never computes salary. The employee can ask for early settlement at any time; Finance records the amount and closes it.
- **Privacy:** amounts are visible to the employee, Finance, HR and Management. The Line Manager sees only that a request exists and its status, never the amount. HR's view of another employee's amounts is recorded in the audit log.
- **Misrepresentation or misuse:** Finance or HR can withdraw the facility with a note; the amount already owed stays recoverable.
- **On exit:** an outstanding balance is pre-filled into the final settlement, the same pattern as an unsettled travel advance.

## Increment and promotion

- **Raise** (employee record, or *Team* → an employee): the employee's Line Manager, their Head of Department or HR raises an *Increment* or a *Promotion* with a justification. A promotion proposes a designation from the Designations list and, optionally, a grade. Nobody can raise one for themselves, and only one request of each kind can be open for an employee at a time.
- **Approval chain:** HR, then Management. HR enters the increment amount (PKR per month) and the effective date at its step; an HR raiser enters them when raising.
- **Two months' service:** less than two months' continuous service (a setting) shows a warning to HR and Management. It never blocks the request.
- **Decision only:** approval records the decision with the salary, designation and grade on file at the time. It does not change the employee record; HR updates that by hand.
- **Privacy:** HR, Management, the raiser, the Line Manager and the HOD see the request and the amount. The employee sees the outcome only (approved or not approved), on *My profile*, and gets a notification without the amount. Finance and Admin do not see it.

## Dashboard widgets

Below the greeting and KPI cards, every widget shows only real data, and says so plainly when there is none (for example "No data since 6 Nov 2026" when attendance has not been imported since then).

- **Attendance analytics** (everyone, own data): This month, Last month, This year, or any month from the picker. A status donut with counts and percentages, and the **attendance rate** = (on time + late + half day) ÷ (those + absent); leave and travel are shown but not counted in the rate. **Check-in, last 7 working days**: the user's own days, grey "No data" where nothing is imported. No company-wide trend.
- **Upcoming** (everyone): the next public holiday and the user's own next approved training, each with days left; upcoming team leave for Line Managers, HR and Management. "View all" (the holiday calendar) for HR only. There is no announcements module, so no HR notices.
- **Leave balance** (everyone, own): donut (Annual Leave in the centre) and every leave type that applies to the user; "Details" opens Leave.
- **My requests** (everyone, own): request, type, date submitted and status (Pending, In progress once a step is approved, Approved, and so on); each row opens the request; "View all" opens My requests.
- **My calendar** (everyone, own): today, public holidays, own leave (approved solid, pending dashed). A leave day opens Leave, a holiday opens the holiday calendar (HR only; not a link for others), any other day opens Attendance for that month.
- **Recent activity**: the user's own notifications. HR also sees organisation events (employee added or imported, pay slips uploaded for a month, policy uploaded) as fixed labels with no amounts; the API sends these to HR only. "View all" opens Notifications; HR also gets the Audit log.
- **Payroll summary** (Finance, HR, Management; hidden for everyone else): month selector (opens on the latest uploaded month if this month has none), Employees / Processed / Pending. The PKR total is shown to Finance and Management only; HR sees counts. "Upload pay slips" (Finance) and "Payroll by month" (Finance, HR, Management), which opens that month on the Finance dashboard.
- **Employee snapshot** (HR only): Total, Active, On leave today, Inactive; each tile opens the Employees list filtered the same way (`?status=` and `?onLeave=today`).
- Waiting for your approval, Pay slips, Loan and Exit sit in a row below. "On leave today" counts people, not leave requests.

## Expense claims

- **No receipt:** a line without a receipt shows its written explanation in amber, and the claim carries a notice for the Line Manager and Finance to check it before approving (Expense Policy §6).
- **Approval chain:** Line Manager, then HR, then Finance. Claims above *Expense: Management also approves above* (off by default) add a Management step before Finance. A Head of Department's own claim, or a claim from someone with no Line Manager, goes Management → HR → Finance. The Head of Department is not a step.
- **Nobody approves twice or their own claim:** the HR step is never the claimant or anyone named on an earlier step (e.g. a Line Manager who also holds HR), and Finance is never the claimant or anyone who approved earlier. If no HR user can take the step (for example HR's own claim with no other HR user), it is left out and the claim goes straight on, as with any other step that has nobody to send it to. Steps are taken in order; nobody can act on a later step early.
- **Notifications:** each approver is asked in turn; the employee is told after every step who has it next, and on final approval. Finance is then told the claim is ready to pay. A rejection (with a reason) ends the claim and the employee is told; a return sends it back for changes, and resubmitting restarts the chain.
- **Paying:** Finance marks an approved claim as paid with the date, method and reference, only on the payout days of the month (*Expense: days of the month reimbursement is paid out*, 15 and 30 by default; travel settlements are not restricted). The employee's own *My requests* list then shows **Paid**.
- **Claim number:** `EHB/FIN/CLM/{year submitted}/{request number}`, e.g. `EHB/FIN/CLM/2026/0042`, shown in Finance's *Expense claims* list (with the date, description and expense types) and on the claim itself. It is built from the request number, so it is always unique but not consecutive.
- **Claims submitted before the Head of Department step was removed** are moved over when the backend starts: a waiting or current Head of Department step becomes the HR step in the same place (HR is asked to act), or, if no HR user can take it, is removed and the claim moves on to the next step. This is idempotent and recorded in the audit log.

## Finance dashboard

Top nav: *Reports → Finance dashboard* (Finance, HR and Management). One page covering outstanding loans, expense claims to pay, unsettled travel advances, requests waiting on Finance, exit clearance and payroll.

- **Payroll section**, built only from data the portal already holds — it never calculates salary:
  - **This month:** uploaded or not, upload date, who uploaded it, how many employees' slips were created, and how many rows were skipped (unmatched).
  - **Pay slips:** how many are published for the month versus how many active, already-joined employees still have none (names only — no amounts).
  - **Recent corrections:** HR's pay slip edits in the last 30 days — employee, month, date and who corrected it, never the amount or the reason (the same privacy rule as the pay slip correction notification itself).
  - **Upload history:** the last 6 months, each as uploaded/not uploaded with its employee count, linking to *Payroll upload*.
  - **Total payroll this month:** the gross and net totals, summed directly from the stored pay slip columns — shown to Finance and Management only; HR does not receive this figure from the API at all (an explicit exception to Finance/HR/Management otherwise sharing this dashboard equally).
- **Payroll by month** (`/api/finance/payroll?year=&month=`, any uploaded month, this month by default): employees paid (pay slips issued) against active, already-joined employees with no pay slip, and the same per department. Finance and Management also see the gross, deductions and net totals, overall and per department, and each such view is recorded in the audit log; HR sees the counts and department headcount only, never a money figure. Pay slips have no draft state — they are published the moment Finance uploads them — so "issued" is what was published. A department is the employee's current one (pay slips do not store a department).
- An employee or Line Manager gets a 403 from `/api/finance/dashboard` and `/api/finance/payroll`, and sees no "Finance dashboard" link in the top nav at all.

## Performance (BSC)

Balanced Scorecard cycles (top nav: *Performance*, in *More*). HR sets each cycle's own dates; six-monthly is the expected cadence, but nothing in the system enforces it.

- **Cycles:** HR starts a cycle. Everyone active at the start is included, plus people who join in its first 3 months (a setting); later joiners wait for the next cycle. HR can add or remove someone by hand.
- **Goals:**
  - HR keeps a KPI template per department, and new scorecards start from it.
  - The Line Manager adjusts the KPIs: the four BSC perspectives, at most 10 KPIs, each at least 5%, 100% in total. A minimum weight per perspective is a setting (default 0).
  - The employee acknowledges the goals or asks for changes, then the HOD approves them. If the Line Manager is also the HOD, there is no duplicate step and the goals are agreed on acknowledgement.
- **Check-in:** at 3 months; comments only, no score.
- **Review:**
  - When the review opens, the employee submits a self-review and the Line Manager rates each KPI (1–5).
  - Sign-off then runs Line Manager → HOD → HR through the approval engine, so it appears in *Approvals* with the usual emails and reminders.
  - HR can change a rating during calibration, with a required reason; the original rating stays visible in the rating history.
  - The overall result is the weighted average. The scale names and the bands (4.5 / 3.5 / 2.5 / 1.5) are in *Rules & settings*.
- **Result:** the employee acknowledges it (a comment is kept on record) or appeals once to HR; HR's decision is final. The scorecard downloads as a PDF.
- **Confidentiality:** ratings are visible only to the employee, their Line Manager, the HOD, HR and Management. Finance and Admin cannot open scorecards.
- **Attendance:** the attendance and leave summary is shown for reference only and is not scored. There is no link to salary.

## Manpower Requisition and internal jobs

Top nav: *Jobs and hiring*, in *More*.

- **Requisitions:** Line Managers and HODs raise them for their own department, and HR for any department. A requisition is a **new position** or a **replacement**: for someone whose resignation or exit is approved, or for an employee who moved internally.
- **Approval routes** (the usual duplicate-step skipping and Management stand-in apply):
  - New position, or over the approved headcount: Line Manager → HOD → Finance → Management → HR.
  - Replacement at the same grade, within headcount: Line Manager → HOD → HR.
  - Replacement at a different grade: Line Manager → HOD → Finance → HR.
- **Budget:** the requester's salary range is only a suggestion; Line Managers don't see confirmed salaries. Finance must enter the confirmed salary range at its step. HR maintains the approved headcount per department (*Headcount* tab). Going over it isn't blocked, but adds Finance and Management.
- **Posting:** HR posts an approved position as internal only, external only, or both. For both, it is internal only for the first 7 days (a setting).
- **Who can apply:** active employees who are not on probation, with at least 12 months in their current role (a setting). A minimum last performance rating is also a setting, off by default.
- **Confidentiality:** applications are confidential. The applicant's current manager is told only at shortlisting, and the applicant is told this when applying.
- **Tracking:** HR moves applicants through Applied → Shortlisted → Interview → Offer → Hired or Not selected. The hiring manager sees shortlisted candidates and adds interview feedback. Candidates who are not selected get a polite email and a status update in the portal. HR adds external candidates by hand.
- **Hiring:**
  - **Internal hire:** the employee moves (department, manager, designation, grade; "in current role since" starts again), and their former manager gets a draft replacement requisition. It is not submitted.
  - **External hire:** *Create employee* opens Add employee, pre-filled from the requisition.
  - The position closes when every place is filled, and the remaining applicants are told. HR can also close it with a reason.
- **Employee record:** two new HR fields, *Grade* and *In current role since*.

## Employment of Relatives (Code of Conduct §19)

Top nav: *Employees → Relatives* (HR and Management; also in *More*, under HR Admin); the declaration itself lives on *My profile* and on an employee's record in *Employees*.

- **Declaring a relative:** an employee declares a relative — name, relationship (parent, grandparent, in-law, spouse or domestic partner, cousin, child, grandchild, sibling, uncle or aunt, niece or nephew, stepparent, stepchild, adopted child, or other), the relative's own employee record if they work at EHB, department, and notes. An employee can add or edit their own declarations; HR can add or edit any. A declaration is shown once — from either side — regardless of who it is viewed from.
- **The profile prompt:** an employee who has neither declared a relative nor confirmed they have none sees a prompt on their profile (nothing is blocked — login, leave, attendance and everything else works as normal). HR can instead mark the declaration "collected" on the employee record (it was gathered by some other means at joining), which clears the prompt without the employee confirming anything themselves.
- **Automatic conflict detection**, whenever a declared relative is also a registered employee:
  - **Reporting-line conflict (§19a):** one is the other's Line Manager or Head of Department, directly or anywhere up the management chain.
  - **Same-department conflict (§19c):** a relative joined the same department after the other was already there (two people who joined on the same day, or with no department, are not flagged).
- **Resolving a conflict:** the *Relatives* page shows every conflict with a status (Open, Resolved by transfer, Accepted exception). The relevant Head of Department and Head HR each confirm the resolution independently — one proposes an outcome (transfer, naming who moves, or an accepted exception with a written reason), the other confirms it; both must agree before it is recorded. The portal never moves anyone — HR carries out an agreed transfer in the normal way. Every resolution carries a fixed statement that the decision was made without regard to gender, job level or designation.
- **Privacy:** a declaration and its conflict detail are visible to the declaring employee, HR, Management, and the relevant Head of Department. A Line Manager who is not the Head of Department sees only that a conflict exists on their team, never who is involved or why, unless they are one of the two people themselves. HR opening another employee's declarations is recorded in the audit log.
- **Hiring (§19b):** on a requisition, a candidate who is a declared relative of an existing employee is flagged to HR and the hiring manager. If the candidate is linked to that employee's record (an internal applicant, or an external one HR has matched), that employee cannot submit interview feedback on them — a hard block. A name-only match (an external candidate not linked to any employee) is shown as a warning only, never a block, since names can coincide. The hiring module has no separate "panel" to remove someone from; this is enforced at the one action that exists. A candidate can also be marked *Referred by* a named employee — separate from being a declared relative.
- **Settings:** `relatives.reminderEnabled` (off by default) sends a daily reminder to anyone who has not yet declared a relative or confirmed they have none.
- **Not built:** the general Conflict of Interest declaration (Code of Conduct §8/§13) — see `DECISIONS.md`.

## Employment Eligibility Policy — qualification records (slice 1)

From the approved Employment Eligibility Policy (effective 5 October 2026).

- **On a requisition/posted job:** HR states a *Minimum qualification* (Not specified / Bachelor's degree / Professional certification / Other, with an optional free-text detail), shown on the requisition and on the posted job for applicants (§3).
- **Employee qualification records:** HR adds, edits and verifies an employee's qualification claims from their employee record; an employee may also add their own degrees from *My profile* (see "My profile: photo and documents" below) — degree/level, subject, institution, completion year, grade/CGPA, evidence type (degree certificate, provisional certificate, transcript, completion certificate, institution verification, professional certification or other, per §5), an optional evidence file (PDF/JPG/PNG) and a note. An employee may have several records (e.g. a Bachelor's and a later professional certification).
- **Completed vs verified:** "completed" means the qualification has actually finished — enrolled or in progress is never completed (§4). A record counts as **verified** only once it is marked completed *and* HR has verified it; a self-entered record always starts Unverified and only HR can verify it, so it can never satisfy the eligibility gate below by itself.
- **Self-entry rules:** the employee can edit or delete only the records they themselves added (never one HR entered for them), and can never set "verified" themselves. Editing their own already-verified record clears the verification, since what HR verified no longer matches the new content; HR's own edit to a record it verified does not.
- **Boundary — HR and the employee only:** only HR and the employee themselves (read-only unless it is their own entry: Verified / Pending verification / No qualification on record, on *My profile*, with their own evidence downloadable) can see a qualification record or its evidence file. Line Manager, HOD, Finance, Admin and Management get a plain 403, with no exception — including on the evidence download.
- **Audit:** every create/update/delete is logged with before/after values. Opening another employee's qualification records as HR, and downloading an evidence file (by anyone), are both logged as `VIEW_SENSITIVE`.
- See the next two sections for where this data is actually read (the gate already only ever counts completed + verified records, so opening self-entry needed no change there).

## Employment Eligibility Policy — qualification gate, Management exception and internship lifecycle (slices 2–3)

Builds on the qualification records above. §10's internal-application gate (slice 2) is a setting, off by default; §7–9's internship extension and conversion (slice 3) are not gated by that setting — the policy states them as mandatory outright.

- **§10, internal-application gate (slice 2):** behind `hiring.qualificationCheckEnabled` (off by default). When on, applying to an internal job that states a *Minimum qualification* (Bachelor's degree or Professional certification; Not specified and Other are never auto-blocked) is refused, server-side, unless the employee holds a matching verified qualification record. `hiring.higherDegreeSatisfiesBachelors` (off by default) lets a Higher degree also satisfy a stated Bachelor's requirement. The refusal message states only that the requirement is unmet, never which records the employee does or doesn't have.
- **§12, Management exception (slice 2):** HR raises a one-off exception for a named employee and a specific posting (*Qualification exception*, from the requisition's page); a single Management step decides it through the approval engine. Management decides from HR's note alone — they never see the qualification documents themselves. A granted exception clears only that one (employee, posting) pair, no precedent for anyone else. The subject employee can never decide their own exception, even holding Management.
- **§7–9, internship record (slice 3):** `Employee.employmentType` (Permanent / Contract / Intern, defaulting Permanent) is carried from the hiring Requisition's own employment type at hire — both an external hire (*Add employee*) and an internal move. HR also has a direct way to mark an *existing* employee an intern, with an end date (`internshipEndDate`, empty = not applicable), from their employee record's Job card — audited like any other employee-record change.
- **§9, internship extension (slice 3):** HR raises it from the intern's employee record, with a new end date and a reason; a single Management step decides it through the approval engine, same pattern as the qualification exception. Approval updates the end date and is recorded as history. An extension creates no entitlement to anything further (§9).
- **§8, conversion to permanent (slice 3):** HR raises it the same way, with a note. Performance, KPIs, attendance, communication/teamwork and position availability are **not** software gates — HR writes them in the note and Management judges, the same way they judge a qualification exception's reason. The one thing that **is** enforced, server-side, before the request can even be raised: if the intern's position (the requisition they were hired through) states a minimum qualification, they must hold a verified matching record, or a granted exception for that same position — otherwise the request is refused with a message echoing §8's mandatory degree-completion wording. This check is never gated by `hiring.qualificationCheckEnabled` — §8 states it outright, not as an optional check. An intern with no linked hire requisition (e.g. marked an intern by hand for an older record) has no known requirement to check, so nothing is blocked.
- **Self-decision guard:** for the qualification exception, the extension and the conversion alike, the subject employee can never approve or reject the request about themselves, even holding Management — the same narrow check, applied to these three request types only; every other request type keeps the approval engine's ordinary self-approval rule.
- **Visibility:** employment type, internship end date and the intern's decision history are visible wherever probation status is today — the employee themselves, their Line Manager, HR and Management; never Finance or Admin. Qualification records themselves stay HR and the employee only (slice 1's boundary, unchanged). The extension/conversion request itself is visible to HR, Management, the subject employee and their Line Manager only — not the HR colleague's own manager, which the approval engine's generic visibility rule would otherwise grant (the same correction already applied to the qualification exception).
- **Audit and notifications:** `EXTEND_INTERNSHIP` and `CONVERT_TO_PERMANENT` are audited against the employee, with before/after values. The employee and their Line Manager are told once Management decides — never the reason, note or any qualification detail. (A rejection is not notified to either, the same as a qualification exception's rejection.)

## My profile: photo and documents

Additive to *My profile* (top nav: *My profile*, in *More* or the user menu) and the employee's admin
record, built only from data the portal already captures — no new approval chain, no payroll or salary link.

- **Profile photo:** the employee uploads or replaces their own photo from *My profile*; HR can also set or
  replace it from the employee's admin record. JPG, PNG or WebP, up to 2 MB, checked server-side by both
  file extension and declared content type, never just the filename. Shown as the avatar in the top nav
  bar's user menu and at the top of *My profile* and the admin record, with an initials circle as the
  fallback while there is none. Served to any authenticated user (not role-restricted the way qualification records
  or documents are — a photo is visible across the org the same way a name already is), but never to a
  signed-out request. Every upload or replacement is audited against the employee.
- **My documents:** a card on *My profile* where the employee uploads their own CV, CNIC copy, degree
  certificates, experience letters or other files — title, category, PDF/JPG/PNG up to 5 MB — and can
  download or delete them. A document can only be deleted while HR has not yet verified it; once verified,
  HR un-verifies it first if it ever needs removing. HR sees the identical list on the employee's admin
  record and can mark a document verified (or undo that); HR has no separate upload path of its own — only
  the employee uploads their own. **Boundary — HR and the employee only**, the same as qualification
  records: Line Manager, HOD, Finance, Admin and Management all get a plain 403, including on the file
  download. Files are stored under `UPLOAD_DIR/employee-documents` with random, non-guessable names, never
  in a public path. Every HR list view or download is logged `VIEW_SENSITIVE`; the employee's own read is
  not.

## Designations

HR keeps a list of designations (job titles) under *Employees → Designations*. HR only; Admin and other roles cannot see or change it.

- **Employees keep their designation as text**, so every page, letter and pay slip that shows it is unchanged. The list is what HR's forms offer and what the server checks.
- **Add employee and the employee record** offer a dropdown of active designations. A value that is not on the list is refused with a message saying so. An employee's existing designation can be saved unchanged even if it is no longer on the list.
- **Rename** updates every employee who holds the designation in the same step. **Deactivate** stops offering it; employees who hold it keep it. A designation someone holds cannot be deleted.
- **Excel import:** a row whose designation is not on the list (or is inactive) is skipped and reported, with the designation named; nothing is added to the list.
- **Hiring:** when someone is hired or moved into a requisition whose position title is not on the list yet, the title is added automatically.
- **Audit:** every addition (including automatic ones from hiring), rename, deactivation and deletion is in the audit log.
- **Existing data:** the migration adds every designation already in use, merging spellings that differ only in case or spaces.

## Line Manager and the reporting line

HR changes an employee's department, Line Manager, designation and grade on the **Employment** card of their record (HR only), with its own Save. Beside it, a **Reporting line** panel shows everyone above the employee up to the CEO, and their direct reports.

- **Rules**, on every path that sets a manager (Employment card, the general employee edit, Add employee, the Excel import, a hiring internal move): nobody is their own Line Manager; the Line Manager must be active; no loops (the new manager may not report to the employee, directly or through others); the CEO has no Line Manager. HR chooses the CEO under *Settings → Organisation*; until then that rule does not apply.
- **Searchable picker:** type a name, code or designation. People in the employee's own team are shown but cannot be chosen, with the reason.
- **Confirmation:** a department, Line Manager or grade change shows what will happen before it is saved.
- **Pending approvals:** by default, the employee's pending and waiting *Line Manager* approval steps, and an open exit clearance *Line Manager* card, move to the new manager. HR can untick this. HOD steps, role steps (HR, Finance…), requests the new manager has already approved a step of (or has another step on), and manpower requisitions stay where they are; the confirmation lists each with the reason.
- **Roles:** the new manager gets the Line Manager role if they lack it. No role is ever removed automatically.
- **Notifications** (in-app and email, no request details): for a Line Manager change, the employee, the new and the old manager; for a department change, the employee and their Line Manager. A grade change is recorded in the audit log only.
- **Audit:** a dedicated "Line Manager changed" entry (from, to, approvals moved and kept, clearance card, role granted), plus the usual record update.
- **Import:** a manager link that breaks a rule is reported (the employee is still created) and can be set on the Employment card.

## Probation confirmation

An employee no longer becomes confirmed automatically once their probation end date passes.

- **Confirmation due:** shown on the employee's record (and counted on the Employees list) once the date arrives and HR has not yet decided. A daily job tells the employee's Line Manager once per due cycle (HR, if there is no Line Manager).
- **The Line Manager** can leave an optional note for HR from *Team → [member]*, before HR decides. Not an approval step; HR has the final say.
- **HR** opens the employee's record and either *Confirms employment* (the probation date clears, matching "empty = confirmed") or *Extends probation* (a new date and a reason, required). Extending restarts the due cycle for the new date.
- **Emails:** the employee and their Line Manager are told when HR confirms or extends.
- **Confidentiality:** the Line Manager's notes and the confirm/extend history are visible to HR, Management and that employee's own Line Manager only. The employee sees their own status (confirmed / on probation, with the date) on their profile, read-only.
- No new setting: probation length is still set per employee (*On probation until*, already a field); "due" is worked out from that date, not a separate number.

## Training request

Top nav: *Requests → More requests → Request training*.

- **Fields:** programme title, provider, type (course, workshop, conference, certification, other), start and end date, online or on-site (location required on-site), estimated cost in PKR, business justification and an optional quotation attachment.
- **Chain:** Line Manager → Head of Department → Finance, with the same duplicate-step skipping and Management stand-in as other requests (a Line Manager who is also the HOD is asked once; a HOD's own request, or someone with no manager, goes to Management then Finance). The project overview's roles table only says Finance approves training, so this chain is proposed; see [DECISIONS.md](DECISIONS.md) for HR and Finance to confirm it.
- **Cost threshold:** a setting (*Rules & settings*, off by default) adds a Management step above an estimated cost, the same rule as Expense Claim and Travel.

## Assets

Top nav: *Assets* (Admin, HR, Finance, Management, in *More*) and *My Inventory* (everyone, also in *More*). Aligned with the Employee Assets Management Policy (effective 5 October 2026) and, for one clause, the Cyber Security Incident Response Policy (v1.0, effective 5 October 2026).

- **Register and categories:** Admin maintains the register and 17 categories (laptop, desktop, monitor, mobile phone, tablet, SIM, access card, storage device, keys & security devices, printer & scanner, networking equipment, software licence, accessories, vehicle, furniture, other, and access & accounts). Each category says whether it must be returned on exit, whether it can hold company data, and which role must authorise a transfer of it (empty = Admin).
- **Issue, confirm, transfer, return:** issuing and returning are Admin-only; a transfer needs a written authorisation note and the receiving employee's own confirmation (electronic; this doubles as their signature). Accessories issued with an item (charger, bag…) are listed on issue and checked off at return; anything still missing is shown on the return screen.
- **Asset Handover / Acknowledgement Form:** a PDF generated for any issued item (*My Inventory* or the asset's *History*), listing the employee, tag, serial, condition, accessories and the policy's responsibility wording. It never shows the cost.
- **Damage, theft and loss:** the employee reports it from *My Inventory*; the Line Manager and Admin are told at once. HR records a **finding** (negligence, misuse, unauthorised use, procedure violation, or wear and tear) together with any recovery amount; wear and tear is closed with no recovery, by policy. A recovery above a setting (*Rules & settings*, off by default) also needs Management's approval before it is final. Management can write off any recorded damage or loss instead. A file (e.g. a police report) can be attached to the report; it is visible to the employee it concerns, Admin, HR and Management, never Finance or the Line Manager, who sees only that a report exists.
- **Cyber Security Incident Response Policy:** when the reported item's category can hold company data, the role in a setting (*Rules & settings*, off by default) is also notified, in one line that never includes the employee's own description. The portal only sends this notification; the cyber security incident itself is handled outside the portal.
- **Disposal and replacement:** retiring an item records a disposal reason (disposed, sold, replaced, written off) and the date; "replaced" records the new asset's tag.
- **Asset verification round:** Admin can open a round (everyone, one department, or one category) with a due date; each holder confirms their items from *My Inventory*, or flags a discrepancy. Admin sees confirmed, unconfirmed and flagged items. It is advisory only and never blocks login or anything else. A setting (off by default) reminds Admin when a round is overdue.
- **Exit clearance:** unreturned items and accounts block IT/Admin's clearance card (*Resignation & exit clearance*), as before. Management can now authorise in writing that an employee keeps an item past their exit; a retained item no longer blocks clearance, and is shown separately from "outstanding".
- **Privacy:** the purchase cost is visible only to Admin, Finance and Management (HR sees it only on the specific recovery decision, which is audited). Recovery amounts are visible to Admin, HR, Finance, Management and the employee themselves; a Line Manager sees that a report or a clearance item exists, never the amount.
- **Policy acknowledgement:** HR publishes the Employee Assets Management Policy and the Cyber Security Incident Response Policy as documents under *Policies*, the same acknowledgement mechanism as the Dress Code Policy below.

## Policies: "Applies to" and the Policy link

Connects an uploaded policy to the pages that already enforce its rules, so a page can point at the right
file without depending on whatever title HR happened to give it.

- **"Applies to" topic:** HR picks a topic (Leave & Attendance, Expense & Travel, Loan, Resignation & Exit, Assets, Performance, Promotion & Increment, Hiring Eligibility, Internship, Code of Conduct, Cybersecurity, Email & Communication, Dress Code, Anti-Harassment, Other) when uploading a policy under *Policies*, or afterwards from the same page — an inline dropdown next to each policy, visible to HR only. An older policy with no topic yet stays exactly as it is; HR tags it whenever convenient. Setting or changing the topic is the only thing this adds to the upload/edit flow — title, description and acknowledgement work exactly as before.
- **The Policy link:** a small reusable "ⓘ Policy" link, shown on the pages whose rules it backs — Leave, Attendance, the leave/attendance-update/overtime request forms, Expense claims, Travel, the expense/travel claim forms, Loan requests and the Loans admin page, Resignation & exit clearance, My inventory and the asset request form, Performance, Jobs & hiring (including a job's own stated minimum qualification), the Qualification card, the Internship card, the Relatives card (Code of Conduct §19), and My profile's dress code notes. It opens the file the same way *Download* does elsewhere, and its tooltip shows the policy's title and upload date. Where a page already states a rule as text (the expense payout dates, the loan limits), the link sits next to that text; the text itself is never rewritten.
- **No broken links:** the link reads the latest uploaded policy for that topic; if HR has not tagged (or not yet uploaded) one, the link is simply not shown — never a dead link, never a "no policy" message cluttering the page.
- **Read access:** the policy list, and the per-topic lookup the link uses, stay open to every employee, same as *Policies* itself. Only HR can set or change a topic; this adds no new write access for anyone else.

## Dress Code Policy

Light-touch, behavioural: no scoring and nothing automatic. From the Employee Dress Code Policy (Version 1.0, October 2026).

- **Publish and acknowledge:** HR uploads the policy PDF under *Policies* and may tick *Require every employee to acknowledge they have read this*. Employees see whether they have acknowledged it and can do so with one click, timestamped; no login is blocked either way. HR sees who still has not, from the document's *Who has not acknowledged?* link.
- **Department dress code notes:** an optional plain-text field per department (no attachments), for department-specific guidance or a department head's seasonal exception. Edited by HR or that department's own Head of Department from *Departments*; shown to that department's own employees on their profile.
- **Religious accommodation request:** *More requests → Religious accommodation*. Goes to HR only — there is no Line Manager step, and the Line Manager, Management, Finance and Admin cannot open it. Only the employee and HR can; HR viewing it is recorded as a `VIEW_SENSITIVE` audit entry, the same as a payslip or medical document. The request text is the accommodation needed; the religion itself is never asked for or stored. HR records its decision by approving or returning the request, as with any other request type.
- **Violations are not built here:** correcting dress on the day, and any verbal counselling or written warning, stay a manual conversation between the manager and the employee. See [DECISIONS.md](DECISIONS.md) for what a future general warnings-and-counselling record would need.
- Grooming, tattoos, hair and clothing style are not encoded in the portal; the policy is only published, acknowledged and quietly accommodated.

## Leave & Attendance Policy (effective 5 October 2026)

- **Quotas:** Annual 10 / Casual 5 / Sick 5 for Permanent employees; Casual is 3 for Contractual employees. Interns follow the Contractual figure by default (`leave.internFollowsContractual`, HR-editable). Existing balances and past leave are untouched — only balances created from now on use these figures.
- **Per-request maximum:** Annual 5, Casual 3, Sick 3, Maternity 90, Paternity 5, Hajj 20 days in one request (`LeaveType.maxPerRequest`, HR-editable per type). A Casual Leave or Hajj Leave request over its maximum draws the extra days from Annual Leave instead of being refused.
- **Two phases a year:** Annual Leave only, allocated and lapsing twice a year (January-June, July-December) from `leave.phaseLogicEffectiveFrom` (1 January 2027 by default) — unused days in one phase are not carried into the next, and a single request cannot cross the boundary.
- **Probation and notice period:** an employee cannot take ordinary leave until probation is confirmed, or at all during an open resignation notice period — unless ticked as an emergency on the leave form, which routes it to the Line Manager then the Head of Department and may take the balance negative ("Advance Leave"); during notice, it is also listed in Finance's exit settlement draft.
- **24-hour sickness notification:** *Leave → Notify sickness today* tells the Line Manager at once, separately from the Sick Leave request itself.
- **Sick Leave without a certificate** beyond the 2-day threshold is adjusted to Annual Leave instead of being refused, and HR/Finance are notified to deduct the days from salary once approved (no amount is calculated).
- **Unapproved absence:** HR can convert an Absent day to Annual Leave (*Team → a team member's month → Convert to Annual Leave*) and Finance is notified to deduct it from salary — not automatic, since the policy doesn't say how "without prior approval" should be detected.
- **Maternity Leave (90 days):** an ordinary request must fall within 30 days before and 60 days after the expected delivery date. Miscarriage (1 week), Stillbirth (4 weeks) and a medical complication (+20 days, certificate required) are separate paid allowances outside the normal 90-day balance, each an HR-editable number of days.
- **Paternity Leave (5 days):** must be taken within `leave.paternityWindowDays` (10 by default) of the birth.
- **Maternity/Paternity lifetime use:** each may be used up to `leave.maternityPaternityMaxUses` (3) times during service, counted separately.
- **Hajj Leave:** paid, up to 20 days, approved by the Line Manager and Head of Department; the rest of an over-20-day request draws from Annual Leave.
- **Religious Leave for Minorities:** paid, no fixed quota — HR approves the day count for each request.
- **Iddat Leave:** paid, 130 days, female employees only.
- **Overtime:** *More requests → Log overtime*, approved by the Line Manager only. 1.0x from `overtime.startTime` (18:00) to `overtime.tier2Time` (19:00), 1.5x after — all four HR-editable settings. Logged and approved only; no hourly rate or payroll amount is calculated here.

New leave types (Hajj, Religious Leave for Minorities, Iddat) and quota edits to existing types are added from *Leave Types & Quotas* (*Add a leave type*, HR only); safe to run more than once, since a repeated code is rejected rather than duplicated.

See [DECISIONS.md](DECISIONS.md) for every setting's default and the clauses the policy itself leaves open or conflicting (sick leave's maximum in one go, the "3 thrice" wording, the two Paternity day-count figures, and what "Encashment: No" means for the existing exit-time payout and Annual Leave's own year-end carry forward).

## Leave year-end

Carry forward runs automatically at 00:05 on 1 January (Pakistan time) through the job queue. If the server is off at that moment, it runs once when the server starts again. HR can also run it from *Leave Types & Quotas*; running it again gives the same result, so it is safe to re-run after correcting last year's leave.

## Not yet decided (placeholders)

- Leave quotas follow the Leave & Attendance Policy (see above); maternity/paternity days still need checking against the federal Maternity and Paternity Leave Act before go-live. HR can edit any of them under *Leave Types & Quotas*.
- Biometric export format: the import accepts a daily sheet (ID, Date, Check In, Check Out) or a raw punch log (ID, Date/Time).
- Only fixed-date public holidays are seeded. HR adds Eid and other moon-sighted holidays.
- The general Conflict of Interest declaration (Code of Conduct §8/§13) is not built — no such policy or form exists yet to build it against. See `DECISIONS.md`.
