# Approval System in ERP1: integration notes

Branch `feature/approval-system-integration` (created from `feature/payment-advice-integration`). Nothing is committed or pushed.
Source of truth: the Approval System module of the MCCIA App Hub (`mcciaexplore-netizen/Mccia-APPHUB`, `src/app/approvals`, `src/app/api/approvals`,
`src/components/approvals`, `src/lib/approvals`, the Administrator "Approval Forms" screens, and `docs/APPROVALS-RULES.md`).

## What this is, and what it is not
The whole module is ported: screens, forms, validations, routing/decision rules, status transitions, request numbering, budget logic, form-field
configuration, historical import, notifications/mail logic, watching rules, role gating, API routes. Logic was copied, not rewritten.

**The original database is not part of ERP1.** No `apr_*` tables, no Drizzle table definitions, no migrations, no change to `db/`, `drizzle/` or the
ERP database configuration. There is no fake persistence either (no in-memory store, no local storage, no sample data).
Every place where the original read or wrote its tables is a typed function in `lib/approvals/store/*.ts`:

* a **read** answers "nothing stored" (empty list, `null`, `0`, or the original's documented default such as the built-in form fields);
* a **write** is refused with HTTP 503 and the message in `lib/approvals/store/not-connected.ts`;
* each store function has an `@original` JSDoc block quoting the original Drizzle/SQL it stands for (these are comments only).

So all screens open and show the original layout, but nothing can be saved, decided or listed until a database is connected, and a notice
(`components/approvals/NotConnectedNotice.tsx`) says so on every screen.

## Where things are
| Original (App Hub) | ERP1 |
|---|---|
| `src/app/approvals/**` | `app/(app)/approvals/**` (same URLs) |
| `src/app/(hub)/administrator/approval-forms/**` | `app/(app)/settings/approvals/approval-forms/**` |
| `src/app/api/approvals/**` | `app/api/approvals/**` |
| `src/components/approvals/**`, `ApprovalFormCards.tsx` | `components/approvals/**` |
| hub shared components (Toast, Modal, BackLink, ConfirmDialog, Avatar, SlidingIndicator, SectionError, MobileMenu, AppCard) | `components/approvals/host/*` (module-local copies) |
| `src/lib/approvals/**` | `lib/approvals/**` |
| hub `lib/log-error`, `site-url`, `csv` | `lib/approvals/host/*` |
| `src/app/api/cron/cleanup-uploads` (approvals part) | `app/api/cron/approvals-cleanup-uploads/route.ts` (not scheduled) |
| the original's unit assertions | `lib/approvals/*.test.ts` (233 ported + 17 new boundary tests) |

ERP files changed: `components/layout/nav.ts` only (one "Approval System" menu entry, visible to everyone who signs in, as the original's forms are).

## Differences from the original (all hosting, none in business logic)
1. **Persistence boundary** (above). Not-connected reads/writes.
2. **Roles** (`lib/approvals/host-adapter.ts`, the only ERP-aware file): everyone signed in is `requester`; `approvals_admin` (the original's Support Admin) comes from the
   ERP permission `users.manage`; `viewer` is implied for admins. `approver` and `dg` came from hub roles (HR Admin, Expense Admin, Super Admin) that ERP does not have, so
   nobody holds them yet and `roleApprovers()` returns none (routing then says "no approver", as the original does for an empty role). Mapping these needs data.
3. ERP has no organisation departments, branches or avatars: those lists are empty. The hub's "Administrator unlocked" password re-check has no ERP equivalent (treated as unlocked).
4. **Admin set-up screens** were reached from the hub's Administrator menu. ERP has none, so approvals admins get sidebar entries for them ("Setup & Configuration", "Edit Approval Forms",
   "Watching"). The per-person watching-rules editor, a section of the hub's Administrator > Users page, is a page of its own at `/settings/approvals/watching` (and `/[userId]`).
5. **Next.js 16 (cacheComponents)**: no `dynamic = "force-dynamic"`; pages export `instant = false` and render their dynamic part inside `<Suspense>`; the route wrapper calls `connection()`.
   A `notFound()` raised after streaming starts answers HTTP 200 with the not-found screen (same trade-off as the Payment Desk).
6. **Styling** is scoped to `.apr-root` through two plain CSS files; ERP's own styles and shared components are untouched.
7. Page titles end with "· ERPOne"; "Back to Administrator" goes to `/approvals`; the hub's `Toaster` is mounted by the module layout.
8. Cron: authorised with ERP's `isVercelCron`; the Cab Booking part of the hub's cleanup job is not part of this module; not added to `vercel.json`.

## Not carried over (hub-only integration points outside the module)
* The hub home card with the "waiting" count and the hub bell that merged approval notifications (the module has its own bell). `waitingCount` is ported but unused.
* The hub Administrator dashboard card "Pending approvals" (`approvalsOverview` is ported and used by the Full Audit Log page).
* The hub's end-to-end and database integration tests (`tests/e2e/approvals*.mjs`, `tests/integration.mts`): they need the hub app and its database.
* Wording that still names the hub in a few places (print header "MCCIA App Hub, Approval System", the Roles/Departments intro sentences). Kept verbatim; `public/mccia-logo.png`
  (print header image) is not copied into ERP, so that image is missing on the printed page.

## What needs the database later (all in `lib/approvals/store/`)
Notifications, settings, user roles, admin audit, rate limits, approval events (store: notifications, settings, roles-audit, ratelimit, events); masters, form fields, watchers, files (chunked
uploads), retired budgets (masters, form-fields, watchers, files, budgets); the request write flows with draft-then-flip, claim-once step decisions, atomic counters and historical
import (request-writes, historical); every list, count, detail, visibility rule and report (request-reads, request-detail). The seed lists the original shipped in SQL (departments, categories,
branches, publications) are not in code and must be loaded with the data. Atomic statements noted in the store JSDoc must stay single statements.
Also needed: a mapping for HR Admin / Expense Admin / Super Admin (DG) to ERP roles, and the `CRON_SECRET` plus a schedule for the cleanup route.

## Checks run
* `tsc --noEmit`: 0 errors. `eslint` on all module paths: 0 problems. `next build`: succeeds (all 32 pages and 25 API routes listed).
* `vitest --project unit lib/approvals`: 240 passed, 10 skipped (they need a private Zoho export; set `ZOHO_HR_FILE` to run them), 0 failed.
* Headless browser on localhost:3000 as Demo Admin and as a Sales user: 63 pages, no script errors; role gating and 503 write refusals as described.
