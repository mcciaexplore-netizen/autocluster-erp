import { bigint, check, date, foreignKey, index, integer, pgTable, serial, smallint, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { appUsers, departments } from "./schema";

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

/**
 * The figures management sets (Settings > Targets and budgets): a revenue target, an expenditure target, or a budget (the amount allotted to a
 * department). One row per kind, department (none = ACDRI as a whole) and period: a month or a whole financial year. Whole paise.
 */
export const dashFigures = pgTable(
  "dash_figures",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** REVENUE_TARGET, EXPENDITURE_TARGET or BUDGET. */
    kind: text("kind").notNull(),
    /** null: ACDRI as a whole. */
    deptCode: text("dept_code"),
    /** MONTH or YEAR (a financial year). */
    periodKind: text("period_kind").notNull(),
    /** The first day of the month, or of the financial year. */
    periodStart: date("period_start").notNull(),
    amountPaise: bigint("amount_paise", { mode: "number" }).notNull(),
    /** Why this figure was set (the reason of the latest change; every change is also in dash_history). */
    narration: text("narration").notNull().default(""),
    setBy: uuid("set_by"),
    setByName: text("set_by_name").notNull().default(""),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("dash_figures_uq").on(t.kind, sql`coalesce(${t.deptCode}, '')`, t.periodKind, t.periodStart),
    index("dash_figures_period_idx").on(t.kind, t.periodStart),
    foreignKey({ columns: [t.deptCode], foreignColumns: [departments.code], name: "dash_figures_dept_code_fkey" }),
    foreignKey({ columns: [t.setBy], foreignColumns: [appUsers.id], name: "dash_figures_set_by_fkey" }).onDelete("set null"),
    check("dash_figures_kind_check", sql`${t.kind} in ('REVENUE_TARGET', 'EXPENDITURE_TARGET', 'BUDGET')`),
    check("dash_figures_period_kind_check", sql`${t.periodKind} in ('MONTH', 'YEAR')`),
    check("dash_figures_amount_check", sql`${t.amountPaise} >= 0`),
    check("dash_figures_narration_check", sql`char_length(${t.narration}) <= 500`),
  ],
);

/** Every change to a figure, kept for good (the Activity log is cleaned up after 24 months), with the reason. */
export const dashHistory = pgTable(
  "dash_history",
  {
    id: serial("id").primaryKey(),
    /** The figure's id (or a made-up one for a figure that was removed: the id it had). */
    figureId: uuid("figure_id").notNull(),
    /** set, changed or removed. */
    action: text("action").notNull(),
    /** What the figure was and is now, in words, e.g. "Revenue target, ACDRI, 2026-27: from none to ₹1,00,00,000". */
    detail: text("detail").notNull().default(""),
    reason: text("reason"),
    byUserId: uuid("by_user_id"),
    byName: text("by_name").notNull().default(""),
    at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("dash_history_figure_idx").on(t.figureId),
    foreignKey({ columns: [t.byUserId], foreignColumns: [appUsers.id], name: "dash_history_by_user_id_fkey" }).onDelete("set null"),
  ],
);

export type DashFigure = typeof dashFigures.$inferSelect;
export type DashHistory = typeof dashHistory.$inferSelect;
