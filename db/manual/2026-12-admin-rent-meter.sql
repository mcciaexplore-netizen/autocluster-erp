-- Admin (Jan 2027, Module 10, part 1, stage A3 fix, Issue #165): a rent bill remembers the meter readings its electricity line runs from and to.
--
-- Additive only and safe to run twice: four new empty columns on adm_rent_bills, nothing else. No row is inserted, updated or deleted, no permission is added
-- or changed, and no existing column, constraint or bill is touched. A bill made before this file has no readings kept (the columns stay empty) and is
-- billed by the old rule; a bill made after it keeps them. The next bill starts from the readings of the last RAISED bill, so a reading added or corrected
-- inside a month that is already billed never leaves units on no bill, or on two.
-- Applied by the Vercel build (db/manual runner)

BEGIN;

ALTER TABLE "adm_rent_bills" ADD COLUMN IF NOT EXISTS "meter_from_reading" numeric(14, 2);
ALTER TABLE "adm_rent_bills" ADD COLUMN IF NOT EXISTS "meter_from_on" date;
ALTER TABLE "adm_rent_bills" ADD COLUMN IF NOT EXISTS "meter_to_reading" numeric(14, 2);
ALTER TABLE "adm_rent_bills" ADD COLUMN IF NOT EXISTS "meter_to_on" date;

COMMIT;
