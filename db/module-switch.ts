/**
 * Settings > Modules, read from the database you already hold (a writer, a job, a test). lib/module-switches.ts is the same
 * answer for pages and actions (one read per request); this one has no Next.js in it, so code that works on a `db`
 * can ask "is this module on?" before it starts side effects in another module (Test Request Forms, quotation notices, ...).
 */
import { eq } from "drizzle-orm";
import { approvalsEnabled } from "../lib/approvals/flags";
import { effectiveOff, isLiveCopy, type ModuleKey } from "../lib/modules";
import type { DB, Tx } from "./client";
import { settings } from "./schema";

export async function moduleIsOn(db: DB | Tx, key: ModuleKey): Promise<boolean> {
  const [row] = await db.select({ off: settings.disabledModules, known: settings.knownModules }).from(settings).where(eq(settings.id, 1));
  const off = effectiveOff(row, isLiveCopy());
  if (key === "approvals" && !approvalsEnabled()) return false;
  return !off.includes(key);
}
