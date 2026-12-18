# Recruitment: parity checklist against the MCCIA App Hub

This lists every App Hub Recruitment screen, action and route, what it became in ERP1 (branch `feature/apphub-hr-modules`, port 3600), and what was actually checked. Nothing is marked PASS unless it was run. Date of the checks: 2026-12-17. How the port was done is in `RECRUITMENT-INTEGRATION.md`.

Evidence codes used below:

| Code | Meaning |
|---|---|
| UI | Driven in a real browser (Playwright, system Chrome) against ERP1 on :3600, signed in as the named person (or signed out, for the public pages) |
| HTTP | Page or API fetched over HTTP as each role (dev server :3600, and again on a production build served with `next start` on a spare port) |
| DB | The library code behind the action ran in `tests/recruitment.db.test.ts` against a real Postgres test database (15 tests, 179 checks), with an in-memory stand-in for the Vercel Blob store |
| UNIT | `lib/recruitment/recruitment.test.ts` (37 tests, pure rules, no database) |
| PERM | `tests/permission-matrix.db.test.ts`: the action or route was called as every default role, four custom roles, and signed out, and had to be allowed or refused as expected |
| CMP | Compared side by side with the untouched original running on :3500 (read only) |
| NOT TESTED | Not exercised; the reason is given |

Status words: PASS (run, behaved as expected), NOT TESTED (not run), FAIL (none at the end; defects found on the way were fixed and re-run). A row marked "ADDITION, not in the hub" does not exist in the original, so it has no CMP.

Important limits on what "DB" and "PERM" mean: the DB test calls the server actions and the route handlers themselves, with the signed-in person faked, against a real database; the browser, the page rendering and the real file store are not part of it (UI and HTTP cover those where listed). The arguments PERM uses are deliberately invalid so nothing is written: it proves the guard of all 30 actions, not their behaviour.

The App Hub has **no tests of its own** for Recruitment, so there are no original tests to port or compare; every test here is new.

## 1. Totals at the end

| Check | Result |
|---|---|
| `npx tsc --noEmit -p .` | 0 errors |
| `npx eslint` on all Recruitment files (lib, components, app pages and routes, schema), `proxy.ts`, and the two test files | 0 problems |
| `npx vitest run --project unit` | 29 files: 28 pass, 1 fails (`lib/data-loaders.test.ts`, 2 tests, a Windows line-ending scan; not a Recruitment file, fails without this branch's changes too). 357 tests pass, 2 fail. `lib/recruitment/recruitment.test.ts`: 37 of 37 pass |
| `tests/recruitment.db.test.ts` (own test database) | 15 of 15 pass, 179 checks; leaves no rows behind (the test removes its `ZZR` data and its settings row) |
| `tests/permission-matrix.db.test.ts` (own test database) | 10 of 11 pass. The one failure, "every route is listed", is only about the HR Studio route `app/api/hr/[[...path]]` (commit 26906e1), which is not in the matrix list. It is not a Recruitment route and was left alone on purpose. All 5 new Recruitment tests pass (see section 6) |
| Whole database suite on one database (37 files) | Failures: the matrix test above, `tests/bookings.db.test.ts` ("accepting a quotation with 3 services ...", it books time on 30 Nov 2026 and today is after that; fails without this branch), and `tests/users.db.test.ts` (an Operator permission list left stale by the Attendance work; **fixed**, now 4 of 4). `tests/attendance.db.test.ts` 12 of 12 and `tests/recruitment.db.test.ts` 15 of 15 pass in it |
| Mutation checks | Four temporary breakages, each made the tests fail as it should (seven failing tests in all) and was restored (verified identical): see section 9 |
| `npm run build` | exit 0, TypeScript ok, 137 static pages, every Recruitment page and route listed |
| SQL | See section 7 |

## 2. Staff screens (13 from the App Hub, the `/recruitment` redirect, plus the ERP notices page)

Fetched as: Demo Admin (Admin role), Sunita Joshi (role with "Use Recruitment" and a department-manager row), Neha Kulkarni (role with "Run Recruitment as HR" only), Vikram Shah ("Use Recruitment" but no department), Rohan Deshpande (Operator, no Recruitment permission), and signed out. The result per role is in section 6; the table gives what each screen did. The dev server and the production build gave the same answers.

| Screen | Route | Status | Evidence |
|---|---|---|---|
| Entry (goes to the dashboard) | `/recruitment` | PASS | HTTP: Admin, Sunita, Neha land on the dashboard; Vikram and Rohan get a real 403; signed out 307 to `/sign-in?next=...` |
| Dashboard (figures, openings, pipeline, upcoming interviews, recent activity) | `/recruitment/admin` | PASS | HTTP all roles; CMP: headings, buttons, inputs identical; UI: figures change after a stage move and a hire; DB: figures per scope (HR sees all; a manager only their departments) |
| Jobs list | `/recruitment/admin/jobs` | PASS | HTTP; CMP: identical except the department list in the filter (hub: its five departments; ERP: the ones HR created); UI: new job appears with its status and "Applicants" count; DB: count equals the number of applications |
| New job | `/recruitment/admin/jobs/new` | PASS | HTTP; CMP: identical except the department list; UI: created "Quality Inspector" (3 vacancies) and published it ("Job published.") |
| Edit job | `/recruitment/admin/jobs/[id]` | PASS (page) | HTTP; CMP: identical except the department list. Saving an edit through the form: NOT TESTED by click (DB covers editing; PERM the guard) |
| Candidates list (filters, CSV button) | `/recruitment/admin/candidates` | PASS | HTTP; CMP: identical; UI: the new candidate appears; scope: a manager sees only their departments |
| Candidate (profile, answers, resume, AI score, timeline, notes, stage, interviews, offers) | `/recruitment/admin/candidates/[id]` | PASS | HTTP; CMP: identical; UI: stage moves New to Screening to Shortlisted (toast each time); timeline lines ("Moved from New to Screening", "Email not sent (email is not set up)"); schedule an interview; record feedback; make an offer; the resume button: NOT TESTED (no Blob token here; DB covers the route with a stand-in store). A manager opening a candidate of another department: refused (HTTP, UI) |
| Pipeline (board by stage) | `/recruitment/admin/pipeline` | PASS (page) | HTTP; CMP: identical except the department list. Moving a card on the board by click or drag: NOT TESTED (the stage moves were done from the candidate page; DB and PERM cover `setStageAction`) |
| Interviews (list and calendar) | `/recruitment/admin/interviews` | PASS (list) | HTTP; CMP: identical; UI: the scheduled interview shows, then shows Completed after feedback. The calendar view toggle: NOT TESTED by click |
| Offers | `/recruitment/admin/offers` | PASS | HTTP; CMP: identical except the department list; UI: Draft offer with "Generate offer letter", "View PDF", "Send", "Withdraw"; later Accepted |
| Forms list | `/recruitment/admin/forms` | PASS | HTTP; CMP: identical; UI: the new form shows with its apply link |
| New form | `/recruitment/admin/forms/new` | PASS | HTTP; CMP: identical; UI: two questions (a dropdown and a long text), Preview, Save ("Form saved.", token created) |
| Edit form | `/recruitment/admin/forms/[id]` | PASS (page) | HTTP; CMP: identical. Editing a saved form through the UI: NOT TESTED by click (DB: editing keeps the token) |
| Settings (4 tabs: Departments, Department Managers, Interview Templates, Email Templates) | `/recruitment/admin/settings` | PASS | HTTP; CMP: identical; UI: add a department ("Department saved."); add a manager (refused for a person whose role cannot open Recruitment, with the message that says what to do; accepted for Sunita, "Department manager added."); remove access ("Access removed."). Editing the round names and email templates by click: NOT TESTED (DB covers both, with the negative cases) |
| Notifications (ADDITION, not in the hub: the hub's bell was the hub's own page) | `/recruitment/admin/notifications` | PASS | HTTP; UI: the candidate's acceptance showed as a notice, the bell showed 1. "Mark all read" by click: NOT TESTED (DB covers list and mark read; PERM the guard) |

## 3. Public screens (no ERP sign-in)

| Screen | Route | Status | Evidence |
|---|---|---|---|
| Apply (form, validations, resume upload, submit, thank-you) | `/apply/[token]` | PARTIAL | UI signed out: opens, shows the organisation name from ERP Settings, the form's questions, native required-field validation blocks an empty submit; with a PDF attached the page shows ERP1's "File uploads aren't set up yet (BLOB_READ_WRITE_TOKEN is missing)" message (nothing is saved). CMP: identical structure to the original apply page. DB: the whole submit (resume rules, answers, option checks, duplicate email, closed job, same upload id twice, extra files). **A real upload and a submitted application through the browser: NOT TESTED (no Blob token)**; the application row used in the later UI steps was inserted by a script |
| Apply page states | `/apply/[token]` | PASS | HTTP/UI: unknown token, characters outside the token alphabet, a switched-off form, a form of a closed job: all show "Applications are closed ..." with no detail |
| Offer (accept or decline) | `/offer/[token]` | PASS | UI signed out: opened a sent offer, "Accept the offer", "Yes, accept": "You accepted this offer. Welcome to ...", reload shows the same; HR then saw the candidate Hired, the offer Accepted, a notice and updated figures. DB: one answer only, status must be `sent`, expiry, withdraw. HTTP: an unknown token "This link is not valid"; an expired offer shows the offer with an expired message |

## 4. API routes (5 from the App Hub, plus 3 additions)

| Route | Status | Evidence |
|---|---|---|
| `GET /api/recruitment/candidates/export` (CSV) | PASS | HTTP and PERM: staff only (signed out 401, no permission 403); HTTP: Admin, Sunita and Neha download 200; CMP: header row identical (`Name,Email,Phone,Job,Department,Applied (IST),AI score,AI recommendation,Status,Experience (years),Current company,Internal`), same file name pattern `candidates-YYYY-MM-DD.csv`, same content type; row order of rows with the same timestamp differs; a manager's file holds only their departments (header only for a manager with no data); DB; UNIT: cells that look like formulas are defused |
| `GET /api/recruitment/resume/[id]` | PARTIAL | HTTP and PERM: nil id 404, signed out 401, no permission 403. DB with a stand-in store: the right manager gets the file itself (inline with `?view=1`, otherwise download, never a storage address), another department's manager and an unknown id get 404, `?field=` for a form's file question. A real file from Vercel Blob: NOT TESTED |
| `GET /api/recruitment/offers/[id]/letter` | PARTIAL | HTTP and PERM: nil id 404, signed out 401, no permission 403. DB: a manager of the department reads a real generated PDF (starts with `%PDF-`). A real file from Vercel Blob: NOT TESTED |
| `GET /api/recruitment/offer/[token]/letter` (public) | PASS | HTTP: bad token 404, also signed out; DB: draft 404, sent offer opens inline with `X-Robots-Tag: noindex`; PERM: same answer for every caller and signed out; expired offer's letter answers 502 here because the store is not set up (expected without Blob) |
| `GET /api/recruitment/interview/[token]/ics` (public) | PASS | HTTP: bad token 404; UI/HTTP: a real token returned 200 `text/calendar; method=REQUEST` with the start time in UTC (11:00 India time shown as 05:30Z) and the location; DB: only its own interview, cancel gives `METHOD:CANCEL`; PERM: same for every caller and signed out; mutation check (below) |
| `POST /api/recruitment/upload` (ADDITION, not in the hub: replaces the hub's signed Supabase upload link) | PARTIAL | DB: ticket only for an active form's token, the path must be exactly `.../resumes/<new uuid>/<resume or a file question id>.<allowed type>`, one allowed type, 10 minutes, ids already belonging to a candidate refused, wrong types and names refused, answers 503 without a Blob token; PERM: public routes test (every caller, signed out, valid and invalid tokens, nothing written). A real upload from a browser to Blob: NOT TESTED |
| `GET /api/recruitment/notifications/unread` (ADDITION, not in the hub) | PASS | HTTP: 200 for HR and managers, 401 signed out, 403 without permission; UI: bell count 1 after the acceptance; PERM |
| `GET /api/public/jobs` (ADDITION, not in the hub) | PASS | See section 5 |
| `/website/careers` page (ADDITION, not in the hub) | PASS | See section 5 |

## 5. The public openings feed and careers page (ADDITION, not in the hub)

The user asked for these (the website must be able to show open jobs). The hub has no counterpart, so there is no CMP.

| Check | Status | Evidence |
|---|---|---|
| Answers with no sign-in as JSON `{ "jobs": [...] }`; `Access-Control-Allow-Origin: *`; `Cache-Control: public, s-maxage=60, stale-while-revalidate=300` | PASS | HTTP on dev and on the production build; DB (headers) |
| `OPTIONS` answers 204 (allowed methods `GET, OPTIONS`); `POST` answers 405 | PASS | HTTP (OPTIONS, POST); DB (the route exports only `GET` and `OPTIONS`) |
| Lists only open jobs of active departments that have an active, job-linked application form | PASS | DB (open with form listed; closed, draft, on hold, inactive department, switched-off form and an open job with no form are not); UI/HTTP: with Quality Inspector and Production Engineer open it lists exactly those two; an open job "ZZ Open Without Form" was not listed; with everything closed it answers `{"jobs":[]}`; mutation check: removing the "open" test made the DB test fail |
| Each opening has exactly `title`, `department`, `employmentType`, `employmentTypeLabel`, `description`, `requirements`, `applyPath`, `applyUrl` and nothing else | PASS | DB: the exact key set; no count, id, candidate, note, salary, vacancy, status or token other than the apply link; HTTP |
| `applyUrl` uses `APP_URL`; in production without it only the path | PASS | DB (both cases: this was a defect, see section 10) |
| Counts of applications for signed-in staff only: `listOpeningsWithApplicationCounts()` | PASS | DB: HR sees every open job (also in an inactive department), a manager only their departments, `all: true` adds the others, the number equals the hub's "Applicants" column, signed out 401, a person without access 403. It has no screen and no HTTP route, so there is no HTTP check. HR Studio was not touched |
| `/website/careers` page shows the same openings with an Apply button each | PASS | HTTP 200 (also with no jobs; the same for every persona and signed out; on the production build too); UI: screenshot looked at; in the `proxy.ts` public paths |
| No throttling | n/a | Not built (decision in the task): "public endpoints are unthrottled" is listed in the integration doc |

## 6. Role tests

| Role | Result |
|---|---|
| ERP Admin (Demo Admin: Admin role, so both permissions) | All 15 staff pages open (200, right titles); CSV 200; nil-id letter and resume 404; unread count 200; all UI flows ran as Demo Admin |
| Department manager (Sunita: "Use Recruitment" plus a manager row for Production) | All staff pages open; sees only Production data; Settings refused ("You don't have access to Recruitment Settings (HR)"); after HR removed Production from her (UI, "Access removed.") and she was left with Administration only: no Production data on dashboard, jobs, candidates, pipeline, offers or a direct candidate URL; her CSV held only the header; nil-id letter 404 |
| HR (Neha Kulkarni: a role with "Run Recruitment as HR" only) | All staff pages open including Settings; every department |
| "Use Recruitment" without a department (Vikram) | `/recruitment` real 403; every admin page answers the "No access / You don't have access to Recruitment" view; no candidate or job data in the HTML (leak check over 12 pages: 0 hold data); staff APIs 403; Recruitment shows in his menu (his role has the permission) |
| No Recruitment permission (Rohan, Operator) | Same as Vikram (no data, APIs 403); **no** Recruitment entry in the menu. Must be DENIED: confirmed |
| Signed out | Pages 307 to `/sign-in?next=...`; staff APIs 401; the public pages and routes of section 3 and section 4 work with a valid token and give nothing without one |
| Public endpoints | Identical answers for every persona and signed out (apply 200, offer 200, letter and calendar file with a bad token 404, careers 200, feed 200) |
| Custom roles in PERM | "No Recruitment", "Use only", "HR only" and "`users.manage` only" next to the eight default roles: 26 staff actions x 13 callers (12 roles and signed out), each allowed or refused as designed; the four staff routes the same; the 4 public routes and 4 public actions the same for everyone, with valid and invalid tokens, with nothing written; "use without a department" refused with "Recruitment is for HR and department managers only."; the openings feed after a job is closed, drafted or its department switched off |
| "With access that must be DENIED" | A manager opening another department's candidate, offer, interview, job or form: denied (DB, HTTP, UI). A person with "use" but no department: denied. Operator: denied. A manager reaching HR Settings: denied |

The ERP Activity log page (`/settings/activity?area=Recruitment`) listed the Recruitment lines (jobs, forms, stage moves, interviews, offers, departments, managers) under the person's name (UI, as Demo Admin). The two new permissions are defined in `lib/auth/permissions.ts` (area "Recruitment"), so they belong in the Roles editor; the editor was used (Settings > Roles, with temporary roles made by script) only through the database, so **the editor page showing the new rows was not inspected**. The rest of the ERP was not re-walked page by page for this module; the whole database suite and the build were run (section 1).

## 7. Server actions (25 admin and 4 public from the App Hub, plus one added)

Every staff action is in the permission matrix (PERM): called as every default role, the four custom roles and signed out. "recruiter" means HR or a department manager (a "use" holder with at least one department); "HR" means `recruitment.admin` or the ERP Admin. The other columns prove behaviour.

Staff actions (`lib/recruitment/actions/admin.ts`):

| Action | Guard | PERM | Behaviour checked | Status |
|---|---|---|---|---|
| `saveJobAction` | recruiter | PASS | UI (create); DB (scope: a manager cannot save into another department); UNIT (validation) | PASS |
| `setJobStatusAction` | recruiter | PASS | UI ("Job published."); DB (closing removes it from the feed) | PASS |
| `deleteJobAction` | recruiter | PASS | DB (a job with applicants cannot be deleted, one without can; another department's manager refused) | PASS (logic); UI NOT TESTED |
| `saveFormAction` | recruiter | PASS | UI (create with two questions; token made); DB (edit keeps the token); UNIT (a dropdown needs options, at most 40 questions) | PASS |
| `setFormActiveAction` | recruiter | PASS | DB (a switched-off form takes no upload ticket, upload or application; another department's manager refused; a form linked to no job may be switched by any recruiter, the hub's rule). UI: NOT TESTED | PASS (logic); UI NOT TESTED |
| `deleteFormAction` | recruiter | PASS | DB (without submissions deleted, with submissions switched off; another department's manager refused). UI: NOT TESTED | PASS (logic); UI NOT TESTED |
| `setStageAction` | recruiter | PASS | UI (New, Screening, Shortlisted; timeline); DB (also bulk, scope, the e-mail not sent lines) | PASS |
| `addNoteAction` | recruiter | PASS | DB (a note is added, a blank one and another department's candidate refused). UI: NOT TESTED | PASS (logic); UI NOT TESTED |
| `rescreenAction` | recruiter | PASS | **Real screening: NOT TESTED** (no Gemini key here). The path with no key (a candidate is not screened, the page says so): DB, the application flow | NOT TESTED beyond the guard |
| `searchPeopleAction` (interviewer picker) | recruiter | PASS | UI (the picker found Rohan, Sunita); DB (active ERP users only) | PASS |
| `candidateOptionsAction` (candidate picker in dialogs) | recruiter | PASS | Behaviour: NOT TESTED on its own (the dialogs used in the UI were opened from the candidate page) | NOT TESTED beyond the guard |
| `scheduleInterviewAction` | recruiter | PASS | UI (Other link and In person; location required; moves the candidate to Interview); DB (rounds, past dates refused, calendar token); UNIT | PASS (Google Meet: NOT TESTED) |
| `feedbackAction` | recruiter | PASS | UI (4 stars, Pass: "Feedback saved."; interview Completed); DB; UNIT | PASS |
| `cancelInterviewAction` | recruiter | PASS | DB (cancel; cancelling again changes nothing; another department's manager refused); UNIT (the cancellation calendar file is METHOD:CANCEL). UI: NOT TESTED | PASS (logic); UI NOT TESTED |
| `createOfferAction` | recruiter | PASS | UI ("Offer drafted. Generate the letter, then send it."); DB; UNIT (positive salary, two dates) | PASS |
| `generateLetterAction` | recruiter | PASS | UI: refused cleanly with the "File uploads aren't set up yet" message and the offer stays a draft; DB with a stand-in store: a real PDF is generated and stored. **Real store: NOT TESTED** | PASS (not-set-up path and logic); real store NOT TESTED |
| `sendOfferAction` | recruiter | PASS | UI: same clean refusal, candidate stays at Interview (nothing half-done); DB (letter, mail not set up path, status sent, candidate moves to Offer). A real email: NOT TESTED | PASS (logic); mail NOT TESTED |
| `withdrawOfferAction` | recruiter | PASS | DB (an accepted offer cannot be withdrawn; a declined one can, and is removed). UI: NOT TESTED | PASS (logic); UI NOT TESTED |
| `saveDepartmentAction` | HR | PASS | UI ("Department saved."); DB (the name is unique ignoring case; no seeding) | PASS |
| `setDepartmentActiveAction` | HR | PASS | DB (deactivating; the department's jobs leave the openings feed). UI: NOT TESTED | PASS (logic); UI NOT TESTED |
| `deleteDepartmentAction` | HR | PASS | DB (a department that has jobs is deactivated instead of deleted; an empty one is deleted and its managers go with it). UI: NOT TESTED | PASS (logic); UI NOT TESTED |
| `addRecruiterAction` | HR | PASS | UI (Sunita added; Rohan refused with the "give their role the Use Recruitment permission" message); DB (also refuses a person with no permission) | PASS (the refusal is an ADDITION, not in the hub) |
| `removeRecruiterAction` | HR | PASS | UI ("Access removed."); DB | PASS |
| `saveRoundNamesAction` | HR | PASS | DB (HR saves, a manager is refused; PERM also sends too many names). UI: NOT TESTED | PASS (logic); UI NOT TESTED |
| `saveEmailTemplatesAction` | HR | PASS | DB (all template keys are required; the saved text overrides the default; negative cases). UI: NOT TESTED | PASS (logic); UI NOT TESTED |
| `markNoticesReadAction` (ADDITION, not in the hub) | recruiter | PASS | DB (only the person's own rows). UI: NOT TESTED | PASS (logic); UI NOT TESTED |

Public actions (`lib/recruitment/actions/apply.ts`; no sign-in, the token is the key; the matrix test calls them signed out and as every role, with valid and invalid tokens, and checks nothing is written):

| Action | PERM | Behaviour checked | Status |
|---|---|---|---|
| `startPublicUpload` | PASS | DB (active form only, new id, allowed type and size; 503 without Blob). Real upload: NOT TESTED | PASS (guard and logic); real upload NOT TESTED |
| `submitPublicApplication` | PASS | DB (15 groups of checks: required answers, options, resume extension and size, duplicate email per job, closed job, inactive department, same upload id twice, extra files, the candidate and the notices to the department's managers and HR). The browser submit: NOT TESTED (no Blob token) | PASS (logic); browser submit NOT TESTED |
| `startPublicExtraUpload` | PASS | DB (a file question of the form only; extension rules). Real upload: NOT TESTED | PASS (logic); real upload NOT TESTED |
| `answerOfferAction` | PASS | UI (accept, then reload); DB (one answer only, status `sent`, not expired, withdrawn refused; accept sets the candidate to Hired and notifies) | PASS |

## 8. Database

| Check | Result |
|---|---|
| `0001_recruitment.sql` against an empty database compared with the schema Drizzle builds from `db/schema-recruitment.ts` plus `hr_notifications` | Identical (124 columns, 22 constraints, 35 indexes, 7 enums, 10 tables; 0 differences) |
| `0001_recruitment.sql` run again on an already-migrated database | No error, no change (also run again inside the DB test); no rows added (no department seed) |
| `0002_recruitment_permissions.sql` twice on a database with the default roles | Idempotent: Admin gets both permissions, no other default role gets either, a custom role is untouched (also in the DB test) |
| `0001_recruitment.rollback.sql` twice | Second run fine (also in the order check below); no `rec_*` table or enum left; `0001` applies again afterwards and gives the identical schema. A table-by-table comparison of the other ERP tables before and after was **not** run (the rollback only names `rec_*` objects and the guarded `hr_notifications`, which can be read in the file) |
| Shared `hr_notifications` with Attendance, both orders (scratch script, 10 checks, all pass) | Roll back Recruitment while Attendance is installed: table and Attendance's notices kept, only `kind = 'recruitment'` rows deleted; then rolling back Attendance drops the table. Roll back Attendance while Recruitment is installed (with Recruitment's notices, and again with none): table kept (this needed the one change to `drizzle/attendance/0001_attendance.rollback.sql`), only `kind = 'attendance'` rows deleted; then rolling back Recruitment drops the table. Recruitment alone: its rollback drops everything including the table. The script is not in the repo |
| Existing ERP tables | None altered, dropped or renamed (only `role_permissions` gets new rows through `0002`) |
| Person columns | Bare `uuid` with no foreign key (as in the hub); a hiring record outlives an account |

## 9. Mutation checks (do the tests catch a broken guard?)

| Change made temporarily | Tests that failed | Restored |
|---|---|---|
| Remove `j.status = 'open'` from the public openings query | the feed DB test | yes, verified |
| Let `interviewByCalendarToken` ignore the token | the DB test ("a wrong, short, odd or empty token gets nothing") and the matrix public-routes test | yes, verified |
| Let the "global" (HR) guard accept `recruitment.use` | the matrix actions test and the "use without a department" test | yes, verified |
| Let the "recruiter" guard drop `users.manage` | the matrix actions test and the staff-routes test | yes, verified |

(Four changes, seven failing tests in all.)

## 10. Data comparison with the original (:3500, read only)

| Item | Result |
|---|---|
| Page structure (headings, table headers, buttons, labels, inputs) on 14 screens | Identical for Dashboard, Candidates, Candidate, Interviews, Forms, New form, Edit form, Settings, Apply. Different only in the department dropdown lists on Jobs, New job, Edit job, Pipeline, Offers (the hub lists its five departments, ERP1 lists the ones HR created: by design, no department is seeded) |
| CSV header row, file name pattern, content type | Identical |
| CSV row order for rows with the same timestamp | Differs (no secondary sort in either; not a defect) |
| Stage names and order | Same seven stages (New, Screening, Shortlisted, Interview, Offer, Hired, Rejected) |
| Email template wording | The hub's HR wording; the organisation's name comes from the `{organisation}` placeholder instead of being written in (UNIT: no default text names MCCIA) |
| The refused view for a person with no access | Hub: redirected to its home; ERP1: ERP1's "No access" view (a decision, not a defect) |

## 11. Not tested (and why)

- Real resume and form-file upload and download, and real offer-letter upload and download: no Vercel Blob token on this machine. The "not set up" answers (UI, 503) and the logic with an in-memory stand-in store were tested.
- A submitted application in the browser, end to end: blocked by the upload step above. The application row for the later UI flows was inserted by a script.
- A real email (candidate and staff mails): no SMTP settings here. The "email is not set up" path (nothing thrown, a timeline line) is tested.
- Real AI screening (Gemini): no key. The "no key" path is tested.
- Google Calendar and Google Meet links: no Google account here; the Meet option is correctly hidden when not configured.
- Pipeline board moves by click or drag, the interviews calendar view toggle, the Settings round-name and email-template saves by click, and the other UI clicks marked "UI NOT TESTED" above. Their logic is covered by DB and UNIT, their permissions by PERM.
- `listOpeningsWithApplicationCounts` over HTTP (it is a library function with no route or screen; covered by DB).
- Vercel deployment, the Vercel firewall, and throttling (public endpoints are unthrottled by decision).
- Dark mode: the hub's Recruitment followed the hub-wide theme; ERP1 has no dark theme and the module has none.
- The App Hub's own tests: there are none for Recruitment.

## 12. Defects found and fixed during the work

- `lib/recruitment/google-calendar.ts` had a syntax error from the copy; fixed. Route handlers had used the generated `RouteContext` type, which broke the type check while stale; replaced by explicit params types, and `next typegen` re-run.
- The public openings feed would have **failed in production when `APP_URL` is not set** (the shared site-URL helper refuses to guess there). Fixed: the feed answers with the path only (`applyPath`, and `applyUrl` holding the path). Covered by a DB test.
- `tests/users.db.test.ts`: the Operator's default permission list had not been updated for `attendance.use` when Attendance was ported (found only when the whole suite ran). Test fixed (one line). Not a product defect.
- The test for `saveEmailTemplatesAction` first sent too few template keys (the action requires all of them); two expectations about HR's counts and the dashboard were first wrong; two always-true assertions were removed. All test fixes, not product changes.
- The Attendance rollback SQL dropped `hr_notifications` without knowing Recruitment uses it too; fixed with the guard described in section 8, and the two Attendance docs were corrected where they became untrue.

Not fixed on purpose (not Recruitment's): the HR Studio route missing from the permission matrix list (the one failing matrix test); `lib/data-loaders.test.ts` (Windows line endings); `tests/bookings.db.test.ts` (a hard-coded date in the past).

Seen once and not understood: one browser console hydration warning (the menu link for `/recruitment` rendered differently on server and client, on `/hr`) while test roles were being changed in quick succession on the dev server; it did not repeat in 30 further loads as the same people, and the production build was not checked for it. Reported, not traced.

Upstream quirk kept as in the original: `lib/recruitment/ics.ts` escapes `;` with `\;` written inside a JavaScript string, which yields a plain `;` (identical in the hub's source). A summary or location containing `;` may be read wrongly by a calendar app.

## 13. ADDITIONS, not in the hub: Recruitment inside HR Studio (task of 2026-12-17)

These do not exist in the App Hub. How they work is in `HR-LINK-INTEGRATION.md`. "LIVE" means driven in a real browser on ERP1 :3600 against the local demo database `erp_hr_demo`.

| # | Addition | Evidence | Status |
|---|---|---|---|
| R1 | The "Recruitment" entry is removed from ERP1's main menu; every `/recruitment` URL, permission and public page is unchanged | LIVE: Demo Admin's main menu has no Recruitment entry and `/recruitment/admin` still opens on its own with header and menu | PASS |
| R2 | HR Studio's "Recruitment" tab frames the module (`/recruitment/admin`) with ERP1's header and menu hidden | LIVE (job counts and pipeline new 1, screening 1, shortlisted 1 shown in the frame); UNIT `lib/hr-link/tabs.test.ts` | PASS |
| R3 | HR Studio's own native jobs and candidates screen is hidden behind one constant (`HIDE_NATIVE_RECRUITMENT`), so there is one recruitment system | LIVE: exactly one "Recruitment" tab. With the constant `false` the native tab returns and the module gets "Recruitment module" | `true`: PASS. `false`: UNIT only (tab list); NOT TESTED in a browser |
| R4 | The tab is drawn only for people the module itself lets in (Recruitment Admin, ERP Admin, or "Use Recruitment" with at least one department) | PERM (every default and custom role, with and without a department, signed out); LIVE for the Admin (true) and the Manager, an Operator and the Board Member (false) | PASS. A live check of a "Use Recruitment" plus department manager: NOT TESTED (PERM only) |
| R5 | A person the module refuses still gets "No access" inside a forced frame, with no data | LIVE as the Manager, an Operator and the Board Member for `/recruitment/admin` and `/recruitment/admin/candidates`; `/api/recruitment/candidates/export` answers 403, signed out 401 | PASS |
| R6 | HR Studio's "No access" screen offers "Open Recruitment" to an ERP recruiter who has no HR Studio account | Code written; NOT TESTED live | NOT TESTED |
| R7 | Demo data: department Production, open job "Production Engineer" with a form link, candidates Aarav Joshi (new, 78), Neha Rane (shortlisted, 86), Vikram Shah (screening, 41); replaced on every `db:reset` | `db/demo-hr.ts` through `npm run db:reset`; LIVE | PASS |
| R8 | **"Add to HR Studio"** on a **hired** candidate: a dialog (HR Studio department chosen from HR Studio's own list, the same-named one pre-selected; joining date from the accepted offer, else today) creates the HR Studio employee record through HR Studio's own path (`validateRecord`, `store.save`); no pay, no login, no department added; "Already in HR Studio" by email (any case, any status), badge "In HR Studio" on the candidate page and the Pipeline card (HR and Admin only); Activity log line (area Recruitment, "added to HR Studio") and a Timeline line. Server check: `assertGlobal()` (recruitment.admin or users.manage) and `hired` only | DB `tests/hr-link-employee.db.test.ts` (18 tests: hired only, admin only, department match and refusal, fields, joining date, existing email (case, status), pressed twice and at once, no workspace, store down, HR Studio validation error, demo vs company workspace, log lines, hired creates nothing, Attendance sync once); mutation check (guards loosened: 4 tests failed, restored); PERM (`hrStudioChoicesAction`, `addToHrStudioAction` for every default and custom role, signed out, and the "use only, no department" role); LIVE on :3600 in the demo: candidate Neha Rane moved to Hired the normal way, button shown to Admin only, dialog, employee created in HR Studio (Operations, designation "Production Engineer", contact from her phone, pay 0, Active, no login), badge on the page and the Pipeline card; the Manager role made a department manager for the test (no button, no badge) and Rohan (No access); undone afterwards (see `HR-LINK-INTEGRATION.md` section 8) | PASS. NOT TESTED: the dialog's "Already in HR Studio" and error states in a browser (DB tests only) |
| R9 | `listOpeningsWithApplicationCounts` (item 3 of the additions in the integration doc) | Written for an HR Studio tab, then not used (the module is framed whole); still covered by DB | unused |
| R10 | `tests/recruitment.db.test.ts` made independent of a shared test database: its cleanup now clears every `rec_departments` row (the demo seed leaves "Production"), and the "recruiters of a department" check looks only at its own `zzr-` people (demo users also hold `recruitment.admin`). Found by the full `--project db` run; the module code was not at fault | full `--project db` run: Recruitment 15 of 15 | PASS |
