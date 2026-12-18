/**
 * GET /api/public/events-widget: the script that shows the ERP's events as a grid of cards on another website (see
 * lib/events/widget-source.ts for how to add it). No sign-in; the script itself holds nothing private.
 */
import { WIDGET_JS } from "@/lib/events/widget-source";
import { FEED_CORS } from "@/lib/events/feed";

export function GET() {
  return new Response(WIDGET_JS, {
    headers: {
      ...FEED_CORS,
      "Content-Type": "application/javascript; charset=utf-8",
      "Cache-Control": "public, max-age=300, s-maxage=300, stale-while-revalidate=3600",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

export function OPTIONS() {
  return new Response(null, { status: 204, headers: FEED_CORS });
}
