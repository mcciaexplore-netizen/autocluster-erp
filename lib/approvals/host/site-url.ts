/**
 * The address of this site, for links in emails (approval notifications). Never taken from the request's Host header, which a visitor can
 * influence on some hosts.
 *
 * ERP host adaptation: the Payment Desk builds its email links from APP_URL (or NEXT_PUBLIC_APP_URL), so the same settings are read here
 * (lib/payadv/server-links.ts, read only). The original's APP_BASE_URL is still honoured first. This function is synchronous (mail.ts's
 * absoluteLink is used as a plain string everywhere), so unlike the Payment Desk it cannot ask the running request for its address.
 *   - APP_BASE_URL, then APP_URL, then NEXT_PUBLIC_APP_URL when one is set (always, in production).
 *   - Production without any of them is a setup mistake: it fails with a message saying exactly what to set, rather than sending broken links.
 *   - A Vercel Preview deployment without them: that deployment's own address (VERCEL_URL, set by Vercel).
 *   - Local development: http://localhost:3000.
 */
export function siteUrl(env: Record<string, string | undefined> = process.env): string {
  const fixed = (env.APP_BASE_URL || env.APP_URL || env.NEXT_PUBLIC_APP_URL || "").trim().replace(/\/+$/, "");
  if (fixed) return fixed;
  const production = env.VERCEL_ENV ? env.VERCEL_ENV === "production" : env.NODE_ENV === "production";
  if (production) throw new Error("APP_URL is not set. Add APP_URL = https://your-erp-address (no / at the end) in the environment settings for Production, then redeploy.");
  const vercel = (env.VERCEL_URL ?? "").trim();
  return vercel ? `https://${vercel}` : "http://localhost:3000";
}

/**
 * An address when it is a page of this site ("/approvals", "/approvals/requests/x?y=1"), or null for another site ("https://…", and "//host"
 * or "/\\host", which browsers read as another site too).
 */
export const sitePath = (url: string): string | null => (/^\/(?![/\\])/.test(url) ? url : null);
