/**
 * The emailed Recommending Authority link: SEND BACK with remarks (the original "reject" route). The submitter is e-mailed
 * after the commit with a fresh link to correct and resubmit.
 */
import { NextResponse } from "next/server";
import { db } from "@/db";
import { sendBackByAuthority } from "@/db/payadv/authority-writer";
import { emailSentBack } from "@/lib/payadv/dashboard/notify-after";
import { clientIp, failure, hasIdentityCookie } from "@/lib/payadv/dashboard/token-route";
import { authorityRejectSchema } from "@/lib/payadv/validation/finance-actions";

export async function POST(req: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const parsed = authorityRejectSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Remarks are required" }, { status: 400 });
  try {
    const sent = await sendBackByAuthority(db, { access: { via: "LINK", token, identityConfirmed: await hasIdentityCookie(token) }, ip: clientIp(req), remarks: parsed.data.remarks });
    await emailSentBack(sent, sent.actorName, parsed.data.remarks);
    return NextResponse.json({ ok: true });
  } catch (e) {
    return failure(e, "Could not send this back.");
  }
}
