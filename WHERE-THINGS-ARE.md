# Where things are: ERPOne (autocluster-erp)

Last checked: 18 December 2026 (tester: Pratham, from 18 December). Update this file whenever any of it changes.

## What's live, and where

| What | Address | Runs on | Database | Version |
|---|---|---|---|---|
| **The real ERP** | https://erp.autoclusterpune.org | AWS Mumbai: server `erpone-server` (Docker: app, scheduler, Caddy for HTTPS) | AWS RDS PostgreSQL `erpone-db` (real data, daily backups) | one fixed version, named in `/opt/erpone/.env` on the server. It changes only when someone installs a version (below), never by a push. |
| Vercel demo | https://autocluster-erp.vercel.app | Vercel project `erpone`, built from `main` | Neon "live" (demo data) | `main` |
| Vercel Preview | one link per branch or pull request (on the pull request) | Vercel | Neon "preview" (test data, shared by all Previews) | that branch |

- The website (https://autoclusterpune.org, other repo `Auto-Cluster`) sends enquiries, careers applications and hall bookings to the real ERP. The website's Vercel Preview sends them to the ERP Preview.
- Full AWS details: `AWS-SETUP.md`. Settings live in AWS Secrets Manager `erpone/app-env`; never in the repo, never printed.
- **Vercel Production is deployed only from GitHub (`main`).** Don't run `vercel --prod` from a computer: it skips review and can change the demo's database.

## Which modules may be on, on AWS

**Rule (Pratik, 18 December 2026): going live on AWS means copying, never moving.** `main` is the same code in both places.
- **The Vercel demo keeps every module switched on**, for testing and changes. Nothing is removed or switched off on the demo because it went to AWS.
- **AWS switches on only the modules Pratik has approved for ACDRI.** Everything else is off there (still in the code, just switched off).

Approved today, the "AutoCluster go-live" set (`AUTOCLUSTER_GO_LIVE_ON` in `lib/modules.ts`):

| On, on AWS | Off, on AWS (on the Vercel demo only) |
|---|---|
| Venues (hall and event booking), CRM (website enquiries), Job openings (careers), Meals (the meal app link), Payment Desk, Approvals, HR | Customers, Quotations, Orders & Billing, Planning, Inventory, Rate Card, Audio Translation |

The switches are in Settings → Modules on the real ERP (stored in `settings.disabled_modules`, the list of modules that are off).

For every AWS install:
1. **New modules arrive switched off on live, and only Pratik switches them on.** A pull request that adds a module says so in its description. On AWS it is off by itself (see 3 below); on the Vercel demo it is on straight after the merge.
2. **Before each install, show Pratik which modules are on now and which will be on after the install, and wait for Pratik's OK.** "On now" is read from the live database (read only); "after" is the same list plus any module the new version adds, which must be off.
3. A module that is off is refused everywhere, not just hidden from the menu: its pages, actions and downloads (its permissions are dropped for everyone: `lib/auth/access.ts`) and its website endpoints (`lib/public-api/server.ts`).
   Since the module-switch fix (pull request "Switched-off modules are blocked everywhere"), the same goes for the scheduled jobs (`/api/cron/*`), the Payment Desk links sent by email (`/pd/*`, `/api/pd-token/*`), the Razorpay webhook (Venues) and the website upload endpoint (CRM and Job openings). On AWS (`APP_ENV=live`) a module the database has never been asked about (not in `settings.known_modules`) counts as off, so a new module arrives switched off by itself; switching it on in Settings → Modules records it. That fix must be installed on AWS before any version that adds a module.

## Branches

- **`main` is what runs on AWS** (and on the Vercel demo). It is protected: every change goes in through a pull request.
- **`preview` is a copy of `main`, never pushed to by hand.** A GitHub Action moves it to `main` after every merge and rebuilds the stable Preview link (https://erpone-git-preview-mccias-projects.vercel.app). Work in progress goes on a `feature/...` branch, which gets its own Preview link on its pull request.
- New work: make a branch from `main` (for example `feature/hr-attendance`), push it, open a pull request into `main`.
- Database changes: never `drizzle-kit push` against a shared database. Add a `db/manual/<date>-<name>.sql` file (additive only) and list it in `db/manual/ORDER.txt`; say so in the pull request.
- `erp-modules` was the line that ran on AWS until it was merged into `main`. Don't start new work from it.

## How a change goes live

1. **Vedshri** opens a pull request into `main`, with the checks passing on the Mac: `npm run lint`, `npx vitest run`, `npm run test:hrstudio`, `npm run build`, `npm run test:pages`.
2. **Pratham** tests it on the pull request's Preview link (by hand and with Claude Code) and reports problems as GitHub Issues labelled `bug` and `erp` (`blocker` if it stops release; `retest` once a fix is pushed).
3. **Pratik** reviews and merges, only after Pratham's sign-off. GitHub then builds the version for AWS (Actions → "Docker and S3 check" must be green) and Vercel updates the demo.
4. **Pratik** installs it on AWS when ready. There is no SSH: commands go through AWS Systems Manager from the Mac (profile `autocluster`, server `i-0c18b834c346fb014`), as in `AWS-SETUP.md` Part 12:
   0. Show Pratik the modules on now and after (see "Which modules may be on, on AWS") and wait for Pratik's OK.
   1. If the pull request adds `db/manual` files: take an RDS snapshot first, then run those files from the tools image of the same commit.
   2. Install: `sudo /opt/erpone/install-version.sh <the 40-character commit of main>`. It downloads the new version while the old one keeps running, switches in about 30 seconds and prints the version it replaced as `Was:`.
   3. Check https://erp.autoclusterpune.org/api/health shows `{"ok":true}` and sign in.

Only versions from `main` are installed on AWS.

## How to roll back

- **ERP on AWS:** `sudo /opt/erpone/install-version.sh <the commit printed as "Was:">`. A `db/manual` change stays in place; it only added things, so the older version still works.
- **Database (only for real damage):** restore the RDS snapshot taken before the change, as a new database (`AWS-SETUP.md` Part 4). Ask before doing this: it loses everything entered since.
- **Vercel demo:** Vercel → project `erpone` → Deployments → the previous Production deployment → "Promote to Production".

## Who does what

| Person | Does |
|---|---|
| Vedshri | Builds the ERP: one branch and pull request per feature, into `main`. |
| Pratham | Tests every pull request on its Preview link; reports bugs as GitHub Issues. **No pull request is merged until Pratham signs off on it** (a comment on the pull request). |
| Aarushi | Owns the website and its side of the ERP connection (repo `Auto-Cluster`). |
| Pratik | Reviews and merges, installs the ERP on AWS, deploys the website. |

Deadline: every remaining module built and tested by 31 December 2026.
