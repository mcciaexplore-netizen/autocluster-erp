/** Server-only token generation and absolute URLs for Payment Desk emails. */
import "server-only";
import { randomBytes } from "node:crypto";
import { siteOrigin } from "@/lib/site-url";

/** A long random secret for an emailed link (authority link, edit link). 256 bits, URL-safe. */
export const newAccessToken = () => randomBytes(32).toString("base64url");

/** The site address for links in emails (lib/site-url.ts): APP_URL when set, else Vercel's own address, else the request's. */
export async function appOrigin(): Promise<string> {
  return siteOrigin();
}

export async function absoluteLink(path: string): Promise<string> {
  return `${await appOrigin()}${path}`;
}
