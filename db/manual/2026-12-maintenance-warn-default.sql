-- ACDRI ERPOne, Maintenance (Module 9), issue #67: a machine that is out of calibration starts at "Warn", not "Off" (Pratik's rule: warn by
-- default, a setting can block). Written as a NEW file: 2026-12-maintenance-module.sql is already applied on Preview and is never edited.
--
-- Why: that file creates the settings row with the column default 'OFF', and the program only uses its own Warn default when there is no row,
-- but the SQL always makes one. So a new install started at Off while Settings > Maintenance said "Warn is the starting setting".
--
--   1. The column default becomes 'WARN' (a database made from db/fresh/erp-schema.sql or from the schema already has it).
--   2. The settings row is set to 'WARN' ONLY where it is still the untouched 'OFF': the row says Off AND nobody has ever saved
--      Settings > Maintenance (every save writes a "settings" row in mnt_history, even one that changes nothing). A person who chose Off
--      has such a row, so their choice is never changed. updated_at is not touched, so "untouched" stays true.
--
-- Safe to run twice: the second run finds nothing to change. Nothing is deleted.

BEGIN;

ALTER TABLE "mnt_settings" ALTER COLUMN "hard_block_policy" SET DEFAULT 'WARN';

UPDATE "mnt_settings"
SET "hard_block_policy" = 'WARN'
WHERE "id" = 1
  AND "hard_block_policy" = 'OFF'
  AND NOT EXISTS (SELECT 1 FROM "mnt_history" WHERE "entity_kind" = 'settings');

COMMIT;
