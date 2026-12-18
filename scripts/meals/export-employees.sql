-- Meal app employees, for the ERP: one JSON object per line (active employees who were not removed).
--
-- Read-only: one SELECT, run with the meal app's EXISTING database login. No new user, no grants, and no change to the meal
-- app's network or database settings; the ERP never connects to the meal app's database.
--
-- 1. On the meal app's own server (as in AWS-SETUP.md 10d). The password is typed at a hidden prompt into MYSQL_PWD, because
--    stdin is this SQL file; it is never on the command line and is cleared afterwards:
--
--      read -rsp "Meal DB password: " MYSQL_PWD; export MYSQL_PWD; sudo -E docker run --rm -i -e MYSQL_PWD mysql:8.4 mysql --ssl-mode=REQUIRED -h <endpoint> -u <DB_USER> <DB_NAME> -N -B -r < export-employees.sql > meal-employees.jsonl; unset MYSQL_PWD
--
--    -r (raw) matters: without it the client doubles every backslash and the JSON lines no longer read.
-- 2. Copy the file to the private bucket, then delete the local copy:
--      aws s3 cp meal-employees.jsonl s3://erpone-files-live/transfer/meal-employees.jsonl && rm meal-employees.jsonl
-- 3. On the ERP server: check first, then import and delete the file from the bucket:
--      npm run meals:import-employees -- s3://erpone-files-live/transfer/meal-employees.jsonl
--      npm run meals:import-employees -- s3://erpone-files-live/transfer/meal-employees.jsonl --apply --delete-source
--
-- Only these columns leave the meal app: employee code, name, email, phone, company and department name (no selfies, no meals).
-- Removed employees (employee_archives, migration 007) and inactive ones are left out. department_id may be empty (migration 016).
SELECT JSON_OBJECT(
         'code', e.employee_code,
         'name', e.full_name,
         'email', e.email,
         'phone', e.phone,
         'company', e.company_name,
         'department', d.name
       ) AS employee
  FROM employees e
  LEFT JOIN departments d ON d.id = e.department_id
 WHERE e.is_active = 1
   AND NOT EXISTS (SELECT 1 FROM employee_archives a WHERE a.employee_id = e.id)
 ORDER BY e.employee_code;
