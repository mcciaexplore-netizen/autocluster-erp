-- ACDRI ERPOne, Invoicing: who asks to cancel an invoice or a sales order, and who approves it (approval table row 5). Pratham's item 16.
-- One guarded UPDATE, nothing else. Safe to run twice.
--
--   asked by          Level 3 or Level 11            (was Levels 3, 4 and 11: the head of a department no longer asks; Level 4 is dropped)
--   first approval    the department's head AND Level 11, two different people, in either order
--                                                    (was Level 11 alone)
--   final approval    the AGM or the MD              (not changed)
--
-- The approval flow has two stages only, a first and a final one. "The department's head, then Accounts, then the AGM" is written as a
-- first stage that needs both the head and Level 11 (two different people), then the AGM or MD. Nobody approves their own request, and
-- nobody gives both the first and the final approval.
--
-- The row is changed ONLY while all three cells still hold exactly what the earlier files put there (2026-12-foundation.sql for the
-- approvers, 2026-12-invoicing-answers.sql for "asked by"). A row an admin has already edited in Settings > Organisation is never touched.
-- Requests already waiting keep the approvers they were raised with.
BEGIN;

UPDATE "approval_rules"
   SET "requested_by" = ARRAY['level:3', 'level:11']::text[],
       "first_approvers" = ARRAY['dept_head+level:11']::text[],
       "updated_at" = now()
 WHERE "key" = 'invoice_or_order_cancel'
   AND "requested_by" = ARRAY['level:3', 'level:4', 'level:11']::text[]
   AND "first_approvers" = ARRAY['level:11']::text[]
   AND "final_approvers" = ARRAY['agm', 'md']::text[];

COMMIT;
