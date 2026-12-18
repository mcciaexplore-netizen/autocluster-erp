-- ERPOne: shared lists (Settings > Lists), module switches (Settings > Modules) and Meals links (Settings > Meals).
-- Additive only: new tables, new nullable / defaulted columns, new unique constraints on the new (empty) link columns.
BEGIN;

ALTER TABLE departments ADD COLUMN IF NOT EXISTS is_active boolean NOT NULL DEFAULT true;

CREATE TABLE IF NOT EXISTS branches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CONSTRAINT branches_name_unique UNIQUE,
  code text,
  sort_order integer NOT NULL DEFAULT 0,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamp with time zone NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS designations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CONSTRAINT designations_name_unique UNIQUE,
  sort_order integer NOT NULL DEFAULT 0,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamp with time zone NOT NULL DEFAULT now()
);

ALTER TABLE app_users ADD COLUMN IF NOT EXISTS branch_id uuid;
ALTER TABLE app_users ADD CONSTRAINT app_users_branch_id_branches_id_fk FOREIGN KEY (branch_id) REFERENCES branches(id);
ALTER TABLE app_users ADD COLUMN IF NOT EXISTS designation_id uuid;
ALTER TABLE app_users ADD CONSTRAINT app_users_designation_id_designations_id_fk FOREIGN KEY (designation_id) REFERENCES designations(id);

ALTER TABLE settings ADD COLUMN IF NOT EXISTS disabled_modules text[] NOT NULL DEFAULT '{}'::text[];
ALTER TABLE settings ADD COLUMN IF NOT EXISTS meals_admin_url text;
ALTER TABLE settings ADD COLUMN IF NOT EXISTS meals_scanner_url text;

ALTER TABLE pa_departments ADD COLUMN IF NOT EXISTS erp_code text;
ALTER TABLE pa_departments ADD CONSTRAINT pa_departments_erp_code_departments_code_fk FOREIGN KEY (erp_code) REFERENCES departments(code);
ALTER TABLE pa_departments ADD CONSTRAINT pa_departments_org_erp UNIQUE (org_id, erp_code);
ALTER TABLE pa_branches ADD COLUMN IF NOT EXISTS erp_id uuid;
ALTER TABLE pa_branches ADD CONSTRAINT pa_branches_erp_id_branches_id_fk FOREIGN KEY (erp_id) REFERENCES branches(id);
ALTER TABLE pa_branches ADD CONSTRAINT pa_branches_org_erp UNIQUE (org_id, erp_id);
ALTER TABLE pa_designations ADD COLUMN IF NOT EXISTS erp_id uuid;
ALTER TABLE pa_designations ADD CONSTRAINT pa_designations_erp_id_designations_id_fk FOREIGN KEY (erp_id) REFERENCES designations(id);
ALTER TABLE pa_designations ADD CONSTRAINT pa_designations_org_erp UNIQUE (org_id, erp_id);
ALTER TABLE pa_employees ADD COLUMN IF NOT EXISTS app_user_id uuid;
ALTER TABLE pa_employees ADD CONSTRAINT pa_employees_app_user_id_app_users_id_fk FOREIGN KEY (app_user_id) REFERENCES app_users(id);
ALTER TABLE pa_employees ADD CONSTRAINT pa_employees_org_user UNIQUE (org_id, app_user_id);
ALTER TABLE pa_vendors ADD COLUMN IF NOT EXISTS inv_supplier_id uuid;
ALTER TABLE pa_vendors ADD CONSTRAINT pa_vendors_inv_supplier_id_inv_suppliers_id_fk FOREIGN KEY (inv_supplier_id) REFERENCES inv_suppliers(id);
ALTER TABLE pa_vendors ADD CONSTRAINT pa_vendors_org_supplier UNIQUE (org_id, inv_supplier_id);

COMMIT;
