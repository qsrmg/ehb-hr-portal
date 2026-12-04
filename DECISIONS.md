# EHB HR Portal: decisions before go-live

Tick each line and write the agreed value. Every item can be changed later in the portal without new development: **Rules & settings** (HR), **Expense & travel settings** (HR or Finance), **Leave types & quotas**, **Holiday calendar**, **Jobs and hiring → Headcount**, **Performance → Department templates**, **Assets** and **Employees**. "—" means no limit, or switched off.

## Before go-live (needs a real decision, not a tick)

- **Maternity / Paternity days (180 / 30)** — must be checked against the current federal Act by HR/legal before go-live; the figure in the Leave table below is unconfirmed.
- **Email service for notifications** — still the Mailpit test mailbox; must be switched to a production SMTP service before real employees are added.
- **First password for new employees ("Welcome@123")** — a placeholder; HR to set the real initial-password policy.
- **Who holds each role (HR, Finance, Admin, Management, HODs)** — still demo people; HR to assign the real role holders.
- **Policies and HR forms uploaded** — still samples; HR to upload the real policy documents.
- **HR contact email (hr@ehb.local)** — a placeholder address; needs the real one.
- **Exit offboarding starter checklist content** — placeholder wording seeded by migration, not yet reviewed by HR/Admin.
- **Moon-sighted holiday dates (Eid, Muharram, Rabi-ul-Awal)** — not entered; these vary each year, so HR must enter the dates once announced.
- **Finance dashboard: who counts as "missing a pay slip" this month** — every ACTIVE employee who had already joined by the end of the month; HR/Finance to confirm this matches who is actually expected to be paid (e.g. someone on unpaid leave for the whole month). The total payroll figure on the same dashboard (summed from the stored gross/net columns) is shown to Finance and Management only, not HR.
- **Performance appeal time limit, and what Close cycle does to a pending one** — there is no deadline today; an employee can appeal any time after a result is released, even after the cycle is closed, and Close cycle does not stop a still-open acknowledgement or appeal; HR/Management to decide whether a deadline is needed and what closing a cycle should do about either.
- **Probation employees in Performance cycles** — included exactly like confirmed staff today; HR/Management to decide whether probationary employees should take part, be excluded, or be flagged differently.
- **An employee's open scorecard on exit mid-cycle** — left exactly where it was today, with no automatic action; HR/Management to decide what should happen to it.
- **A pending performance approval step when the manager changes mid-cycle** — keeps its original approver today unless HR separately runs the exit handover; HR/Management to decide whether an ordinary manager change should reassign it too.
- **Performance ratings linked to increments or promotions** — increment and promotion requests now exist (see the Promotion & Increment Policy section below), but no rating feeds into them and no formula computes an amount; Management to decide whether one should be built.
- **Policy points still open from the October 2026 policy audit** — nothing is built for these until they are decided: a separate *Asset* clearance card on exit, rather than asset return folded into IT/Admin (Resignation & Exit Policy §5); a "personal use" control on assigned assets (Assets Management Policy §12); foreign-currency expense lines (Expense Policy §14); company credit/debit cards (Expense Policy §11, only if EHB issues any); prior approval for "significant or planned" expenses (§3); what happens when the 15th or 30th payout date falls on a weekend or public holiday (§8); and whether a duplicate expense line is blocked rather than only flagged (§12).
- **Who corrects an HR user's own pay slip** — HR cannot edit their own pay slip; HR/Management to decide whether a second HR user or Management makes that correction instead.
- **Whether a higher degree satisfies a stated Bachelor's requirement** — the Employment Eligibility Policy's qualification records (slice 1) do not assume a Master's or other higher degree automatically satisfies a position's stated Bachelor's requirement; HR/Management to decide, before any enforcement is built.

**Attendance and office hours**

| ✓ | Setting | Now | Agreed |
|---|---|---|---|
| ☐ | Late after (HH:MM) | 09:25 | |
| ☐ | Hours for Present / Half Day (below Half Day = Absent) | 6 / 4 | |
| ☐ | Late arrivals in a month that warn HR | 3 | |
| ☐ | Attendance Updates per month / within how many days | 3 / 7 | |
| ☐ | Office hours (approval reminders only in office hours) | 09:00–18:00 | |
| ☐ | Hours between reminders to an approver | 3 | |
| ☐ | Biometric machine export format | Daily sheet or punch log | |

**Leave** (quotas per year; pro-rated for joiners) — see also the Leave & Attendance Policy section below

| ✓ | Leave type | Now | Agreed |
|---|---|---|---|
| ☐ | Annual Leave: quota / notice / carry forward / max in one go | 10 / 3 days / 14 / 5 | |
| ☐ | Casual Leave (Employees / Contractual) / max in one go | 5 / 3 / 3 | |
| ☐ | Sick Leave (certificate after) / max in one go | 5 (2 days) / 3 | |
| ☐ | Leave Without Pay | No quota, HR approves, 3 days' notice | |
| ☐ | Maternity / Paternity (check the federal Act) | 90 / 5 days | |
| ☐ | Hajj Leave (max in one go) | No fixed quota, 20 days | |
| ☐ | Religious Leave for Minorities | No fixed quota, HR approves the day count per request | |
| ☐ | Iddat Leave (female employees) | 130 days | |
| ☐ | Moon-sighted holidays (Eid, Muharram, Rabi-ul-Awal) | Not entered | |

**Leave & Attendance Policy (effective 5 October 2026)**

These clauses are left open, unclear or conflicting in the policy itself; each existing balance/leave record from before this change is left exactly as it was — only new allocations use the figures above.

| Setting | Controls | Default | Clause left open or conflicting | Decide |
|---|---|---|---|---|
| `leave.internFollowsContractual` | Whether an Intern gets the Contractual-Employee quota (on) or the ordinary Employee quota (off) — the policy names only "Employees" and "Contractual Employees", never Interns | On | Not named in the policy | HR |
| `leave.maternityPaternityMaxUses` | Lifetime cap on approved Maternity or Paternity Leave uses, counted separately per leave type | 3 | §19 reads "3 thrice" | HR |
| `leave.paternityWindowDays` | Days after the birth within which Paternity Leave must be taken | 10 | §21 reads "fifteen (10)" — two different figures in the source | HR |
| `leave.sickNotifyWindowHours` | Hours within which sickness must be reported (shown to employees; not enforced) | 24 | §17 | HR |
| `leave.miscarriageDays` / `leave.stillbirthDays` / `leave.complicationDays` | Paid leave for a miscarriage / stillbirth / medical complication during Maternity Leave | 7 / 28 / 20 | §23 states these as calendar weeks/working days; read as plain day counts | HR |
| `leave.phaseLogicEffectiveFrom` | Date from which Annual Leave's two-phase allocation and phase-end lapsing (below) is enforced | 2027-01-01 (the next phase boundary after this was built) | §1/§9 don't say when a mid-policy change like this should start | HR |
| `overtime.startTime` / `overtime.tier2Time` / `overtime.tier1Multiplier` / `overtime.tier2Multiplier` | When overtime can be logged and the two pay multipliers | 18:00 / 19:00 / 1.0× / 1.5× | No hourly-rate or payroll formula exists in the portal; overtime is logged and approved only, never pushed to a pay slip | HR / Finance / Payroll |
| Existing balances and past leave when a quota drops (e.g. Annual 14→10) | Left untouched; only balances created from now on use the new figures | Not transitioned | Policy doesn't say | HR |
| Exit-time Annual Leave payout (`exit.leaveEncashment`, Resignation & Exit Policy) | Still on — the policy's blanket "Encashment: No" is read as governing the leave module's own year-end carry-forward/lapsing, not the separate exit settlement | On (unchanged) | §8 ("unused leave paid") vs. §9 ("lapses at phase end") vs. the quota table ("Encashment: No") | HR |
| Annual Leave's own year-end carry forward (14 days, `LeaveType.carryForwardMax`) | Left switched on, so the 2026 balance still carries into 2027 as everyone expects | On (unchanged) | §9's "lapses at phase end" leaves nothing for a year-to-year carry to do, once phase logic is active | HR — clear "Carry forward max" on the Leave Types page once comfortable phase-end lapsing should fully replace it |
| Two leave phases a year (Jan-Jun, Jul-Dec), with per-phase lapsing | **Built**, Annual Leave only (`LeaveType.phased`): half the yearly quota per phase, pro-rated for a joiner partway through one; unused days are not carried into the next phase; a single request cannot cross a phase boundary | Enforced from `leave.phaseLogicEffectiveFrom` | §3/§9 don't say whether every leave type is phased or just Annual Leave — read as Annual Leave only, since §9 names it specifically | HR |
| Max in one go for Sick Leave | 3 (the quota table), not enforced as 2 | 3 | §16 says 2, the table says 3 | HR |
| Hajj Leave "rest from Annual" when a request exceeds 20 days | **Built**: the first 20 days are Hajj Leave, the rest is drawn from Annual Leave (same mechanism as Casual Leave's overflow) | Auto-split | None — clause 24 states this directly | — |
| Emergency leave during probation or notice (Advance Leave) | **Built**: an "emergency" checkbox on the leave form lets a request through during probation or an open notice period, routed to the Line Manager then the Head of Department, and may take the balance negative. A negative balance is not automatically netted against a later accrual — HR corrects it by hand (the existing balance adjustment tool) when the time comes; during notice, it is also listed as a "Emergency leave during notice period" deduction in Finance's exit settlement draft | Line Manager + HOD chain; no automatic balance netting or payroll deduction | §2/§3 say the balance is "adjusted later" and a notice-period emergency is noted "for final dues adjustment", without saying how | HR/Finance — confirm the HOD-after-Line-Manager reading (not Line-Manager-skipped), and whether the balance should instead net automatically against a future accrual |
| Unapproved leave (absence) converted to Annual Leave, then salary | **Built** as an HR action (*Team → a team member's month → Convert to Annual Leave* on an Absent day): deducts 1 day from Annual Leave (may go negative) and notifies HR/Finance to deduct from salary — no amount is calculated, and it is never automatic | HR-triggered only; one conversion per employee per date | §4 doesn't say how "without prior approval" should be detected, so nothing flags a day as convertible on its own | HR — decide whether this should ever become automatic, and from what signal |
| Sick Leave without a certificate, beyond 2 days | **Built**: adjusts to Annual Leave instead of being refused, and flags HR/Finance to deduct from salary once approved — no amount is calculated | Adjusted, not blocked | §16/§8 don't say how the salary deduction itself should be computed | HR/Finance |

**Pay slips, expense claims and travel**

| ✓ | Setting | Now | Agreed |
|---|---|---|---|
| ☐ | Pay slips available by (day of month) | 5 | |
| ☐ | Expense: max per claim / max per month | — / — | |
| ☐ | Expense: Management also approves above | — | |
| ☐ | Expense: no receipt needed below / oldest claimable without a late-claim justification | PKR 500 / 10 days | |
| ☐ | Expense categories, accounting codes, monthly limits | 8 categories, no codes | |
| ☐ | Expense: days of the month reimbursement is paid out (not travel settlements) | 15, 30 | |
| ☐ | Travel: Management also approves above / max advance | — / — | |
| ☐ | Travel: daily allowance / mileage per km / hotel per night | — / — / — | |
| ☐ | Travel: settlement due within (days after return) without a late-claim justification | 10 | |
| ☐ | Loan/advance: max % of monthly salary / repayment months | 50% / 2-4 | |
| ☐ | Loan/advance: HR step before Finance / Line Manager on every request | Off / On | |

**Expense Claim approval chain and claim number**

Decided: an Expense Claim goes **Line Manager → HR → (Management, only above `expense.managementApprovalAbove`) → Finance**; a Head of Department's own claim, or a claimant with no Line Manager, goes **Management → HR → Finance**. The Head of Department step is removed. The HR step excludes the claimant and anyone named on an earlier step; if that leaves no HR user, the step is left out (`backend/src/services/expenses.ts`, `expenseChain`/`HR_STEP`). Claims already waiting at, or still due to reach, a Head of Department step are moved over at backend start (`moveExpenseClaimsOffHodStep`, `backend/src/modules/expenses.ts`): the step becomes HR in place, or is removed if no HR user can take it. Travel requests and travel settlements keep their own chains, unchanged. The claim number is `EHB/FIN/CLM/{year submitted}/{request id, 4 digits}`, derived, not stored (no migration): unique, but not consecutive, because request numbers are shared by every request type. Finance is notified when a claim is fully approved and ready to pay; the employee's *My requests* list shows **Paid** once Finance records the payment.

| Setting | Controls | Default | Decide |
|---|---|---|---|
| HR step after a Management step taken by an HR user | When the only HR user who could take the HR step has already approved the Management step before it (a HOD's own claim, or a claimant with no Line Manager), the approval engine's general "never stuck" rule lets them act on the HR step too, rather than leave the claim with nobody to approve it. Finance still excludes them. | Allowed, so the claim is not stuck | HR/Management — or give a second person the HR role |
| Payroll by month: who is "missing" a pay slip in a past month | The same rule as this month's (the "missing a pay slip" item at the top of this file): employees **currently** active who had joined by the end of that month. Someone who has since left is not counted as missing for an earlier month; a department is the employee's current one, since pay slips do not store a department | Current status and department | HR/Finance |

**Dashboard widgets**

Decided: the attendance rate is (on time + late + half day) ÷ (those + absent); leave and travel are shown separately and not counted. The 7-day check-in trend is each user's own last 7 working days, with no company-wide trend. HR's "On leave today" (KPI card and Employee snapshot) counts **people** on approved leave today, not leave requests: before, one person with two overlapping approved requests counted twice. Payroll summary keeps the rule above: HR sees counts only, never a PKR figure.

| Setting | Controls | Default | Decide |
|---|---|---|---|
| Announcements / HR notices | **Not built.** Would need an `Announcement` table (title, body, start/end, audience, author) and a migration, an HR page to post and edit, and a feed on the dashboard | Not built | HR/Management |
| Viewing Payroll summary as Finance or Management | Each dashboard load that shows money figures writes a "viewed payroll summary" entry to the audit log, the same rule as the Finance dashboard's Payroll by month | Logged | HR/Management, if the log gets too busy |

**Designations list**

Decided: designations are a list HR manages (HR only, not Admin), while each employee keeps their designation as text, so nothing that displays it changes. An unknown designation in the Excel import is reported as an error and never added. A hiring position title that is not on the list is added automatically and audited, so hiring is never blocked. Out of scope for now: designations tied to departments, and grade ranges per designation.

| Setting | Controls | Default | Decide |
|---|---|---|---|
| Spelling kept when the migration merges variants | Existing designations that differ only in case or spaces become one entry: the most common spelling, capitals first on a tie. HR can rename it afterwards | Most common spelling | HR |
| Hiring into an inactive designation | The position title matches a designation HR has deactivated: the employee gets it, and it stays inactive (it is not reactivated) | Stays inactive | HR |

**Line Manager changes**

Decided: HR only. The four reporting-line rules apply on every path that sets a manager. Pending Line Manager approvals and an open exit clearance card move to the new manager by default, with an opt-out; HOD steps, role steps and requests the new manager has already acted on stay and are listed. The CEO is chosen in Settings. Department and Line Manager changes are notified; grade changes are audit-logged only.

| Setting | Controls | Default | Decide |
|---|---|---|---|
| A hiring internal move | Applies the rules and moves pending Line Manager approvals, but sends no separate reporting-line notification: the move already tells the employee, the old manager (draft replacement) and the position's reporting manager | No extra notification | HR |
| Excel import | A manager link that breaks a rule is reported and not linked; the employee is still created. Imports send no reporting-line notifications | Reported, not linked | HR |
| Exit handover | Moving a leaver's team to someone (exit clearance) is unchanged and does not run the loop check yet | Unchanged | HR |
| Removing a Line Manager | Approvals cannot move to "nobody", so they stay with the old manager and are listed | Stay | HR |

**Loan / Salary Advance Policy (effective 5 October 2026)**

Supersedes the earlier assumption that EHB does not offer employee loans (an out-of-scope note from an earlier read-only policy audit, never itself a decision recorded here — there was nothing to revert). Reuses the generic approval engine, notify/audit, and the exit settlement pre-fill pattern already used for travel advances.

| Setting | Controls | Default | Clause left open | Decide |
|---|---|---|---|---|
| `loan.maxPercentOfSalary` | Maximum loan/advance as a percentage of monthly salary | 50 | §2.1 states this figure directly | — |
| `loan.minMonths` / `loan.maxMonths` | Repayment period range | 2 / 4 | §3.1 states this directly | — |
| `loan.hrStepEnabled` | Adds an HR step before Finance's final decision | Off (Finance decides alone) | §5.3 says final approval is "subject to HR/Finance authorization" without saying whether both must act or either is enough | HR/Finance |
| `loan.lineManagerOnFirstRequestOnly` | Whether only the employee's *first* loan/advance request needs Line Manager approval, or every request does | Off (every request goes to the Line Manager) | §5.2 names the Line Manager step for the "first request" specifically, without saying whether later ones skip it | HR |
| Attendance record (clause 4: "satisfactory... attendance record") | **Not** an automatic eligibility check — the employee's current-month attendance summary (on time/late/half day/absent) is shown to the approver instead, as context | Not enforced | The policy gives no threshold for "satisfactory" | HR — decide whether a numeric threshold should block a request automatically |
| "Any exceptional repayment arrangement" (§6.3) | **Not built.** Finance can record an early settlement (§3.4) or withdraw the facility (§9); there is no feature for Finance/HR to change an already-approved loan's months or schedule afterwards | Not built | §6.3 does not say what an "exceptional arrangement" is | HR/Finance — describe a concrete case before this is built |
| Repayment recovery | **Built** as a manual Finance action per instalment (*Loans* page or the request itself) — no payroll calculation, the portal never computes salary, matching Expense/Travel | Finance-recorded only | §6.1 says deductions are "from salary"; the portal has no payroll engine to act on that automatically | — |

**Promotion & Increment Policy (effective 5 October 2026)**

Decided with the user: two separate request types, *Increment* and *Promotion*. The employee's Line Manager, their Head of Department or HR raises one (§7, "submitted by the Reporting Manager/Department Head"), never the employee themselves; HR reviews and Management decides. HR enters the increment amount (PKR per month) and the effective date (§8) at its step; an HR raiser enters them when raising. A promotion proposes a designation from the Designations list and, optionally, a grade. Only one open request of each kind per employee at a time. Approval **records the decision only** (`CareerDecision`, `backend/src/services/career.ts`): salary, designation and grade on the employee record are not changed, and HR updates them by hand. The employee is told the outcome only (approved or not approved) — never the amount, the proposed designation or the request itself; HR, Management, the raiser, the Line Manager and the HOD see the full request. No self-decision guard beyond the approval engine's usual rules. No June/December cycle is enforced (§3), so an out-of-cycle request (§9) needs nothing extra; §4.3-4.4 and §6 ("not automatic") are human judgement.

| ✓ | Setting | Now | Agreed |
|---|---|---|---|
| ☐ | Months of continuous service below which a request shows a warning (`promotion.minMonthsService`; §4.1, never a block) | 2 | |

**Assets, exit and hiring**

| ✓ | Setting | Now | Agreed |
|---|---|---|---|
| ☐ | Asset categories, and which must be returned on exit | 17 categories (accessories: no) | |
| ☐ | Resignation notice: confirmed / on probation | 60 / 7 days | |
| ☐ | Pay out unused Annual Leave in the final settlement | On | |
| ☐ | Experience and relieving letter wording, signatory | Draft wording, signed by the HR user who issues them | |
| ☐ | Approved headcount per department | Not set (no limit) | |
| ☐ | Grade of every employee (replacements keep the grade) | Empty | |
| ☐ | Internal jobs: internal-only days / months in role to apply | 7 / 12 | |
| ☐ | Internal jobs: minimum last performance rating | Off | |

**Employee Assets Management Policy (effective 5 October 2026) and Cyber Security Incident Response Policy (v1.0, effective 5 October 2026)**

These clauses are left open by the policies themselves; each is an HR-editable setting in *Rules & settings*, empty (off) by default, and the feature works safely either way (see [README.md](README.md#assets)).

| Setting | Controls | Default | Clause left open | Decide |
|---|---|---|---|---|
| `assets.recoveryApprovalThreshold` | Amount above which an asset-loss/damage recovery also needs Management approval before it is final | Empty (no threshold; HR's decision stands) | A6 — "subject to law and company approval" | Finance / Management |
| `assets.cyberSecurityNotifyRole` | Role also notified (one line, no employee description) when a data-bearing asset is reported lost, stolen or damaged | Empty (no extra notification) | Cyber Security Incident Response Policy's reporting requirement | IT/Security & Management |
| `assets.auditReminderMonths` | How often Admin is reminded to start an asset verification round (A13 physical audit) | Empty (no reminder; Admin can still start one any time) | A13 — "periodic asset verification or physical audits" | HR / Admin |
| `assets.policeReportRequiredTypes` | Report types (damaged, lost) for which a police report is recommended on screen; never blocking | Empty (HR or Admin decide case by case) | A6 — "a police report may be required" | HR / Admin |
| `assets.recoveryMethod` | A short label describing how recovery amounts are worked out, shown for reference on the recovery form only | Empty ("not configured yet"; Finance enters the amount by hand — no depreciation formula is built) | A6 / A11 — the policy does not set a depreciation or valuation method | Finance |

Also HR/Admin-editable per category (*Assets → Categories*), not global settings: "Can hold company data" (which categories trigger the Cyber Security notification; policy leaves the device list open) and "Authorising role for transfers" (A9's "relevant department"; empty means Admin).

**Training**

| ✓ | Setting | Now | Agreed |
|---|---|---|---|
| ☐ | Training approval chain (Line Manager → HOD → Finance): confirm with HR and Finance | Not in the PDF's roles table | |
| ☐ | Cost above which Management also approves training | — (off) | |

**Policies: "Applies to" and the Policy link**

Additive migration `20261202094257_document_topic`: a nullable `Document.topic` enum column (`backend/prisma/schema.prisma`), so a policy keeps its link to the pages that enforce it even if HR later renames the title. HR sets or changes it from *Policies* (an inline dropdown per policy, or at upload); nobody else can (`PATCH /documents/:id/topic`, HR only). The per-topic lookup pages use (`GET /documents/policy-link/:topic`) is open to every employee, like the policy list itself, and only ever returns a `POLICY` document (never an `HR_FORM`) — the latest uploaded for that topic, or nothing if none is tagged yet, so a page's "Policy" link is simply absent rather than broken.

| ✓ | Setting | Now | Agreed |
|---|---|---|---|
| ☐ | Whether every existing policy must be tagged with a topic before go-live | Not required — an untagged policy stays visible on *Policies* exactly as before; only the "Policy" link on other pages stays absent until HR tags it | |

**Dress Code Policy**

| ✓ | Setting | Now | Agreed |
|---|---|---|---|
| ☐ | Which published policy documents require acknowledgement | HR decides per document on upload | |
| ☐ | Warnings and counselling record (D5): verbal counselling and written warnings stay a manual conversation; no record is kept in the portal | Not built; decide separately whether HR and the Line Manager need a shared record (who can record one, employee's own visibility, privacy, appeal) | |

**Performance (Balanced Scorecard)**

| ✓ | Setting | Now | Agreed |
|---|---|---|---|
| ☐ | Rating names 1 to 5 | Unsatisfactory, Needs Improvement, Meets Expectations, Exceeds Expectations, Outstanding | |
| ☐ | Score from which the result is rating 5 / 4 / 3 / 2 | 4.5 / 3.5 / 2.5 / 1.5 | |
| ☐ | Minimum weight per perspective | 0% | |
| ☐ | Joiners included if they join in the first … months | 3 | |
| ☐ | KPI templates per department | None | |
| ☐ | Cycle dates (six-monthly) | Not started | |

**General**

| ✓ | Setting | Now | Agreed |
|---|---|---|---|
| ☐ | HR contact email on the website and sign-in page | hr@ehb.local | |
| ☐ | First password for new employees (changed at first login) | Welcome@123 | |
| ☐ | Email service for notifications (SMTP) | Test mailbox (Mailpit) | |
| ☐ | Who holds each role: HR, Finance, Admin, Management, HODs | Demo people | |
| ☐ | Single sign-on (SSO) on the sign-in page | Not built — work email and password only | |
| ☐ | Policies and HR forms to upload | Samples | |

**Activity monitoring (keyboard/mouse presence time and Active %)**

Off by default (`activity.enabled`, empty/off). Browser-tab only: it records a boolean ("was there any mouse/keyboard/touch/scroll activity") per minute, never which key, mouse position, page content, URL or window title — see [README.md](README.md) and `backend/src/services/activity.ts`. Nothing from this feature feeds appraisal, increment or disciplinary decisions automatically, and nothing here does that on its own.

| Setting | Controls | Default | Decide |
|---|---|---|---|
| `activity.idleThresholdMinutes` | Minutes with no input before a minute counts as idle (a short gap after real activity still counts as active) | 5 | HR |
| `activity.retentionDays` | Days an employee's daily totals are kept before a nightly job deletes them | 90 | HR |
| `activity.breakWindows` | Daily windows (e.g. lunch, prayer) excluded from tracking entirely | Empty (none) | HR |
| `activity.allowPause` / `activity.pauseMaxMinutesPerDay` | Lets an employee pause their own tracking, capped at this many minutes a day | Both off (allowPause off, cap 0) | HR |
| Who is tracked | A single global on/off plus a per-employee exclusion list (*Admin → Activity monitoring*); per-department rules were not built | Exclusion list only | HR |
| Who sees individual day-by-day detail | Only HR (not Finance, not Management); Line Managers and HR both see only team/company averages (never a colleague's own %) | HR only | HR/Management |
| **"Checked in" proxy** | There is no live attendance check-in in this portal (attendance comes from the biometric import, after the fact — see `backend/src/modules/attendance.ts`), so tracking is gated on: office hours, not a weekend or configured holiday, no approved leave or travel for the day (reusing the existing holiday/leave/travel checks from `backend/src/services/attendance.ts`), the tab being open, acknowledged and not excluded — instead of a real check-in/check-out event. **Recommendation: keep this proxy until a real employee-initiated check-in exists.** | Office hours + working day + tab open (proxy) | HR/Management |
| Legal/HR policy review of the tracking text shown to employees (`backend/src/services/activity.ts`, `POLICY_TEXT`) | Required before switching `activity.enabled` on company-wide | Not reviewed | HR/Legal |
| Use in appraisal, increment or disciplinary decisions | **Recommended: never** — no code path connects this feature to those modules today; keep it that way | No automatic use | Management |
| A desktop agent for activity outside the browser tab | Out of scope; not built | Not built | Management |

**Tasks (task board with assignment)**

Employees create tasks for themselves only (`tasks.employeesCanCreateOwnTasks`, on by default); a Line Manager/HOD may assign within their own direct-and-indirect team (`backend/src/services/tasks.ts`, `teamIdsRecursive`), regardless of department — there is no cross-department restriction in v1. HR may assign anyone. Finance is always own-tasks-only, even if they happen to have reports. No hard delete — "Archive" only, by the creator, the assignee's direct manager, or HR. History (who changed status/assignee/due date/priority, and when) is read straight out of the existing audit log, filtered to those four fields only — comment text is never written to the audit log at all.

| Setting | Controls | Default | Decide |
|---|---|---|---|
| `tasks.defaultPriority` | Priority a new task gets when none is chosen | Medium | HR |
| `tasks.employeesCanCreateOwnTasks` | Lets an employee create a task assigned to themselves | On | HR |
| `tasks.sendEmails` | Also emails task notifications (assigned, status changed, overdue digest), not just the in-app row | On | HR |
| **ADMIN / MANAGEMENT role scope** | Not specified in the original brief; implemented as own-tasks-only in v1 (same as Finance), even though some MANAGEMENT users structurally have direct reports in the org chart. An ADMIN/MANAGEMENT user who *also* holds LINE_MANAGER or HOD gets team scope through that role instead. | Own tasks only | HR/Management |
| Tasks feeding appraisal or performance | **Recommended: never** — no code path connects Tasks to Performance today | No automatic use | Management |
| Showing activity-monitoring data alongside task data | **Recommended: no** — the two features are not cross-referenced anywhere in the UI or API | Not shown together | HR/Management |
| Sub-tasks, labels, attachments, recurring tasks, an extra "Review" column | Out of scope v1; not built | Not built | Management |
| Viewing another person's tasks as HR or Line Manager | **Recommended: not audited** — ordinary work items, not the sensitive-data class that gets `VIEW_SENSITIVE` elsewhere (payslips, CNIC, activity detail) | Not audited | HR |

**Exit and offboarding**

Clearance stays the existing four area-level cards (IT/Admin, Line Manager, HR, Finance; `backend/src/services/exits.ts`); an offboarding checklist sits underneath them as a separate, informational layer — `ExitChecklistTemplate` (HR-configurable, *Exit clearance → Checklist templates*) is snapshotted into `ExitChecklistItem` rows when a case opens, so later template edits never change an already-open case. An item with no owner role may only be toggled by HR; an item with an owner role may be toggled by that role or HR. Checklist toggle follows the clearance-card rule; the employee never toggles their own items — the one deliberate exception is a LINE_MANAGER-owned item, where toggle (not clearing) also accepts the employee's *current* manager, not only the card's originally-snapshotted approver. `GET /exits/:id/history` reads `AuditLog` filtered to this case (and its cards/checklist items/interview), field-whitelisted as in Tasks, and is restricted to HR, Finance and Admin — not the employee, the Line Manager or Management. A new `reminders`-style job (`sendDueExitClearanceReminders`, reusing the existing office-hours gate and `reminders.intervalHours`) nudges whoever owns a clearance card that has sat PENDING past the interval.

| Setting | Controls | Default | Decide |
|---|---|---|---|
| Starter checklist content | Placeholder wording seeded by migration `20261123060154_exit_checklist_and_reminders` (2 items per area: IT/Admin, Line Manager, HR, Finance) | Placeholder, not reviewed | HR/Admin |
| Checklist completion gating area clearance | Whether an incomplete checklist blocks clearing its area | Off — informational only, does not change `canClear` | HR |
| Withdrawing an approved resignation / open exit case | Whether an employee can self-service-withdraw once HR has approved it (today: HR-only, via Cancel) | Off — stays HR-only | HR/Management |
| Last working day vs. the employee's own approved leave | Whether to block a last working day that falls inside their own already-approved leave | Off — not checked | HR |
| `exit.sendEmails` | Also emails exit clearance notifications (card cleared, settlement recorded, cancelled, …), not just the in-app notification | On | HR |

**Shared policy acknowledgement**

Every "I have read / I agree" acknowledgement in the portal (a document that requires acknowledgement, and the activity-monitoring policy) is now recorded in one table, `PolicyAcknowledgement` (`backend/prisma/schema.prisma`), keyed by `policyKey` + `version` + `employeeId` and never rewritten once recorded. The two tables this replaced — `DocumentAcknowledgement` and `ActivityPolicyAcknowledgement` — are left in the schema, frozen, read-only history; migration `20261121061300_policy_acknowledgement` copies every row that existed in them into the new table and touches neither old table otherwise. HR's "who has not acknowledged" report is now a single generic endpoint, `GET /policies/:policyKey/acknowledgements` (`backend/src/services/policyAcknowledgement.ts`), used by both the Documents page and the new "Policy acknowledgement" card on the Activity admin page.

| Setting | Controls | Default | Decide |
|---|---|---|---|
| A document with acknowledgement rows | Cannot be deleted (409) — the rows are never cascaded away; a document with none can still be deleted | Blocked while rows exist | HR |
| Dropping the two old (now frozen) tables | **Recommended: not yet** — keep them as a historical record for at least one full cycle, then drop in a separate, explicit change | Kept, unused | HR/Management |

**Employment Eligibility Policy — qualification records (slice 1)**

Employment Eligibility Policy (effective 5 October 2026), slice 1: `EmployeeQualification` (`backend/prisma/schema.prisma`, `subject`/`grade` fields added additively for self-entry) lets HR record and verify an employee's qualification claims for anyone; an employee may also add, edit and delete their own (never someone else's). A record counts as verified only once it is marked completed *and* HR has verified it (§4: enrolled/in progress is never completed) — a self-entered record always starts unverified and only HR can set `verified`, so it can never satisfy the eligibility gate (below) by itself; the gate (`meetsQualification` in `backend/src/services/hiring.ts`) already filtered on `completed && verifiedAt`, so opening self-entry needed no gate change at all. An employee's own edit to a record HR had already verified clears that verification (the content changed, so what was verified no longer matches); HR's own edit to a record it verified does not. Visibility is HR and the employee themselves only — read-only unless it is their own entry (Verified / Pending verification / No qualification on record, on *My profile*, with their own evidence downloadable). Line Manager, HOD, Finance, Admin and Management get a plain 403, with no exception, including on the evidence download. Every create/update/delete is audited with before/after values; HR opening another employee's qualification records, and anyone downloading an evidence file, are both logged as `VIEW_SENSITIVE`. A requisition/posted job can separately state a *Minimum qualification* (§3). §10's internal-application gate and §12's Management exception (slice 2) and §7–9's internship extension/conversion (slice 3) are now built — see the next entry.

| Setting | Controls | Default | Decide |
|---|---|---|---|
| Whether a higher degree (e.g. a Master's) is treated as satisfying a stated Bachelor's requirement | Not assumed anywhere in the code; HR must judge each case by hand until this is decided | Not assumed; no automatic equivalence | HR/Management |
| Whether an employee may edit or delete their own qualification record once HR has verified it | **Built: yes, but editing clears the verification** (a fresh HR check is then needed); delete is allowed even on a verified record (it simply removes the claim, so nothing is gained by it) — not explicitly stated either way by the policy, which only requires HR verification before the gate counts a record, not that a verified record become immutable | Editable/deletable, with the clear-on-edit rule above | HR/Management — confirm this matches intent, or should a verified record instead be fully locked to the employee |

**Employment Eligibility Policy — qualification gate, Management exception and internship lifecycle (slices 2–3)**

§10's internal-application gate and §12's Management exception (slice 2, `backend/src/services/hiring.ts`'s `qualificationProblem`/`qualificationExceptionApproved`) reuse the slice 1 records; see the README for how they work. §7–9's internship extension and conversion (slice 3) are new: `Employee.employmentType` and `Employee.internshipEndDate` (`backend/prisma/schema.prisma`) did not exist before this slice — they were added now, carried from the hiring Requisition's own `employmentType` at hire (external *Add employee* and an internal move), with an HR-only direct way to mark an existing employee an intern by hand. Extension (`RequestType.INTERNSHIP_EXTENSION`) and conversion (`RequestType.INTERNSHIP_CONVERSION`) are both HR-raised, single-Management-step approval requests, recorded as `InternshipDecision` history on approval; the subject employee can never decide their own, even holding Management (the same guard as the qualification exception); only one of each kind may be pending for the same employee at a time (a 409 refuses a second), though an earlier approved or rejected one never blocks a new one. §8's mandatory degree-completion check, before a conversion request can even be raised, resolves "the employee's position" from the Requisition they were most recently hired through (`JobApplication.hiredEmployeeId`). **Employees marked INTERN by HR after hiring have no such position link, so this check does not apply to them at all — Management decides by hand**, the same as performance, KPIs, attendance and position availability, none of which are software gates (§8).

| Setting | Controls | Default | Decide |
|---|---|---|---|
| A rejected internship extension or conversion | Not notified to the employee or their Line Manager at all (the same as a rejected qualification exception) — only HR, as the request's raiser, is told through the approval engine's own notification | Not notified to the employee/Line Manager | HR/Management |
| An intern with no Requisition they were hired through (e.g. marked an intern by hand for an older record) | §8's mandatory degree-completion check has nothing to check against, so conversion is never blocked for them on that ground | Not blocked; HR/Management judge by hand | HR/Management |

**My profile: photo and documents**

Additive-only (migration `20261202071625_profile_photo_qualification_fields_and_documents`): `Employee.photoPath`/`photoMimeType` (two new nullable columns) and a new `EmployeeDocument` model/`EmployeeDocumentCategory` enum, in `backend/prisma/schema.prisma`. Photo: JPG/PNG/WebP up to 2 MB, checked server-side by file extension *and* the multipart part's declared content type (`backend/src/lib/upload.ts`'s `photoUpload`); served to any authenticated user (not role-restricted — a photo is treated as visible across the org the same way a name already is), never to a signed-out request. Documents: the employee's own CV, CNIC copy, degree certificates, experience letters and other files, PDF/JPG/PNG up to 5 MB, stored under `UPLOAD_DIR/employee-documents` with random filenames, same HR-and-self-only boundary as qualification records (`backend/src/services/employeeDocuments.ts`). Only the employee ever uploads a document (no HR-upload-on-behalf-of path exists); HR's only action is marking one verified or undoing that.

| Setting | Controls | Default | Decide |
|---|---|---|---|
| Who may delete an employee's own document | **Built:** only the employee themselves, and only while HR has not yet verified it; once verified, HR un-verifies it first to allow a delete — nobody, including HR, deletes it directly | Self-only, blocked once verified | HR/Management — confirm HR should never delete a document directly, even a mistaken upload |
| Who may see a profile photo | **Built: any authenticated user**, not just self/HR/Line Manager — matches how a name or designation is already visible across the org | Visible to anyone signed in | HR/Management — confirm a photo should not instead follow the stricter qualification/document boundary |

**Employment of Relatives (Code of Conduct §19)**

New, additive-only models `RelativeDeclaration` and `RelativeConflict` (migration `20261201125717_relatives_code_of_conduct_19`; `backend/prisma/schema.prisma`, `backend/src/services/relatives.ts`, `backend/src/modules/relatives.ts`). An employee declares a relative (name, a relationship from the clause's own list, the relative's employee record if they work at EHB, department, notes); a declaration is shown once regardless of which side views it — the relationship label is flipped for the relative's own side via a best-effort reverse mapping (`reverseRelationship`), which is imperfect for `ADOPTED_CHILD` (reversed as `PARENT`; there is no dedicated "adoptive parent" value in the clause's list). Two conflict kinds are detected automatically whenever a declaration names a relative who is also a registered employee: a reporting-line conflict (§19a — walks `managerId` up to 12 levels, and checks `Department.hodId` both ways) and a same-department conflict (§19c — only when the two joining dates differ; two relatives who joined on the same day, or where either has no department, are not flagged). Detection re-runs (`rescanEmployee`) whenever an employee's manager or department changes. Resolution is two independent confirmations — the relevant Head of Department and Head HR each call `/decide` then `/confirm`, in either order — rather than the generic approval-request engine (`services/approvals.ts`), because this is not a sequential chain. No `@@unique` constraint stops a second conflict of the same kind recurring for the same declared pair after an earlier one was resolved; idempotency is enforced in application code only (`detectConflicts`'s `already()` check against currently-existing rows for that declaration), so a resolved conflict does not block a new one being raised if the underlying facts change again.

"Head HR" (the clause's final paragraph: the transfer decision "will reside with the Head of Department and Head HR") has no dedicated role in this codebase — **interpreted as whoever is HOD of a department and also holds the HR role** (`headHrIds()`), rather than adding a new Role enum value. The discrimination-free statement clause 19 requires is a fixed sentence written onto the resolved conflict record (`discriminationFreeStatement`), not a field HR or the Head of Department fill in, so it can never be edited away.

The hiring module has no "hiring committee" or "interview panel" roster — access to add interview feedback is just "HR, or the one named hiring manager for that requisition", not a pre-assigned list. §19b is approximated at the one concrete action that exists: an **exact** match (the candidate is a registered employee named in a declaration involving the person trying to give feedback) is a hard 403 block on submitting feedback for that candidate. A **name-only** match (an external candidate not linked to any employee record) is a warning shown in the applicant list only, never a block, since two people can share a name and a false-positive block would be worse than the false negative. There is no way to formally "remove" someone from a panel that does not exist as a roster.

The general Conflict of Interest declaration (clauses 8 and 13) was **not built**: both clauses point to a separate "Company's Conflict of Interest Policy" / discussing "the matter with Leadership", and no such policy document or form wording exists anywhere in the repository or the supplied Code of Conduct. Building a form against unwritten rules would mean inventing the policy itself — **open question for HR/Management**: either supply the Conflict of Interest Policy's actual text and form fields, or confirm clauses 8/13 stay a manual, off-platform process for now.

`backend/prisma/seed.ts` is intentionally left untouched for this feature — consistent with the Loan / Salary Advance precedent, production seed data stays minimal and carries no illustrative business records. `backend/prisma/demo.ts` adds one declared pair with an indirect reporting-line conflict (resolved as an accepted exception, both Heads confirming), one declared pair with no conflict, one HR-marked-collected declaration and one self-confirmed-none, so every state is visible in the demo without manual setup.

| Setting | Controls | Default | Decide |
|---|---|---|---|
| `relatives.reminderEnabled` | Daily reminder to employees who have neither declared a relative nor confirmed they have none | Off | HR |
| Same-department conflict when either employee has no department | Not flagged — nothing to compare | Not flagged | HR |
| A Line Manager who is not the relevant HOD, viewing a report's `/relatives/summary` | Sees that a conflict exists on their team, never the relationship or the other declarations (clause 19, slice 4) | Exists-only | HR/Management |

---

**Repository note:** line endings are enforced as LF via `.gitattributes` (`* text=auto eol=lf`, with binary file types excepted) and `core.autocrlf` is set to `false` for this repository, so Windows checkouts no longer convert files to CRLF and reintroduce whole-file diff noise.

Decided by: ____________________ (HR)   ____________________ (Finance)   ____________________ (Management)   Date: __________
