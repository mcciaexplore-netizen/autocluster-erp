# Moving the meal app onto the ERP's AWS server: plan only

Status: **plan, not started.** Do it only after the ERP has been live and stable on AWS for about a week (AWS-SETUP.md).
Written 15 December 2026, after a read-only review of the Meal-Management code (branch `feat/roles-dept-sample`, commit 2b347e0).
Nothing on the meal app's server, database or network has been changed.

---

## 1. Read-only checks

| Check | Result |
|---|---|
| What the meal app costs a month today | **Still to read**: needs the AWS profile `autocluster` on the Mac (Cost Explorer → last 3 months, filter by region Europe (Stockholm)). The repo doesn't record the server or database sizes. |
| Which address the scanner phones and the admin use | The app has **no address built in**: the admin and the scanner both call `/api/...` on whatever address the page was opened from. The repo's EC2 guide suggests two names on the server's Elastic IP (`admin.<ip>.sslip.io` and `scan.<ip>.sslip.io`) until real names exist. **Still to check in AWS/DNS:** which names the phones use today. |
| Is the meal app's Postgres mode complete? | **No. It is officially unsupported** (`database/README.md`: "do not run the application against PostgreSQL"). The Postgres schema stops at the level of MySQL migration 009. Migrations 010–017 are missing (scanner phones, meal types, visitor batches, waiter shifts, SUPER_ADMIN, staff departments, about 12 triggers). The code would also break on Postgres: new tables are missing from its id list, its readiness check, and the MySQL-to-Postgres copy tool, which would **silently skip 7 tables**. There are no Postgres tests. Finishing it would take about 4–7 developer days, and every future meal migration would have to be written twice. |

## 2. Proposed set-up

Changes from the brief, and why:

1. **The database stays MySQL, not Postgres.** The meal app's own team has dropped Postgres, so moving it into the ERP's Postgres would mean taking over and maintaining a second schema. The options:

   | Option | Cost a month | Effort and risk |
   |---|---|---|
   | **A. MySQL 8.4 as a container on the ERP server** (recommended), with daily dumps to S3 | $0 extra (needs the t3a.medium, see below) | Low effort. Backups are our job: a nightly `mysqldump` to the bucket, kept 30 days. No point-in-time restore. |
   | B. Its own small RDS MySQL in Mumbai (db.t4g.micro, 20 GB) | about $15–16 + disk ≈ **$18** | Lowest risk, with automatic backups and point-in-time restore, the same as today. |
   | C. Finish Postgres and use a second database on the ERP's RDS | $0 extra | 4–7 days of work on the meal app, plus a lasting two-schema burden. Not recommended. |

2. **Two addresses, not one.** The app requires the scanner's address to differ from the admin's (it refuses to start otherwise):
   - Admin: `https://meals.autoclusterpune.org`
   - Scanner phones: `https://scan.autoclusterpune.org`

   Both are added to the ERP server's Caddy (two more site blocks), so HTTPS is automatic and the addresses never change again.

3. **Services in the same `compose.yaml`:** `meal-admin` and `meal-scanner` (the same meal image, `MEAL_APPLICATION=admin` and `scanner`), plus `meal-db` under option A. The meal image's own Caddy is not used. Its hard-coded network range (172.28.0.0/16) must be checked against the compose network so they don't clash.

4. **Photos go in the ERP's S3 bucket**, in their own folder `meals/photos/`. The app only allows S3 in production. Being on the same EC2 server, it uses the server's role, so no keys are needed. One code change is needed if the app can't use a folder prefix (to check on the meal branch). The existing photos are copied once from the Stockholm bucket.

5. **The ERP's employee import reads the meal data directly**, read-only, with a MySQL user that has `SELECT` only on the employee tables. The transfer file and the temporary S3 permission (AWS-SETUP.md 10d) are then no longer needed.

6. **Server size.** The ERP uses about 0.6–0.9 GB. The meal app adds about 1 GB: 2 web processes × 2 workers, each login uses about 32 MB for password hashing, plus MySQL at about 400–600 MB under option A. That is too much for 2 GB, so **resize to t3a.medium (4 GB): $17.96 a month instead of $8.98**. Measure first, with `docker stats` on a test copy.

## 3. Moving-day plan (written, not run)

**Before the day**
1. On a meal-app branch (new, never `main`):
   - add the compose services;
   - set the S3 folder;
   - set the two addresses.
2. Make a **test copy**: restore last night's Stockholm database dump into `meal-db` (or the test RDS) on the ERP server, under a test address such as `meals-test.autoclusterpune.org`.
3. Prove on the test copy:
   - **Printed QR codes still scan.** A QR holds a random code, and the database stores its fingerprint, so codes keep working as long as the database rows are copied intact. Scan 5 real printed QR codes.
   - **Resend and display of an existing QR work.** This needs the same `QR_ENCRYPTION_KEYS`.
   - **Photos show** from the new folder.
   - Admin sign-in works.
4. Lower the DNS TTL of the meal addresses to 300 seconds a day ahead.

**On the night, outside meal times** (after dinner service, before breakfast)
1. Stop the Stockholm app (not the database), so no new scans arrive.
2. Take the **final backup** of the Stockholm database: an RDS snapshot plus a `mysqldump`.
3. Restore it into the new database. Check row counts on employees, QR credentials, servings and scanner phones against Stockholm.
4. Copy the photos (S3 sync from Stockholm to the `meals/photos/` folder in Mumbai).
5. Copy the **same secret keys** into the ERP's Secrets Manager (a second secret, `meals/app-env`):
   - `QR_ENCRYPTION_KEYS`
   - `APP_CSRF_SECRET`
   - `LOGIN_RATE_SECRET`
   - `SCANNER_ACTIVATION_SECRET`
   - the email settings
6. Start the meal services; check `/health/ready` on both addresses.
7. Point the DNS names to the ERP server's Elastic IP.
8. **Phones:** open `https://scan.autoclusterpune.org` on each scanner phone, add it to the home screen again, and activate it with a new code from the admin. Even with the same keys, a phone's sign-in is tied to the address it was made on. Allow about 2 minutes per phone. Remove the old home-screen icon.
9. Test: scan 3 real QR codes, one per meal type, and check the meal history in the admin.

**After**
- Keep the Stockholm server and database **stopped, not deleted, for 2 weeks** as a fallback. A stopped RDS starts again by itself after 7 days, so stop it again or take a final snapshot and delete it only then. Delete anything **only with your OK**.
- Remove the temporary export permission, if it was added.

**Going back** (if the night fails): start the Stockholm app again and point DNS back. Nothing was deleted there.

## 4. Where the changes go

Every meal app change goes on a **new branch** in the Meal-Management repo (for example `move-to-erp-server`). Its `main` is not touched.

## 5. Monthly cost, before and after

| | Before | After (option A) | After (option B) |
|---|---|---|---|
| ERP on AWS Mumbai | about $35 | about $44 (t3a.medium, +$8.98) | about $44 |
| Meal app's own MySQL | — | $0 (container) | about $18 (RDS MySQL in Mumbai) |
| Meal app in Stockholm (server, RDS, IP, S3) | **to read in Cost Explorer** | $0 after the 2-week fallback | $0 after the 2-week fallback |
| **Total, without 18% GST** | $35 + Stockholm | **about $44** | **about $62** |
