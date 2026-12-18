/**
 * Resubmits a request that Finance or the authority sent back, from the signed-in submitter. Ported from the original's
 * POST /api/edit/[token], with the signed-in person (not a link) as the proof of who is asking.
 *
 *   POST (FormData)  ->  200 { id, serialNo, cashVoucherNo, authorityToken, authorityName }
 *                        400 { error } for anything the person must fix, 404 when the request is not the person's
 *                        own (or does not exist), 409 when it is not waiting for a correction, 500 when saving failed.
 *   Refused before anything else: 401 signed out, 404 no organisation, 403 without the "submit requests" permission.
 *
 * The request keeps its number and its workflow snapshot; the chain restarts with a new authority link. Files the
 * correction replaced are removed from storage after the commit; the authority is emailed after the commit.
 */
import { NextResponse } from "next/server";
import { db } from "@/db";
import { resubmitRequest } from "@/db/payadv/request-writer";
import { routeAllowPa } from "@/lib/payadv/context";
import { deleteStoredFiles } from "@/lib/payadv/form/blob-cleanup";
import { sendResubmissionEmail } from "@/lib/payadv/form/emails";
import { clientIpOrNull } from "@/lib/payadv/form/rate-limit";

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const gate = await routeAllowPa("submit.create");
  if (gate.denied) return gate.denied;
  const { ctx } = gate;
  const { id } = await params;

  let formData: FormData;
  try {
    formData = await request.formData();
  } catch {
    return NextResponse.json({ error: "Invalid form data" }, { status: 400 });
  }

  const result = await resubmitRequest(db, {
    target: { kind: "member", orgId: ctx.org.id, requestId: id, email: ctx.user.email, memberId: ctx.member.id },
    actor: { name: ctx.user.name, memberId: ctx.member.id, userId: ctx.user.id },
    formData,
    ip: clientIpOrNull(request.headers),
  });
  if (!result.ok) {
    await deleteStoredFiles(result.cleanupPathnames ?? []);
    return NextResponse.json({ error: result.error }, { status: result.status });
  }
  await deleteStoredFiles(result.value.replacedPathnames);
  await sendResubmissionEmail(result.value.mail);
  return NextResponse.json(result.value.response);
}
