-- Departments get a "Lab department" tick (Settings > Lists). Every department that already exists was made for the labs (the ERP
-- only had lab departments before the shared lists), so existing rows are ticked; new ones start as office departments.
-- Additive, safe to run more than once.
BEGIN;
ALTER TABLE departments ADD COLUMN IF NOT EXISTS is_lab boolean NOT NULL DEFAULT true;
ALTER TABLE departments ALTER COLUMN is_lab SET DEFAULT false;
COMMIT;
