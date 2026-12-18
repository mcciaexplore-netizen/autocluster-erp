/**
 * GET /api/payment-desk/refunds/[id]/pdf: the printable Third Party Refund request (the port of the original's
 * /api/refund/[id]/pdf), with the "Recommended by" stamp once the authority has recommended it. `?download=1`
 * saves it instead of showing it.
 *
 * Who may open it is the same rule as for the documents (submitter, named authority, assigned approver, Finance,
 * inside the refund's own organisation); anyone else, another organisation's refund and ids that do not exist
 * answer 404. The letterhead (title, address, form number, logo) is the refund's own organisation's.
 */
import { NextResponse, type NextRequest } from "next/server";
import { db } from "@/db";
import { isRefundId, loadRefundBundle } from "@/db/payadv/refund-writer";
import { writeAuditSafe } from "@/db/payadv/audit-writer";
import { routeAllowPa } from "@/lib/payadv/context";
import { loadOrgLogo } from "@/lib/payadv/logo";
import { pdfFileName } from "@/lib/payadv/pdf/identity";
import { renderRefundRequestPdf } from "@/lib/payadv/pdf/render";
import { REFUND_VIEW_PERMISSIONS, canViewRefund } from "@/lib/payadv/refund/access";
import { REFUND_AUDIT_ACTION } from "@/lib/payadv/refund/decision";
import { pdfOrgFor } from "@/lib/payadv/refund/pdf-org";

const notFound = () => NextResponse.json({ error: "Not found" }, { status: 404 });

export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const gate = await routeAllowPa(REFUND_VIEW_PERMISSIONS);
  if (gate.denied) return gate.denied;
  const { ctx } = gate;
  const { id } = await params;
  if (!isRefundId(id)) return notFound();

  const bundle = await loadRefundBundle(db, ctx.org.id, id);
  if (!bundle || !(await canViewRefund(db, ctx, bundle.refund))) return notFound();
  const { refund, review } = bundle;

  // The Recommended by stamp: the authority's recommendation (name and date).
  const recommended = review?.decision === "RECOMMENDED" ? review : null;
  const buffer = await renderRefundRequestPdf({
    org: pdfOrgFor(ctx.org, await loadOrgLogo(ctx.org)),
    // Only the type and file name of each document go to the PDF, never a storage address (as the original).
    refund: { ...refund, documents: refund.documents.map(({ type, fileName }) => ({ type, fileName })) },
    recommendedBy: recommended?.decidedByName ?? null,
    recommendedAt: recommended?.decidedAt ?? null,
  });

  await writeAuditSafe(db, {
    orgId: ctx.org.id,
    refundId: refund.id,
    action: REFUND_AUDIT_ACTION.PDF_GENERATED,
    actor: ctx.user.name,
    actorUserId: ctx.user.id,
    ip: request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? null,
    details: { serialNo: refund.serialNo, source: "signed-in" },
  });

  const download = request.nextUrl.searchParams.get("download") === "1";
  return new NextResponse(new Uint8Array(buffer), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `${download ? "attachment" : "inline"}; filename="${pdfFileName(refund.serialNo, "refund")}"`,
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "private, no-store",
    },
  });
}
