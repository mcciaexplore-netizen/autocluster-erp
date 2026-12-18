/**
 * GET /api/public/events/{slug}/poster: the poster picture uploaded for an event in the ERP (404 when the event is not
 * switched on for the website or has no uploaded poster). No sign-in; read only. The address carries ?v=<upload time>, so
 * a new picture gets a new address and the long cache below never shows an old one.
 */
import { publicEventPoster } from "@/lib/events-data";
import { FEED_CORS } from "@/lib/events/feed";

const NOT_FOUND = { status: 404, headers: { ...FEED_CORS, "Cache-Control": "no-store" } } as const;

export async function GET(_request: Request, ctx: RouteContext<"/api/public/events/[slug]/poster">) {
  const { slug } = await ctx.params;
  try {
    const poster = await publicEventPoster(slug);
    if (!poster) return new Response("There is no poster for this event.", NOT_FOUND);
    return new Response(new Uint8Array(Buffer.from(poster.data, "base64")), {
      headers: {
        ...FEED_CORS,
        "Content-Type": poster.contentType,
        "Cache-Control": "public, max-age=3600, s-maxage=3600, stale-while-revalidate=86400",
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "default-src 'none'; sandbox",
      },
    });
  } catch (e) {
    console.error("event poster", e);
    return new Response("The poster could not be read right now.", { status: 500, headers: { ...FEED_CORS, "Cache-Control": "no-store" } });
  }
}

export function OPTIONS() {
  return new Response(null, { status: 204, headers: FEED_CORS });
}
