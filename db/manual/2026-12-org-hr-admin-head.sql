-- Issue #31: "HR & Admin head" is an approval role given to a person in Settings > Organisation, not "the head of the asking department".
-- Approval-table rows 18 (final), 20 (first) and 21 (first) were seeded as dept_head by 2026-12-foundation.sql. This moves ONLY those three
-- cells to the new hr_admin_head code, and only where the cell still holds exactly the seeded value: a row somebody has already changed on
-- the Organisation page is left alone. Safe to run twice (the second run finds nothing that still equals the seeded value).
-- NOTE: this file is a change of three existing cells (UPDATE), not an addition. The person who holds the role is NOT set here: an Admin
-- chooses them in Settings > Organisation (no name is written in any file). Until then the page shows a warning.
BEGIN;

UPDATE "approval_rules"
   SET "final_approvers" = ARRAY['hr_admin_head']::text[], "updated_at" = now()
 WHERE "key" = 'training_program' AND "final_approvers" = ARRAY['dept_head']::text[];

UPDATE "approval_rules"
   SET "first_approvers" = ARRAY['hr_admin_head']::text[], "updated_at" = now()
 WHERE "key" IN ('incubation_extension', 'rent_electricity_rate') AND "first_approvers" = ARRAY['dept_head']::text[];

COMMIT;
