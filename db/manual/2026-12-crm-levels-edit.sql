-- ACDRI ERPOne, Issue #24 (decision 2, 19 Dec 2026): Level 2 (Quotation), Level 3 (ERP / Sales Order) and Level 11 (Finance) own CRM stages,
-- so they are given "crm.edit" and can move the enquiries in the stages they own. Only adds, and is safe to run twice (a pair already
-- there is left alone). Nothing is taken away from any role. The CRM stages and Settings > CRM still need crm.stages and settings.edit,
-- which these three levels do not have. An Admin changes who holds what in Settings > Roles afterwards.
BEGIN;

INSERT INTO "role_permissions" ("role_id", "permission")
SELECT r.id, 'crm.edit' FROM "roles" r WHERE r.authority_level IN (2, 3, 11)
ON CONFLICT DO NOTHING;

COMMIT;
