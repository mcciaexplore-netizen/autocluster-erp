-- Events permissions for the default roles of a database that already has them (a new database gets them from the code:
-- lib/auth/permissions.ts). Admin and Manager can register events; every other default role can see them.
-- Only adds; never removes; safe to run more than once. A role an Admin renamed or created is not touched: tick the
-- permissions for it in Settings > Roles.
INSERT INTO role_permissions (role_id, permission)
SELECT r.id, g.permission
FROM roles r
JOIN (VALUES
  ('Admin', 'events.view'), ('Admin', 'events.edit'),
  ('Manager', 'events.view'), ('Manager', 'events.edit'),
  ('Sales', 'events.view'), ('Accounts', 'events.view'), ('Planner', 'events.view'),
  ('Operator', 'events.view'), ('Store', 'events.view'), ('Viewer', 'events.view')
) AS g(role_name, permission) ON g.role_name = r.name
ON CONFLICT DO NOTHING;
