-- Admin (Dec 2026, Module 10, part 1, stage A4): space-wise expenses with a month total. A record and a report only: nothing here goes on a bill.
--
-- Additive only and safe to run twice: two new tables, empty. No row is inserted, nothing existing is changed, renamed, deleted or updated, and no permission
-- is added or changed (the existing admin.view and admin.manage rights cover who sees and who enters). The list of expense heads is Admin's own and starts
-- empty. A head is never deleted (it is made inactive), an expense is never deleted (a wrong one is corrected with a reason, and the old value stays in
-- Admin's History). An expense with no space is for the whole building and is not split between spaces.
-- Applied by the Vercel build (db/manual runner)

BEGIN;

CREATE TABLE IF NOT EXISTS "adm_expense_heads" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_by" uuid CONSTRAINT "adm_expense_heads_created_by_app_users_id_fk" REFERENCES "app_users"("id") ON DELETE SET NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS "adm_expense_heads_name_key" ON "adm_expense_heads" (lower("name"));

CREATE TABLE IF NOT EXISTS "adm_expenses" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"space_id" uuid CONSTRAINT "adm_expenses_space_id_adm_spaces_id_fk" REFERENCES "adm_spaces"("id") ON DELETE RESTRICT,
	"head_id" uuid NOT NULL CONSTRAINT "adm_expenses_head_id_adm_expense_heads_id_fk" REFERENCES "adm_expense_heads"("id") ON DELETE RESTRICT,
	"spent_on" date NOT NULL,
	"amount_paise" bigint NOT NULL,
	"narration" text DEFAULT '' NOT NULL,
	"file_id" uuid CONSTRAINT "adm_expenses_file_id_files_id_fk" REFERENCES "files"("id") ON DELETE SET NULL,
	"created_by" uuid CONSTRAINT "adm_expenses_created_by_app_users_id_fk" REFERENCES "app_users"("id") ON DELETE SET NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "adm_expenses_amount_check" CHECK ("amount_paise" > 0)
);
CREATE INDEX IF NOT EXISTS "adm_expenses_spent_idx" ON "adm_expenses" ("spent_on");
CREATE INDEX IF NOT EXISTS "adm_expenses_space_idx" ON "adm_expenses" ("space_id", "spent_on");
CREATE INDEX IF NOT EXISTS "adm_expenses_head_idx" ON "adm_expenses" ("head_id");

COMMIT;
