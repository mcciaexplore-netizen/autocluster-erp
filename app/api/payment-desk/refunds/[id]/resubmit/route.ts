/**
 * POST /api/payment-desk/refunds/[id]/resubmit: the submitter corrects a refund that was sent back and resubmits
 * the SAME request (same reference number) to the same authority (the port of the original's
 * /api/refund/[id]/resubmit). Needs `submit.create`.
 *
 * 404 when the refund is not theirs, not in their organisation, or not an id; 409 when it is not waiting for
 * their corrections (not sent back, or already resubmitted: a second click lands here); 400 for anything the
 * original validations refuse; 429 / 413 as on submit. See `resubmitRefund` for what is saved.
 */
import { NextResponse, type NextRequest } from "next/server";
import { db } from "@/db";
import { UserFacingError } from "@/db/quote-writer";
import { isRefundId, listRefundDocumentRules, resubmitRefund } from "@/db/payadv/refund-writer";
import { fileLimitsFrom } from "@/lib/payadv/attachments/limits";
import { routeAllowPa } from "@/lib/payadv/context";
import { parseDocumentsField, parseKeepIndexes, parseRefundEditableFields } from "@/lib/payadv/refund/form-data";
import { sendRefundSubmissionEmails } from "@/lib/payadv/refund/notifications";
import { clientIpFrom, createRateLimiter } from "@/lib/payadv/form/rate-limit";
import { verifyRefundDocuments } from "@/lib/payadv/refund/verify";

const MAX_BODY_BYTES = 1024 * 1024;
const isRateLimited = createRateLimiter({ limit: 20, windowMs: 10 * 60 * 1000 });
const notFound = () => NextResponse.json({ error: "Not found" }, { status: 404 });

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const gate = await routeAllowPa("submit.create");
  if (gate.denied) return gate.denied;
  const { ctx } = gate;
  const { id } = await params;
  if (!isRefundId(id)) return notFound();

  if (isRateLimited(clientIpFrom(request.headers))) {
    return NextResponse.json({ error: "Too many requests from this connection. Please wait a few minutes and try again." }, { status: 429 });
  }
  if (Number(request.headers.get("content-length") ?? 0) > MAX_BODY_BYTES) {
    return NextResponse.json({ error: "The third party refund details are too large." }, { status: 413 });
  }
  const form = await request.formData().catch(() => null);
  if (!form) return NextResponse.json({ error: "Invalid third party refund details." }, { status: 400 });

  const addedDocuments = parseDocumentsField(form);
  const keepIndexes = parseKeepIndexes(form);
  if (addedDocuments === undefined || keepIndexes === undefined) return NextResponse.json({ error: "Document details are invalid." }, { status: 400 });

  const limits = fileLimitsFrom(ctx.settings);
  let result;
  try {
    result = await resubmitRefund(db, {
      orgId: ctx.org.id,
      refundId: id,
      actor: ctx,
      edits: parseRefundEditableFields(form),
      keepIndexes,
      addedDocuments,
      rules: await listRefundDocumentRules(db, ctx.org.id),
      limits,
      verifyDocuments: (documents) => verifyRefundDocuments(ctx.org.id, documents, limits.maxFileBytes),
      ip: request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? null,
    });
  } catch (error) {
    if (error instanceof UserFacingError) return NextResponse.json({ error: error.message }, { status: 400 });
    console.error("[Refund] resubmission failed", error instanceof Error ? error.message : error);
    return NextResponse.json({ error: "Something went wrong while submitting. Please try again." }, { status: 503 });
  }
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });

  // The authority is asked to review it again and the submitter gets the confirmation (as on the first submission).
  await sendRefundSubmissionEmails(ctx.org, result.facts, result.authority);
  return NextResponse.json({ ok: true, id, serialNo: result.serialNo, revision: result.revision });
}
