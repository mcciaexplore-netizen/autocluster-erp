-- Management dashboard (Dec 2026, Module 11, part 2): the Lab card counts the reports issued in the dates chosen, so reports get an index on the
-- date they were issued. Additive only and safe to run twice: nothing existing is changed, renamed or dropped.

BEGIN;

CREATE INDEX IF NOT EXISTS "lab_reports_issued_at_idx" ON "lab_reports" ("issued_at");

COMMIT;
