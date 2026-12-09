/**
 * Vendor typeahead for the request forms: active vendors of the signed-in person's organisation whose
 * name contains the text (at least 2 characters, at most 10 answers). Needs `submit.create` or `finance.view`.
 * Answer: { vendors: [{ id, companyName, contactPerson, contactPhone, address, email, gstin, udyamNumber, isMsme }] }
 */
import { and, asc, eq, sql } from "drizzle-orm";
import type { NextRequest } from "next/server";
import { db } from "@/db";
import { paVendors } from "@/db/schema-payadv";
import { routeAllowPa } from "@/lib/payadv/context";
import { likeContains } from "@/lib/payadv/masters/paging";

export const runtime = "nodejs";

export async function GET(req: NextRequest) {
  const gate = await routeAllowPa(["submit.create", "finance.view"]);
  if (gate.denied) return gate.denied;
  const q = req.nextUrl.searchParams.get("q")?.trim() ?? "";
  if (q.length < 2) return Response.json({ vendors: [] }, { headers: { "Cache-Control": "no-store" } });

  const vendors = await db
    .select({
      id: paVendors.id,
      companyName: paVendors.companyName,
      contactPerson: paVendors.contactPerson,
      contactPhone: paVendors.contactPhone,
      address: paVendors.address,
      email: paVendors.email,
      gstin: paVendors.gstin,
      udyamNumber: paVendors.udyamNumber,
      isMsme: paVendors.isMsme,
    })
    .from(paVendors)
    .where(and(eq(paVendors.orgId, gate.ctx.org.id), eq(paVendors.isActive, true), sql`${paVendors.companyName} ilike ${likeContains(q)}`))
    .orderBy(asc(paVendors.companyName))
    .limit(10);
  return Response.json({ vendors }, { headers: { "Cache-Control": "no-store" } });
}
