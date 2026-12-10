/** Server-only token generation and absolute URLs for Payment Desk emails. */
import "server-only";
import { randomBytes } from "node:crypto";
import { headers } from "next/headers";

/** A long random secret for an emailed link (authority link, edit link). 256 bits, URL-safe. */
export const newAccessToken = () => randomBytes(32).toString("base64url");

/**
 * The site address for links in emails: APP_URL (or NEXT_PUBLIC_APP_URL) when set, otherwise the address
 * of the request being served, otherwise http://localhost:3000. Never ends with a slash.
 */
export async function appOrigin(): Promise<string> {
  const fixed = process.env.APP_URL || process.env.NEXT_PUBLIC_APP_URL;
  if (fixed) return fixed.replace(/\/+$/, "");
  try {
    const h = await headers();
    const host = h.get("x-forwarded-host") ?? h.get("host");
    if (host) return `${h.get("x-forwarded-proto") ?? (host.startsWith("localhost") ? "http" : "https")}://${host}`;
  } catch {
    // outside a request (a script or a test)
  }
  return "http://localhost:3000";
}

export async function absoluteLink(path: string): Promise<string> {
  return `${await appOrigin()}${path}`;
}
