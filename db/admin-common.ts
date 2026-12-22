/** Admin's settings (Module 10, part 1). Kept free of Next.js imports so scripts, jobs and tests can use it. */
import { eq } from "drizzle-orm";
import { reportActivity } from "../lib/auth/actor";
import type { DB, Tx } from "./client";
import { UserFacingError } from "./quote-writer";
import { admSettings, type AdmSettings } from "./schema-admin";

export const ADMIN_AREA = "Admin";

/** The settings row, made on first use (a database made from the schema alone has none). */
export async function getAdmSettings(db: DB | Tx): Promise<AdmSettings> {
  const [row] = await db.select().from(admSettings).where(eq(admSettings.id, 1));
  if (row) return row;
  await db.insert(admSettings).values({ id: 1 }).onConflictDoNothing();
  const [made] = await db.select().from(admSettings).where(eq(admSettings.id, 1));
  return made;
}

const wholeDays = (n: unknown) => typeof n === "number" && Number.isInteger(n) && n >= 1 && n <= 365;

export async function saveAdmSettings(db: DB, input: { expiryReminderFirstDays: number; expiryReminderSecondDays: number }): Promise<void> {
  const first = input.expiryReminderFirstDays;
  const second = input.expiryReminderSecondDays;
  if (!wholeDays(first) || !wholeDays(second)) throw new UserFacingError("Please enter whole days, from 1 to 365, for both reminders.");
  if (second >= first) throw new UserFacingError("The second reminder must be closer to the end of the agreement than the first: use fewer days for it.");
  await db.transaction(async (tx) => {
    const cur = await getAdmSettings(tx);
    if (cur.expiryReminderFirstDays === first && cur.expiryReminderSecondDays === second) return;
    await tx.update(admSettings).set({ expiryReminderFirstDays: first, expiryReminderSecondDays: second, updatedAt: new Date() }).where(eq(admSettings.id, 1));
    await reportActivity(tx, {
      area: ADMIN_AREA,
      action: "changed",
      summary: `Agreement-expiry reminders now go out ${first} and ${second} days before the end (were ${cur.expiryReminderFirstDays} and ${cur.expiryReminderSecondDays}).`,
      entityType: "adm_settings",
      entityId: "1",
    });
  });
}
