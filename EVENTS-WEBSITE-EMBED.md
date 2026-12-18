# Showing the ERP's events on the Auto Cluster website (autoclusterpune.org)

The events staff register in the ERP (**Events → Register event**) can appear on the Auto Cluster website as a grid of cards, laid out like the
MCCIA website's Events page: month tabs on top, "Filter by" (Hall location) and "Program tags" (All Programs, Free, and each event Type) on the
left, and the cards on the right. Each card has the event's photo, title, program tag, date, time, place and fee. Staff see the same card, as they type,
beside the Register / Change event form.

The ERP cannot change autoclusterpune.org itself (it is a separate website). There are three ways to connect them, from least to most work.

## 1. Link to the ERP's own page (no work on the website)

`https://<the ERP>/website/events` is a complete page in the Auto Cluster website's look (white header with the logo and menu, the Enquire button,
the same footer links; the menu goes to the real pages of autoclusterpune.org). Link the website's "Events" menu item, or a button, to it. One event's
own page is `/website/events/<slug>`.

## 2. One script on the website's Events page (a few minutes)

Add this where the events should appear (for example on the Events page, in place of the single "Pune Expo 2026" entry):

```html
<div data-acdri-events></div>
<script src="https://<the ERP>/api/public/events-widget" defer></script>
```

It draws the grid with the month tabs and filters, in the colours of the website, inside its own box: the website's styles cannot change it and it cannot change
the website's. It reads the events feed from the address it was loaded from, so nothing else has to be set up. Options on the `<div>`:

| Attribute | What it does |
|---|---|
| `data-detail-base="https://autoclusterpune.org/events/"` | Cards link to the website's own page for the event (the slug is added at the end) instead of the ERP's page. |
| `data-same-tab="true"` | Cards open in the same tab (default: a new tab). |
| `data-feed="https://…/api/public/events"` | Read the feed from somewhere else. |

In a Next.js page, add the `<div>` in the component and load the script with `next/script`:
`<Script src="https://<the ERP>/api/public/events-widget" strategy="afterInteractive" />`.

## 3. Build the page from the feed (full control)

`GET https://<the ERP>/api/public/events` returns the events (upcoming by default; `?when=past` or `?when=all`, `?category=`, `?limit=`). No sign-in, read only,
open to every website (CORS), cached for a minute. Each event has what a card shows, ready to print:

`title`, `category` (the program tag), `posterUrl` (a full web address; the uploaded photo), `cardDate` ("18 Dec", "18–20 Dec"), `cardTime` ("11:00 AM to 5:00 PM"),
`cardPlace` (the hall or "Online"), `priceLabel` ("Free", "₹4000" or "" when no fee is shown), `price` (rupees; 0 = Free; null = not shown), `status`
("scheduled" or "cancelled"), `timing` ("upcoming", "today", "past"), `slug`, plus the plain dates and times. The full list is in `EVENTS-INTEGRATION.md`.

Example for a Next.js server component:

```tsx
const res = await fetch(`${process.env.ERP_URL}/api/public/events`, { next: { revalidate: 60 } });
const { events } = await res.json();
```

## What staff do

Register the event in the ERP, add the **Event photo**, a **Type** (it becomes the program tag), the **Venue** (the hall; type "Online" for an online event), the
**Fee**, and keep **Show on the website** on. The card is on the website within about a minute.
