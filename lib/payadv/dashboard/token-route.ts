/**
 * Small helpers shared by the emailed-link routes under app/api/pd-token/authority/[token]: the caller's address, the
 * identity cookie check, and one place that turns a refusal into the JSON the original returned ({ error }, with its
 * status). Nothing here logs or echoes the token.
 */
import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { RequestActionError } from "@/db/payadv/request-state-writer";
import { UserFacingError } from "@/db/quote-writer";
import { identityCookieName, identitySecret, isIdentityConfirmed } from "./authority-identity";

export const clientIp = (req: Request): string | null => req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || null;

/** Did this browser confirm the authority's e-mail for THIS token (a cookie this server signed)? */
export async function hasIdentityCookie(token: string): Promise<boolean> {
  const jar = await cookies();
  return isIdentityConfirmed(token, jar.get(identityCookieName(token))?.value, identitySecret());
}

/** A refusal as the original answered it; anything unexpected is logged without the request details and answered generically. */
export function failure(e: unknown, fallback: string): NextResponse {
  if (e instanceof RequestActionError) return NextResponse.json({ error: e.message }, { status: e.status });
  if (e instanceof UserFacingError) return NextResponse.json({ error: e.message }, { status: 409 });
  console.error("payadv authority link", e instanceof Error ? e.message : "unexpected error");
  return NextResponse.json({ error: fallback }, { status: 500 });
}
