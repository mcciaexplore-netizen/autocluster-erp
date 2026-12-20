/**
 * Writes db/manual/2026-12-foundation.sql from the lists the app itself uses (lib/auth/permissions.ts DEFAULT_ROLES for the 13 authority
 * levels, lib/org/departments.ts, lib/org/approval-table.ts), so the SQL and the code cannot drift apart:
 *   npx tsx scripts/gen-foundation-sql.ts
 * lib/org/foundation-sql.test.ts reads the file and fails if it no longer agrees with those lists. Run this again, and add a NEW file
 * (never edit one that has been applied anywhere), if a list changes after the file was applied.
 */
import { writeFileSync } from "node:fs";
import { APPROVAL_RULES } from "../lib/org/approval-table";
import { ACDRI_DEPARTMENTS } from "../lib/org/departments";
import { DEFAULT_ROLES } from "../lib/auth/permissions";

const q = (s: string) => `'${s.replace(/'/g, "''")}'`;
const arr = (a: string[]) => `ARRAY[${a.map(q).join(", ")}]::text[]`;
const levels = DEFAULT_ROLES.filter((r) => r.authorityLevel != null);

const sql = `-- Foundation (Dec 2026, Module 2): ACDRI's 13 authority levels, departments with their heads, the AGM and MD, the approval table
-- (23 actions) and the emergency goods receipt limit. Settings > Organisation edits all of it.
-- Written by scripts/gen-foundation-sql.ts from the lists the app uses (lib/org/*, DEFAULT_ROLES); lib/org/foundation-sql.test.ts
-- checks this file still agrees with them.
--
-- Additive only and safe to run twice. It adds: one column on roles (authority_level), one on settings (emergency_receipt_limit),
-- one index on activity_log (for the History pop-up), three new tables (dept_people, org_leaders, approval_rules), and rows:
-- the 13 level roles with their permissions (only when the role is new: an admin's later edits to a level are never put back),
-- ACDRI's departments that are missing, the 23 approval rows, and the new "org.setup" permission for the Admin role.
-- It changes no existing row. The people who head each department, and the AGM and MD, are NOT here: Settings > Organisation.
-- Departments: a new one is skipped when a department with the same name, or the older demo equivalent (ADM, FIN, HRD), exists.
-- There is no MET department in ACDRI's list; an existing MET is left alone (switch it off in Settings > Lists when ACDRI's data is in).
BEGIN;

ALTER TABLE "roles" ADD COLUMN IF NOT EXISTS "authority_level" smallint;
CREATE UNIQUE INDEX IF NOT EXISTS "roles_authority_level_uq" ON "roles" ("authority_level") WHERE "authority_level" IS NOT NULL;
ALTER TABLE "settings" ADD COLUMN IF NOT EXISTS "emergency_receipt_limit" integer DEFAULT 5000 NOT NULL;
CREATE INDEX IF NOT EXISTS "activity_log_entity_idx" ON "activity_log" ("entity_type", "entity_id");

CREATE TABLE IF NOT EXISTS "dept_people" (
	"dept_code" text NOT NULL,
	"user_id" uuid NOT NULL,
	"position" text NOT NULL,
	CONSTRAINT "dept_people_dept_code_user_id_position_pk" PRIMARY KEY ("dept_code", "user_id", "position")
);
CREATE TABLE IF NOT EXISTS "org_leaders" (
	"position" text NOT NULL,
	"user_id" uuid NOT NULL,
	CONSTRAINT "org_leaders_position_user_id_pk" PRIMARY KEY ("position", "user_id")
);
CREATE TABLE IF NOT EXISTS "approval_rules" (
	"key" text PRIMARY KEY NOT NULL,
	"sort_no" integer NOT NULL,
	"action" text NOT NULL,
	"requested_by" text[] DEFAULT '{}'::text[] NOT NULL,
	"first_approvers" text[] DEFAULT '{}'::text[] NOT NULL,
	"final_approvers" text[] DEFAULT '{}'::text[] NOT NULL,
	"note" text DEFAULT '' NOT NULL,
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'dept_people_dept_code_departments_code_fk') THEN
    ALTER TABLE "dept_people" ADD CONSTRAINT "dept_people_dept_code_departments_code_fk" FOREIGN KEY ("dept_code") REFERENCES "departments"("code");
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'dept_people_user_id_app_users_id_fk') THEN
    ALTER TABLE "dept_people" ADD CONSTRAINT "dept_people_user_id_app_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "app_users"("id") ON DELETE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'org_leaders_user_id_app_users_id_fk') THEN
    ALTER TABLE "org_leaders" ADD CONSTRAINT "org_leaders_user_id_app_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "app_users"("id") ON DELETE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'approval_rules_updated_by_app_users_id_fk') THEN
    ALTER TABLE "approval_rules" ADD CONSTRAINT "approval_rules_updated_by_app_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "app_users"("id") ON DELETE SET NULL;
  END IF;
END $$;

-- ACDRI's departments (see the note above about skipping equivalents).
INSERT INTO "departments" ("code", "name", "description", "sort_order", "is_active", "is_lab")
SELECT v.code, v.name, v.description, v.sort_order, true, v.is_lab
FROM (VALUES
${ACDRI_DEPARTMENTS.map((d) => `  (${q(d.code)}, ${q(d.name)}, ${q(d.description)}, ${d.sortOrder}, ${d.isLab}, ${d.sameAs ? q(d.sameAs) : "NULL"})`).join(",\n")}
) AS v(code, name, description, sort_order, is_lab, same_as)
WHERE NOT EXISTS (SELECT 1 FROM "departments" d WHERE d.code = v.code OR lower(d.name) = lower(v.name) OR (v.same_as IS NOT NULL AND d.code = v.same_as));

-- The 13 authority levels: new roles, each with its permissions (only for a role this run creates).
WITH new_roles AS (
  INSERT INTO "roles" ("name", "description", "is_system", "scope_own_departments", "sort_order", "authority_level")
  SELECT v.name, v.description, true, v.scope_own, (SELECT coalesce(max(sort_order), 0) FROM "roles") + v.no, v.no
  FROM (VALUES
${levels.map((r) => `    (${q(r.name)}, ${q(r.description)}, ${r.scopeOwnDepartments}, ${r.authorityLevel})`).join(",\n")}
  ) AS v(name, description, scope_own, no)
  ON CONFLICT ("name") DO NOTHING
  RETURNING "id", "name"
)
INSERT INTO "role_permissions" ("role_id", "permission")
SELECT n.id, p.permission
FROM new_roles n
JOIN (VALUES
${levels.flatMap((r) => r.permissions.map((p) => `  (${q(r.name)}, ${q(p)})`)).join(",\n")}
) AS p(role_name, permission) ON p.role_name = n.name
ON CONFLICT DO NOTHING;

-- The Admin role gets the new permission (a pair already there is left alone).
INSERT INTO "role_permissions" ("role_id", "permission")
SELECT r.id, 'org.setup' FROM "roles" r WHERE r.name = 'Admin'
ON CONFLICT DO NOTHING;

-- The approval table: the 23 starting rows (a row already there is left alone).
INSERT INTO "approval_rules" ("key", "sort_no", "action", "requested_by", "first_approvers", "final_approvers", "note")
VALUES
${APPROVAL_RULES.map((r) => `  (${q(r.key)}, ${r.no}, ${q(r.action)}, ${arr(r.requestedBy)}, ${arr(r.first)}, ${arr(r.final)}, ${q(r.note)})`).join(",\n")}
ON CONFLICT ("key") DO NOTHING;

COMMIT;
`;

writeFileSync("db/manual/2026-12-foundation.sql", sql);
console.log(`Wrote db/manual/2026-12-foundation.sql: ${levels.length} levels, ${levels.reduce((n, r) => n + r.permissions.length, 0)} level permissions, ${ACDRI_DEPARTMENTS.length} departments, ${APPROVAL_RULES.length} approval rows.`);
