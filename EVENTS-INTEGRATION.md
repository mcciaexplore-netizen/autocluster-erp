# Events: register in the ERP, shown on the main website

Status: built and tested on localhost only (branch `feature/payment-advice-integration`, **not committed, not pushed**). Nothing has been
changed on `main` or on any live site.

## What it does

Staff register an event once, under **Events** in the ERP menu. While **Website** is switched on for it (it is on by default), the event is
shown on the main website's Events page by itself, within about a minute. Nothing is typed twice. Changing, cancelling, hiding or deleting an event in the ERP
changes the website the same way.

| Where | Address | Who |
|---|---|---|
| Events (staff screen: list, register, change, cancel, hide, delete) | `/events` | people who may see events; editing needs `events.edit` |
| Public Events page (ready to show) | `/website/events` | anyone, no sign-in |
| Events feed (JSON, for the website's own page) | `/api/public/events` | anyone, no sign-in, read only |
| One event | `/api/public/events/{slug}` | anyone, no sign-in |

An event has: name, type, short description, details, start and end date, start and end time, venue, address, registration link (gives the card a
"Register" button), poster link, **Show on the website** and a status (scheduled or cancelled). A cancelled event stays on the page, marked **Cancelled**
(it has no Register button); delete it to take it off completely.

## How the main website gets the events

The main website is a separate application (its code is not in this repository), and its `/events` page is today a static "pending" page, so someone
with the website's code has to connect it. Two ways, pick one:

1. **Link or embed the ready page.** Point the website's Events menu item at `https://<erp address>/website/events`, or show it inside the page with an
   `<iframe>`. No website code needed. (The page uses the ERP's look; it asks for no sign-in and shows only the events switched on for the website.)
2. **Build the page from the feed** so it has the website's own design. The feed is JSON and open to any website (CORS `*`):

   ```
   GET https://<erp address>/api/public/events                 upcoming events, soonest first (events going on today included)
   GET https://<erp address>/api/public/events?when=past       past events, latest first
   GET https://<erp address>/api/public/events?when=all
   GET https://<erp address>/api/public/events?category=Exhibition&limit=12
   GET https://<erp address>/api/public/events/{slug}          one event (404 when it is not on the website)
   ```

   Answer:

   ```json
   { "today": "2027-01-10", "count": 1, "events": [ {
       "id": "…", "slug": "design-expo-2027-2027-01-12",
       "title": "Design Expo 2027", "category": "Exhibition",
       "summary": "Three days of design and engineering.", "description": "…",
       "startDate": "2027-01-12", "endDate": "2027-01-14", "startTime": "10:00", "endTime": "17:00",
       "venue": "Exhibition Centre", "address": "H-Block, Chinchwad",
       "posterUrl": "https://…", "registrationUrl": "https://…",
       "price": 4000,                    // whole rupees: null = no fee shown, 0 = Free
       "status": "scheduled",            // or "cancelled"
       "timing": "upcoming",             // "upcoming" | "today" (going on now) | "past", worked out for India's today
       "dateLabel": "12–14 Jan 2027", "timeLabel": "10:00 am – 5:00 pm", "placeLabel": "Exhibition Centre, H-Block, Chinchwad",
       // what an event card shows (the same wording as the ERP's own Events page):
       "priceLabel": "₹4000",          // "Free", "₹4000" or "" (no fee shown)
       "cardDate": "12–14 Jan", "cardTime": "10:00 AM to 5:00 PM", "cardPlace": "Exhibition Centre"
   } ] }
   ```

   Dates are calendar days (YYYY-MM-DD) and times are "HH:MM", all India time. `dateLabel`, `timeLabel` and `placeLabel` are ready to print, and so are the card fields (`priceLabel`, `cardDate`, `cardTime`, `cardPlace`) if the website draws cards like the ERP's own public page (`/website/events`: poster, title, program tag = `category`, date, time, place, fee).
   `posterUrl` is always a full address: either a link staff typed, or a picture they uploaded in the ERP, which is served at `/api/public/events/{slug}/poster`.
   Answers may be kept for a minute by a CDN (`Cache-Control: public, s-maxage=60, stale-while-revalidate=300`), so keep the website's own cache at a
   minute too, or a new event shows later than it needs to.

   Example for the website's Next.js `/events` page (a server component; use the real ERP address in an environment variable):

   ```tsx
   export default async function EventsPage() {
     const res = await fetch(`${process.env.ERP_URL}/api/public/events`, { next: { revalidate: 60 } });
     const { events } = await res.json();
     return (
       <ul>
         {events.map((e: any) => (
           <li key={e.id}>
             <h2>{e.title}{e.status === "cancelled" ? " (cancelled)" : ""}</h2>
             <p>{e.dateLabel} {e.timeLabel && `· ${e.timeLabel}`} {e.placeLabel && `· ${e.placeLabel}`}</p>
             {e.summary && <p>{e.summary}</p>}
             {e.registrationUrl && e.status === "scheduled" && <a href={e.registrationUrl}>Register</a>}
           </li>
         ))}
       </ul>
     );
   }
   ```

   Plain JavaScript in any page: `fetch("https://<erp address>/api/public/events").then(r => r.json()).then(d => …)`.

**What is public:** only events with **Website** switched on. The feed never carries who registered an event, when it was changed, or hidden events (a
hidden event answers 404 even by its address). Nothing can be written through the feed.

## Who may do what

New permissions (Settings > Roles shows them under "Events"): `events.view` ("See the events") and `events.edit` ("Register, change, cancel and delete
events, and choose which show on the website").

| Role | Events |
|---|---|
| Admin, Manager | see and register |
| Sales, Accounts, Planner, Operator, Store, Viewer | see only |

A new database gets this from the code. **A database that already exists needs a one-time grant**, because existing roles are never changed
automatically: run `drizzle/events/0002_events_permissions.sql` (adds only; safe to run twice). A role someone renamed or created is not touched: tick Events
for it in Settings > Roles.

## Database

One new table, `events` (nothing else is changed): `drizzle/events/0001_events.sql` (safe to run twice) and `db/schema.ts`. Both SQL files were applied to the
local test database only. `slug` (the website address of an event) is made from the name and first day, is unique, and never changes when the name does.

## Files

New: `db/event-writer.ts`, `lib/events-data.ts`, `lib/actions/events.ts`, `lib/events/rules.ts` (+ test), `lib/events/feed.ts`, `lib/validation/events.ts`,
`app/(app)/events/` (list, register, change), `app/website/events/page.tsx`, `app/api/public/events/` (feed), `components/events/`, `tests/events.db.test.ts`,
`drizzle/events/`, this file.
Changed (small): `db/schema.ts` (the table), `lib/auth/permissions.ts` (2 permissions, default roles), `components/layout/nav.ts` (menu entry),
`proxy.ts` (the public page and feed need no sign-in), `lib/areas.ts`, `lib/activity.ts`, `lib/activity-data.ts` (an "Events" area in the Activity log),
`tests/permission-matrix.db.test.ts`, `scripts/demo-data.ts` (3 sample events, dated from today, one of them not for the website), `scripts/check-pages.ts` (opens the change-event page).

## Tests

`lib/events/rules.test.ts` (12) and `tests/events.db.test.ts` (10, including: a registered event is in the feed straight away; a hidden one never is, whatever the
feed is asked; upcoming, today, past and cancelled; unique addresses even when two are saved at once; every other role is refused; the feed answers any website).
The permission matrix test lists the new actions and routes. (Its "every route is listed" check currently fails, but only for Approval System and Payment Desk routes that are not in its list; none of the unlisted routes is an Events route.)

## Not included (ask if you want any of these)

- **Poster upload** is done (Register / Change event: "Poster picture"): the picture is made small in the browser and kept in the database (table `event_posters`, about 100 KB each), because the ERP's own file storage is private (served only after sign-in). A poster web address can still be typed instead.
- **Visitor registration.** "Register" opens the link staff entered (a form on the website, Google Form, etc.). The ERP does not collect attendees.
- **Venue bookings as events.** Hall bookings (the Venues module, on another branch) are not shown on the Events page; only events registered here are.
- **Connecting the website itself.** See "How the main website gets the events": it needs the website's code.
