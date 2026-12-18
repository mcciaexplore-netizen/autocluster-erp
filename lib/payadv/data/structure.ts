/** Departments, branches and designations: what the three manager pages show. Every loader checks `org.settings` and reads only the person's own organisation. */
import "server-only";
import { and, asc, count, eq } from "drizzle-orm";
import { connection } from "next/server";
import { db } from "@/db";
import { paBranches, paDepartments, paDesignations, paEmployees } from "@/db/schema-payadv";
import { needPa } from "@/lib/payadv/context";
import type { StructureKind } from "@/lib/payadv/masters/validation";

export interface StructureItem {
  id: string;
  name: string;
  code: string | null;
  headEmployeeId: string | null;
  headName: string | null;
  sortOrder: number;
  isActive: boolean;
  /** Active staff members who have it. */
  staffCount: number;
  /** ERPOne: comes from the ERP's shared lists (Settings > Lists); only a department's head is chosen here. */
  shared: boolean;
}

/** The list for one kind, in the organisation's order, with how many staff use each (and, for departments, who heads it). */
export async function getStructurePage(kind: StructureKind) {
  await connection();
  const ctx = await needPa("org.settings");
  const orgId = ctx.org.id;
  const t = kind === "department" ? paDepartments : kind === "branch" ? paBranches : paDesignations;
  const link = kind === "department" ? paEmployees.departmentId : kind === "branch" ? paEmployees.branchId : paEmployees.designationId;

  const [rows, usage, people] = await Promise.all([
    db.select().from(t as typeof paDepartments).where(eq(t.orgId, orgId)).orderBy(asc(t.sortOrder), asc(t.name), asc(t.id)),
    db.select({ id: link, n: count() }).from(paEmployees).where(and(eq(paEmployees.orgId, orgId), eq(paEmployees.isActive, true))).groupBy(link),
    db.select({ id: paEmployees.id, name: paEmployees.fullName, isActive: paEmployees.isActive }).from(paEmployees).where(eq(paEmployees.orgId, orgId)).orderBy(asc(paEmployees.fullName)),
  ]);
  const used = new Map(usage.map((u) => [u.id, u.n]));
  const nameOf = new Map(people.map((p) => [p.id, p.name]));
  const items: StructureItem[] = rows.map((r) => ({
    id: r.id,
    name: r.name,
    code: "code" in r ? ((r as { code: string | null }).code ?? null) : null,
    headEmployeeId: kind === "department" ? ((r as typeof paDepartments.$inferSelect).headEmployeeId ?? null) : null,
    headName: kind === "department" && (r as typeof paDepartments.$inferSelect).headEmployeeId ? (nameOf.get((r as typeof paDepartments.$inferSelect).headEmployeeId!) ?? null) : null,
    sortOrder: r.sortOrder,
    isActive: r.isActive,
    staffCount: used.get(r.id) ?? 0,
    // ERPOne shared lists: linked to the ERP's list (Settings > Lists), or a leftover the ERP doesn't have (switched off by the sync).
    shared: Boolean((r as { erpCode?: string | null }).erpCode ?? (r as { erpId?: string | null }).erpId) || !r.isActive,
  }));
  return { kind, items, people: kind === "department" ? people : [] };
}
