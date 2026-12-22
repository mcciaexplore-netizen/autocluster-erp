-- ACDRI ERPOne, Admin (Module 10, part 1): the permissions that start with the module, given to the roles that start with them.
-- Only adds, and is safe to run twice (a pair already there is left alone). An Admin changes who holds what in Settings > Roles afterwards.
-- A head of department (Level 4) and an Assistant Manager (Level 5) hold admin.view and admin.manage only for their own departments, so in practice
-- only the Admin department's own heads use them; the Level 10 (Admin) role is not limited to a department.
--   admin.view      open Admin and see it: Admin, Accounts, and Levels 4, 5, 10, 11, 12, 13 (the AGM and MD only see)
--   admin.manage    add and change tenants, spaces and agreements, meter readings and expenses: Admin and Levels 4, 5, 10
--   admin.rates     ask to change a rent or electricity rate (approval row 21): Admin and Level 10
--   admin.settings  Settings > Admin: Admin only
BEGIN;

INSERT INTO "role_permissions" ("role_id", "permission")
SELECT r.id, 'admin.view' FROM "roles" r WHERE r.name IN ('Admin', 'Accounts') OR r.authority_level IN (4, 5, 10, 11, 12, 13)
ON CONFLICT DO NOTHING;

INSERT INTO "role_permissions" ("role_id", "permission")
SELECT r.id, 'admin.manage' FROM "roles" r WHERE r.name = 'Admin' OR r.authority_level IN (4, 5, 10)
ON CONFLICT DO NOTHING;

INSERT INTO "role_permissions" ("role_id", "permission")
SELECT r.id, 'admin.rates' FROM "roles" r WHERE r.name = 'Admin' OR r.authority_level IN (10)
ON CONFLICT DO NOTHING;

INSERT INTO "role_permissions" ("role_id", "permission")
SELECT r.id, 'admin.settings' FROM "roles" r WHERE r.name = 'Admin'
ON CONFLICT DO NOTHING;

COMMIT;
