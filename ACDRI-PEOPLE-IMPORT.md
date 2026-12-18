# HR Studio for AutoCluster: branding, editable payslip, and the Who's Who import

Branch `feature/apphub-hr-modules`, worktree `D:\ERP-apphub-hr`. Written 2026-12-17. Nothing here is committed, pushed or deployed.

What the user asked (translated): (1) "For this HR system keep the payroll payslip EDITABLE. Do not mark it as MCCIA, because we are building
this for AutoCluster." (2) "Take the data from AutoCluster's official website, About section, Who's Who: all departments, the people's names,
designations, contact details. Include each and every member from that website's data in our HR system in the ERP."

## 1. In short

| Part | State |
|---|---|
| No visible MCCIA name or logo in HR Studio | Done (section 2). Internal identifiers that tests and scripts depend on were left (section 2.2). |
| Payslip with real data, no invented numbers | Done (section 3). |
| Payslip editable by owner / HR before download or print | Done (section 3.3). Edits are for the downloaded or printed copy only; stored payroll is never changed. |
| Who's Who import | Built and run on a local verification workspace: **15 departments and all 42 people**. The 18 people the website gives only a shared mailbox are created with an **empty email** (the shared mailbox is in their Notes), because HR Studio now allows an employee without an email (section 4.4). |
| An employee's email is optional in HR Studio | Done (section 4.4): it may be empty; when given it is still valid and unique ignoring case; everything that matches by email ignores an empty one. The owner's decision of 2026-12-17 ("variant B"). |

## 2. Branding (nothing third-party is shown)

### 2.1 What changed

| Where | Before | Now |
|---|---|---|
| `components/hrstudio/components/BrandMark.tsx` (HR Studio's own sign-in screens, which ERP1 does not use any more) | image `/hrstudio/branding/mccia/logo.png`, alt "MCCIA" | a neutral badge with the company's initials (or "HR"); product name stays "HR Studio" |
| `components/hrstudio/components/AccountViews.tsx` | eyebrow "MCCIA HR STUDIO", footer "Mahratta Chamber of Commerce, Industries and Agriculture" | "HR STUDIO", footer "HR Studio" |
| `components/hrstudio/components/IDCardView.tsx` (ID cards tab) | default logo = the MCCIA logo file, default company name "MCCIA", reset button "Reset to default MCCIA brand logo" | no default logo (the card's existing icon shows until a logo is uploaded), company name = the workspace's own name, reset button "Remove the uploaded logo" |
| `components/hrstudio/components/suite/PayrollSuite.tsx` | "Pune, Maharashtra · INR." (hard-coded) | "Maharashtra rules · INR." (the statutory rules HR Studio applies are Maharashtra's) |
| `lib/hrstudio/server/demo.ts`, `demo-samples.ts` | sample company "MCCIA Demo — Fictional Company"; sample documents "not an official MCCIA document / policy" | "Demo — Fictional Company"; "not an official company document / policy" |
| `components/hrstudio/workspace.css`, line 3 | comment "MCCIA workspace design" | comment "HR Studio workspace design" |
| `lib/hr-link/demo-link.ts` (`npm run hrstudio:demo-link`) | (new) | an older sample workspace that still has the old visible name is renamed once to the generic one, through HR Studio's own company-settings code. **Not run on the local demo** (the demo state was to stay as it is): run `npm run hrstudio:demo-link` when you want the existing demo renamed. A fresh `hrstudio:demo-create` already uses the new name. |

The company name shown everywhere (header of the payslip, ID cards, emails that use `companyName`) is the workspace's own company name. For
the company workspace `erpone` that name is copied from the ERP organisation profile (Settings, Organisation profile) when an ERP Admin opens
HR Studio the first time (`lib/hrstudio/sso.ts`, unchanged). Verified: on the 3601 check the workspace was named
"Auto Cluster Development and Research Institute (ACDRI)" by that path. The owner can rename it later in HR Studio.

The logo: HR Studio stores no company logo and ERP1 has no uploaded-logo mechanism in this branch (the `settings.logoUrl` column exists but nothing
reads it), so the logo is a plain initials badge (payslip, sign-in screens) or HR's icon (ID card) until a logo is uploaded on the ID card.

### 2.2 Internal "mccia" identifiers left on purpose (not visible to users)

* Workspace slug `mccia-demo` and `DEMO_SLUG` / `DEMO_EMAIL = admin@mccia-demo.example` (`lib/hrstudio/server/demo-access.ts`), the sample
  accounts `employee<n>@mccia-demo.example` and candidates `candidate<n>@mccia-demo.example` (`demo.ts`, `demo-samples.ts`). The demo-link
  script, the tests and the demo sign-in depend on them. The Who's Who import refuses this slug.
* Folder `public/hrstudio/branding/mccia/`: `fonts.css` and the Poppins and Lato font files are still loaded, so the folder name stays.
  `logo.png`, `logo-white.png`, `favicon.png`, `README.md` and `sources.json` in it are no longer used by any page; **not deleted** (no
  directory or logo deletions), simply unreferenced.
* Code comments only: `app/(app)/hr/layout.tsx`, `app/(rec-public)/layout.tsx`, `db/schema-recruitment.ts`, `components/layout/nav.ts`,
  `lib/hr-link/demo-link.ts`, `lib/recruitment/email-layout.ts`, `lib/recruitment/offer-pdf.tsx`; and `lib/recruitment/recruitment.test.ts`
  (it asserts the word never appears in emails).
* **Outside HR Studio, not touched:** the ERP sign-in screen says "by MCCIA" (`components/brand/brand.tsx`), and the ERP's CRM, customers and
  quotation screens use "MCCIA member" for the member discount (`components/settings/settings-form.tsx` and others). Those are ERP1 modules that were
  there before; say if they are to change too.

## 3. The payslip

### 3.1 Two views, one reachable

* **Reachable:** the server-rendered page `GET /api/hr/suite/payroll/:id/payslip/:employeeId` (`lib/hrstudio/server/suite.ts` calls the new
  `lib/hrstudio/server/payslip.ts`). It is what "Open payslip" in Payroll & payslips opens, for periods that are Approved or Paid.
* **Not reachable:** `components/hrstudio/components/modules/PayrollView.tsx` ("Salary Estimates" with its own payslip dialog) is imported
  nowhere. It still carried the invented numbers (address "21023 Pearson Point Road / Gateway Avenue", joining date 2018-06-23, worked days 26,
  incentive 1000, meal allowance 200, loan 400, PF as 12% of basic). Its invented values were removed (it now shows only the
  employee's own salary settings and joining date) so nothing invented can surface if it is ever wired in; it was not made editable, being dead code.

### 3.2 Where each figure comes from now

| On the payslip | Source |
|---|---|
| Company name | the workspace's company name (stored on the payroll period when it was prepared) |
| Address, phone, e-mail | the ERP organisation profile (Settings), sent by the host (see 3.4). Blank when there is none; never invented. |
| Logo | initial of the company name in a badge |
| Date of joining | the employee's own HR Studio joining date (shown "04 Mar 2024") |
| Pay period | the payroll month, written "November 2026" |
| Worked days | monthly pay: eligible days minus unpaid days of the payroll line; daily pay: the counted days; hourly pay: "Worked Hours" |
| Earnings | monthly pay: Basic, House Rent Allowance, Allowances (the line's prorated components), then Overtime, Bonus, Reimbursements if any; daily or hourly pay: one "Wages (n days / hours)" row. The page earlier showed one lump "Basic" and left reimbursements out of the totals. |
| Deductions | Provident Fund, Professional Tax (typo "Profesional" fixed), ESI, Labour Welfare Fund, TDS, Fixed deductions, Other deductions: only those above 0 |
| Net pay and words | computed from the rows; equals the stored net pay (tested) |

`payroll.ts` no longer writes the hard-coded `location: "Pune, Maharashtra"` into the company snapshot of a new period (it is `""`; HR Studio has no
company address of its own). Older periods keep what they stored; the sample workspace's address is its own fictional Pune office.

### 3.3 Editable payslip

For an **owner or HR** account the page is editable; for an **employee opening their own payslip** it is the read-only page as before.

* Click any text or number: company name, address, phone, e-mail, date of joining, pay period, worked days, employee name, designation, department,
  every earnings and deductions label and amount, the footer lines. Enter ends a line (not in the address).
* Totals, net pay, the net pay figure and the words ("Rupees Twenty Three Thousand Two Hundred Only") recalculate while typing, exact to the paisa. An
  amount that is not a number is marked red and counts as 0.
* **Add row** adds a blank earnings/deductions row; **Reset** brings back the generated page; empty rows are not printed or exported.
* **Print**, **Download Image** and **Download PDF** use the edited content. (The PDF is now compressed, 190 KB instead of 15 MB, and a page longer
  than A4 is shrunk to fit instead of being cut.) Print is new; the page had no Print button.
* A yellow note on the page says it plainly: changes are for this downloaded or printed copy only and are **not saved to payroll**; the stored payroll
  line is never touched (checked live: after editing, the stored period still has all lines unchanged).
* The arithmetic (`slipParse`, `slipTotals`, `slipFormat`, `slipWords`) is one piece of plain JavaScript in `payslip.ts` that the server runs to build the page
  and the page runs while editing, so the tests cover the code that ships.

How HR Studio's original handles "editable payroll": it has no editable payslip. Its editable part is the **draft payroll period**: per employee,
bonus, overtime, unpaid days, other deductions, PF and ESI wages, professional tax category, TDS and a review note are edited before the period is
submitted, and an approved period is frozen (Return it for correction). Salary changes go through dated salary history. That remains as it is; the
editable payslip above is the user's request for the document itself. If "keep it editable" meant letting HR change the *stored* figures of an approved
period, that is a different change (it would defeat HR Studio's approve-and-freeze rule); it was not done.

### 3.4 How the address, phone and e-mail get to the page

HR Studio's company record has only name, time zone, departments and leave types. ERP1's host reads the organisation profile and, **only for the payslip
request**, passes it to HR Studio in an internal header (`x-erp-company-profile`, base64 JSON) that `lib/hrstudio/next-handler.ts` sets after removing any
header of that name sent by the browser (tested: a spoofed header is ignored). The payslip route ignores it for the sample workspace. No table, no
migration, no environment variable.

## 4. The Who's Who import

### 4.1 Source

Public page `https://www.autoclusterpune.org/about/whos-who`, read 2026-12-17 and saved unchanged as
`scripts/hrstudio/data/autocluster-whos-who.json` (57 listings = 42 people in 15 sections; the Board of Directors page is a different page and is not
part of it). Listings per section, in page order: Leadership 1, Rapid Prototyping (RPT) 7, Prototype Production Facility (PPF) 11, Design Centre 3,
Rubber & Polymer Lab (RPL) 7, Environmental Testing Lab (ENV) 3, EV: Battery & Cell Testing Lab 3, Purchase / Store / Maintenance 4, BDCO 4, IT 2,
Accounts 3, HR 2, Administration 3, Skill Development 2, Incubation Centre 2 = 57. The command checks these counts every run.

### 4.2 How to run it

```
npm run hrstudio:import-whos-who                       # dry run: what would happen, nothing is written
npm run hrstudio:import-whos-who -- --apply            # write
npm run hrstudio:import-whos-who -- --list             # the employees this import created (and whether HR changed them since)
```

Options: `--workspace <slug>` (default `erpone`), `--emails <file.json>` (fills an empty email later, section 4.4), `--keep-other-departments`, `--no-notes`.

* **Where it writes:** `DATABASE_PATH` (a local HR Studio SQLite file) if set, otherwise `DATABASE_URL` (the `hrstudio` schema of the Neon database).
  There is **no default file**; the first lines always say `Target:`. For Neon later: set `DATABASE_URL` to the ERP1 database address (and, if it is
  needed there, `DATABASE_CA`), leave `DATABASE_PATH` unset, make sure `npm run hrstudio:setup-database` has been run and an ERP Admin has opened HR Studio once
  on the deployed site (that creates the workspace; the script **never creates a workspace**), run the dry run, read it, then `--apply`. Do not
  put the address in a file in the repository.
* **Never the sample workspace:** the slug `mccia-demo` and any workspace with a sample-account list are refused (tested, and tried on the command).
* **Dry run = the real work, rolled back.** Everything (departments, the Notes field, every employee) is done inside one database transaction; a dry run
  throws the transaction away at the end, so the report is exactly what `--apply` would do and nothing is left behind (not even audit lines; tested).
  `--apply` is all or nothing for one run.
* **Through HR Studio's own code only:** departments through `updateCompanySettings` (the body of `PATCH /api/company`, moved unchanged into
  `lib/hrstudio/server/company-settings.ts` so the route and the script share one path), the Notes field through `updateSuiteConfig` (the body of
  `PATCH /api/suite/config`, same file), employees through `validateRecord` and `store.save` (HR Studio writes its own "Employee created" history line,
  by the actor "Who's Who import"). No SQL is written into HR Studio tables.
* **Idempotent:** people are matched by email (only people who have one), else by exact name; no email is never a match, so two people without an email never match each other; a second `--apply` finds everything in place and changes nothing (tested on records,
  versions, audit lines and settings). What HR changed after the import is never overwritten: an employee whose history holds anything but this import's own
  lines is only compared and the differences are printed ("left alone"). An employee the import created and nobody touched is brought up to date if
  the data file changes.
* **Rollback:** HR Studio can end an employee (Terminated with a last working date) but refuses to delete one that has history, so there is no undo
  command. `--list` shows what the import created. On a local file, delete the file. On Neon, end the employees in HR Studio; departments that are in use
  cannot be removed. This is why the dry run comes first.

### 4.3 The rules, and what they did

1. **Departments:** the 15 names exactly as on the site, in page order. "HR" already existed and keeps its place in that order. HR Studio's other
   departments that nobody uses (the starting Operations, Sales, Finance) are dropped so the list is the website's 15 (`--keep-other-departments` keeps
   them); one that people or jobs use is kept after the 15 and reported. HR Studio takes free-text departments up to 50 entries, so nothing had to be restructured.
2. **People:** one employee per person (42 in the file, however many sections list them). Home department = the first section listed; designation and
   phone = that listing's, exactly as shown (phone goes to HR Studio's "Contact"); email = the person's own address, or **empty** when the website gives
   only a shared mailbox (point 5); status Active; pay 0 (not on the site); worker type, pay basis, branch, manager as HR Studio's defaults.
3. **Joining date is not on the website.** HR Studio requires one, so new employees get the import date (the workspace's today) and their note says so.
   **Every imported person has this placeholder date: 42 of 42.** HR must set the real dates; payroll counts days from the joining date.
4. **Notes.** HR Studio's employee has no notes field of its own, so the import adds HR Studio's own mechanism, a company custom field `Notes` (text,
   optional), once (`--no-notes` skips it; then the notes appear only in the report). Each person's note: the source and date, the joining-date
   statement above, "Also listed under: ..." for further sections, "Other addresses on the website: ..." (Kiran Gojare has three), "Shared mailbox: ..."
   and "The website lists this person via <colleague>" where that applies. It shows in HR Studio under Edit Profile (not on the read-only profile page).
5. **Shared mailboxes.** The owner of a mailbox is the first person listed for it without a "via"; a person who is the only one on a
   mailbox keeps it even when listed "via" a colleague (Sweety Naykodi `design@`, Bhargavi Kakade `admin2@`, Priyanka Gupta `incubation@`: the "via" is
   about whose phone is shown, so I read it that way: **to confirm**). The others on a shared mailbox (18 people, section 4.4) get **no email**: it is left
   empty, nothing is made up, and their note says "Shared mailbox: ... (held by ...); the website gives no personal email address." A person with several
   addresses gets the first listed; the others go in the note.
6. **No accounts.** No ERP user and no HR Studio login is created. The Attendance sync matches by **email**: people with an email start syncing Attendance and
   leave to HR Studio once an ERP user with the same email exists; **the 18 without one are never matched** until an email is filled in (section 4.4).

### 4.4 An employee's email is optional in HR Studio (the 18 people with a shared mailbox)

**The decision (owner, 2026-12-17, "include each and every member"):** HR Studio's employee email becomes optional, in its smallest and safest form. The website gives 18
people only a mailbox they share with a colleague; they are imported with an **empty email** and the shared mailbox in their Notes. No made-up or alias address
(plus-addressing was refused).

| Shared mailbox (held by) | Created with an empty email |
|---|---|
| `rpt@` (Raj Shenavi) | Abhilash Dhamanskar, Mohit Kakade, Prabhakar Bansode, Popat Kaitake |
| `ppf@` (Sagar Shemane) | Suresh Dalvi, Pramod Dhade, Sandip Mohite, Shivanand Kokulwar, Sambhaji Khetmalis, Parag Patil, Saurabh Kumbhar, Nilesh Salunkhe |
| `polymer@` (Geetali Deshpande) | Vrushali Thete, Swapnil Adagale, Awdhoot Mahadik, Prashant Patil |
| `customersupport@` (Yogesh Apune) | Supriya Sattegiri, Amit Morbale |

(All at `@autoclusterpune.org`. Suresh Dalvi, Supriya Sattegiri and Amit Morbale have their own phone numbers on the page, the others share the mailbox owner's.)

**The rule, everywhere:** an employee's email may be empty (stored as `""`, never `null`; missing, `null` and blank are all read as empty). When it is given it must be a valid address and
unique in the workspace ignoring letter case, exactly as before. **No email is never a match**, on either side, so two people without one are never taken for each other.

| Part | What changed |
|---|---|
| Server validation (`lib/hrstudio/server/validation.ts`) | `optionalEmail` for the employee kind only: empty is accepted, a given email must be valid. Candidates (HR Studio's own Recruitment tab) and account sign-up still need an email. |
| SQLite (`store.ts`) | the unique index `employee_email` now covers only non-empty emails. A file made before this rule has the old index: **when it is opened** the index is dropped and recreated once (schema only, no row is touched, `PRAGMA user_version` is not changed so an older copy of the app can still open the file; nothing happens when the index is already right). This applies to `var/hrstudio.sqlite` and `D:\scratch-hr\hrstudio-acdri.sqlite` the next time each is opened by a server or a script. |
| Postgres (`lib/hrstudio/database/schema.sql`) | the same partial index in the setup SQL, so a new `hrstudio` schema is created right (the schema does not exist on Vercel yet). **A schema that was already created keeps the old index** (`CREATE ... IF NOT EXISTS` does not change it); run this one line once on it (safe to repeat): |

```sql
DROP INDEX IF EXISTS hrstudio.employee_email; CREATE UNIQUE INDEX employee_email ON hrstudio.records(org_id,lower(data::jsonb->>'email')) WHERE kind='employees' AND coalesce(data::jsonb->>'email','')<>'';
```

| Where an email is used to find a person | Behaviour with an empty email |
|---|---|
| ERP1 sign-in to HR Studio (`lib/hrstudio/sso.ts`) | an ERP person with no email gets the existing plain "You do not have an HR Studio account yet..." message and no account is made; an employee with no email is never linked to an account |
| Settings & access, "Create account" (`POST /api/users`) | refused with "<name> has no email address. Add one in their profile first; a login is tied to the employee's email."; the employee list shows them greyed with "no email address; add one in their profile first" |
| Attendance and leave sync, retry script (`lib/hr-link/context.ts`, `attendance-sync.ts`, `leave-sync.ts`) | an ERP person with a blank email is skipped as "no-email"; the lookup table of employees by email leaves out employees without one, so nothing is ever synced to them or created for them |
| "Add to HR Studio" (`lib/hr-link/employee.ts`), badge lookup, demo link | an employee without an email is never "already there" and never matches a candidate; a candidate with a blank email is refused with a plain message (this button never creates an employee without an email) |
| Integration events (`lib/hrstudio/server/integration-events.ts`) | no change needed: they name the employee by id |
| Bulk import (CSV / XLSX, `import-export.ts`) | rows may have a blank email and coexist; a repeated given email (any case) is still a row error; a manager is found only by a non-empty email |
| Email hub | an employee without an email is listed "no email address"; the draft can be copied but not opened in an email app or sent (`POST /api/email/send` refuses with a plain message and the mailer is not called) |
| Employees screen | the form says "Email Address (optional)" with the hint "Needed to link a login or Attendance."; the profile shows "No email address"; ID cards simply omit the line; payroll and payslips never printed an employee email |

**Filling the 18 emails in later (`--emails`).** Put real personal addresses in a small JSON file (not in the repository) `{ "Suresh Dalvi": "suresh.dalvi@autoclusterpune.org", ... }` and run
`npm run hrstudio:import-whos-who -- --emails people.json --apply`. For a person who is already there and whose email is **empty**, the run sets the email and **nothing else**
(not even for an employee HR has edited since: the phone, designation, department and note stay; tested field by field). An existing email is never replaced
(a different one is only reported), an address already used by someone else is reported and nothing is written, an address given for a person who already has one from the website is ignored with a
warning. The note does not change when an email is filled in; it keeps saying the website gives only a shared mailbox. Run on a first import, `--emails` creates the person with that address.

### 4.5 Result of the local run (verification workspace, port 3601)

First run (earlier the same day): fresh workspace `erpone` (company named from the ERP profile), 15 departments (the starting 4 became the 15), 24 employees created, 18 not importable
(HR Studio still required an email). After the optional-email change (this section 4.4) the same command was run again on the same file: **dry run: would create 18, unchanged 24**;
`--apply`: **created 18, updated 0, unchanged 24, rejected 0**; a second `--apply`: **unchanged 42, nothing written**. Result: **42 employees, 15 departments, 18 of them with an empty email.**
The 24 people created earlier were compared row by row before and after (the stored record and its version): **24 of 24 identical**.
Per home department (people on the site / in HR Studio now), 42/42: Leadership 1/1, RPT 7/7, PPF 9/9, Design Centre 1/1, RPL 6/6, ENV 1/1, EV 1/1, Purchase / Store / Maintenance 3/3,
BDCO 3/3, IT 2/2, Accounts 2/2, HR 2/2, Administration 2/2, Skill Development 1/1, Incubation Centre 1/1. As listed on the page (listings): 1/7/11/3/7/3/3/4/4/2/3/2/3/2/2 = 57,
matching the page's section sizes. People whose note says more than the standard two lines: 26 in the plan, all 26 now in HR Studio (8 with an own address: Amit Desai, Kiran Gojare, Sweety Naykodi,
Prathmesh Phansekar, Eaknath Bobade, Amol Joshi, Bhargavi Kakade, Priyanka Gupta; and the 18 with a shared mailbox).

The `--emails` option was also run from the command line on a scratch copy of that file (the copy was deleted afterwards), with made-up `example.org` addresses for two of the 18, one invalid
address and one for a person who already has an address: two emails filled (nothing else changed), the invalid one reported as "HR Studio did not accept" (exit code 1, the rest still applied),
the other ignored with a warning; running it again changed nothing. The real addresses were never available, so the real 3601 file still has the 18 emails empty.

## 5. HR Studio files touched by this task (additive; the rest of HR Studio is untouched)

| File | Change |
|---|---|
| `components/hrstudio/components/BrandMark.tsx` | initials badge instead of the logo image |
| `components/hrstudio/components/AccountViews.tsx` | eyebrow and footer text |
| `components/hrstudio/components/IDCardView.tsx` | default logo none, default name from the workspace, reset button |
| `components/hrstudio/components/suite/PayrollSuite.tsx` | one description text |
| `components/hrstudio/components/modules/PayrollView.tsx` | unreachable view: invented values removed |
| `components/hrstudio/workspace.css` | comment |
| `lib/hrstudio/server/suite.ts` | payslip route builds the page with `payslip.ts`; `PATCH /suite/config` body moved to `company-settings.ts`; two imports |
| `lib/hrstudio/server/app.ts` | `PATCH /company` body moved to `company-settings.ts`; one import (behaviour identical) |
| `lib/hrstudio/server/payroll.ts` | `companySnapshot.location` is `""` instead of "Pune, Maharashtra" |
| `lib/hrstudio/server/demo.ts`, `demo-samples.ts` | visible sample texts |
| new: `lib/hrstudio/server/payslip.ts`, `lib/hrstudio/server/company-settings.ts` | the payslip page; the two moved settings functions |
| **Optional employee email (4.4):** `lib/hrstudio/server/store.ts` | the SQLite unique index covers only non-empty emails; one idempotent index replacement when an older file is opened (no row touched, `user_version` unchanged) |
| `lib/hrstudio/database/schema.sql` | the same partial index for the Postgres `hrstudio` schema (comment gives the fix for an existing schema) |
| `lib/hrstudio/server/validation.ts` | new `optionalEmail`; the employee kind uses it (candidates keep the required `email`) |
| `lib/hrstudio/server/app.ts` | `POST /api/users` and `POST /api/email/send` refuse an employee without an email with a plain message (before they would have stored an empty account email / mailed nobody) |
| `lib/hrstudio/server/import-export.ts` | bulk import: empty emails are not duplicates, a manager is never matched by an empty email |
| `components/hrstudio/components/modules/EmployeesView.tsx` | the form: email optional with the hint; the profile shows "No email address"; the edit form starts empty (`emp.email || ""`) |
| `components/hrstudio/components/IDCardView.tsx` | the email line on the card is left out when empty |
| `components/hrstudio/components/AccountViews.tsx` | the "create account" employee list greys out an employee without an email |
| `components/hrstudio/components/modules/EmailHubView.tsx` | such an employee is listed "no email address"; copy draft works, open in email app and send do not |
| `components/hrstudio/types.ts` | a comment on `Employee.email` (still a string, "" when none) |

ERP1's own bridge files (not HR Studio's code): `lib/hrstudio/next-handler.ts` (the profile header), `lib/hrstudio/sso.ts` (optional `companyProfile` on the identity; an ERP person or employee with no email is never matched),
`app/api/hr/[[...path]]/route.ts` (supplies it from the organisation profile). Import: `lib/hrstudio-import/whos-who-plan.ts` (pure rules),
`lib/hrstudio-import/whos-who-apply.ts` (store work), `scripts/hrstudio/import-whos-who.mts`, `scripts/hrstudio/data/autocluster-whos-who.json`;
demo: `lib/hr-link/demo-link.ts`, `scripts/hrstudio/link-demo.mts`; `package.json` (scripts `hrstudio:import-whos-who`, `test:hrstudio-acdri`). The email-optional change also touched
`lib/hr-link/context.ts`, `employee.ts` and `demo-link.ts` (ignore empty emails; see `HR-LINK-INTEGRATION.md`).
No new environment variable, no new route. **One schema change, and only to the employee email index** (SQLite: done automatically when a file is opened; Postgres: one line, section 4.4).

## 6. Tests and checks (2026-12-17)

| Check | Result |
|---|---|
| `npx tsc --noEmit -p .` | 0 errors |
| `npx eslint` on every file this task touched or made | 0 problems |
| `npm run test:hrstudio` (HR Studio's own suite; no test needed changing, none encoded "email required") | 45 of 45; also 45 of 45 with `HRSTUDIO_TEST_DATABASE=postgres` (PGlite) |
| `npm run test:hrstudio-acdri` (this task's suite) | **38 of 38**: payslip (13), the import (14: 42 people from 57 listings, home department, shared-mailbox rule, dry run writes nothing, apply creates all 42 with 18 empty emails, apply twice, HR's edits kept, update of untouched, departments in use, sample workspace refused, `--emails` fills only an empty email and nothing else, `--no-notes`), and the optional email (11: validation; two-or-more empty emails and a unique given email in SQLite and in the Postgres schema on PGlite; a SQLite file made before the rule is migrated on open, once, without touching a row; the documented one-line Postgres SQL, which the test also finds in section 4.4; the API: create/list/edit without an email, 409 for a repeated one, 400 for a malformed one; Settings & access refuses a login for such an employee; the Email hub does not send and the mailer is not called; bulk import; ERP1 sign-in never matches an empty email; integration events by employee id). Mutations (migration disabled, sign-in guard removed, account guard removed, email required again, bulk-import duplicate check without the empty rule, import overwriting edited people) each made tests fail; restored. |
| `npx vitest run --project unit` | 395 pass, 2 fail (`lib/data-loaders.test.ts`, known, not from this task) |
| `npx vitest run --project db`, own throwaway database (dropped afterwards) | 279 pass, 2 fail, the same two known ones (`bookings` date, `permission-matrix` route list for `hr/[[...path]]`). The 2 new passes are in `tests/hr-link.db.test.ts` (an employee without an email is never matched, synced or touched; two coexist; a repeated given email is refused; the retry script) and `tests/hr-link-employee.db.test.ts` ("Add to HR Studio": never "already there", a blank candidate email is refused, a real email still adds) |
| `npm run build` (one, at the end) | exit 0 |
| Live on http://localhost:3601 as ERP Admin (new build, `D:\scratch-hr\live-b1.mjs` and `live-b2.mjs`) | 42 employees, 18 with an empty email (always a string), 15 departments with 1/7/9/1/6/1/1/3/3/2/2/2/2/1/1; Suresh Dalvi (empty email): list, profile ("No email address", phone, department, no "undefined" or "null"), Edit Profile (label "Email Address (optional)", the hint, empty email field, form valid, Notes with the shared mailbox), ID card, Payroll & payslips (2026-12 now has 42 lines), payslip (name, company, editable), Email hub ("no email address", cannot send), Settings & access (greyed out), no page errors |

**Not tested:** a deployed run (Vercel / Neon); the import and the migration against a real Neon database (SQLite and PGlite stand in; the Postgres `hrstudio` schema SQL was run only on PGlite);
an employee account opening their own payslip in a browser (route test only); creating an account for an employee with an email through the screen (API test only);
printing to paper; real e-mail sending of anything; renaming the existing local demo workspace (see 2.1); opening `var/hrstudio.sqlite` (the demo) with the new code, so its index was not replaced yet (that happens the first time the demo server opens it; the migration itself is tested on a file made like an old one).

## 7. Leftovers and decisions to confirm

1. **Real emails for the 18.** They stay empty until HR supplies addresses (`--emails`, 4.4). Until then they cannot get a login or sync Attendance.
2. **Joining dates** are the import date (2026-12-17) for all 42: HR must set the real ones before running payroll.
3. **"Notes" custom field** was added to the company workspace's HR configuration (4.3). `--no-notes` avoids it; it can be deleted in HR Studio's settings.
4. **Unused default departments** (Operations, Sales, Finance) were dropped so the list is the website's 15 (`--keep-other-departments` otherwise).
5. **Sole holders listed "via"** keep their mailbox (4.3, point 5).
6. **Payslip address, phone and e-mail** come from the ERP organisation profile (Settings), not from HR Studio. If HR Studio should hold its own company profile, that is a
   settings change in HR Studio (a form, and a field in the company record); not done.
7. **ERP screens outside HR Studio that still say MCCIA** (sign-in "by MCCIA", the member-discount label): say if they should change.
8. **The local demo** (`var/hrstudio.sqlite`, port 3600) still shows its old sample company name until `npm run hrstudio:demo-link` is run, and its employee-email index is replaced the first time a server or script opens it with this code (schema only).
9. HR Studio's profile page does not show custom fields; the Notes text is in Edit Profile.
10. **An already-created Postgres `hrstudio` schema** (none exists on Vercel yet) needs the one-line SQL of 4.4 before the 18 can go in; a new schema made by `hrstudio:setup-database` is right already.
11. **"Add to HR Studio"** (Recruitment) still refuses a candidate with a blank email; HR Studio itself now accepts an employee without one. Say if the button should create them too.

### The 3601 verification environment (left running for review)

* ERP database `erp_acdri_verify` (local Postgres, port 54329; demo data with `DEMO_COMPANY=acdri`), HR Studio file `D:\scratch-hr\hrstudio-acdri.sqlite`. Both are mine and
  separate from the demo (`erp_hr_demo`, `var/hrstudio.sqlite`). In it: workspace `erpone` with the 15 departments, all 42 people (18 with an empty email), the Notes field, and **one approved
  payroll period 2026-12 with 42 lines** (made through HR Studio's payroll functions with two stand-in actors, "Verification HR reviewer" and "Verification owner") so a payslip can be opened for each
  person. An approved period cannot be returned or refreshed, so when the 18 were added the earlier 24-line verification period (mine, in this throwaway file only) was removed and made again for all 42. All
  pay is 0, because pay is not on the website; the payslip's Basic shows 0 until you type.
* Start (PowerShell, from `D:\ERP-apphub-hr`, after a `npm run build`):
  `$env:DATABASE_URL="postgres://postgres@localhost:54329/erp_acdri_verify"; $env:DATABASE_URL_UNPOOLED=$env:DATABASE_URL; $env:DATABASE_PATH="D:/scratch-hr/hrstudio-acdri.sqlite"; $env:DEMO_MODE="true"; $env:DEMO_COMPANY="acdri"; $env:BETTER_AUTH_URL="http://localhost:3601"; $env:COOKIE_SECURE="false"; node node_modules\next\dist\bin\next start -p 3601`
* Open `http://localhost:3601/sign-in`, press **Try it as Admin**, then HR Studio in the menu (or `/hr`). Payroll & payslips lists the period with "Open payslip" per person.
