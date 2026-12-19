-- ACDRI ERPOne, CRM: the limited customer list (permission crm.customer_list), for Skill Development and anyone who only looks up
-- companies and their contact people. Only adds, and is safe to run twice.
-- The ERP Admin role gets the new permission (a pair already there is left alone). Nobody else is given it here:
-- an Admin ticks "See the customer list only" on a role in Settings > Roles, and gives that role to the people who need it.
BEGIN;

INSERT INTO "role_permissions" ("role_id", "permission")
SELECT r.id, 'crm.customer_list' FROM "roles" r WHERE r.name = 'Admin'
ON CONFLICT DO NOTHING;

COMMIT;
