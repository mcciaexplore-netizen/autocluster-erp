-- ACDRI ERPOne, Projects (Module 5): the new permissions, given to the roles that start with them. Only adds, and is safe to run twice
-- (a pair already there is left alone). An Admin changes who holds what in Settings > Roles afterwards.
--   projects.view      see the Project board, projects, timelines and plans: Admin, Manager, Sales, Accounts, Planner, Store, Viewer,
--                      HOD, and Levels 1 to 9 and 11 to 13
--   projects.edit      open a project, change its promise date, put it on hold, ask to cancel it: Admin, Manager, Sales, Levels 1, 2, 4, 5
--   projects.steps     mark project steps done or move them back (only the owner of a step, in the code): Admin, Manager, Sales, Accounts,
--                      Store, Levels 1 to 9 and 11
--   projects.plan      change a department's plan (the code also checks the person is that department's head): Admin, Manager, Level 4
--   projects.run       start a test and ask for a change to a plan: Admin, Manager, Levels 4, 5, 6
--   projects.material  record material in, challans and deliveries: Admin, Manager, Store, Levels 7 and 8
BEGIN;

INSERT INTO "role_permissions" ("role_id", "permission")
SELECT r.id, 'projects.view' FROM "roles" r
WHERE r.name IN ('Admin', 'Manager', 'Sales', 'Accounts', 'Planner', 'Store', 'Viewer', 'HOD')
   OR r.authority_level IN (1, 2, 3, 4, 5, 6, 7, 8, 9, 11, 12, 13)
ON CONFLICT DO NOTHING;

INSERT INTO "role_permissions" ("role_id", "permission")
SELECT r.id, 'projects.edit' FROM "roles" r WHERE r.name IN ('Admin', 'Manager', 'Sales') OR r.authority_level IN (1, 2, 4, 5)
ON CONFLICT DO NOTHING;

INSERT INTO "role_permissions" ("role_id", "permission")
SELECT r.id, 'projects.steps' FROM "roles" r
WHERE r.name IN ('Admin', 'Manager', 'Sales', 'Accounts', 'Store') OR r.authority_level IN (1, 2, 3, 4, 5, 6, 7, 8, 9, 11)
ON CONFLICT DO NOTHING;

INSERT INTO "role_permissions" ("role_id", "permission")
SELECT r.id, 'projects.plan' FROM "roles" r WHERE r.name IN ('Admin', 'Manager') OR r.authority_level = 4
ON CONFLICT DO NOTHING;

INSERT INTO "role_permissions" ("role_id", "permission")
SELECT r.id, 'projects.run' FROM "roles" r WHERE r.name IN ('Admin', 'Manager') OR r.authority_level IN (4, 5, 6)
ON CONFLICT DO NOTHING;

INSERT INTO "role_permissions" ("role_id", "permission")
SELECT r.id, 'projects.material' FROM "roles" r WHERE r.name IN ('Admin', 'Manager', 'Store') OR r.authority_level IN (7, 8)
ON CONFLICT DO NOTHING;

COMMIT;
