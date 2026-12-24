-- ACDRI quotations: two rates and a unit for each facility (Dec 2026, Issues #113 and #114).
--
-- Part 1, adds only (new empty columns, nothing else touched):
--   quote_facilities.rate_msme     the MSME rate of a facility; the existing rate_per_hour stays and is now the OEM rate (OEM, Tier 1, Tier 2)
--   quote_facilities.unit_code     the unit both rates are per (per hour, per sample, per cc, ...); empty means per hour
--   quotation_items.unit_code      the unit a quotation line was charged in; empty on every line saved before, which was per hour
--   quotations.rate_kind           "MSME" or "OEM": the list rate a quotation was made at; empty on every quotation saved before
--
-- Part 2, fills the new facility columns from the Rate Card (services), for the facilities that have a Rate Card line of the same
-- department and the same name (ignoring capital letters and extra spaces). It UPDATES rows that exist, so it was shown to Vedshri first:
--   - rate_msme is filled from services.rate_msme, only where the facility has none yet
--   - unit_code is filled from services.unit_type, only where the facility has none yet
-- and, for both, only where the facility's own rate (rate_per_hour, the OEM rate) equals that Rate Card line's own non-MSME rate (rate_oem):
-- where the two differ (or the facility has no rate), the Rate Card line is not taken to be the same thing and rate_msme and unit_code stay
-- empty, so the facility reads per hour as before.
-- A facility whose name matches more than one Rate Card line of its department is left alone (it would be a guess), and so is every
-- facility without a Rate Card line. Rates already typed are never replaced, rate_per_hour (the OEM rate) is not touched, and a second
-- run changes nothing. Saved quotations, their lines and their rates are not touched.
BEGIN;

ALTER TABLE "quote_facilities" ADD COLUMN IF NOT EXISTS "rate_msme" numeric(14, 2);
ALTER TABLE "quote_facilities" ADD COLUMN IF NOT EXISTS "unit_code" text;
ALTER TABLE "quotation_items" ADD COLUMN IF NOT EXISTS "unit_code" text;
ALTER TABLE "quotations" ADD COLUMN IF NOT EXISTS "rate_kind" text;

UPDATE "quote_facilities" f
   SET "rate_msme" = m."rate_msme"
  FROM (
    SELECT "dept_code", lower(btrim("name")) AS k, min("rate_msme") AS "rate_msme", min("rate_oem") AS "rate_oem"
      FROM "services"
     GROUP BY "dept_code", lower(btrim("name"))
    HAVING count(*) = 1
  ) m
 WHERE m."dept_code" = f."dept_code" AND m.k = lower(btrim(f."name")) AND f."rate_msme" IS NULL AND f."rate_per_hour" = m."rate_oem";

UPDATE "quote_facilities" f
   SET "unit_code" = m."unit_code"
  FROM (
    SELECT "dept_code", lower(btrim("name")) AS k, min("unit_type"::text) AS "unit_code", min("rate_oem") AS "rate_oem"
      FROM "services"
     GROUP BY "dept_code", lower(btrim("name"))
    HAVING count(*) = 1
  ) m
 WHERE m."dept_code" = f."dept_code" AND m.k = lower(btrim(f."name")) AND f."unit_code" IS NULL AND f."rate_per_hour" = m."rate_oem";

COMMIT;
