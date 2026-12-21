-- ACDRI ERPOne, Management dashboard (Module 11, part 2): the permissions that start with the module, given to the roles that start with them.
-- Only adds, and is safe to run twice (a pair already there is left alone). An Admin changes who holds what in Settings > Roles afterwards.
--   dashboard.view      open the Management dashboard (each card still follows the rights of the module it reads):
--                       Admin, Manager, HOD, Accounts, and Levels 4, 5, 11, 12, 13
--   dashboard.targets   set the targets and budgets: Admin, Accounts and Level 11 (the AGM and MD only see, as at every level)
--   dashboard.settings  Settings > Dashboard (the month the financial year starts): Admin only
BEGIN;

INSERT INTO "role_permissions" ("role_id", "permission")
SELECT r.id, 'dashboard.view' FROM "roles" r WHERE r.name IN ('Admin', 'Manager', 'HOD', 'Accounts') OR r.authority_level IN (4, 5, 11, 12, 13)
ON CONFLICT DO NOTHING;

INSERT INTO "role_permissions" ("role_id", "permission")
SELECT r.id, 'dashboard.targets' FROM "roles" r WHERE r.name IN ('Admin', 'Accounts') OR r.authority_level IN (11)
ON CONFLICT DO NOTHING;

INSERT INTO "role_permissions" ("role_id", "permission")
SELECT r.id, 'dashboard.settings' FROM "roles" r WHERE r.name = 'Admin'
ON CONFLICT DO NOTHING;

COMMIT;
