-- ACDRI ERPOne, CRM: a contact added by the website or an import is a NEW contact; when it looks like an existing one (same company and
-- name, phone or email) it is marked "possible match" for staff to merge or clear. Only adds, and is safe to run twice.
BEGIN;

ALTER TABLE "crm_contacts" ADD COLUMN IF NOT EXISTS "possible_match_of" uuid REFERENCES "crm_contacts"("id") ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS "crm_contacts_match_idx" ON "crm_contacts" ("possible_match_of") WHERE "possible_match_of" IS NOT NULL;

COMMIT;
