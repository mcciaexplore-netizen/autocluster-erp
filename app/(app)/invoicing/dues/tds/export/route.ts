import { routeAllow } from "@/lib/auth/guard";
import { toCsv } from "@/lib/attendance/host/csv";
import { getTdsPage } from "@/lib/invoicing-docs-data";
import { sectionShort } from "@/lib/invoicing/tds";

/** The TDS receivable of a quarter as a file for Excel. */
export async function GET(request: Request) {
  const gate = await routeAllow("invoicing.view", { module: "invoicing" });
  if (gate.denied) return gate.denied;
  const d = await getTdsPage(Object.fromEntries(new URL(request.url).searchParams));
  const rows: unknown[][] = [["Customer", "PAN", "Invoice", "Received on", "Amount received", "TDS", "Section", "Certificate number"]];
  for (const r of d.rows) rows.push([r.company, r.pan ?? "", r.number, r.paidOn, r.amount, r.tds, sectionShort(r.section), r.certificate ?? ""]);
  return new Response(`\uFEFF${toCsv(rows)}`, { headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="tds-${d.quarter.key}.csv"`, "Cache-Control": "private, no-store" } });
}
