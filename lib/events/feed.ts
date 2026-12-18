/**
 * The public events feed: what another site (the main website) is told about CORS and caching. Plain constants, so
 * the routes and the tests share them.
 *
 * Open to every origin on purpose: it serves only events switched on for the website, which are public anyway, and
 * it takes no cookies. (Nothing in it can be written; only GET is answered.)
 */
export const FEED_CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
  "Access-Control-Max-Age": "86400",
} as const;

/** The website's own server or a CDN may keep an answer for a minute, and serve a slightly older one while it fetches a fresh one. */
export const FEED_CACHE = "public, s-maxage=60, stale-while-revalidate=300";

export const feedHeaders = (extra: Record<string, string> = {}) => ({ ...FEED_CORS, "Cache-Control": FEED_CACHE, ...extra });
export const feedErrorHeaders = { ...FEED_CORS, "Cache-Control": "no-store" } as const;

/** A poster uploaded in the ERP is a path on this site ("/api/public/events/…/poster?v=…"); the website that reads the feed needs the full address. */
export function withFullPosterUrl<T extends { posterUrl: string | null }>(event: T, origin: string): T {
  return event.posterUrl && event.posterUrl.startsWith("/") ? { ...event, posterUrl: origin + event.posterUrl } : event;
}

/** `?limit=` as a whole number from 1 to 500, or undefined (the loader then uses its default). */
export function parseLimit(v: string | null): number | undefined {
  if (!v || !/^\d{1,4}$/.test(v)) return undefined;
  const n = Number(v);
  return n >= 1 ? Math.min(n, 500) : undefined;
}
