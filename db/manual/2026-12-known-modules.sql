-- Known modules (Dec 2026): the rule "a new module arrives switched off on the real ERP; only Pratik switches it on".
-- Settings > Modules keeps two lists: disabled_modules (switched off) and, new, known_modules (every module the page has
-- been saved with). On the real ERP (APP_ENV=live) a module missing from known_modules counts as off
-- (lib/modules.ts effectiveOff). The Vercel demo and Previews ignore known_modules, so they keep every module on.
-- Additive only and safe to run twice: one new column; the existing settings row gets today's 14 modules as known, so
-- nothing that is on or off today changes. A module added by a later version (Events, Attendance...) is not in this list,
-- so it arrives switched off on AWS. Run it BEFORE the new version starts.
BEGIN;
ALTER TABLE "settings" ADD COLUMN IF NOT EXISTS "known_modules" text[] DEFAULT '{}'::text[] NOT NULL;
UPDATE "settings"
SET known_modules = ARRAY['crm','customers','quotations','orders','planning','inventory','ratecard','venues','openings','payment-desk','approvals','hr','audio','meals']::text[]
WHERE known_modules = '{}'::text[];
COMMIT;
