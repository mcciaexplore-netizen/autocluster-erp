-- ACDRI ERPOne, Lab work (Module 6): the new permissions, given to the roles that start with them. Only adds, and is safe to run twice
-- (a pair already there is left alone). An Admin changes who holds what in Settings > Roles afterwards.
--   lab.view         see feasibility forms, job cards, data sheets and test reports: Admin, Manager, Sales, Accounts, Planner, Store, Viewer,
--                    HOD, and Levels 1 to 9 and 11 to 13
--   lab.feasibility  fill in and check feasibility forms: Admin, Manager, HOD, Levels 2, 4, 5, 6
--   lab.prepare      prepare job cards, data sheets and test reports: Admin, Manager, HOD, Levels 4, 6
--   lab.review       check a feasibility form, job card or data sheet: Admin, Manager, HOD, Levels 4, 5
--   lab.authorise    approve a feasibility form, job card or data sheet, reopen a job card for rework, issue amendments: Admin, Manager, HOD, Level 4
--   lab.send         issue a test report and send it through the outbox: Admin, Manager, Levels 1, 4
--   lab.settings     Settings > Lab work: Admin only
BEGIN;

INSERT INTO "role_permissions" ("role_id", "permission")
SELECT r.id, 'lab.view' FROM "roles" r
WHERE r.name IN ('Admin', 'Manager', 'Sales', 'Accounts', 'Planner', 'Store', 'Viewer', 'HOD')
   OR r.authority_level IN (1, 2, 3, 4, 5, 6, 7, 8, 9, 11, 12, 13)
ON CONFLICT DO NOTHING;

INSERT INTO "role_permissions" ("role_id", "permission")
SELECT r.id, 'lab.feasibility' FROM "roles" r WHERE r.name IN ('Admin', 'Manager', 'HOD') OR r.authority_level IN (2, 4, 5, 6)
ON CONFLICT DO NOTHING;

INSERT INTO "role_permissions" ("role_id", "permission")
SELECT r.id, 'lab.prepare' FROM "roles" r WHERE r.name IN ('Admin', 'Manager', 'HOD') OR r.authority_level IN (4, 6)
ON CONFLICT DO NOTHING;

INSERT INTO "role_permissions" ("role_id", "permission")
SELECT r.id, 'lab.review' FROM "roles" r WHERE r.name IN ('Admin', 'Manager', 'HOD') OR r.authority_level IN (4, 5)
ON CONFLICT DO NOTHING;

INSERT INTO "role_permissions" ("role_id", "permission")
SELECT r.id, 'lab.authorise' FROM "roles" r WHERE r.name IN ('Admin', 'Manager', 'HOD') OR r.authority_level = 4
ON CONFLICT DO NOTHING;

INSERT INTO "role_permissions" ("role_id", "permission")
SELECT r.id, 'lab.send' FROM "roles" r WHERE r.name IN ('Admin', 'Manager') OR r.authority_level IN (1, 4)
ON CONFLICT DO NOTHING;

INSERT INTO "role_permissions" ("role_id", "permission")
SELECT r.id, 'lab.settings' FROM "roles" r WHERE r.name = 'Admin'
ON CONFLICT DO NOTHING;

COMMIT;
