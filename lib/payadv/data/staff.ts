/** Staff roster and Recommending Authorities: what the Staff pages show. Every loader checks `staff.manage` and reads only the person's own organisation. */
import "server-only";
import { and, asc, count, eq, inArray, or, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { db } from "@/db";
import { paAuthorities, paBranches, paDepartments, paDesignations, paEmployeeAuthorities, paEmployees } from "@/db/schema-payadv";
import { needPa, paCan } from "@/lib/payadv/context";
import { STAFF_PAGE_SIZE, likeContains, pageNumber } from "@/lib/payadv/masters/paging";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v)?.trim() || undefined;

export interface StaffRow {
  id: string;
  fullName: string;
  email: string | null;
  department: string | null;
  branch: string | null;
  designation: string | null;
  reportingManager: string | null;
  authorities: string[];
  isActive: boolean;
  /** ERPOne shared lists: an ERP user (name, email, department, branch, designation and on/off come from Settings > Users). */
  erpUser: boolean;
}

export interface AuthorityRow {
  id: string;
  name: string;
  email: string | null;
  employeeId: string | null;
  employeeName: string | null;
  isExecutive: boolean;
  isActive: boolean;
}

export interface NamedOption {
  id: string;
  name: string;
  isActive: boolean;
}

/** The Staff page: authorities, then the roster (search, department / branch / status filters, 50 per page). */
export async function getStaffPage(sp: Record<string, string | string[] | undefined>) {
  await connection();
  const ctx = await needPa("staff.manage");
  const orgId = ctx.org.id;
  const q = one(sp.q) ?? "";
  const dept = one(sp.department);
  const branch = one(sp.branch);
  const status = one(sp.status) === "active" || one(sp.status) === "inactive" ? one(sp.status)! : "";
  const page = pageNumber(sp.page);

  const manager = alias(paEmployees, "manager");
  const where = and(
    eq(paEmployees.orgId, orgId),
    q ? or(sql`${paEmployees.fullName} ilike ${likeContains(q)}`, sql`${paEmployees.email} ilike ${likeContains(q)}`) : undefined,
    dept && UUID_RE.test(dept) ? eq(paEmployees.departmentId, dept) : undefined,
    branch && UUID_RE.test(branch) ? eq(paEmployees.branchId, branch) : undefined,
    status ? eq(paEmployees.isActive, status === "active") : undefined,
  );

  const [people, totalRow, authorityRows, departments, branches, employees] = await Promise.all([
    db
      .select({
        id: paEmployees.id,
        fullName: paEmployees.fullName,
        email: paEmployees.email,
        isActive: paEmployees.isActive,
        erpUser: sql<boolean>`${paEmployees.appUserId} is not null`,
        department: paDepartments.name,
        branch: paBranches.name,
        designation: paDesignations.name,
        reportingManager: manager.fullName,
      })
      .from(paEmployees)
      .leftJoin(paDepartments, and(eq(paDepartments.id, paEmployees.departmentId), eq(paDepartments.orgId, orgId)))
      .leftJoin(paBranches, and(eq(paBranches.id, paEmployees.branchId), eq(paBranches.orgId, orgId)))
      .leftJoin(paDesignations, and(eq(paDesignations.id, paEmployees.designationId), eq(paDesignations.orgId, orgId)))
      .leftJoin(manager, and(eq(manager.id, paEmployees.reportingManagerId), eq(manager.orgId, orgId)))
      .where(where)
      .orderBy(asc(paEmployees.fullName), asc(paEmployees.id))
      .limit(STAFF_PAGE_SIZE)
      .offset((page - 1) * STAFF_PAGE_SIZE),
    db.select({ count: count() }).from(paEmployees).where(where),
    db
      .select({ id: paAuthorities.id, name: paAuthorities.name, email: paAuthorities.email, employeeId: paAuthorities.employeeId, employeeName: paEmployees.fullName, isExecutive: paAuthorities.isExecutive, isActive: paAuthorities.isActive })
      .from(paAuthorities)
      .leftJoin(paEmployees, and(eq(paEmployees.id, paAuthorities.employeeId), eq(paEmployees.orgId, orgId)))
      .where(eq(paAuthorities.orgId, orgId))
      .orderBy(asc(paAuthorities.name)),
    db.select({ id: paDepartments.id, name: paDepartments.name, isActive: paDepartments.isActive }).from(paDepartments).where(eq(paDepartments.orgId, orgId)).orderBy(asc(paDepartments.sortOrder), asc(paDepartments.name)),
    db.select({ id: paBranches.id, name: paBranches.name, isActive: paBranches.isActive }).from(paBranches).where(eq(paBranches.orgId, orgId)).orderBy(asc(paBranches.sortOrder), asc(paBranches.name)),
    db.select({ id: paEmployees.id, name: paEmployees.fullName, isActive: paEmployees.isActive }).from(paEmployees).where(and(eq(paEmployees.orgId, orgId), eq(paEmployees.isActive, true))).orderBy(asc(paEmployees.fullName)),
  ]);

  const ids = people.map((p) => p.id);
  const links = ids.length
    ? await db
        .select({ employeeId: paEmployeeAuthorities.employeeId, name: paAuthorities.name, sortOrder: paEmployeeAuthorities.sortOrder })
        .from(paEmployeeAuthorities)
        .innerJoin(paAuthorities, and(eq(paAuthorities.id, paEmployeeAuthorities.authorityId), eq(paAuthorities.orgId, orgId)))
        .where(and(eq(paEmployeeAuthorities.orgId, orgId), inArray(paEmployeeAuthorities.employeeId, ids)))
        .orderBy(asc(paEmployeeAuthorities.sortOrder))
    : [];
  const byPerson = new Map<string, string[]>();
  for (const l of links) byPerson.set(l.employeeId, [...(byPerson.get(l.employeeId) ?? []), l.name]);

  const rows: StaffRow[] = people.map((p) => ({ ...p, authorities: byPerson.get(p.id) ?? [] }));
  const total = totalRow[0]?.count ?? 0;
  return {
    rows,
    total,
    page,
    totalPages: Math.max(1, Math.ceil(total / STAFF_PAGE_SIZE)),
    filters: { q, department: dept ?? "", branch: branch ?? "", status },
    departments: departments as NamedOption[],
    branches: branches as NamedOption[],
    authorities: authorityRows as AuthorityRow[],
    /** Active people, for linking an authority to a person. */
    people: employees,
    canManageStructure: paCan(ctx, "org.settings"),
  };
}

export interface StaffFormData {
  id: string | null;
  values: {
    fullName: string;
    email: string;
    departmentId: string;
    branchId: string;
    designationId: string;
    reportingManagerId: string;
    firstAuthorityId: string;
    secondAuthorityId: string;
    isActive: boolean;
  };
  departments: NamedOption[];
  branches: NamedOption[];
  designations: NamedOption[];
  managers: NamedOption[];
  authorities: NamedOption[];
  /** ERPOne shared lists: an ERP user, whose shared details are read-only here. */
  erpUser: boolean;
}

/** The staff form (new, or an existing person of this organisation). Switched-off choices are offered only when the person already has them. */
export async function getStaffForm(id: string | null) {
  await connection();
  const ctx = await needPa("staff.manage");
  const orgId = ctx.org.id;
  let current: typeof paEmployees.$inferSelect | undefined;
  let authorityIds: string[] = [];
  if (id) {
    if (!UUID_RE.test(id)) notFound();
    [current] = await db.select().from(paEmployees).where(and(eq(paEmployees.id, id), eq(paEmployees.orgId, orgId)));
    if (!current) notFound();
    authorityIds = (await db.select({ a: paEmployeeAuthorities.authorityId }).from(paEmployeeAuthorities).where(and(eq(paEmployeeAuthorities.employeeId, id), eq(paEmployeeAuthorities.orgId, orgId))).orderBy(asc(paEmployeeAuthorities.sortOrder))).map((r) => r.a);
  }
  const keep = (list: NamedOption[], ...ids: (string | null | undefined)[]) => list.filter((x) => x.isActive || ids.includes(x.id));
  const [departments, branches, designations, managers, authorities] = await Promise.all([
    db.select({ id: paDepartments.id, name: paDepartments.name, isActive: paDepartments.isActive }).from(paDepartments).where(eq(paDepartments.orgId, orgId)).orderBy(asc(paDepartments.sortOrder), asc(paDepartments.name)),
    db.select({ id: paBranches.id, name: paBranches.name, isActive: paBranches.isActive }).from(paBranches).where(eq(paBranches.orgId, orgId)).orderBy(asc(paBranches.sortOrder), asc(paBranches.name)),
    db.select({ id: paDesignations.id, name: paDesignations.name, isActive: paDesignations.isActive }).from(paDesignations).where(eq(paDesignations.orgId, orgId)).orderBy(asc(paDesignations.sortOrder), asc(paDesignations.name)),
    db.select({ id: paEmployees.id, name: paEmployees.fullName, isActive: paEmployees.isActive }).from(paEmployees).where(eq(paEmployees.orgId, orgId)).orderBy(asc(paEmployees.fullName)),
    db.select({ id: paAuthorities.id, name: paAuthorities.name, isActive: paAuthorities.isActive }).from(paAuthorities).where(eq(paAuthorities.orgId, orgId)).orderBy(asc(paAuthorities.name)),
  ]);
  const data: StaffFormData = {
    id,
    erpUser: !!current?.appUserId,
    values: {
      fullName: current?.fullName ?? "",
      email: current?.email ?? "",
      departmentId: current?.departmentId ?? "",
      branchId: current?.branchId ?? "",
      designationId: current?.designationId ?? "",
      reportingManagerId: current?.reportingManagerId ?? "",
      firstAuthorityId: authorityIds[0] ?? "",
      secondAuthorityId: authorityIds[1] ?? "",
      isActive: current?.isActive ?? true,
    },
    departments: keep(departments, current?.departmentId),
    branches: keep(branches, current?.branchId),
    designations: keep(designations, current?.designationId),
    managers: keep(managers, current?.reportingManagerId).filter((m) => m.id !== id),
    authorities: keep(authorities, ...authorityIds),
  };
  return data;
}
