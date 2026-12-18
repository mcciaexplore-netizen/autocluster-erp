-- Recruitment permissions for the default roles of a database that already has them (a new database gets them from the code:
-- lib/auth/permissions.ts). Only Admin gets them: recruitment.use (opens Recruitment; a department manager sees their own departments) and
-- recruitment.admin (HR: every department, plus Settings). No other default role gets either: hiring is not for everyone.
-- Only adds; never removes; safe to run more than once. A role an Admin created or renamed is not touched: tick the permissions for it in
-- Settings > Roles (area "Recruitment"). To make someone HR, give them a role that has "recruitment.admin"; to make someone a department
-- manager, give them a role that has "recruitment.use" and add them in Recruitment > Settings > Department managers.
INSERT INTO role_permissions (role_id, permission)
SELECT r.id, g.permission
FROM roles r
JOIN (VALUES
  ('Admin', 'recruitment.use'), ('Admin', 'recruitment.admin')
) AS g(role_name, permission) ON g.role_name = r.name
ON CONFLICT DO NOTHING;
