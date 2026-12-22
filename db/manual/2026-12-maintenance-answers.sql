-- ACDRI ERPOne, Maintenance (Module 9): what Pratik answered after the first push. Only adds. Safe to run twice. Written as a NEW file
-- because 2026-12-maintenance-permissions.sql is already applied on Preview and is never edited.
--
--   maintenance.equipment   also Level 5 (Assistant Manager): a head of department and an Assistant Manager can both add machines and
--                           record calibrations for their own department (answer 4). The permission is limited to the person's own
--                           departments by the role, like it is for Level 4; maintenance.calibration already had Level 5.
--
-- Not in SQL: the "Warn" starting policy (answer 1) is the value a new settings row starts with in code; a Settings row that already
-- exists keeps whatever it says, and an Admin switches it in Settings > Maintenance. The request scope (own department's requests) and
-- the reminders to the department's head and Assistant Manager are code, not data.
BEGIN;

INSERT INTO "role_permissions" ("role_id", "permission")
SELECT r.id, 'maintenance.equipment' FROM "roles" r WHERE r.authority_level = 5
ON CONFLICT DO NOTHING;

COMMIT;
