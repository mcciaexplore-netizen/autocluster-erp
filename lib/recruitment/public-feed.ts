/**
 * The public openings feed (ADDITION, not in the App Hub): what another site (the organisation's website) is told about CORS and caching.
 * Plain constants, so the route and the tests share them. Same shape as the ERP's Events feed (/api/public/events).
 *
 * Open to every origin on purpose: it serves only what the public application page already shows, and it takes no cookies. (Nothing in it
 * can be written; only GET is answered.)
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
