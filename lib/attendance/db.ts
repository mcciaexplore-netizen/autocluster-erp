import "server-only";
import { db } from "@/db";

/** The ERP's database. Attendance keeps its own att_* tables in it (db/schema-attendance.ts). */
export { db };

/** db.execute() returns `{ rows }` on both production drivers; some return the array directly. */
export function rowsOf<T>(res: unknown): T[] {
  if (Array.isArray(res)) return res as T[];
  return ((res as { rows?: T[] } | null)?.rows ?? []) as T[];
}
