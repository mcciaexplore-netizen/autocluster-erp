import { check, integer, pgTable, smallint, timestamp } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";

/**
 * ERPOne Module 11, part 2: the Management dashboard. Every table here is prefixed dash_. The dashboard only reads other modules' data (each card
 * calls that module's own rules for who may see what); what it keeps itself is its settings, and, in later files, the targets and budgets.
 */

/** Settings > Dashboard: one row. */
export const dashSettings = pgTable(
  "dash_settings",
  {
    id: smallint("id").primaryKey().default(1),
    /** The month the financial year starts (1 to 12): April for India's financial year. Quarters, half-years and the year follow it. */
    fyStartMonth: integer("fy_start_month").notNull().default(4),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [check("dash_settings_one_row", sql`${t.id} = 1`), check("dash_settings_fy_month_check", sql`${t.fyStartMonth} between 1 and 12`)],
);

export type DashSettings = typeof dashSettings.$inferSelect;
