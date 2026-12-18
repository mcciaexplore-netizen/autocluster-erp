# Prompt for the website developer team: connect the ERP Events module to the Auto Cluster Events page

Copy everything below the line and send it to the team that maintains https://autoclusterpune.org.

---

## Task

Connect the **ERP's Events module** to the **Events page of the Auto Cluster website** (https://autoclusterpune.org/events), so that every event staff register in the ERP appears on the website automatically, as a grid of event cards, with no developer needed for each new event.

Today the website's Events page is a plain list with one hard-coded entry ("Pune Expo 2026"). Replace that with a page driven by the ERP's events feed.

Please read this whole brief first. The ERP side is already built, deployed and tested. You only change the website. **Do not change the ERP, its database or its code.** Everything you need is a public, read-only HTTP API.

## How it works

1. Staff open the ERP, go to **Events → Register event** and fill the form: event name, **event photo**, type (program tag), dates, times, venue (hall), fee, a description, an optional page for the event, and a switch **Show on the website**.
2. The ERP publishes every event that has "Show on the website" switched on at a public address, as JSON.
3. The website reads that JSON and draws the grid. A new or changed event appears within about a minute.

Nothing is sent from the ERP to the website. The website only reads.

## ERP address

Use an environment variable, not a hard-coded address: `ERP_BASE_URL`.

- Test address, live now: `https://autocluster-erp.vercel.app`
- Production address: confirm with the ERP owner which address the website should use once the ERP is deployed on the company's own hosting, and **check that `GET <ERP_BASE_URL>/api/public/events` answers JSON there** before you go live. If it answers 404, that deployment does not have the Events module yet.
- Note: on the test address the ERP's own pages ask for a demo password. The `/api/public/*` addresses below do not; they are open by design.

## The API (all `GET`, no sign-in, no keys, read only, CORS open to every website)

```
GET  <ERP_BASE_URL>/api/public/events                      upcoming events, soonest first (events going on today included)
GET  <ERP_BASE_URL>/api/public/events?when=past            past events, latest first
GET  <ERP_BASE_URL>/api/public/events?when=all
GET  <ERP_BASE_URL>/api/public/events?category=Workshop&limit=12      (limit 1 to 500, default 100; category is not case sensitive)
GET  <ERP_BASE_URL>/api/public/events/{slug}               one event (404 if it is not on the website)
GET  <ERP_BASE_URL>/api/public/events/{slug}/page          the rich page staff wrote for the event (404 if none)
GET  <ERP_BASE_URL>/api/public/events/{slug}/poster        the uploaded photo (the feed already gives you the full address)
```

Answer of the list address:

```json
{
  "today": "2027-01-10",
  "count": 1,
  "events": [
    {
      "id": "…",
      "slug": "design-expo-2027-2027-01-12",
      "title": "Design Expo 2027",
      "category": "Exhibition",
      "summary": "Three days of design and engineering.",
      "description": "…",
      "startDate": "2027-01-12",
      "endDate": "2027-01-14",
      "startTime": "10:00",
      "endTime": "17:00",
      "venue": "Exhibition Centre",
      "address": "H-Block, Chinchwad",
      "posterUrl": "https://<erp>/api/public/events/design-expo-2027-2027-01-12/poster?v=1768…",
      "registrationUrl": "https://…",
      "price": 4000,
      "status": "scheduled",
      "timing": "upcoming",
      "dateLabel": "12–14 Jan 2027",
      "timeLabel": "10:00 am – 5:00 pm",
      "placeLabel": "Exhibition Centre, H-Block, Chinchwad",
      "priceLabel": "₹4000",
      "cardDate": "12–14 Jan",
      "cardTime": "10:00 AM to 5:00 PM",
      "cardPlace": "Exhibition Centre"
    }
  ]
}
```

Field rules:

- **Dates** are calendar days `YYYY-MM-DD` and **times** are `HH:MM`, all in India time. Do not run them through `new Date()` for display (that shifts days by time zone). Use the ready-made labels `cardDate`, `cardTime`, `dateLabel`, `timeLabel`.
- **`category`** is the program tag (can be `null`). Build the "Program tags" filter from the distinct categories in the data, not from a hard-coded list.
- **`price`**: whole rupees. `null` = no fee shown, `0` = Free, otherwise the amount. `priceLabel` is ready to print: `"Free"`, `"₹4000"`, or `""` (show nothing).
- **`posterUrl`**: always a full `https` address, or `null`. Show a neutral placeholder card image when it is `null`. Whitelist the ERP's host in the website's image settings (for Next.js `next/image`, add it to `images.remotePatterns`), or use a plain `<img>`.
- **`venue` / `cardPlace`**: the hall name, or `"Online"` for an online event. This is the "Hall location" filter.
- **`status`**: `"scheduled"` or `"cancelled"`. Cancelled events are included on purpose. Show a **Cancelled** badge and hide the Register button.
- **`timing`**: `"upcoming"`, `"today"` (going on now) or `"past"`, already worked out for India's today.
- **`registrationUrl`**: optional external registration link; show a Register button only when it exists and `status` is `"scheduled"`.
- **`summary`** is a one or two line text; **`description`** is longer plain text.
- The page for one event (`/page`) answers `{ slug, title, html, updatedAt }`. `html` is already cleaned by the ERP (no scripts, no event handlers, only safe links and inline styles). Render it inside a container on the event's detail page; it carries its own inline styling.
- Errors: `404 { "error": "…" }` when an event is not on the website or has no page; `500 { "error": "…" }` when the ERP cannot read its database.
- Caching: answers carry `Cache-Control: public, s-maxage=60, stale-while-revalidate=300`. Keep the website's own cache near one minute.

## What to build

### 1. Events listing page, `/events`

Lay the page out like the MCCIA website's Events page (mcciapune.com, Events), in the Auto Cluster look:

- **Page title** "EVENTS", in the same style as the website's other page titles.
- **Month tabs** across the top, built from the `startDate` months of the events that are loaded (for example "DEC 2026", "JAN 2027"), plus an "All" tab.
- **Left filter column** (a collapsible block under the tabs on phones):
  - "Filter by → Hall location": the distinct `cardPlace` values.
  - "Program tags": "All Programs", **"Free"** (events with `price === 0`), then each distinct `category`.
- **Upcoming / Past** switch (upcoming is the default; past reads `?when=past`).
- **Card grid, three cards across** on desktop, two on tablet, one on phone. Each card, top to bottom:
  1. the **event photo** (16:9, cropped to fill, rounded corners), with the **Cancelled** badge over it when needed,
  2. the **program tag** (`category`) as a small pill,
  3. the **title** (two lines at most),
  4. **date** (`cardDate`), **time** (`cardTime`), **place** (`cardPlace`) with small icons,
  5. the **fee** (`priceLabel`) at the bottom, in the accent colour; nothing when it is `""`.
  The whole card links to the event's detail page.
- **Empty state:** "No upcoming events right now. Please check back soon." Do not show an empty box.
- **Loading / error:** if the ERP does not answer, show the last good result if the website's cache has one; otherwise a short friendly message. **The Events page must never crash the website.**

Look and feel (taken from the website itself, so the page fits the rest of the site): font DM Sans; teal `#00567A`, indigo `#393185`, cyan `#00A0E3`, light tint `#F1F8FC`; white sticky header with the logo, the same footer. Use the website's existing header, footer and components; only the events grid and its data are new.

### 2. Event detail page, `/events/{slug}`

- Read `GET /api/public/events/{slug}`. If it answers 404, show the website's normal 404 page.
- Show the photo, title, program tag, date, time, place, fee, summary, a Register button (rules above) and a "Back to all events" link.
- Then read `GET /api/public/events/{slug}/page`. If it answers JSON, render `html` inside a container below the details; if it answers 404, show `description` as plain paragraphs instead.
- Set the page's `<title>`, meta description (from `summary`) and an `og:image` (from `posterUrl`) so a shared link shows the photo.

### 3. Optional: home page strip

If the website's home page has room, show the next three upcoming events with the same card (`?limit=3`) and a "View all events" link to `/events`.

## Two ways to build it (choose one)

**A. Native in the website (recommended, full control, best for search engines).** Fetch on the server and render the cards in the website's own components.

```tsx
// app/events/page.tsx (Next.js server component)
const base = process.env.ERP_BASE_URL;
const res = await fetch(`${base}/api/public/events`, { next: { revalidate: 60 } });
if (!res.ok) throw new Error("events feed");
const { events } = await res.json();
```

Do the month, hall and tag filtering either with query parameters on the server (shareable links) or in a small client component.

**B. Quick path, one script** (use it only after the ERP owner confirms that `<ERP_BASE_URL>/api/public/events-widget` answers with JavaScript on the address you use). The ERP serves a ready-made widget that draws the same grid (month tabs, hall filter, program tags including Free, Upcoming/Past) inside its own isolated box, so the website's styles cannot break it and it cannot break the website. Put this on the Events page:

```html
<div data-acdri-events data-detail-base="https://autoclusterpune.org/events/"></div>
<script src="<ERP_BASE_URL>/api/public/events-widget" defer></script>
```

Options on the `div`: `data-detail-base` (cards link to the website's own event pages; the slug is added at the end), `data-same-tab="true"`, `data-feed="<other feed address>"`. In Next.js load it with `next/script` (`strategy="afterInteractive"`). If the website sends a Content-Security-Policy, allow the ERP's address in `script-src`, `connect-src` and `img-src`. Option B draws in the browser, so search engines see less than with option A.

Whichever you choose, the data, the card content and the rules above are the same.

## Rules and safety

- **Read only.** Never call anything but `GET`. There is no key or secret in this integration; do not add any.
- **Do not hard-code events.** Every event on the page must come from the feed. Delete the hard-coded "Pune Expo 2026" entry once the feed works (staff can re-register it in the ERP).
- **Do not use the ERP's other addresses** (`/api/…` outside `/api/public/…`, `/events`, `/login`). They need a sign-in and are not for the website.
- Render the event page `html` only inside a container, never into the document `<head>`, and do not add scripts from it. Open external links with `rel="noopener noreferrer"`.
- Escape every other text field (title, summary, venue …) the normal way; do not insert them as HTML.
- Do not copy the events into the website's own database; read them live (with the one-minute cache) so cancelled or removed events disappear by themselves.
- Keep the ERP address in `ERP_BASE_URL` so it can change between test and production without a code change.

## Acceptance checklist (test with real events registered in the ERP)

1. Register an event in the ERP with a photo, type "Workshop", a hall, dates, times and a fee of 500 → within about 1–2 minutes a card with photo, tag, title, date, time, place and "₹500" shows on `/events`.
2. Register a second event with fee "Free" → it shows "Free" and appears under the "Free" tag filter; a third with no fee shows no price.
3. Month tabs, "Hall location" and "Program tags" filters each narrow the grid correctly; "All Programs" and "All" reset them.
4. Mark an event **Cancelled** in the ERP → the card shows the Cancelled badge and no Register button.
5. Switch **Show on the website** off → the event disappears from the page (and its detail page shows 404).
6. The Past view shows finished events, latest first.
7. Detail page: photo, details, the event's own page content, Register button, working "Back" link; shared link shows the photo preview.
8. Event with no photo → neutral placeholder, no broken image.
9. Phone (360 px wide): no sideways scrolling, filters collapse, one card per row.
10. Switch the ERP off or give a wrong `ERP_BASE_URL` → the rest of the website still works and the Events page shows the friendly message.
11. Lighthouse / accessibility: card links have clear names, images have alt text (the title), buttons are keyboard reachable.

## Deliver

- The change in the website's repository as a pull request, with the Events page, the detail page and the environment variable documented in its README.
- Screenshots of the desktop grid, the phone view and one detail page.
- The list of the places where `ERP_BASE_URL` has to be set (local, staging, production).
- A short note to the ERP owner of anything the feed was missing, so a field can be added on the ERP side; do not work around a missing field by editing the ERP.

## Questions to settle first with the ERP owner

1. Which ERP address is the production one (`ERP_BASE_URL`), and does it answer `/api/public/events` yet?
2. Do cards link to the website's own detail pages (`/events/{slug}`, recommended) or to the ERP's ready page (`<ERP_BASE_URL>/website/events/{slug}`; on the test address that page asks for the demo password)?
3. Should the home page show the next three events?
