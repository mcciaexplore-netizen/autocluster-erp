/**
 * GET /api/public/events/{slug}/page: the page staff wrote for one event, for the main website's event page.
 *   { "slug": "…", "title": "…", "html": "<p>…</p>", "updatedAt": "2026-12-17T08:30:00.000Z" }
 * `html` is cleaned: no scripts, no event handlers, only safe links and inline styles, so the website may put it straight
 * into its own page (inside a container; it carries its own inline styling, no classes or style blocks).
 * 404 when the event is not switched on for the website or has no page yet. No sign-in; read only. Same CORS and cache
 * rules as the rest of the events feed (lib/events/feed.ts).
 */
import { publicEventPage } from "@/lib/event-pages-data";
import { feedErrorHeaders, feedHeaders, FEED_CORS } from "@/lib/events/feed";

export async function GET(_request: Request, ctx: RouteContext<"/api/public/events/[slug]/page">) {
  const { slug } = await ctx.params;
  try {
    const p = await publicEventPage(slug);
    if (!p || !p.html) return Response.json({ error: "There is no page for this event." }, { status: 404, headers: feedErrorHeaders });
    return Response.json({ slug: p.event.slug, title: p.event.title, html: p.html, updatedAt: p.updatedAt?.toISOString() ?? null }, { headers: feedHeaders() });
  } catch (e) {
    console.error("events feed", e);
    return Response.json({ error: "The page could not be read right now." }, { status: 500, headers: feedErrorHeaders });
  }
}

export function OPTIONS() {
  return new Response(null, { status: 204, headers: FEED_CORS });
}
