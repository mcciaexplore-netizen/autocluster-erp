-- ACDRI ERPOne, Issue #79: the HR role does not see or edit the CRM, and does not open Customers (Pratik, 22 Dec 2026: only authority Levels 2, 3 and 11 edit the CRM).
--
-- THE ONLY FILE OF THIS KIND SO FAR THAT REMOVES A GRANT, and only these rows: crm.view, crm.edit and customers.view of the role that is named exactly
-- 'HR' and is one of the app's own roles (is_system). 2026-12-go-live-halls.sql, which gave them, is not edited. Nothing else is touched: no other
-- role (Levels 2, 3 and 11 keep what they have), no other permission of HR (job openings, careers applications, HR Studio, approvals, attendance),
-- and no role an admin made by hand, even one that is also called HR. A person's own departments, roles and files are not touched.
-- Safe to run twice (the second run finds nothing to remove) and in one transaction.
BEGIN;

DELETE FROM "role_permissions" rp
USING "roles" r
WHERE rp."role_id" = r."id"
  AND r."name" = 'HR'
  AND r."is_system" = true
  AND rp."permission" IN ('crm.view', 'crm.edit', 'customers.view');

COMMIT;
