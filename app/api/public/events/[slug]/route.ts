/** GET /api/public/events/{slug}: one event switched on for the website (404 when there is none). See ../route.ts. */
import { publicEventBySlug } from "@/lib/events-data";
import { feedErrorHeaders, feedHeaders, FEED_CORS, withFullPosterUrl } from "@/lib/events/feed";

export async function GET(request: Request, ctx: RouteContext<"/api/public/events/[slug]">) {
  const { slug } = await ctx.params;
  try {
    const event = await publicEventBySlug(slug);
    if (!event) return Response.json({ error: "There is no such event." }, { status: 404, headers: feedErrorHeaders });
    return Response.json({ event: withFullPosterUrl(event, new URL(request.url).origin) }, { headers: feedHeaders() });
  } catch (e) {
    console.error("events feed", e);
    return Response.json({ error: "The event could not be read right now." }, { status: 500, headers: feedErrorHeaders });
  }
}

export function OPTIONS() {
  return new Response(null, { status: 204, headers: FEED_CORS });
}
