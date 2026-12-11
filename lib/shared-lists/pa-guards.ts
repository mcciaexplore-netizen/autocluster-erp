/**
 * ERPOne shared lists, enforced on the server for Payment Desk's own screens (lib/payadv/actions): departments, branches and
 * designations come from Settings > Lists, and an ERP user's name, email, department, branch, designation and on/off come from
 * Settings > Users. Payment Desk keeps the department head, reporting manager and Recommending Authorities.
 */
import { and, eq } from "drizzle-orm";
import type { DB } from "../../db/client";
import { UserFacingError } from "../../db/quote-writer";
import { appUsers } from "../../db/schema";
import { paBranches, paDepartments, paDesignations, paEmployees } from "../../db/schema-payadv";
import type { StaffInput, StructureInput, StructureKind } from "../payadv/masters/validation";

export const LISTS_MESSAGE = "Departments, branches and designations are the ERP's own lists. Add, rename or switch them off in Settings > Lists.";
export const PEOPLE_MESSAGE = "This person is an ERP user: change their name, email, department, branch, designation or access in Settings > Users.";

const tableOf = (kind: StructureKind) => (kind === "department" ? paDepartments : kind === "branch" ? paBranches : paDesignations) as unknown as typeof paDepartments;

async function structureRow(db: DB, orgId: string, kind: StructureKind, id: string) {
  const t = tableOf(kind);
  const [row] = (await db.select().from(t).where(and(eq(t.id, id), eq(t.orgId, orgId)))) as (typeof paDepartments.$inferSelect & { erpId?: string | null })[];
  return row ?? null;
}

const isShared = (row: (typeof paDepartments.$inferSelect & { erpId?: string | null }) | null) => !!row && (!!row.erpCode || !!row.erpId || !row.isActive);

/** Adding is refused; a shared item keeps its name, code and on/off (a department's head may change). */
export async function guardStructureSave(db: DB, orgId: string, kind: StructureKind, id: string | null, input: StructureInput): Promise<StructureInput> {
  if (!id) throw new UserFacingError(LISTS_MESSAGE);
  const row = await structureRow(db, orgId, kind, id);
  if (!row || !isShared(row)) return input;
  if (kind !== "department") throw new UserFacingError(LISTS_MESSAGE);
  const wantsActive = (input as { isActive?: boolean }).isActive;
  if ((input.name ?? "").trim().replace(/\s+/g, " ") !== row.name || (wantsActive !== undefined && wantsActive !== row.isActive)) throw new UserFacingError(LISTS_MESSAGE);
  return { ...input, name: row.name, code: row.code ?? "" } as StructureInput;
}

/** Switching on/off and moving: refused for shared items (they follow Settings > Lists). */
export async function guardStructureChange(db: DB, orgId: string, kind: StructureKind, id: string): Promise<void> {
  if (isShared(await structureRow(db, orgId, kind, id))) throw new UserFacingError(LISTS_MESSAGE);
}

/** An ERP user's shared details can't be changed here; a new staff member can't be an ERP user (they are added automatically). */
export async function guardStaffSave(db: DB, orgId: string, id: string | null, input: StaffInput): Promise<StaffInput> {
  if (!id) {
    const email = (input.email ?? "").trim().toLowerCase();
    if (email) {
      const [u] = await db.select({ id: appUsers.id }).from(appUsers).where(eq(appUsers.email, email));
      if (u) throw new UserFacingError("This email belongs to an ERP user. ERP users are added to the staff list automatically.");
    }
    return input;
  }
  const [row] = await db.select().from(paEmployees).where(and(eq(paEmployees.id, id), eq(paEmployees.orgId, orgId)));
  if (!row?.appUserId) return input;
  const wantsActive = (input as { isActive?: boolean }).isActive;
  if (wantsActive !== undefined && wantsActive !== row.isActive) throw new UserFacingError(PEOPLE_MESSAGE);
  return { ...input, fullName: row.fullName, email: row.email ?? "", departmentId: row.departmentId, branchId: row.branchId, designationId: row.designationId } as StaffInput;
}

/** On/off of an ERP user follows Settings > Users. */
export async function guardStaffActive(db: DB, orgId: string, id: string): Promise<void> {
  const [row] = await db.select({ appUserId: paEmployees.appUserId }).from(paEmployees).where(and(eq(paEmployees.id, id), eq(paEmployees.orgId, orgId)));
  if (row?.appUserId) throw new UserFacingError(PEOPLE_MESSAGE);
}
