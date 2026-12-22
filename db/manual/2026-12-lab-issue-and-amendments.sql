-- Lab work test reports (Dec 2026, Issues #96 and #97): who issues a report, and amendments that are reviewed and issued again.
--
-- #96: each lab department may name one "alternate authorised signatory" (Settings > Lab work), who may issue its reports besides its head.
--      The new column starts empty for every department, so only the head issues until somebody is chosen.
-- #97: the report remembers which version the customer holds (issued_amend_no); each version remembers when it was issued and when a later
--      amendment replaced it (superseded); each outbox email remembers the version it goes with.
--
-- Existing data is filled from what is already there: a report that was issued holds its current version (issued_amend_no = amend_no); its
-- versions up to that one count as issued, the earlier ones as superseded; its waiting emails go with the current version. A report open for an amendment
-- (AMENDING) keeps its issued version as the valid one. Nothing is deleted, and every fill only touches rows still empty, so a second run
-- changes nothing.
BEGIN;

ALTER TABLE "lab_dept_report_settings" ADD COLUMN IF NOT EXISTS "alternate_signatory_id" uuid;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'lab_dept_report_settings_alternate_signatory_id_app_users_id_fk') THEN
    ALTER TABLE "lab_dept_report_settings" ADD CONSTRAINT "lab_dept_report_settings_alternate_signatory_id_app_users_id_fk" FOREIGN KEY ("alternate_signatory_id") REFERENCES "public"."app_users"("id") ON DELETE set null ON UPDATE no action;
  END IF;
END $$;

ALTER TABLE "lab_reports" ADD COLUMN IF NOT EXISTS "issued_amend_no" integer;
ALTER TABLE "lab_report_versions" ADD COLUMN IF NOT EXISTS "issued_at" timestamp with time zone;
ALTER TABLE "lab_report_versions" ADD COLUMN IF NOT EXISTS "superseded_at" timestamp with time zone;
ALTER TABLE "lab_outbox" ADD COLUMN IF NOT EXISTS "amend_no" integer DEFAULT 0 NOT NULL;

UPDATE "lab_reports" SET "issued_amend_no" = "amend_no" WHERE "issued_at" IS NOT NULL AND "issued_amend_no" IS NULL;

-- Before this change an amendment of an issued report was issued at once, so every version up to the current one went to the customer; the
-- earlier ones count as superseded by the current one.
UPDATE "lab_report_versions" v SET "issued_at" = r."issued_at"
  FROM "lab_reports" r
  WHERE v."report_id" = r."id" AND r."issued_at" IS NOT NULL AND v."amend_no" <= r."issued_amend_no" AND v."issued_at" IS NULL;

UPDATE "lab_report_versions" v SET "superseded_at" = r."issued_at"
  FROM "lab_reports" r
  WHERE v."report_id" = r."id" AND r."issued_at" IS NOT NULL AND v."amend_no" < r."issued_amend_no" AND v."superseded_at" IS NULL;

UPDATE "lab_outbox" o SET "amend_no" = r."issued_amend_no"
  FROM "lab_reports" r
  WHERE o."report_id" = r."id" AND r."issued_amend_no" IS NOT NULL AND o."amend_no" = 0 AND r."issued_amend_no" <> 0 AND o."status" = 'WAITING';

COMMIT;
