-- ACDRI ERPOne, Purchase (Module 8): the new permissions, given to the roles that start with them. Only adds, and is safe to run twice
-- (a pair already there is left alone). An Admin changes who holds what in Settings > Roles afterwards.
--   purchase.view       see vendors, purchase requests, quotations and PCS, purchase orders and goods receipts: Admin, Manager, Store,
--                       Accounts, Viewer, HOD, and Levels 4, 5, 7, 8, 9, 10, 11, 12, 13
--   purchase.request    make purchase requests and ask for a change to an order (own departments): Admin, Manager, HOD, Levels 4, 10
--   purchase.vendors    register and keep vendors: Admin, Manager, Level 9
--   purchase.quotes     record vendor quotations and make the PCS: Admin, Manager, Level 9
--   purchase.po         make purchase orders and put them in the outbox: Admin, Manager, Level 9
--   purchase.grn        record goods received against an order: Admin, Manager, Store, Level 8
--   purchase.emergency  record an emergency goods receipt (up to the limit): Admin, Manager, Store, Levels 8, 9
--   purchase.import     import the item master from Excel: Admin, Manager, Store, Level 8
--   purchase.settings   Settings > Purchase: Admin only
BEGIN;

INSERT INTO "role_permissions" ("role_id", "permission")
SELECT r.id, 'purchase.view' FROM "roles" r
WHERE r.name IN ('Admin', 'Manager', 'Store', 'Accounts', 'Viewer', 'HOD')
   OR r.authority_level IN (4, 5, 7, 8, 9, 10, 11, 12, 13)
ON CONFLICT DO NOTHING;

INSERT INTO "role_permissions" ("role_id", "permission")
SELECT r.id, 'purchase.request' FROM "roles" r WHERE r.name IN ('Admin', 'Manager', 'HOD') OR r.authority_level IN (4, 10)
ON CONFLICT DO NOTHING;

INSERT INTO "role_permissions" ("role_id", "permission")
SELECT r.id, 'purchase.vendors' FROM "roles" r WHERE r.name IN ('Admin', 'Manager') OR r.authority_level = 9
ON CONFLICT DO NOTHING;

INSERT INTO "role_permissions" ("role_id", "permission")
SELECT r.id, 'purchase.quotes' FROM "roles" r WHERE r.name IN ('Admin', 'Manager') OR r.authority_level = 9
ON CONFLICT DO NOTHING;

INSERT INTO "role_permissions" ("role_id", "permission")
SELECT r.id, 'purchase.po' FROM "roles" r WHERE r.name IN ('Admin', 'Manager') OR r.authority_level = 9
ON CONFLICT DO NOTHING;

INSERT INTO "role_permissions" ("role_id", "permission")
SELECT r.id, 'purchase.grn' FROM "roles" r WHERE r.name IN ('Admin', 'Manager', 'Store') OR r.authority_level = 8
ON CONFLICT DO NOTHING;

INSERT INTO "role_permissions" ("role_id", "permission")
SELECT r.id, 'purchase.emergency' FROM "roles" r WHERE r.name IN ('Admin', 'Manager', 'Store') OR r.authority_level IN (8, 9)
ON CONFLICT DO NOTHING;

INSERT INTO "role_permissions" ("role_id", "permission")
SELECT r.id, 'purchase.import' FROM "roles" r WHERE r.name IN ('Admin', 'Manager', 'Store') OR r.authority_level = 8
ON CONFLICT DO NOTHING;

INSERT INTO "role_permissions" ("role_id", "permission")
SELECT r.id, 'purchase.settings' FROM "roles" r WHERE r.name = 'Admin'
ON CONFLICT DO NOTHING;

COMMIT;
