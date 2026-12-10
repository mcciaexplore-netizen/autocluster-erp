-- The new module permissions (Settings > Roles), given to the default roles as lib/auth/permissions.ts DEFAULT_ROLES has them.
-- Additive only: inserts into role_permissions for roles that already exist; a pair already there is left alone. Safe to run twice.
BEGIN;
INSERT INTO role_permissions (role_id, permission)
SELECT r.id, v.permission FROM (VALUES
  ('Admin', 'payadv.authority'),
  ('Admin', 'payadv.finance'),
  ('Admin', 'payadv.setup'),
  ('Admin', 'approvals.use'),
  ('Admin', 'approvals.approve'),
  ('Admin', 'approvals.final'),
  ('Admin', 'approvals.view_all'),
  ('Admin', 'approvals.setup'),
  ('Admin', 'hr.use'),
  ('Admin', 'hr.manage'),
  ('Admin', 'hr.setup'),
  ('Manager', 'approvals.use'),
  ('Manager', 'hr.use'),
  ('Manager', 'payadv.authority'),
  ('Manager', 'approvals.approve'),
  ('Manager', 'hr.manage'),
  ('Sales', 'approvals.use'),
  ('Sales', 'hr.use'),
  ('Accounts', 'approvals.use'),
  ('Accounts', 'hr.use'),
  ('Accounts', 'payadv.finance'),
  ('Planner', 'approvals.use'),
  ('Planner', 'hr.use'),
  ('Operator', 'approvals.use'),
  ('Operator', 'hr.use'),
  ('Store', 'approvals.use'),
  ('Store', 'hr.use'),
  ('Viewer', 'approvals.use'),
  ('Viewer', 'hr.use'),
  ('Viewer', 'approvals.view_all'),
  ('Marketing', 'approvals.use'),
  ('Marketing', 'hr.use'),
  ('HOD', 'approvals.use'),
  ('HOD', 'hr.use'),
  ('Venue manager', 'approvals.use'),
  ('Venue manager', 'hr.use'),
  ('Training coordinator', 'approvals.use'),
  ('Training coordinator', 'hr.use')
) AS v(role_name, permission)
JOIN roles r ON r.name = v.role_name
ON CONFLICT DO NOTHING;
COMMIT;
