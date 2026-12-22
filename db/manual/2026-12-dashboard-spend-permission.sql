-- ACDRI ERPOne, Management dashboard (Module 11, part 2): who sees what has been SPENT.
--   dashboard.view_spend   see Purchase spend (what the Payment Desk has paid through the Purchase links, shown as totals only: never an
--                          advice) and the budgets and expenditure targets next to it: Admin, Accounts, and Levels 11, 12, 13
-- Only adds, and is safe to run twice (a pair already there is left alone). An Admin changes who holds it in Settings > Roles afterwards.
BEGIN;

INSERT INTO "role_permissions" ("role_id", "permission")
SELECT r.id, 'dashboard.view_spend' FROM "roles" r WHERE r.name IN ('Admin', 'Accounts') OR r.authority_level IN (11, 12, 13)
ON CONFLICT DO NOTHING;

COMMIT;
