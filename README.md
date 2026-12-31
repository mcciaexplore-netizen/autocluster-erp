# ERPOne (demo)

Five modules for front office, department coordinators, the stores and accounts:

0. **CRM (Enquiries)**: every enquiry (phone call, walk-in, website, event, referral) is a card on a board, from first contact until it is won or lost.
   - Stages New, Contacted, Negotiation, Won and Lost; an admin can rename, recolour, reorder, add and delete stages (Won and Lost always stay).
   - Lost needs a reason. Won offers to make the company a customer.
   - Plan activities (calls, meetings, visits, follow-ups). Overdue ones are red, today amber, upcoming green.
   - Call, WhatsApp and email with ready-written messages; every step is kept in the enquiry's history.
   - **Create quotation** from an enquiry: a new company is first added as a customer, its services appear as quick picks, and accepting the quotation marks the enquiry Won.
   - Import enquiries from Excel and download the list as Excel.

1. **Customers**: save a company once, with its departments, the services it uses and its credit period.
2. **Quotations**: pick a customer, add services, and get a quotation PDF with the right price, member discount and GST worked out automatically.
3. **Orders & Billing**: a board that follows every accepted service from PO to payment.
   - Marking a quotation **Accepted** opens one ticket per service in **Waiting for PO**.
   - **Add PO** (with the PO copy) moves it to **Billing**. One PO can cover several services.
   - **Upload tax invoice** moves it to **Payment follow-up**. (Invoices made in the ERP itself are still to be built; there is no Tally link.)
   - There, staff send ready-written WhatsApp or email reminders, add follow-up notes and record payments (with TDS). Fully paid invoices move to **Paid**.
   - Cards can be dragged one step at a time. Moving back or cancelling asks for a reason, and every step is kept in the ticket's timeline.
4. **Inventory**: materials and consumables, from delivery to the job that used them.
   - **Stock received** (in packs, with batch, expiry and the supplier's bill), **Use stock** (for a job or internal use), **Adjust stock** (incl. opening stock). Every change is a numbered record; mistakes are reversed, never edited.
   - Average cost, "Runs out in", the batch that expires first is used first, and stock can never go below zero.
   - **Jobs:** each rate-card service has a materials list. Recording materials on a ticket suggests the quantities, and the ticket shows **Kept after materials**.
   - **Stock count** on a phone, **Reorder list** sent to suppliers by WhatsApp, email, PDF or Excel, **Overview** with "Needs attention", **Insights** (charts and Excel), QR **labels**, and **Import items from Excel** with opening stock.

When `DEMO_PASSWORD` is set, the site asks for a password first (cookie lasts 7 days; **Sign out** is in the top-right menu).

Built with Next.js 16 (App Router), TypeScript, Tailwind CSS, shadcn/ui, React Hook Form + Zod, Drizzle ORM on Postgres (Neon), @react-pdf/renderer, @dnd-kit (boards and stage order), ExcelJS (billing details, imports and exports), Recharts (Insights charts), qrcode (item labels) and Vercel Blob (PO, invoice and supplier bill files).

---

## Setup on a Mac (zsh, Terminal or the VS Code terminal)

You need **Node.js 22** (`node -v`). The project includes `.nvmrc` and `"engines": { "node": "22.x" }`; with [nvm](https://github.com/nvm-sh/nvm), run `nvm use` in the project folder.

```zsh
# 1. Install packages
npm install

# 2. Create your local settings file, then fill in the values (see the table below)
cp .env.example .env.local
code .env.local      # or: open -e .env.local

# 3. Create the tables
npm run db:push

# 4. Load demo data (only works on an EMPTY database; it never deletes anything)
npm run db:seed

# 5. Start the app, then open http://localhost:3000
npm run dev
```

### Settings (`.env.local`)

| Name | What it is |
|---|---|
| `DATABASE_URL` | Database the app uses. On Neon: the **pooled** connection string. Locally: your local Postgres. |
| `DATABASE_URL_UNPOOLED` | Neon's **direct** string (pooling OFF). Used by `db:push`, `db:seed` and `db:reset`. If empty, they use `DATABASE_URL`. |
| `DEMO_PASSWORD` | Password for the sign-in screen. Leave it empty to turn the sign-in screen off (handy locally). |
| `AUTH_SECRET` | Long random text that signs the sign-in cookie. At least 32 characters. Make one with the command below. |
| `DEMO_MODE` | `true` on the demo site (and locally): demo users, "Try it as..." and `db:reset` / `db:seed`. Anything else is real use: individual sign-in only, and resets refuse to run. |
| `DEMO_COMPANY` | Which company the demo data shows, for `db:reset` / `db:seed`. `generic` (default): "Demo Manufacturing Co., Pune", numbers like DMC/QT/…, and the company line under the ERPOne logo hidden. `acdri`: the AutoCluster (ACDRI) profile and ACDRI/ numbers. Machines, rate card and stories are the same. Example: `DEMO_COMPANY=acdri npm run db:reset`. |
| `CRON_SECRET` | Vercel only: long random text that lets Vercel's scheduled jobs run (the nightly clean-up, `/api/cron/clean-up`, and the 15-minute job, `/api/cron/every-15-minutes`). Make one with the command below. |
| `BLOB_READ_WRITE_TOKEN` | Vercel Blob store's read-write token (Vercel > Storage > your Blob store). Needed to upload and view PO copies and tax invoices, and for the sample PDFs in the demo data. |

```zsh
# Make a new AUTH_SECRET or CRON_SECRET (copy the output; never share it)
openssl rand -base64 48
```

`.env.local` is never committed to Git. Only `.env.example` (names, no values) is.

### Demo data

```zsh
npm run db:seed    # loads demo data into an EMPTY database; stops if customers already exist
npm run db:reset   # WIPES everything and reloads clean demo data; shows the database name and asks you to type it
npm run crm:seed   # adds ONLY the CRM demo (team + 12 enquiries) if there are no enquiries yet; never changes customers, quotations or orders
```

Use `npm run db:reset` before a demo. It works on whichever database `.env.local` points to, and says which one (host and database name) before asking; the wipe itself refuses unless you typed that exact name or the name has "test" in it.

The demo data fills the Orders & Billing board with every situation:
- 2 services **Waiting for PO**
- 2 in **Billing** on one shared PO
- 3 in **Payment follow-up**: due in 5 days, due today, and overdue by 12 days with a note and a part payment incl. TDS
- 1 **Paid** and 1 **Cancelled**

The CRM demo has 3 team members (Priya Shah, Rohan Deshpande, Amit Patil) and 12 enquiries:
- 3 **New**, 3 **Contacted**, 2 **Negotiation**, 2 **Won**, 2 **Lost** ("Price too high" and "No response"), using every source and priority.
- Activities: 2 overdue, 2 due today, 3 upcoming; 2 open enquiries have nothing planned.
- The Western Drive enquiry in **Negotiation** is linked to quotation DMC/QT/…/0043 (Sent). Mark that quotation **Accepted** to see the enquiry move to **Won** and its tickets open on the Orders & Billing board.
- One Won enquiry is linked to Demo Auto Components and its accepted (Paid) quotation; the other was converted into a new customer, Demo Precision Moulds.
- Enquiries linked to a quotation show the quotation amount before GST as their expected value.

Sample PDFs marked "SAMPLE PO" / "SAMPLE TAX INVOICE" are uploaded to Blob. The MSME member SLA quotation (DMC/QT/…/0042, Demo Auto Components) is left as **Sent**, so the demo can start by marking it Accepted.

The Inventory demo adds 6 months of history before the story quotations (that's why they are now 0042 and 0043; `db:reset` takes about a minute):
- 4 suppliers, 25 items across RPT, PPF, ENV and RPL, and materials lists for 15 rate-card services.
- 41 past jobs (quotation → ticket → PO → invoice → paid) with materials recorded at the suggested quantity × 0.95 to 1.25, plus monthly internal use. A fixed random seed makes every reset the same.
- **Situations:** 3 items below the reorder level and 1 out of stock (end mills ordered 3 days ago; nitrogen ordered 16 days ago and now **Delivery late**), 2 batches expiring within 30 days, 1 expired batch still on the shelf, 2 slow-moving items, expired stock written off in 2 months, one completed stock count, and 4 billed jobs with no materials recorded.
- **Price story:** imported SLA resin went from ₹13.50 to ₹15.93 per ml (+18%). Insights shows: "SLA - imported resin jobs now keep 53% after materials at MSME rate, down from 60%."
- `npm run inv:verify` reports no differences after a reset.

**Files are kept apart per environment:**
- Blob folders: `local/` (your computer), `preview/` (test versions), `live/` (the website).
- `db:reset` deletes only the files listed in the database it resets, never anything else in the store.
- When resetting a non-local database, the sample PDFs go to `live/`. For the preview copy, put `BLOB_FOLDER=preview` in front of the command: `BLOB_FOLDER=preview npm run db:reset`.

### Other commands

```zsh
npm test            # pricing, validation, sign-in, Orders & Billing, CRM and Inventory tests (Vitest; DB tests use a local "acdri_test" database)
npm run typecheck   # TypeScript check
npm run lint        # ESLint
npm run test:pages  # opens every page in every sign-in state on the dev server; fails on any Next.js or server console error
npm run build       # production build
npm run start       # run the production build locally
npm run db:studio   # browse the database in a web page
npm run db:backup   # save a JSON copy of every table to backups/ (not committed)
npm run inv:verify  # recalculates all stock from the movements and reports any difference (only reads)
npm run tickets:backfill   # open tickets for quotations accepted before Module 3 (safe to run twice)
node scripts/embed-fonts.mjs   # only if you change the PDF fonts in assets/fonts
```

---

## The AutoCluster website (back office in the ERP)

The website keeps its public pages, forms and booking calendar; every record lives in the ERP. Its server calls the ERP at `/api/public/v1/...`, and only it can: each request is signed with a shared secret (`lib/public-api/signing.ts`), refused if older than 5 minutes or seen before, limited per visitor connection, and every create call carries a request key so a double-submitted form makes one record. See `WEBSITE-BACKOFFICE-MAP.md` for what moved where.

- **Connection settings (ERP):** `WEBSITE_API_KEY_ID` and `WEBSITE_API_SECRET` (the website has the same two as `ERP_API_KEY_ID` / `ERP_API_SECRET`, plus `ERP_API_URL`). GST lookup: `GST_VERIFY_API_URL`, `GST_VERIFY_API_KEY`.
- **Which ERP the website talks to:** the website's **test copy** talks to the ERP **Preview** copy, reset with `DEMO_COMPANY=acdri`, so the live ERP demo stays generic. The **live website** connects later to a real ERP copy with demo mode off (`DEMO_MODE` not `true`); that copy isn't built yet.
- **Endpoints so far:** `GET /ping` (connection check), `GET /halls` (the halls the website shows, prices in paise), `GET /halls/{slug}/availability?from=&to=` (each date: available, blocked, held, pencilled or booked, with that date's price; up to 400 days), `GET /gst/{gstin}` (ERP customers first, then details found before, then the GST service), `POST /uploads/sign` (a visitor's attachment, up to 25 MB, goes straight to private storage), `POST /enquiries` (the contact form).
- **Preview copies:** a Preview copy is behind Vercel's own login, so the website's **test copy** also sends the header `x-vercel-protection-bypass` (website setting `ERP_VERCEL_BYPASS`; test copy only, never the live website). The website API (`/api/public/*`) and webhooks (`/api/webhooks/*`) are never behind the demo-password screen; each checks its own signature.

### Website enquiries (CRM)
- A website enquiry becomes a CRM enquiry with source **Website**, the visitor's topic, their answers ("From the website" on the enquiry), attachments, the time they agreed to be contacted, and the page they came from. A GSTIN links the ERP customer with that GSTIN and adds the registered name and address. Its history says **Created via website**, and the Activity log shows it as done by "Website".
- **Where it goes:** **Settings > Website** (permission "See where website enquiries go"; changing it needs "Change where website enquiries go"). Each topic has a department, a person it's assigned to, and an optional team inbox. It starts as the website's own map: prototype production PPF, rapid prototyping RPT, environmental testing ENV, rubber and polymer testing RPL, metrology MET, EV and battery testing **EV** (the sixth department, "EV - Battery & Cell Testing"); venue hire to the first Venue manager, training to the first Training coordinator, and careers, tenders, Incubation Centre registrations (topic `incubation-centre`, with the pitch deck attached) and general enquiries to the first person in Marketing.
- **HODs** (role "HOD", limited to their own departments) see and work only their departments' enquiries, and enquiries assigned to them. This uses the ERP's existing department limits.
- **Emails** (Resend: `RESEND_API_KEY`, `EMAIL_FROM`; see `.env.example`):
  - to the visitor: the acknowledgement with the ERP enquiry number (on), and an email when the enquiry changes stage (off; Won reads "confirmed", Lost "closed"). Both are editable in Settings > Website.
  - to the team: a new-enquiry email to the topic's team inbox and the assigned person, and a reminder when a website enquiry is still in the first stage 48 hours later (Settings > Website; checked every 15 minutes, once per enquiry).
  - Every email is listed in `email_log`. Demo and test addresses (`…example`, `example.com`) never get real email.
  - **Until Resend is set up** (no `RESEND_API_KEY` / `EMAIL_FROM`), nothing fails: enquiries are saved as normal, and each email that would have gone out shows in the enquiry's history as, for example, "Acknowledgement to the visitor not sent: email not set up (name@company.com)". Settings > Website says emails aren't set up.
- **Website statuses → CRM stages** (used by the import; staff now move enquiries in the CRM):

  | Website | ERP |
  |---|---|
  | new, assigned | the first stage (with the person assigned) |
  | contacted | the second stage |
  | quoted | the last open stage (Negotiation) |
  | won | Won |
  | lost | Lost, reason "Other" |
  | spam | Lost, reason "Spam" |

- **Home:** the card "New website enquiries today" opens the board with today's website enquiries.

### Venues (halls)

- **Venues** in the menu (permission "See the Venues calendar and halls") replaces the Venue Booking "Coming soon" page.
- **Calendar:** one hall by month or week, or all halls by week. Each date is Free, Pencil, Paying now, Booked, Blocked or Staff hold, with its lowest price; a tag marks a date with its own price. People who may set up halls ("Set up halls and rates; block, hold or re-price dates": Admin, Manager, Venue manager) pick a date from today on to block it (with a reason), hold it for our own use, or give it its own price, optionally for every date up to a later one. A date a booking holds is never changed from the calendar. The website sees blocked dates and staff holds as unavailable.
- **Halls** (Venues > Halls): name, web address name (the website's slug), capacity, size, layouts, amenities, kind (an exhibition hall also blocks and charges a set-up day before and after each event), priced by the day or by duration (hourly halls still take the whole date), GST, security deposit, pencil booking, "Show on website" and active. It starts with the website's six halls and its rate card; Meeting Room 1, Meeting Room 2 and Open Space start hidden from the website. Photos and long descriptions stay on the website.
- **Settings > Venues** (changing it needs "Change the booking rules": Admin, Manager): when payment is taken (at booking, as the website does; or after approval), the paying window, pencil hold and its reminder, smallest deposit, balance due, security deposit refund, event reminder, cancellation refund rows (from 30 days before 90%, 15 days 50%, under that 0%), booking number prefix and terms. "Online payments" shows test mode or live from the Razorpay keys in the server settings.

### Venue bookings

- **Venues > Bookings:** a board (Requested, Pencil, Approved awaiting payment, Advance paid, Confirmed, Completed, Closed) or a list, filtered by hall, status, event dates or a search, with an Excel download. Clicking a booking (or a booked date on the calendar) opens its side panel: dates, customer, price, payments, refunds, the emails sent (or "not sent" and why) and the full history.
- **New booking** (staff, for a phone call or walk-in; "Make and manage venue bookings": Admin, Manager, Venue manager): from the board or "Book this date" on the calendar. It shows the price and any clashing dates before saving, and holds the dates as a pencil until the date picked.
- **From the website:** pay later (a pencil, only on halls with pencil booking on), pay a deposit, or pay in full. A full payment takes over dates another visitor only pencilled (theirs is released and refunded). A payment that arrives after its booking closed is refunded, never double-booked. In **approval mode** (Settings > Venues) every website booking is a request: approve it (the payment link goes out) or decline it with a reason the visitor sees ("Approve or decline venue bookings": Admin, Manager, Venue manager).
- **Payments:** online through Razorpay (keys in the server settings; a demo copy without keys uses a simulated Razorpay where no money moves). Accounts records bank transfer, UPI, cheque or cash ("Record venue payments": Accounts only) and marks refunds as paid back. Approval and payment are kept apart: no role may hold both permissions, and nobody records a payment on a booking they approved or declined.
- **Holds run out on their own:** every 15 minutes the paying windows, pencils and approvals that weren't paid in time are released (anything paid is refunded), and "hold expiring soon" goes out once. Event and balance reminders go out daily.
- **Cancelling** shows the refund the policy gives (the slab's % of the hire charges, plus the security deposit in full); staff can change it, and the change and its reason are kept. Confirmation and receipt PDFs come from the booking.
- **Settings > Venues > Emails:** the team inbox (gets a copy of each confirmed booking) and each visitor email's switch, subject and text.
- **Home page:** for anyone who can see Venues, four cards (holds ending today, waiting for approval, money to collect, events this week), each opening the board with that filter.
- **Venues > Insights:** how full each hall was (set-up and dismantling days count), money received and refunded per month, how bookings ended (website and staff), and how many pencil holds were paid.
- **The website** (the `erp-connect` branch of the website repo) reads halls, dates and prices from here and sends enquiries, files and bookings here with signed calls; it keeps no data of its own. On a demo copy (no Razorpay keys) it shows a "test payment" step instead of Razorpay.

### Job openings

- **Settings > Job openings** ("Add, publish and retire job openings": Admin, Manager, Marketing): add a role as a draft or straight onto the website, change it, take it off the website, or retire it. Nothing is deleted.
- **The website's Careers page** lists the published ones (signed `GET /api/public/v1/openings`). Applications still come through the careers form with the résumé, as "Careers" enquiries in the CRM; the page shows how many arrived.

### Still needed before go-live

- **Email:** a Resend API key and a verified sending domain (`RESEND_API_KEY`, `EMAIL_FROM`). Until then, emails show in the enquiry history as "not sent: email not set up".
- **GST lookup:** a GST lookup key (`GST_VERIFY_API_URL`, `GST_VERIFY_API_KEY`). Until then the website asks visitors to type the company details.
- **Team inboxes:** an address for each topic in **Settings > Website**, so the team gets new-enquiry and "no update" emails, and the venue team inbox in **Settings > Venues > Emails**.
- **Razorpay:** live keys (`RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`) and the webhook secret (`RAZORPAY_WEBHOOK_SECRET`), with the webhook pointed at `/api/webhooks/razorpay` (payment.captured, order.paid, payment.failed). Without keys, a real copy has online payments off.
- **Website address:** `WEBSITE_URL` on the ERP, so booking emails link to the visitor's "manage booking" page.
- **The website's key pair:** `WEBSITE_API_KEY_ID` and `WEBSITE_API_SECRET` here, and the same values as `ERP_API_KEY_ID` and `ERP_API_SECRET` (with `ERP_API_URL`) on the website.

### Database changes for this module
The local database uses `npm run db:push`. Neon databases (Preview, later live) get the checked, additive SQL in `db/manual/` (safe to run twice), applied in one transaction:

```zsh
psql "<the database's direct connection string>" --single-transaction -v ON_ERROR_STOP=1 -f db/manual/2026-12-website-phase3.sql
```

Then `db/manual/2026-12-website-phase3b-bat-to-ev.sql`, `db/manual/2026-12-website-phase4.sql` (Venues) and `db/manual/2026-12-website-phase5.sql` (venue bookings and payments) and `db/manual/2026-12-website-phase9-openings.sql` (job openings) the same way. It renames the sixth department from BAT to EV where an earlier copy of the Phase 3 file added BAT (Preview); anywhere else it does nothing.
- **One-time import** of the old website's data folder and/or its Google Form export (safe to run twice; asks you to type IMPORT; `--dry-run` only counts):

  ```zsh
  npm run website:import -- ~/path/to/website/.data --csv ~/Downloads/google-form.csv --dry-run
  ```

## Deployment (Vercel + Neon)

### 1. Neon database
1. Keep a copy of your local settings: `cp .env.local .env.local.localdb`
2. Sign in at https://console.neon.tech and click **New Project**. Name: `autocluster-erp`. Region: **AWS Asia Pacific (Mumbai)** if listed, otherwise **Singapore**.
3. Click **Connect**. With **Connection pooling ON**, copy the string into `.env.local` as `DATABASE_URL=`.
4. Turn **Connection pooling OFF**, copy the string into `.env.local` as `DATABASE_URL_UNPOOLED=`.
5. Add `DEMO_PASSWORD=` with a password of your choice. Make sure `AUTH_SECRET=` is filled in.
6. In `vercel.json`, set `"regions"` to `["bom1"]` for Mumbai or `["sin1"]` for Singapore.

```zsh
ALLOW_REMOTE_DB_CHANGES=yes npm run db:push   # a new, empty Neon database only
npm run db:seed
npm run build
npm run start      # test at http://localhost:3000 against Neon
```

### 2. GitHub
Push the code to a **private** repository (for example `autocluster-erp-demo`). Check `git status` first: no `.env` file except `.env.example` may appear.

### 3. Vercel
1. At https://vercel.com click **Add New > Project** and import the repository. Leave the framework (Next.js) and build settings as they are.
2. Under **Environment Variables**, add `DATABASE_URL`, `DATABASE_URL_UNPOOLED`, `DEMO_PASSWORD`, `AUTH_SECRET` and `BLOB_READ_WRITE_TOKEN`, copying the values from `.env.local`.
3. Click **Deploy**.
4. Check **Settings > General > Node.js Version** is **22.x**, and **Settings > Functions > Function Region** matches the Neon region.

Every push to the `main` branch updates the live site automatically. Changing an environment variable needs a **Redeploy** (Deployments > ... > Redeploy).

**Test versions (Preview):**
- Other branches (e.g. `module3`) build as Preview versions.
- They use a separate Neon branch called `preview`, a copy of the live database, so they never touch live data.
- Vercel's **Preview** environment has its own `DATABASE_URL`, `DATABASE_URL_UNPOOLED` and `AUTH_SECRET`. `DEMO_PASSWORD` and `BLOB_READ_WRITE_TOKEN` are the same values as live.
- Preview versions are also behind Vercel's own login.

### Switching back to the local database
```zsh
cp .env.local .env.local.neon      # keep the Neon settings
cp .env.local.localdb .env.local   # use the local database again
```

### Notes
- The app uses the `pg` driver with a small pool kept on `globalThis`, reused across requests, so it works with Neon's pooled connection from Vercel functions and supports the transaction that creates quotation numbers. SSL is used for every non-local database.
- All database and PDF code runs on the Node.js runtime. The PDF fonts are bundled in `lib/pdf/fonts.generated.ts`, not read from disk.
- Neon's free plan pauses the database when idle, so the first page after a quiet spell can take a second or two longer.

### Database updates: switch to migration files before real use
For the demo, table changes are applied with `npm run db:push`, which compares the code with the database and applies the difference straight away.

**Safety lock:** `db:push`, and any `drizzle-kit` command that changes a database (`push`, `migrate`, `drop`, `up`), refuses to run unless the database is on this computer. To change a Neon database on purpose, type `ALLOW_REMOTE_DB_CHANGES=yes` in front of that one command. Putting it in an `.env` file doesn't count. Prefer checked, additive SQL for the live and Preview databases.

**Known quirk:** on Neon, every `db:push` shows the primary keys of the link tables as changed, and drops and re-adds them with the same name and columns. These are `customer_services`, `customer_departments`, `lead_departments`, `lead_services`, `lead_tags`, `inv_item_departments`, `inv_service_materials` and `inv_supplier_items`.
- No data is affected; the key is put back within the same update.
- The cause is in drizzle-kit 0.31.11: it reads the key's columns without a fixed order, and Neon returns them in a different order from the code. A local database doesn't show this.

**If this goes into real use**, switch from `db:push` to migration files:
1. Run `npx drizzle-kit generate` to write each change as an SQL file in `drizzle/`.
2. Check the SQL file and commit it to Git.
3. Apply it with `npx drizzle-kit migrate`.

Each change is then reviewed before it reaches the live database, can be repeated exactly on another copy, and isn't affected by the key quirk above.

---

### Inventory notes

- **Reorder list is not a purchase-order system yet.** "Send to supplier" sends a ready-written list (WhatsApp, email, PDF or Excel) and marks the items "Ordered on <date>" so nobody orders twice. There are no PO numbers, approvals or part deliveries; the mark clears when stock of the item is received from that supplier, or by hand.
- **Stock counts:** more than one count can be open, as long as they don't share any items. Completing a count makes one Stock adjusted record ("Stock count dd/mm/yyyy"); lines not counted don't change.

### Upgrading Better Auth (sign-in library)

Better Auth lists optional support packages for other frameworks (e.g. SvelteKit), and one of them needs a newer `vite` than our test tools use. We don't use them, and normal installs are fine because `package-lock.json` already pins the right versions. Only when you **install or upgrade Better Auth itself** does npm stop with an `ERESOLVE` conflict. For that one command, add the flag:

```zsh
npm install better-auth@<version> --save-exact --legacy-peer-deps
```

Then commit the updated `package.json` and `package-lock.json`. No project-wide npm setting is needed.

## Where things are

| Path | What it does |
|---|---|
| `lib/pricing.ts` | **Single source of truth** for rates, member discount, quantities, GST, round off, amount in words and quotation numbers. Tested in `lib/pricing.test.ts`. |
| `lib/quote-calc.ts` | Turns the services added in the builder into priced lines and totals. Runs live in the browser and again on the server when saving. |
| `db/schema.ts` | Database tables (section 8 of the brief). |
| `db/quote-writer.ts` | Saves quotations: recalculates every amount, stores the customer and rate snapshot, takes the next number inside a transaction. |
| `scripts/demo-data.ts`, `scripts/demo-orders.ts`, `scripts/seed.ts`, `scripts/reset.ts` | Demo data (incl. the Orders & Billing board and sample PDFs), safe seed, and reset. |
| `lib/tickets.ts` | Board rules: steps, moving one step at a time, splitting a quotation into tickets, due chips, amount left, follow-up due. Tested in `lib/tickets.test.ts`. |
| `db/ticket-writer.ts`, `db/po-writer.ts`, `db/invoice-writer.ts`, `db/payment-writer.ts` | Opening/cancelling/moving tickets, POs, tax invoices, payments, notes and reminders. Each runs in one transaction with row locks. Tested in `tests/*.db.test.ts`. |
| `lib/tally/` | Billing details as an Excel file (`/api/billing-export`). No longer shown in the app: ACDRI keeps Tally separate, and invoicing will be built in the ERP. |
| `app/api/files/` | Upload ticket for Blob (signed-in only, PDF/JPG/PNG up to 10 MB) and the file viewer `/api/files/[id]` (signed-in only; the storage link is never shown). |
| `app/(app)/orders`, `components/orders` | The board, cards, ticket details panel and the step forms. |
| `app/(app)/crm`, `components/crm` | CRM: board, list, enquiry panel and page, enquiry form, activities, stage editor, import. |
| `db/lead-writer.ts`, `db/activity-writer.ts`, `db/stage-writer.ts`, `db/lead-links.ts` | Enquiries (numbers, moves with the Won/Lost rules, history, duplicate check), activities, stage rules, and links to customers and quotations. Tested in `tests/*.db.test.ts`. |
| `lib/crm/` | Pure CRM rules: stage rules, filters and sorting, activity colours (India time), contact checks, Excel import checks. Tested in `lib/crm/*.test.ts`. |
| `lib/crm/permissions.ts` | `canManagePipeline()`: who may edit stages and CRM lists (everyone signed in, for the demo). |
| `scripts/demo-crm.ts`, `scripts/crm-seed.ts` | CRM demo data, and `npm run crm:seed`. |
| `hooks/use-auto-refresh.ts`, `lib/actions/live.ts` | Boards update without reloading: a tiny "changed since?" check every 30 s, only while the tab is visible, stopping after 15 idle minutes. |
| `app/(app)/inventory`, `components/inventory` | Inventory: overview, items, stock in & out, stock count, reorder list, suppliers, insights, import, labels. |
| `db/stock-writer.ts` | **The only place stock changes**: receive, use, adjust, reverse, complete a count. Locks the rows, keeps average cost, batches and running balances. Tested in `tests/stock.db.test.ts`. |
| `db/inv-master-writer.ts`, `db/count-writer.ts`, `db/reorder-writer.ts`, `db/inv-import-writer.ts`, `db/inv-verify.ts` | Items, suppliers and materials lists; stock counts; "Ordered on" marks; Excel import; and the stock check behind `npm run inv:verify`. |
| `lib/inventory/` | Pure Inventory rules: quantities and rates, average cost, runs out in, reorder, batches, suggestions, price change, slow-moving, import checks. Tested in `lib/inventory/*.test.ts`. |
| `lib/inventory-data.ts`, `lib/inventory-insights.ts` | Read-only Inventory queries for the pages and Insights. |
| `scripts/demo-inventory.ts` | Inventory demo data (6 months of history, played through in memory first, then saved through the real writers). |
| `proxy.ts`, `lib/auth.ts`, `app/login` | Demo password sign-in. |
| `lib/actions/` | Server actions (each one checks sign-in). |
| `app/(app)/customers`, `components/customers` | Customers list, 3-step wizard, detail page. |
| `app/(app)/quotations`, `components/quotations` | Quotation builder, list, detail page, PDF (`app/(app)/quotations/[id]/pdf`). |
| `app/(app)/rate-card`, `app/(app)/settings` | Rate Card and Settings pages. |
| `assets/fonts`, `lib/pdf/` | PDF fonts (source files, bundled into `fonts.generated.ts`) and the PDF layout. |

### How money is handled
All money is calculated in whole **paise** (₹1 = 100 paise) with `decimal.js` for quantity x rate, so there is no floating-point rounding. The database stores money as `numeric(14,2)`.

### How tickets are numbered and valued
- **Numbering:** tickets are numbered like `DMC/TK/2026-27/0001`, with the prefix set in Settings, using the same safe counter as quotations.
- **Value:** each ticket carries its share of the quotation, including list amount, member discount, taxable value and GST. The last ticket also takes any GST rounding paise and the round off. So the tickets of a quotation always add up exactly to its grand total.
- **Locking:** once a quotation has tickets it is locked. To change it, use **Duplicate as revised quotation**.

### How quotation numbers work
Format `DMC/QT/2026-27/0001`. The financial year runs April to March. A counter row per financial year is incremented inside the same transaction that saves the quotation, so two people saving at once never get the same number, and numbers are never reused. (Tested with 10 saves at the same moment.)

---

## Assumptions (please confirm)

From the brief:

1. Department codes: RPT = Rapid Prototyping, PPF = Prototype Production Facility, ENV = Environmental Testing, RPL = Rubber & Polymer Lab.
2. "Company category" (OEM / Tier 1 / Tier 2 / MSME) is on the customer form because the rate depends on it.
3. The member discount also applies to non-MSME members (on the OEM rate). The published rate card only mentions MSME members, so this is a switch in Settings (on by default).
4. GST is 18% (not stated on the rate card). Editable in Settings.
5. Xenon and QUV: one run holds up to 3 samples, charged per hour per run (8 hours, 5 samples = 2 runs = 16 hours).
6. TAN is optional.

Decisions made while building:

7. **Quotation table layout**: each line shows the list rate and list amount; the member discount is taken off once in the totals block ("Less: MCCIA member discount"). This way the subtotal always equals the sum of the lines. The builder screen also shows each line's discounted rate, e.g. "₹40 → ₹36 per cc".
8. **Editing an old quotation keeps its saved rates.** Only lines you change by hand, or a change of customer, use today's rate card.
9. **Changing a rate** on the Rate Card sets its "Effective from" date to today. It affects new quotations only.
10. **Quotation number in the preview** is a preview only. The real number is given when the quotation is saved (if someone else saves first, you get the next one).
11. **Print** saves the quotation first, then opens the print view, so a printed quotation always has its real number.
12. **Customers not registered under GST** are taxed by the state chosen on their form (CGST + SGST if Maharashtra, otherwise IGST).
13. **Deleting a customer** hides them (soft delete) and keeps their quotations. Undo is available for 5 seconds.
14. **Duplicate** copies the customer, services and the original rates into a new draft with a new number and today's date.
15. **Logo upload** is a placeholder for the demo.
16. Organisation address, GSTIN, phone and email in the demo data are placeholders. Update them in Settings.

CRM (Module 4), confirmed during the build:

17. **Quick add** asks for title, company, contact, one "Mobile or email" box, a source (required, no default) and an optional value.
18. **Stage changes**: Lost always needs a reason (from the board, the stage bar, the form or a bulk change). Won offers "Make [Company] a customer now?". Folding a column is saved for everyone.
19. **Deleting a stage** moves its enquiries to an open stage first. If it was the stage new quotations move enquiries to, that setting follows them (or becomes "Don't move").
20. **Expected value** follows the quotation amount before GST when a quotation is created, edited or revised from the enquiry. "Won this month" uses the accepted quotation amount before GST, otherwise the expected value. Both home cards say "(before GST)".
21. **Today's activities** on the home page lists overdue activities too (red, first).
22. **Import**: up to 900 KB and 500 rows per file. Source, stage, assigned to and tags must match existing names; nothing is created. Good rows are saved together (all or none).
23. **Auto-refresh**: every 30 seconds, only while the tab is visible; stops after 15 minutes without activity; checks straight away on return.

Inventory (Module 5), confirmed during the build:

24. **Phone bar**: Home, CRM, Orders, Stock and More (Customers, Quotations, Rate Card, Settings).
25. **Locks**: an item's unit and batch tracking can't be changed while it has stock. Adjusting needs a note. A delivery that has partly been used can't be reversed.
26. **Opening stock** (Adjust > Add) needs a rate, and a batch and expiry for batch items. Added stock for an item with no average cost always asks for a rate.
27. **Materials not recorded** is shown only for services that have a materials list. A service with no list and nothing recorded shows "No materials list" (and is left out of the Insights ranking, with a note).
28. **Paid column** shows the last 30 days (India time), with a switch to show all.
29. **Stock count**: the count screen doesn't show the expected quantity; only the review does. Several counts can be open if they share no items. Lines not counted don't change (confirmed before completing). Extra stock is valued at the average cost.
30. **Reorder list**: suggested quantity = reorder quantity rounded up to whole packs (or enough for twice the reorder level). Last rate = the supplier's, else the item's last purchase rate, else its average cost. Sending asks "Mark these N items as ordered?" first.
31. **Delivery late**: the lead time has passed since "Ordered on" and nothing arrived from that supplier. Items without a lead time use the default from Settings (14 days).
32. **Import items**: only new items. The same item can be on several rows, one per batch; later rows only add opening stock (their other details must match or be left empty).
33. **Insights**: the price impact on services is worked out at the MSME rate. Kept after materials uses jobs opened in the period. "Money tied up" and "Running out soon" show stock as it is now.

---

## Done checklist (section 11)

| Check | Result |
|---|---|
| MSME member, Maharashtra, SLA imported 50 cc x 4 | ₹8,496 (CGST ₹648 + SGST ₹648) ✅ |
| OEM non-member, Karnataka, 5-axis 6 hours | ₹14,160 (IGST ₹2,160) ✅ |
| Tier 1 member, Maharashtra, UTM 5 samples | ₹11,151 (CGST ₹850.50 + SGST ₹850.50) ✅ |
| MSME non-member, Maharashtra, Xenon 8 h, 5 samples | ₹1,510.40 → ₹1,510 ✅ |
| "Add new customer" opens the form immediately | ✅ |
| Membership ID appears only for "Yes" and is required then | ✅ |
| GST number fills State and PAN | ✅ |
| Friendly messages for wrong GST / PAN / TAN / phone / email | ✅ |
| Step 3 shows each service at that customer's price | ✅ |
| Choosing a customer in the builder fills their details | ✅ |
| Quantity inputs change with how the service is charged | ✅ |
| Totals update live; CGST + SGST in Maharashtra, IGST elsewhere | ✅ |
| Unique numbers in the `DMC/QT/2026-27/0001` format | ✅ |
| One-click A4 PDF | ✅ |
| Editing a rate or a customer does not change saved quotations | ✅ |
| Works on a phone screen | ✅ (tables become cards; bottom navigation) |
| No technical words in the screens | ✅ |
