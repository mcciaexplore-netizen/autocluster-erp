/** Does this person hold one of these authority levels (Settings > Organisation)? For the rule that only the AGM or the MD adjusts stock (lib/inventory/adjust-rule.ts). */
import { and, eq, inArray } from "drizzle-orm";
import type { DB, Tx } from "./client";
import { roles, userRoles } from "./schema";

export async function holdsAnyAuthorityLevel(db: DB | Tx, userId: string, levels: readonly number[]): Promise<boolean> {
  if (!levels.length) return false;
  const [r] = await db
    .select({ id: roles.id })
    .from(userRoles)
    .innerJoin(roles, eq(roles.id, userRoles.roleId))
    .where(and(eq(userRoles.userId, userId), inArray(roles.authorityLevel, [...levels])))
    .limit(1);
  return !!r;
}
