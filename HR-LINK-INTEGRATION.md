# HR Studio link: Attendance inside HR Studio

> **This version leaves the App Hub Recruitment module out.** The rest of this document is the original write-up and
> still describes it; in this code:
> - There is no App Hub Recruitment module and no "hired candidate becomes an employee" button (sections 2, 2.1 and 8
>   describe them). HR Studio's OWN Recruitment tab is on (`components/hrstudio/features.ts`, `HR_STUDIO_RECRUITMENT_ON`).
>   The website's job applications stay in Job openings as on main; they are not linked to it.
>   "Add to HR Studio" remains only on the ERP modules tab (section 13); its audit lines say "ERP modules overview".
> - Nothing prepares the database at build time (section 15): `vercel.json` has no `buildCommand` and `scripts/vercel-hr-setup.mts` is gone.
>   The tables, seeds, permissions and the campus office location (only when none is set) come from `db/manual/2026-12-attendance.sql`,
>   run by hand like every other file in `db/manual/ORDER.txt`. No staff data ships with the ERP: the website's Who's Who file, its import script and
>   `ACDRI-PEOPLE-IMPORT.md` (sections 12 and 15) are not in this version. HR adds people with HR Studio's own People import, from a
>   file HR uploads after the install.
> - Attendance is its own module in Settings > Modules ("attendance"). The SQL file switches it **off** on a database that did not have it
>   before. While it is off, its pages are "not found", its actions and API routes refuse, the reminder job does nothing, and the ERP modules tab
>   (`/hr-hub`) is "not found".
> - The permission matrix test keeps main's shape and adds `attendance.use` for every role and `attendance.admin` for Admin and HR;
>   `tests/attendance.db.test.ts` covers Attendance itself.


Branch `feature/apphub-hr-modules`, worktree `d:\ERP-apphub-hr`, localhost only, uncommitted. This document describes how the ported
**Attendance** and **Recruitment** modules are tied to **HR Studio** (`/hr`). Nothing here is deployed; no environment variable and no table
was added.

## 1. What the user asked for, and what was built

| Decision | Built as |
|---|---|
| Recruitment is not a separate module; it lives inside HR Studio | HR Studio's **Recruitment** tab shows the ported Recruitment module (the real pages, in a same-origin frame). The "Recruitment" entry is **removed from the ERP main menu**. All `/recruitment` routes, actions, permissions (`recruitment.use`, `recruitment.admin`), the public `/apply`, `/offer`, the openings feed and the Careers page are unchanged. |
| Attendance stays a separate module for all staff **and** is reachable from HR Studio | `/attendance` and its main-menu entry are unchanged (`attendance.use`). HR and the ERP Admin also get an **Attendance admin** tab in HR Studio that shows the Attendance admin screens (Today board, approvals, people, reports, settings). Employees and managers keep using `/attendance`. |
| Attendance data feeds HR Studio, so HR can track it there | One-way sync, section 3: finished attendance days and approved leave become HR Studio `attendance` and `leaves` records. |
| A hired candidate can become an HR Studio employee (the user: "go ahead and build Add to HR Studio") | Section 8: an **Add to HR Studio** button on a hired candidate, for HR and the ERP Admin only, never automatic. |
| The demo should show it all working | Section 6: managers, sample punches, leave, the Recruitment job and candidates, and sample employees in HR Studio with the same emails. |

## 2. What is embedded where

**How.** `components/hr-link/ErpEmbed.tsx` draws an `<iframe name="hr-embed">` (same origin, a fixed viewport-based height with its own
scrolling so dialogs stay on screen) and a small "Open ... in its own page" link under it. ERP1 sends no `X-Frame-Options` or
`frame-ancestors` header anywhere, so same-origin framing works by default (checked live).

**Stripping ERP1's chrome inside the frame.** The ERP frame (`components/layout/app-shell.tsx`) marks its skip link, header, side menu and
phone bottom bar with `data-erp-chrome`, and the two module sidebars mark their "Home" link the same way. A tiny script in the root layout
(`app/layout.tsx`, via `next/script` `beforeInteractive`, source in `components/hr-link/embed.ts`) adds one `<style>` that hides those
elements **only when the page is in a frame and that frame is named `hr-embed`**. A normal visit, a print and a frame with any other name
are unaffected (unit-tested, and checked live: the same `/recruitment/admin` opened on its own has the header and menu). The script is in
the root layout on purpose: inside a nested layout React logs a development-only "script tag" warning on every soft navigation.

**The same page, the same checks.** The frame loads the same page with the same sign-in, so every permission check runs exactly as on a
direct visit. The tab is only *drawn* from ERP permissions (`GET /api/hr-link/access`, below); a person the checks refuse still gets the
module's own "No access" page even if the frame is forced open (checked live as the Manager and an Operator).

| HR Studio tab | Opens (framed) | Drawn for |
|---|---|---|
| Recruitment | `/recruitment/admin` | the module's own recruiter rule: Recruitment Admin (HR) or the ERP Admin (every department), or "Use Recruitment" plus at least one department they manage. "Use Recruitment" with no department opens nothing in the module, so it draws no tab. Even where HR Studio's own level (owner / HR / employee) would not have shown Recruitment. |
| Attendance admin | `/attendance/admin` | Attendance Admin (HR) and the ERP Admin (`attendance.admin` / `users.manage`) |

`GET /api/hr-link/access` answers `{ "recruitment": boolean, "attendanceAdmin": boolean }` for the signed-in person (both false signed out
or on any error; `Cache-Control: private, no-store`; nothing else in the answer). It calls the modules' own `assertRecruiter()` and
`assertAdmin()`. It is in the permission matrix's exempt list with the reason, and a matrix test checks the two flags for every default
and custom role, with and without a department, and signed out.

**A person with no HR Studio account at all** (HR Studio answers 403 "ask your administrator") but who is a recruiter or HR in ERP1 still
reaches the module: HR Studio's "No access" screen shows "Open Recruitment" / "Open Attendance admin" links to the module's own page.

### 2.1 HR Studio's own (native) recruitment screen: one switch

`components/hr-link/config.ts`, `HIDE_NATIVE_RECRUITMENT`:

* `true` (now): HR Studio's native Recruitment screen (its jobs and candidates) is hidden and the Recruitment tab is the ERP1 module, so
  there is one recruitment system, not two. The native code, its API and the jobs and candidates HR Studio already holds are untouched
  (this demo's HR Studio has 2 jobs and 4 candidates in its sample workspace; they are simply not offered).
* `false`: the native tab is back exactly as the original, and the ERP1 module gets a tab of its own beside it, named "Recruitment module".

Change the constant and rebuild; nothing is stored.

### 2.2 HR Studio files touched (additive, listed in full)

* `components/hrstudio/App.tsx`: three imports (`useErpLinks`, `withErpTabs` and constants, a lazy `ErpEmbed`); one line
  `const erpLinks = useErpLinks();` before the early returns; the existing `allowed = navigation.filter(...)` is wrapped in
  `withErpTabs(..., erpLinks)`; two render lines for the two framed tabs; and on the "No access" screen the optional links above.
* `components/hrstudio/components/WorkspaceShell.tsx`: two entries (`attendanceadmin`, `recruitmentmodule`) in the `order` array that
  decides which tabs the bar draws.
* Nothing under `lib/hrstudio` for the link itself. (The later branding, payslip, people-import and optional-email work did touch a few HR Studio files, all
  listed in `ACDRI-PEOPLE-IMPORT.md` section 5; the optional-email ones are `lib/hrstudio/server/store.ts`, `validation.ts`, `app.ts`, `import-export.ts`,
  `lib/hrstudio/database/schema.sql`, and `components/hrstudio/components/{AccountViews,IDCardView}.tsx`, `modules/{EmployeesView,EmailHubView}.tsx`, `types.ts`, plus
  ERP1's own `lib/hrstudio/sso.ts`.) `components/hrstudio/components/modules/RecruitmentView.tsx` was edited earlier in this task for a
  superseded idea (an openings panel) and has been put back exactly as it was (no diff against the branch). `npm run test:hrstudio`: 45/45.

Behaviour change to know about: with the native screen hidden, an HR Studio "HR Manager" (not owner) account that has **no** ERP
recruitment permission no longer sees a Recruitment tab (before, HR Studio showed them the native one). They have no ERP recruitment
rights, so by the rule "shows nothing to anyone else" they get nothing. Switch `HIDE_NATIVE_RECRUITMENT` off to bring the native tab back.

## 3. What is synced (Attendance to HR Studio, one way)

Library `lib/hr-link/` (all server code; `server-only`). HR Studio is only written through **its own functions**: `store.save`,
`attendanceData` (the date and clock fields in the company's time zone and its "overlaps another record" rule), `leaveDetails`
(chargeable days, paid or not, balance), `requireModule`. The actor is a fixed "Attendance module" actor with HR level, built like the
one HR Studio's integration-events path builds. No SQL is written into HR Studio's tables. Both of HR Studio's storage modes work, because it
goes through the same `Store` (the local SQLite file when `DATABASE_PATH` is set, otherwise its Neon schema), reusing the store HR Studio
already opened in the same process when there is one.

### 3.1 Attendance days

* **Which:** an Attendance day with a check-in **and** a check-out (the check-out action, and a day HR corrected by approving a
  regularization). An open day is not sent. A "planned" (future) regularization writes nothing, so nothing is sent.
* **Becomes:** one HR Studio `attendance` record with `source: "Attendance module"` and `externalId: "att:<att_attendance id>"`.
* **Idempotent:** the record is found by that externalId. Same times: nothing happens. Changed times (HR corrected the day): the **same**
  record is updated (version bumped). Never a second record.
* HR Studio's own rules apply to what arrives from outside: a period must be completed, end after start, up to 24 hours, not in the
  future; otherwise the day is skipped (`invalid-period`).

### 3.2 Leave

* **Approved, whole-day leave** becomes an **Approved** HR Studio `leaves` record, `source: "Attendance module"`,
  `externalId: "attleave:<att_leave_requests id>"`, with the days, `paid` and policy snapshot worked out by HR Studio's own `leaveDetails`,
  and a decision line "Approved in the Attendance module" (with the approver's remark).
* A request that later becomes **cancelled or rejected** removes the record, **only if its source is "Attendance module"** (a leave HR typed
  in HR Studio is never removed, even with a look-alike externalId; tested).
* **Skipped, with a trace** (nothing forced): half-day leave (HR Studio leave is whole days only); an Attendance leave type with no
  HR Studio leave type **of the same name** (case and end spaces ignored; no type is ever created, renamed or guessed); a request that
  overlaps a pending or approved HR Studio leave for the same dates; a request HR Studio's own rules refuse (for example not enough balance
  under its paid policy; the reason is traced).
* **Why exact names:** the two models can be mapped only by name and whole days. Attendance has Casual Leave, Sick Leave, Privileged
  Leave and Comp-off; HR Studio's leave types are free text per company (a new workspace starts with Casual Leave, Sick Leave, Earned
  Leave; the demo has Casual, Sick, Earned, Unpaid). See the decisions (section 9).

### 3.3 Matching people (never creating anyone)

`app_users.email` equals the HR Studio employee's `email`, compared trimmed and case-insensitive, and the employee's status must be
`Active`. **An HR Studio employee's email is optional** (since 2026-12-17, `ACDRI-PEOPLE-IMPORT.md` section 4.4): an employee with an empty email is
**never matched**, by anyone, and an ERP person with an empty email matches nobody (skipped as `no-email`), so two employees without an email can never
be mixed up and nothing is synced to them until an email is filled in. The sync **never creates** an HR Studio employee, account, workspace or leave type, and never overwrites a record it did not
write. Skipped (never an error to the person) and traced:

| Reason | When |
|---|---|
| `no-email` | the ERP person has no email |
| `no-employee` | no HR Studio employee has that email (an employee without an email never counts) |
| `inactive-employee` | the employee is not Active |
| `other-employee` | the HR Studio record with that externalId belongs to someone else |
| `overlap` | the period overlaps another HR Studio attendance record (or leave) |
| `invalid-period` | not a completed period of up to 24 hours that has ended |
| `half-day`, `no-leave-type`, `refused` | leave, as above |
| `no-workspace` | HR Studio has no workspace for this company yet (an Admin opens HR Studio once to create it) |
| `module-off` | the Attendance and leave module is switched off in HR Studio |
| `store-unavailable`, `error` | HR Studio's database cannot be opened, or something else failed (the server log has the detail) |

**Which workspace:** on the demo site (`DEMO_MODE=true`) the HR Studio sample workspace `mccia-demo` when it exists, otherwise the company
workspace `erpone` (the one HR Studio creates for the ERP Admin). A workspace is never created by the link.

### 3.4 The visible trace (ERP Activity log), aggregated

Area **Attendance**, action **"HR Studio sync skipped"**, a plain sentence naming the person and what to do ("no employee in HR Studio has
their email (x@y). Add the employee in HR Studio with the same email, then run the sync again."). Written **once per quiet period**, so it
cannot flood the log: a person-level condition (`no-email`, `no-employee`, `inactive-employee`) once per **7 days** per person; an item
condition (`overlap`, `invalid-period`, `half-day`, `no-leave-type`, `refused`, `error`, `other-employee`) once per day per day/leave; a
global one (`no-workspace`, `module-off`, `store-unavailable`) once per day in total. A run of the retry script writes one line "HR Studio
sync run" with the totals. Nothing in the log contains more than names and the reason.

### 3.5 It never breaks or slows an Attendance action

The hooks are one line each, after the save has succeeded: `scheduleAttendanceSync` after the check-out update and after a regularization is
applied; `scheduleLeaveSync` after a leave is approved and after an approved leave is cancelled
(`lib/attendance/checkin.ts`, `approvals.ts`, `leave.ts`). They queue the work with Next's `after()`, so it starts when the answer has gone;
the work is loaded only when it runs, has a **20 second** time box, and catches and traces everything. Outside a web request (a script, a
test without `after()`) scheduling is a silent no-op. Tested with the real actions: check-out, regularization approval, leave approval and
cancellation all succeed with HR Studio's database down, and the queued sync never rejects.

### 3.6 Retry and backfill

`npm run hr-link:sync -- [--from YYYY-MM-DD] [--to YYYY-MM-DD] [--user <app_users.id>] [--only attendance|leave] [--dry-run] [--list]`
(`scripts/hr-link-sync.ts`, library `lib/hr-link/backfill.ts`). Sends everything not in HR Studio yet (days and leave from before the link
existed, items skipped earlier because the employee or workspace was missing), updates what changed and takes out leave that was withdrawn.
Idempotent: a second run reports everything as "already there". `--dry-run` does every check and writes nothing (no HR Studio record and no
Activity log line). It never creates an employee. **There is no timer:** the attendance reminder cron (every 15 minutes) is not reused,
because each run would have to open HR Studio; retry is by this script, by hand.

## 4. Why no table, no migration, no environment variable

The link is derived: HR Studio's `externalId` carries the Attendance row's id, so "is it there already" is a lookup in HR Studio. No
Attendance or ERP table changed, `drizzle/` is untouched, and the link reads the same `DATABASE_URL` and `DATABASE_PATH` the app already
uses.

## 5. Files

New: `lib/hr-link/` (`rules`, `context`, `hr-store`, `attendance-sync`, `leave-sync`, `backfill`, `schedule`, `trace`, `access`, `types`,
`demo-link`, `employee`), `components/hr-link/` (`ErpEmbed`, `embed`, `tabs`, `useErpLinks`, `config`), `app/api/hr-link/access/route.ts`,
`scripts/hr-link-sync.ts`, `scripts/hrstudio/link-demo.mts`, `db/demo-hr.ts`, tests `lib/hr-link/*.test.ts`, `tests/hr-link.db.test.ts`; for Add to HR Studio (section 8): `lib/hr-link/employee.ts`, `components/recruitment/HrStudioButton.tsx`, `tests/hr-link-employee.db.test.ts`.

Changed: `app/layout.tsx` (the script), `components/layout/app-shell.tsx` (`data-erp-chrome` attributes), `components/layout/nav.ts`
(Recruitment entry removed), `components/recruitment/RecSidebar.tsx` and `components/attendance/shell/AttNav.tsx` (the Home link marked),
`lib/attendance/{checkin,approvals,leave}.ts` (the hooks), `db/demo-users.ts` (calls `setUpDemoHr`), the two HR Studio files in 2.2,
`package.json` (two scripts), `tests/permission-matrix.db.test.ts`, `lib/attendance/attendance.test.ts` (the isolation test now allows the
link and the demo data). For Add to HR Studio: `lib/recruitment/actions/admin.ts` (two actions), `lib/recruitment/validation.ts` (`hrStudioInput`),
`components/recruitment/CandidateActions.tsx` (the button, on a hired candidate), the candidate page `app/(app)/recruitment/admin/candidates/[id]/page.tsx`
(the badge and the flag), `components/recruitment/PipelineBoard.tsx` and `app/(app)/recruitment/admin/pipeline/page.tsx` (the badge on a card),
`lib/hr-link/context.ts` (`openWorkspace`) and `lib/hr-link/rules.ts` (department match, joining date); `tests/recruitment.db.test.ts` is unchanged by it.

## 6. Demo data

`npm run db:reset` (and `db:seed` on an empty demo database) now also runs `db/demo-hr.ts` after the demo users exist. It touches only the
modules' people and pipeline rows (never Attendance settings, shifts, leave types or holidays), and is skipped quietly when the module tables
are not in the database:

* **Attendance People:** Sunita Joshi (Manager) is the reporting manager of Neha, Vikram, Meera, Amit, Rohan, Priya and Sanjay; the
  Demo Admin is HR (holds `attendance.admin`); Sunita and the Board Member report to HR. Designations and joining dates are set.
* **Attendance:** the last five working days of punches for the ten demo people who can sign in (in the office, an occasional late day),
  three people (Neha, Vikram, Sanjay) already checked in today when it is past 10:15 India time, one **approved** leave (Amit, Casual Leave,
  next Tuesday to Wednesday) and one **pending** leave (Neha, Sick Leave, for Sunita to approve). Meera, Amit, Rohan and Priya are left
  not-in so a demo user can check in. Every default role has `attendance.use`, so every demo user is a member (the permission matrix checks
  this; Ravi Contract has no sign-in, so is not).
* **Recruitment:** the department Production, the open job "Production Engineer" with its application form (public token
  `localdemo-production-engineer-form`) and three candidates (Aarav Joshi new 78, Neha Rane shortlisted 86, Vikram Shah screening 41). The
  reset replaces these each time (the module tables have no foreign key to the ERP's users, so a reset would otherwise leave them pointing at
  people who no longer exist).

**HR Studio side (demo only).** `npm run hrstudio:demo-link` (`scripts/hrstudio/link-demo.mts`, library `lib/hr-link/demo-link.ts`):
adds one sample employee `<Name> (Demo)` for each ERP demo person who can sign in, **with the same email** (through HR Studio's own
`validateRecord` and store, so the match by email works), adds the leave types "Casual Leave" and "Sick Leave" (12 and 8 days a year, paid)
to the sample workspace, then runs the sync. Idempotent; it refuses to run unless `DEMO_MODE=true` and the workspace is the sample
workspace with its demo access list. The existing eight sample employees (`...@mccia-demo.example`), their names and the HR Studio demo
builder were **not** changed (its own safety checks depend on them).

Order for a demo database: `npm run db:reset`, `npm run hrstudio:demo-create`, `npm run hrstudio:demo-populate`, `npm run hrstudio:demo-link`.

Does the demo's HR Studio match the ERP demo emails on its own? **No**: ERP demo users are `<first>.<last>@demo.erpone.example`, HR Studio's
sample employees are `@mccia-demo.example` with different names. That is why the link step above exists.

## 7. Limits

* One-way. Nothing HR types in HR Studio flows back; Attendance remains the source for those days and that leave.
* Leave counts can differ between the two: Attendance counts days by its own calendar (weekly offs, holidays, comp-off), HR Studio by its
  own (weekends and holidays of its workspace). Inside HR Studio, its number governs (payroll deducts approved **unpaid** leave from
  HR Studio's record).
* HR Studio keeps its own leave balance; the synced leave counts against it. A paid policy with too little balance refuses the leave
  (skipped and traced), so HR Studio's balances should be set up before leave is synced.
* Employees whose HR Studio status is "On Leave", "Suspended" or "Terminated" are not Active, so they are skipped.
* In the demo, an employee-level "Try it as" account in HR Studio is a fixed sample employee (not the ERP person who is signed in), so a
  demo employee sees their own punches in Attendance, and HR or the Admin sees everyone's in HR Studio.
* HR Studio shows no "source" column; the source is in the record and the Activity log.
* The frame is same-origin only. An ERP session that ends while a tab is open shows ERP1's sign-in page inside the frame.

## 8. Add to HR Studio: a hired candidate becomes an HR Studio employee

Built after the first version of this task stopped for decisions. The owner's instruction was "go ahead and build Add to HR Studio"; the
questions were answered with the defaults below (a) to (h). **`hired` still only sets the status**; this is a separate, explicit button.

**Where.** On a candidate's page in Recruitment (so, also inside HR Studio's Recruitment tab), in the top-right buttons, **only when the candidate is
`hired`** and the person is HR (`recruitment.admin`) or the ERP Admin (`users.manage`), and the candidate is not yet in HR Studio. Nowhere else.
Once the candidate is in HR Studio the page shows an **"In HR Studio"** badge instead of the button, and the same badge is on the candidate's card
in the Hired column of the Pipeline. The badge is computed on each page view by looking at HR Studio's employees by email (no table, nothing
stored), and only HR and the Admin are shown it (a department manager is not told who is on HR Studio's books).

**The dialog.** It reads HR Studio and shows either "Already in HR Studio as X" (nothing to do), a plain "HR Studio could not be reached / has no
workspace yet" message, or two fields: the HR Studio department and the joining date. Success or failure is shown in the dialog itself; the page
behind is redrawn when the dialog is closed.

| | Decision (as implemented) |
|---|---|
| (a) Department | HR chooses, from **HR Studio's own list**. The one whose name equals the candidate's Recruitment department (case, spaces at the ends and repeated spaces ignored) is pre-selected; with no equal name nothing is pre-selected and HR must pick. The server refuses a department that is not in HR Studio's list. **No department is ever added to HR Studio.** |
| (b) Salary | Not mapped. The salary figures are sent as 0 (HR Studio's validation needs numbers); HR sets pay in HR Studio afterwards, **and payroll for this person is empty until then**. The offered amount is not shown in the dialog (the candidate page already shows it in the Offers section). |
| (c) Who | ERP Admin or `recruitment.admin` only, not department managers. The action calls Recruitment's `assertGlobal()` (exactly those two permissions, the same door as Recruitment's Settings) **on the server**, and then checks the candidate is `hired` and in the person's departments. Listed in the permission matrix for every default and custom role and signed out. (The brief said "assertAdmin"; that name is Attendance's check, `attendance.admin`, which is not what was meant, so Recruitment's own HR check is used.) |
| (d) Joining date | The joining date of the candidate's **accepted** offer; else the day of pressing (India's date). Editable in the dialog; must be a real date. |
| (e) Everything else | HR Studio's own defaults for a new employee (it fills worker type, pay basis and so on itself in `employeeExtras`; branch, manager and cost centre empty; status Active). Designation = the job's title; Contact = the candidate's phone (HR Studio requires one, and the application form always has one); name and email from the application (email lower-cased, as HR Studio stores it). The dialog asks only for what HR Studio requires and has no default for: the department and the joining date. If HR Studio has a **required custom field** (Settings), its own validation refuses the employee and its message is shown ("... is required"); nothing is saved, and the person has to add the employee in HR Studio itself or un-require the field. |
| (f) Workspace | The same rule as the Attendance sync: the demo workspace on the demo site if it exists, else the company workspace `erpone`; never created. |
| (g) How | HR Studio's own path for adding an employee (the one behind its Employees screen: `validateRecord` then `store.save`, with an HR-level actor named "Recruitment module"), inside one store transaction together with the "already there?" check. **Idempotent:** an HR Studio employee with the same email (trimmed, any case, **any status**, so also a Terminated one) means "Already in HR Studio" and nothing is changed or duplicated, also when two people press at once. An HR Studio employee **without** an email is never "already there" for anybody, and a candidate with a blank email is refused with a plain message (this button never creates an employee without an email; the candidate's email is the identity the Attendance sync matches on). **No HR Studio login account is created** (HR Studio's Settings & access does that). Afterwards, if the same email is an ERP1 user with Attendance history, the Attendance sync is run once for that person (best effort, never fails the action). |
| (h) Trail | ERP Activity log, area "Recruitment", action "added to HR Studio" (who, department, joining date, and the Attendance sync result), plus a line on the candidate's Timeline. "Already in HR Studio" writes nothing. HR Studio's own audit gets "Created employees" by "Recruitment module", and HR Studio's own "Employee created" history line. |

**Things to know.**
* **HR Studio does not delete employees that have history** ("Other records or an account reference this item. Keep the record and change its status
  instead."), and every new employee gets an "Employee created" history line, so an employee added by mistake can be ended (status
  Terminated), not removed. The dialog says so. (For the live check below, the test employee was removed straight from the local sample database.)
* The employee record has no photo, no onboarding profile and no bank details; HR Studio's onboarding asks the person for those.
* HR Studio has no "source" field on employees; the source is in its audit line and in the ERP Activity log.
* A department manager never sees the button, the badge or HR Studio's employee list. The server action refuses them as well.

## 9. Decisions for the owner to confirm

1. **Leave type mapping.** Exact name only, nothing invented (section 3.2). The demo needed two types added to HR Studio's sample workspace to
   show it. For a real company: rename HR Studio's types to Attendance's (or the other way), or approve a mapping table (for example
   Privileged Leave to Earned Leave, Comp-off to none).
2. **Half-day leave** is not sent (HR Studio has no half days). Alternative: send nothing, as now, or send a whole day (wrong for payroll).
3. **Balances:** HR Studio checks its own balance for a paid leave. Either set HR Studio balances to match, or let the link refuse (as now).
4. **Which workspace:** the demo workspace on the demo site, the company workspace `erpone` otherwise.
5. **Recruiter visibility rule:** "Use Recruitment" alone (no department) draws no tab, because the module itself shows such a person nothing.
6. **The switch** `HIDE_NATIVE_RECRUITMENT` (section 2.1), and that an HR Studio HR Manager without ERP recruitment rights loses the native tab.
7. **Retry by script only** (no cron), and the 7-day / 1-day quiet periods for the Activity log.
8. **Add to HR Studio (section 8):** built with the coordinator's defaults (a) to (h). To confirm: pay left at 0 until HR sets it (payroll shows nothing
   for the person meanwhile); who may press it (Recruitment Admin or ERP Admin only); the badge shown to those two only; and that an employee
   added by mistake can only be ended in HR Studio, not deleted.

## 10. Permission matrix (who sees and reaches what)

ERP1's default roles: only **Admin** holds `attendance.admin`, `recruitment.admin`, `recruitment.use` and `users.manage`; every other default role holds
`attendance.use` only. A company makes its own "HR" role with `attendance.admin` and `recruitment.admin`, and department managers with
`recruitment.use` plus a department in Recruitment > Settings. The matrix test (`tests/permission-matrix.db.test.ts`) runs the access flags and the
two "Add to HR Studio" actions for every default and custom role, with and without a department, and signed out.

| Person | Main menu "Attendance" | Main menu "Recruitment" | HR Studio "Attendance admin" tab | HR Studio "Recruitment" tab | `/recruitment/admin` by URL | `/attendance/admin` by URL | `GET /api/hr-link/access` | "Add to HR Studio" on a hired candidate |
|---|---|---|---|---|---|---|---|---|
| ERP Admin (`users.manage`) | yes | no entry (moved) | yes | yes | all departments, plus Settings | yes | `{recruitment: true, attendanceAdmin: true}` | yes |
| HR (`attendance.admin` + `recruitment.admin`) | yes | no entry | yes | yes | all departments, plus Settings | yes | both true | yes |
| Department manager (`recruitment.use` + department) | yes | no entry | no | yes (their departments only) | their departments only | "No access" | `{true, false}` | no: no button, no badge, the action refuses |
| `recruitment.use`, no department | yes | no entry | no | no (the module shows nothing to them) | "No access" | "No access" | both false | no |
| Any other role (`attendance.use` only) | yes | no entry | no | no | "No access" | "No access" | both false | no |
| Signed out | n/a | n/a | n/a | n/a | sign-in | sign-in | 401 | refused with the sign-in message |

The tabs are drawn from `GET /api/hr-link/access`, which asks the modules' own `assertRecruiter()` and `assertAdmin()`; the frame loads the
module's own page, so the page's checks run again and a refused person gets the module's "No access" page even if they force the frame
open. HR Studio's own levels (owner, HR manager, employee) still decide the rest of HR Studio; the two extra tabs follow ERP permissions
and not the HR Studio level, so an ERP recruiter whose HR Studio level is "employee" still sees the Recruitment tab. "Add to HR Studio" is
checked on the server by Recruitment's `assertGlobal()` (`recruitment.admin` or `users.manage`), whatever the page showed.

## 11. Verification (2026-12-17, local)

| Check | Result |
|---|---|
| `npx tsc --noEmit -p .` | 0 errors |
| `npx eslint` on the files this task created or edited (including the two HR Studio files) | 0 problems |
| `npx vitest run --project unit` | 395 pass, 2 fail: `lib/data-loaders.test.ts` (Windows line-ending scan of files this task did not touch; fails without the branch's changes too, as documented in `RECRUITMENT-PARITY.md`). `lib/hr-link/*.test.ts` 38 of 38 (rules 27, tabs 8, demo data 3); `lib/attendance` 160 of 160 |
| `tests/hr-link.db.test.ts` (own test database, in-memory HR Studio store) | 35 of 35 |
| `tests/hr-link-employee.db.test.ts` (Add to HR Studio, same kind of test) | 18 of 18. Loosening the admin check, the `hired` check and the "already there" check made 4 tests fail; restored |
| Full `npx vitest run --project db` on one fresh test database | 277 pass, 2 fail, both already known and not from this task: `permission-matrix` "every route is listed" (only the five methods of the HR Studio route `app/api/hr/[[...path]]`, which are not in the matrix list) and `bookings` "accepting a quotation with 3 services" (a hard-coded past date). The Attendance, Recruitment, demo-mode, users, hr-link and Add-to-HR-Studio files all pass; the matrix's Recruitment-actions test lists and checks the two new actions for every default and custom role and signed out |
| `npm run test:hrstudio` | 45 of 45 |
| `npm run build` | exit 0, TypeScript ok, `/api/hr-link/access` listed |
| Live on :3600 (Playwright, system Chrome) | Section 2 and the parity files for the tabs, sync and permissions. Add to HR Studio, live in the demo: Admin moved the candidate Neha Rane to Hired the normal way (button not there before, there after), opened the dialog (HR Studio's five departments, none pre-selected because Recruitment's "Production" has no equal there, joining date today, Add disabled until a department is chosen), added her as Operations: success message in the dialog, badge "In HR Studio" on the page and on the Pipeline card, button gone, one employee in HR Studio (designation "Production Engineer", contact = her phone, pay 0, Active, Permanent, Monthly) and no new HR Studio login; no browser console errors. With the Manager role made a department manager for the test: the candidate page and Pipeline showed no button and no badge. Operator Rohan: "No access". The test rows were then undone, see below |

**Found and fixed while checking live:** the action first redrew the candidate's page behind the dialog (`revalidatePath`), the page then dropped the
button because the person was now in HR Studio, and the dialog with its success message went with it. The action no longer revalidates; the
dialog redraws the page when it is closed.

**Found and fixed by the full database run:** `tests/recruitment.db.test.ts` assumed a database with no other Recruitment rows and no other
holder of `recruitment.admin`. On a shared test database the demo-mode test leaves the demo users and (since this task) the demo department
"Production". The test's cleanup now clears every Recruitment department, and its recruiter check only counts its own people. The module code
was not at fault. (`tests/recruitment.db.test.ts` is a test file; nothing else changed.)

**Not tested:** `HIDE_NATIVE_RECRUITMENT = false` in a browser (tab list is unit-tested); a live "Use Recruitment" plus department manager seeing
the Recruitment tab (matrix test only); the "Open Recruitment / Open Attendance admin" links on HR Studio's "No access" screen; the dialog's
"Already in HR Studio" and error messages in a browser (DB tests only); an employee-level HR Studio view of one's own record in the demo (those
accounts are fixed sample employees); the real company workspace `erpone` end to end in a browser (DB tests with an in-memory store); a deployed
(Vercel) run; real phone, email, Blob and Google features, as in the two parity files.

**Stand-ins and leftovers in the local demo.** From the Attendance checks: Meera Iyer's check-in today was moved 8 hours earlier (declared, to open
the 7.5 hour check-out gate) so that a real check-out could be driven in the browser; her attendance row for today and the HR Studio record it made
remain; the Manager approved Neha Rane's pending Sick Leave live, so in the demo that leave is now approved (and in HR Studio). From Add to HR
Studio: the demo candidate Neha Rane was moved to Hired and added to HR Studio three times while the dialog was being fixed. Undone afterwards:
the HR Studio employee and its history line were removed directly from the local sample database (`var/hrstudio.sqlite`; HR Studio itself will
not delete an employee that has history), her status was set back to Shortlisted, and the Manager's temporary department-manager rows were
deleted. **Not removed, on purpose:** the ERP Activity log lines of those checks (area Recruitment: one "Moved 1 candidate to Hired" and three
"added to HR Studio", and some "Signed in" lines), Neha Rane's Timeline lines (moved to Hired, "email not set up", three "Added to HR Studio"), and
a few HR Studio audit lines for records that no longer exist. A `db:reset` followed by `hrstudio:demo-link` brings the demo back to its starting
state and clears those lines.

## 12. Later work on HR Studio for AutoCluster (see ACDRI-PEOPLE-IMPORT.md)

Branding (no third-party name or logo shown in HR Studio), an editable payslip for owners and HR, and the import of the website's Who's Who
(15 departments, all 42 people; the 18 who only have a shared mailbox are created with an empty email) and **HR Studio's optional employee email** are described
in `ACDRI-PEOPLE-IMPORT.md`: what changed, which HR Studio files were touched, how to run the import against Neon later, the one-line SQL for an
already-created Postgres schema, the leftovers and the decisions to confirm.

## 13. HR Studio as the centre: the "ERP modules" tab (2026-12-18)

The owner asked for HR Studio to act as the centre for all the other modules, with every module's data tied to it. Two things were built, both
additive, with no table, no migration and no environment variable.

**The tab.** HR Studio's tab bar gets **ERP modules** (right after Overview) for Attendance Admin (HR) and the ERP Admin (the same door as the
Attendance admin tab; `GET /api/hr-link/access` now answers a third flag, `hub`, equal to `attendanceAdmin`). It frames the ERP page `/hr-hub`
(`app/(app)/hr-hub/page.tsx`, framed like the Recruitment and Attendance admin tabs, so it has the same sign-in and the same checks as a direct visit).
The page has three parts:

1. **Module cards** with live headline numbers and an Open link: HR Studio (employees, departments, with an ERP login, in ERP but not in HR Studio),
   Attendance (in office / remote / on leave / not in yet today, leave requests waiting), Recruitment (open jobs, candidates in progress, hired, hired
   but not yet in HR Studio; only for recruiters), CRM (open enquiries, without an owner, won this month; only with "View CRM") and Planning (jobs to
   plan, planned, running, on hold; only with "View Planning").
2. **People across modules**: one row per HR Studio employee with what the other modules know about them: ERP login, Attendance today, this month's
   present / absent / late / leave (Attendance's own tally, `monthlyReport`), approved leave days this year, open enquiries they own, open jobs they
   operate and machine time this month. CRM and Planning columns exist only for a viewer who may see those modules.
3. **In ERP, not in HR Studio**: ERP logins and team members (shop-floor operators) that no HR Studio employee claims, each with an **Add to HR Studio**
   row (designation, phone, department from HR Studio's own list, joining date). Nothing is created until Add is pressed; no HR Studio login and no pay
   are set (HR does that in HR Studio). A person without an email can be added; "already there" is then decided by the same name among employees
   with no email (`AddInput.allowBlankEmail`, used by this tab only; the hired-candidate button still refuses a blank email).

**How an employee is tied to ERP records** (`lib/hr-link/hub-rules.ts`, unit-tested): the same email (case and spaces ignored) first; otherwise the
same name, but only when that name is unique among HR Studio's employees AND among ERP's people, so two different people with a common name are
never joined. An ERP record belongs to at most one employee. A login brings its team member along (CRM assignee and Planning operator).

**Read only.** The page and `lib/hr-link/hub.ts` read the modules; every module is read in its own try/catch, so a site where a module's tables are
not set up shows "not set up" on that card and nothing else breaks. If HR Studio itself cannot be opened, the module cards stay and the people list
is replaced by a plain message. The only write is Add to HR Studio, through `lib/hr-link/employee.ts`, the one function every other way of adding an
employee uses (HR Studio's own validation decides).

**Files:** `lib/hr-link/{hub.ts, hub-rules.ts, hub-actions.ts}`, `components/hr-link/HubAddRow.tsx`, `app/(app)/hr-hub/page.tsx`; changed
`components/hr-link/{tabs.ts, useErpLinks.ts}`, `components/hrstudio/App.tsx` (import and one render line), `.../WorkspaceShell.tsx` (one entry in
`order`), `lib/hr-link/{access.ts, types.ts, employee.ts}`, `app/api/hr-link/access/route.ts`, `lib/areas.ts` (the no-access page's name for the
address). **Tests:** `lib/hr-link/hub-rules.test.ts`, `tests/hr-link-hub.db.test.ts`, the tab test and the access-matrix test.

**What it does not do (decisions for the owner):** it does not copy HR Studio people into CRM's or Planning's team list (a name appears there only
if it is already a team member), it does not create ERP logins from HR Studio employees (Settings > Users does that), and it shows no per-person data
from Quotations, Orders, Customers or Inventory (they have no person column that means "this employee did this").

## 14. Payslip logo (2026-12-18)

The payslip header shows the AutoCluster logo (the picture the official website serves, stored unchanged in
`public/hrstudio/branding/autocluster/logo.png`, source URL, size and SHA-256 in `sources.json` there) instead of the letter tile. It is served from
this site so Download PDF and Download Image can draw it into the file. Tested in `tests/hrstudio-acdri/payslip.test.ts`.

## 15. Getting HR Studio, Attendance and Recruitment working on the live site (2026-12-18)

Before this, the live site had the code but not the database side: Attendance and Recruitment had no tables, HR Studio's own database was not
created, so HR Studio said "The HR Studio database is not connected yet" and `/api/public/jobs` answered 500. The owner asked for them to be live,
without having to send environment files, so the **production build now prepares the database itself**.

`vercel.json` `buildCommand` runs `scripts/vercel-hr-setup.mts` before `next build` (after Events' own database script, when both are present).
It does nothing outside a Vercel *production* build (not on a computer, not in a preview). It reads the database address from the environment
(`DATABASE_URL_UNPOOLED`, else `DATABASE_URL`), never prints it, and stops the build with a plain message if anything fails (so a half-set-up
version is never promoted).

1. **ERP tables** (one transaction): `drizzle/attendance/0001`, `0002` and `drizzle/recruitment/0001`, `0002`: the `att_*` and `rec_*` tables,
   `hr_notifications`, the seeds (default shift, four leave types, settings) and the permissions for the default roles (`attendance.use` for
   every role, `attendance.admin` and the two recruitment permissions for Admin only). Every statement is IF NOT EXISTS / duplicate_object /
   ON CONFLICT DO NOTHING; nothing existing is altered, dropped or overwritten. Roll back with the two `*.rollback.sql` files.
2. **HR Studio's schema** (`hrstudio`, one transaction, the same `schema.sql` that `hrstudio:setup-database` runs) but **without** that command's
   fictional sample workspace and demo accounts.
3. **The company workspace** (`erpone`, named from the organisation profile, HR Studio's own starting settings, **no account**: the first ERP Admin who
   opens HR Studio becomes its owner, as before) and, **once**, the Who's Who (15 departments, 42 people; `lib/hrstudio-import/live-setup.ts`). It only
   imports into a workspace that has no employees and where the import has never run; so anything HR changes, adds or deletes in HR Studio is never put back
   by a later build. The 18 people the website lists with a shared mailbox have no email (see ACDRI-PEOPLE-IMPORT.md); joining dates are the import date; pay is 0.

**Tested:** `tests/hrstudio-acdri/live-setup.test.ts` on both of HR Studio's stores (SQLite and Postgres/PGlite: workspace made once with no account, 42 people and
15 departments, a second run writes nothing, an edit by HR survives, a workspace with its own people is left alone, the sample workspace is refused); the SQL
steps were run twice against a local database made to look like the live one (no Attendance or Recruitment tables): 28 tables created, seeds and permission rows
present, the second run changed nothing; skipped outside production; stops with no address. Not testable off Vercel: the connection to Neon itself (the build log
shows each step's result).

**Not done on purpose:** the demo data for Attendance and Recruitment (managers allocated, a week of punches, the sample job) lives in `db/demo-hr.ts` and
belongs to `db:seed`, which must not run against the live database. On the live site Attendance therefore starts empty: people check in, HR allocates managers
in Attendance > People. **Remove** `scripts/vercel-hr-setup.mts` and its part of `buildCommand` once the tables are in the database for good.

## 16. Attendance geofence: the Auto Cluster campus (2026-12-18)

Attendance already measured phone check-ins against an office location and radius (`att_settings` row `config`, key `office`), but the ERP ships with none
set, so every phone check-in was "remote". The owner shared the Google Maps place **Auto Cluster Development & Research Institute, MIDC, Chinchwad,
Pimpri-Chinchwad 411019**, and wanted it to be the geofence.

* **The location:** `lib/attendance/office-seed.ts` `ACDRI_OFFICE` = 18.638663, 73.801557, radius 300 m (Attendance's own default). The pin comes from
  Google's map page for that place (18.6386626, 73.8015567) and agrees within about 11 m with OpenStreetMap's "Auto Cluster Exhibition Centre"; the map
  centre that is in the short link's page (18.5368576, 73.8295808) is Pune's default view, 11 km away, and is **not** the office (a unit test pins this).
* **On the live site:** the production build's setup script (section 15, step 1, same transaction) calls `seedOfficeIfUnset`, which **only fills an empty
  location** (none set, or 0, 0) and touches nothing else in the settings row. An office HR chose in Settings is never overwritten, and a second build
  changes nothing. The build log says which happened ("the office location was empty, so it was filled in" / "an office is already set (...), so it was left alone").
* **In Settings** (Attendance > Admin > Settings > Office location): paste a Google Maps address that has coordinates (or the "lat, lng" pair from a right-click),
  or press "Use my current location" while at the office; "Check on Google Maps" opens the point; Save keeps it. A short `maps.app.goo.gl` link carries no
  coordinates, so the form says to open it and paste the address bar instead (`lib/attendance/office-location.ts`).
* **How a punch is judged (unchanged):** within the radius of the office, allowing half of the phone's reported accuracy (at most 100 m), is "in office";
  otherwise "remote" with the area name; the office Wi-Fi's public IP also counts as in office. Check-ins are never refused for being outside.
* **Tested:** `lib/attendance/office-location.test.ts` (11: link formats, the campus pin vs OpenStreetMap, 0/250/600 m, central Pune is remote),
  `tests/attendance-office-seed.db.test.ts` (4, real Postgres, rolled back: filled, rest of the row kept, never overwrites, idempotent); the setup script run twice
  on the simulated-live database; in Chrome on :3601 (paste a link, a short link, "Use my current location", Save, reload) and two real check-ins: someone ~65 m from
  the campus pin was recorded **in office**, someone in central Pune **remote** (11,699 m, "Model Colony, Pune").

## 17. Giving the HR Studio people ERP access (2026-12-18)

HR Studio holds the 42 Who's Who people (section 12/15), but until now no other module knew them: ERP modules know people as an *ERP person* (a team member
for CRM/Planning plus an app user for Attendance and sign-in), and HR Studio only ever linked to ERP people that already existed (by email).
The "ERP modules" tab now has **"ERP access for HR Studio people"**: one button that makes the missing ERP people.

* **Who gets what** (`lib/hr-link/access-rules.ts`, pure and unit-tested): for each employee with no ERP record (same email, or a name only one person has => "already in ERP",
  left exactly as it is): Active + an email of their own => **sign-in** (team member + app user + Better Auth account, **Staff** role, temporary password, must change it at first
  sign-in); Active + no usable email (the 18 the website lists with a shared department mailbox) => **name-only** ERP person (no sign-in, no role; an Admin switches it on in
  Settings > Users once they have their own email); not Active => skipped; an email already used in ERP, a name that clashes with an ERP person that could not be matched
  safely, or two employees with the same name/email => skipped with the reason shown. Nothing invents an email or shares one login.
* **The Staff role** is made on first use if the site has none (`ensureStaffRole`): **Attendance use only** (check in/out, own leave and history). An existing role called
  Staff is used as it is. It is not one of the default roles, so seeds and the permission matrix are unchanged. CRM, Planning, Inventory etc. stay closed: an Admin gives
  the person that role in Settings > Users, and they then show in that module's pickers (the pickers list people by role: `peopleWith`).
* **Who may press it:** the ERP Admin (`users.manage`), like the Users page; HR (Attendance Admin) sees the numbers only. The action `giveErpAccessAction` returns the temporary
  passwords **once** (never stored, never written to the Activity log); the screen offers them as a CSV. One Activity log line per person ("Added X from HR Studio ...").
* **Safe to press again:** the second press finds everyone and makes nobody twice. A sign-in that fails leaves no half-made person (the team member made first is removed).
* **Tested:** `lib/hr-link/access-rules.test.ts` (9), `tests/hr-link-access.db.test.ts` (5, real Postgres + Better Auth: the temp password signs in, Staff has only
  attendance.use, name-only cannot sign in, existing people byte-for-byte unchanged, second run nothing, failure cleanup, the action's door, Activity log has no password, the
  overview numbers); in Chrome on :3601 with the real 42: 24 sign-ins + 18 name-only created, 24 rows in the CSV, a new person signed in, was sent to change the password,
  saw only Attendance (CRM, Planning, Users, Attendance Admin and the HR overview answered "No access"), and the section then reads 0 / 0 / 42 already in ERP.
* **On the live site** an ERP Admin presses the button once after the HR modules are live; the 42 are then in Settings > Users. Nobody but that Admin sees the passwords.
