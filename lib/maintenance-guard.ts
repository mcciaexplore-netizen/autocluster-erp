/**
 * Department limits for Maintenance's server actions and loaders (not a "use server" file, so it can export helpers). A scoped permission
 * (maintenance.equipment, .calibration, .request) only works on the machines of the person's own departments.
 */
import "server-only";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { mntEquipment } from "@/db/schema";
import { UserFacingError } from "@/db/quote-writer";
import { can } from "@/lib/auth/can";
import type { CurrentUser } from "@/lib/auth/current-user";
import { denyMessage } from "@/lib/auth/guard";
import type { Permission } from "@/lib/auth/permissions";

/** Refuses, in plain words, when the permission does not cover this department. */
export function inDept(me: CurrentUser, perm: Permission, dept: string | null | undefined): void {
  if (dept === undefined || dept === null) throw new UserFacingError("This could not be found. It may have been removed.");
  if (!can(me, perm, { dept })) throw new UserFacingError(denyMessage(perm, dept));
}

/** The department of a machine, or undefined when there is no such machine. */
export async function machineDept(id: string): Promise<string | undefined> {
  const [m] = await db.select({ d: mntEquipment.deptCode }).from(mntEquipment).where(eq(mntEquipment.id, id));
  return m?.d;
}
