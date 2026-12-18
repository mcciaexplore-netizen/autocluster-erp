/**
 * Lightweight identity confirmation for the emailed Recommending Authority link (port of the original
 * lib/advice/authority-identity.ts; this is NOT a login system). The secret token in the link was the only
 * protection: if the e-mail is forwarded or an inbox is shared, anyone with the link could recommend, send back
 * or reject a real payment. So before Recommend / Send Back / Reject work, the visitor must type the e-mail
 * address on file for THIS request's authority (see confirm-identity under app/api/pd-token/authority).
 *
 * One difference from the original, on purpose: the original set a plain "1" cookie, so the gate was only a
 * screen in the browser (the approve / reject routes never looked at it). Here the cookie value is an HMAC of
 * the token under the server's secret, and the approve / send back / reject routes REFUSE without a valid
 * one. Knowing the link is no longer enough to forge it. Pure (node:crypto only).
 */
import { createHmac, timingSafeEqual } from "node:crypto";

const IDENTITY_COOKIE_PREFIX = "pd_authority_identity_";

/** One cookie per token (not one shared cookie), so an authority with several pending links confirms each once. */
export function identityCookieName(token: string): string {
  return `${IDENTITY_COOKIE_PREFIX}${token}`;
}

export function emailsMatch(a: string, b: string): boolean {
  return a.trim().toLowerCase() === b.trim().toLowerCase();
}

/**
 * Rolling window, enforced by counting recent AUTHORITY_IDENTITY_CHECK_FAILED audit rows for the request (real
 * database state, so it holds across serverless instances), per request (per link), not per address.
 */
export const IDENTITY_ATTEMPT_LIMIT = 5;
export const IDENTITY_ATTEMPT_WINDOW_MS = 15 * 60 * 1000;

/** The secret the cookie is signed with: the app's AUTH_SECRET (at least 32 characters, like the sign-in cookie), or null when it is not set up. */
export function identitySecret(env: Record<string, string | undefined> = process.env): string | null {
  const secret = env.AUTH_SECRET ?? "";
  return secret.length >= 32 ? secret : null;
}

/** The value the cookie must carry for this token: a keyed hash, so it can't be made up from the link alone. */
export function identityCookieValue(token: string, secret: string): string {
  return createHmac("sha256", secret).update(`pd-authority-identity\u0000${token}`).digest("hex");
}

/** Is this cookie value the one this server issued for this token? Constant-time. */
export function isIdentityConfirmed(token: string, cookieValue: string | undefined, secret: string | null): boolean {
  if (!cookieValue || !secret) return false;
  const expected = Buffer.from(identityCookieValue(token, secret));
  const given = Buffer.from(cookieValue);
  return given.length === expected.length && timingSafeEqual(given, expected);
}
