/**
 * Helpers for showing a previewed email on the back-office page /settings/payment-desk/emails (pure).
 * A previewed email is stored exactly as it would have been sent, so its logo is a `cid:` reference that only
 * an email program can resolve. A browser cannot, so for the page the reference is pointed at the
 * organisation's logo address (or the image is left out when it has none): never a broken image.
 */
import { LOGO_CID } from "./templates";

const LOGO_TAG = new RegExp(`<img src="cid:${LOGO_CID}"[^>]*>`, "g");

const escapeAttribute = (value: string) => value.replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

/** The email's HTML ready for a browser: the CID logo replaced by the organisation's https logo address, or removed. */
export function previewHtml(html: string, logoUrl: string | null | undefined): string {
  let safe: string | null = null;
  try {
    const url = new URL((logoUrl ?? "").trim());
    if (url.protocol === "https:") safe = url.toString();
  } catch {
    safe = null;
  }
  return html.replace(LOGO_TAG, (tag) => (safe ? tag.replace(`src="cid:${LOGO_CID}"`, `src="${escapeAttribute(safe)}"`) : ""));
}

const unescapeHtml = (value: string) =>
  value
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&quot;", '"')
    .replaceAll("&#39;", "'")
    .replaceAll("&amp;", "&");

/**
 * The web addresses an email links to (buttons and the "copy this link" text), in order, without repeats. Only
 * http and https: nothing else is ever offered as a link. The preview shows these as real links because links
 * inside the sandboxed preview frame do not work.
 */
export function linksInEmail(html: string): string[] {
  const seen = new Set<string>();
  for (const match of html.matchAll(/href="([^"]+)"/g)) {
    const href = unescapeHtml(match[1]);
    try {
      const url = new URL(href);
      if (url.protocol === "http:" || url.protocol === "https:") seen.add(href);
    } catch {
      // not an address
    }
  }
  return [...seen];
}
