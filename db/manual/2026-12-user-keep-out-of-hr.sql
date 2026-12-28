-- Issue #90: an ERP account (for example the system Admin sign-in) can be marked "Not an employee" in Settings > Users: HR Studio's
-- sync stops creating or changing an employee record for it, and the HR overview leaves it out. Nothing is deleted or updated here.
-- Additive only, safe to run twice: one new column on app_users. false (the default) = the person is an employee, as before;
-- every existing row gets false, so nothing changes for anyone until an Admin switches it on.
-- Applied by the Vercel build (db/manual runner)

ALTER TABLE "app_users" ADD COLUMN IF NOT EXISTS "keep_out_of_hr" boolean DEFAULT false NOT NULL;
