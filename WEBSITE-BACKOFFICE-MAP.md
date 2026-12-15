# Website back office → ERP: map

Phase 1 of `ERPONE-WEBSITE-BACKOFFICE-PROMPT.md`. What the Auto-Cluster website does today, and where each part goes in the ERP. The decisions were confirmed on 2 Dec 2026 (section 11).

**Which website code this maps:** branch `feature/responsive-and-badge-cleanup` (latest commit d3c6ca5, 2 Dec 2026). It is 11 commits ahead of `main` and holds the current booking code: pencil bookings, the visitor's "manage booking" page, the 15-minute cron and the booking tests. `main` still has the older pay-in-full-only flow. `erp-connect` will branch from the feature branch.

---

## 1. How the website works today

- **Storage:** JSON files, one per collection, in `.data/db/` (`src/server/store.ts`). On Vercel they are written to `/tmp`, which is wiped on every cold start and isn't shared between server copies, so records on the deployed site don't last. Payload CMS + Postgres is defined in `src/payload/` but not connected.
- **Staff console:** `/staff/*`, with its own password sign-in (scrypt hashing and a signed cookie that lasts 30 days). Sign-in is limited to 5 tries per email and 20 per IP in 15 minutes. Staff accounts are created with `npm run seed:admin`; there is no page for managing users.
- **Outside services:**
  - **Razorpay:** orders, checkout, webhook and refunds, with keys in env vars.
  - **GST lookup:** a GSP adapter, not configured, so it answers "not configured".
  - **Email:** Resend's HTTP API, not SMTP. Without `RESEND_API_KEY` it only logs.
  - **SMS:** a stub that only logs.
- **Cron jobs** (`vercel.json`): only `/api/cron/pencil-expiry` is scheduled, every 15 minutes. `/api/cron/enquiry-nudges` and `/api/cron/hall-booking-holds` exist but aren't scheduled.

---

## 2. Routes

### Public pages

| Website route | What it does | After the move |
|---|---|---|
| `/contact` (also `?machine=`, `?category=`) | `EnquiryForm`: one form with fields that change by service | Same form; posts to the ERP |
| `/careers` | Lists active openings, plus `EnquiryForm` locked to "careers" (résumé required) | Part B. Until then it stays on the website |
| `/hall-booking`, `/hall-booking/[slug]`, `/hall-booking/rate-card` | Venue pages and rate card (content in `src/content/`) | Unchanged |
| `/hall-booking/book` (`?venue=`, `?expo=`) | `HallBookingForm`: dates, then pay later, pay a part or pay in full, then Razorpay | Same form; reads availability and creates bookings in the ERP |
| `/hall-booking/manage/[referenceCode]` | The visitor's booking page: status, "Pay balance", released or expired notes | Same page; reads from the ERP (see decision D6) |
| `/events` | Static "pending" page with expo types | Unchanged |

### Public API routes (website server)

| Route | Today | After the move |
|---|---|---|
| `POST /api/enquiry` | Honeypot check, a 2.5-second timing check, 5 per IP every 10 min, zod; saves and emails | Checks stay on the website, then `POST /api/public/v1/enquiries` |
| `POST /api/upload` | One file, up to 25 MB (pdf, dwg, dxf, step, stp, iges, igs, zip, png, jpg, jpeg, doc, docx); returns a token | `POST /uploads/sign` sends the file to ERP Blob |
| `GET /api/files/[token]` | Downloads an attachment | Retired; staff open attachments in the ERP |
| `GET /api/gst/[gstin]` | Own cache first, then provider; 20 per IP every 10 min | `GET /gst/{gstin}` (checks ERP customers, then the cache, then the provider) |
| `GET /api/hall-booking/availability?hall&month` | A month of days: available, blocked, held or booked | `GET /halls/{slug}/availability?from&to` |
| `GET /api/hall-booking/pencil-availability` | Checks a date range: available, pencilled or booked, plus the clashing days (set-up, event or dismantling day) | Same endpoint |
| `POST /api/hall-booking/order` | Older single-date, pay-in-full order | Folded into `POST /hall-bookings` |
| `POST /api/hall-booking/pencil-order` | Pay later, pay a part or pay in full; holds dates; Razorpay order | `POST /hall-bookings` |
| `POST /api/hall-booking/pencil-balance` | Razorpay order for the balance | `POST /hall-bookings/{ref}/payment-order` |
| `POST /api/hall-booking/verify`, `/pencil-verify` | Checks the checkout signature, then confirms | `POST /hall-bookings/{ref}/verify` (the fast path; the webhook is the authority) |
| `POST /api/hall-booking/webhook` | Razorpay `payment.captured` / `payment.failed` | Moves to the ERP: `POST /api/webhooks/razorpay` |
| `GET /api/cron/*` | See section 1 | ERP cron jobs (section 7) |

### Staff console (all retired; `/staff` redirects to ERP sign-in)

| Route | Permission | Where it goes in the ERP |
|---|---|---|
| `/staff/login` | – | ERP sign-in (already exists) |
| `/staff/enquiries`, `/staff/enquiries/[id]` | `enquiries:view`, `enquiries:update-status` | CRM > Enquiries (source "Website") |
| `/staff/settings/routing` | `routing-map:edit` (also needed just to *view* it, which is a website bug: Marketing can't open the page) | Settings > CRM > Website routing |
| `/staff/halls`, `/staff/halls/[slug]` | `halls:manage-availability` | Venues > Halls and the Venues calendar |
| `/staff/halls/bookings` | `halls:manage-availability` (read-only list with status filter; no actions) | Venues > Bookings |
| `/staff/openings` | `openings:manage` | Part B: Openings |
| `/staff/audit-log` | `audit-log:view` | Settings > Activity log (already exists) |

---

## 3. Enquiries → CRM (Part A1)

### Fields

| Website field | ERP enquiry |
|---|---|
| `referenceCode` (random, e.g. `AC-2026-7K9QXM`) | Enquiry number from the ERP counter; the old code is kept on imported records (D5) |
| `serviceId` (11 services, see below) | New: "Website topic"; it also decides the department and assignee through the routing map |
| `kind` (manufacturing, testing, careers or general) | Part of the website details |
| `name`, `company`, `email`, `phone` | Contact name, company name, email, mobile |
| `companyAddress`, `gstin`, `companyType` (MSME, MCCIA, OEM) | Company details. GSTIN is matched to ERP customers; the company type maps to category / MCCIA member |
| `subject`, `message` | Enquiry title (subject, or "{service} enquiry from {company}") and notes |
| Manufacturing: part name, material, quantity, tolerance, delivery date, process, approx. size, special requirement, CMM report, CAD format | **New:** "Website details" on the enquiry, shown as a list with the website's labels |
| Testing: sample description, batch ID, standard or test, sample count, NABL scope, returnable, pre-conditioning (and its parameters), witness (and the body), conformity statement | The same "Website details" |
| `cadFileToken`, `resumeFileToken` | Attachments (ERP Blob) |
| `consentAt` | Saved ("Consent given" with the time) |
| `source` (referring page) | Saved ("Came from" page) |
| `status` | CRM stage (below) |
| `routedTo`, `needsRoutingReview` | Department and assignee from the routing map, plus a "Check routing" flag |
| `followUpDueAt`, `followUpSentAt` | The 48-hour reminder (section 7) |

### Website services → ERP departments

The website's own grouping (testing, prototyping, ev, venue, training, careers, tenders, general) is coarser than the ERP's departments (RPT, PPF, ENV, RPL, MET). Its routing map is service → inbox; the ERP's will be service → department + default assignee + notify email.

| Service id | ERP department | Today's inbox (env seed) |
|---|---|---|
| `prototype-production` | PPF | ppf@ |
| `rapid-prototyping` | RPT | rpt@ |
| `environmental-testing` | ENV | env@ |
| `rubber-polymer-testing` | RPL | polymer@ |
| `metrology-cmm` | MET | customersupport@ (no own inbox) |
| `ev-battery-testing` | none in the ERP (D4) | ev@ |
| `venue-hire` | none; the form sends visitors to hall booking | admin2@ |
| `training` | none (Part B) | skill@ |
| `careers` | none (Part B) | customersupport@ |
| `tenders`, `general` | none, so all departments | customersupport@ |
| `design-centre` (added 15 Dec 2026: the Design Centre's own form, kind `design`) | none; default person by role Marketing (change it in Settings > Website) | the website's EMAIL_TO_DESIGN |

### Statuses → CRM stages

| Website status | ERP stage |
|---|---|
| new | New |
| assigned | New, with an assignee set |
| contacted | Contacted |
| quoted | Negotiation |
| won | Won |
| lost | Lost |
| spam | Lost, with a new lost reason "Spam" |

### Emails

- **Today, to the visitor:** only the acknowledgement ("We have received your enquiry — {ref}"). The website sends nothing on status changes. The ERP keeps the acknowledgement and makes it editable in Settings. Stage-change emails aren't in the website code; I'd make them optional templates, off by default (D3).
- **Today, to the team:** a new-enquiry notice to the routed inbox, and the 48-hour "no update" reminder while still new. The ERP sends both to the routing map's notify email and the assignee.

---

## 4. Hall bookings → Venues (Part A2)

### Halls

Three halls are bookable: `exhibition-centre`, `auditorium` and `training-seminar-hall`. The meeting rooms and open space have rates in `rates.ts`, and a comment in `halls.ts` says they are bookable. They aren't in `venues.ts`, though, so they are never created. Should the ERP add them (D12)? Photos, layouts and descriptions stay in the website's content files. The ERP holds what booking needs.

| Field | Meaning |
|---|---|
| `slug`, `name`, `capacity`, `active` | Same in the ERP |
| `hallType`: `exhibition` or `standard` | Exhibition blocks **and charges** one set-up day before and after the event |
| `pricingMode`: `day` or `hourly` | – |
| `setupDayPrice`, `eventDayPrice` | Exhibition Centre: ₹2,20,000 set-up day and ₹5,00,000 event day (the "Hall A + B" row; Hall A or B alone isn't bookable) |
| `basePricePerDay` | Standard day-priced halls |
| `hourlyTiers` | Auditorium: 4 h ₹10,000, 8 h ₹18,000. Training hall: 2, 4 and 8 h at ₹2,600, ₹4,700 and ₹8,600. Start times between 08:00 and 20:00 |

**Calendar:** one row per hall per date. A date is available, blocked, held (15-minute payment window), pencilled or booked, and can have a price override. It's whole days only: an hourly booking still takes the whole date, so there's one booking per hall per date.

### Booking

| Website field | ERP booking |
|---|---|
| `referenceCode` (random `HB-2026-XXXXXX`) | Booking number from Settings, plus a private link code (D6) |
| `eventStartDate`, `eventEndDate`, `blockedStartDate`, `blockedEndDate` | The same four dates |
| `startTime`, `endTime`, `tierLabel` | Hourly halls only |
| `dailySchedule` | The organiser's own note; not used for pricing |
| `company{name, gstin, address, state, pincode}`, `contact{name, email, phone}` | Linked to ERP Customers by GSTIN, then by mobile; else the details are kept on the booking |
| `event{name, description}`, `expoType` (12 expo types) | Same |
| `subtotal`, `gstAmount` (18%), `totalAmount`, `amountPaid` | In paise in the ERP |
| `bookingType`: `pencil` or `confirmed`; `paymentChoice`: later, part or full | Same |
| `payments[] {purpose: deposit, balance or full; amount; Razorpay order and payment ids; paidAt}` | Payments table (online and offline) |
| `pencilExpiresAt`, `holdExpiresAt`, `releasedByBookingId`, `pendingPaymentAmount` | Same |

### Statuses (the website's real ones)

| Website status | Meaning | ERP label |
|---|---|---|
| pending-payment | In Razorpay checkout, dates held for 15 minutes | "Paying now (held until …)" |
| pencil | Tentative hold: pay later or deposit paid | "Pencil (held until …)" |
| confirmed | Fully paid; dates booked | "Confirmed" |
| released | Taken over by someone else's full payment; refunded automatically | "Released (taken by …)" |
| expired | Pencil deadline passed; refunded automatically | "Expired" |
| cancelled | Exists as a status; no code sets it yet | "Cancelled" |
| failed | Payment failed, or the dates were gone by then (refunded) | "Payment failed" |

Your prompt also lists *Requested, Approved – awaiting payment, Advance paid, Completed* and *Declined*. The website has none of these (D1).

### Rules in the website code (all in `src/content/booking-policy.ts` and `rates.ts`)

**Pencil booking (Exhibition Centre only):**
- **Pay later:** held for **48 hours**.
- **Pay part now:** a deposit of at least **50%** (at most the total minus ₹1). The balance is due **7 days** before the first blocked day, or the booking expires and the deposit is refunded.
- **Takeover:** someone paying in full for pencilled dates takes them over. The pencil is released and refunded automatically. A payment that arrives after the dates are gone is refunded instead of double-booking.

**Other halls:** pay in full only.

**General:**
- GST is 18%, rounded to the rupee.
- Any date in the blocked range in the past is refused.

None of these are editable today. In the ERP they go into Settings > Venues.

### Emails and SMS (`src/lib/email.ts`, `sms.ts`)

| Email | To | ERP template |
|---|---|---|
| Booking confirmed | Visitor; a copy to the venue inbox (admin2@) | "Booking confirmed" |
| Pencil confirmation (pay later or deposit received) | Visitor | "Pencil held" |
| Pencil released (taken by a full payment) | Visitor | "Pencil released" |
| Pencil expired | Visitor (the function is named "expiring" but is sent *after* expiry) | "Hold expired", plus a new "expiring soon" (prompt) |
| Balance reminder | Visitor; written but never scheduled | "Balance due", daily (prompt) |

SMS: each pencil event also "sends" an SMS, but no SMS provider is connected. The ERP will skip SMS until a provider is chosen (D7).

---

## 5. Roles and permissions

| Website role | Its grants | ERP role |
|---|---|---|
| super-admin | Everything except `payments:record` | Admin (gets everything except `venues.payments.record`) |
| marketing | Enquiries (all departments), update status, routing view, openings | Marketing (new) |
| hod | Enquiries (own department), update status | HOD (new); departments from the ERP's department access |
| venue-manager | Enquiries view, `bookings:approve`, halls availability | Venue manager (new) |
| training-coordinator | Enquiries view, training, certificates | Training coordinator (new; training parts in Part B) |
| accounts | `payments:record`, audit log | Accounts (existing) plus `venues.payments.record` |
| editor | Nothing | Not created |

| Website action | ERP permission |
|---|---|
| `enquiries:view` / `view-all-departments` | CRM view, with the existing department limits |
| `enquiries:update-status` | CRM change stage |
| `routing-map:view` / `:edit` | `crm.routing.view` / `crm.routing.edit` |
| `staff:manage` | Users (already exists) |
| `audit-log:view` | Activity log (already exists) |
| `bookings:approve` | `venues.bookings.approve` |
| `payments:record` | `venues.payments.record` |
| `halls:manage-availability` | `venues.availability` |
| `openings:manage`, `training:manage`, `certificates:issue` | Part B |

**The approval and payment split** is checked when the website code loads: no role may hold both. The ERP adds: the Roles page refuses to save that combination, and no person may both approve and record a payment on the same booking.

**The website never uses `bookings:approve`** (D1).

---

## 6. Activity log (website audit actions → ERP)

| Website action | ERP |
|---|---|
| `enquiry.created` | "Created via website" |
| `enquiry.status-changed` | The existing stage-change entry |
| `routing-map.updated` | Settings change |
| `staff.login`, `login-failed` | ERP sign-in log (already exists) |
| `staff.created`, `role-changed` | ERP users (already exists) |
| `booking.status-changed` (also used for block, re-open and price changes) | Venues: separate entries for block, unblock, price change and status change |
| `booking.pencil-created`, `pencil-released`, `pencil-expired`, `payment-confirmed` | Venue booking entries (actor "Website" or "Online payment (Razorpay)") |
| `payment.recorded` | Venue payment |
| `job-opening.*`, `certificate.*` | Part B |

---

## 7. Scheduled jobs

| Website | Today | ERP |
|---|---|---|
| `pencil-expiry` (every 15 min) | Releases unpaid 15-minute checkout holds; expires pencils and refunds them | Every 15 min: the same, plus "expiring soon" (prompt) |
| `hall-booking-holds` | Not scheduled (covered by `pencil-expiry`) | Folded into the 15-minute job |
| `enquiry-nudges` | **Not scheduled**: the 48-hour reminder never runs on the deployed site | Daily, or every 15 min |
| Balance reminder | Written, never scheduled | Daily |
| – | – | Daily: event reminders (prompt) |

---

## 8. One-time import (`npm run website:import <folder>`)

It reads `enquiries.json`, `bookings.json`, `slots.json`, `companies.json`, `job-openings.json`, `routing-map.json`, `halls.json` and `uploads.json` (with `.data/uploads/` files), keyed by the old ids so it's safe to run twice.

The deployed website keeps its data in `/tmp`, so there may be **nothing lasting to import** from it. Do you have a copy of the data folder from anywhere that matters (D8)? The Google Form CSV importer (`scripts/import-google-form.mjs`) is a separate older path. I can add a CSV mode if you want those past enquiries.

---

## 9. Where your prompt and the website code differ

1. **No approval step.** The prompt has booking request → approval → payment link. The website is self-service: pay later (48 h), pay part now (≥50% deposit) or pay in full, with automatic takeover and refunds. `bookings:approve` is reserved but never used.
2. **Pencil booking is Exhibition Centre only.** Other halls are pay-in-full only.
3. **Exhibition bookings add a charged set-up day** before and after the event.
4. **Whole-day calendar, not morning/afternoon slots.** Hourly halls price by duration (2, 4 or 8 h) but still take the whole date.
5. **Email uses Resend, not SMTP.**
6. **Stage-change emails to visitors don't exist** on the website; only the acknowledgement does.
7. **Random references, not sequential.** The booking reference doubles as the key to the visitor's manage page.
8. **No refund slabs, security deposit or event reminders** in the website code. Refunds are only automatic (release, expiry, late payment).
9. **Routing is service → inbox**, not department + assignee, and Marketing can't open the routing page.
10. **Only the 15-minute pencil cron is scheduled.** The 48-hour reminder never runs.
11. **Website data isn't lasting** on the deployed site (`/tmp`).
12. **Training and certificates don't exist on the website.** Training enquiries just reach the coordinator, and careers applications are enquiries with a résumé. Part B builds them new rather than moving them.
13. **Booking code is on a branch, not main** (see the top).

---

## 10. Decisions to confirm before building

**D1. Booking flow.** I'd mirror the website exactly: the self-service pencil, deposit and full-payment flow, with its takeover and automatic refunds. I'd also add the prompt's "booking request → approval → payment link" as a **second mode**: Settings > Venues "When payment is taken: at booking (as the website does today) / after approval", default *at booking*. Staff phone and walk-in bookings, offline payments, cancellation with refund slabs, the security deposit, "Completed" and "Declined" come from the prompt. The approve and record-payment split applies wherever there is an approval.

**D2. Calendar.** Keep whole days (one booking per hall per date) as the website does, with time ranges stored so part-day slots can come later. No morning/afternoon slots for now.

**D3. Visitor emails on stage changes.** The acknowledgement only, as today, with stage-change templates available but off by default.

**D4. Departments outside the ERP's five.** EV & battery, venue, training, careers, tenders and general enquiries go to a department of "none (all)" with an assignee and notify email from the routing map. Or should EV & battery become a sixth ERP department?

**D5. Enquiry numbers.** Website enquiries get the normal ERP number, and the acknowledgement quotes it. Imported enquiries keep their old `AC-…` code as well.

**D6. Booking references.** The booking number comes from Settings (e.g. `.../VB/2026-27/0001`). The visitor's "manage booking" link uses a separate random code, so the readable number can't be used to open someone else's booking.

**D7. Email and SMS.** The ERP sends email through **Resend**, the same provider and API key style as the website (`RESEND_API_KEY`, `EMAIL_FROM`), rather than SMTP. SMS is left out until a provider is chosen. Is SMTP required instead?

**D8. Import.** Is there a copy of the website's `.data/` folder (or the Google Form CSV) with real records worth importing? If not, the import is built and tested on sample files only.

**D9. Which ERP the test website talks to.** The live ERP demo now shows the generic "Demo Manufacturing Co." Visitors on the AutoCluster test website would then get emails from "Demo Manufacturing Co." with DMC numbers. I'd connect the website's test copy to the ERP **Preview** copy reset with `DEMO_COMPANY=acdri`, and keep the live demo generic for sales demos.

**D10. Scheduled jobs.** The prompt needs a job every 15 minutes. Vercel's free (Hobby) plan only runs cron jobs once a day. If the ERP's Vercel plan is Hobby, the 15-minute job needs Pro or a free outside pinger (e.g. cron-job.org) calling the secret-protected URL. Which plan is the ERP on?

**D11. Website branch.** Build `erp-connect` from `feature/responsive-and-badge-cleanup` (not `main`), since that's where the current booking code is.

**D12. Halls.** The ERP demo uses the prompt's three halls (Exhibition Centre, Auditorium, Training & Seminar Hall), matching what's bookable on the website. Should Meeting Room 1, Meeting Room 2 and Open Space be added? Their rates are on the rate card: meeting rooms at 2, 4 or 8 hours, open space ₹45,000 a day.

---

## 11. Decisions confirmed (2 Dec 2026)

1. **Booking flow:** copy the website's self-service flow (pay later, pay part now, pay in full; takeover and automatic refunds). "Request → approval → payment link" is a Settings > Venues option, off by default. The approve / record-payment split applies when approval mode is on.
   *Update 8 Dec 2026:* approval mode is built in full in Phase 5: an Admin approves a request (the payment link then goes out) or rejects it with a reason the visitor sees. The default stays "at booking" (approval off) until ACDRI confirms which they want.
2. **Calendar:** whole days for now.
3. **Visitor emails:** on by default: acknowledgement; payment received / booking confirmed; hold expiring (24 h before); hold expired; cancelled / refunded. The others exist but are off. Every template is editable.
4. **Departments:** add **EV – Battery & Cell Testing** as a sixth department (first named BAT; renamed to EV on 8 Dec 2026). The rest are routed by assignee in the routing map: venue → Venue manager; training → Training coordinator; careers → HR (changed 15 Dec 2026, before go-live); tenders, general → Marketing.
5. **Enquiry numbers:** the normal ERP number; imported enquiries keep their old `AC-…` reference too.
6. **Booking references:** a readable number for staff, plus a separate random code in the visitor's link.
7. **Email:** Resend, as the website. No SMS for now.
8. **Import:** no data folder. No Google Form CSV yet (the import reads one when given).
9. **Test connection:** the website's test copy talks to an ERP **Preview** copy reset with `DEMO_COMPANY=acdri`.
10. **Scheduled jobs:** the ERP is on Vercel Pro, so the 15-minute job runs on Vercel Cron. The 48-hour "no update" reminder is switched on.
11. **Website branch:** `erp-connect` is built from `feature/responsive-and-badge-cleanup`.
12. **Extra halls:** add Meeting Room 1, Meeting Room 2 and Open Space, each with a "Show on website" switch (off by default).

## 12. Phase 3 choices (website enquiries → CRM)

- **Enquiry number:** the website shows the ERP number (e.g. `ACDRI/EN/2026-27/0042`) as the visitor's reference. Enquiries made through the API have no separate website code; imported ones keep theirs.
- **Topics without a department** (venue hire, training, careers, tenders, general) are assigned to the first active person holding Venue manager, Training coordinator, HR (careers) or Marketing. If nobody holds the role yet, the topic waits for someone to pick a person in Settings > Website.
- **HOD:** sees and works their departments' enquiries **and enquiries assigned to them** (so a general enquiry handed to an HOD stays visible to them). New enquiries an HOD adds must be in one of their departments or assigned to themselves.
- **Venue manager and Training coordinator** can change enquiries (`crm.edit`) as well as see them, so they can work the venue and training enquiries routed to them. The website only let them view.
- **Viewer** can see Settings > Website (read only). Only Admin and Manager can change the routing and the emails.
- **The team gets an email** for each new website enquiry (to the topic's team inbox and the assigned person) and the 48-hour reminder, as the website did.
- **Stage emails** to the visitor are off by default (the website sent none). When switched on, Won reads "confirmed" and Lost reads "closed", so internal stage names don't reach visitors.
- **The reminder** looks only at enquiries from the last 14 days that came through the website form (not imported history), and runs in the 15-minute job.

## 13. Phase 4 choices (Venues setup)

- **Halls:** the website's bookable venues, same slugs and the signed rate card's prices: the Exhibition Centre as Hall A + B (`exhibition-centre`), Hall A (`exhibition-hall-a`) and Hall B (`exhibition-hall-b`), which share its floor (booking Hall A + B takes both; Hall A and Hall B can go to different customers on the same day), plus the Auditorium, the Training and Seminar Hall, Meeting Rooms 1 and 2 and Open Space. Pencil booking (pay later or part now) is a per-hall setting, on for every hall by default. Meeting Room 1, Meeting Room 2 and Open Space start with "Show on website" off. The website keeps photos and long descriptions; the ERP keeps what booking needs (capacity, size, layouts, amenities, prices, GST, security deposit, pencil booking).
- **One row per hall per date** (`venue_days`), as the website's `slots`: a date with no row is free at the usual price. The unique (hall, date) row is the lock bookings will use in Phase 5, so a date can only be taken once. Staff changes never overwrite a date a booking holds, even one taken at the same moment.
- **Date prices:** day-priced halls get one price for the date (the event-day rate for the Exhibition Centre); hourly halls get a price per duration. Only durations that differ from the usual price are kept.
- **Staff holds** show on the website as blocked, like the website's own blocked dates.
- **Permissions:** `venues.view` (calendar and halls: Admin, Manager, Sales, Accounts, Viewer, Marketing, Venue manager), `venues.availability` (halls and dates: Admin, Manager, Venue manager), `venues.settings` (booking rules: Admin, Manager). `venues.bookings.approve` comes with Phase 5 and `venues.payments.record` with Phase 6.
- **Settings > Venues** holds every booking rule from the website's `booking-policy.ts` and the prompt (nothing hard-coded). Payment "at booking" stays the default until ACDRI confirms.
- **All halls** are shown a week at a time (a row per hall); one hall can be shown by month or week. Whole days only (D2).

## 14. Phase 5 choices (venue bookings)

- **One status list for both flows.** Paying now, Pencil, Requested, Approved (awaiting payment), Advance paid, Confirmed, Completed, and the closed ones (Declined, Cancelled, Expired, Released, Payment failed). The website's pencil, deposit and full-payment flow keeps its rules: pencils only on halls with pencil booking on, 48-hour hold, deposit at least 50%, balance due 7 days before, full payment takes over another visitor's pencil.
- **The date lock** is the Phase 4 one-row-per-hall-per-date table plus a per-hall lock while a booking is made, so two bookings can never get the same date (tested with four at once).
- **Website API (signed):** `GET /booking-rules`, `GET /halls/{slug}/range`, `POST /hall-bookings`, `GET /hall-bookings/{code}`, `GET /hall-bookings/{code}/confirmation` (the confirmation PDF, once paid: an advance or in full), `POST /hall-bookings/{code}/payment-order`, `POST /hall-bookings/{code}/verify`, and `POST /hall-bookings/{code}/simulate-payment` (demo copies only: the "test payment" button). Money in paise. The visitor reaches a booking only by its code.
- **Staff bookings** are held as a pencil until a date staff pick (end of that day); there is no "pay later" timer for them beyond that.
- **Booking numbers** use the Settings > Venues prefix and the financial year, e.g. ACDRI/VB/2026-27/0001.
- **Emails** to the visitor are editable in Settings > Venues > Emails. On by default (2 Dec decision): received, payment received, confirmed, expiring, expired, released, cancelled. "Send payment link" always sends.
- **Not yet:** a downloadable confirmation PDF for the visitor on the website (staff can download and email it); changing a booking's dates (cancel and re-book for now).

## 15. Phase 6 choices (venue payments)

- **Razorpay webhook** at `/api/webhooks/razorpay` (events payment.captured, order.paid, payment.failed), checked by the webhook secret. It and the checkout's signed answer record a payment once, whichever arrives first. The amount and currency must match the order. Orders that aren't ours are acknowledged and ignored.
- **Refunds:** online payments are refunded through Razorpay by the 15-minute job (each refund claimed first, so it's sent once). If Razorpay refuses, the refund waits for Accounts to pay it back by hand and record the reference. Offline payments are always refunded by hand.
- **Approval and payment apart:** no role may hold both "Approve or decline venue bookings" and "Record venue payments" (the roles page refuses it); nobody records a payment on a booking they decided, or decides one they recorded a payment on.
- **Without Razorpay keys:** a demo copy uses a simulated Razorpay (the website shows a "test payment" button); a real copy has online payments off and visitors pay later or call.

## 16. Phase 7 choices (website `erp-connect`)

- **The website keeps its own page addresses and form code**; only its server routes changed, each now a signed call to the ERP (`src/server/erp-client.ts`). Its signing file must behave exactly like `lib/public-api/signing.ts`; a website test checks a signature made by the ERP.
- **Removed from the website:** the old staff console (`/staff` now redirects to the ERP sign-in), its local stores, the Razorpay webhook and order routes, the cron jobs and `vercel.json`, the staff seeding and Google Form import scripts. The ERP does all of that now.
- **Statuses** the website shows: pending payment, pencil, requested, approved, advance paid, confirmed, completed, declined, cancelled, expired, released, payment did not complete.
- **Paying later:** the manage page's pay button pays what is due; an approved booking may pay any amount from the smallest advance up.
- **Attachments** go from the visitor's browser straight to the ERP's private storage with a 15-minute upload ticket (25 MB); the website server never handles the file.
- **Test copy:** when the ERP runs without Razorpay keys (demo), the website asks "Pretend to pay?" and the ERP checks the pretend payment exactly like a real one. Real Razorpay checkout is untested until test keys are added.
- **Not built:** the GST lookup answers "not set up" until the ERP has a GST key.

## 17. Phase 8 choices (home cards, insights, demo)

- **Home page Venues cards** (anyone with `venues.view`): holds and payment windows ending today, requests waiting for approval, bookings with money still to collect (pencils, approved, advance paid), events in the next 7 days. Each opens the board already filtered.
- **Venues > Insights:** days booked per hall out of the days chosen, money received (online and recorded) and refunded per month, bookings made by source and how they ended, pencil holds paid. Same date picker as the other Insights pages.
- **Demo data:** 8 enquiries as the website form sends them (one per kind), through the real receiving code, routed to their departments, over the last 10 days.
- **Demo fix:** on Wednesdays the auditorium's blocked day and its weekend-rate day fell on the same Saturday, which stopped the demo loading; the weekend rate now moves a week later then.

## 18. Phase 9 choices (job openings only; training and certificates wait for ACDRI's new requirements)

- **Same fields as the website** (title, qualification, experience, summary, number of posts) plus a state: draft, published (on /careers) or retired (kept, off the website). Nothing is deleted, as on the website.
- **Who:** `openings.manage` for Admin, Manager and Marketing (the website gave it to Marketing). Under **Settings > Job openings**.
- **Applications** stay as they were: the careers form with a résumé becomes a "Careers" enquiry in the CRM. There is no separate applications list; the page links to them.
- **Website:** `/careers` reads `GET /openings`; if the ERP can't be reached the page shows no list but the application form still works. The website's last local store (and its staff roles and audit files) is gone.
- **Demo:** five published, one draft, one retired.
- **Preview:** `db/manual/2026-12-website-phase9-openings.sql` applied (table and permission); no openings added there yet.
- **Importing the website's old `job-openings.json`** (`npm run website:import`): active ones come in published, inactive ones retired; one with the same title already in the ERP is skipped, so running it twice adds nothing.

## 19. Before the website test copy

- **Booking confirmation for visitors:** once a booking is paid (an advance or in full), the website's booking page and its "booked" screen show **Download booking confirmation (PDF)**. The website fetches it from the ERP (`GET /hall-bookings/{code}/confirmation`), so visitors get exactly the PDF staff download from the booking panel (`lib/venues/booking-pdf.tsx`, shared by both).
- **Changing booking dates:** the old website never let visitors change their dates (its manage page showed the booking and a pay button only), so nothing was restored. Left for later.
- **Old website bookings and halls:** the old website kept them in files on the server, and on Vercel those lived in temporary storage that is wiped, so there is no real data to bring over. The importer still only counts them. Halls were set up in the ERP in Phase 4.

## 20. Screenshot review fixes

- **Website booking page:** the calendar and form show at once (no scroll-in animation there; the calendar starts open). If the ERP can't be reached when the page loads, a clear message with the phone number replaces the form; if free dates can't be loaded later, the form says so.
- **Bookings board:** slightly narrower columns, a soft fade and a scroll button on each side that has more columns; on each card the booking number has its own line under the company name (names show at most 2 lines).
- **Part-paid holds:** cards show the share paid and what is due, and the hold in words, e.g. "50% paid (₹11,44,600), ₹11,44,600 due" and "Pencil until 29 Jan 2027". This is on purpose: a visitor may pay part now and keep the pencil hold until it ends.
- **Booking drawer:** "Cancel booking" moved to its own box at the bottom, away from Confirmation and Receipt.
- **Home:** Venues comes first for people whose work is the halls (can see Venues but not orders, planning or quotations, e.g. the Venue manager). Rows of 2 or 3 cards fill the width.
- **Bookings search:** placeholder "Search bookings".

## 21. Today's activities: mine or everyone's

- **Default for everyone:** the home page's "Today's activities" and the Enquiries card's "Activities due today" and "overdue" numbers count only tasks assigned to the person.
- **Switch:** people who may change the pipeline stages (Admin and Manager; any custom role given that permission) see a small "Mine / Everyone" switch above the list. "Everyone" is the earlier rule: every open task on the enquiries they may see. The numbers follow the same choice.
- **Kept per person** in `app_users.today_view` (MINE by default). Preview: `db/manual/2026-12-today-view.sql` applied (all users start on Mine).
- **Website (erp-connect):** required `*` and "(optional …)" hints sit on the label line; an unreachable ERP is one quiet server log line, never a browser error.
