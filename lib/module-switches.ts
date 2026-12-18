/** Which modules are switched off (Settings > Modules), read once per request. Server only. */
import "server-only";
import { eq } from "drizzle-orm";
import { connection } from "next/server";
import { cache } from "react";
import { db } from "@/db";
import { settings } from "@/db/schema";
import { approvalsEnabled } from "@/lib/approvals/flags";
import { effectiveOff, isLiveCopy, type ModuleKey } from "@/lib/modules";

/** The modules switched off in Settings > Modules (plus, on the real ERP, any module never switched on there; plus Approvals when APPROVALS_ENABLED=false). */
export const switchedOffModules = cache(async (): Promise<ModuleKey[]> => {
  await connection(); // request data only: never read while prerendering (Cache Components)
  const [row] = await db.select({ off: settings.disabledModules, known: settings.knownModules }).from(settings).where(eq(settings.id, 1));
  const off = effectiveOff(row, isLiveCopy());
  return approvalsEnabled() ? off : [...new Set<ModuleKey>([...off, "approvals"])];
});

export async function moduleOn(key: ModuleKey): Promise<boolean> {
  return !(await switchedOffModules()).includes(key);
}
