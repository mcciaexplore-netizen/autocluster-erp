# Events: the page editor (write the event's website page inside the ERP)

Status: built and tested on localhost only (branch `feature/payment-advice-integration`, **not committed, not pushed**). Nothing has been changed
on `main` or on any live site. It adds to the Events module described in `EVENTS-INTEGRATION.md`; the event form now also carries the editor (see below); the list, rules and feed were not changed.

## What it does

Each event can now have a **page**: the text, pictures and layout a visitor reads on the website's event page (the part the Django site calls
"Program Details", which its back office edits with Summernote and stores as HTML). Staff write it in the ERP instead of in the website's back office.

The editor is part of the event form itself: **Events → Register event** (and **Change event** on an existing event) has a **Website page** section under "On the website".
Write the page there and press **Register event** / **Save event**: the event and its page are saved together. (If the event saves but the page does not, the form stays open and says
so, and saving again does not register the event twice. After a successful registration the form is cleared.) The template button uses what is typed in the form above, so the date, venue
and time do not have to be typed twice.

Beside the first sections of the form, a card shows **how the event will look on the website's Events page** (poster, title, program tag, date, time, place, fee) and changes as you type.
The **Fee** (Not shown / Free / Paid + amount) and the **Poster picture** (chosen from the computer, made small in the browser) belong to that card; the program tag is the event's **Type**.
The public page `/website/events` draws the same cards (month tabs, Venue and Program tags filters); one-time database step for existing databases: `drizzle/events/0004_event_cards.sql`.

The separate screen is still there too: **Page** on an event's row (`/events/{id}/content`) opens the same editor on its own, full width. Two tabs:

| Tab | What it is |
|---|---|
| **Visual editor** | Write the page like in a word processor: headings, bold, italic, underline, strike, superscript, font, size, text and highlight colour, alignment, lists, links, pictures, tables, divider lines, clear formatting, full screen. Pasting from Word keeps the formatting that is allowed and drops the rest. |
| **HTML code** | Type or paste HTML, with a live preview beside it. Anything that is not allowed (see below) is left out, and a notice says what. |

**Start from a template** fills the page from the event's own data (name, dates, time, venue). The first one, "Program page", has the layout of a program announcement
(organisation, "Present", programme line, green title, bold date, blue venue, highlighted time, dashed dividers, "Program is best suited for", "Program
background"). Two more: announcement and agenda.

Saving needs `events.edit`; opening the page needs `events.view`. Each save is written to the activity log ("Edited the page of event …").

## Where visitors and the website's team read it

| Address | What |
|---|---|
| `/website/events/{slug}` | Ready-made public page for one event (the event's details, then its page). Only for events switched on for the website. |
| `GET /api/public/events/{slug}/page` | `{ slug, title, html, updatedAt }`, for the main website to put into its own event page. 404 when the event is not on the website or has no page yet. No sign-in, read only, CORS `*`, cached about a minute, like the rest of the feed. |

`html` is already cleaned, carries its own inline styling (no classes, no `<style>`), and is safe to drop into a container on the website.
The existing events list feed is unchanged and does not carry the page.

## What is kept and what is left out

Staff HTML ends up on a public site, so everything passes an allow-list cleaner (`lib/events/page-html.ts`) when it is typed, when it is saved
and when it is read; the pages are only ever shown inside sandboxed frames that cannot run scripts.

Kept: text, headings, paragraphs, line breaks, bold/italic/underline/strike, superscript/subscript, lists, tables, links (`http`, `https`, `mailto`,
`tel`), pictures, divider lines, `font`, and inline `style="…"` for colour, size, alignment, spacing, borders and similar.

Left out: scripts, event attributes (`onclick`…), `iframe`/video/embed, forms, `svg`, `<style>` blocks, `class`/`id`, `javascript:` links, CSS with
`url()`, `position`, and so on. Pictures: by link, or a file up to 300 KB embedded in the page (there is no image storage in the ERP yet).

## One-time database step

The new table is `event_pages` (one row per event, removed with the event). A new database gets it from the schema. An existing database needs
`drizzle/events/0003_event_pages.sql` run once (safe to run twice). It has been applied to the local database only.

## Files

New: `lib/events/page-html.ts` (cleaner, with `page-html.test.ts`), `page-document.ts`, `page-templates.ts`, `when-label.ts`; `db/event-page-writer.ts`;
`lib/event-pages-data.ts`; `lib/actions/event-pages.ts`; `components/events/{page-editor,visual-editor,page-frame,event-detail-view}.tsx`;
`app/(app)/events/[id]/content/page.tsx`; `app/website/events/[slug]/page.tsx`; `app/api/public/events/[slug]/page/route.ts`;
`drizzle/events/0003_event_pages.sql`; `tests/event-pages.db.test.ts`.

Existing files touched (additions only): `db/schema.ts` (the `eventPages` table), `components/events/events-list.tsx` (a **Page** button on each row),
`tests/permission-matrix.db.test.ts` (lists the new action and route). No new npm packages.

## Not included

Video embeds; uploading pictures to shared storage; importing `.docx` files; the website's other event fields (who it is for, organised by,
objective, SEO fields, contact persons, banners); a link from the public Events list card to the new detail page.
