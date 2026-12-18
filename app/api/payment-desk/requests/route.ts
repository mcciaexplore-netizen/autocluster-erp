/**
 * Submits a new request: Payment Advice (NEFT), Cash Voucher or Staff Reimbursement. Ported from the original's POST
 * /api/submit. The browser sends the form as multipart FormData plus the list of files it already uploaded straight to
 * storage; everything is validated again here and saved in ONE transaction (db/payadv/request-writer.ts).
 *
 *   POST (FormData)  ->  200 { id, serialNo, cashVoucherNo, authorityToken, authorityName }
 *                        400 { error } for anything the person must fix (the original's messages), 404 when the
 *                        kind of request is switched off, 500 when saving failed (the uploaded files are removed).
 *   Refused before anything else: 401 signed out, 404 no organisation, 403 without the "submit requests" permission.
 *
 * After the commit, best effort and never able to fail the submission: the confirmation email to the submitter and the
 * approval request to the recommending authority.
 */
import { NextResponse } from "next/server";
import { db } from "@/db";
import { submitRequest } from "@/db/payadv/request-writer";
import { routeAllowPa } from "@/lib/payadv/context";
import { deleteStoredFiles } from "@/lib/payadv/form/blob-cleanup";
import { sendSubmissionEmails } from "@/lib/payadv/form/emails";
import { clientIpOrNull } from "@/lib/payadv/form/rate-limit";

export async function POST(request: Request) {
  const gate = await routeAllowPa("submit.create");
  if (gate.denied) return gate.denied;
  const { ctx } = gate;

  let formData: FormData;
  try {
    formData = await request.formData();
  } catch {
    return NextResponse.json({ error: "Invalid form data" }, { status: 400 });
  }

  const result = await submitRequest(db, {
    orgId: ctx.org.id,
    actor: { name: ctx.user.name, memberId: ctx.member.id, userId: ctx.user.id },
    formData,
    ip: clientIpOrNull(request.headers),
  });
  if (!result.ok) {
    await deleteStoredFiles(result.cleanupPathnames ?? []);
    return NextResponse.json({ error: result.error }, { status: result.status });
  }
  await sendSubmissionEmails(result.value.mail);
  return NextResponse.json(result.value.response);
}
