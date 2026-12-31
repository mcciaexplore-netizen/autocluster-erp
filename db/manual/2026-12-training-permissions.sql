-- ACDRI ERPOne, Skill Development (Module 10): the new permissions. Only adds, and is safe to run twice (a pair already there is left alone).
--   training.view      open Skill Development: Admin, Accounts and Levels 4, 5 (Skill Development department only), 10, 11, 12, 13
--   training.manage    run the programmes: Admin and Levels 4, 5 (Skill Development department only)
--   training.settings  Settings > Skill Development: Admin only
BEGIN;

INSERT INTO "role_permissions" ("role_id", "permission")
SELECT r.id, 'training.view' FROM "roles" r WHERE r.name IN ('Admin', 'Accounts') OR r.authority_level IN (4, 5, 10, 11, 12, 13)
ON CONFLICT DO NOTHING;

INSERT INTO "role_permissions" ("role_id", "permission")
SELECT r.id, 'training.manage' FROM "roles" r WHERE r.name = 'Admin' OR r.authority_level IN (4, 5)
ON CONFLICT DO NOTHING;

INSERT INTO "role_permissions" ("role_id", "permission")
SELECT r.id, 'training.settings' FROM "roles" r WHERE r.name = 'Admin'
ON CONFLICT DO NOTHING;

COMMIT;
