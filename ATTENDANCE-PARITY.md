# Attendance: parity checklist against the MCCIA App Hub

> In this version (the "Attendance:" pull request into main) Recruitment is not included, and the database part is `db/manual/2026-12-attendance.sql` (see the note at the top of HR-LINK-INTEGRATION.md). Mentions of Recruitment below describe the original branch.

This lists every App Hub Attendance screen, action and route, what it became in ERP1 (branch `feature/apphub-hr-modules`, port 3600), and what was actually checked. Nothing is marked PASS unless it was run. Date of the checks: 2026-12-17. How the port was done is in `ATTENDANCE-INTEGRATION.md`.

Evidence codes used below:

| Code | Meaning |
|---|---|
| UI | Driven in a real browser (Playwright, system Chrome) against ERP1 on :3600, signed in as the named person |
| HTTP | Page or API fetched over HTTP as each role (dev server :3600, and again on a production build served with `next start`) |
| DB | The library code behind the action ran in `tests/attendance.db.test.ts` against a real Postgres test database (12 tests, 117 checks) |
| UNIT | `lib/attendance/attendance.test.ts` (160 tests, pure rules, no database) |
| PERM | `tests/permission-matrix.db.test.ts`: the action or route was called as every role and signed out, and had to be allowed or refused as expected |
| CMP | Compared side by side with the untouched original running on :3500 |
| NOT TESTED | Not exercised; the reason is given |

Status words: PASS (run, behaved as expected), NOT TESTED (not run), FAIL (none at the end; defects found on the way were fixed and re-run).

Important limit on what "DB" means: the DB test calls the functions the server actions call (`lib/attendance/*.ts`), not the action wrappers. The wrappers (permission check, "signed out" message, validation) are covered by PERM for all 36 actions, and by UI where listed.

## 1. Totals at the end

| Check | Result |
|---|---|
| `npx tsc --noEmit -p .` | 0 errors |
| `npx eslint` on all Attendance files, the two test files, and the existing ERP files that were edited | 0 problems |
| `npx vitest run --project unit` | 27 files pass, 1 fails (`lib/data-loaders.test.ts`, 2 tests, a Windows line-ending scan; not an Attendance file and it fails without this branch's changes too). 320 tests pass, 2 fail. `lib/attendance/attendance.test.ts`: 160 of 160 pass |
| `tests/attendance.db.test.ts` (own test database) | 12 of 12 pass, 117 checks, leaves no rows behind (checked) |
| `tests/permission-matrix.db.test.ts` (own test database) | 5 of 6 pass. The one failure, "every route is listed", is only about the HR Studio route `app/api/hr/[[...path]]` (commit 26906e1), which is not in the matrix list. It is not an Attendance route. With that route exempted on a temporary copy (deleted afterwards) all 6 passed, including the three new Attendance tests (36 actions, 8 API calls, cron route) |
| Mutation check on the permission test | Loosening the Attendance admin guard in `lib/attendance/dal.ts` made the new tests fail; the file was restored and the tests pass again |
| `npm run build` | exit 0, TypeScript ok, every Attendance page and route listed |
| SQL | See section 7 |

## 2. Staff screens (13: 12 from the App Hub plus the ERP notices page)

All 13 were fetched as: Demo Admin (Admin role), Sunita Joshi and Neha Kulkarni (staff with `attendance.use`), a person with a custom role that has no Attendance permission, an HR-only role (`attendance.admin` without `attendance.use`, added in the last check), and signed out. Dev server and production build gave the same results.

| Screen | Route | Status | Evidence |
|---|---|---|---|
| Home (check-in card, today, feeds, announcements, wishes) | `/attendance` | PASS | HTTP all roles; UI: Neha saw the card, checked in by emulated phone location 50 m from the office (stored `gps` / `in_office` / 50); HR announcement appeared on her home; screenshots taken in desktop, mobile and dark theme (only some looked at by eye); CMP page structure identical |
| Leave (balances, my requests) | `/attendance/leave` | PASS | HTTP; UI: pending request, approved request and balance shown; CMP balances and leave types match (Casual 12, Sick 8, Privileged 15; Comp-off starts at 0) |
| Apply for leave | `/attendance/leave/apply` | PASS | HTTP; UI: form shows the approver; Neha applied Casual Leave (pending, 1 day, to Sunita); screenshot next to the original looks the same inside the ERP frame; CMP structure identical |
| Time (timesheet) | `/attendance/time` | PASS (page) | HTTP; CMP structure identical. Entering time by hand through the UI: NOT TESTED (logic in DB) |
| More (menu) | `/attendance/more` | PASS | HTTP; CMP structure identical |
| My summary | `/attendance/more/summary` | PASS | HTTP; CMP structure identical |
| Approvals (manager inbox) | `/attendance/more/approvals` | PASS | HTTP; UI: Sunita saw Neha's leave and approved it with a remark; Neha then saw it approved |
| Regularization | `/attendance/more/regularization` | PASS (page) | HTTP; CMP structure identical. Submitting one in the UI: NOT TESTED (logic in DB) |
| Work from home | `/attendance/more/wfh` | PASS | HTTP; UI: apply (pending, to Sunita) and Withdraw |
| Comp-off | `/attendance/more/compoff` | PASS (page) | HTTP; CMP structure identical. Claiming in the UI: NOT TESTED (logic in DB) |
| Org chart | `/attendance/more/org-chart` | PASS | HTTP; CMP structure identical; uses the reporting manager now kept on `att_user_profiles` |
| My profile | `/attendance/more/profile` | PASS | HTTP; CMP structure identical |
| Notifications (ERP addition, replaces the hub's bell feed) | `/attendance/notifications` | PASS | HTTP; UI: Sunita got a bell notice for Neha's request; Neha got one for the decision and for HR's balance adjustment; "Mark all read" cleared the count (twice) |

## 3. HR screens (9)

Result by role: Demo Admin and the HR-only role (`attendance.admin`): all 9 open. Sunita and Neha (`attendance.use` only): the page answers HTTP 200 with the ERP "No access" view (Next `forbidden()` fallback), no data. Person with no Attendance permission: refused. Signed out: redirect to sign-in (307).

| Screen | Route | Status | Evidence |
|---|---|---|---|
| Today board | `/attendance/admin` | PASS | HTTP; screenshot checked; CMP: 2 fewer filter selects (team and branch filters do not exist in ERP1, see the integration doc) |
| Approvals | `/attendance/admin/approvals` | PASS (page) | HTTP; CMP structure identical. Deciding someone else's request as HR through the UI: NOT TESTED (DB covers HR deciding, and a colleague being refused) |
| Attendance records | `/attendance/admin/attendance` | PASS (page) | HTTP; CMP structure identical |
| Daily report | `/attendance/admin/daily-report` | PASS (page) | HTTP; CMP structure identical; CMP CSV `daily` header identical |
| Leave tracker | `/attendance/admin/leave` | PASS | HTTP; UI: adjustment of balances; CMP: more buttons only because ERP1 lists more people |
| People | `/attendance/admin/people` | PASS | HTTP; UI: HR set Neha's designation and reporting manager, shown in the list, stored in `att_user_profiles`, and written to the Activity log ("manager changed"); CMP: more buttons only because of more people |
| Reports | `/attendance/admin/reports` | PASS (page) | HTTP; CMP structure identical. Download buttons themselves: NOT TESTED by click; the export route they call is tested below |
| Settings | `/attendance/admin/settings` | PASS | HTTP; UI: office location saved, shifts, leave types, holidays, projects, storage check (sections 5 and 6); CMP: 24 against 26 buttons and 7 against 6 headings, explained by the saved data and the storage card wording |
| Timesheets | `/attendance/admin/time` | PASS (page) | HTTP; CMP structure identical. Opening a person's logs in the UI: NOT TESTED (action covered by PERM) |

## 4. API routes and cron

| Route | Status | Evidence |
|---|---|---|
| `GET /api/attendance/debug-ip` | PASS | HTTP: 200 for staff and HR, 401 signed out, 403 without permission |
| `GET /api/attendance/export?report=mine` | PASS | HTTP and PERM: any member; CMP header row identical to :3500 |
| `GET /api/attendance/export?report=monthly` | PASS | HTTP and PERM: HR only (employee gets 403, same on the original); CMP header row identical |
| `GET /api/attendance/export?report=balance` | PASS | as above; CMP header row identical |
| `GET /api/attendance/export?report=history`, `time`, `daily`, `person` | PASS | CMP: header rows identical for history, time, daily; `person` without a person answers 400 "Choose a person." on both |
| `GET /api/attendance/files/[id]` | PARTIAL | HTTP and PERM: unknown id gives 404, signed out 401, no permission 403. Downloading a real leave document: NOT TESTED (no Blob token here) |
| `POST /api/attendance/files/upload` (ERP addition, replaces the hub's local upload) | PARTIAL | HTTP: 503 "File uploads aren't set up yet" without a Blob token, 401 signed out; PERM. A real upload: NOT TESTED |
| `GET /api/attendance/push/latest` | PASS | HTTP: 200 with the title and body; push protocol tested in DB with the push service mocked |
| `GET /api/attendance/notifications/unread` (ERP addition) | PASS | HTTP and UI: count rose for the approver and fell after "Mark all read" |
| `GET /api/cron/attendance-reminders` | PASS | PERM: 401 without or with a wrong secret. On a production build with a test `CRON_SECRET` (given only as an environment variable, not saved anywhere): 401 without or with a wrong secret, 200 with the right one (`{"ok":true,"checkIn":8,"checkOut":0}`); run twice, no duplicate reminders (the reminder rows are unique per person, day and kind). The schedule in `vercel.json` on real Vercel: NOT TESTED |
| `/attendance/manifest.json`, `/attendance-sw.js`, icons | PASS | HTTP: 200 without a session, correct content types; not blocked by the ERP sign-in proxy. Installing the app on a phone: NOT TESTED |
| Header `Permissions-Policy: geolocation=(self)` | PASS | HTTP: present on `/attendance/*`, absent on `/crm` |

## 5. Server actions (35 from the App Hub, plus one added)

Every action is in the permission matrix (PERM): called as no-permission role, `attendance.use` only, `attendance.admin` only, `users.manage` only, Admin, and signed out, and must be allowed or refused as designed. The arguments used there are deliberately invalid so nothing is written. This column therefore proves the guard, and the other columns prove behaviour.

Staff actions (`lib/attendance/actions/staff.ts`):

| Action | PERM | Behaviour checked | Status |
|---|---|---|---|
| `checkInAction` | PASS | UI (emulated phone location 50 m away: gps, in office, 50); DB (office network, remote, late, remote without an office set) | PASS |
| `checkOutAction` | PASS | DB. Clicking the button: NOT TESTED | PASS (logic); UI NOT TESTED |
| `previewLeaveAction` | PASS | UI (day count and approver shown on the apply form); DB; UNIT | PASS |
| `beginUploadAction` | PASS | Real upload: NOT TESTED (no Blob token) | NOT TESTED beyond the guard |
| `applyLeaveAction` | PASS | UI (Neha, Casual Leave); DB (balance, overlap, approver, comp-off as leave) | PASS |
| `cancelLeaveAction` | PASS | DB. Clicking it: NOT TESTED | PASS (logic); UI NOT TESTED |
| `applyWfhAction` | PASS | UI (pending to the manager); DB (including a manager who leaves) | PASS |
| `applyRegularizationAction` | PASS | DB. UI: NOT TESTED | PASS (logic); UI NOT TESTED |
| `applyPlanAction` | PASS | DB (planned working days). UI: NOT TESTED | PASS (logic); UI NOT TESTED |
| `applyCompoffAction` | PASS | DB (claim, approve, spend oldest first). UI: NOT TESTED | PASS (logic); UI NOT TESTED |
| `applyEarlyDepartureAction` | PASS | DB (twice the same day refused, goes to HR when there is no manager, colleague cannot decide, card shows it). UI: NOT TESTED | PASS (logic); UI NOT TESTED |
| `cancelRequestAction` | PASS | UI (Withdraw on a WFH request) | PASS |
| `addTimeAction` | PASS | DB (locked after submit). UI: NOT TESTED | PASS (logic); UI NOT TESTED |
| `deleteTimeAction` | PASS | DB. UI: NOT TESTED | PASS (logic); UI NOT TESTED |
| `submitWeekAction` | PASS | DB (submit, reject with remark, resubmit, approve). UI: NOT TESTED | PASS (logic); UI NOT TESTED |
| `decideAction` | PASS | UI (Sunita approved with a remark); DB (every kind; a colleague cannot decide; HR can) | PASS |
| `sendWishAction` | PASS | DB (birthday wish sent, a second wish refused, the receiver sees it and is notified). UI: NOT TESTED | PASS (logic); UI NOT TESTED |
| `searchPeopleAction` (CC picker) | PASS | UI: "Sun" finds Sunita Joshi; "Ravi" (not a member) finds nobody; DB: only members | PASS |
| `subscribePushAction` | PASS | DB with the push service mocked. A real browser subscription: NOT TESTED | NOT TESTED on a real browser |
| `unsubscribePushAction` | PASS | as above | NOT TESTED on a real browser |
| `markNoticesReadAction` (ERP addition) | PASS | UI ("Mark all read", twice); DB (list and mark read) | PASS |

HR actions (`lib/attendance/actions/admin.ts`):

| Action | PERM | Behaviour checked | Status |
|---|---|---|---|
| `updatePersonAction` | PASS | UI (designation and manager; Activity log row); DB (manager loop rule) | PASS |
| `saveSettingsAction` | PASS | UI (office location saved; the coordinate inputs accept at most 6 decimals, the same step as in the copied hub code) | PASS |
| `saveShiftAction` | PASS | UI (add) | PASS |
| `deleteShiftAction` | PASS | UI (confirm dialog, delete) | PASS |
| `saveLeaveTypeAction` | PASS | UI (add) | PASS |
| `deleteLeaveTypeAction` | PASS | UI (delete an unused type) | PASS |
| `saveHolidayAction` | PASS | UI (add) | PASS |
| `deleteHolidayAction` | PASS | UI (remove) | PASS |
| `saveProjectAction` | PASS | UI (add, close) | PASS |
| `deleteProjectAction` | PASS | UI (delete) | PASS |
| `adjustBalanceAction` | PASS | UI (+2 days for Neha; adjustment row and bell notice); DB | PASS |
| `postAnnouncementAction` | PASS | UI (posted, shown on Neha's home) | PASS |
| `deleteAnnouncementAction` | PASS | UI (deleted) | PASS |
| `timesheetLogsAction` | PASS | DB (logs behind the timesheet total). UI click: NOT TESTED | PASS (logic); UI NOT TESTED |
| `checkStorageAction` | PASS | UI ("Check storage" says it is not set up). With a real Blob token: NOT TESTED | PASS (not-set-up path); the set-up path NOT TESTED |

## 6. Role tests

| Role | Result |
|---|---|
| Employee (Neha, Sunita: `attendance.use`) | Staff pages open; HR pages answer with the ERP "No access" view; HR exports (`monthly`, `balance`) 403, `mine` 200; the CC picker and bell work; UI flows above passed |
| HR (a role with `attendance.admin` only) | All 22 pages and all 8 API calls open, including the HR exports. Checked once on the dev server, with a throwaway role that was deleted afterwards |
| ERP Admin (Demo Admin: Admin role, so both permissions) | All 22 pages and all APIs open; all HR UI flows passed (the UI flows ran as Demo Admin) |
| `users.manage` only | PERM: allowed everywhere HR is allowed (ERP Admin implies HR) |
| Role without any Attendance permission (Rohan Deshpande, temporary role) | Every page answers with the ERP "No access" view and no Attendance menu entry; every API 403. Must be DENIED: confirmed |
| Signed out | Pages 307 to `/sign-in?next=...`; APIs 401; cron 401; the manifest, service worker and icons stay public by design |
| "With access that must be DENIED" | An employee opening HR pages or HR exports: denied (HTTP and PERM). A colleague deciding someone else's request: denied (DB) |

Other ERP pages still open for Demo Admin on the dev server after the change: `/`, `/crm`, `/planning`, `/inventory`, `/settings`, `/hr`, `/orders`, `/quotations`, `/rate-card`, `/settings/roles` (all 200). The two new permissions are defined in `lib/auth/permissions.ts`, so they belong in the Roles editor; that page returned 200, but its contents were not inspected for the new rows.

## 7. Database

| Check | Result |
|---|---|
| `0001_attendance.sql` against an empty database compared with the schema Drizzle builds from `db/schema-attendance.ts` | Identical (218 columns, 26 constraints, 49 indexes, 11 enums; 0 differences) |
| `0001_attendance.sql` run again on an already-migrated database | No error, no change (also run again inside the DB test) |
| `0002_attendance_permissions.sql` twice on a database with the default roles | Idempotent: Admin gets both permissions, the other 7 default roles get `attendance.use`, a custom role is untouched |
| `0001_attendance.rollback.sql` twice | Second run fine; no `att_*` table, enum or `hr_notifications` left; the other 68 tables unchanged (names, row counts, columns); `0001` applies again and reseeds the default shift and 4 leave types; `hr_notifications` is kept while another module still has notices in it, and (added when Recruitment arrived, checked in `RECRUITMENT-PARITY.md` section 7) while Recruitment's tables are installed |
| Existing ERP tables | None altered, dropped or renamed (only `role_permissions` gets new rows through `0002`) |

## 8. Data comparison with the original (:3500, read-only)

| Item | Result |
|---|---|
| CSV header row: mine, monthly, balance, history, time, daily | Identical on both |
| `person` export without a person | 400 "Choose a person." on both |
| Employee asking for HR reports | 403 on both (message wording differs: ERP uses "You don't have permission to ...") |
| Leave types and balances | Same names and allowances (Casual 12, Sick 8, Privileged 15, Comp-off 0) |
| Page structure (heading, count of buttons, inputs, selects, textareas, tables, headings) on 21 pages | Identical, except the differences explained in sections 2 and 3 (no team/branch filters, more people, storage card wording) |

## 9. Not tested (and why)

- Real leave-document upload and download: no Vercel Blob token on this machine. The "not set up" answers (503, storage check) were tested.
- A real email: no SMTP settings here. The "mail not configured" path is tested; mail failures never block the action.
- A real browser Web Push subscription and installing the app on a phone: only the protocol (push service mocked) and the 200 answers of the manifest and service worker were tested.
- Real phone GPS: the browser's location was emulated.
- The OpenStreetMap place-name lookup (`ATT_AREA_LOOKUP`): not run (no outbound call made).
- UI clicks for: check-out, cancel leave, regularization, planned working days, comp-off claim, early check-out, add/delete time entries, submit week, send wish, subscribe/unsubscribe push, HR deciding a request, opening a person's timesheet logs, the report download buttons. Their logic is covered by DB and UNIT, their permissions by PERM.
- The Vercel cron schedule on real Vercel.
- The App Hub's own end-to-end browser tests were not ported.
- The hub's separate sign-in, its team and branch filters, its local-disk upload and its own user table do not exist in ERP1 by design (see the integration doc).

## 10. Defects found and fixed during the checks (all in test scripts or test setup, none left open in the product)

- A test coordinate with 7 decimals was rejected by the settings form (the form allows 6, same as the original). Test fixed, not the product.
- The permission-matrix harness replaced `next/server` completely, so the new Attendance routes returned 500; the mock now keeps the real `NextResponse`. The old route loop used a plain `Request`; the export route needs `NextRequest`, so the loop uses that.
- On the production build, dev session cookies are not valid (cookie names differ), which first made pages look fine while signed out; redone with sessions created on the production server.
- The demo database's leftovers from these checks (temporary roles, leave balances, settings, notices, profiles, Activity rows) were removed and the demo users' original roles restored. Note: a throwaway sign-in script randomised the demo users' passwords in the demo database `erp_hr_demo`; demo mode signs people in with "Try it as", so nothing needs the old values.

## 11. ADDITIONS, not in the hub: the HR Studio link (task of 2026-12-17)

These do not exist in the App Hub. How they work is in `HR-LINK-INTEGRATION.md`. Same evidence codes as above; "LIVE" means driven in a real browser on ERP1 :3600 against the local demo database `erp_hr_demo` (Playwright, system Chrome, "Try it as" sign-in).

| # | Addition | Evidence | Status |
|---|---|---|---|
| A1 | HR Studio tab "Attendance admin" frames `/attendance/admin` with ERP1's header, menu and the module's "Home" link hidden (only when the frame is named `hr-embed`) | LIVE (Demo Admin: Today board 7 not in, 3 in office; clicking to Approvals inside the frame stays chrome-free); UNIT `lib/hr-link/tabs.test.ts` (8) | PASS |
| A2 | The tab is drawn only for `attendance.admin` / `users.manage` | LIVE: flags true for Demo Admin, false for the Manager, an Operator and the Board Member; PERM (every default and custom role, signed out) | PASS |
| A3 | `GET /api/hr-link/access` | PERM; HTTP signed out gives 401 | PASS |
| A4 | A finished attendance day goes to HR Studio (after check-out and after an approved regularization), matched by email, active employee only, never creating an employee | DB `tests/hr-link.db.test.ts` (35 tests, in-memory HR Studio store); LIVE: Meera checked out and HR Studio got the record. Stand-in: her check-in was moved 8 hours earlier in the demo database to open the 7.5 hour check-out gate | PASS |
| A5 | Approved leave goes to HR Studio (approve; cancel removes it; rejection, half days, unknown leave type, overlap and balance refusals are skipped with a reason) | DB (same file); LIVE: the Manager approved Neha's pending Sick Leave and HR Studio showed it approved | PASS |
| A6 | Skips are traced once per quiet period in the Activity log ("HR Studio sync skipped"), never per day | DB | PASS |
| A7 | HR Studio down, module off, no workspace: Attendance check-out, approval and cancellation still succeed | DB (real `checkOut`, regularization, leave approve and cancel with the HR Studio store down) | PASS |
| A8 | Retry and backfill: `npm run hr-link:sync` (dry run, per person, per range) | DB (dry run changes nothing; second run sends nothing; employee added later is picked up); CLI dry run on the demo data: "0 sent, 51 already there" | PASS |
| A9 | Demo data: managers in `att_user_profiles` (Sunita Joshi (the Manager role) manages seven people; Demo Admin is HR), five working days of punches for ten people, three people still checked in today, one approved and one pending leave | `db/demo-hr.ts` through `npm run db:reset` on `erp_hr_demo`; UNIT `lib/hr-link/demo-hr.test.ts`; LIVE (Today board, Approvals) | PASS |
| A10 | HR Studio sample employees with the ERP demo emails, plus leave types "Casual Leave" and "Sick Leave" (`npm run hrstudio:demo-link`, demo only) | Run on the local HR Studio sqlite; rerun adds nothing | PASS |
| A11 | Three one-line hooks in `lib/attendance/checkin.ts`, `approvals.ts`, `leave.ts` | DB (A4, A5, A7); `lib/attendance/attendance.test.ts` isolation test now allows `lib/hr-link/` and `db/demo-hr.ts` as the only outside importers | PASS |
| A12 | An employee-level view of one's own record in HR Studio's demo | NOT TESTED: the demo's employee accounts in HR Studio are fixed sample employees, not the ERP person signed in |  |
| A13 | A real (non-demo) company workspace `erpone` end to end in a browser | NOT TESTED: no ERP Admin has opened HR Studio's company workspace on this machine; covered by DB with an in-memory store |  |
