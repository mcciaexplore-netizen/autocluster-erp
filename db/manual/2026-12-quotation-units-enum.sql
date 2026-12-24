-- Quotation and Rate Card units (Dec 2026, Issue #111): five more units for services.unit_type, the Rate Card's list of how a line is charged.
--
--   PER_DAY            per day
--   PER_KG             per kg
--   PER_MONTH          per month
--   FULL_CHAMBER       per full chamber
--   PER_HOUR_SAMPLES   per hour per sample (hours x samples)
--
-- Additive only and safe to run twice: it adds five values to an existing list and changes no row. It is a file of its own, apart from
-- 2026-12-quotation-rates-and-units.sql, because a value added to a list cannot be used in the same step that adds it.

ALTER TYPE "unit_type" ADD VALUE IF NOT EXISTS 'PER_DAY';
ALTER TYPE "unit_type" ADD VALUE IF NOT EXISTS 'PER_KG';
ALTER TYPE "unit_type" ADD VALUE IF NOT EXISTS 'PER_MONTH';
ALTER TYPE "unit_type" ADD VALUE IF NOT EXISTS 'FULL_CHAMBER';
ALTER TYPE "unit_type" ADD VALUE IF NOT EXISTS 'PER_HOUR_SAMPLES';
