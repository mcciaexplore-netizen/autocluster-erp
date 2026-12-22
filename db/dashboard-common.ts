/** The Management dashboard's settings (Module 11). Kept free of Next.js imports so scripts, jobs and tests can use it. */
import { eq } from "drizzle-orm";
import { reportActivity } from "../lib/auth/actor";
import type { DB, Tx } from "./client";
import { UserFacingError } from "./quote-writer";
import { dashSettings, type DashSettings } from "./schema-dashboard";

export const DASH_AREA = "Management dashboard";

/** The settings row, made on first use (a database made from the schema alone has none). */
export async function getDashSettings(db: DB | Tx): Promise<DashSettings> {
  const [row] = await db.select().from(dashSettings).where(eq(dashSettings.id, 1));
  if (row) return row;
  await db.insert(dashSettings).values({ id: 1 }).onConflictDoNothing();
  const [made] = await db.select().from(dashSettings).where(eq(dashSettings.id, 1));
  return made;
}

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
export const monthName = (m: number) => MONTHS[m - 1] ?? String(m);

export async function saveDashSettings(db: DB, input: { fyStartMonth: number }): Promise<void> {
  const m = input.fyStartMonth;
  if (!Number.isInteger(m) || m < 1 || m > 12) throw new UserFacingError("Please choose the month the financial year starts.");
  await db.transaction(async (tx) => {
    const cur = await getDashSettings(tx);
    if (cur.fyStartMonth === m) return;
    await tx.update(dashSettings).set({ fyStartMonth: m, updatedAt: new Date() }).where(eq(dashSettings.id, 1));
    await reportActivity(tx, { area: DASH_AREA, action: "changed", summary: `The financial year now starts in ${monthName(m)} (was ${monthName(cur.fyStartMonth)}).`, entityType: "dash_settings", entityId: "1" });
  });
}
