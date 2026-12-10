/**
 * POST /api/payment-desk/refunds: a signed-in person submits a Third Party Refund request for THEIR organisation
 * (the port of the original's /api/refund/submit). Needs `submit.create`.
 *
 * The form arrives as multipart text fields (the files went straight to storage; their details come in one JSON
 * list). In this order: the organisation's switch, the rate limit, the size of the body, the original validations
 * (`buildRefundRequestSchema`, with THIS organisation's branches, document rules, file limits and today's India
 * date), the check of the uploaded files against storage, then ONE transaction (authority resolved, REF number
 * allocated, workflow copied, row and audit entry written). The emails go out after it has committed and never
 * fail the submission.
 *
 *   201-style answer: 200 { ok: true, id, serialNo }
 *   400 { error } validation, an authority or branch this organisation does not have, a bad document
 *   404 refunds switched off for the organisation   413 body too large   429 too many   503 something went wrong
 */
import { NextResponse, type NextRequest } from "next/server";
import { db } from "@/db";
import { UserFacingError } from "@/db/quote-writer";
import { isRefundTypeEnabled, listBranchNames, listRefundDocumentRules, submitRefund } from "@/db/payadv/refund-writer";
import { fileLimitsFrom } from "@/lib/payadv/attachments/limits";
import { routeAllowPa } from "@/lib/payadv/context";
import { todayInIst } from "@/lib/payadv/date-time";
import { REFUNDS_NOT_ENABLED_MESSAGE } from "@/lib/payadv/refund/decision";
import { parseDocumentsField, parseRecommendingAuthorityId, parseRefundSubmitFields } from "@/lib/payadv/refund/form-data";
import { sendRefundSubmissionEmails } from "@/lib/payadv/refund/notifications";
import { clientIpFrom, createRateLimiter } from "@/lib/payadv/form/rate-limit";
import { verifyRefundDocuments } from "@/lib/payadv/refund/verify";
import { buildRefundRequestSchema } from "@/lib/payadv/validation/refund-request";

/** Form fields only (files go straight to storage), so 1 MB is generous. */
const MAX_BODY_BYTES = 1024 * 1024;
/** Per IP, per warm instance. Generous because staff share office IPs (the original's 20 requests in 10 minutes, keyed the same way). */
const isRateLimited = createRateLimiter({ limit: 20, windowMs: 10 * 60 * 1000 });

const clientIp = (request: NextRequest) => request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? null;

export async function POST(request: NextRequest) {
  const gate = await routeAllowPa("submit.create");
  if (gate.denied) return gate.denied;
  const { ctx } = gate;
  const orgId = ctx.org.id;

  if (!(await isRefundTypeEnabled(db, orgId))) return NextResponse.json({ error: REFUNDS_NOT_ENABLED_MESSAGE }, { status: 404 });
  if (isRateLimited(clientIpFrom(request.headers))) {
    return NextResponse.json({ error: "Too many third party refund requests from this connection. Please wait a few minutes and try again." }, { status: 429 });
  }
  if (Number(request.headers.get("content-length") ?? 0) > MAX_BODY_BYTES) {
    return NextResponse.json({ error: "The third party refund details are too large." }, { status: 413 });
  }
  const form = await request.formData().catch(() => null);
  if (!form) return NextResponse.json({ error: "Invalid third party refund details." }, { status: 400 });

  const documents = parseDocumentsField(form);
  if (documents === undefined) return NextResponse.json({ error: "Document details are invalid." }, { status: 400 });

  const now = new Date();
  const [rules, branches] = await Promise.all([listRefundDocumentRules(db, orgId), listBranchNames(db, orgId)]);
  const limits = fileLimitsFrom(ctx.settings);
  const schema = buildRefundRequestSchema({ today: todayInIst(now), branches, documentRules: rules, maxFileBytes: limits.maxFileBytes, refundTotalBytes: limits.refundTotalBytes, orgId });
  // The email is always the signed-in person's own (it is what ties the refund to them), whatever the form held.
  const parsed = schema.safeParse({ ...parseRefundSubmitFields(form, documents), submittedByEmail: ctx.user.email });
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Invalid third party refund details." }, { status: 400 });

  const documentError = await verifyRefundDocuments(orgId, parsed.data.documents, limits.maxFileBytes);
  if (documentError) return NextResponse.json({ error: documentError }, { status: 400 });

  let created;
  try {
    created = await submitRefund(db, { orgId, actor: ctx, values: parsed.data, authorityId: parseRecommendingAuthorityId(form), now, ip: clientIp(request) });
  } catch (error) {
    if (error instanceof UserFacingError) return NextResponse.json({ error: error.message }, { status: 400 });
    console.error("[Refund] database submission failed", error instanceof Error ? error.message : error);
    return NextResponse.json({ error: "Something went wrong while submitting. Please try again." }, { status: 503 });
  }

  // The refund goes to its recommending authority (emailed to review it); the submitter gets a confirmation.
  await sendRefundSubmissionEmails(ctx.org, created.facts, { name: created.authority.name, email: created.authority.email });
  return NextResponse.json({ ok: true, id: created.id, serialNo: created.serialNo });
}
