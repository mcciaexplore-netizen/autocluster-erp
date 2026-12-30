-- ACDRI ERPOne, Documents and NABL (Module 11): the new permissions. Only adds, and is safe to run twice (a pair already there is left alone).
--   documents.view      open Documents & NABL (own departments' documents and the common ones): every role
--   documents.manage    manage it like the Quality Manager: Admin only
--   documents.settings  Settings > Documents: Admin only
BEGIN;

INSERT INTO "role_permissions" ("role_id", "permission")
SELECT r.id, 'documents.view' FROM "roles" r
ON CONFLICT DO NOTHING;

INSERT INTO "role_permissions" ("role_id", "permission")
SELECT r.id, 'documents.manage' FROM "roles" r WHERE r.name = 'Admin'
ON CONFLICT DO NOTHING;

INSERT INTO "role_permissions" ("role_id", "permission")
SELECT r.id, 'documents.settings' FROM "roles" r WHERE r.name = 'Admin'
ON CONFLICT DO NOTHING;

COMMIT;
