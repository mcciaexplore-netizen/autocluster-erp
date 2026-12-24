-- Issue #107: ACDRI's stage sheet gives the Invoice step to Level 3 (ERP / Sales Order) AND Level 11 (Finance).
-- Needs db/manual/2026-12-project-step-owner-levels.sql first (listed before this file in ORDER.txt).
-- This UPDATES one existing row, and only when nobody changed it: the Invoice step of ACDRI's set (key 'invoice') that is still
-- exactly Level 3, with no named person and no list of levels yet. A step staff already gave other owners is not touched, and
-- running it twice changes nothing the second time. A database that never had ACDRI's project steps has no such row.
-- Run with:
--   psql "<direct connection string>" --single-transaction -v ON_ERROR_STOP=1 -f db/manual/2026-12-invoice-step-levels-3-and-11.sql

BEGIN;

UPDATE "project_stages"
SET "owner_levels" = '{3,11}'::smallint[], "updated_at" = now()
WHERE "key" = 'invoice'
  AND "owner_level" = 3
  AND "owner_user_id" IS NULL
  AND cardinality("owner_levels") = 0;

COMMIT;
