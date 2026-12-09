/**
 * Staff typeahead for the request forms: active staff members of the signed-in person's organisation whose
 * name contains the text (at least 2 characters, at most 10 answers). Needs `submit.create` or `finance.view`.
 *
 * Answer: { staff: [{
 *   id, fullName, email,
 *   department, branch,            // the NAMES (what the request stores); the roster's own value, else the person's last request (if still in the lists)
 *   departmentId, branchId, designation, reportingManagerId,
 *   previousRecommendingAuthorityId,   // the authority used on their latest request, if still active
 *   authorityOptions: [{ id, authorityName, isExecutive }]   // the person's active authorities in order (first = pre-selected)
 * }] }
 */
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import type { NextRequest } from "next/server";
import { db } from "@/db";
import { paAuthorities, paBranches, paDepartments, paDesignations, paEmployeeAuthorities, paEmployees, paRefundRequests, paRequests } from "@/db/schema-payadv";
import { routeAllowPa } from "@/lib/payadv/context";
import { likeContains } from "@/lib/payadv/masters/paging";

export const runtime = "nodejs";

export async function GET(req: NextRequest) {
  const gate = await routeAllowPa(["submit.create", "finance.view"]);
  if (gate.denied) return gate.denied;
  const orgId = gate.ctx.org.id;
  const noStore = { "Cache-Control": "no-store" };
  const q = req.nextUrl.searchParams.get("q")?.trim() ?? "";
  if (q.length < 2) return Response.json({ staff: [] }, { headers: noStore });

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
  if (!people.length) return Response.json({ staff: [] }, { headers: noStore });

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

  return Response.json(
    {
      staff: people.map((p) => {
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
      }),
    },
    { headers: noStore },
  );
}
