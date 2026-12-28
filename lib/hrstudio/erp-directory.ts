/** ERPOne: reads the ERP's people and departments for HR Studio's directory (see lib/hrstudio/erp-people.ts). */
import "server-only";
import { asc } from "drizzle-orm";
import { db } from "@/db";
import { appUsers, departments, designations, userDepartments } from "@/db/schema";
import type { ErpDirectory } from "./erp-people";

export async function loadErpDirectory(): Promise<ErpDirectory> {
  const [people, depts, links, titles] = await Promise.all([
    db.select().from(appUsers),
    db.select({ code: departments.code, name: departments.name, isActive: departments.isActive }).from(departments).orderBy(asc(departments.sortOrder), asc(departments.name)),
    db.select().from(userDepartments),
    db.select({ id: designations.id, name: designations.name }).from(designations),
  ]);
  const titleOf = new Map(titles.map((t) => [t.id, t.name]));
  const nameOf = new Map(depts.map((d) => [d.code, d.name]));
  const order = new Map(depts.map((d, i) => [d.code, i]));
  return {
    departments: depts.filter((d) => d.isActive).map((d) => d.name),
    people: people.map((p) => {
      const mine = p.allDepartments ? [] : links.filter((l) => l.userId === p.id).sort((a, b) => (order.get(a.deptCode) ?? 0) - (order.get(b.deptCode) ?? 0));
      return {
        erpUserId: p.id,
        name: p.fullName,
        email: p.email,
        mobile: p.mobile,
        department: mine.length ? (nameOf.get(mine[0].deptCode) ?? null) : null,
        designation: p.designationId ? (titleOf.get(p.designationId) ?? null) : null,
        joined: p.createdAt.toISOString().slice(0, 10),
        active: !p.deactivatedAt,
        keepOutOfHr: p.keepOutOfHr,
      };
    }),
  };
}

/** Brings the ERP's people into HR Studio straight away (after Settings > Users or a department changes). Never throws. */
export async function syncHrDirectory(): Promise<void> {
  const { syncHrDirectoryNow } = await import("./next-handler");
  await syncHrDirectoryNow(loadErpDirectory);
}
