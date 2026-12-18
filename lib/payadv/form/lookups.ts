import "server-only";
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import type { DB } from "@/db/client";
import { paAuthorities, paBranches, paDepartments, paDesignations, paEmployeeAuthorities, paEmployees, paRefundRequests, paRequests, paVendors } from "@/db/schema-payadv";
import { likeContains } from "@/lib/payadv/masters/paging";

/**
 * The staff and vendor typeaheads for the EMAILED-LINK page (/pd/edit/<token>), where nobody is signed in. They answer exactly
 * what the signed-in routes answer (app/api/payment-desk/staff/search and .../vendors/search), but for the organisation of
 * the request the link belongs to, which the route has already proven by checking the link's token. Kept next to the form so a change
 * to what the form shows is made in one place; the shapes are the ones the form's typeaheads read.
 */

/** Active staff of the organisation whose name contains `q` (at least 2 characters, at most 10). */
export async function searchStaff(db: DB, orgId: string, q: string) {
  if (q.length < 2) return [];
  const people = await db
    .select({
      id: paEmployees.id,
      fullName: paEmployees.fullName,
      email: paEmployees.email,
      departmentId: paEmployees.departmentId,
      branchId: paEmployees.branchId,
      reportingManagerId: paEmployees.reportingManagerId,
      department: paDepartments.name,
      departmentActive: paDepartments.isActive,
      branch: paBranches.name,
      branchActive: paBranches.isActive,
      designation: paDesignations.name,
    })
    .from(paEmployees)
    .leftJoin(paDepartments, and(eq(paDepartments.id, paEmployees.departmentId), eq(paDepartments.orgId, orgId)))
    .leftJoin(paBranches, and(eq(paBranches.id, paEmployees.branchId), eq(paBranches.orgId, orgId)))
    .leftJoin(paDesignations, and(eq(paDesignations.id, paEmployees.designationId), eq(paDesignations.orgId, orgId)))
    .where(and(eq(paEmployees.orgId, orgId), eq(paEmployees.isActive, true), sql`${paEmployees.fullName} ilike ${likeContains(q)}`))
    .orderBy(asc(paEmployees.fullName), asc(paEmployees.id))
    .limit(10);
  if (!people.length) return [];

  const ids = people.map((p) => p.id);
  const keys = people.map((p) => p.fullName.trim().toLowerCase());
  const adviceName = sql<string>`lower(trim(${paRequests.submittedByName}))`;
  const refundName = sql<string>`lower(trim(${paRefundRequests.submittedByName}))`;

  const [options, adviceHistory, refundHistory, activeDepartments, activeBranches] = await Promise.all([
    db
      .select({ employeeId: paEmployeeAuthorities.employeeId, id: paAuthorities.id, authorityName: paAuthorities.name, isExecutive: paAuthorities.isExecutive })
      .from(paEmployeeAuthorities)
      .innerJoin(paAuthorities, and(eq(paAuthorities.id, paEmployeeAuthorities.authorityId), eq(paAuthorities.orgId, orgId)))
      .where(and(eq(paEmployeeAuthorities.orgId, orgId), inArray(paEmployeeAuthorities.employeeId, ids), eq(paAuthorities.isActive, true)))
      .orderBy(asc(paEmployeeAuthorities.sortOrder)),
    db
      .selectDistinctOn([adviceName], { name: adviceName, department: paRequests.submittedByDepartment, branch: paRequests.branch, authorityId: sql<string | null>`case when ${paAuthorities.isActive} then ${paRequests.recommendingAuthorityId} end`, recordedAt: paRequests.submittedAt })
      .from(paRequests)
      .leftJoin(paAuthorities, and(eq(paAuthorities.id, paRequests.recommendingAuthorityId), eq(paAuthorities.orgId, orgId)))
      .where(and(eq(paRequests.orgId, orgId), inArray(adviceName, keys)))
      .orderBy(adviceName, desc(paRequests.submittedAt)),
    db
      .selectDistinctOn([refundName], { name: refundName, department: paRefundRequests.submittedByDepartment, branch: paRefundRequests.branch, authorityId: sql<string | null>`case when ${paAuthorities.isActive} then ${paRefundRequests.authorityId} end`, recordedAt: paRefundRequests.createdAt })
      .from(paRefundRequests)
      .leftJoin(paAuthorities, and(eq(paAuthorities.id, paRefundRequests.authorityId), eq(paAuthorities.orgId, orgId)))
      .where(and(eq(paRefundRequests.orgId, orgId), inArray(refundName, keys)))
      .orderBy(refundName, desc(paRefundRequests.createdAt)),
    db.select({ name: paDepartments.name }).from(paDepartments).where(and(eq(paDepartments.orgId, orgId), eq(paDepartments.isActive, true))),
    db.select({ name: paBranches.name }).from(paBranches).where(and(eq(paBranches.orgId, orgId), eq(paBranches.isActive, true))),
  ]);

  const optionsByPerson = new Map<string, { id: string; authorityName: string; isExecutive: boolean }[]>();
  for (const o of options) optionsByPerson.set(o.employeeId, [...(optionsByPerson.get(o.employeeId) ?? []), { id: o.id, authorityName: o.authorityName, isExecutive: o.isExecutive }]);
  const departments = new Set(activeDepartments.map((d) => d.name));
  const branches = new Set(activeBranches.map((b) => b.name));
  const latest = new Map<string, { department: string; branch: string | null; authorityId: string | null; recordedAt: Date }>();
  for (const r of [...adviceHistory, ...refundHistory]) {
    const previous = latest.get(r.name);
    if (!previous || r.recordedAt > previous.recordedAt) latest.set(r.name, { department: r.department, branch: r.branch, authorityId: r.authorityId, recordedAt: r.recordedAt });
  }
  return people.map((p) => {
    const h = latest.get(p.fullName.trim().toLowerCase());
    return {
      id: p.id,
      fullName: p.fullName,
      email: p.email,
      department: (p.departmentActive ? p.department : null) ?? (h && departments.has(h.department) ? h.department : null),
      branch: (p.branchActive ? p.branch : null) ?? (h?.branch && branches.has(h.branch) ? h.branch : null),
      departmentId: p.departmentId,
      branchId: p.branchId,
      designation: p.designation,
      reportingManagerId: p.reportingManagerId,
      previousRecommendingAuthorityId: h?.authorityId ?? null,
      authorityOptions: optionsByPerson.get(p.id) ?? [],
    };
  });
}

/** Active vendors of the organisation whose name contains `q` (at least 2 characters, at most 10). */
export async function searchVendors(db: DB, orgId: string, q: string) {
  if (q.length < 2) return [];
  return db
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
    .where(and(eq(paVendors.orgId, orgId), eq(paVendors.isActive, true), sql`${paVendors.companyName} ilike ${likeContains(q)}`))
    .orderBy(asc(paVendors.companyName))
    .limit(10);
}
