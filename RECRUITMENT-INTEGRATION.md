# Recruitment inside ERP1 (branch `feature/apphub-hr-modules`)

The MCCIA App Hub's **Recruitment** application (jobs, application forms with a public link, candidates, AI screening of resumes, the pipeline,
interviews with calendar files and optional Google Meet, offers with a generated PDF letter and a public accept/decline page, notices to the
hiring people, settings for departments and email templates) is copied into ERP1. Its screens, fields, validations, calculations, workflows,
reports and role behaviour are the original's. It opens at **/recruitment** (it goes straight to
**/recruitment/admin**), with ERP1's own sign-in, sessions and permissions. There
is no second login. **Where people find it (changed by the HR Studio link task, 2026-12-17):** the entry "Recruitment" is no longer in ERP1's main menu. It lives inside HR Studio, as the "Recruitment" tab, which frames this same module (`HR-LINK-INTEGRATION.md`); every `/recruitment` URL, permission and the public pages are unchanged and still work when opened directly. Put the entry back by restoring it in `components/layout/nav.ts`. Candidates use two public pages, **/apply/[token]** and **/offer/[token]**, which need no sign-in (section 3, item 2).

Status: local only (worktree `D:/ERP-apphub-hr`). Nothing is committed or pushed. The App Hub source and its running copy were only read.

Companion file: `RECRUITMENT-PARITY.md` (every screen, action and route of the original, with PASS / FAIL / NOT TESTED and how it was checked).
It also lists the additions that are not in the hub, marked "ADDITION, not in the hub".

---

## 1. What was copied, and where it lives

Copied files keep the original's names and contents (a copy only changes where it asks "who is this?", where it stores a file, where it sends
a mail, which URL it uses, its imports, and the wording that named the MCCIA hub). Everything else is the original's logic.

| App Hub (read-only source) | ERP1 |
| --- | --- |
| `src/app/recruitment/**` (13 staff pages: dashboard, jobs, new job, edit job, candidates, candidate, pipeline, interviews, offers, forms, new form, edit form, settings; layouts, error page, the `/recruitment` redirect) | `app/(app)/recruitment/**` |
| `src/app/(rec-public)/apply/[token]`, `offer/[token]` | `app/(rec-public)/apply/[token]`, `offer/[token]`, plus a small layout of its own (the candidates are outside the signed-in ERP) |
| `src/app/api/recruitment/{candidates/export, offer/[token]/letter, offers/[id]/letter, resume/[id], interview/[token]/ics}` | `app/api/recruitment/...` (same five) |
| `src/components/recruitment/**` (14 components, `ui.tsx`, `use-act.ts`) | `components/recruitment/**` (plus `host/`, `NoticeList.tsx`, `recruitment-theme.css`) |
| `src/lib/recruitment/**` (jobs, forms, candidates, interviews, offers, AI screening, ICS, Google Calendar, email layout and notices, settings, validation, dashboard, activity ...) | `lib/recruitment/**` |
| `src/lib/recruitment/actions/{admin,apply}.ts` (25 + 4 server actions) | `lib/recruitment/actions/{admin,apply}.ts` (the same 29, plus `markNoticesReadAction`) |
| `src/db/recruitment-schema.ts` | `db/schema-recruitment.ts` |
| migrations `0056_recruitment.sql`, `0057_recruitment_calendar.sql` (final state of both) | `drizzle/recruitment/0001_recruitment.sql` (+ `.rollback.sql`, and `0002_recruitment_permissions.sql`) |
| `tests/` | the hub has **no tests of its own** for Recruitment. New: `lib/recruitment/recruitment.test.ts` (37 unit tests), `tests/recruitment.db.test.ts` (15 tests, 179 checks), Recruitment rows in `tests/permission-matrix.db.test.ts` |

Files that are **rewritten for the ERP** (they are the only places that know about users, sessions, files and mail):

| File | What it does now |
| --- | --- |
| `lib/recruitment/host-adapter.ts` | Everything Recruitment asks of "the host": who is asking and which departments they may see, people lookups (interviewer picker, ERP users by id), whether a person can open Recruitment, HR, the bell, email, the site address, the organisation's name and address, the Activity log. Backed by ERP1's `app_users`, roles, `hr_notifications`, `settings`, `activity_log`. |
| `lib/recruitment/dal.ts` | Page guards (`requireRecruiter`, `requireGlobal`) and action/route guards (`assertRecruiter`, `assertGlobal`) on ERP1's `need()` / `allow()` (`lib/auth/guard.ts`). `inDepartments()` (the hub's per-department SQL filter) is the hub's. |
| `lib/recruitment/rec.manifest.ts` | The vocabularies (stages, statuses, labels) as in the hub; the hub's role names and URL constants removed. |
| `lib/recruitment/storage.ts` | Resumes and offer letters on ERP1's private Vercel Blob store instead of Supabase Storage. |
| `lib/recruitment/host/*.ts` | Small module-local copies of hub helpers (`log-error`, `site-url`, `mail`). |
| `components/recruitment/host/*.tsx` | The hub's shared Toast, Modal, ConfirmDialog, MobileMenu, and the new NotificationBell. |

New files with no counterpart in the hub are listed in section 3b.

---

## 2. How the hub's concepts map to ERP1

| App Hub | ERP1 |
| --- | --- |
| `users` (id uuid, name, email) | `app_users` (`id`, `full_name`, `email`). **One employee master: the person key is `app_users.id`.** Every `rec_*` column that names a person is a bare `uuid` with **no foreign key** (as in the original: a hiring record outlives a person's account). |
| the hub's "Recruitment" tile (`user_app_access`) | permission **`recruitment.use`** (opens the module) |
| HR Admin / Support Admin / super admin ("every department" + Settings) | permission **`recruitment.admin`** ("Run Recruitment as HR"); the ERP **Admin** (`users.manage`) implies both |
| department manager (`rec_dept_admins` row) | unchanged: **data**, not a role. A row ties an ERP user to a department; they see only that department's jobs, candidates, interviews and offers. They also need a role with `recruitment.use` to open the module (the hub gave the module through the row alone). |
| interviewer (any hub user) | any active ERP user (picker over `app_users`); the interviewer does **not** need Recruitment access |
| `hub_notifications` | `hr_notifications` (shared by the HR modules: Recruitment writes `kind = 'recruitment'`, keys prefixed `rec:`) |
| `access_audit` | ERP1 **Activity log**, area `Recruitment` (every staff action writes one line under the person's name) |
| Supabase Storage (resumes, offer letters) | ERP1 private Vercel Blob store (`lib/blob.ts`) |
| `APP_BASE_URL` | `APP_URL` (ERP1's own setting; `BETTER_AUTH_URL` second) |
| hub nodemailer config | the same `SMTP_HOST/PORT/USER/PASS`; sender `SMTP_FROM`, else ERP1's `SMTP_FROM_EMAIL`; reply-to `REC_MAIL_REPLY_TO` as in the hub |
| `REC_ENABLED` flag, `flags.ts`, `tile.ts` | removed (the permission is the switch) |
| the hub's MCCIA organisation name, address, logo | the organisation in ERP1 **Settings > Organisation profile** (name, address, e-mail, phone); no logo (section 3, item 10) |

Who may open what (the hub's rules, on ERP1 permissions):

| Person | Recruitment | Settings (departments, managers, templates) |
| --- | --- | --- |
| ERP Admin (`users.manage`) or a role with `recruitment.admin` (HR) | every department | yes |
| a role with `recruitment.use` **and** at least one department-manager row | only those departments | no |
| a role with `recruitment.use` and **no** department | nothing: the pages answer the "No access" view and the routes and actions 403 ("Recruitment is for HR and department managers only."), as the hub showed such a person nothing | no |
| any other signed-in person | no access | no |
| signed out | sign-in page (pages), 401 (routes and actions) | |

Default roles after this change (`lib/auth/permissions.ts`; matches `0002_recruitment_permissions.sql` for an existing database):

| Role | recruitment.use | recruitment.admin |
| --- | --- | --- |
| Admin | yes | yes |
| Manager, Sales, Accounts, Planner, Operator, Store, Viewer | no | no |

To make someone HR: a role that has **Run Recruitment as HR** (area "Recruitment" in Settings > Roles). To make someone a department
manager: give their role **Use Recruitment**, then add them in Recruitment > Settings > Department Managers (the screen refuses a person
whose role cannot open Recruitment yet, and says what to do).

---

## 3. Every difference from "copy as is", and why

1. **Permissions replace the hub's tile and admin roles.** Two new permissions, `recruitment.use` and `recruitment.admin` (area "Recruitment"). Default roles: **Admin only** (decision taken by the owner's coordinator; `0002` grants to Admin only). Consequence to know: **every ERP Admin is also HR**. Department-manager and interviewer logic stays data (`rec_dept_admins`), keyed on `app_users.id`.
2. **Two public pages and three token routes work without an ERP sign-in** (a candidate has no account), as in the hub: `/apply/[token]`, `/offer/[token]`, `/api/recruitment/offer/[token]/letter`, `/api/recruitment/interview/[token]/ics`, and the new upload ticket `/api/recruitment/upload` (item 3). They sit outside the signed-in layout with a small layout of their own (organisation name and "Careers"), and are listed in `proxy.ts` (`PUBLIC_RECRUITMENT`) **before the demo password gate**, because an applicant cannot know it. The token checks are the hub's, identical: a token must match `^[A-Za-z0-9_-]{16,64}$`; the apply page needs an active form whose job (if it has one) is open, and a submitted application is refused unless the job is open and its department is active; an offer's letter is refused (404) while the offer is a draft; an offer is answered once, while `sent` and not past its expiry; a calendar token opens only its own interview. A token never reads another candidate's data (tested, with a mutation check). **There is no rate limiting** on these endpoints (the hub had none either; it is listed in section 10).
3. **Files in the private Vercel Blob store.** Keys: `<blob env>/recruitment/resumes/<candidate id>/resume.<pdf|doc|docx>` (and `<question id>.<ext>` for a form's file questions: also png, jpg, jpeg), `<blob env>/recruitment/offers/<offer id>/offer-letter.pdf`. Limits as in the hub: 10 MB, those types. The hub handed the browser a signed Supabase upload link; here the browser asks `/api/recruitment/upload` for a **short-lived ticket** (10 minutes, one file, no random suffix). The ticket is given only if the request carries the token of an **active** application form, the path is exactly `…/resumes/<new uuid>/<resume or one of this form's file question ids>.<allowed ext>`, and the uuid does **not already belong to a candidate** (this last check is an addition: nobody can add to or replace an existing application's files). Staff download a resume through `/api/recruitment/resume/[id]`, which checks the department and **streams the file** (never a storage address; `?view=1` shows it inline, `?field=<question id>` returns a form's file answer); the hub redirected to a signed link. Without `BLOB_READ_WRITE_TOKEN` the app shows ERP1's usual "File uploads aren't set up yet" message at the step that needs the store (applying, generating a letter, sending an offer); nothing is half done.
4. **Email.** Module-local nodemailer with the hub's `SMTP_*` names; sender `SMTP_FROM` else `SMTP_FROM_EMAIL`; `REC_MAIL_REPLY_TO` (empty: the organisation's e-mail from Settings). With no SMTP configured nothing is sent and nothing throws; the candidate's Timeline records "Email not sent (email is not set up)", as in the hub. Links in emails (apply, offer, calendar) use `APP_URL`.
5. **AI screening** (Gemini) is the hub's code. The key only comes from the environment (`GEMINI_API_KEY`, which ERP1 already knows; `REC_AI_MODEL` optional). Without a key a candidate is simply not screened (the page says why). Not tested live (no key here).
6. **Google Calendar / Google Meet** is the hub's code and is optional (`GOOGLE_OAUTH_CLIENT_ID`, `GOOGLE_OAUTH_CLIENT_SECRET`, `GOOGLE_OAUTH_REFRESH_TOKEN`, `GOOGLE_CALENDAR_ID`). **The hub has no in-app Google sign-in or redirect flow**: the refresh token is made once, outside the app, in Google's OAuth Playground (redirect URI `https://developers.google.com/oauthplayground`, scope `https://www.googleapis.com/auth/calendar.events`). So there is no redirect URI to derive from `APP_URL`. Without these, the "Google Meet" choice is not offered and an interview is "Other link" or "In person", exactly as in the hub. Not tested live (no Google account here).
7. **No departments are seeded.** The hub's migration created five MCCIA departments; ERP1 does not. HR make them in Recruitment > Settings > Departments (a screen the hub already had). Nothing in the module names MCCIA's departments.
8. **`hired` only sets the status.** No employee is created, as in the hub. ERP1 has one employee master (`app_users` / HR Studio); **one explicit exception, added by the HR Studio link task:** an **Add to HR Studio** button on a hired candidate (HR and the ERP Admin only) creates the HR Studio employee record when a person presses it, never automatically (`HR-LINK-INTEGRATION.md` section 8).
9. **Cache Components.** ERP1 has Cache Components on. Every page has `export const instant = false`, and the layouts keep their dynamic part (session, counts) in a `<Suspense>` frame that starts with `await connection()`. Structure only, not behaviour. As on every ERP1 page, a refused staff page answers HTTP 200 with the "No access" view (the status goes out before the streamed frame is known); `/recruitment` itself answers a real 403, and the routes and actions answer a real 401 / 403. Route handlers use `{ params: Promise<...> }` typing instead of `RouteContext<...>` (the generated route types are stale while a dev server is running).
10. **Organisation branding.** Every place that named MCCIA now uses ERP1's organisation profile (`settings` table: name, address, e-mail, phone) or generic wording: the public header and footer of the apply and offer pages, the email layout, the offer letter's header and signature block (signature line "Authorised signatory"), the default email templates, the Settings screen's hints, the "email is not set up" line. Email templates (editable in Settings) gain a placeholder **`{organisation}`** next to the hub's (the hub's defaults had the name written in). **No logo** is used in emails or in the letter (the hub's was MCCIA's; the ERP has no logo setting). With no organisation name set, the headers show nothing and the texts say "us".
11. **Notices.** The hub's bell was the hub's own page. Recruitment writes `hr_notifications` and has its own bell in its frame, a page `/recruitment/admin/notifications`, a count route `/api/recruitment/notifications/unread` and an action `markNoticesReadAction` (it touches only the person's own rows). Who is told is the hub's rule: the department's managers and HR.
12. **Audit.** Every staff action (jobs, forms, stage moves, notes, re-screening, interviews, feedback, offers, departments, managers, round names, email templates) writes a line to ERP1's Activity log, area "Recruitment", under the person's name (`lib/areas.ts` names the two pages for the log; `ActivityArea` and the Activity filter gain "Recruitment"). The hub kept its own candidate Timeline (unchanged) and no general audit for these.
13. **Adding a department manager checks the person's role** (`addRecruiterAction`; new, see 3b).
14. **No-access.** The hub's redirect-home for a person with no department is replaced by ERP1's `forbidden()` (its friendly "No access" page). Signed out goes to the ERP sign-in; a temporary password goes to `/change-password`; a shop-floor PIN session is refused like anyone without the permission.
15. **Look.** The original's CSS is scoped under `.rec-root` (`components/recruitment/recruitment-theme.css`, the hub's teal tokens on a white page); `app/globals.css` is not edited. **There is no dark theme**: the hub's Recruitment followed the hub-wide dark mode, which belongs to the hub's shell; ERP1 has none. The hub's `HubBackLink` ("back to the hub") is a plain "Home" link. Forms pages show the apply link relative when `APP_URL` is not set (the hub fell back to MCCIA's address).
16. **New dependencies** (please review, section 6): `mammoth` (reads .docx resumes for the AI screening), `@googleapis/calendar` and `google-auth-library` (Google Calendar). Same names and ranges as the hub (`^1.13.0`, `^20.2.0`, `^11.3.4`). No existing package was upgraded. ERP1 keeps `nodemailer ^9.1.1` (the hub's is `^10.2.1`; the calls used are the same) and the zod it has. Installing `google-auth-library ^11` as a direct dependency moved `@google/genai`'s own copy (10.9.1, unchanged) into `node_modules/@google/genai/node_modules/` and updated three small shared packages (`gaxios`, `gcp-metadata`, `google-logging-utils`) in the lock file.
17. **People lookups.** Everything the module reads about a person (names and e-mails of managers, interviewers, people to notify) goes through `lib/recruitment/host-adapter.ts` on `app_users`; no module code refers to the hub's `users` table. The module's own queries on `rec_*` are the hub's raw SQL as it was.
18. **Interviews.** Interviewer and "schedule with" pickers search active ERP users (the hub searched hub users). An in-person interview asks for its location, as in the hub.
19. **`.env.example`** has a new "Recruitment" block (section 5).
20. **Existing tests touched.** `tests/permission-matrix.db.test.ts`: Recruitment actions, staff routes, public routes, the feed, and four custom roles (no Recruitment, "use" only, HR only, `users.manage` only) next to the default roles. `tests/users.db.test.ts`: one expected list (the Operator's default permissions) needed `attendance.use`; this was left over from the Attendance work (found by running the whole database suite).

What did **not** change: the stages and their labels, the job, form and application rules and messages (required fields, option checks, duplicate-email rule, closed-job message), the scoring/screening prompt and thresholds, the pipeline and filters, the CSV columns and the file name, the interview rules (past dates refused, rounds, feedback and outcomes, "last round passed"), the calendar file (iCalendar, sequence on cancel), the offer rules (expiry, one answer, accept sets `hired`), the email templates and their placeholders, the dashboard figures (India time), who sees which department.

### 3b. Additions that are not in the hub

These do not exist in the App Hub. They are marked "ADDITION, not in the hub" in `RECRUITMENT-PARITY.md`.

1. **Public openings feed** `GET /api/public/jobs` (no sign-in; JSON `{ "jobs": [...] }`; CORS `Access-Control-Allow-Origin: *`; `Cache-Control: public, s-maxage=60, stale-while-revalidate=300`; `OPTIONS` answers 204; no other method). It follows the Events feed's pattern. Each opening has only what the public apply page already shows: `title`, `department`, `employmentType` and `employmentTypeLabel`, `description`, `requirements`, `applyPath` (`/apply/<token>`), `applyUrl` (absolute when `APP_URL` is set; a Vercel preview's own address; `http://localhost:3000` in local development; only the path in production without `APP_URL`). **Never** counts, candidates, notes, vacancies, tokens other than the apply link, ids, or closed/draft/on-hold jobs. A job is listed only when an application to it would be accepted through a form with a link: the job is `open`, its department is active (the submit action's own test), **and an active form is linked to it**. An open job with no linked form is not listed (the hub has no "location" field, so none is returned). Library: `lib/recruitment/openings.ts` (`publicOpenings()`), `lib/recruitment/public-feed.ts` (headers).
2. **Careers page** `/website/careers` (public, own minimal layout, organisation name as the heading line, an Apply button to `/apply/<token>` for each opening, generic style). It reads the same function as the feed.
3. **Staff counts** `listOpeningsWithApplicationCounts({ all? })` in `lib/recruitment/openings.ts` (no screen; written for an HR Studio tab, then not used: the final design frames the whole module instead, see `HR-LINK-INTEGRATION.md`). It needs `recruitment.use` or `recruitment.admin` (or the ERP Admin) and a department (else HttpError 401 / 403), shows exactly the jobs the hub's jobs list shows that person (HR every job, a department manager their departments' jobs), open jobs by default (`all: true` adds the others), each with `applications` (the same number as the hub's "Applicants" column, which the jobs list already showed) and its `applyPath`. At the time HR Studio was not touched; the later HR Studio link task touches two HR Studio files (`HR-LINK-INTEGRATION.md`, section on files).
4. **Notices page, bell, count route and `markNoticesReadAction`** (item 11 above).
5. **Upload ticket route** `/api/recruitment/upload` and the extra "id not already a candidate" check (item 3 above).
6. **`addRecruiterAction` checks that the person's role can open Recruitment**, with a message saying what to do (the hub's row alone gave the module).
7. **`{organisation}` placeholder** in email templates, and the "Authorised signatory" signature line.
8. **Add to HR Studio** (`addToHrStudioAction`, `hrStudioChoicesAction`, `components/recruitment/HrStudioButton.tsx`, `lib/hr-link/employee.ts`): a button on a hired candidate that creates the HR Studio employee record, for HR and the ERP Admin only, on a person's explicit press; the badge "In HR Studio" on the candidate page and the Pipeline card. Described in `HR-LINK-INTEGRATION.md` section 8 and listed as R8 in `RECRUITMENT-PARITY.md`.
8. **Activity-log lines** for every staff action (item 12).

---

## 4. Database

Additive only. No existing ERP table is altered, dropped or renamed.

New objects: 7 enum types `rec_*`, **9 tables** `rec_*` (`rec_departments`, `rec_dept_admins`, `rec_jobs`, `rec_forms`, `rec_candidates`, `rec_interviews`, `rec_offers`, `rec_activity`, `rec_settings`) with their foreign keys and indexes (including the unique ones: department name case-insensitive, form public token, offer response token, interview calendar token, and one manager row per person and department / one "all departments" row per person), and `hr_notifications` if it is not there yet (the table is the same one Attendance creates; `CREATE TABLE IF NOT EXISTS`, identical definition). **No seed rows**, no `UPDATE`.

| File | Use |
| --- | --- |
| `db/schema-recruitment.ts` | Drizzle schema (listed in `drizzle.config.ts` next to `db/schema.ts` and `db/schema-attendance.ts`; `hr_notifications` itself is defined in `db/schema-attendance.ts`) |
| `drizzle/recruitment/0001_recruitment.sql` | Hand-written, **idempotent** (enum guards, `IF NOT EXISTS`, foreign keys guarded). Creates everything above. Safe to run twice. |
| `drizzle/recruitment/0001_recruitment.rollback.sql` | Removes exactly what 0001 created. `hr_notifications` is dropped only when no other module's notices are in it **and** Attendance's tables are not installed (`att_shifts`); otherwise only `kind = 'recruitment'` rows are deleted. |
| `drizzle/recruitment/0002_recruitment_permissions.sql` | Grants the two permissions to the **Admin** role of an **existing** database. Only adds (`ON CONFLICT DO NOTHING`); a role an Admin renamed or created is not touched. |
| `drizzle/attendance/0001_attendance.rollback.sql` | **One Attendance file was changed**, because the two modules share `hr_notifications`: its drop now also requires that Recruitment's tables (`rec_jobs`) are absent, otherwise it deletes only `kind = 'attendance'` rows. Nothing else in it changed. |

Checked (see the parity file, section 7): the hand-written SQL builds the same schema as drizzle's own push of the whole schema (124 columns, 22 constraints, 35 indexes, 7 enums, 10 tables, no difference), twice; it runs again with no error and no change; the rollback leaves no `rec_` table or type, runs twice harmlessly, and 0001 applies again after it; install and rollback in both orders with Attendance keep `hr_notifications` and the other module's notices until the last module is rolled back.

### New database (demo, local)
```
npm run db:push                                      # creates the tables (db/schema.ts + schema-attendance.ts + schema-recruitment.ts)
psql "$DATABASE_URL_UNPOOLED" -f drizzle/recruitment/0001_recruitment.sql    # safe over a pushed schema; adds nothing but guards
```
Default roles are created by the app / `db:seed` / `db:reset` from `DEFAULT_ROLES`, which already carries the permissions. `db:reset` does not touch `rec_*` (they hold bare ids).

### Existing database (e.g. Neon production) - run once, in this order
```
psql "$DATABASE_URL_UNPOOLED" -f drizzle/recruitment/0001_recruitment.sql
psql "$DATABASE_URL_UNPOOLED" -f drizzle/recruitment/0002_recruitment_permissions.sql
```
or paste the two files into Neon's SQL editor. Take a backup first (`npm run db:backup`). Then deploy the code. If Attendance is also being installed, run its files too (any order; `hr_notifications` is created by whichever runs first).

---

## 5. Environment variables

All optional except where noted. Added to `.env.example`. **No value is written anywhere in the code or in this file.**

| Variable | Needed for | Notes |
| --- | --- | --- |
| `DATABASE_URL`, `DATABASE_URL_UNPOOLED` | the module | ERP1's own |
| `APP_URL` | links in emails, the feed's `applyUrl` | ERP1's existing setting; in production set it (no `/` at the end) |
| `BLOB_READ_WRITE_TOKEN` | resumes, form file answers, offer letters | ERP1's existing token for the **private** store; without it applying and generating/sending a letter say "File uploads aren't set up yet" |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS` | email | ERP1's existing SMTP settings; without `SMTP_HOST` nothing is sent |
| `SMTP_FROM` | sender | empty: `SMTP_FROM_EMAIL` |
| `REC_MAIL_REPLY_TO` | candidates' replies | empty: the organisation's e-mail in Settings |
| `GEMINI_API_KEY` | AI screening | ERP1's existing name; empty: no screening |
| `REC_AI_MODEL` | AI screening | empty: a list of Gemini models is tried in order |
| `GOOGLE_OAUTH_CLIENT_ID`, `GOOGLE_OAUTH_CLIENT_SECRET`, `GOOGLE_OAUTH_REFRESH_TOKEN` | Google Meet links | all three, or none; refresh token from the OAuth Playground (section 3, item 6) |
| `GOOGLE_CALENDAR_ID` | Google Meet links | empty: the account's primary calendar |

Removed from the original: `APP_BASE_URL` (use `APP_URL`), `REC_ENABLED`, the Supabase variables.

---

## 6. Setup and deployment checklist

1. Back up, then run the SQL (section 4). On Vercel/Neon use the direct (unpooled) connection.
2. Set `APP_URL`, `BLOB_READ_WRITE_TOKEN` (private store), SMTP if mail is wanted, `GEMINI_API_KEY` if AI screening is wanted, and the Google values if Meet links are wanted. Redeploy.
3. Sign in as an Admin. Open **Settings > Organisation profile** and check the name, address and e-mail (they appear on the public pages, the emails and the offer letter).
4. Open **Recruitment > Settings** and create the **departments**. Set the interview round names and edit the email templates if you want.
5. Give HR their role (Settings > Roles: "Run Recruitment as HR"). For a department manager: give their role "Use Recruitment", then add them under Department Managers.
6. Create a job, then a form under Forms linked to it (the form's link is `https://<APP_URL>/apply/<token>`; the careers list is `https://<APP_URL>/website/careers`).
7. Public endpoints have no rate limiting (section 10). If the careers list is embedded on another website, that site calls `GET /api/public/jobs`.

**Please review: new dependencies** (`package.json` and `package-lock.json`): `mammoth ^1.13.0` (1.13.1 installed), `@googleapis/calendar ^20.2.0` (20.2.0), `google-auth-library ^11.3.4` (11.4.1). `jose` was added earlier by the Attendance work.

## 7. Rolling back

1. Stop sending people to it (the menu entry is already gone, the HR Studio "Recruitment" tab shows for holders of the permissions below, and the native HR Studio jobs/candidates tabs come back with `HIDE_NATIVE_RECRUITMENT = false` in `components/hr-link/config.ts`) (remove the role permissions: `DELETE FROM role_permissions WHERE permission IN ('recruitment.use','recruitment.admin');`). The public pages keep working until the code is removed (they are token-gated); an open form can be closed from Forms first.
2. Back up (`npm run db:backup`). **The rollback deletes all recruitment data** (jobs, candidates, offers, interviews; the resume and letter files in Blob stay and can be removed by hand under `<env>/recruitment/`).
3. `psql "$DATABASE_URL_UNPOOLED" -f drizzle/recruitment/0001_recruitment.rollback.sql`
4. Remove the code (the files in section 1, the edits in section 8) or leave it unused. Nothing outside the files in section 8 depends on it.

## 8. Existing ERP1 files that were edited (all small and additive)

`lib/auth/permissions.ts` (two permissions; Admin gets them through `ALL_PERMISSIONS`), `components/layout/nav.ts` (the menu entry and BriefcaseBusiness icon were added here and later removed again: Recruitment is reached from HR Studio), `lib/areas.ts`, `lib/activity.ts` and `lib/activity-data.ts` (area "Recruitment"), `drizzle.config.ts` (schema array), `proxy.ts` (public paths, section 3 item 2), `.env.example` (Recruitment block), `package.json` and `package-lock.json` (three dependencies), `drizzle/attendance/0001_attendance.rollback.sql` (the shared `hr_notifications` guard), `ATTENDANCE-INTEGRATION.md` and `ATTENDANCE-PARITY.md` (the sentences that became untrue), `tests/permission-matrix.db.test.ts` and `tests/users.db.test.ts` (section 3 item 20). `db/schema-attendance.ts` is unchanged (it still defines `hr_notifications`).

## 9. Tests (all runnable locally)

```
npx tsc --noEmit -p .
npx eslint lib/recruitment components/recruitment "app/(app)/recruitment" "app/(rec-public)" app/api/recruitment app/api/public app/website db/schema-recruitment.ts proxy.ts tests/recruitment.db.test.ts tests/permission-matrix.db.test.ts
npx vitest run --project unit                       # includes lib/recruitment/recruitment.test.ts (37 tests)
TEST_DATABASE_URL=<url of a throwaway database> npx vitest run --project db tests/recruitment.db.test.ts
TEST_DATABASE_URL=<url of another throwaway database> npx vitest run --project db tests/permission-matrix.db.test.ts
npm run build
```
(The database tests **drop and rebuild** the database named in `TEST_DATABASE_URL` each run: use a name that is only a test database, never the demo or a live one. In this work the Recruitment test and the permission-matrix test were each run on their own database; in a run of the whole suite on one database the matrix test's clean-up can collide with other files.) Results are in `RECRUITMENT-PARITY.md`.

## 10. Known limits and open points

- **Public endpoints are unthrottled**: the apply form and its upload ticket, `/offer/[token]`, the letter and calendar routes, the careers page and the feed. The hub had none either. Abuse paths: filling the database with junk applications (a form can be closed or its token changed by saving a new form), requesting upload tickets (a ticket is only for a valid open form, 10 minutes, one file, 10 MB), guessing tokens (24 random characters; refused tokens answer 404 with no detail). Worth putting a limit at the edge (Vercel Firewall) before the public form is advertised.
- **Orphan files are possible**: an applicant can upload a resume and never submit. Such files stay in `<env>/recruitment/resumes/<id>/` with no database row. A clean-up job is not part of the hub and was not added.
- `tests/permission-matrix.db.test.ts`, the test "every route is listed" **fails on the branch for a reason outside Recruitment**: the HR Studio route `app/api/hr/[[...path]]` (commit 26906e1) is not in its route list. Because that test stops at the "unlisted" assertion, its own per-role loop for routes is not reached; the Recruitment routes are therefore checked by their own tests in the same file (staff routes as every default and custom role and signed out; public routes as every role and signed out), and listed in `ROUTE_NEEDS` / `ROUTE_EXEMPT` so that none is "unlisted". It was left alone because it belongs to HR Studio.
- `lib/data-loaders.test.ts` fails on Windows (CRLF in its source scan); not a Recruitment file, failed before.
- `tests/bookings.db.test.ts` ("accepting a quotation with 3 services ...") fails today because it books time on 30 Nov 2026 and the real date is now 17 Dec 2026 (`cancelJobsForTickets` frees only bookings that end after now). Not Recruitment, failed before.
- **Not exercised end to end** (no key, token or server here; the code paths run and the "not set up" paths are tested): a real resume upload and download through Vercel Blob, a real offer-letter upload, a real email, real Gemini screening, real Google Calendar / Meet, installing nothing on a phone (Recruitment has no PWA).
- The ERP Admin is also HR (section 3 item 1). A split where an Admin is not HR would need a role decision by the owner (not done).
- **`hired` creates no employee** (item 8). The one exception is the explicit **Add to HR Studio** button (HR and the ERP Admin, on a hired candidate, a person presses it): it creates the HR Studio employee record only, with no pay and no login (`HR-LINK-INTEGRATION.md` section 8). An employee added that way cannot be deleted in HR Studio, only ended.
- **Upstream quirk, not changed**: the hub's `lib/recruitment/ics.ts` escapes `;` in iCalendar text with `.replace(/;/g, "\;")`, which produces a plain `;` (iCalendar wants `\;`). Identical in the hub's source. A summary or location containing `;` may be read wrongly by a calendar app. Left as the original.
- One browser console hydration warning (a navigation link mismatch in the ERP shell, dev mode only) was seen once while switching between test roles in quick succession; it did not repeat in 30 further loads of the same pages. Not traced.
- Departments are created by hand (item 7); with none, "Create job" has nothing to choose, and the screens say so.
- **Merging with the Events work.** The Events feed and page (made on `d:\ERP`, not yet committed there) live at `app/api/public/events` and `app/website/events`; this branch adds `app/api/public/jobs` and `app/website/careers` next to them, so no file is shared. That branch's `proxy.ts` already treats `/website` and `/api/public` as open prefixes; this branch lists the two Recruitment paths in `PUBLIC_RECRUITMENT` instead. After a merge the duplicate entries are harmless, and either may be removed.

### Decisions taken during the work (for the owner to confirm)

1. Access model: `recruitment.use` + at least one manager row opens the module; `recruitment.use` without a department gets "No access" (`forbidden()`); `recruitment.admin` or the ERP Admin sees everything.
2. Adding a department manager is refused when the person's role cannot open Recruitment.
3. The public bypass in `proxy.ts` comes **before** the demo password gate.
4. Resumes are streamed through the app (after the department check) instead of redirecting to a signed storage link; the upload ticket has the extra "id is not already a candidate" rule.
5. The openings feed lists an open job only when an active form is linked to it.
6. No logo; "Authorised signatory"; `{organisation}` placeholder; forms pages show relative links when `APP_URL` is not set.
7. The three new dependencies; `google-auth-library` as a direct dependency moved `@google/genai`'s copy to a nested folder (same version).
8. The shared-table rollback guard was added to Attendance's rollback SQL.
