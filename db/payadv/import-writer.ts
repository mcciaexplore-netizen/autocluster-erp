/**
 * Saving an imported staff roster or vendor list (the rows were already checked by
 * lib/payadv/import/*). All-or-nothing: one transaction, so any failure leaves nothing behind.
 *
 * It only ever adds or updates employees / vendors of the organisation given. It never creates a
 * department, branch, designation or Recommending Authority: the ids in each row must already
 * belong to this organisation, and are checked again here.
 */
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import type { DB, Tx } from "../client";
import { UserFacingError } from "../quote-writer";
import { paAuthorities, paBranches, paDepartments, paDesignations, paEmployeeAuthorities, paEmployees, paVendors } from "../schema-payadv";
import type { StaffImportInput, StaffImportLists } from "../../lib/payadv/import/staff";
import type { VendorImportExisting, VendorImportInput } from "../../lib/payadv/import/vendors";
import { countInProgressForEmployee } from "./staff-writer";

const chunk = <T>(items: T[], size: number): T[][] => {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
};

/** Every id must belong to this organisation (a file is checked against the lists, but the writer does not trust that). */
async function assertAllInOrg(db: DB | Tx, orgId: string, table: typeof paDepartments | typeof paBranches | typeof paDesignations | typeof paAuthorities | typeof paEmployees, ids: Iterable<string>, what: string) {
  const wanted = [...new Set(ids)];
  if (!wanted.length) return;
  const t = table as typeof paDepartments;
  const found = await db.select({ id: t.id }).from(t).where(and(eq(t.orgId, orgId), inArray(t.id, wanted)));
  if (found.length !== wanted.length) throw new UserFacingError(`Some ${what} in the file could not be found. Please upload the file again.`);
}

export interface ImportResult {
  added: number;
  updated: number;
}

/**
 * For rows that would switch an active person off: how many requests still in progress depend on them
 * (the original's warn-then-confirm rule; an import has no "confirm", so such rows are reported as problems).
 */
export async function findBlockedDeactivations(db: DB | Tx, orgId: string, rows: StaffImportInput[]): Promise<Map<number, { name: string; count: number }>> {
  const blocked = new Map<number, { name: string; count: number }>();
  const off = rows.filter((r) => r.existingId && r.isActive === false);
  if (!off.length) return blocked;
  const current = await db
    .select()
    .from(paEmployees)
    .where(and(eq(paEmployees.orgId, orgId), inArray(paEmployees.id, off.map((r) => r.existingId!))));
  for (const r of off) {
    const e = current.find((c) => c.id === r.existingId);
    if (!e || !e.isActive) continue;
    const count = await countInProgressForEmployee(db, orgId, { id: e.id, fullName: e.fullName, email: e.email });
    if (count > 0) blocked.set(r.rowNo, { name: e.fullName, count });
  }
  return blocked;
}

/** Adds the new people and updates the ones already on the roster, with their authorities and reporting managers. */
export async function importStaffRows(db: DB, orgId: string, rows: StaffImportInput[]): Promise<ImportResult> {
  if (!rows.length) return { added: 0, updated: 0 };
  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`pa-staff:${orgId}`}))`);

    await assertAllInOrg(tx, orgId, paDepartments, rows.flatMap((r) => (r.departmentId ? [r.departmentId] : [])), "departments");
    await assertAllInOrg(tx, orgId, paBranches, rows.flatMap((r) => (r.branchId ? [r.branchId] : [])), "branches");
    await assertAllInOrg(tx, orgId, paDesignations, rows.flatMap((r) => (r.designationId ? [r.designationId] : [])), "designations");
    await assertAllInOrg(tx, orgId, paAuthorities, rows.flatMap((r) => r.authorityIds ?? []), "Recommending Authorities");
    await assertAllInOrg(tx, orgId, paEmployees, rows.flatMap((r) => [...(r.existingId ? [r.existingId] : []), ...(r.manager && "employeeId" in r.manager ? [r.manager.employeeId] : [])]), "staff members");

    const idOfRow = new Map<number, string>();
    const existingIds = [...new Set(rows.flatMap((r) => (r.existingId ? [r.existingId] : [])))];
    const current = new Map((existingIds.length ? await tx.select().from(paEmployees).where(and(eq(paEmployees.orgId, orgId), inArray(paEmployees.id, existingIds))) : []).map((e) => [e.id, e]));

    // New people (their reporting manager, when it is another new row, is set in the second step).
    const fresh = rows.filter((r) => !r.existingId);
    let updated = 0;
    for (const part of chunk(fresh, 200)) {
      const values = part.map((r) => {
        const id = randomUUID();
        idOfRow.set(r.rowNo, id);
        return {
          id,
          orgId,
          fullName: r.fullName,
          email: r.email ?? null,
          departmentId: r.departmentId ?? null,
          branchId: r.branchId ?? null,
          designationId: r.designationId ?? null,
          reportingManagerId: r.manager && "employeeId" in r.manager ? r.manager.employeeId : null,
          isActive: r.isActive ?? true,
        };
      });
      await tx.insert(paEmployees).values(values);
    }

    // People already on the roster: only the cells that were filled in, and only when something changes.
    for (const r of rows.filter((x) => x.existingId)) {
      const e = current.get(r.existingId!);
      if (!e) throw new UserFacingError("A staff member in the file could not be found. Please upload the file again.");
      idOfRow.set(r.rowNo, e.id);
      const patch: Partial<typeof paEmployees.$inferInsert> = {};
      if (r.fullName !== e.fullName) patch.fullName = r.fullName;
      if (r.email !== undefined && r.email !== e.email) patch.email = r.email;
      if (r.departmentId !== undefined && r.departmentId !== e.departmentId) patch.departmentId = r.departmentId;
      if (r.branchId !== undefined && r.branchId !== e.branchId) patch.branchId = r.branchId;
      if (r.designationId !== undefined && r.designationId !== e.designationId) patch.designationId = r.designationId;
      if (r.isActive !== undefined && r.isActive !== e.isActive) patch.isActive = r.isActive;
      if (r.manager && "employeeId" in r.manager && r.manager.employeeId !== e.reportingManagerId) patch.reportingManagerId = r.manager.employeeId;
      if (Object.keys(patch).length) {
        await tx.update(paEmployees).set({ ...patch, updatedAt: new Date() }).where(and(eq(paEmployees.id, e.id), eq(paEmployees.orgId, orgId)));
        updated++;
      } else if (r.authorityIds || (r.manager && "rowNo" in r.manager)) updated++;
    }

    // Reporting managers that are other rows of the same file.
    for (const r of rows) {
      if (!r.manager || !("rowNo" in r.manager)) continue;
      const me = idOfRow.get(r.rowNo);
      const boss = idOfRow.get(r.manager.rowNo);
      if (!me || !boss) throw new UserFacingError("A reporting manager in the file could not be found. Please upload the file again.");
      await tx.update(paEmployees).set({ reportingManagerId: boss, ...(r.existingId ? { updatedAt: new Date() } : {}) }).where(and(eq(paEmployees.id, me), eq(paEmployees.orgId, orgId)));
    }

    // Authorities: replaced as a whole for the rows that name any (the original's "full replace").
    const withAuthorities = rows.filter((r) => r.authorityIds?.length);
    if (withAuthorities.length) {
      await tx.delete(paEmployeeAuthorities).where(and(eq(paEmployeeAuthorities.orgId, orgId), inArray(paEmployeeAuthorities.employeeId, withAuthorities.map((r) => idOfRow.get(r.rowNo)!))));
      const links = withAuthorities.flatMap((r) => r.authorityIds!.map((authorityId, i) => ({ orgId, employeeId: idOfRow.get(r.rowNo)!, authorityId, sortOrder: i + 1 })));
      for (const part of chunk(links, 500)) await tx.insert(paEmployeeAuthorities).values(part);
    }

    // Nobody may end up reporting to themselves through others.
    const all = await tx.select({ id: paEmployees.id, boss: paEmployees.reportingManagerId }).from(paEmployees).where(eq(paEmployees.orgId, orgId));
    const bossOf = new Map(all.map((e) => [e.id, e.boss]));
    for (const e of all) {
      const seen = new Set<string>([e.id]);
      for (let at = e.boss; at; at = bossOf.get(at) ?? null) {
        if (seen.has(at)) throw new UserFacingError("The reporting managers in the file would make people report to each other. Nothing was imported.");
        seen.add(at);
      }
    }

    return { added: fresh.length, updated };
  });
}

/** Adds the new vendors and updates the ones already in the master. Never deletes. */
export async function importVendorRows(db: DB, orgId: string, rows: VendorImportInput[]): Promise<ImportResult> {
  if (!rows.length) return { added: 0, updated: 0 };
  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`pa-vendors:${orgId}`}))`);
    const existingIds = rows.flatMap((r) => (r.existingId ? [r.existingId] : []));
    const current = new Map(
      (existingIds.length ? await tx.select().from(paVendors).where(and(eq(paVendors.orgId, orgId), inArray(paVendors.id, existingIds))) : []).map((v) => [v.id, v]),
    );
    if (current.size !== new Set(existingIds).size) throw new UserFacingError("A vendor in the file could not be found. Please upload the file again.");

    const fresh = rows.filter((r) => !r.existingId);
    for (const part of chunk(fresh, 200)) {
      await tx.insert(paVendors).values(
        part.map((r) => ({
          orgId,
          companyName: r.companyName,
          contactPerson: r.contactPerson ?? null,
          contactPhone: r.contactPhone ?? null,
          address: r.address ?? null,
          email: r.email ?? null,
          gstin: r.gstin ?? null,
          udyamNumber: r.udyamNumber ?? null,
          isMsme: r.isMsme ?? false,
          isActive: r.isActive ?? true,
        })),
      );
    }

    let updated = 0;
    for (const r of rows.filter((x) => x.existingId)) {
      const v = current.get(r.existingId!)!;
      const patch: Partial<typeof paVendors.$inferInsert> = {};
      if (r.companyName !== v.companyName) patch.companyName = r.companyName;
      if (r.contactPerson !== undefined && r.contactPerson !== v.contactPerson) patch.contactPerson = r.contactPerson;
      if (r.contactPhone !== undefined && r.contactPhone !== v.contactPhone) patch.contactPhone = r.contactPhone;
      if (r.address !== undefined && r.address !== v.address) patch.address = r.address;
      if (r.email !== undefined && r.email !== v.email) patch.email = r.email;
      if (r.gstin !== undefined && r.gstin !== v.gstin) patch.gstin = r.gstin;
      if (r.udyamNumber !== undefined && r.udyamNumber !== v.udyamNumber) patch.udyamNumber = r.udyamNumber;
      if (r.isMsme !== undefined && r.isMsme !== v.isMsme) patch.isMsme = r.isMsme;
      if (r.isActive !== undefined && r.isActive !== v.isActive) patch.isActive = r.isActive;
      if (Object.keys(patch).length) {
        await tx.update(paVendors).set({ ...patch, updatedAt: new Date() }).where(and(eq(paVendors.id, v.id), eq(paVendors.orgId, orgId)));
        updated++;
      }
    }
    return { added: fresh.length, updated };
  });
}

// ---------------------------------------------------------------------------------------------
// What a file is checked against (read from the organisation, never from the browser)
// ---------------------------------------------------------------------------------------------

export async function loadStaffImportLists(db: DB | Tx, orgId: string): Promise<StaffImportLists> {
  const [departments, branches, designations, authorities, employees] = await Promise.all([
    db.select({ id: paDepartments.id, name: paDepartments.name, code: paDepartments.code, isActive: paDepartments.isActive }).from(paDepartments).where(eq(paDepartments.orgId, orgId)).orderBy(asc(paDepartments.sortOrder), asc(paDepartments.name)),
    db.select({ id: paBranches.id, name: paBranches.name, code: paBranches.code, isActive: paBranches.isActive }).from(paBranches).where(eq(paBranches.orgId, orgId)).orderBy(asc(paBranches.sortOrder), asc(paBranches.name)),
    db.select({ id: paDesignations.id, name: paDesignations.name, isActive: paDesignations.isActive }).from(paDesignations).where(eq(paDesignations.orgId, orgId)).orderBy(asc(paDesignations.sortOrder), asc(paDesignations.name)),
    db.select({ id: paAuthorities.id, name: paAuthorities.name, email: paAuthorities.email, isActive: paAuthorities.isActive }).from(paAuthorities).where(eq(paAuthorities.orgId, orgId)).orderBy(asc(paAuthorities.name)),
    db.select({ id: paEmployees.id, fullName: paEmployees.fullName, email: paEmployees.email, isActive: paEmployees.isActive, reportingManagerId: paEmployees.reportingManagerId }).from(paEmployees).where(eq(paEmployees.orgId, orgId)),
  ]);
  return { departments, branches, designations, authorities, employees };
}

export async function loadVendorImportExisting(db: DB | Tx, orgId: string): Promise<VendorImportExisting[]> {
  return db.select({ id: paVendors.id, companyName: paVendors.companyName, gstin: paVendors.gstin }).from(paVendors).where(eq(paVendors.orgId, orgId));
}
