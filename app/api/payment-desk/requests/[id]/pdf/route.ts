/**
 * GET /api/payment-desk/requests/[id]/pdf: the printable document of a request (the port of the original
 * /api/admin/advice/[id]/pdf and /cash-voucher-pdf). A NEFT request (also an online Staff Reimbursement) prints as the Payment
 * Advice, a Cash request (also a cash Staff Reimbursement) as the Cash Payment Voucher; anything else is "not found".
 * `?download=1` saves it instead of showing it.
 *
 * Who may open it is `canViewRequest` (submitter, the named authority, a team viewer, an assigned approval level, Finance), always
 * inside the person's own organisation. Anyone else, another organisation's request and ids that do not exist answer 404, so ids
 * cannot be probed. The letterhead (title, address, form number, logo) is the request's own organisation's.
 */
import { and, asc, eq } from "drizzle-orm";
import { NextResponse, type NextRequest } from "next/server";
import { db } from "@/db";
import { writeAuditSafe } from "@/db/payadv/audit-writer";
import { paAuthorities, paCashVoucherItems, paRequests } from "@/db/schema-payadv";
import { canViewRequest } from "@/lib/payadv/access/request-scope";
import { routeAllowPa } from "@/lib/payadv/context";
import { REQUEST_FILE_PERMISSIONS } from "@/lib/payadv/finance/files";
import { loadOrgLogo } from "@/lib/payadv/logo";
import { displayNoFor, pdfFileName } from "@/lib/payadv/pdf/identity";
import { renderCashVoucherPdf, renderPaymentAdvicePdf } from "@/lib/payadv/pdf/render";
import { pdfOrgFor } from "@/lib/payadv/refund/pdf-org";
import { clientIpFrom } from "@/lib/payadv/vendor-review/vendor-requests";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const notFound = () => NextResponse.json({ error: "Not found" }, { status: 404 });

export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const gate = await routeAllowPa([...REQUEST_FILE_PERMISSIONS]);
  if (gate.denied) return gate.denied;
  const { ctx } = gate;
  const { id } = await params;
  if (!UUID_RE.test(id)) return notFound();

  const [row] = await db.select().from(paRequests).where(and(eq(paRequests.id, id), eq(paRequests.orgId, ctx.org.id)));
  if (!row || (row.paymentMode !== "NEFT" && row.paymentMode !== "CASH") || !(await canViewRequest(db, ctx, row))) return notFound();

  const [authority] = await db.select({ name: paAuthorities.name }).from(paAuthorities).where(and(eq(paAuthorities.id, row.recommendingAuthorityId), eq(paAuthorities.orgId, ctx.org.id)));
  const org = pdfOrgFor(ctx.org, await loadOrgLogo(ctx.org));
  const authorityName = authority?.name ?? "";
  const cash = row.paymentMode === "CASH";
  const buffer = cash
    ? await renderCashVoucherPdf({
        org,
        request: row,
        items: await db
          .select()
          .from(paCashVoucherItems)
          .where(and(eq(paCashVoucherItems.orgId, ctx.org.id), eq(paCashVoucherItems.requestId, row.id)))
          .orderBy(asc(paCashVoucherItems.sortOrder), asc(paCashVoucherItems.createdAt)),
        recommendingAuthorityName: authorityName,
      })
    : await renderPaymentAdvicePdf({ org, request: row, recommendingAuthorityName: authorityName });

  await writeAuditSafe(db, {
    orgId: ctx.org.id,
    requestId: row.id,
    action: "PDF_GENERATED",
    actor: ctx.user.name,
    actorUserId: ctx.user.id,
    ip: clientIpFrom(request.headers.get("x-forwarded-for")),
    details: { serialNo: row.serialNo, document: cash ? "cash_voucher" : "payment_advice" },
  });

  const download = request.nextUrl.searchParams.get("download") === "1";
  const fileName = pdfFileName(displayNoFor(row.paymentMode, row.serialNo, row.cashVoucherNo), cash ? "cash-voucher" : "payment-advice");
  return new NextResponse(new Uint8Array(buffer), {
    status: 200,
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `${download ? "attachment" : "inline"}; filename="${fileName}"`,
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "private, no-store",
    },
  });
}
