import { siteUrl as erpSiteUrl } from "@/lib/site-url";

/**
 * The address of this site, for links in emails (approval notifications). Never taken from the request's Host header directly.
 * ERPOne: the original's APP_BASE_URL is still honoured; otherwise the ERP's own rule (lib/site-url.ts): APP_URL when set, else Vercel's
 * own address, else the address the site was last reached at. Synchronous, as mail.ts uses it as a plain string.
 */
export function siteUrl(env: Record<string, string | undefined> = process.env): string {
  return erpSiteUrl(env);
}

/**
 * An address when it is a page of this site ("/approvals", "/approvals/requests/x?y=1"), or null for another site ("https://…", and "//host"
 * or "/\\host", which browsers read as another site too).
 */
export const sitePath = (url: string): string | null => (/^\/(?![/\\])/.test(url) ? url : null);
