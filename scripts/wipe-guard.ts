/**
 * wipe() empties every table. This is the last stop before that happens: it asks the database itself what it is called (not the address in .env.local,
 * which can point anywhere) and refuses unless
 *   - the name has "test" in it (the databases the tests build and drop, for example acdri_test or acdri_test_venues), or
 *   - the person typed the database's exact name to confirm (`npm run db:reset` asks for it).
 * Kept free of other imports (types only) so a unit test can load it on its own.
 */
import { sql } from "drizzle-orm";
import type { DB, Tx } from "../db/client";

/** Why this database may not be wiped, or null when it may. `confirmedName` is what the person typed, exactly as typed. */
export function wipeRefusal(databaseName: string | null | undefined, confirmedName?: string | null): string | null {
  const name = (databaseName ?? "").trim();
  if (!name) return "Refused: the name of the database could not be read, so nothing was wiped.";
  if (/test/i.test(name)) return null;
  if (confirmedName != null && confirmedName === name) return null;
  const typed = confirmedName ? ` You typed "${confirmedName}", which is not its name.` : " Its name was not typed to confirm.";
  return `Refused: the database "${name}" does not have "test" in its name.${typed} Wiping empties every table. Use npm run db:reset, which shows the database name and asks you to type it.`;
}

/** The name of the database this connection is on. */
export async function currentDatabaseName(db: DB | Tx): Promise<string> {
  const r = await db.execute<{ name: string }>(sql`select current_database() as name`);
  return String(r.rows[0]?.name ?? "");
}

/** Throws, before anything is deleted, when this database may not be wiped (see `wipeRefusal`). */
export async function assertWipeAllowed(db: DB | Tx, confirmedName?: string | null): Promise<void> {
  const problem = wipeRefusal(await currentDatabaseName(db), confirmedName);
  if (problem) throw new Error(problem);
}
