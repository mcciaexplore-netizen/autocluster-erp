/**
 * The emailed Recommending Authority link: confirm the visitor's e-mail address before Recommend / Send Back / Reject work.
 * The checks, their order and the answers are the original's (see confirmAuthorityIdentity). On success this sets a session
 * cookie holding a keyed hash of the token (not a plain "1"), which the action routes verify on every call.
 */
import { NextResponse } from "next/server";
import { db } from "@/db";
import { confirmAuthorityIdentity } from "@/db/payadv/authority-writer";
import { identityCookieName, identityCookieValue, identitySecret } from "@/lib/payadv/dashboard/authority-identity";
import { clientIp, failure } from "@/lib/payadv/dashboard/token-route";
import { moduleOn } from "@/lib/module-switches";

export async function POST(req: Request, { params }: { params: Promise<{ token: string }> }) {
  if (!(await moduleOn("payment-desk"))) return NextResponse.json({ error: "Not found." }, { status: 404, headers: { "Cache-Control": "no-store" } }); // Settings > Modules: Payment Desk off
  const { token } = await params;
  const secret = identitySecret();
  if (!secret) return NextResponse.json({ error: "Identity confirmation isn't available right now. Please contact the Accounts department." }, { status: 503 });
  try {
    const body = (await req.json().catch(() => null)) as { email?: unknown } | null;
    await confirmAuthorityIdentity(db, { token, email: body?.email, ip: clientIp(req) });
    const res = NextResponse.json({ ok: true });
    res.cookies.set(identityCookieName(token), identityCookieValue(token, secret), {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      path: "/",
      // No maxAge on purpose: a session cookie, forgotten when the browser closes (as in the original).
    });
    return res;
  } catch (e) {
    return failure(e, "Could not confirm your email.");
  }
}
