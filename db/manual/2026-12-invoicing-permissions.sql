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
--   invoicing.override  go past a PO balance or a credit note limit, with a reason: Admin, Level 11
--
-- The approval table is NOT touched. Row 5 (cancel an invoice or sales order) still says "asked by Level 4"; Levels 3 and 11 ask from
-- Invoicing, which checks invoicing.cancel and the department itself (db/invoicing-doc-writer.ts, db/invoicing-so-writer.ts).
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

INSERT INTO "role_permissions" ("role_id", "permission")
SELECT r.id, 'invoicing.override' FROM "roles" r WHERE r.name = 'Admin' OR r.authority_level = 11
ON CONFLICT DO NOTHING;

COMMIT;
