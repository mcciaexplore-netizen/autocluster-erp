-- ACDRI ERPOne, Incubation (Module 10): the new permissions and the starting service list. Only adds, and is safe to run twice.
--   incubation.view      open Incubation: Admin, Accounts and Levels 4, 5 (Incubation, or the requests sent to their own department), 10, 11, 12, 13
--   incubation.manage    run Incubation: Admin and Levels 4, 5 (Incubation, or the requests sent to their own department)
--   incubation.money     record the security deposit: Admin, Accounts and Level 11
--   incubation.settings  Settings > Incubation: Admin only
BEGIN;

INSERT INTO "role_permissions" ("role_id", "permission")
SELECT r.id, 'incubation.view' FROM "roles" r WHERE r.name IN ('Admin', 'Accounts') OR r.authority_level IN (4, 5, 10, 11, 12, 13)
ON CONFLICT DO NOTHING;

INSERT INTO "role_permissions" ("role_id", "permission")
SELECT r.id, 'incubation.manage' FROM "roles" r WHERE r.name = 'Admin' OR r.authority_level IN (4, 5)
ON CONFLICT DO NOTHING;

INSERT INTO "role_permissions" ("role_id", "permission")
SELECT r.id, 'incubation.money' FROM "roles" r WHERE r.name IN ('Admin', 'Accounts') OR r.authority_level = 11
ON CONFLICT DO NOTHING;

INSERT INTO "role_permissions" ("role_id", "permission")
SELECT r.id, 'incubation.settings' FROM "roles" r WHERE r.name = 'Admin'
ON CONFLICT DO NOTHING;

-- The starting service list, only while the list is empty, and only for departments this database has (Admin's is ADMIN or, in older databases, ADM).
INSERT INTO "inc_categories" ("name", "dept_code")
SELECT v.name, d.code
FROM (VALUES ('Computers, internet and phones', 'IT'), ('Repairs and maintenance', 'PSM'), ('Housekeeping and security', 'ADMIN'), ('Housekeeping and security', 'ADM'), ('Prototype making', 'RPT'), ('Testing', 'ENV'), ('Design help', 'DES'), ('Training', 'SKILL'), ('Mentoring', 'INC')) AS v(name, code)
JOIN "departments" d ON d.code = v.code
WHERE NOT EXISTS (SELECT 1 FROM "inc_categories")
ON CONFLICT DO NOTHING;

COMMIT;
