# Attendance inside ERP1 (branch `feature/apphub-hr-modules`)

> In this version (the "Attendance:" pull request into main) Recruitment is not included, and the database part is `db/manual/2026-12-attendance.sql` (see the note at the top of HR-LINK-INTEGRATION.md). Mentions of Recruitment below describe the original branch.

The MCCIA App Hub's **Attendance** application (check-in and check-out, leave, work from home, regularization, comp-off, time tracking,
approvals, the Today board, HR people, trackers, reports, settings, phone notifications, install as an app) is copied into ERP1.
Its screens, fields, validations, calculations, workflows, reports and role behaviour are the original's. It opens like every other ERP1
module: **/attendance** (staff) and **/attendance/admin** (HR), sidebar entry "Attendance", inside ERP1's header and menu, with ERP1's own
sign-in, sessions and permissions. There is no second login. **HR Studio link (added 2026-12-17, `HR-LINK-INTEGRATION.md`):** the module stays a separate entry in the main menu (for the AutoCluster members who use it), and HR / Admin also get an "Attendance admin" tab in HR Studio that frames `/attendance/admin`. Completed attendance days and approved leave are also sent to HR Studio, one way, by a small hook after check-out, regularization approval, leave approval and cancellation; a failure there never changes what Attendance does.

Status: local only (worktree `D:/ERP-apphub-hr`). Nothing is committed or pushed. The App Hub source and its running copy were only read.

Companion file: `ATTENDANCE-PARITY.md` (every screen, action and route of the original, with PASS / FAIL / NOT TESTED and how it was checked).

---

## 1. What was copied, and where it lives

Copied files keep the original's names and contents (a copy only changes where it asks "who is this?", where it stores a file, where it sends a
mail, which URL it uses, its imports, and the wording that named the MCCIA hub). Everything else is byte-for-byte the original's logic.

| App Hub (read-only source) | ERP1 |
| --- | --- |
| `src/app/attendance/**` (12 staff pages, 9 admin pages, layouts, error pages, manifest) | `app/(app)/attendance/**` (the staff pages sit in the route group `(staff)`, so the URLs are the same as the original's) |
| `src/app/api/attendance/{export,debug-ip,files/[id],push/latest}` | `app/api/attendance/...` (same four) |
| `src/app/api/cron/attendance-reminders/route.ts` | `app/api/cron/attendance-reminders/route.ts` |
| `src/components/attendance/**` | `components/attendance/**` (plus `host/`, see below) |
| `src/lib/attendance/**` (calendar, leave rules, check-in rules, requests, approvals, timesheets, reports, feeds, jobs, push, ...) | `lib/attendance/**` |
| `src/db/attendance-schema.ts` | `db/schema-attendance.ts` |
| migrations 0044, 0045, 0046, 0050, 0052 (the final state of the 5 attendance migrations) | `drizzle/attendance/0001_attendance.sql` (+ `.rollback.sql`, and `0002_attendance_permissions.sql`) |
| `public/attendance-sw.js`, icons | `public/attendance-sw.js`, `public/icons/attendance*.png|svg` |
| `scripts` (VAPID key generator) | `scripts/att-vapid-keygen.mjs` |
| `tests/attendance-unit.ts` (160 checks) | `lib/attendance/attendance.test.ts` (vitest: the original's 160 checks, the two async push checks sharing one test, plus 1 ERP check = 160 tests) |
| `tests/attendance-integration.mts` (98 checks) | `tests/attendance.db.test.ts` (same checks, same order, on ERP users; 117 checks) |
| `tests/e2e/attendance*.mjs` (browser tests against the hub's own login) | **not ported** (they drive the hub's sign-in); replaced by browser runs against :3600, see the parity file |

Files that are **rewritten for the ERP** (they are the only places that know about users, sessions, files and mail):

| File | What it does now |
| --- | --- |
| `lib/attendance/host-adapter.ts` | Everything Attendance asks of "the host": who is asking, the members, HR, a person's facts, the CC picker, setting a manager, the bell, email, the site address, the request's IP, the error log. Backed by ERP1's `app_users`, roles, `att_user_profiles`, `hr_notifications`, the Activity log. |
| `lib/attendance/dal.ts` | Page guards (`requireMember`, `requireAdmin`) and action/route guards (`assertMember`, `assertAdmin`), on ERP1's `need()` / `allow()` (`lib/auth/guard.ts`). |
| `lib/attendance/att.manifest.ts` | The roles Attendance knows (`superAdmin`, `member`, `admin`) are derived from ERP1 permissions by `attRolesFor`. URL-pattern constants of the hub removed. |
| `lib/attendance/storage.ts` | Leave documents on ERP1's private Vercel Blob store instead of Supabase Storage. |
| `lib/attendance/host/*.ts` | Small module-local copies of hub helpers it used (`ip`, `csv`, `cycle`, `site-url`, `mail`, `log-error`), so Attendance imports nothing from outside `lib/attendance`, `@/db`, `lib/auth`, `lib/activity` and `lib/blob`. A unit test enforces this. |
| `components/attendance/host/*.tsx` | The hub's shared Modal, Toast, ConfirmDialog and SectionError, and the new NotificationBell. |

---

## 2. How the hub's concepts map to ERP1

| App Hub | ERP1 |
| --- | --- |
| `users` (id uuid, name, email) | `app_users` (`id` uuid, `full_name`, `email`). **One employee master: the person key is `app_users.id`.** Every `att_*` table keeps a bare `uuid` column for the person, with **no foreign key** (as the original did: history outlives a person's record). |
| `users.reporting_manager_id`, `users.designation` | `att_user_profiles.reporting_manager_id`, `att_user_profiles.designation` (new nullable columns, no FK). ERP1 has no such fields on `app_users`, and no existing table was altered. |
| the hub's "Attendance" tile (`user_app_access`) | permission **`attendance.use`** |
| App Admin of "Attendance Admin" (`app_admins`) = **HR** | permission **`attendance.admin`** |
| hub super admin | ERP1 **Admin** (`users.manage`), which implies both of the above |
| `hub_notifications` | `hr_notifications` (new, shared by the HR modules: Attendance writes `kind = 'attendance'`, Recruitment writes `kind = 'recruitment'`) |
| `access_audit` ("manager changed") | ERP1 **Activity log**, area `Attendance`, action `manager changed` |
| Supabase Storage (leave documents) | ERP1 private Vercel Blob store (`lib/blob.ts`) |
| `APP_BASE_URL` | `APP_URL` (ERP1's own setting; `BETTER_AUTH_URL` second) |
| hub nodemailer config | the same `SMTP_HOST/PORT/USER/PASS`; sender `SMTP_FROM`, else ERP1's `SMTP_FROM_EMAIL` |
| `ATT_ENABLED` flag, `flags.ts` | removed (the permission is the switch) |

Who is a **member** of Attendance: an active ERP1 user (`deactivated_at is null`, `can_sign_in`; demo accounts only when `DEMO_MODE=true`)
whose roles grant `attendance.use`, `attendance.admin` or `users.manage`. **HR** are the active holders of `attendance.admin` (with none, the
ERP Admins, so a request is never sent to nobody). A **manager** is not a role: it is data, the requester's reporting manager.

Default roles after this change (`lib/auth/permissions.ts`; matches `0002_attendance_permissions.sql` for an existing database):

| Role | attendance.use | attendance.admin |
| --- | --- | --- |
| Admin | yes | yes |
| Manager, Sales, Accounts, Planner, Operator, Store, Viewer | yes | no |

To make someone HR: give them a role that has **Attendance as HR** (`attendance.admin`) in Settings > Roles (area "Attendance").
To keep someone out of Attendance: use a role without `attendance.use` (a role built by hand; every default role except Admin only has `.use`).

---

## 3. Every difference from "copy as is", and why

1. **Permissions replace the hub's tile and App Admin.** Two new permissions, `attendance.use` and `attendance.admin` (area "Attendance"). Why: the ERP's rule is that access is a permission of a role. Consequence to know: **every ERP Admin is also HR** (Admin holds both), and HR queues and notices go to every holder of `attendance.admin`.
2. **Reporting manager and designation live on `att_user_profiles`** (two nullable columns added to the new table). The loop rule (`wouldCreateCycle`) is the hub's, copied. The People dialog has a new **Designation** field (the hub edited designation in its own user editor). No ERP table is altered.
3. **One branch, no teams.** The hub's branch labels and filters are dropped. ERP1 has no teams, so `teamId/teamName` are always `null` and the Today board's team filter shows only when teams exist (none).
4. **The CC picker (`searchHubUsers`) finds members only.** The hub searched every active user.
5. **The bell.** The hub's bell was the hub's own page. Attendance now writes `hr_notifications` and has its own bell in its frame, a page `/attendance/notifications`, a count endpoint `/api/attendance/notifications/unread`, and a server action `markNoticesReadAction` (it only touches the person's own rows).
6. **Audit.** `writeAudit` ("manager changed") is replaced by ERP1's `logActivity` (area "Attendance").
7. **Leave documents.** Supabase Storage is replaced by the ERP's private Vercel Blob store. Upload: the browser asks `/api/attendance/files/upload` (members only, only their own folder, PDF/JPEG/PNG/WebP/HEIC, 5 MB, no random suffix) for a short-lived ticket and uploads straight to Blob (server functions only take ~4.5 MB). Download: `/api/attendance/files/[id]` streams after the permission check (owner, the approver it was sent to, HR); the storage address never reaches the browser. Key: `<blobEnv>/attendance/leave/<userId>/<uuid>-<name>`. Without `BLOB_READ_WRITE_TOKEN` the app shows ERP1's usual "uploads are not set up" message.
8. **Email.** Module-local nodemailer with the hub's `SMTP_*` names; sender `SMTP_FROM` else `SMTP_FROM_EMAIL`. With no SMTP configured nothing is sent and nothing throws. The link in an email uses `APP_URL`; in production without it the link is left out (the mail still goes).
9. **Branding and defaults.** "MCCIA People" is now "Attendance"; no organisation name is hard-coded. **The default office is not set** (the original had MCCIA's coordinates): HR enter the office in Settings. Until then a phone punch is "remote" with no distance, and only the office IP/Wi-Fi counts as in office; the Settings page and the check-in card say so. Nominatim/Photon get the user agent `ERP-Attendance/1.0 (attendance area name)`. Feed texts "at MCCIA" became "with us", "Welcome to MCCIA" became "Welcome to the team".
10. **Cron.** `/api/cron/attendance-reminders` is in `vercel.json` (`*/15 3-13 * * 1-6`, UTC) and is protected by ERP1's `isVercelCron` (`CRON_SECRET`, at least 16 characters; without it the route refuses everyone). The hub's `ATT_ENABLED` gate and `flags.ts` are removed.
11. **PWA.** Manifest `/attendance/manifest.json`, `public/attendance-sw.js`, icons; `proxy.ts`'s matcher now also skips `attendance/manifest.json` and `attendance-sw.js` (browsers fetch them without cookies); `next.config.ts` adds `Permissions-Policy: geolocation=(self)` for `/attendance/:path*` only (check-in uses the phone's location). Install script globals were renamed `__attInstall` / `att-install-ready`. The install banner and button also get a `beforeinstallprompt` listener.
12. **Look.** Module-local host components (see section 1). The original's CSS is scoped under `.att-root` (`components/attendance/attendance-theme.css`, `app/(app)/attendance/attendance.css`); `app/globals.css` is not edited. Dark mode is the class `att-dark` on `.att-root` only (stored under `att-theme`), never on `<html>`, so it cannot restyle an ERP page. The Attendance bottom bar and the install banner sit above ERP1's own phone bar.
13. **Menu and names.** One "Attendance" entry (CalendarCheck icon) for people with `attendance.use` or `attendance.admin`; `lib/areas.ts` names `/attendance` and `/attendance/admin` for the Activity log; `ActivityArea` and the Activity filter list gain "Attendance". (A role with only `users.manage` and neither attendance permission can open the URLs but has no menu entry; Admin has both.)
14. **No-access.** The hub's `/attendance/no-access` page is removed; ERP1's `forbidden()` (its friendly "No access" page) is used. Signed out goes to the ERP sign-in; a temporary password goes to `/change-password`; a shop-floor PIN session is refused like anyone without the permission.
15. **Cache Components.** ERP1 has Cache Components on. Every page has `export const instant = false`, and the three layouts keep their dynamic part (session, counts) in a `<Suspense>` frame that starts with `await connection()`. This changes structure, not behaviour. As on every ERP1 page, a refused page answers HTTP 200 with the no-access view (the status is sent before the streamed frame is known); the routes and actions answer a real 401 / 403.
16. **`jose`** is added to `package.json` dependencies (`^6.3.1`, and to the root entry of `package-lock.json`). It signs the Web Push (VAPID) request; it was already installed transitively. **Please review this one** (a new direct dependency).
17. **Raw SQL.** Two places in the original read the hub's `users` table directly (the approver lookup for leave and the HR queue count); they now use `host-adapter` helpers over `app_users`. No SQL on a hub table is left in the module.
18. **`.env.example`** has a new "Attendance" block (section 5).
19. **Existing tests touched.** `tests/permission-matrix.db.test.ts`: the section-3.1 table gets `attendance.use` for the default roles; Attendance actions, routes and the cron route are added; `next/server` is mocked partially (keeps the real `NextResponse`) and the route loop uses `NextRequest`, because the Attendance routes use both. `tests/users.db.test.ts` (the Operator's default permissions) also needed `attendance.use` added to its expected list; this was found while running the whole database suite for Recruitment, not before.
20. Line endings: copied files keep the original's CRLF, new files are LF.

What did **not** change: the leave rules and numbers, the calendar (holidays, weekly offs, off Saturdays), shifts and grace, check-in and check-out rules and messages, the approver rules and every message of a refusal, comp-off, timesheets, feeds and wishes, reports and their CSV columns, the org chart, phone notifications (VAPID) protocol, the page structure.

---

## 4. Database

Additive only. No existing ERP table is altered, dropped or renamed.

New objects: 11 enum types `att_*`, **19 tables** `att_*`, and **`hr_notifications`** (shared by the HR modules; unique on `(user_id, dedupe_key)`), with the indexes (including the partial unique ones that keep the rules true when two requests race) and the seeds with the original's fixed ids (the default shift `a7700000-0000-4000-8000-000000000001`, four leave types `...0011` to `...0014`: Casual 12, Sick 8, Privileged 15, Comp-off; the `att_settings('config')` row).

| File | Use |
| --- | --- |
| `db/schema-attendance.ts` | Drizzle schema (listed in `drizzle.config.ts` next to `db/schema.ts`) |
| `drizzle/attendance/0001_attendance.sql` | Hand-written, **idempotent** (enum guards, `IF NOT EXISTS`, `ON CONFLICT DO NOTHING` seeds). Creates everything above. Safe to run twice. |
| `drizzle/attendance/0001_attendance.rollback.sql` | Removes exactly what 0001 created. `hr_notifications` is dropped only if no other module's notices are in it **and Recruitment's tables are not installed** (`rec_jobs`); otherwise only Attendance's own notices (`kind = 'attendance'`) are deleted and the table stays (Recruitment shares it). |
| `drizzle/attendance/0002_attendance_permissions.sql` | Grants the permissions to the default roles of an **existing** database (Admin both; the others `attendance.use`). Only adds; a role an Admin renamed or created is not touched. |

Checked (see the parity file): the SQL builds the same schema as drizzle's own push (218 columns, 26 constraints, 49 indexes, 11 enums, no difference); it runs twice with no error and no change; it runs over a push-built database; the rollback removes every att table, type and (when empty of others' notices and Recruitment is not installed) `hr_notifications`, touches no other table (68 tables compared: names, row counts, columns), and 0001 applies again after it.

### New database (demo, local)
```
npm run db:push                                   # creates the tables (db/schema.ts + db/schema-attendance.ts)
psql "$DATABASE_URL_UNPOOLED" -f drizzle/attendance/0001_attendance.sql    # adds the seeds (default shift, leave types); nothing else changes
```
`db:push` creates the tables but not the seeds, so run 0001 as well (it is safe over a pushed schema). Default roles are created by the app / `db:seed` / `db:reset` from `DEFAULT_ROLES`, which already carries the permissions. `db:reset` does not touch `att_*` (they hold bare ids): Attendance data from before a reset stays and points at people that no longer exist; empty the `att_*` tables by hand if you want a clean start.

### Existing database (e.g. Neon production) - run once, in this order
```
psql "$DATABASE_URL_UNPOOLED" -f drizzle/attendance/0001_attendance.sql
psql "$DATABASE_URL_UNPOOLED" -f drizzle/attendance/0002_attendance_permissions.sql
```
or paste the two files into Neon's SQL editor. Take a backup first (`npm run db:backup`). Then deploy the code. Order matters only in that the SQL should be there before people open Attendance.

---

## 5. Environment variables

All optional except where noted. Added to `.env.example`.

| Variable | Needed for | Notes |
| --- | --- | --- |
| `DATABASE_URL`, `DATABASE_URL_UNPOOLED` | the module | ERP1's own |
| `APP_URL` | links in emails, push contact | ERP1's existing setting; in production set it (no `/` at the end) |
| `BLOB_READ_WRITE_TOKEN` | leave documents | ERP1's existing token; without it, a leave that needs a document cannot be submitted (the page says why) |
| `CRON_SECRET` (>= 16 chars) | reminders | Vercel sends it as `Authorization: Bearer`; without it `/api/cron/attendance-reminders` refuses everyone |
| `ATT_VAPID_PUBLIC_KEY`, `ATT_VAPID_PRIVATE_KEY` | phone notifications | make the pair once with `node scripts/att-vapid-keygen.mjs`; without them the notification toggle is off |
| `ATT_VAPID_SUBJECT` | phone notifications | `https://...` or `mailto:`; empty: `APP_URL` |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS` | email | ERP1's existing SMTP settings |
| `SMTP_FROM` | email sender | empty: `SMTP_FROM_EMAIL` |
| `ATT_AREA_LOOKUP` | area name of a check-in | `false` turns the OpenStreetMap lookup off |

Removed from the original: `APP_BASE_URL` (use `APP_URL`), `ATT_ENABLED`, the Supabase variables.

---

## 6. Setup and deployment checklist

1. Back up, then run the SQL (section 4). On Vercel/Neon use the direct (unpooled) connection.
2. Set `CRON_SECRET` (the existing clean-up cron needs it too), `APP_URL`, `BLOB_READ_WRITE_TOKEN`, SMTP if mail is wanted, and (for phone notifications) the VAPID pair. Redeploy.
3. `vercel.json` already carries the second cron (`*/15 3-13 * * 1-6` UTC = 08:30-19:30 IST, Mon-Sat). Vercel Cron needs a plan that allows a 15-minute schedule.
4. Sign in as an Admin. Open **Attendance > Settings (HR)** and set the **office location** (name, latitude, longitude, radius) and the **office IPs**, the go-live date, the shifts, leave types and holidays. Nothing else is pre-filled: no office is set until you do it.
5. Give HR their role: Settings > Roles, a role with "Attendance as HR". Everyone else with a default role can already use Attendance.
6. For each person, HR open **People** and set the reporting manager (and designation). A person with no manager sends requests to HR.
7. Phone check-in needs HTTPS (or localhost) and the browser's location permission. Check `/api/attendance/debug-ip` while on the office network to read the address the server sees.

## 7. Rolling back

1. Take the module off the menu or stop sending people to it (the HR Studio "Attendance admin" tab follows the same permissions; the hooks that feed HR Studio are the three one-line calls named in section 8; remove the role permissions: `DELETE FROM role_permissions WHERE permission IN ('attendance.use','attendance.admin');`). With the permissions gone nobody (but a `users.manage` role holder, by URL) can open it.
2. Back up (`npm run db:backup`). **The rollback deletes all attendance data.**
3. `psql "$DATABASE_URL_UNPOOLED" -f drizzle/attendance/0001_attendance.rollback.sql`
4. Remove the code (the files in section 1, the edits in section 8) or leave it unused. Nothing outside the files in section 8 depends on it.

## 8. Existing ERP1 files that were edited (all small and additive)

`lib/auth/permissions.ts` (two permissions; `attendance.use` appended to every non-Admin default role), `components/layout/nav.ts` (menu entry), `lib/attendance/checkin.ts`, `lib/attendance/approvals.ts` and `lib/attendance/leave.ts` (one `schedule...Sync(...)` call each, added by the HR Studio link task; they never throw), `components/attendance/shell/AttNav.tsx` (the "Home" link carries `data-erp-chrome` so that it is hidden when the pages are framed inside HR Studio), `lib/areas.ts`, `lib/activity.ts` and `lib/activity-data.ts` (area "Attendance"), `drizzle.config.ts` (schema array), `proxy.ts` (matcher), `next.config.ts` (Permissions-Policy header for `/attendance/*`), `vercel.json` (second cron), `package.json` and `package-lock.json` (`jose`), `.env.example` (Attendance block), `tests/permission-matrix.db.test.ts` (Attendance rows and the two harness changes above).

## 9. Tests (all runnable locally)

```
npx tsc --noEmit -p .
npx eslint "app/(app)/attendance" app/api/attendance app/api/cron/attendance-reminders components/attendance lib/attendance db/schema-attendance.ts tests/attendance.db.test.ts tests/permission-matrix.db.test.ts
npx vitest run --project unit                       # includes lib/attendance/attendance.test.ts (160 tests)
TEST_DATABASE_URL=postgres://postgres@localhost:54329/acdri_test_att npx vitest run --project db tests/attendance.db.test.ts
TEST_DATABASE_URL=postgres://postgres@localhost:54329/acdri_test_att_pm npx vitest run --project db tests/permission-matrix.db.test.ts
npm run build
```
(The database tests drop and rebuild the named local test database each run; use a name that is only a test database. Each of the two DB tests above can use its own name.) Results are in `ATTENDANCE-PARITY.md`.

## 10. Known limits and open points

- `tests/permission-matrix.db.test.ts`, the test "every route is listed" **fails on the branch for a reason outside Attendance**: the HR Studio route `app/api/hr/[[...path]]` (commit 26906e1) is not in its route list. With that one route exempted (checked on a temporary copy) all Attendance rows pass. It was left alone because it belongs to HR Studio.
- `lib/data-loaders.test.ts` fails on Windows (CRLF in its source scan); it is not an Attendance file and failed before.
- Not exercised end to end: a real leave-document upload and download (no Blob token here), a real email (no SMTP here), a real browser push and installing the app on a phone, the OpenStreetMap area lookup, and a real phone's GPS (the browser's location was emulated). Their code paths run (and the push protocol, the mail "not configured" path and the "storage not set up" path are tested); see the parity file.
- Attendance has one office (as in the original). Several offices or branches are not supported.
- The ERP Admin is also HR. If an organisation wants an Admin who is not HR, that needs a separate role split, which is a decision for the owner (not done).
