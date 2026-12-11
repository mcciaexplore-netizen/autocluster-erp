-- Approvals: the starting expense types (20) and HR request types (26), from the original App Hub seed scripts.
-- Additive and safe to run more than once: a name already there (any capitals) is left as it is.
BEGIN;
INSERT INTO apr_categories (name, sort) VALUES
  ('Maintenance', 10),
  ('Travel', 20),
  ('Accommodation', 30),
  ('Transportation', 40),
  ('Purchase / Procurement', 50),
  ('Office Supplies', 60),
  ('IT Support', 70),
  ('Equipment Repair', 80),
  ('Administrative Expenses', 90),
  ('Reimbursement', 100),
  ('Advance Payment', 110),
  ('Vendor Payment', 120),
  ('Event / Meeting Expenses', 130),
  ('Training & Development', 140),
  ('Marketing & Advertising', 150),
  ('Printing & Stationery', 160),
  ('Housekeeping', 170),
  ('Facility Management', 180),
  ('Utilities', 190),
  ('Miscellaneous Expenses', 200)
ON CONFLICT DO NOTHING;
INSERT INTO apr_hr_categories (name, sort) VALUES
  ('Recruitment Expenses', 10),
  ('Employee Onboarding Expenses', 20),
  ('Training & Development Expenses', 30),
  ('Employee Welfare Expenses', 40),
  ('Staff Refreshments', 50),
  ('Employee Engagement Expenses', 60),
  ('Team Building Activities', 70),
  ('Employee Travel Expenses', 80),
  ('Employee Accommodation Expenses', 90),
  ('Relocation Expenses', 100),
  ('Medical Expenses', 110),
  ('Health Check-up Expenses', 120),
  ('Employee Insurance Expenses', 130),
  ('Uniform & Dress Code Expenses', 140),
  ('Employee ID Card Expenses', 150),
  ('Rewards & Recognition Expenses', 160),
  ('Festival Celebration Expenses', 170),
  ('Employee Gifts', 180),
  ('Staff Event Expenses', 190),
  ('HR Consultancy Expenses', 200),
  ('Background Verification Expenses', 210),
  ('Job Portal & Recruitment Advertising Expenses', 220),
  ('Employee Reimbursement', 230),
  ('Staff Transportation Expenses', 240),
  ('HR Software & Subscription Expenses', 250),
  ('Miscellaneous HR Expenses', 260)
ON CONFLICT DO NOTHING;
COMMIT;
