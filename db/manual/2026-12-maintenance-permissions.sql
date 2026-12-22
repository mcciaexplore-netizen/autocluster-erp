-- ACDRI ERPOne, Maintenance and calibration (Module 9): the new permissions, given to the roles that start with them. Only adds, and is
-- safe to run twice (a pair already there is left alone). An Admin changes who holds what in Settings > Roles afterwards.
--   maintenance.view         see Maintenance: machines, calibration due, requests, AMCs (without their amounts and files):
--                            Admin, Manager, Planner, Store, Viewer, HOD, and Levels 4 to 10, 12 and 13
--   maintenance.equipment    add, change and retire machines (own departments for Levels 4): Admin, Manager, HOD, Levels 4, 9, 10
--   maintenance.calibration  record and void calibrations: Admin, Manager, HOD, Levels 4, 5, 9, 10
--   maintenance.request      raise maintenance and breakdown requests (own departments): Admin, Manager, HOD, Levels 4, 5, 10
--   maintenance.manage       assign, work and close requests, record downtime and preventive schedules: Admin, Manager, Store, Levels 8, 9, 10
--   maintenance.amc          AMC contracts, their amounts, files and visits: Admin, Manager, Levels 9, 10
--   maintenance.settings     Settings > Maintenance: Admin only
BEGIN;

INSERT INTO "role_permissions" ("role_id", "permission")
SELECT r.id, 'maintenance.view' FROM "roles" r
WHERE r.name IN ('Admin', 'Manager', 'Planner', 'Store', 'Viewer', 'HOD')
   OR r.authority_level IN (4, 5, 6, 7, 8, 9, 10, 12, 13)
ON CONFLICT DO NOTHING;

INSERT INTO "role_permissions" ("role_id", "permission")
SELECT r.id, 'maintenance.equipment' FROM "roles" r WHERE r.name IN ('Admin', 'Manager', 'HOD') OR r.authority_level IN (4, 9, 10)
ON CONFLICT DO NOTHING;

INSERT INTO "role_permissions" ("role_id", "permission")
SELECT r.id, 'maintenance.calibration' FROM "roles" r WHERE r.name IN ('Admin', 'Manager', 'HOD') OR r.authority_level IN (4, 5, 9, 10)
ON CONFLICT DO NOTHING;

INSERT INTO "role_permissions" ("role_id", "permission")
SELECT r.id, 'maintenance.request' FROM "roles" r WHERE r.name IN ('Admin', 'Manager', 'HOD') OR r.authority_level IN (4, 5, 10)
ON CONFLICT DO NOTHING;

INSERT INTO "role_permissions" ("role_id", "permission")
SELECT r.id, 'maintenance.manage' FROM "roles" r WHERE r.name IN ('Admin', 'Manager', 'Store') OR r.authority_level IN (8, 9, 10)
ON CONFLICT DO NOTHING;

INSERT INTO "role_permissions" ("role_id", "permission")
SELECT r.id, 'maintenance.amc' FROM "roles" r WHERE r.name IN ('Admin', 'Manager') OR r.authority_level IN (9, 10)
ON CONFLICT DO NOTHING;

INSERT INTO "role_permissions" ("role_id", "permission")
SELECT r.id, 'maintenance.settings' FROM "roles" r WHERE r.name = 'Admin'
ON CONFLICT DO NOTHING;

COMMIT;
