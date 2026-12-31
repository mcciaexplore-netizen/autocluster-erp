import { routeAllow } from "@/lib/auth/guard";
import { toCsv } from "@/lib/attendance/host/csv";
import { getDuesPage } from "@/lib/invoicing-docs-data";
import { daysOverdue } from "@/lib/invoicing/dues";

const rs = (paise: number) => (paise / 100).toFixed(2);

/** The Dues list as a file for Excel: the same rows and filters as the page. */
export async function GET(request: Request) {
  const gate = await routeAllow("invoicing.view", { module: "invoicing" });
  if (gate.denied) return gate.denied;
  const d = await getDuesPage(Object.fromEntries(new URL(request.url).searchParams));
  const rows: unknown[][] = [["Invoice", "Customer", "Department", "Invoice date", "Due on", "Days late", "Invoice total", "Debit notes", "Credit notes", "Received", "TDS", "Still to be paid"]];
  for (const r of d.rows) rows.push([r.number, r.company, r.deptCode, r.docDate, r.dueDate, Math.max(0, daysOverdue(r.dueDate, d.today)), rs(r.grandPaise), rs(r.debitPaise), rs(r.creditPaise), rs(r.receivedPaise), rs(r.tdsPaise), rs(r.balancePaise)]);
  return new Response(`\uFEFF${toCsv(rows)}`, { headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="dues-${d.today}.csv"`, "Cache-Control": "private, no-store" } });
}
