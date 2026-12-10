/**
 * GET /api/payment-desk/export: the Finance Excel export (the port of the original app/api/admin/export/route.ts). It takes the
 * Finance dashboard's address-bar filters (status, dates, payee, department, payment mode, search) and sort, and exports every
 * matching request across all pages, from the requests this person may see in their own organisation. As in the original the tab
 * is not applied. Needs "finance.export"; the download is recorded in the audit log (EXPORTED, details { filterParams, rowCount }).
 */
import { NextResponse, type NextRequest } from "next/server";
import { db } from "@/db";
import { writeAuditSafe } from "@/db/payadv/audit-writer";
import { routeAllowPa } from "@/lib/payadv/context";
import { todayInIst } from "@/lib/payadv/date-time";
import { buildExportWorkbook, exportFileName } from "@/lib/payadv/finance/export";
import { parseFinanceQuery } from "@/lib/payadv/finance/filters";
import { loadFinanceExportRows } from "@/lib/payadv/finance/queries";
import { clientIpFrom } from "@/lib/payadv/vendor-review/vendor-requests";

export async function GET(request: NextRequest) {
  const gate = await routeAllowPa("finance.export");
  if (gate.denied) return gate.denied;
  const { ctx } = gate;

  const params = request.nextUrl.searchParams;
  const rows = await loadFinanceExportRows(db, ctx, params);
  const { filters: filterParams } = parseFinanceQuery(params);
  const buffer = await buildExportWorkbook(rows);

  await writeAuditSafe(db, {
    orgId: ctx.org.id,
    action: "EXPORTED",
    actor: ctx.user.name,
    actorUserId: ctx.user.id,
    ip: clientIpFrom(request.headers.get("x-forwarded-for")),
    details: { filterParams, rowCount: rows.length },
  });

  const now = new Date();
  return new NextResponse(new Uint8Array(buffer), {
    status: 200,
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="${exportFileName(ctx.org.code, todayInIst(now))}"`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
