-- Meals (a link to the meal management app): the "Open Meals" permission, given to the Admin role as lib/auth/permissions.ts has it.
-- The two address columns (settings.meals_admin_url, settings.meals_scanner_url) come with 2026-12-shared-lists.sql.
-- Additive only, safe to run twice.
BEGIN;
INSERT INTO role_permissions (role_id, permission)
SELECT r.id, 'meals.open' FROM roles r WHERE r.name = 'Admin'
ON CONFLICT DO NOTHING;
COMMIT;
