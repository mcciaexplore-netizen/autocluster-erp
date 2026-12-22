import { check, integer, pgTable, smallint, timestamp } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";

/**
 * ERPOne Module 10, part 1: Admin. Every table here is prefixed adm_. This file starts with the module's settings; the tenants, spaces, agreements,
 * rates, expenses, bills and maintenance requests are added by later stages, each with its own file in db/manual.
 */

/** Settings > Admin: one row. */
export const admSettings = pgTable(
  "adm_settings",
  {
    id: smallint("id").primaryKey().default(1),
    /** The first reminder that an agreement is about to end, this many days before its end (the Admin department is told). */
    expiryReminderFirstDays: integer("expiry_reminder_first_days").notNull().default(60),
    /** The second, closer reminder: always fewer days before the end than the first. */
    expiryReminderSecondDays: integer("expiry_reminder_second_days").notNull().default(30),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check("adm_settings_one_row", sql`${t.id} = 1`),
    check(
      "adm_settings_reminder_days_check",
      sql`${t.expiryReminderFirstDays} between 1 and 365 and ${t.expiryReminderSecondDays} between 1 and 365 and ${t.expiryReminderSecondDays} < ${t.expiryReminderFirstDays}`,
    ),
  ],
);

export type AdmSettings = typeof admSettings.$inferSelect;
