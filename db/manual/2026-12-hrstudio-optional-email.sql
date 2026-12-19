-- HR Studio: an employee's email becomes optional (Dec 2026, Vedshri's HR Studio update). ACDRI's staff list has people without an
-- email, and HR Studio's People import must accept them. Before, the unique index on employee emails also covered empty emails, so a
-- second person without one was refused. Now only non-empty emails must be unique (case-insensitive); two people can never share a
-- real email, exactly as before.
-- What it changes: one index of HR Studio's own schema (hrstudio.employee_email) is made again with the narrower rule. No data is
-- changed, added or removed. Safe to run twice: when the index already has the new rule it is left alone. Does nothing on a database
-- without HR Studio's schema. A NEW copy gets the new rule from 2026-12-hrstudio.sql (same line) and lib/hrstudio/database/schema.sql.
BEGIN;
DO $$ BEGIN
  IF to_regclass('hrstudio.records') IS NOT NULL THEN
    IF to_regclass('hrstudio.employee_email') IS NOT NULL AND pg_get_indexdef('hrstudio.employee_email'::regclass) NOT LIKE '%<>%' THEN
      DROP INDEX hrstudio.employee_email;
    END IF;
    CREATE UNIQUE INDEX IF NOT EXISTS employee_email ON hrstudio.records(org_id,lower(data::jsonb->>'email')) WHERE kind='employees' AND coalesce(data::jsonb->>'email','')<>'';
  END IF;
END $$;
COMMIT;
