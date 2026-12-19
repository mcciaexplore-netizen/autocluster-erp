-- ACDRI ERPOne, Quotations (Module 4): the new permissions, given to the roles that start with them. Only adds, and is safe to run twice
-- (a pair already there is left alone). An Admin changes who holds what in Settings > Roles afterwards.
--   org.requests  every role: My approvals (see and decide the approval requests asked of them, and ask for one)
--   quotes.rates  Admin, Manager, Level 2 (Quotation) and Level 4 (HOD): customer rate cards, special rates and rate contracts
--   quotes.trf    Admin, Manager, Sales, Level 1 (Customer Support) and Level 2 (Quotation): make, send and record Test Request Forms
BEGIN;

INSERT INTO "role_permissions" ("role_id", "permission")
SELECT r.id, 'org.requests' FROM "roles" r
ON CONFLICT DO NOTHING;

INSERT INTO "role_permissions" ("role_id", "permission")
SELECT r.id, 'quotes.rates' FROM "roles" r WHERE r.name IN ('Admin', 'Manager') OR r.authority_level IN (2, 4)
ON CONFLICT DO NOTHING;

INSERT INTO "role_permissions" ("role_id", "permission")
SELECT r.id, 'quotes.trf' FROM "roles" r WHERE r.name IN ('Admin', 'Manager', 'Sales') OR r.authority_level IN (1, 2)
ON CONFLICT DO NOTHING;

COMMIT;
