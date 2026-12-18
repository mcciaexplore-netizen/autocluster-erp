-- Approvals: "Approve requests" (approvals.approve) is split into HR approver (approvals.hr_approve) and Spending approver
-- (approvals.spend_approve). Every role that had approvals.approve gets both. Additive and safe to run more than once; the old rows stay
-- (unknown permissions are ignored by the app).
BEGIN;
INSERT INTO role_permissions (role_id, permission)
SELECT role_id, p.permission FROM role_permissions rp
CROSS JOIN (VALUES ('approvals.hr_approve'), ('approvals.spend_approve')) AS p(permission)
WHERE rp.permission = 'approvals.approve'
ON CONFLICT DO NOTHING;
COMMIT;
