/**
 * This site's own address (no "/" at the end), for links in emails and messages. APP_URL is optional:
 *   1. APP_URL (or APP_BASE_URL / NEXT_PUBLIC_APP_URL) when set: a fixed address always wins.
 *   2. On Vercel: the project's production address on Production, the branch address on Preview (set by Vercel).
 *   3. Anywhere else (AWS, a server of our own): the address of the request being served (siteOrigin), remembered for code that
 *      runs without a request (siteUrl). The load balancer must only pass on requests for the site's own domain (see the AWS notes).
 *   4. Otherwise http://localhost:<PORT or 3000>.
 * Plain module apart from siteOrigin's optional request lookup, so scripts and tests can use it.
 */
type Env = Record<string, string | undefined>;

const trim = (url: string) => url.trim().replace(/\/+$/, "");
const globalForSite = globalThis as unknown as { __erpSiteUrl?: string };

function configured(env: Env): string | null {
  const fixed = trim(env.APP_URL || env.APP_BASE_URL || env.NEXT_PUBLIC_APP_URL || "");
  if (fixed && !fixed.includes("MY_APP_URL")) return fixed;
  const host = env.VERCEL_ENV === "production" ? env.VERCEL_PROJECT_PRODUCTION_URL : env.VERCEL_BRANCH_URL || env.VERCEL_URL;
  return host?.trim() ? `https://${trim(host)}` : null;
}

const local = (env: Env) => `http://localhost:${env.PORT || 3000}`;

/** The site's address without looking at a request (the last request's address when nothing is configured). */
export function siteUrl(env: Env = process.env): string {
  return configured(env) ?? globalForSite.__erpSiteUrl ?? local(env);
}

/** The site's address, falling back to the request being served. Remembers it for siteUrl. */
export async function siteOrigin(env: Env = process.env): Promise<string> {
  const fixed = configured(env);
  if (fixed) return fixed;
  try {
    const { headers } = await import("next/headers");
    const h = await headers();
    const host = (h.get("x-forwarded-host") ?? h.get("host") ?? "").split(",")[0].trim();
    if (host && /^[a-z0-9.-]+(:\d+)?$/i.test(host)) {
      const proto = (h.get("x-forwarded-proto") ?? "").split(",")[0].trim() || (/^(localhost|127\.0\.0\.1)(:|$)/.test(host) ? "http" : "https");
      const origin = `${proto === "http" ? "http" : "https"}://${host}`;
      globalForSite.__erpSiteUrl = origin;
      return origin;
    }
  } catch {
    // outside a request (a script or a test)
  }
  return globalForSite.__erpSiteUrl ?? local(env);
}
