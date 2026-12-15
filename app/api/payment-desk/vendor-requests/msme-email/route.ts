/**
 * "Send Email" of the vendor request panel on the request forms: the MSME statutory notice (with the two reference documents) goes
 * straight to the vendor, copied to the submitter and to the organisation's own extra recipient from its settings. Ported from
 * the original's POST /api/vendor-requests/msme-email (which was open to anyone); here the person must be signed in and allowed
 * to submit requests. See lib/payadv/form/msme-email.ts.
 *
 *   POST { vendorName, vendorEmail, submitterName, submitterEmail }  ->  200 { sentAt, messageId } | 400 | 409 (a reference document not uploaded yet) | 500 | 502 { error }
 */
import { NextResponse } from "next/server";
import { routeAllowPa } from "@/lib/payadv/context";
import { sendMsmeRequestEmail } from "@/lib/payadv/form/msme-email";
import { clientIpOrNull } from "@/lib/payadv/form/rate-limit";

export async function POST(request: Request) {
  const gate = await routeAllowPa("submit.create");
  if (gate.denied) return gate.denied;
  const { ctx } = gate;
  const result = await sendMsmeRequestEmail({ org: ctx.org, settings: ctx.settings, actorUserId: ctx.user.id, ip: clientIpOrNull(request.headers), body: await request.json().catch(() => null) });
  return NextResponse.json(result.body, { status: result.status });
}
