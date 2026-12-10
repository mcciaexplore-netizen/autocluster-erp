/**
 * The emailed Recommending Authority link: RECOMMEND. The token finds the request (and so its organisation); the visitor
 * must also have confirmed their e-mail address (a cookie this server signed), which the writer enforces. The submitter is
 * e-mailed after the commit.
 */
import { NextResponse } from "next/server";
import { db } from "@/db";
import { recommendRequest } from "@/db/payadv/authority-writer";
import { emailRecommended } from "@/lib/payadv/dashboard/notify-after";
import { clientIp, failure, hasIdentityCookie } from "@/lib/payadv/dashboard/token-route";

export async function POST(req: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  try {
    const done = await recommendRequest(db, { access: { via: "LINK", token, identityConfirmed: await hasIdentityCookie(token) }, ip: clientIp(req) });
    await emailRecommended(done);
    return NextResponse.json({ ok: true, approvedAt: done.recommendedAt.toISOString() });
  } catch (e) {
    return failure(e, "Could not record your recommendation.");
  }
}
