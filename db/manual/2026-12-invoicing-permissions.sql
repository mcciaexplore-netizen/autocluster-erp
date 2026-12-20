-- ACDRI ERPOne, Invoicing (Module 7): the new permissions, given to the roles that start with them. Only adds, and is safe to run twice
-- (a pair already there is left alone). An Admin changes who holds what in Settings > Roles afterwards.
--   invoicing.view      see sales orders, invoices, notes, payments received and dues: Admin, Manager, Sales, Accounts, Viewer, HOD,
--                       and Levels 3, 4, 11, 12, 13
--   invoicing.so        make and change sales orders, track purchase orders: Admin, Manager, Level 3
--   invoicing.raise     make and raise proforma and tax invoices, send an invoice with its test reports: Admin, Manager, Accounts, Levels 3, 11
--   invoicing.notes     credit and debit notes: Admin, Manager, Accounts, Level 11
--   invoicing.einvoice  e-invoice details of a raised invoice: Admin, Accounts, Level 11
--   invoicing.payments  payments received, dues, reminders: Admin, Manager, Accounts, Level 11
--   invoicing.cancel    ask to cancel a sales order or an invoice: Admin, Manager, Accounts, HOD, Levels 3, 4, 11
--   invoicing.settings  Settings > Invoicing: Admin, Accounts, Level 11
--
-- ONE existing cell is also changed (an UPDATE, not an addition), as Pratik and Vedshri decided on 20 Dec 2026: row 5 of the approval table
-- (invoice or sales order cancellation) may now be asked for by Level 3 and Level 11 as well as Level 4. Only the "who may ask" cell of
-- that row, and only where it still holds exactly the seeded value: a row somebody has already changed in Settings > Organisation is left
-- alone. Who approves (Level 11, then the AGM and the MD) is not touched.
BEGIN;

INSERT INTO "role_permissions" ("role_id", "permission")
SELECT r.id, 'invoicing.view' FROM "roles" r
WHERE r.name IN ('Admin', 'Manager', 'Sales', 'Accounts', 'Viewer', 'HOD')
   OR r.authority_level IN (3, 4, 11, 12, 13)
ON CONFLICT DO NOTHING;

INSERT INTO "role_permissions" ("role_id", "permission")
SELECT r.id, 'invoicing.so' FROM "roles" r WHERE r.name IN ('Admin', 'Manager') OR r.authority_level = 3
ON CONFLICT DO NOTHING;

INSERT INTO "role_permissions" ("role_id", "permission")
SELECT r.id, 'invoicing.raise' FROM "roles" r WHERE r.name IN ('Admin', 'Manager', 'Accounts') OR r.authority_level IN (3, 11)
ON CONFLICT DO NOTHING;

INSERT INTO "role_permissions" ("role_id", "permission")
SELECT r.id, 'invoicing.notes' FROM "roles" r WHERE r.name IN ('Admin', 'Manager', 'Accounts') OR r.authority_level = 11
ON CONFLICT DO NOTHING;

INSERT INTO "role_permissions" ("role_id", "permission")
SELECT r.id, 'invoicing.einvoice' FROM "roles" r WHERE r.name IN ('Admin', 'Accounts') OR r.authority_level = 11
ON CONFLICT DO NOTHING;

INSERT INTO "role_permissions" ("role_id", "permission")
SELECT r.id, 'invoicing.payments' FROM "roles" r WHERE r.name IN ('Admin', 'Manager', 'Accounts') OR r.authority_level = 11
ON CONFLICT DO NOTHING;

INSERT INTO "role_permissions" ("role_id", "permission")
SELECT r.id, 'invoicing.cancel' FROM "roles" r WHERE r.name IN ('Admin', 'Manager', 'Accounts', 'HOD') OR r.authority_level IN (3, 4, 11)
ON CONFLICT DO NOTHING;

INSERT INTO "role_permissions" ("role_id", "permission")
SELECT r.id, 'invoicing.settings' FROM "roles" r WHERE r.name IN ('Admin', 'Accounts') OR r.authority_level = 11
ON CONFLICT DO NOTHING;

UPDATE "approval_rules"
   SET "requested_by" = ARRAY['level:4', 'level:3', 'level:11']::text[], "updated_at" = now()
 WHERE "key" = 'invoice_or_order_cancel' AND "requested_by" = ARRAY['level:4']::text[];

COMMIT;
