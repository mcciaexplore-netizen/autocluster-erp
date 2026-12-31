# Where things are: ERPOne (autocluster-erp)

Last checked: 21 December 2026. Update this file whenever any of it changes.

## The four places

| | Website | ERP |
|---|---|---|
| **Live** (real people, real data) | https://autoclusterpune.org, on the VPS | https://erp.autoclusterpune.org, on AWS |
| **Test** (Vercel, demo data) | the Vercel website (project `auto-cluster`) | https://autocluster-erp.vercel.app (project `erpone`) |

- The live website talks to the live ERP. The test website talks to the test ERP. The website's Preview links also talk to the test ERP.
- The test ERP is built from `main`, so it always shows the latest tested work, with every module switched on.
- The live ERP runs one fixed version and changes only when Pratik says "put X live".

## How work flows

1. **Vedshri** works on one branch per module (for example `feature/hr-attendance`), made from `main`, and pushes it to GitHub as often as she likes. Every branch gets its own Preview link too.
2. When a piece is ready for testing, **Vedshri pushes it to `preview`** (she merges her branch into `preview` and pushes `preview`).
   - Vedshri doesn't run lint, typecheck, the tests, the build or the page check: Pratham runs them all.
   - **After every push to `preview`, Vedshri checks that the Vercel build went green:** the tick next to her commit on GitHub (a red cross means it failed), or Vercel's email. If it's red, she fixes it before anything else. Until it's green, the Preview link keeps showing the last version that built, so Pratham can't test her new work.
   - She still writes tests for each new feature, and adds every new permission to the permission matrix test (`tests/permission-matrix.db.test.ts`).
3. **Pratham** tests `preview` at its fixed link, https://erpone-git-preview-mccias-projects.vercel.app, and reports bugs as GitHub Issues (labels `bug`, `erp`; `blocker` if it stops release; `retest` once a fix is pushed). His rhythm, one **round** at a time:
   - **During a round, retesting a fixed Issue** (labelled `retest`) needs only the quick checks: lint, typecheck, the tests for that area, and a hand test of what changed (see "Retesting one fixed Issue" below). If it passes, he closes the Issue; if not, he takes off `retest` and comments what still fails.
   - **Once per round, just before merging:** the full checks, including the page check (about 3 hours in all). He starts them **in the morning** and tests by hand on the Preview link while they run.
   - Also before merging: the GitHub "Docker and S3 check" on `preview` must pass. It runs by itself only on `main`, so start it by hand: GitHub → Actions → "Docker and S3 check" → Run workflow → branch `preview`. It builds the AWS image and sets up a fresh empty database (`npm run setup:fresh`). A run started by hand never sends anything to AWS.
   - **No Neon backup before merging** (Pratik, 22 Dec 2026): Preview and the test ERP hold only made-up demo data. The merge's Vercel build applies any `db/manual` file the shared test database hasn't had yet (below).
4. When the round's full checks and the Docker and S3 check pass and no `blocker` Issue is open, **Pratham merges `preview` into `main`.** `main` is the test ERP, https://autocluster-erp.vercel.app. The merge starts the Docker and S3 check on `main` by itself (see "Put X live").
5. **Pratik** checks the test ERP and says what goes live on AWS ("put X live").

Nothing touches AWS until Pratik says "put X live". Claude watches, plans and reviews; it doesn't run the long checks.

### Database changes

- Never `drizzle-kit push` against a shared database.
- A branch that changes the database adds a `db/manual/<date>-<name>.sql` file and lists it at the end of `db/manual/ORDER.txt`. The file only adds things and is safe to run twice. Once a file has been applied somewhere, it is never edited: a change goes in a new file.
- **On Vercel builds only** (Production, and Preview builds of the branch `preview`), the build applies the files that database hasn't had yet, in `ORDER.txt` order, and records each one in the table `db_manual_applied` (`scripts/vercel-db-manual.mjs`). Preview and the test ERP share one test database (below), so whichever build comes first applies a file, and the other skips it. **Any other branch applies nothing** (the build log says "db/manual skipped on branch X"), so the pages of a branch that need its new tables only work once it is on `preview`.
- **On AWS** the files are applied by hand, only when Pratik says "put X live" (below).

### The shared test database (Preview and the test ERP)

All Preview links (`preview` and every branch) **and the test ERP** (https://autocluster-erp.vercel.app, Vercel Production) share one Neon database: project `round-haze-87539605`, branch `preview`. They show the same data. It holds demo and test data only. The test ERP has used it since 21 Dec 2026. Both also share one file store (Vercel Blob `autocluster-files`), so attachments open on both. The test ERP files new uploads under `live/`, Preview under `preview/`.

The test ERP's old database, Neon branch **`production`**, is a **frozen copy**: nothing uses it, and nothing changes or deletes it. It is **not** the rehearsal base for live installs: it already has round 1's `db/manual` files, which live (AWS) doesn't.

Preview's rules below apply to the test ERP too, because it is the same database:

- **Vedshri has its connection string**, so she can load demo data and run one-time fixes there herself. Pratik sends it to her privately. She keeps it in her `.env.local` (as `DATABASE_URL` and `DATABASE_URL_UNPOOLED`), which git ignores, so it is never committed. It is the shared test database's string (the test ERP uses the same one). Live's is not shared.
- **Demo data:** `npm run db:seed` only works on an **empty** database; on this one it stops and changes nothing. Use the module demo loaders that add only what's missing instead: the ones whose header says "Safe to run again" (`scripts/demo-crm3.ts`, `demo-quotes.ts`, `demo-projects.ts`, `demo-lab.ts`). **Never `npm run db:reset`** here: it wipes everything, including what Pratham is testing. A loader should find its demo companies and enquiries by name. One that looks for enquiry numbers made by a fresh reset (`DMC/EN/…`) finds nothing here and skips.
- **Database files** (`db/manual`) reach this database only through a green Vercel build of `preview` or `main`. A red build applies nothing, so fix the build; don't run the files by hand.
- **Backups (Pratik, 22 Dec 2026).** Preview and the test ERP hold only made-up demo data, so:
  - **no Neon backup** for add-only loaders or demo top-ups (`npm run demo:load`, the module demo loaders);
  - **back up `preview` only before something that changes or deletes existing rows in bulk** (Neon console → Branches → Create branch, from `preview`, named `before-<what>-<date>`);
  - Pratham's pre-merge Neon backup is no longer needed;
  - **live (AWS) always gets an RDS snapshot before any change**, as before.
- **Before any one-time query** on it, post the query on its GitHub Issue first, with what it changes in plain words (and make the backup above if it changes or deletes existing rows in bulk).
- **Keep the two 18 Dec backups** (`before-main-merge-2026-12-18`, `before-demo-roles-2026-12-18`) until after the 24 Dec live install. Then ask Pratik before deleting them.
- **Backup branches: keep the 3 newest, delete older ones when space is needed.** The Neon project allows 10 branches in all, counting `production` and `preview`, so a new backup fails with "branches limit exceeded" when it is full. Then delete the oldest backups, keeping the 3 newest (Neon console → Branches). Never delete `production` (the frozen copy) or `preview` (the shared test database).
- **Live never gets a query run by hand, and the frozen `production` branch is never changed.** Live's changes always come as `db/manual` files (at "put X live"), or through a screen in the app, like the stage mapping in Settings > CRM.

## Running the full checks on a new computer

For Pratham, on a Mac. It takes about an hour the first time; after that a full run takes about 3 hours, most of it the page check (below).

### Once: install and set up

1. **Install the tools** (in Terminal):
   ```zsh
   /bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"   # Homebrew, if you don't have it
   brew install node@22 postgresql@16 git
   brew link --force node@22
   echo 'export PATH="$(brew --prefix postgresql@16)/bin:$PATH"' >> ~/.zshrc && source ~/.zshrc   # puts psql and createdb on the path
   brew services start postgresql@16
   node -v        # must say v22.something
   ```
2. **Get the code:**
   ```zsh
   git clone https://github.com/mcciaexplore-netizen/autocluster-erp.git
   cd autocluster-erp
   npm install          # about 3 minutes
   ```
3. **Make the local test database** (on your own computer only; it holds demo data, nothing real):
   ```zsh
   createdb autocluster_erp
   cp .env.example .env.local
   open -e .env.local
   ```
   In `.env.local`, set these and leave the rest empty:
   - `DATABASE_URL=postgres://localhost:5432/autocluster_erp`
   - `DATABASE_URL_UNPOOLED=postgres://localhost:5432/autocluster_erp`
   - `DEMO_MODE=true`
   - `AUTH_SECRET=`: paste the output of `openssl rand -base64 32`
   - `DEMO_PASSWORD=`: any password you like (it is only for your computer)

   **Never put the Vercel or AWS database addresses in `.env.local`.** If a check needs another key, ask Pratik: he sends it to you privately. Keys never go in chat groups, files or GitHub.
4. **Fill the local database** (about 2 minutes):
   ```zsh
   npm run db:push
   psql autocluster_erp -f db/manual/2026-12-hrstudio.sql
   echo RESET | npm run db:reset
   ```

### Every time: the checks, in order

Get the branch first: `git checkout preview && git pull`. If `npm install` reports changes, run it again. If the branch adds a `db/manual` file, refresh the local database with step 4's last two lines.

| # | Check | Command | About |
|---|---|---|---|
| 1 | Lint | `npm run lint` | 1 minute |
| 2 | Typecheck | `npx next typegen && npm run typecheck` | 1-2 minutes |
| 3 | Tests | `npx vitest run` | 3-4 minutes |
| 4 | HR Studio tests | `npm run test:hrstudio` | 1 minute |
| 5 | Build | `npm run build` | 3-5 minutes |
| 6 | Page check | `npm run test:pages` | about 2½ hours (see below) |
| 7 | Database files (only when the branch adds a `db/manual` file) | `npm run db:manual-proof` | 2-3 minutes |

- Each check must end with no errors (lint warnings are fine). Copy the last lines of any failure into the GitHub Issue.
- The tests build their own database (`acdri_test`). If Postgres isn't running, they print "database tests will be skipped" and only half the tests run. That doesn't count as a pass: start Postgres (`brew services start postgresql@16`) and run them again.
- Don't run two checks at the same time. Two page checks at once time out. Testing by hand in the browser while the checks run is fine.

### Retesting one fixed Issue (during a round)

No page check and no build: those wait for the full checks before the merge.

```zsh
git checkout preview && git pull
npm run lint
npx next typegen && npm run typecheck
npx vitest run crm        # only the test files whose name has "crm" in it
```

Use the word for the Issue's area instead of `crm`: `quote` (Quotations), `org` (Organisation, levels, approvals), `attendance`, `project` (Projects), `payadv` (Payment Desk), `hr` (HR). Several words work: `npx vitest run crm permission`. If the fix adds or changes a permission, add `permission`. If it adds a `db/manual` file, refresh the local database first (step 4's last two lines above). Then test by hand on the Preview link what the Issue describes, as the role it names. About 10 minutes in all.

### Which "Try it as" person holds which authority level

On the Preview link and the test ERP (checked in the shared test database on 22 Dec 2026, `24a1889`; the list is in `db/demo-users.ts`):

| Level | "Try it as" button | Person | Also holds |
|---|---|---|---|
| 1 Customer Support | Marketing | Kavita Rao | Marketing |
| 2 Quotation | Sales | Neha Kulkarni | Sales, Level 3 |
| 3 ERP / Sales Order | Sales | Neha Kulkarni | Sales, Level 2 |
| 4 HOD | **HOD** (RPL, ENV) or Planner (RPT, PPF, MET) | Suresh Nair, or Meera Iyer | Suresh: HOD. Meera: Planner and Store |
| 5 Assistant Manager | Assistant Manager (ENV, RPL) | Priya Shah | Operator |
| 6 Execution Team | Operator (RPT, ENV, RPL) | Rohan Deshpande | Operator |
| 7 Material Planning | Store | Sanjay More | Store, Level 8 |
| 8 Store | Store | Sanjay More | Store, Level 7 |
| 9 Purchase | Training coordinator | Arjun Mehta | Training coordinator |
| 10 Admin | Venue manager | Pooja Bhide | Venue manager |
| 11 Accounts (called "Finance" in the app) | Accounts | Vikram Shah | Accounts |
| 12 AGM | **Manager** | Sunita Joshi | Manager |
| 13 MD | **Viewer** | Board Member | Viewer |
| Admin (the ERP's Admin, not Level 10) | Admin | Demo Admin | — |
| HR (no level) | HR | Anjali Pawar | — |
| Venue manager | Venue manager | Pooja Bhide | Level 10 |

Every level has someone. **Nobody holds a level on its own**: each person also has an older role (Manager, Sales, Planner, Operator, Store, Viewer, Marketing, Training coordinator, Venue manager), and that role adds its own permissions. So a "Try it as" check shows the level *plus* that role:
- **AGM:** use **Manager** (Sunita Joshi). Her Manager role adds Maintenance buttons (give to someone, mark done, cancel) that Level 12 doesn't have. To see Level 12 alone, the test suite's "Asha Agm" is the only one.
- **MD:** use **Viewer** (Board Member). Viewer is view-only too, so this is close to Level 13 alone.
- **Levels 2 and 3**, and **7 and 8**, share one person, so one can't be checked without the other.

Issue #81 asks for one demo person per level, named by level, so this table becomes one-to-one.

### How long the page check takes

Since Modules 2 to 5 arrived, the page check opens 208 pages, once for each of **17 states**, and takes **about 8-9 minutes per state** on a Mac that isn't busy with anything else (20 Dec 2026, Pratik's Mac). Each state prints a line, e.g. `Sales (Neha Kulkarni): 208 pages opened`, when it's done.

| States | About |
|---|---|
| Signed out | 9 minutes (includes starting the server) |
| Each of the 13 demo roles: Admin, Manager, Sales, Accounts, Planner, Operator, Store, Viewer, Marketing, HOD, Venue manager, Training coordinator, HR | 8-9 minutes each, about 1 hour 50 minutes in all |
| The 3 shared-device states (nobody signed in, PIN session, Admin signed in) | 8-9 minutes each, about 25 minutes |
| **All 17** | **about 2½ hours** |

- Run it last of the checks, once per round (above). Testing by hand in the browser meanwhile is fine and makes it only a little slower: plan about 3 hours. Another check or build at the same time makes it much slower, about 14 minutes per state.
- To split it over two sittings, check some states only: `PAGES_STATES="signed out,Admin,Manager,Sales,Accounts,Planner" npm run test:pages`, then the rest another time. The names are parts of the state names in the table, separated by commas.
- If it was stopped, a dev server can be left running. The next page check then says "Another dev server is running here". Stop the old one first: `pkill -f "next dev -p 3107"`.
- The typecheck and build need more memory than Node gives by default since Module 5. From `fd5e2f0` (on `preview`) the npm scripts add it themselves (`--max-old-space-size=8192`), so the commands in the table work as they are. On an older branch that runs out of memory, put `NODE_OPTIONS=--max-old-space-size=8192` in front of the command.
- `tests/floor.db.test.ts` fails about once in 64 runs for no real reason. If it's the only failure, run the tests again.

## "Put X live" (AWS)

When Pratik says "put X live":

1. Show Pratik what will change: the modules on now and on after, and the database changes. Wait for Pratik's OK.
2. Back up the database: an RDS snapshot of `erpone-db`.
3. **First, rehearse on a temporary copy of live** (Pratik's decision, 21 Dec 2026). Do this before every live install that adds `db/manual` files:
   - **Restore** the latest snapshot of `erpone-db` (RDS → Snapshots; the automatic ones are made every night) to a **temporary** database:
     - name `erpone-rehearsal-<date>`;
     - the smallest size `db.t4g.micro`, in the same region (Mumbai);
     - the same subnet group (`default`) and security group as `erpone-db`;
     - not public, Single-AZ, no backups kept (retention 0).
   - **Run the exact install steps against it** from the server: the same tools image and the same `psql --single-transaction -v ON_ERROR_STOP=1 -f db/manual/<file>.sql` commands as step 3 below, in `ORDER.txt` order. Only `DATABASE_URL` points at the temporary database's address instead of `erpone-db`'s.
   - **Rehearse the record table too** (see below): create it, fill it, then add each new file.
   - **Report** to Pratik what applied and what failed. If anything fails, stop: fix it in a new file on `preview`, and rehearse again.
   - **Delete the temporary database the same day**, without a final snapshot.
   - **Cost:** pre-approved up to **Rs 200 per rehearsal**. A few hours of `db.t4g.micro` comes to a few rupees. Show Pratik the actual cost afterwards (AWS Billing → Bills, a day later). Ask first only if it would cost more.
   - **Record of applied files on live, from the 24 Dec install onward:** live's database has no record of which `db/manual` files it has (checked 21 Dec 2026), so the install adds one.
     1. Create `db_manual_applied` with the same definition as on Vercel (`scripts/vercel-db-manual.mjs`).
     2. Fill it once with every file in `ORDER.txt` of the version live runs before that install (`de6fa90` on 24 Dec), with `env` = `live-backfill`.
     3. Add a row for each file the install applies, with `env` = `live` and the commit.

     Rehearse all three on the temporary copy first.

   Then apply the database changes X needs: the `db/manual` files that are not yet on AWS, run from the tools image of the same commit.
   - **Always before step 4.** The database files go in first, then the new version starts. For **CRM** this is a must: from Module 3, every enquiry (website ones too) creates a company and a contact, so if the new version starts before `2026-12-crm-module.sql` is applied, **website enquiries fail**.
   - **"Not an employee (keep out of HR)" (Issue #90):** `2026-12-user-keep-out-of-hr.sql` **must be in before the new version starts**. The new version reads that column at every sign-in, so without it **nobody can sign in**. The file only adds a column that starts as "no" for everyone, and running it twice changes nothing.
     1. Snapshot, then the `db/manual` files, this one included.
     2. Check the column is there: `select count(*) from app_users where keep_out_of_hr;` answers `0`.
     3. Install the new version, then sign in once.
     4. In Settings → Users → MCCIA Admin, an Admin switches "Not an employee" on. Open HR and Attendance: MCCIA Admin is in neither list. Sign in as MCCIA Admin: same menu as before.

     Rolling back is under "Rolling back" below.
4. Install `main`: `sudo /opt/erpone/install-version.sh <the 40-character commit of main>`. It prints the version it replaced as `Was:`. GitHub builds each version of `main` for AWS by itself (Actions → "Docker and S3 check").
   - **Only a commit whose "Docker and S3 check" on `main` passed can go live.** That check builds the image, sets up a fresh empty database with `npm run setup:fresh`, then runs the app against it. Only when it passes does it put the image on AWS (Amazon ECR, Mumbai), so a commit that failed has nothing to install. Check the green tick on the commit before step 1.
5. Switch on only the modules Pratik names (Settings → Modules). A new module arrives switched off on AWS by itself.
6. **Real staff get only their authority level(s)** (Pratik's rule, 22 Dec 2026). In Settings → Users, each real person holds only `Level N: …` roles, one or more, plus `Admin`, `HR` or `Venue manager` if Pratik names them. They never get the older generic roles (Manager, Sales, Accounts, Planner, Operator, Store, Viewer, Marketing, HOD, Training coordinator): those are for the demo's "Try it as" only, and they add permissions the levels don't have. Before each install, list live's users and their roles (read-only) and show Pratik anyone with an older role.
   - **Temporary exception until handover** (Pratik, 22 Dec 2026): ACDRI's contact people for the ERP work keep **Admin**, alongside any levels they're given later:
     - **Sweety** (Sweety Naykodi, Design): keeps Admin.
     - **Pandurang** (Pandurang Khandagale, IT): Admin added, and keeps "Enquiries and bookings".
     - **Amol Joshi** (HR): keeps Admin. This is the HR account (hr@) that Pratik named together with Sweety and Pandurang (confirmed 29 Dec 2026).

     **Review this at handover:** remove Admin, and give each person only their authority level(s).
7. Check https://erp.autoclusterpune.org/api/health shows `{"ok":true}`, and sign in.

   **Install record**
   - **31 Dec 2026, 6:35 pm (hotfix):** `b941994` (merge of #167; same files as 95ea70b). It replaced `311354e`, which is the version to go back to; snapshot `erpone-before-hotfix-2026-12-31`.
     - Only #156 (a form can't be saved while its file is uploading) and #161 (a click opens the file picker; DWG and DXF accepted). No database change.
     - Pratham checked both on Preview before the install. The full install of `0c204b0` waits for the retest of #150 and the walkthroughs, and for Pratik's go-ahead.
   - **30 Dec 2026, 5:46 pm:** `311354e` (merge of #136; same files as preview 44aa8f4: #118, #124, #125). No database files. It replaced `afcd7f5`, which is the version to go back to; snapshot `erpone-before-install-2026-12-30b`.
   - **30 Dec 2026, 2:46 pm (hotfix):** `afcd7f5` (merge of #127; same files as 69dc815). It replaced `19809ad`.
     - Only #126: the people in Settings > Organisation and the alternate authorised signatory save without a reason. No database change, so no rehearsal. Snapshot `erpone-before-hotfix-2026-12-30`.
     - The full check passed on 69dc815, and the Docker and S3 check passed on `main`. **Pratham's check came after the install** (Pratik's decision: Pratham hadn't answered yet).
     - #118, #124 and #125 are not in it; they wait until after the 31 Dec demo and Pratik's go-ahead.
   - **29 Dec 2026, 2:25 pm:** `19809ad` (merge of #120; same files as `preview` 86af797). It replaced `fd2b827`.
     - Rehearsed the same day on a temporary copy of live; snapshot `erpone-before-install-2026-12-29`. Then 15 `db/manual` files and the lists SQL (7 "not feasible" reasons, 6 lost-reason kinds), before the new version started.
     - Installed on the full check of 86af797 by Pratik's Claude Code (passed). Pratham's independent full run finished after the install, because the messages crossed; it is a check after the install.

Commands reach the server through AWS Systems Manager from the Mac (profile `autocluster`, server `i-0c18b834c346fb014`). There is no SSH. Full details: `AWS-SETUP.md` Part 12.

Modules on, on AWS today: Venues, CRM, Job openings, Meals, Payment Desk, Approvals, HR. Everything else is off there, but still in the code.

**HR Studio's Recruitment tab is on** (Pratik's decision, 22 December 2026; `components/hrstudio/features.ts`, `HR_STUDIO_RECRUITMENT_ON`). It keeps
its own openings and candidates inside HR Studio. The website's careers applications still arrive in Settings > Job openings (Careers
applications), not in Recruitment: the two are not linked, so an opening posted on the website has to be added in Recruitment by hand if HR
wants to track it there. Recruitment's "AI evaluate" sends resume text to Google Gemini only when `GEMINI_API_KEY` is set; it is not set on AWS.

## What ACDRI needs, in order

Confirmed by ACDRI, 19 December 2026.

1. **Core operations:** CRM, quotations, projects, lab work and test reports.
2. **Accounts (invoicing):** the ERP itself makes sales orders, GST invoices, e-invoices (IRN), and credit and debit notes. This is an ERP module still to build. ACDRI's books stay in Tally, entered there separately, so there is **no Tally Sync**.
3. **Purchase and Inventory.**
4. **Admin, Skill Development (Training Programmes) and Incubation.** All three are needed.

Parked, not to be built now: Tally Sync, Customer Portal, R&D Projects, a separate Recruitment module (HR Studio's own Recruitment tab is on inside the HR module), Audio Translation.

Auto Cluster Media stays on its branch (`feature/autocluster-media-integration`) for now.

### ACDRI's rules: decisions on Modules 2 to 4 (Pratik, 19 December 2026)

1. **"Contacted" is its own stage**, right after New enquiry. NDA (if required), GST details and the test request form are steps inside Contacted.
2. **Levels 2 (Quotation), 3 (ERP / Sales Order) and 11 (Finance) may edit CRM**, so they can move the stages they own. Deleting enquiries and the CRM settings stay with Admin.
3. **Certificate expiry (MSME, MCCIA):** an in-app notification 30 days before expiry, to Customer Support and the Quotation person, plus the on-screen warning when a discount is applied. Email comes later, once the ERP sends email.
4. **Website enquiries never change existing contacts.** They create a new contact. If it looks like an existing one, it is flagged "possible match" for staff to merge.
5. **Quotations and Organisation go live together.** Quotations can't be switched on while Organisation is off.
6. **Emergency goods receipt limit:** Rs 5,000, as in ACDRI's approval table, kept as a setting (Settings > Organisation).
7. **"HR & Admin head" is an approval role** given to a person in Settings, not a name in the code.

Later, not now: money owed in the customer history (comes with Invoicing); vendor rate cards and outsourcing (come with Purchase).

## Rolling back

- **ERP on AWS:** `sudo /opt/erpone/install-version.sh <the commit printed as "Was:">`. Database changes stay; they only added things, so the older version still works.
  - **After "Not an employee" was switched on (Issue #90):** leave the `keep_out_of_hr` column in; the older version ignores it, and sign-in works. The older version doesn't know the switch, so within a minute of HR being opened it makes a new, empty HR record for that person. An archived record stays in the database, hidden, with its history. When the newer version is back, the next sync takes the empty record out again. Nothing needs to be done by hand.
  - **Quotations and their units (Issue #113):** after a rollback, **no quotation made in the newer version is edited or sent until its units are checked.** The older version shows every line as hours, and saving such a draft again drops the unit (per sample, per cc) for good. To list those quotations, read-only: `psql "$DATABASE_URL" -X -v ON_ERROR_STOP=1 -v installed="'<when the newer version started, e.g. 2026-12-30 18:00+05:30>'" -f scripts/quotation-units-check.sql`, from the tools image as for the `db/manual` files. Compare each line's unit with its PDF or Settings → Quotations. "unit lost?" = yes means the older version has already saved it again.
- **Database (only for real damage):** restore the snapshot taken in step 2, as a new database (`AWS-SETUP.md` Part 4). Ask first: it loses everything entered since.
- **Test ERP on Vercel:** Vercel → project `erpone` → Deployments → the previous Production deployment → "Promote to Production".

## Training notes

Points to tell staff when they are trained.

- **Purchase, vendor enquiries:** before a design file goes to a vendor, open it and check that neither the file (title block, notes, logo) nor its name shows the customer's name. The ERP leaves the customer's name out of the print copy, but it can't check inside a STEP, IGES or STL file or a drawing.

## Who does what

| Person | Does |
|---|---|
| Vedshri | Builds the ERP, one branch per module, with tests for each new feature and new permissions in the permission matrix test; pushes ready work to `preview`. Doesn't run the checks. |
| Aarushi | Builds the website (repo `Auto-Cluster`), one branch per change. |
| Pratham | Runs all the checks (lint, typecheck, tests, build, page check) on his computer, tests `preview` by hand, and merges `preview` into `main` when it passes. |
| Pratik | Checks the test ERP and says what goes live on AWS ("put X live"). |
| Claude | Watches, plans and reviews; does the AWS steps only when Pratik says "put X live". |

Settings and keys live in Vercel and in AWS Secrets Manager (`erpone/app-env`), never in the repo.
