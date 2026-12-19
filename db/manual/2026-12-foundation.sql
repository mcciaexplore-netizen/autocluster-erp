-- Foundation (Dec 2026, Module 2): ACDRI's 13 authority levels, departments with their heads, the AGM and MD, the approval table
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
  ('RPT', 'Rapid Prototyping', '3D printing', 1, true, NULL),
  ('PPF', 'Prototype Production Facility', 'CNC machining and prototype production', 2, true, NULL),
  ('DES', 'Design', 'Product and tool design', 7, true, NULL),
  ('RPL', 'Rubber & Polymer Lab', 'Rubber and polymer testing', 4, true, NULL),
  ('ENV', 'Environmental Testing', 'Environmental test chambers', 3, true, NULL),
  ('EV', 'Battery & Cell Testing', 'EV battery packs, modules and cells', 6, true, NULL),
  ('BDCO', 'Business Development & Commercial Operations', 'Enquiries, quotations and sales orders', 30, false, NULL),
  ('ACC', 'Accounts', 'Accounts and finance', 31, false, 'FIN'),
  ('IT', 'IT', 'Information technology', 32, false, NULL),
  ('PSM', 'Purchase / Store / Maintenance', 'Buying, stores and maintenance', 33, false, NULL),
  ('HR', 'HR', 'People and HR', 34, false, 'HRD'),
  ('ADMIN', 'Admin', 'Office administration, halls and facilities', 35, false, 'ADM'),
  ('SKILL', 'Skill Development', 'Training programmes', 36, false, NULL),
  ('INC', 'Incubation', 'Incubation of start-ups', 37, false, NULL)
) AS v(code, name, description, sort_order, is_lab, same_as)
WHERE NOT EXISTS (SELECT 1 FROM "departments" d WHERE d.code = v.code OR lower(d.name) = lower(v.name) OR (v.same_as IS NOT NULL AND d.code = v.same_as));

-- The 13 authority levels: new roles, each with its permissions (only for a role this run creates).
WITH new_roles AS (
  INSERT INTO "roles" ("name", "description", "is_system", "scope_own_departments", "sort_order", "authority_level")
  SELECT v.name, v.description, true, v.scope_own, (SELECT coalesce(max(sort_order), 0) FROM "roles") + v.no, v.no
  FROM (VALUES
    ('Level 1: Customer Support', 'New enquiries, contacting customers and customer communication. Works in: BDCO.', false, 1),
    ('Level 2: Quotation', 'Prepares and shares quotations, negotiates them and checks feasibility, in-house or outsourced. Works in: BDCO.', false, 2),
    ('Level 3: ERP / Sales Order', 'Checks the customer''s PO against the quotation amount and makes the sales order. Works in: BDCO.', false, 3),
    ('Level 4: HOD', 'Head of department: feasibility, follows won enquiries, deadlines, purchase and stock requests, planning, machine schedule, utilisation and report approval. Works in: Own department.', true, 4),
    ('Level 5: Assistant Manager', 'Responsibility after the HOD: feasibility, follows won enquiries, deadlines, utilisation, machine schedule and report approval. Works in: Own department.', true, 5),
    ('Level 6: Execution Team', 'Sees the plan and schedule, runs the project, records output, quality checks and utilisation, and the cost of materials used. Works in: Own department.', true, 6),
    ('Level 7: Material Planning', 'Material planning and management: inward and outward dispatch. Works in: Store.', false, 7),
    ('Level 8: Store', 'Goods received (GRN) and inventory management. Works in: Store.', false, 8),
    ('Level 9: Purchase', 'All purchase management, outsourced work and its quality check, and vendor management. Works in: Purchase.', false, 9),
    ('Level 10: Admin', 'Hall bookings, purchase and maintenance requests, AMCs, rate contracts and urgent buying or service requests. Works in: Admin.', false, 10),
    ('Level 11: Finance', 'Sees sales orders; all invoices, credit and debit notes, e-invoice, GST, vendor registration, vendor payments and payments received. Works in: Accounts.', false, 11),
    ('Level 12: AGM', 'Sees everything; approves what the approval table gives to the AGM. Works in: All departments.', false, 12),
    ('Level 13: MD', 'Sees everything; approves what the approval table gives to the MD. Works in: All departments.', false, 13)
  ) AS v(name, description, scope_own, no)
  ON CONFLICT ("name") DO NOTHING
  RETURNING "id", "name"
)
INSERT INTO "role_permissions" ("role_id", "permission")
SELECT n.id, p.permission
FROM new_roles n
JOIN (VALUES
  ('Level 1: Customer Support', 'payadv.access'),
  ('Level 1: Customer Support', 'audio.use'),
  ('Level 1: Customer Support', 'approvals.use'),
  ('Level 1: Customer Support', 'hr.use'),
  ('Level 1: Customer Support', 'events.view'),
  ('Level 1: Customer Support', 'attendance.use'),
  ('Level 1: Customer Support', 'money.sale_prices'),
  ('Level 1: Customer Support', 'money.stock_costs'),
  ('Level 1: Customer Support', 'crm.view'),
  ('Level 1: Customer Support', 'crm.edit'),
  ('Level 1: Customer Support', 'customers.view'),
  ('Level 1: Customer Support', 'customers.edit'),
  ('Level 1: Customer Support', 'quotes.view'),
  ('Level 1: Customer Support', 'ratecard.view'),
  ('Level 2: Quotation', 'payadv.access'),
  ('Level 2: Quotation', 'audio.use'),
  ('Level 2: Quotation', 'approvals.use'),
  ('Level 2: Quotation', 'hr.use'),
  ('Level 2: Quotation', 'events.view'),
  ('Level 2: Quotation', 'attendance.use'),
  ('Level 2: Quotation', 'money.sale_prices'),
  ('Level 2: Quotation', 'money.stock_costs'),
  ('Level 2: Quotation', 'crm.view'),
  ('Level 2: Quotation', 'customers.view'),
  ('Level 2: Quotation', 'quotes.view'),
  ('Level 2: Quotation', 'quotes.edit'),
  ('Level 2: Quotation', 'quotes.status'),
  ('Level 2: Quotation', 'ratecard.view'),
  ('Level 2: Quotation', 'planning.view'),
  ('Level 3: ERP / Sales Order', 'payadv.access'),
  ('Level 3: ERP / Sales Order', 'audio.use'),
  ('Level 3: ERP / Sales Order', 'approvals.use'),
  ('Level 3: ERP / Sales Order', 'hr.use'),
  ('Level 3: ERP / Sales Order', 'events.view'),
  ('Level 3: ERP / Sales Order', 'attendance.use'),
  ('Level 3: ERP / Sales Order', 'money.sale_prices'),
  ('Level 3: ERP / Sales Order', 'money.stock_costs'),
  ('Level 3: ERP / Sales Order', 'crm.view'),
  ('Level 3: ERP / Sales Order', 'customers.view'),
  ('Level 3: ERP / Sales Order', 'quotes.view'),
  ('Level 3: ERP / Sales Order', 'orders.view'),
  ('Level 3: ERP / Sales Order', 'orders.po'),
  ('Level 3: ERP / Sales Order', 'planning.view'),
  ('Level 4: HOD', 'payadv.access'),
  ('Level 4: HOD', 'audio.use'),
  ('Level 4: HOD', 'approvals.use'),
  ('Level 4: HOD', 'hr.use'),
  ('Level 4: HOD', 'events.view'),
  ('Level 4: HOD', 'attendance.use'),
  ('Level 4: HOD', 'money.sale_prices'),
  ('Level 4: HOD', 'money.stock_costs'),
  ('Level 4: HOD', 'crm.view'),
  ('Level 4: HOD', 'crm.edit'),
  ('Level 4: HOD', 'customers.view'),
  ('Level 4: HOD', 'quotes.view'),
  ('Level 4: HOD', 'orders.view'),
  ('Level 4: HOD', 'planning.view'),
  ('Level 4: HOD', 'planning.book'),
  ('Level 4: HOD', 'planning.blocks'),
  ('Level 4: HOD', 'planning.operate'),
  ('Level 4: HOD', 'planning.machines'),
  ('Level 4: HOD', 'inventory.view'),
  ('Level 4: HOD', 'inventory.use'),
  ('Level 4: HOD', 'ratecard.view'),
  ('Level 4: HOD', 'insights.crm'),
  ('Level 4: HOD', 'insights.planning'),
  ('Level 4: HOD', 'insights.inventory'),
  ('Level 5: Assistant Manager', 'payadv.access'),
  ('Level 5: Assistant Manager', 'audio.use'),
  ('Level 5: Assistant Manager', 'approvals.use'),
  ('Level 5: Assistant Manager', 'hr.use'),
  ('Level 5: Assistant Manager', 'events.view'),
  ('Level 5: Assistant Manager', 'attendance.use'),
  ('Level 5: Assistant Manager', 'money.sale_prices'),
  ('Level 5: Assistant Manager', 'money.stock_costs'),
  ('Level 5: Assistant Manager', 'crm.view'),
  ('Level 5: Assistant Manager', 'crm.edit'),
  ('Level 5: Assistant Manager', 'customers.view'),
  ('Level 5: Assistant Manager', 'quotes.view'),
  ('Level 5: Assistant Manager', 'orders.view'),
  ('Level 5: Assistant Manager', 'planning.view'),
  ('Level 5: Assistant Manager', 'planning.book'),
  ('Level 5: Assistant Manager', 'planning.blocks'),
  ('Level 5: Assistant Manager', 'inventory.view'),
  ('Level 5: Assistant Manager', 'ratecard.view'),
  ('Level 5: Assistant Manager', 'insights.planning'),
  ('Level 6: Execution Team', 'payadv.access'),
  ('Level 6: Execution Team', 'audio.use'),
  ('Level 6: Execution Team', 'approvals.use'),
  ('Level 6: Execution Team', 'hr.use'),
  ('Level 6: Execution Team', 'events.view'),
  ('Level 6: Execution Team', 'attendance.use'),
  ('Level 6: Execution Team', 'money.sale_prices'),
  ('Level 6: Execution Team', 'money.stock_costs'),
  ('Level 6: Execution Team', 'orders.view'),
  ('Level 6: Execution Team', 'planning.view'),
  ('Level 6: Execution Team', 'planning.operate'),
  ('Level 6: Execution Team', 'inventory.view'),
  ('Level 6: Execution Team', 'inventory.use_own_jobs'),
  ('Level 6: Execution Team', 'ratecard.view'),
  ('Level 6: Execution Team', 'insights.planning'),
  ('Level 7: Material Planning', 'payadv.access'),
  ('Level 7: Material Planning', 'audio.use'),
  ('Level 7: Material Planning', 'approvals.use'),
  ('Level 7: Material Planning', 'hr.use'),
  ('Level 7: Material Planning', 'events.view'),
  ('Level 7: Material Planning', 'attendance.use'),
  ('Level 7: Material Planning', 'money.sale_prices'),
  ('Level 7: Material Planning', 'money.stock_costs'),
  ('Level 7: Material Planning', 'orders.view'),
  ('Level 7: Material Planning', 'planning.view'),
  ('Level 7: Material Planning', 'inventory.view'),
  ('Level 7: Material Planning', 'inventory.receive'),
  ('Level 8: Store', 'payadv.access'),
  ('Level 8: Store', 'audio.use'),
  ('Level 8: Store', 'approvals.use'),
  ('Level 8: Store', 'hr.use'),
  ('Level 8: Store', 'events.view'),
  ('Level 8: Store', 'attendance.use'),
  ('Level 8: Store', 'money.sale_prices'),
  ('Level 8: Store', 'money.stock_costs'),
  ('Level 8: Store', 'orders.view'),
  ('Level 8: Store', 'planning.view'),
  ('Level 8: Store', 'inventory.view'),
  ('Level 8: Store', 'inventory.receive'),
  ('Level 8: Store', 'inventory.use'),
  ('Level 8: Store', 'inventory.adjust'),
  ('Level 8: Store', 'inventory.count'),
  ('Level 8: Store', 'inventory.items'),
  ('Level 8: Store', 'ratecard.view'),
  ('Level 8: Store', 'insights.inventory'),
  ('Level 9: Purchase', 'payadv.access'),
  ('Level 9: Purchase', 'audio.use'),
  ('Level 9: Purchase', 'approvals.use'),
  ('Level 9: Purchase', 'hr.use'),
  ('Level 9: Purchase', 'events.view'),
  ('Level 9: Purchase', 'attendance.use'),
  ('Level 9: Purchase', 'money.sale_prices'),
  ('Level 9: Purchase', 'money.stock_costs'),
  ('Level 9: Purchase', 'orders.view'),
  ('Level 9: Purchase', 'planning.view'),
  ('Level 9: Purchase', 'inventory.view'),
  ('Level 9: Purchase', 'inventory.reorder'),
  ('Level 9: Purchase', 'inventory.suppliers'),
  ('Level 9: Purchase', 'ratecard.view'),
  ('Level 10: Admin', 'payadv.access'),
  ('Level 10: Admin', 'audio.use'),
  ('Level 10: Admin', 'approvals.use'),
  ('Level 10: Admin', 'hr.use'),
  ('Level 10: Admin', 'events.view'),
  ('Level 10: Admin', 'attendance.use'),
  ('Level 10: Admin', 'money.sale_prices'),
  ('Level 10: Admin', 'money.stock_costs'),
  ('Level 10: Admin', 'venues.view'),
  ('Level 10: Admin', 'venues.availability'),
  ('Level 10: Admin', 'venues.bookings'),
  ('Level 10: Admin', 'venues.bookings.approve'),
  ('Level 10: Admin', 'inventory.view'),
  ('Level 11: Finance', 'payadv.access'),
  ('Level 11: Finance', 'audio.use'),
  ('Level 11: Finance', 'approvals.use'),
  ('Level 11: Finance', 'hr.use'),
  ('Level 11: Finance', 'events.view'),
  ('Level 11: Finance', 'attendance.use'),
  ('Level 11: Finance', 'money.sale_prices'),
  ('Level 11: Finance', 'money.stock_costs'),
  ('Level 11: Finance', 'crm.view'),
  ('Level 11: Finance', 'customers.view'),
  ('Level 11: Finance', 'quotes.view'),
  ('Level 11: Finance', 'orders.view'),
  ('Level 11: Finance', 'orders.billing'),
  ('Level 11: Finance', 'orders.payments'),
  ('Level 11: Finance', 'orders.cancel'),
  ('Level 11: Finance', 'planning.view'),
  ('Level 11: Finance', 'inventory.view'),
  ('Level 11: Finance', 'venues.view'),
  ('Level 11: Finance', 'venues.payments.record'),
  ('Level 11: Finance', 'payadv.finance'),
  ('Level 11: Finance', 'ratecard.view'),
  ('Level 11: Finance', 'insights.orders'),
  ('Level 12: AGM', 'payadv.access'),
  ('Level 12: AGM', 'audio.use'),
  ('Level 12: AGM', 'approvals.use'),
  ('Level 12: AGM', 'hr.use'),
  ('Level 12: AGM', 'events.view'),
  ('Level 12: AGM', 'attendance.use'),
  ('Level 12: AGM', 'money.sale_prices'),
  ('Level 12: AGM', 'money.stock_costs'),
  ('Level 12: AGM', 'crm.view'),
  ('Level 12: AGM', 'customers.view'),
  ('Level 12: AGM', 'quotes.view'),
  ('Level 12: AGM', 'orders.view'),
  ('Level 12: AGM', 'planning.view'),
  ('Level 12: AGM', 'inventory.view'),
  ('Level 12: AGM', 'ratecard.view'),
  ('Level 12: AGM', 'venues.view'),
  ('Level 12: AGM', 'crm.routing.view'),
  ('Level 12: AGM', 'insights.crm'),
  ('Level 12: AGM', 'insights.orders'),
  ('Level 12: AGM', 'insights.planning'),
  ('Level 12: AGM', 'insights.inventory'),
  ('Level 12: AGM', 'approvals.view_all'),
  ('Level 13: MD', 'payadv.access'),
  ('Level 13: MD', 'audio.use'),
  ('Level 13: MD', 'approvals.use'),
  ('Level 13: MD', 'hr.use'),
  ('Level 13: MD', 'events.view'),
  ('Level 13: MD', 'attendance.use'),
  ('Level 13: MD', 'money.sale_prices'),
  ('Level 13: MD', 'money.stock_costs'),
  ('Level 13: MD', 'crm.view'),
  ('Level 13: MD', 'customers.view'),
  ('Level 13: MD', 'quotes.view'),
  ('Level 13: MD', 'orders.view'),
  ('Level 13: MD', 'planning.view'),
  ('Level 13: MD', 'inventory.view'),
  ('Level 13: MD', 'ratecard.view'),
  ('Level 13: MD', 'venues.view'),
  ('Level 13: MD', 'crm.routing.view'),
  ('Level 13: MD', 'insights.crm'),
  ('Level 13: MD', 'insights.orders'),
  ('Level 13: MD', 'insights.planning'),
  ('Level 13: MD', 'insights.inventory'),
  ('Level 13: MD', 'approvals.view_all')
) AS p(role_name, permission) ON p.role_name = n.name
ON CONFLICT DO NOTHING;

-- The Admin role gets the new permission (a pair already there is left alone).
INSERT INTO "role_permissions" ("role_id", "permission")
SELECT r.id, 'org.setup' FROM "roles" r WHERE r.name = 'Admin'
ON CONFLICT DO NOTHING;

-- The approval table: the 23 starting rows (a row already there is left alone).
INSERT INTO "approval_rules" ("key", "sort_no", "action", "requested_by", "first_approvers", "final_approvers", "note")
VALUES
  ('quote_special_rate', 1, 'Special rate or rate deviation in a quotation', ARRAY['level:4']::text[], ARRAY['agm']::text[], ARRAY['md']::text[], 'A special discount needs the MD''s approval. Other discounts are tick boxes with no approval.'),
  ('quote_revision', 2, 'Quotation revision or amendment', ARRAY['level:2']::text[], ARRAY['dept_head']::text[], ARRAY['agm', 'md']::text[], 'Only when rates are below the approved rates or the payment terms change.'),
  ('quote_supplementary', 3, 'Supplementary quotation', ARRAY['level:2']::text[], ARRAY['dept_head']::text[], ARRAY['agm', 'md']::text[], 'Same condition as a quotation revision.'),
  ('project_cancel', 4, 'Project cancellation', ARRAY['level:4']::text[], ARRAY['agm']::text[], ARRAY['md']::text[], ''),
  ('invoice_or_order_cancel', 5, 'Invoice or sales order cancellation', ARRAY['level:4']::text[], ARRAY['level:11']::text[], ARRAY['agm', 'md']::text[], ''),
  ('planning_change', 6, 'Planning change (priority, schedule)', ARRAY['level:6']::text[], ARRAY['dept_head']::text[], ARRAY['agm']::text[], ''),
  ('backdated_change', 7, 'Change after a test has started, or a backdated change', ARRAY['level:6']::text[], ARRAY['dept_head']::text[], ARRAY['agm']::text[], ''),
  ('test_report_edit', 8, 'Test report edit', ARRAY['level:6']::text[], ARRAY['dept_head']::text[], ARRAY['agm']::text[], ''),
  ('final_report_review', 9, 'Final report review', ARRAY['level:6']::text[], ARRAY['dept_assistant']::text[], ARRAY['dept_head']::text[], ''),
  ('stock_adjustment', 10, 'Stock adjustment', ARRAY['level:8']::text[], ARRAY['dept_head']::text[], ARRAY['agm']::text[], 'The first approval is the head of the department the stock belongs to.'),
  ('emergency_goods_receipt', 11, 'Emergency goods receipt', ARRAY['level:8', 'level:9']::text[], ARRAY['dept_head']::text[], ARRAY['level:11', 'agm']::text[], 'Up to the emergency goods receipt limit (a setting on this page). Final approval: Accounts or the AGM.'),
  ('purchase_request', 12, 'Purchase request', ARRAY['level:4']::text[], ARRAY['level:11']::text[], ARRAY['agm']::text[], ''),
  ('pcs', 13, 'PCS (vendor price comparison sheet)', ARRAY['level:9']::text[], ARRAY['dept_head']::text[], ARRAY['agm']::text[], ''),
  ('po_and_spend_plan', 14, 'Purchase order to a vendor and expenditure planning', ARRAY['level:9']::text[], ARRAY['dept_head', 'level:11']::text[], ARRAY['agm']::text[], 'First approval: the HOD or Accounts.'),
  ('po_amendment', 15, 'PO amendment', ARRAY['level:4']::text[], ARRAY['level:11']::text[], ARRAY['agm']::text[], ''),
  ('vendor_registration', 16, 'New vendor registration and the services they may provide', ARRAY['level:9']::text[], ARRAY['agm']::text[], ARRAY['level:11']::text[], ''),
  ('rate_contract', 17, 'Rate contract (customer or vendor)', ARRAY['level:4', 'level:9']::text[], ARRAY['agm', 'level:10+level:11']::text[], ARRAY['md']::text[], 'First approval: the AGM alone, or Admin and Accounts both. Admin alone cannot approve.'),
  ('training_program', 18, 'Training program', ARRAY['dept:SKILL']::text[], ARRAY['level:11']::text[], ARRAY['dept_head']::text[], 'Skill Development informs Admin. Final approval: the HR and Admin head.'),
  ('industrial_visit', 19, 'Industrial visit', ARRAY['dept:SKILL']::text[], ARRAY['level:10']::text[], ARRAY['agm']::text[], ''),
  ('incubation_extension', 20, 'Incubation tenure extension', ARRAY['dept:INC']::text[], ARRAY['dept_head']::text[], ARRAY['md']::text[], 'First approval: the HR and Admin head.'),
  ('rent_electricity_rate', 21, 'Rent or electricity rate change', ARRAY['level:10']::text[], ARRAY['dept_head']::text[], ARRAY['md']::text[], 'First approval: the HR and Admin head.'),
  ('hall_booking', 22, 'Hall booking', ARRAY['website', 'level:10']::text[], ARRAY['level:10']::text[], ARRAY['level:10']::text[], 'Paid website bookings confirm by themselves; pay-later and back-office bookings need Admin (Venues keeps its own approval screen).'),
  ('suspicious_party_escalation', 23, 'Escalation of a suspicious customer or vendor', ARRAY['level:4']::text[], ARRAY['agm']::text[], ARRAY['md']::text[], '')
ON CONFLICT ("key") DO NOTHING;

COMMIT;
