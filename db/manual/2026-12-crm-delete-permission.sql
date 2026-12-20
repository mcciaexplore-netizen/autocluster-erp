-- ACDRI ERPOne, Issue #24 (decision 3, 20 Dec 2026): deleting an enquiry (and undoing a delete) needs its own permission, "crm.delete".
-- It is given to the Admin role here. Only adds, and is safe to run twice (a pair already there is left alone). Nothing is taken away from
-- any role: a role that could delete before keeps everything it has, but it now needs "crm.delete" to delete, which an Admin can give
-- in Settings > Roles.
BEGIN;

INSERT INTO "role_permissions" ("role_id", "permission")
SELECT r.id, 'crm.delete' FROM "roles" r WHERE r.name = 'Admin'
ON CONFLICT DO NOTHING;

COMMIT;
