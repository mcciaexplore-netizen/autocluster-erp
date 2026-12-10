/** Vendor master: what the Vendors pages show. Every loader checks `vendors.manage` and reads only the person's own organisation. */
import "server-only";
import { and, count, desc, eq, or, sql } from "drizzle-orm";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { db } from "@/db";
import { paVendorBankAccounts, paVendors } from "@/db/schema-payadv";
import { needPa } from "@/lib/payadv/context";
import { VENDOR_PAGE_SIZE, likeContains, pageNumber } from "@/lib/payadv/masters/paging";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v)?.trim() || undefined;

export interface VendorRow {
  id: string;
  companyName: string;
  contactPerson: string | null;
  gstin: string | null;
  isMsme: boolean;
  isActive: boolean;
}

/** The vendor list: search by company name (or GSTIN), optional status filter, 25 per page. */
export async function getVendorsPage(sp: Record<string, string | string[] | undefined>) {
  await connection();
  const ctx = await needPa("vendors.manage");
  const q = one(sp.q) ?? "";
  const status = one(sp.status) === "active" || one(sp.status) === "inactive" ? one(sp.status)! : "";
  const page = pageNumber(sp.page);
  const where = and(
    eq(paVendors.orgId, ctx.org.id),
    q ? or(sql`${paVendors.companyName} ilike ${likeContains(q)}`, sql`${paVendors.gstin} ilike ${likeContains(q)}`) : undefined,
    status ? eq(paVendors.isActive, status === "active") : undefined,
  );
  const [rows, totalRow] = await Promise.all([
    db
      .select({ id: paVendors.id, companyName: paVendors.companyName, contactPerson: paVendors.contactPerson, gstin: paVendors.gstin, isMsme: paVendors.isMsme, isActive: paVendors.isActive })
      .from(paVendors)
      .where(where)
      .orderBy(paVendors.companyName, paVendors.id)
      .limit(VENDOR_PAGE_SIZE)
      .offset((page - 1) * VENDOR_PAGE_SIZE),
    db.select({ count: count() }).from(paVendors).where(where),
  ]);
  const total = totalRow[0]?.count ?? 0;
  return { rows: rows as VendorRow[], total, page, totalPages: Math.max(1, Math.ceil(total / VENDOR_PAGE_SIZE)), q, status };
}

/** One vendor of this organisation with its saved bank accounts, or the "not found" page. */
export async function getVendorForEdit(id: string) {
  await connection();
  const ctx = await needPa("vendors.manage");
  if (!UUID_RE.test(id)) notFound();
  const [vendor] = await db.select().from(paVendors).where(and(eq(paVendors.id, id), eq(paVendors.orgId, ctx.org.id)));
  if (!vendor) notFound();
  const bankAccounts = await db
    .select({
      id: paVendorBankAccounts.id,
      bankAccountNo: paVendorBankAccounts.bankAccountNo,
      bankIfsc: paVendorBankAccounts.bankIfsc,
      beneficiaryName: paVendorBankAccounts.beneficiaryName,
      lastUsedAt: paVendorBankAccounts.lastUsedAt,
      restrictedToEmails: paVendorBankAccounts.restrictedToEmails,
    })
    .from(paVendorBankAccounts)
    .where(and(eq(paVendorBankAccounts.vendorId, id), eq(paVendorBankAccounts.orgId, ctx.org.id)))
    .orderBy(sql`${paVendorBankAccounts.lastUsedAt} desc nulls last`, desc(paVendorBankAccounts.createdAt));
  return { vendor, bankAccounts: bankAccounts.map((a) => ({ ...a, lastUsedAt: a.lastUsedAt ? a.lastUsedAt.toISOString() : null })) };
}
