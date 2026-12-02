# Build Prompt: Move the AutoCluster website's back office into the ERP

The AutoCluster website (repo **Auto-Cluster**, `github.com/mcciaexplore-netizen/Auto-Cluster`) has public forms for **enquiries** (`/contact`) and **hall / event booking** (`/hall-booking/book`), plus a staff console at `/staff/*`. Today:
- The staff console and forms share a **JSON-file store** (`src/server/store.ts`, `.data/db/*.json`). That isn't safe for real data: files can be lost on restart or redeploy, and two server copies can overwrite each other.
- Payload CMS + Postgres is defined but not wired.
- Server modules: enquiries, bookings, pencil-bookings, halls, slots, openings, routing, companies, gst, ids, uploads, audit (append-only), roles (with `departmentScope()`).
- Outside services: Razorpay (payment + webhook), a GST lookup provider, SMTP email (`lib/email.ts`), and a cron job for hold and pencil-booking expiry.
- 7 roles, 13 permissions, with one hard rule: **nobody may both approve a booking and record its payment.**

**Decision: staff will work only in the ERP.**
- The website keeps its public pages, forms and booking calendar, but **every record lives in the ERP**.
- The website talks to the ERP through a small, secured API.
- The website's `/staff` console, staff sign-in and JSON store are retired.

Rules:
- I'm on a **Mac (zsh)**. Give commands in that form.
- **Two repos:**
  - ERP repo: branch `website-backoffice`.
  - Auto-Cluster website repo: branch `erp-connect`.
  - **First read the website repo fully** (`src/server/*`, `src/payload/collections/*`, `/staff` pages, forms, API routes, `lib/email.ts`, cron, Razorpay code) and **mirror its real data fields, statuses and rules**. Where this prompt and the website code differ, follow the code and tell me.
- Same ERP stack, design, plain-language UX, server-side permission checks, Activity log, money rules, auto-refresh rules, `test:pages`, and ERPOne branding.
- **The ERP demo stays as it is** (demo mode, resets). Connect only the **website's test copy** to it. The live website connects later, to a real ERP copy with demo mode off. Note this in the README; don't build that copy now.
- Commit and push after every phase. Run lint, tests, a local production build and `test:pages` before every push. Never print secrets. When a step needs me, stop, give me plain numbered steps, and wait for "done".

---

## 1. Order of work

**Part A, now (the two main modules):**
1. **Website enquiries → ERP CRM**
2. **Hall & event bookings → a new ERP "Venues" module**, replacing the Venue Booking Coming soon page, with payments

**Part B, after Part A works end to end:**

3. **Job openings** (`/careers`)
4. **Training programmes and certificates**, replacing the Training Programmes Coming soon page

Then retire the website's `/staff` console.

---

## 2. Website ↔ ERP connection (build first)

### 2.1 ERP public API (`/api/public/v1/...`)
- Only the website server may call it.
- **Auth on every request:** a website API key in a header, plus an HMAC signature of body and timestamp, using a secret shared via env vars.
- **Rejected:** requests older than 5 minutes, and replays.
- **Validation:** validate everything again on the ERP side (zod).
- **Rate limits:** per IP (the website passes the visitor IP through) and per key.
- **Request keys:** every create call carries an idempotency key, so double-submitting a form never creates two records.
- **Endpoints** (adjust to match the website's real fields):
  - `POST /enquiries`
  - `GET /halls` (list, details, pricing for display)
  - `GET /halls/{slug}/availability?from=&to=` (free, pencilled, booked, blocked, by slot)
  - `POST /hall-bookings` (pencil booking or booking request)
  - `GET /hall-bookings/{ref}` (status for the visitor's confirmation page)
  - `POST /hall-bookings/{ref}/payment-order` (creates a Razorpay order when payment is due)
  - `GET /gst/{gstin}` (GST lookup, moved to the ERP so staff use it too)
  - `POST /uploads/sign` (signed upload to ERP Blob for form attachments)
  - Part B: `GET /openings`, plus training and certificate endpoints matching the website
- **Razorpay webhook:** `POST /api/webhooks/razorpay`, verified with Razorpay's signature, and safe to receive twice.

### 2.2 Website changes (Auto-Cluster repo, branch `erp-connect`)
- Add `src/server/erp-client.ts`: signed calls to the ERP API, with timeouts, one retry for safe reads, and friendly errors.
- **Keep the existing server module function names**, but make them call the ERP instead of `store.ts`. That way forms and pages barely change.
- **Availability calendar:** reads from the ERP, cached for about 30 seconds.
- **If the ERP can't be reached:** forms show "We couldn't send this right now. Please try again or call us." Never lose a submission silently.
- **Retire the staff side:**
  - Remove the `/staff/*` pages, staff sign-in, `store.ts` writes and the JSON data folder.
  - `/staff` redirects to the ERP sign-in page.
  - Keep Payload content work separate. The website "editor" role isn't part of this.
- **Env vars:** `ERP_API_URL`, `ERP_API_KEY_ID`, `ERP_API_SECRET`.
- **Hosting:** the site will most likely move to **Hostinger**. Its API routes need a Node.js server, so note in the website README that the Hostinger plan must run Node.js apps (a Node.js-capable plan or a VPS), not plain static hosting.

### 2.3 One-time import
`npm run website:import` in the ERP:
- reads the website's JSON files (path given as an argument);
- imports enquiries, bookings, pencil bookings, companies and openings;
- matches companies to ERP customers by GSTIN;
- is safe to run twice;
- shows a plain summary.

---

## 3. Part A1: Website enquiries → CRM

- **New enquiries:** website enquiries become **CRM enquiries**, with:
  - source "Website"
  - the form type or topic saved
  - visitor name, company, mobile, email and message
  - attachments
  - company details auto-filled from GSTIN when given
- **Routing map** (Settings > CRM > Website routing, replacing `routing.ts`):
  - Each enquiry type / topic → a **department** and a default assignee.
  - Permissions: `crm.routing.view` and `crm.routing.edit`.
  - Mirror the website's current map.
- **HOD access:** HODs see and work only their department's enquiries, using the ERP's existing department limits.
- **Status changes** use the CRM stages. Map the website's statuses onto them, and list the mapping in the README.
- **Emails to the visitor:**
  - an acknowledgement ("We received your enquiry, reference ACDRI/EN/...");
  - the stage changes the website emails today.

  Templates are editable in Settings.
- **Home card:** "New website enquiries today".
- **History:** "Created via website" in the Activity log.

---

## 4. Part A2: Venues (hall & event bookings)

Replace the **Venue Booking** Coming soon page with a real **Venues** module (sidebar item "Venues", lucide `Building2`).
- Reuse the Planning booking engine and components: clash rules, tentative holds with expiry, blocked time, and the Department board / timeline layouts.

### 4.1 Venue setup (Venues > Halls; permission `venues.availability`)
- For each hall (mirror `halls.ts`), using the same **slug** as the website:
  - name, capacity, layouts, amenities, photos (for the website)
  - **slots** (mirror `slots.ts`, e.g. morning / afternoon / full day / hourly)
  - **rate per slot**, GST rate, security deposit
  - active / inactive
- **Per-date controls** on the hall calendar:
  - **Block** (with reason)
  - **Hold** (staff hold for internal use)
  - **Price override** for a date or slot (e.g. a weekend rate)

### 4.2 Booking types and statuses (mirror the website; this is the expected shape)
- **Pencil booking:** a free temporary hold, which expires after the hold time unless confirmed.
- **Booking request:** waits for approval.
- **Statuses:**
  - Pencil (held until ...)
  - Requested
  - Approved, awaiting payment
  - Advance paid / Paid
  - Confirmed
  - Completed
  - Declined (reason)
  - Cancelled (refund as per policy)
  - Expired (hold lapsed)
- **Clash rules:** a slot can't be double-booked. Pencil and requested bookings show on the calendar as tentative. Use the Planning engine's locking, so two visitors can't take the same slot at once.

### 4.3 Booking rules: all editable in Settings > Venues (nothing hard-coded)
- Pencil hold duration (hours or days), and "remind before expiry" (e.g. 24 h).
- **When payment is taken:**
  - at booking, or
  - after approval (with a payment link)
- Advance % and when the balance is due (X days before the event).
- Security deposit and when it's refunded.
- **Cancellation and refund slabs**, e.g. more than 30 days before: 90%; 15-30 days: 50%; under 15 days: 0%. Editable rows.
- GST rate, booking terms text (shown on the website and the PDF), and the booking number prefix.
- Razorpay keys go in env vars, not Settings, with **test mode by default**. Settings shows "Online payments: test mode / live".

### 4.4 Back-office screens
- **Venues calendar:** month and week per hall, plus an all-halls view. Colours for pencil, requested, awaiting payment, confirmed, blocked and staff hold. Click an empty slot to make a phone or walk-in booking.
- **Bookings board:** columns by status, with search and filters (hall, date, status, customer), and a list view with Excel download.
- **Booking detail (side panel):**
  - customer (linked to ERP Customers, matched by GSTIN or mobile), event name, date, slots, layout, guests, needs, attachments
  - price breakdown (slot rates, overrides, GST, deposit)
  - payments, emails sent, history
  - **Actions:**
    - Approve / Decline (`venues.bookings.approve`)
    - Record payment (`venues.payments.record`)
    - Send payment link
    - Extend hold
    - Cancel (refund calculated by policy, editable with a reason)
    - Mark completed
    - Refund deposit
- **PDFs:** booking confirmation with terms, and payment receipt. Tax invoices stay with Tally sync, which is still Coming soon.

### 4.5 Payments
- **Online (Razorpay):**
  - The ERP creates the order. The website opens Razorpay checkout.
  - **The webhook records the payment automatically**, as user "Online payment (Razorpay)".
  - Verified signature, safe to receive twice, amount and currency checked against the order.
- **Offline:** Accounts records bank transfer, UPI, cheque or cash with a reference (`venues.payments.record`).
- **Refunds:** recorded against the payment, with an approval note. Razorpay refunds through its API when the original payment was online, otherwise recorded as offline.
- **The approval / payment split (hard rule):**
  - **No role may hold both** `venues.bookings.approve` and `venues.payments.record`. The Roles page refuses to save it, with a plain message.
  - **No person may approve and record a payment on the same booking**, even across several roles. The server refuses, with a plain message.
  - Admin gets every permission **except** `venues.payments.record`, as on the website.

### 4.6 Emails (editable templates in Settings > Venues)
- booking received
- pencil hold expiring soon
- hold expired
- approved, with payment link
- payment received
- booking confirmed
- declined
- cancelled with refund amount
- event reminder (X days before)

Send them from the ERP over SMTP (env vars). Mirror what `lib/email.ts` sends today. Every email is logged on the booking.

### 4.7 Nightly and frequent jobs (Vercel Cron, secret-protected like the clean-up job)
- **Every 15 minutes:**
  - expire lapsed pencil holds and unpaid approvals (per Settings);
  - send "expiring soon" reminders.
- **Daily:** event reminders, and balance-due reminders.

### 4.8 Home, Insights, Coming soon
- **Home cards:** holds expiring today, awaiting approval, payments pending, events this week.
- **Venues Insights:** occupancy % by hall and month, revenue by hall, pencil → confirmed rate, cancellations.
- Remove "Venue Booking" from Coming soon. Remove "Training Programmes" from Coming soon after Part B.

---

## 5. Roles (website roles → ERP)

For now the same people and departments; I'll update them later. Add or extend these default roles, keeping the existing ERP roles:

| Website role | ERP role | Key permissions |
|---|---|---|
| super-admin | Admin | everything **except** `venues.payments.record` |
| marketing | Marketing | CRM all departments, routing map view, openings manage |
| HOD | HOD | CRM own department, change enquiry stages |
| venue-manager | Venue manager | `venues.availability`, `venues.bookings.approve` |
| training-coordinator | Training coordinator | training manage, certificates issue, CRM view |
| accounts | Accounts (existing, extended) | `venues.payments.record`, Activity log view |
| editor | (not created) | website content only, not ERP |

Add demo users for the new roles, available in "Try it as".

---

## 6. Part B: Openings, Training, Certificates (after Part A is live on the test website)

- **Openings** (`openings.manage`): add, edit, publish and retire job openings in the ERP. The website `/careers` reads published ones from `GET /openings`. Mirror the website's fields, and its applications flow if any.
- **Training programmes:**
  - Replace the Coming soon page and mirror the website's training data and flows: courses, batches, dates, fees, seats, registrations, payments (same Razorpay and approval-split rules), attendance.
  - Website registrations go through the API.
- **Certificates** (`certificates.issue`): issue certificates to participants, generate the PDF with a verification code / QR, and provide `GET /certificates/verify/{code}` if the website has verification.
- Same module pattern: Settings for rules, Home cards, history, Excel export.

---

## 7. Demo data (ERP demo stays a demo)

- **Halls:** Exhibition Centre, Auditorium, Training & Seminar Hall, with slots and sample rates labelled "sample".
- **Bookings this month and next, in every status:**
  - one pencil booking expiring today
  - one awaiting approval
  - one approved and waiting for payment
  - one paid online (test)
  - one confirmed
  - one cancelled with a refund
- **8 website enquiries** across departments and stages.
- **Demo users** for the new roles.
- Keep every existing demo story working.

---

## 8. Build phases (commit and push after each)

1. Read the website repo and write `WEBSITE-BACKOFFICE-MAP.md`: every route, module, field, status, role, email and cron job, with where each goes in the ERP. **Stop and show me** before building.
2. ERP public API, request signing, rate limits, request keys, the GST lookup move, signed uploads, and `website:import`.
3. Website enquiries → CRM, routing map, HOD scope, visitor emails.
4. Venues setup (halls, slots, rates, block / hold / override), Venues calendar and Settings > Venues.
5. Bookings: pencil and request, approval, bookings board, detail, cancellation slabs, PDFs, emails, cron.
6. Payments: Razorpay test mode (order, checkout, webhook), offline payments, refunds, the approval / payment split.
7. **Website `erp-connect`:** the ERP client, forms and calendar switched to the ERP, `/staff` retired. Deploy the website's **test copy** pointing at the ERP demo (give me the steps for its env vars, the Razorpay test keys and SMTP).
8. Home cards, Venues Insights, demo data, tests, then end-to-end checks.
9. **Part B:** openings, training, certificates. Same checks.

---

## 9. Done checklist

Tests (Vitest):
- [ ] Unsigned, wrongly signed, expired or replayed API calls are refused. The same request key twice creates one record.
- [ ] Two bookings for the same hall slot at the same moment: only one succeeds.
- [ ] A pencil hold expires at the set time (India time) and frees the slot. "Expiring soon" is sent once.
- [ ] Cancellation refunds follow the slab table for each slab boundary.
- [ ] Razorpay webhook: a valid signature records the payment once, even when received twice. A wrong amount, wrong signature or unknown order is refused.
- [ ] No role can hold both approve and record-payment. No person can approve and record payment on the same booking, even across roles. Admin can't record venue payments.
- [ ] An HOD sees only their department's website enquiries. The routing map sends each type to the right department.
- [ ] `website:import` is safe to run twice.

End-to-end, website test copy ↔ ERP demo:
- [ ] Submit `/contact` on the website → it appears in the ERP CRM within seconds, in the right department, and the visitor gets the acknowledgement email.
- [ ] Make a pencil booking on the website → it shows on the ERP Venues calendar and the website calendar as pencilled. Let it expire (shortened hold in test) → freed on both.
- [ ] Request a booking → Venue manager approves → payment link email → Razorpay test payment → payment recorded automatically → Confirmed → the website calendar shows it booked → confirmation PDF.
- [ ] As Accounts, try to approve: refused. As Venue manager, try to record payment: refused.
- [ ] Block a date in the ERP → the website calendar shows it unavailable.
- [ ] The website's `/staff` redirects to the ERP sign-in, and no JSON data files remain in use.
- [ ] No sideways scrolling on phones, and no technical words in the UI.

---

## 10. Final summary for me

In plain words, tell me:
1. What's now in the ERP and where.
2. What changed on the website.
3. The steps to connect the live website later (real ERP copy, Hostinger, live Razorpay keys, SMTP).
4. Anything from the website code that didn't fit this plan, and the assumptions to confirm.
