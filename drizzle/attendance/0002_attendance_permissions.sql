-- Attendance permissions for the default roles of a database that already has them (a new database gets them from the code:
-- lib/auth/permissions.ts). Admin gets attendance.use and attendance.admin (HR: today board, people, leave and time trackers, reports,
-- settings, HR approvals); every other default role gets attendance.use (everyone is an employee: check in, leave, time, requests).
-- Only adds; never removes; safe to run more than once. A role an Admin renamed or created is not touched: tick the permissions for it in
-- Settings > Roles (area "Attendance"). To make someone HR, give them a role that has "attendance.admin".
INSERT INTO role_permissions (role_id, permission)
SELECT r.id, g.permission
FROM roles r
JOIN (VALUES
  ('Admin', 'attendance.use'), ('Admin', 'attendance.admin'),
  ('Manager', 'attendance.use'), ('Sales', 'attendance.use'), ('Accounts', 'attendance.use'), ('Planner', 'attendance.use'),
  ('Operator', 'attendance.use'), ('Store', 'attendance.use'), ('Viewer', 'attendance.use')
) AS g(role_name, permission) ON g.role_name = r.name
ON CONFLICT DO NOTHING;
