# Where things are: ERPOne (autocluster-erp)

Last checked: 18 December 2026. Update this file whenever any of it changes.

## The four places

| | Website | ERP |
|---|---|---|
| **Live** (real people, real data) | https://autoclusterpune.org, on the VPS | https://erp.autoclusterpune.org, on AWS |
| **Test** (Vercel, demo data) | the Vercel website (project `auto-cluster`) | https://autocluster-erp.vercel.app (project `erpone`) |

- The live website talks to the live ERP. The test website talks to the test ERP. The website's Preview links also talk to the test ERP.
- The test ERP is built from `main`, so it always shows the latest tested work, with every module switched on.
- The live ERP runs one fixed version and changes only when Pratik says "put X live".

## How work flows

1. **Vedshri** works on one branch per module (for example `feature/hr-attendance`), made from `main`. She commits and pushes there as often as she likes.
2. Vercel gives every branch its own **Preview link** (Vercel → project `erpone` → Deployments, or on the branch's pull request). Previews use their own test database, shared by all branches.
3. **Pratham** tests the branch on its Preview link and reports bugs as GitHub Issues (labels `bug`, `erp`; `blocker` if it stops release; `retest` once a fix is pushed).
4. When Pratham says it's OK, **Pratik** reviews it and tells Claude to merge it into `main`.
5. `main` = the test ERP (https://autocluster-erp.vercel.app) = only tested work.

Nothing touches AWS until Pratik says "put X live".

Database changes: never `drizzle-kit push` against a shared database. A branch that changes the database adds a `db/manual/<date>-<name>.sql` file (only adding things, safe to run twice) and lists it in `db/manual/ORDER.txt`.

Checks to run on a branch before asking for a merge: `npm run lint`, `npx vitest run`, `npm run test:hrstudio`, `npm run build`, `npm run test:pages`.

## "Put X live" (AWS)

When Pratik says "put X live":

1. Show Pratik what will change: the modules on now and on after, and the database changes. Wait for Pratik's OK.
2. Back up the database: an RDS snapshot of `erpone-db`.
3. Apply the database changes X needs: the `db/manual` files that are not yet on AWS, run from the tools image of the same commit.
4. Install `main`: `sudo /opt/erpone/install-version.sh <the 40-character commit of main>`. It prints the version it replaced as `Was:`. GitHub builds each version of `main` for AWS by itself (Actions → "Docker and S3 check").
5. Switch on only the modules Pratik names (Settings → Modules). A new module arrives switched off on AWS by itself.
6. Check https://erp.autoclusterpune.org/api/health shows `{"ok":true}`, and sign in.

Commands reach the server through AWS Systems Manager from the Mac (profile `autocluster`, server `i-0c18b834c346fb014`). There is no SSH. Full details: `AWS-SETUP.md` Part 12.

Modules on, on AWS today: Venues, CRM, Job openings, Meals, Payment Desk, Approvals, HR. Everything else is off there, but still in the code.

## What ACDRI needs, in order

Confirmed by ACDRI, 19 December 2026.

1. **Core operations:** CRM, quotations, projects, lab work and test reports.
2. **Accounts (invoicing):** the ERP itself makes sales orders, GST invoices, e-invoices (IRN), and credit and debit notes. This is an ERP module still to build. ACDRI's books stay in Tally, entered there separately, so there is **no Tally Sync**.
3. **Purchase and Inventory.**
4. **Admin, Skill Development (Training Programmes) and Incubation.** All three are needed.

Parked, not to be built now: Tally Sync, Customer Portal, R&D Projects, Recruitment, Audio Translation.

Auto Cluster Media stays on its branch (`feature/autocluster-media-integration`) for now.

## Rolling back

- **ERP on AWS:** `sudo /opt/erpone/install-version.sh <the commit printed as "Was:">`. Database changes stay; they only added things, so the older version still works.
- **Database (only for real damage):** restore the snapshot taken in step 2, as a new database (`AWS-SETUP.md` Part 4). Ask first: it loses everything entered since.
- **Test ERP on Vercel:** Vercel → project `erpone` → Deployments → the previous Production deployment → "Promote to Production".

## Who does what

| Person | Does |
|---|---|
| Vedshri | Builds the ERP, one branch per module. |
| Aarushi | Builds the website (repo `Auto-Cluster`), one branch per change. |
| Pratham | Tests each branch on its Preview link and says when it's OK. |
| Pratik | Reviews, says what to merge into `main`, and says what to put live. |

Settings and keys live in Vercel and in AWS Secrets Manager (`erpone/app-env`), never in the repo.
