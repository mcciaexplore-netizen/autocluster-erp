/**
 * The emailed Recommending Authority link: REJECT for good (remarks required). An executive authority cannot (403, "read-only").
 * The submitter is e-mailed after the commit.
 */
import { NextResponse } from "next/server";
import { db } from "@/db";
import { rejectByAuthority } from "@/db/payadv/authority-writer";
import { emailRejected } from "@/lib/payadv/dashboard/notify-after";
import { clientIp, failure, hasIdentityCookie } from "@/lib/payadv/dashboard/token-route";
import { rejectSubmissionSchema } from "@/lib/payadv/validation/finance-actions";
import { moduleOn } from "@/lib/module-switches";

export async function POST(req: Request, { params }: { params: Promise<{ token: string }> }) {
  if (!(await moduleOn("payment-desk"))) return NextResponse.json({ error: "Not found." }, { status: 404, headers: { "Cache-Control": "no-store" } }); // Settings > Modules: Payment Desk off
  const { token } = await params;
  const parsed = rejectSubmissionSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Remarks are required" }, { status: 400 });
  try {
    const done = await rejectByAuthority(db, { access: { via: "LINK", token, identityConfirmed: await hasIdentityCookie(token) }, ip: clientIp(req), remarks: parsed.data.remarks });
    await emailRejected(done, done.actorName, parsed.data.remarks);
    return NextResponse.json({ ok: true, rejectedAt: (done.request.rejectedAt ?? new Date()).toISOString() });
  } catch (e) {
    return failure(e, "Could not reject this submission.");
  }
}
