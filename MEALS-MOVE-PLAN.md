# Moving the meal app onto the ERP's AWS server: plan only

Status: **plan, not started.** Decided 15 Dec 2026: MySQL as a container on the same server; admin at `meals.autoclusterpune.org`, scanner at `scan.autoclusterpune.org`. Do it only after the ERP has been live and stable on AWS for about a week (AWS-SETUP.md).
Written 15 December 2026, after a read-only review of the Meal-Management code (branch `feat/roles-dept-sample`, commit 2b347e0).
Nothing on the meal app's server, database or network has been changed.

---

## 1. Read-only checks

| Check | Result |
|---|---|
| What the meal app costs a month today | **Still to read**: needs the AWS profile `autocluster` on the Mac (Cost Explorer → last 3 months, filter by region Europe (Stockholm)). The repo doesn't record the server or database sizes. |
| Which address the scanner phones and the admin use | The app has **no address built in**: the admin and the scanner both call `/api/...` on whatever address the page was opened from. Today (Stockholm server 51.20.159.21): admin **https://admin.51-20-159-21.sslip.io**, scanner **https://scan.51-20-159-21.sslip.io**. These are sslip.io names: the IP is part of the name, so they always lead to the Stockholm server and **can't be moved by DNS**. The live ERP has them under Settings → Meals. |
| Is the meal app's Postgres mode complete? | **No. It is officially unsupported** (`database/README.md`: "do not run the application against PostgreSQL"). The Postgres schema stops at the level of MySQL migration 009. Migrations 010–017 are missing (scanner phones, meal types, visitor batches, waiter shifts, SUPER_ADMIN, staff departments, about 12 triggers). The code would also break on Postgres: new tables are missing from its id list, its readiness check, and the MySQL-to-Postgres copy tool, which would **silently skip 7 tables**. There are no Postgres tests. Finishing it would take about 4–7 developer days, and every future meal migration would have to be written twice. |

## 2. Proposed set-up

Changes from the brief, and why:

1. **The database stays MySQL 8.4, as a container on the ERP server (decided).** The meal app's own team has dropped Postgres, so it is not moved into the ERP's Postgres. Its data sits on the server's disk in a Docker volume (`meal_mysql`), never open to the internet (no port published; only the meal services reach it). The server disk grows from 30 to 40 GB (+$0.91 a month).

   **Backups (our job, as there is no RDS here):**
   - **Nightly**, 22:00 UTC (3:30 am India, outside meal times): a `meal-backup` service in `compose.yaml` runs `mysqldump --single-transaction --routines --triggers` (a consistent copy without stopping the app), compresses it, and uploads it to the ERP bucket as `backups/meals/<date>.sql.gz` with the server's role. It logs one line (size and result) to CloudWatch; a failure shows in the logs and in the morning check.
   - **Kept 30 days:** an S3 lifecycle rule on the `backups/meals/` folder deletes each dump 30 days after it was made (and its old version, by the bucket's existing 30-day rule).
   - **Before every update** of the meal app: `start-meals.sh` (the meal app's "pull and restart") takes a dump first, as `backups/meals/before-update-<date-time>.sql.gz`, and stops if the dump fails.
   - **Restore, tested:** on moving day the restore is done for real (the Stockholm dump into the container). Afterwards, once a month, the newest nightly dump is restored into a throwaway MySQL container on the server and its row counts are compared with the live ones (employees, QR credentials, servings); the result is noted in the server log. The exact restore steps are in the meal app's branch, as `docs/restore.md`.
   - The MySQL root password and the meal app's own database password are new values kept in Secrets Manager (`meals/app-env`), read at start like the ERP's.

2. **Two new addresses.** The app requires the scanner's address to differ from the admin's (it refuses to start otherwise):

   | | Today (Stockholm) | After the move |
   |---|---|---|
   | Admin | `https://admin.51-20-159-21.sslip.io` | `https://meals.autoclusterpune.org` |
   | Scanner phones | `https://scan.51-20-159-21.sslip.io` | `https://scan.autoclusterpune.org` |

   Both new names are A records on the ERP server's Elastic IP (13.207.221.176) and two more site blocks in its Caddy, so HTTPS is automatic and the addresses never change again. Because they are **new** names, not moved ones, they can be created and tested before the night without touching the Stockholm app. Every scanner phone has to re-add the app from the new address (steps below).

3. **Services in the same `compose.yaml`:** `meal-admin` and `meal-scanner` (the same meal image, `MEAL_APPLICATION=admin` and `scanner`), plus `meal-db` (MySQL 8.4) and `meal-backup`. The meal image's own Caddy is not used. Its hard-coded network range (172.28.0.0/16) must be checked against the compose network so they don't clash.

4. **Photos go in the ERP's S3 bucket**, in their own folder `meals/photos/`. The app only allows S3 in production. Being on the same EC2 server, it uses the server's role, so no keys are needed. One code change is needed if the app can't use a folder prefix (to check on the meal branch). The existing photos are copied once from the Stockholm bucket.

5. **The ERP's employee import reads the meal data directly**, read-only, with a MySQL user that has `SELECT` only on the employee tables. The transfer file and the temporary S3 permission (AWS-SETUP.md 10d) are then no longer needed.

6. **Server size.** The ERP uses about 0.6–0.9 GB. The meal app adds about 1 GB: 2 web processes × 2 workers, each login uses about 32 MB for password hashing, plus MySQL at about 400–600 MB. That is too much for 2 GB, so **resize to t3a.medium (4 GB): $17.96 a month instead of $8.98**. Measure first, with `docker stats` on a test copy.

## 3. Moving-day plan (written, not run)

**Before the day**
1. On a meal-app branch (new, never `main`):
   - add the compose services;
   - set the S3 folder;
   - set the two addresses (`meals.autoclusterpune.org` and `scan.autoclusterpune.org`).
2. Add the two DNS records (`meals` and `scan` → 13.207.221.176) at Hostinger and the two Caddy site blocks, and check that both get a certificate.
3. Make a **test copy**: restore last night's Stockholm database dump into a test `meal-db` container on the ERP server, opened on the two new addresses. Staff keep using the sslip.io addresses meanwhile.
4. Prove on the test copy:
   - **Printed QR codes still scan.** A QR holds a random code, and the database stores its fingerprint, so codes keep working as long as the database rows are copied intact. Scan 5 real printed QR codes.
   - **Resend and display of an existing QR work.** This needs the same `QR_ENCRYPTION_KEYS`.
   - **Photos show** from the new folder.
   - Admin sign-in works.
   - A nightly backup runs, and restoring it into a throwaway container gives the same row counts.
5. Send the canteen staff the phone steps below, and print a few copies.

**On the night, outside meal times** (after dinner service, before breakfast)
1. Stop the Stockholm app (not the database), so no new scans arrive.
2. Take the **final backup** of the Stockholm database: an RDS snapshot plus a `mysqldump`.
3. Replace the test copy: restore the final backup into the `meal-db` container. Check row counts on employees, QR credentials, servings and scanner phones against Stockholm.
4. Copy the photos (S3 sync from Stockholm to the `meals/photos/` folder in Mumbai).
5. Copy the **same secret keys** into the ERP's Secrets Manager (a second secret, `meals/app-env`):
   - `QR_ENCRYPTION_KEYS`
   - `APP_CSRF_SECRET`
   - `LOGIN_RATE_SECRET`
   - `SCANNER_ACTIVATION_SECRET`
   - the email settings
6. Start the meal services; check `/health/ready` on `meals.autoclusterpune.org` and `scan.autoclusterpune.org`.
7. In the live ERP, **Settings → Meals**: change the admin address to `https://meals.autoclusterpune.org` and the scanner address to `https://scan.autoclusterpune.org`.
8. **Phones:** every scanner phone re-adds the app from `scan.autoclusterpune.org` (steps for staff below). The old icon opens the sslip.io address, which stays on the stopped Stockholm server, and a phone's sign-in belongs to the address it was made on. Allow about 2 minutes per phone.
9. Admins bookmark `https://meals.autoclusterpune.org` in place of the old sslip.io address.
10. Test: scan 3 real QR codes, one per meal type, and check the meal history in the admin.

**Re-adding the scanner on a phone (for staff)**

Print this, or send it to the canteen staff before the night. The admin hands out one activation code per phone (Admin → Scanner phones → New code).

1. Open the phone's browser (Chrome on Android, Safari on iPhone).
2. Type **scan.autoclusterpune.org** in the address bar and open it.
3. When it asks for an activation code, type the code the admin gave you for this phone, then tap **Activate**.
4. Add it to the home screen:
   - **Android (Chrome):** tap ⋮ (top right) → **Add to Home screen** → **Add**.
   - **iPhone (Safari):** tap the Share button (square with an arrow) → **Add to Home Screen** → **Add**.
5. Open the new **home-screen icon**. Scan one QR code to check it works; you should see the person's name and the meal.
6. After the first meal service on the new icon has gone well, delete the **old** scanner icon (the one that opens scan.51-20-159-21.sslip.io): press and hold it → **Remove** / **Delete**. It will no longer work.

If it says the code is wrong or used: ask the admin for a new code. If the camera doesn't open: allow camera access when the phone asks (or in the browser's site settings for scan.autoclusterpune.org).

**After**
- Keep the Stockholm server and database **stopped, not deleted, for 2 weeks** as a fallback. A stopped RDS starts again by itself after 7 days, so stop it again or take a final snapshot and delete it only then. Delete anything **only with your OK**.
- Remove the temporary export permission, if it was added.

**Going back** (if the night fails): start the Stockholm app again. Staff use the old scanner icon (scan.51-20-159-21.sslip.io) and admins the old admin address; nothing was deleted there, and no DNS change is needed. Put the old addresses back in the ERP under Settings → Meals. Any scans made on the new server in between must be copied back by hand.

## 4. Where the changes go

Every meal app change goes on a **new branch** in the Meal-Management repo (for example `move-to-erp-server`). Its `main` is not touched.

## 5. Monthly cost, before and after

| | Before | After |
|---|---|---|
| ERP on AWS Mumbai | about $35 | about $45 (t3a.medium +$8.98, disk 40 GB +$0.91, meal backups in S3 about $0.10) |
| Meal app's MySQL | (in Stockholm) | $0 (container on the same server) |
| Meal app in Stockholm (server, RDS, IP, S3) | **to read in Cost Explorer** | $0 after the 2-week fallback |
| **Total, without 18% GST** | $35 + Stockholm | **about $45** (about $53, ₹5,100, with GST) |
