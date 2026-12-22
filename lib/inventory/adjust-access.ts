import "server-only";
import { db } from "@/db";
import { holdsAnyAuthorityLevel } from "@/db/stock-adjust-access";
import { signedInUser } from "@/lib/auth/guard";
import { STOCK_ADJUST_LEVELS } from "./adjust-rule";

/** For the pages: is the signed-in person the AGM or the MD, who alone adjust stock? The adjust action checks the same again. */
export async function mayAdjustStock(): Promise<boolean> {
  const me = await signedInUser();
  return !!me && holdsAnyAuthorityLevel(db, me.id, STOCK_ADJUST_LEVELS);
}
