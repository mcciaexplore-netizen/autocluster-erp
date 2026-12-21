-- Management dashboard (Dec 2026, Module 11, part 2): the figures management sets, Settings > Targets and budgets: a revenue target, an
-- expenditure target, or a budget (the amount allotted to a department), for a month or a financial year, for ACDRI as a whole or one
-- department; and the history of every change with its reason.
--
-- Additive only and safe to run twice: two new tables and their indexes. Nothing existing is changed, renamed or dropped. The tables start
-- EMPTY: ACDRI has not given its targets and budgets yet, and no figure is invented here; the dashboard shows "not set" until they are typed in.
-- Permissions are granted in a third file, 2026-12-dashboard-spend-permission.sql.

BEGIN;

CREATE TABLE IF NOT EXISTS "dash_figures" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"kind" text NOT NULL,
	"dept_code" text CONSTRAINT "dash_figures_dept_code_fkey" REFERENCES "departments"("code"),
	"period_kind" text NOT NULL,
	"period_start" date NOT NULL,
	"amount_paise" bigint NOT NULL,
	"narration" text DEFAULT '' NOT NULL,
	"set_by" uuid CONSTRAINT "dash_figures_set_by_fkey" REFERENCES "app_users"("id") ON DELETE SET NULL,
	"set_by_name" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "dash_figures_kind_check" CHECK ("kind" in ('REVENUE_TARGET', 'EXPENDITURE_TARGET', 'BUDGET')),
	CONSTRAINT "dash_figures_period_kind_check" CHECK ("period_kind" in ('MONTH', 'YEAR')),
	CONSTRAINT "dash_figures_amount_check" CHECK ("amount_paise" >= 0),
	CONSTRAINT "dash_figures_narration_check" CHECK (char_length("narration") <= 500)
);
CREATE UNIQUE INDEX IF NOT EXISTS "dash_figures_uq" ON "dash_figures" ("kind", coalesce("dept_code", ''), "period_kind", "period_start");
CREATE INDEX IF NOT EXISTS "dash_figures_period_idx" ON "dash_figures" ("kind", "period_start");

CREATE TABLE IF NOT EXISTS "dash_history" (
	"id" serial PRIMARY KEY NOT NULL,
	"figure_id" uuid NOT NULL,
	"action" text NOT NULL,
	"detail" text DEFAULT '' NOT NULL,
	"reason" text,
	"by_user_id" uuid CONSTRAINT "dash_history_by_user_id_fkey" REFERENCES "app_users"("id") ON DELETE SET NULL,
	"by_name" text DEFAULT '' NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE INDEX IF NOT EXISTS "dash_history_figure_idx" ON "dash_history" ("figure_id");

COMMIT;
