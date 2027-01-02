/** What the housekeeping and security register reads (stage A5): a month's bills or a year's totals, and the list of services for Settings. Reads only. A server file. */
import "server-only";
import { eq, inArray, sql } from "drizzle-orm";
import { forbidden } from "next/navigation";
import { db } from "@/db";
import { getFyStartMonth } from "@/db/admin-common";
import { billMonthTotalsOfYear, firstBillMonth, vendorBillLinesIn, vendorBillRowsIn, vendorChoices } from "@/db/admin-vendor-bill-writer";
import { files } from "@/db/schema";
import { admBillServices, admVendorBills } from "@/db/schema-admin";
import { needAdminOn } from "@/lib/admin-module-data";
import { canAdmin } from "@/lib/admin/access";
import { expensePeriod, periodChoices } from "@/lib/admin/expenses";
import { monthLabel } from "@/lib/admin/rent-bill";
import type { BillServicesView, VendorBillsPageData } from "@/lib/admin/vendor-bill-views";
import { billTotals } from "@/lib/admin/vendor-bills";
import { need } from "@/lib/auth/guard";
import { blobEnv } from "@/lib/blob";
import { moduleOn } from "@/lib/module-switches";
import { todayInIndia } from "@/lib/tickets";

/** /admin/vendor-bills: the bills that cover one month (or the totals of a financial year), with the totals per service and vendor. */
export async function getVendorBillsPage(params: { month?: string; year?: string } = {}): Promise<VendorBillsPageData> {
  const me = await needAdminOn("admin.view");
  const today = todayInIndia();
  const fyStartMonth = await getFyStartMonth(db);
  const period = expensePeriod(params, today, fyStartMonth);
  const [lines, vendors, services, first] = await Promise.all([
    vendorBillLinesIn(db, period),
    vendorChoices(db),
    db.select({ id: admBillServices.id, name: admBillServices.name, isActive: admBillServices.isActive }).from(admBillServices).orderBy(admBillServices.name),
    firstBillMonth(db),
  ]);
  const rows = period.kind === "month" ? await vendorBillRowsIn(db, period) : [];
  const fileIds = rows.flatMap((r) => [r.fileId, ...r.history.map((h) => h.fileId)]).filter((x): x is string => !!x);
  const names = new Map((fileIds.length ? await db.select({ id: files.id, name: files.fileName }).from(files).where(inArray(files.id, fileIds)) : []).map((f) => [f.id, f.name]));
  const choices = periodChoices(today, first, fyStartMonth);
  const monthTotals = period.kind === "year" ? (await billMonthTotalsOfYear(db, Number(period.value), fyStartMonth)).map((m) => ({ ...m, label: monthLabel(m.month) })) : [];
  return {
    can: { manage: canAdmin(me, "admin.manage") },
    today,
    period,
    months: choices.months,
    years: choices.years,
    vendors,
    services,
    rows: rows.map((r) => ({
      ...r,
      file: r.fileId ? { id: r.fileId, name: names.get(r.fileId) ?? "File" } : null,
      by: r.createdByName,
      history: r.history.map(({ fileId, ...h }) => ({ ...h, file: fileId ? { id: fileId, name: names.get(fileId) ?? "File" } : null })),
    })),
    totals: billTotals(lines),
    monthTotals,
    uploadEnv: blobEnv(),
  };
}

/** The list of services for Settings > Admin (Admin only), with how many bills use each. */
export async function getBillServicesView(): Promise<BillServicesView> {
  await need("admin.settings");
  if (!(await moduleOn("admin"))) forbidden();
  const services = await db
    .select({ id: admBillServices.id, name: admBillServices.name, isActive: admBillServices.isActive, uses: sql<number>`count(${admVendorBills.id})::int` })
    .from(admBillServices)
    .leftJoin(admVendorBills, eq(admVendorBills.serviceId, admBillServices.id))
    .groupBy(admBillServices.id)
    .orderBy(admBillServices.name);
  return { services };
}
