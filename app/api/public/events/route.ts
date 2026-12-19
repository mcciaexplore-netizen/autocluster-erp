/**
 * GET /api/public/events: the events switched on for the website, as JSON, for the main website's Events page.
 *   ?when=upcoming (default) | past | all     upcoming includes events going on today
 *   ?category=Exhibition                      one type only (any capitals)
 *   ?limit=20                                 at most this many (1 to 500; default 100)
 * No sign-in; read only. Cancelled events are included with status "cancelled" so the page can mark them.
 * Answers are cached for a minute at the edge (lib/events/feed.ts), so a newly registered event shows within about a minute.
 */
import { publicEvents, parseEventWhen } from "@/lib/events-data";
import { moduleOn } from "@/lib/module-switches";
import { feedErrorHeaders, feedHeaders, FEED_CORS, parseLimit, withFullPosterUrl } from "@/lib/events/feed";

export async function GET(request: Request) {
  const sp = new URL(request.url).searchParams;
  // Settings > Modules: with Events switched off the feed answers as if it didn't exist.
  if (!(await moduleOn("events"))) return Response.json({ error: "This isn't available." }, { status: 404, headers: feedErrorHeaders });
  try {
    const { today, events } = await publicEvents({
      which: parseEventWhen(sp.get("when")),
      category: sp.get("category")?.trim().slice(0, 60) || null,
      limit: parseLimit(sp.get("limit")),
    });
    const origin = new URL(request.url).origin;
    return Response.json({ today, count: events.length, events: events.map((e) => withFullPosterUrl(e, origin)) }, { headers: feedHeaders() });
  } catch (e) {
    console.error("events feed", e);
    return Response.json({ error: "The events could not be read right now." }, { status: 500, headers: feedErrorHeaders });
  }
}

/** Browsers ask first (CORS preflight) when another site's page reads this feed with extra headers. */
export function OPTIONS() {
  return new Response(null, { status: 204, headers: FEED_CORS });
}
