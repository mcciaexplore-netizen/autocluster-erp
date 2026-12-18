# Moving ERPOne to AWS (Mumbai)

A step-by-step guide for the AutoCluster team. It is written for people who are not engineers.
Take it one part at a time. Each part ends with a check, so you know it worked before you go on.

- Commands shown as `zsh` run in **Terminal on your Mac**.
- Commands shown as `bash (server)` run **on the AWS server**, in the browser window AWS opens for you (Part 5).
- Never paste a password, key or secret into this file, an email or a chat. Only the **names** of settings appear here.

---

## What has been set up (Part B, 15 December 2026)

Done from the Mac with the AWS command line (profile `autocluster`, IAM user `erpone-setup`), all in **Mumbai (ap-south-1)**, every item tagged `project=erpone`. Nothing in Stockholm (the meal app) was changed.

| Item | Name / setting |
|---|---|
| Secret | `erpone/app-env`. So far it holds only `DB_PASSWORD`, made by AWS (40 letters and digits). It went straight from AWS into the secret and from the secret into the database, through a file on the Mac that only the owner can read, deleted at once. Never on screen, in a command or in command history. |
| Database | `erpone-db`: PostgreSQL **17.12**, db.t4g.micro, Single-AZ, 20 GB gp3 (autoscaling to 100 GB), encrypted, not public, 7-day backups (21:30–22:00 UTC), maintenance Sunday 22:30 UTC, deletion protection on. Database `erpone`, user `erpone_admin`. |
| Files bucket | `erpone-files-live`: all public access blocked, owner-enforced, versioning on, SSE-S3, CORS for `https://erp.autoclusterpune.org`, lifecycle `remove-old-versions-30-days` (old versions after 30 days, expired delete markers, unfinished uploads after 7 days). |
| Image store | ECR `erpone`: scan on push, lifecycle (untagged after 1 day; last 10 each of `main-*`, `erp-modules-*`, `tools-main-*` and `tools-erp-modules-*`; the two tools rules added 16 Dec 2026). |
| Logs | `/erpone/app`, kept 30 days. |
| Server role | `erpone-server-role` (+ instance profile): `AmazonSSMManagedInstanceCore`, `AmazonEC2ContainerRegistryReadOnly`, and inline `erpone-server` exactly as in Part 5a. |
| GitHub sign-in | OIDC provider `token.actions.githubusercontent.com`; role `erpone-github-push`, trusted only for `mcciaexplore-netizen/autocluster-erp` on `main` and `erp-modules`, allowed only to push to ECR `erpone`. |
| Firewalls | `erpone-server-sg`: ports 80 and 443 from anywhere (IPv4 and IPv6), nothing else (no SSH). `erpone-db-sg`: port 5432 from `erpone-server-sg` only. |
| Server | `erpone-server`: t3a.small, Amazon Linux 2023 x86_64, ap-south-1a, 30 GB gp3 encrypted, standard CPU credits, IMDSv2 only with hop limit 2, termination protection on, no key pair. Its first start installed Docker, the Compose plugin and 2 GB of swap, and made `/opt/erpone`. Session Manager: online. |
| Fixed IP | Elastic IP `erpone-ip` **13.207.221.176**, attached to `erpone-server`. |
| Alarm | `erpone-server-recover`: if AWS's hardware check fails for 2 minutes, the server is moved to healthy hardware. |

### Go-live night (15 December 2026)

- DNS: `erp` A record → 13.207.221.176 (Hostinger). NS, MX (Mithi), `@` and `www` checked and unchanged.
- The secret now holds every setting from Part 6 (new `AUTH_SECRET`, `CRON_SECRET` and website key; nothing copied from the Vercel demo). Values went through temporary S3 objects, every version deleted afterwards, never through Session Manager's command history.
- GitHub builds and pushes to ECR (`erp-modules`, `erp-modules-<sha>`, `tools-erp-modules`, and since 16 Dec `tools-erp-modules-<sha>`). GitHub now signs in with ID numbers in the subject, so the trust policy accepts both forms (Part 8).
- 16 Dec 2026: live pinned to a fixed version (`ERP_IMAGE=…/erpone:erp-modules-616a3aa…`); before that it followed the moving `erpone:erp-modules` tag, so any restart would have installed the newest push. `start-erpone.sh` now refuses a moving tag; new versions go in with `install-version.sh` (Part 12).
- Server files in `/opt/erpone`, `erpone.service` enabled; ERP, scheduler and Caddy running. Certificate from Let's Encrypt; `/api/health` answers `{"ok":true}`.
- `setup:fresh` done: Auto Cluster Development and Research Institute (ACDRI), first admin "MCCIA Admin".
- Role **Enquiries and bookings** (CRM view/edit, customers view, venues view, bookings and approving bookings; all departments) and one colleague login with it.
- The live website (VPS) now runs `erp-connect-v2` and sends enquiries and booking requests here. Roll back with `ssh root@200.97.184.170 autocluster-site old`.
- One test enquiry and one test booking request went end to end through the live site, then were deleted (numbering reset to 0001).

**Still to do**
- email (Resend, 10c), so the ERP sends enquiry and booking emails;
- the budget alert (13): waiting for the two email addresses;
- an email for Let's Encrypt's expiry notices in the Caddyfile (optional);
- check the scheduler's log after its first night;
- change the two passwords used on go-live night;
- the meal app move (Part C, `MEALS-MOVE-PLAN.md`).

---

## 1. Which AWS option, and why

AWS has three sensible ways to run ERPOne. We compared them on 11 December 2026.

| | **One EC2 server** (like your meal app) | **ECS Express Mode** (Fargate) | **App Runner** |
|---|---|---|---|
| Can we use it? | Yes | Yes | **No.** Closed to new customers since 30 April 2026 (AWS now points people to ECS Express Mode). It does run in Mumbai, but only for accounts that already used it. |
| Effort to set up | Medium: one server, a few commands, once | Medium: mostly clicks, but more AWS parts (load balancer, cluster, networks) | Low (if it were open) |
| Effort to keep running | Low: install updates every few months | Very low | Very low |
| Reliability | Good. One server: if it fails, AWS restarts it on new hardware in minutes. About 30 seconds of downtime when we install a new version. | Very good. Two copies can run; updates with no downtime. | Very good |
| Scaling | Change to a bigger server in 5 minutes (a short stop). Plenty for a team of our size. | Automatic | Automatic |
| How HTTPS works | Caddy (a small free program on the server) gets and renews a free certificate by itself | Free AWS certificate (ACM) on the load balancer | Built in |
| Scheduled jobs | A small clock service next to the app calls the two job addresses | EventBridge Scheduler | EventBridge Scheduler |
| Monthly cost (estimate) | **about $35 (₹3,400)** | about $71 (₹6,800) | about $87 (₹8,300), because it needs a paid network gateway (about $41) to reach a private database and the internet together |

**Our choice: one EC2 server.**

1. It is how your meal app already runs, so the team knows the screens.
2. It costs about half of the other options.
3. Nothing important lives on the server. The data is in the database (RDS, with daily backups) and files are in S3. If the server is lost, we make a new one from this guide in about an hour.
4. The database stays private (no internet access at all), and we need no extra paid network gateway.
5. If we grow, the same Docker image moves to ECS Express Mode without changes.

What we give up: during an update the site is away for about 30 seconds. Do updates outside office hours.

---

## 2. The cost estimate

Prices are AWS's published on-demand prices for **Asia Pacific (Mumbai), ap-south-1**, read from AWS's price lists on **11 December 2026** (server and Secrets Manager prices checked again on **15 December 2026**). They are **estimates**: the real bill depends on use. AWS India bills in rupees and adds **18% GST**.
Rupees use **₹96 per US dollar** (the 2026 rate; check today's rate).

| Item | Size | Price | Per month |
|---|---|---|---|
| EC2 server t3a.small (2 vCPU, 2 GB, AMD x86) | always on | $0.0123 an hour | $8.98 |
| Server disk (gp3) | 30 GB | $0.0912 per GB | $2.74 |
| Fixed public address (Elastic IP) | 1 | $0.005 an hour | $3.65 |
| Database RDS PostgreSQL db.t4g.micro, Single-AZ | always on | $0.021 an hour | $15.33 |
| Database disk (gp3) | 20 GB | $0.131 per GB | $2.62 |
| Database backups (7 days) | up to 20 GB | free up to the database's size | $0.00 |
| S3 file storage | 20 GB, plus old versions kept 30 days | $0.025 per GB, plus requests | $0.60 |
| ECR (Docker image storage) | about 3 GB (the last 10 versions) | $0.10 per GB | $0.30 |
| Secrets Manager (the app's settings, including the database password) | 1 secret | $0.40 a secret | $0.40 |
| CloudWatch logs | about 1 GB | $0.67 per GB in, $0.03 per GB kept | $0.70 |
| Scheduled jobs | the clock service on the same server | free | $0.00 |
| Building new versions | GitHub Actions (free for this repository's use) | free | $0.00 |
| HTTPS certificate | Caddy + Let's Encrypt | free | $0.00 |
| DNS | stays at your DNS provider | | $0.00 (Route 53 would be $0.50) |
| Data sent out to users | under 100 GB | first 100 GB a month free | $0.00 |
| **Total** | | | **about $35 a month (₹3,400)** |
| **Total with 18% GST** | | | **about $42 a month (₹4,000)** |

Why t3a.small and not the ARM t4g.small ($8.18): the app image is built by GitHub Actions on ordinary x86 machines in a few minutes; an ARM build there runs under emulation and takes well over half an hour. The difference is $0.80 a month.
The server is set to **standard CPU credits** (Part 5b), so a long busy spell slows it down instead of adding a charge. If memory gets tight, or when the meal app moves onto this server, change it to **t3a.medium** (2 vCPU, 4 GB, $0.0246 an hour = **$17.96 a month**, so $8.98 more): stop the server, Actions → Instance settings → Change instance type, start it (about 2 minutes away; the Elastic IP stays).
If the database feels slow later: db.t4g.small adds $15.33 a month. A standby database copy in a second data centre (Multi-AZ) doubles the database lines.

For comparison, ECS Express Mode: Fargate 1 vCPU / 2 GB ARM ($21.21) + load balancer ($17.45 + about $2 use) + 3 public addresses ($10.95) + the same database, S3 and logs ($19.50) = about $71 (₹6,800).

Sources: AWS Price List files for ap-south-1 (EC2, RDS, S3, ECR, ECS/Fargate, Elastic Load Balancing, VPC, CloudWatch, EventBridge, Secrets Manager, Data Transfer, App Runner), published 10–15 December 2026; AWS App Runner availability change page; AWS ECS Express Mode documentation.

---

## 3. Before you start

You need:

1. The AWS account login (the same account as the meal app is fine) with administrator rights.
2. Access to your domain's DNS settings (where `autoclusterpune.org` is managed), to add one record.
3. A Mac with the **AWS command line tool**. In Terminal:
   ```zsh
   brew install awscli
   ```
   (No Homebrew? Download the macOS installer from aws.amazon.com/cli.) Docker is **not** needed on the Mac: GitHub builds the app (Part 8).
4. Admin rights on the ERPOne repository on GitHub (to add two repository variables in Part 8).

In the AWS console, pick the region **Asia Pacific (Mumbai) ap-south-1** at the top right. Check it every time you open a new AWS page.

Sign the Mac's AWS tool in once, as the profile **`autocluster`** (every command in this guide uses it). It asks for an access key of your own admin user: create one in IAM → Users → your user → Security credentials, type it in yourself, and delete the key when the move is finished:
```zsh
aws configure --profile autocluster
# Default region name: ap-south-1     Default output format: json
export AWS_PROFILE=autocluster      # for this Terminal window
aws sts get-caller-identity --query Arn --output text
```
The last line must print your user's name (an `arn:aws:iam::…` line).

**AUTH_SECRET is new.** This copy of ERPOne gets its own `AUTH_SECRET`, made fresh in Part 6. Never copy it, or any other key or password, from the Vercel demo site: every key here (website connection, Resend, Razorpay, cron) is a new one made for AutoCluster.

---

## 4. The database (RDS PostgreSQL) with daily backups

0. First make the database password, straight into **AWS Secrets Manager** (it is never shown in Terminal, never saved in a file and never in the command history; the command only names the secret). On the Mac:
   ```zsh
   aws secretsmanager get-random-password --region ap-south-1 --password-length 40 --exclude-punctuation --query RandomPassword --output text \
   | python3 -c 'import json, sys; print(json.dumps({"DB_PASSWORD": sys.stdin.read().strip()}))' \
   | aws secretsmanager create-secret --region ap-south-1 --name erpone/app-env \
       --description "ERPOne live settings (NAME -> value), read by the server at start" \
       --secret-string file:///dev/stdin --query Name --output text
   ```
   It prints only `erpone/app-env`. This one secret will hold all the app's settings (Part 6).
1. AWS console → **RDS** → **Create database**.
2. Choose **Standard create**, engine **PostgreSQL**, the newest version offered (17 or later).
3. Template: **Dev/Test** (then change the settings below).
4. Deployment: **Single-AZ DB instance**.
5. DB instance identifier: `erpone-db`. Master username: `erpone_admin`.
6. Credentials: choose **Self managed**, and paste the database password from step 0 (straight from Secrets Manager into this box: open the secret → **Retrieve secret value** → copy `DB_PASSWORD`; never into a file or chat). The password has letters and digits only, so it can go into the database address as it is.
7. Instance: **Burstable classes**, **db.t4g.micro**.
8. Storage: **gp3**, **20 GiB**. Tick **Enable storage autoscaling**, maximum 100 GiB.
9. Connectivity:
   - Compute resource: **Don't connect to an EC2 compute resource** (we connect it in Part 5).
   - VPC: the **default VPC** of Mumbai (ap-south-1). The ERP doesn't need to share a network with the meal app.
   - **Public access: No.** (Only our server can reach the database.)
   - VPC security group: **Create new**, name `erpone-db-sg`.
10. Additional configuration:
    - Initial database name: `erpone`.
    - **Backup retention period: 7 days** (up to 35 is possible; 7 days stays inside the free backup space).
    - Backup window: choose **21:30–22:00 UTC** (3:00–3:30 am in India).
    - Tick **Enable encryption**.
    - Tick **Enable deletion protection**.
    - Maintenance window: Sunday 22:00 UTC (3:30 am Monday in India).
11. **Create database**. It takes about 10 minutes.
12. Open the database → **Connectivity & security** → copy the **Endpoint** (looks like `erpone-db.xxxx.ap-south-1.rds.amazonaws.com`).

The database address for the app is then `postgres://erpone_admin:<password>@<endpoint>:5432/erpone?sslmode=verify-full`. It is written into the secret in Part 6, never anywhere else.
`sslmode=verify-full` makes the app check the database's certificate in full (issued by Amazon, for this exact address). The image carries Amazon's RDS certificate bundle for this, and GitHub tests it on every new version (`scripts/ssl-check.sh`).

**Check:** the database status says **Available**.

### Backups and how to restore

- AWS takes a **full backup every night** and also keeps the changes in between. You can go back to **any second** in the last 7 days ("point-in-time restore").
- Restore never overwrites the running database. It makes a **new copy** next to it:
  1. RDS → Databases → `erpone-db` → **Actions** → **Restore to point in time**.
  2. Pick the time just before the problem (times are in UTC: India time minus 5:30).
  3. Name the new copy `erpone-db-restored`, same size and settings as the original, same security group `erpone-db-sg`, Public access **No**.
  4. When it is Available, copy its endpoint, change `DATABASE_URL` in the secret (Part 6) to the new endpoint, and restart the app (Part 12).
  5. When everything is checked, rename or delete the old one.
- Before big changes (a new version that changes tables), also take a manual snapshot: `erpone-db` → **Actions** → **Take snapshot**. Snapshots stay until you delete them.

---

## 5. The server (EC2)

### 5a. A role for the server (permissions, no passwords)

1. AWS console → **IAM** → **Roles** → **Create role** → Trusted entity **AWS service**, use case **EC2** → Next.
2. Tick these AWS-managed policies:
   - `AmazonSSMManagedInstanceCore` (lets you open the server in the browser; no SSH keys needed)
   - `AmazonEC2ContainerRegistryReadOnly` (lets the server download the app image)
3. Name: `erpone-server-role` → **Create role**.
4. Open the role → **Add permissions** → **Create inline policy** → **JSON**, paste this (replace `erpone-files-live` if you choose another bucket name in Part 7, and `123456789012` with your account number), name it `erpone-server`:
   ```json
   {
     "Version": "2012-10-17",
     "Statement": [
       { "Effect": "Allow", "Action": ["s3:ListBucket", "s3:ListBucketVersions"], "Resource": "arn:aws:s3:::erpone-files-live" },
       { "Effect": "Allow",
         "Action": ["s3:GetObject", "s3:PutObject", "s3:DeleteObject", "s3:AbortMultipartUpload", "s3:ListMultipartUploadParts"],
         "Resource": "arn:aws:s3:::erpone-files-live/*" },
       { "Effect": "Allow", "Action": "s3:DeleteObjectVersion", "Resource": "arn:aws:s3:::erpone-files-live/transfer/*" },
       { "Effect": "Allow", "Action": "secretsmanager:GetSecretValue",
         "Resource": "arn:aws:secretsmanager:ap-south-1:123456789012:secret:erpone/app-env-*" },
       { "Effect": "Allow", "Action": ["logs:CreateLogStream", "logs:PutLogEvents", "logs:DescribeLogStreams"],
         "Resource": "arn:aws:logs:ap-south-1:123456789012:log-group:/erpone/*" }
     ]
   }
   ```
   Also create the log group once (the server may only write to it): CloudWatch → Log groups → **Create log group** `/erpone/app`, retention **30 days**.
   The server can read its settings secret (and no other), use the files bucket, and remove old versions only of the meal transfer file (Part 10d). It can't change or delete the secret.

### 5b. Start the server

1. AWS console → **EC2** → **Launch instance**.
2. Name: `erpone-server`.
3. Image: **Amazon Linux 2023**, architecture **64-bit (x86)**.
4. Instance type: **t3a.small**.
5. Key pair: **Proceed without a key pair** (we use the browser connection).
6. Network settings → **Edit**: same VPC as the database. Create security group `erpone-server-sg` with these inbound rules:
   - HTTP, port 80, source Anywhere (needed for the certificate and to send visitors to https)
   - HTTPS, port 443, source Anywhere
   - Nothing else (no SSH).
7. Storage: **30 GiB gp3**.
8. Advanced details: IAM instance profile **erpone-server-role**. Metadata version **V2 only**, **Metadata response hop limit: 2** (needed so the app inside Docker can use the role). **Credit specification: Standard** (a long busy spell slows the server down instead of costing extra).
9. **Launch instance**.
10. EC2 → **Elastic IPs** → **Allocate** → then **Actions → Associate** with `erpone-server`. Write down this IP address (it is not secret).
11. Let the server reach the database: RDS → `erpone-db` → **Actions → Set up EC2 connection** → choose `erpone-server` → Continue. (This adds the right firewall rule for port 5432.)

### 5c. Open the server and install Docker

1. EC2 → Instances → `erpone-server` → **Connect** → **Session Manager** → **Connect**. A black window opens in your browser. This is "the server".
2. Paste these lines (`bash (server)`):
   ```bash
   sudo dnf install -y docker
   sudo systemctl enable --now docker
   sudo mkdir -p /usr/local/lib/docker/cli-plugins
   sudo curl -fsSL https://github.com/docker/compose/releases/latest/download/docker-compose-linux-x86_64 -o /usr/local/lib/docker/cli-plugins/docker-compose
   sudo chmod +x /usr/local/lib/docker/cli-plugins/docker-compose
   # 2 GB of extra memory on disk, so a busy moment can't stop the app
   sudo dd if=/dev/zero of=/swapfile bs=1M count=2048 && sudo chmod 600 /swapfile && sudo mkswap /swapfile && sudo swapon /swapfile
   echo '/swapfile swap swap defaults 0 0' | sudo tee -a /etc/fstab
   sudo mkdir -p /opt/erpone && cd /opt/erpone
   sudo docker compose version
   aws --version
   ```

**Check:** the last two lines print a Docker Compose version and an AWS CLI version (Amazon Linux has the AWS tool built in).

---

## 6. The app's settings (AWS Secrets Manager)

The app's settings, passwords and keys live in **one secret in AWS Secrets Manager**, `erpone/app-env` (made in Part 4, step 0), as NAME → value pairs. They are never in GitHub, in the Docker image, in a file on the disk, or in a command.
At every start the server reads the secret with its own role (no keys on the server) and writes the settings to `/run/erpone/erpone.env`: a file in memory only (gone when the server stops), readable only by root. Nothing is printed while doing it (`deploy/aws/start-erpone.sh`).

1. Add the generated values, straight into the secret (the command prints only the secret's name; no value reaches the screen or the history). On the Mac, with your endpoint from Part 4 in the first line (not secret):
   ```zsh
   ENDPOINT=erpone-db.xxxx.ap-south-1.rds.amazonaws.com
   aws secretsmanager get-secret-value --region ap-south-1 --secret-id erpone/app-env --query SecretString --output text \
   | ENDPOINT="$ENDPOINT" python3 -c '
   import json, os, secrets, sys
   s = json.load(sys.stdin)
   pw, host = s["DB_PASSWORD"], os.environ["ENDPOINT"]
   s["DATABASE_URL"] = f"postgres://erpone_admin:{pw}@{host}:5432/erpone?sslmode=verify-full"
   s.setdefault("AUTH_SECRET", secrets.token_hex(32))   # NEW for AutoCluster: never the Vercel demo value
   s.setdefault("CRON_SECRET", secrets.token_hex(32))
   s.update({"APP_ENV": "live", "APP_HOSTS": "erp.autoclusterpune.org", "BETTER_AUTH_URL": "https://erp.autoclusterpune.org",
             "STORAGE_PROVIDER": "s3", "S3_BUCKET": "erpone-files-live", "S3_REGION": "ap-south-1"})
   print(json.dumps(s))' \
   | aws secretsmanager put-secret-value --region ap-south-1 --secret-id erpone/app-env --secret-string file:///dev/stdin --query Name --output text
   ```
2. Other values (email, website keys, …): AWS console → **Secrets Manager** → `erpone/app-env` → **Retrieve secret value** → **Edit** → **Add row**, type the name and paste the value → **Save**. Then restart the app (Part 12). Each value must be **new for AutoCluster**, never copied from the Vercel demo.

**Required** (step 1 sets all of them)

| Name | What it is |
|---|---|
| `DATABASE_URL` | The database address from Part 4 (with `sslmode=verify-full`) |
| `DB_PASSWORD` | The database password (Part 4, step 0); kept here so it can be looked up, the app uses `DATABASE_URL` |
| `AUTH_SECRET` | **New** for this copy: a long random value made in step 1. Never the Vercel demo's value. |
| `APP_ENV` | `live` |
| `APP_HOSTS` | `erp.autoclusterpune.org` (the address people type; lets sign-in accept it) |
| `BETTER_AUTH_URL` | `https://erp.autoclusterpune.org` |
| `STORAGE_PROVIDER` | `s3` |
| `S3_BUCKET` | `erpone-files-live` (Part 7) |
| `S3_REGION` | `ap-south-1` |
| `CRON_SECRET` | A new long random value made in step 1, used by the clock service (Part 11) |

**Optional (new values for those you use; never copied from the Vercel demo)**

| Name | For |
|---|---|
| `APP_URL` | Only to force the address used in emails; normally leave it out |
| `WEBSITE_API_KEY_ID`, `WEBSITE_API_SECRET`, `WEBSITE_URL` | The AutoCluster website connection (Part 10) |
| `RESEND_API_KEY`, `EMAIL_FROM`, `EMAIL_REPLY_TO` | Email (Part 10) |
| `EMAIL_MODE`, `EMAIL_PROVIDER` | Payment Desk emails (`EMAIL_MODE=live` sends for real) |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM_EMAIL` | HR Studio email (optional) |
| `GMAIL_USER`, `GMAIL_APP_PASSWORD` | Payment Desk via Gmail instead of Resend (optional) |
| `GST_VERIFY_API_URL`, `GST_VERIFY_API_KEY` | GST number look-up |
| `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET` | Online venue payments |
| `GROQ_API_KEY`, `FIREFLIES_API_KEY`, `DOCUMENT_PROVIDER`, `ANTHROPIC_API_KEY`, `ANTHROPIC_WORKSPACE_ID` | Audio Translation |
| `GEMINI_API_KEY`, `GEMINI_MODEL` | HR Studio candidate review |

**Never set on the live site:** `DEMO_MODE`, `DEMO_PASSWORD`, `DEMO_COMPANY`, `DATABASE_PATH` (HR Studio must use the same Postgres database), `BLOB_READ_WRITE_TOKEN` (not needed with S3), `AWS_ACCESS_KEY_ID` / `AWS_SECRET_ACCESS_KEY` (the server role gives access without keys).

---

## 7. File storage (S3, private)

1. AWS console → **S3** → **Create bucket**.
2. Region **ap-south-1**. Name: `erpone-files-live` (names are worldwide; if it's taken, add `-acp`, and use the same name in Parts 5a and 6).
3. **Block all public access: ON** (leave all four ticks). Files are only ever handed out by the app after a sign-in check.
4. Bucket Versioning: **Enable** (a deleted or overwritten file can be recovered).
5. Default encryption: **SSE-S3**. → **Create bucket**.
6. Open the bucket → **Permissions** → **Cross-origin resource sharing (CORS)** → **Edit**, paste, **Save**. (Browsers send large files straight to S3; this allows it from our address only.)
   ```json
   [
     {
       "AllowedOrigins": ["https://erp.autoclusterpune.org"],
       "AllowedMethods": ["GET", "PUT", "POST", "HEAD", "DELETE"],
       "AllowedHeaders": ["*"],
       "ExposeHeaders": ["ETag"],
       "MaxAgeSeconds": 3000
     }
   ]
   ```
7. **Deleted files must really go.** With versioning on, a deleted file is only hidden: S3 keeps it as an "old version". Add a lifecycle rule so old versions are removed for good after 30 days (enough time to recover a mistake). **Management** → **Create lifecycle rule**:
   - Name `remove-old-versions-30-days`, scope **Apply to all objects in the bucket** (tick the acknowledgement).
   - Tick **Permanently delete noncurrent versions of objects**: days after objects become noncurrent **30**, number of newer versions to retain **empty**.
   - Tick **Delete expired object delete markers or incomplete multipart uploads**: tick both, incomplete uploads after **7 days**.
   - **Create rule**.

   Or the same from the Mac:
   ```zsh
   aws s3api put-bucket-lifecycle-configuration --bucket erpone-files-live --lifecycle-configuration '{"Rules":[{"ID":"remove-old-versions-30-days","Status":"Enabled","Filter":{},"NoncurrentVersionExpiration":{"NoncurrentDays":30},"Expiration":{"ExpiredObjectDeleteMarker":true},"AbortIncompleteMultipartUpload":{"DaysAfterInitiation":7}}]}'
   ```
   The meal employee export (Part 10d) doesn't wait for this: the import deletes **every** version of that file the moment it has worked.

AutoCluster's copy starts empty (Part 10a): nothing is copied from the Vercel demo's file storage.

---

## 8. New versions: GitHub builds them and sends them to AWS (ECR)

Nobody builds the app by hand. On every push to `main` or `erp-modules`, GitHub Actions (**Docker and S3 check**, `.github/workflows/docker-s3.yml`):
1. builds the image for x86 (the t3a server's chip) and tests it against a fresh database: it starts, answers, refuses unsigned job calls, runs as a normal user, and checks the database certificate in full (`scripts/ssl-check.sh`);
2. only if all of that passes, pushes it to **ECR** in Mumbai as `erpone:<branch>-<commit>` (a fixed version: what the server runs) and `erpone:<branch>` (the newest, for reference), plus the tools image as `erpone:tools-<branch>-<commit>` and `erpone:tools-<branch>`.

**A push never changes the live server.** The server runs the one fixed version named in `/opt/erpone/.env` and only changes it when someone runs `install-version.sh` (Part 12), after any database update the version needs.

GitHub signs in to AWS through a **GitHub-to-AWS role (OIDC)**: AWS trusts GitHub's short-lived sign-in token for this one repository and these two branches only. **No AWS keys are stored in GitHub.**

Set it up once, on the Mac (replace `123456789012` with your account number; the repository is `mcciaexplore-netizen/autocluster-erp`):

1. The image store, keeping only the last 10 versions of each branch:
   ```zsh
   aws ecr create-repository --region ap-south-1 --repository-name erpone --image-scanning-configuration scanOnPush=true
   aws ecr put-lifecycle-policy --region ap-south-1 --repository-name erpone --lifecycle-policy-text '{"rules":[
     {"rulePriority":1,"description":"untagged after 1 day","selection":{"tagStatus":"untagged","countType":"sinceImagePushed","countUnit":"days","countNumber":1},"action":{"type":"expire"}},
     {"rulePriority":2,"description":"last 10 of main","selection":{"tagStatus":"tagged","tagPrefixList":["main-"],"countType":"imageCountMoreThan","countNumber":10},"action":{"type":"expire"}},
     {"rulePriority":3,"description":"last 10 of erp-modules","selection":{"tagStatus":"tagged","tagPrefixList":["erp-modules-"],"countType":"imageCountMoreThan","countNumber":10},"action":{"type":"expire"}},
     {"rulePriority":4,"description":"last 10 tools of main","selection":{"tagStatus":"tagged","tagPrefixList":["tools-main-"],"countType":"imageCountMoreThan","countNumber":10},"action":{"type":"expire"}},
     {"rulePriority":5,"description":"last 10 tools of erp-modules","selection":{"tagStatus":"tagged","tagPrefixList":["tools-erp-modules-"],"countType":"imageCountMoreThan","countNumber":10},"action":{"type":"expire"}}]}'
   ```
2. Let AWS trust GitHub's sign-in (once per AWS account):
   ```zsh
   aws iam create-open-id-connect-provider --url https://token.actions.githubusercontent.com --client-id-list sts.amazonaws.com
   ```
3. The role GitHub uses, allowed only to push to the `erpone` image store:
   ```zsh
   ACCOUNT=$(aws sts get-caller-identity --query Account --output text)
   aws iam create-role --role-name erpone-github-push --assume-role-policy-document '{"Version":"2012-10-17","Statement":[{"Effect":"Allow",
     "Principal":{"Federated":"arn:aws:iam::'"$ACCOUNT"':oidc-provider/token.actions.githubusercontent.com"},
     "Action":"sts:AssumeRoleWithWebIdentity",
     "Condition":{"StringEquals":{"token.actions.githubusercontent.com:aud":"sts.amazonaws.com",
       "token.actions.githubusercontent.com:sub":["repo:mcciaexplore-netizen@231830723/autocluster-erp@1463680818:ref:refs/heads/main","repo:mcciaexplore-netizen@231830723/autocluster-erp@1463680818:ref:refs/heads/erp-modules","repo:mcciaexplore-netizen/autocluster-erp:ref:refs/heads/main","repo:mcciaexplore-netizen/autocluster-erp:ref:refs/heads/erp-modules"]}}}]}'
   aws iam put-role-policy --role-name erpone-github-push --policy-name push-erpone --policy-document '{"Version":"2012-10-17","Statement":[
     {"Effect":"Allow","Action":"ecr:GetAuthorizationToken","Resource":"*"},
     {"Effect":"Allow","Action":["ecr:BatchCheckLayerAvailability","ecr:BatchGetImage","ecr:InitiateLayerUpload","ecr:UploadLayerPart","ecr:CompleteLayerUpload","ecr:PutImage"],
      "Resource":"arn:aws:ecr:ap-south-1:'"$ACCOUNT"':repository/erpone"}]}'
   ```
   GitHub now signs in with the owner's and repository's ID numbers in the name (`mcciaexplore-netizen@231830723/autocluster-erp@1463680818`), so both forms are trusted. If GitHub refuses with "Not authorized to perform sts:AssumeRoleWithWebIdentity", CloudTrail → Event history → `AssumeRoleWithWebIdentity` shows the exact name GitHub sent.
4. GitHub → the repository → **Settings → Secrets and variables → Actions → Variables** → **New repository variable**: `AWS_ECR_ROLE_ARN` = `arn:aws:iam::123456789012:role/erpone-github-push` (not a secret; it only names the role). Until this variable exists the push step is skipped.

**Check:** push any change (or Actions → **Docker and S3 check** → **Re-run**). All three jobs turn green, and ECR → Repositories → `erpone` shows images tagged `main` (or `erp-modules`) and `tools-…`.

---

## 9. Start the app with HTTPS on erp.autoclusterpune.org

### 9a. The address (DNS)

At your DNS provider (where `autoclusterpune.org` is managed), add one record:

| Type | Name | Value | TTL |
|---|---|---|---|
| A | `erp` | the Elastic IP from Part 5b | 300 |

Wait until it works (usually 5–30 minutes). On your Mac:
```zsh
dig +short erp.autoclusterpune.org
```
It must print the Elastic IP. Only then continue (the certificate needs it).

Also check, before Part 9b:
- `dig +short AAAA erp.autoclusterpune.org` prints **nothing**. (An old IPv6 record for `erp` would send the certificate check to the wrong place: delete it at the DNS provider.)
- If your DNS provider is Cloudflare: the record's cloud icon is **grey ("DNS only")**, not orange.
- EC2 → Security groups → `erpone-server-sg` → Inbound rules shows **port 80** and **port 443** from Anywhere (Part 5b, step 6). Port 80 must stay open even though everyone uses https: Let's Encrypt checks the address over port 80.

### 9b. Start it

The server's files are in the code, in `deploy/aws/`:

| File | What it does |
|---|---|
| `compose.yaml` | The three services: **erp** (the app), **scheduler** (the clock for the two jobs, Part 11) and **caddy** (HTTPS) |
| `Caddyfile` | The address and the email Let's Encrypt writes to about certificate problems |
| `scheduler.sh` | The clock: calls the two job addresses with the `CRON_SECRET` |
| `start-erpone.sh` | Reads the settings from Secrets Manager into memory (Part 6), pulls the images and starts everything. Refuses to start unless `.env` names a fixed version (`erpone:<branch>-<commit>`). If that version is no longer in ECR (only the last 10 are kept), it starts the copy already on the server |
| `install-version.sh` | Installs one fixed version on purpose (Part 12): pulls it first, keeps a copy of `.env`, writes the new version, restarts |
| `erpone.service` | Runs `start-erpone.sh` at every boot |

1. Put them on the server, from the Mac (Session Manager's "send command"; no SSH). In the ERPOne folder:
   ```zsh
   ID=$(aws ec2 describe-instances --region ap-south-1 --filters Name=tag:Name,Values=erpone-server Name=instance-state-name,Values=running --query 'Reservations[0].Instances[0].InstanceId' --output text)
   B64=$(tar -C deploy/aws -czf - compose.yaml Caddyfile scheduler.sh start-erpone.sh install-version.sh erpone.service | base64)
   aws ssm send-command --region ap-south-1 --instance-ids "$ID" --document-name AWS-RunShellScript \
     --parameters "{\"commands\":[\"mkdir -p /opt/erpone && cd /opt/erpone && echo $B64 | base64 -d | tar -xzf - && chown -R root:root . && chmod 755 start-erpone.sh install-version.sh scheduler.sh && cp erpone.service /etc/systemd/system/ && systemctl daemon-reload\"]}" \
     --query Command.CommandId --output text
   ```
2. On the server (Part 5c): set the app image and the certificate email, then start (replace `123456789012` with your account number, `<commit>` with the full 40-character commit GitHub built (ECR → `erpone` → the `main-<commit>` tag), and the email with the address AutoCluster chose):
   ```bash
   cd /opt/erpone
   echo "ERP_IMAGE=123456789012.dkr.ecr.ap-south-1.amazonaws.com/erpone:main-<commit>" | sudo tee .env
   sudo sed -i 's/CHANGE-ME@autoclusterpune.org/it@autoclusterpune.org/' Caddyfile
   sudo systemctl enable --now erpone
   sudo docker compose ps
   ```
   Before `main` has the AWS version, use `erpone:erp-modules-<commit>` in the first line. Never a tag without the commit (`erpone:main`, `erpone:erp-modules`): it moves with every push, and `start-erpone.sh` refuses it.

How HTTPS works here: **Caddy** sits in front of the app. Because the Caddyfile names the address (`erp.autoclusterpune.org`), Caddy gets a free certificate from Let's Encrypt by itself within a minute of starting, and **renews it by itself** well before it runs out (about a month early). Nobody has to do anything, ever. Ordinary `http://` visits are sent to `https://`. The certificate is kept in the `caddy_data` storage, so restarts and new app versions keep it. (AWS's own certificates, ACM, only work with an AWS load balancer, which would add about $20 a month.)

**Check:** open `https://erp.autoclusterpune.org/api/health` in your browser. It must show `{"ok":true}`, with a padlock and no warning.
If the database isn't set up yet it shows `{"ok":false}`: do Part 10 first.

### 9c. Checking the certificate, and if it doesn't come

To see that Caddy got the certificate, on the server:
```bash
cd /opt/erpone && sudo docker compose logs caddy | grep -i -E "certificate obtained|error" | tail -5
```
A line with **"certificate obtained successfully"** means it worked. To see who issued it and until when, on your Mac:
```zsh
echo | openssl s_client -connect erp.autoclusterpune.org:443 -servername erp.autoclusterpune.org 2>/dev/null | openssl x509 -noout -issuer -enddate
```
It shows an issuer with **Let's Encrypt** (or ZeroSSL, Caddy's spare) and a `notAfter` date in the future. Run it again in a few months: the date will have moved on by itself.

If the browser warns, or the log shows errors, check in this order:

| Cause | How to see it | Fix |
|---|---|---|
| The address doesn't point to the server yet | `dig +short erp.autoclusterpune.org` doesn't print the Elastic IP | Fix the A record (Part 9a), wait 30 minutes |
| An old IPv6 record | `dig +short AAAA erp.autoclusterpune.org` prints something | Delete the AAAA record for `erp` |
| Port 80 or 443 closed | `curl -I http://erp.autoclusterpune.org` on your Mac gets no answer | Add the rules to `erpone-server-sg` (Part 5b, step 6) |
| A CAA record allows only another certificate company | `dig +short CAA autoclusterpune.org` prints lines, none with `letsencrypt.org` | At the DNS provider add a CAA record: name `@` (or `erp`), flag `0`, tag `issue`, value `letsencrypt.org`. (No CAA lines at all is fine.) |
| Cloudflare's proxy is on | The cloud icon is orange | Set it to grey ("DNS only") |
| Too many failed tries | Caddy's log says "rate limit" or "too many" | Fix the cause above, then wait one hour and restart Caddy |

After fixing, restart Caddy so it tries again at once: `cd /opt/erpone && sudo docker compose restart caddy`, then repeat the check. Never delete the `caddy_data` storage: it would fetch a new certificate each time and soon hit Let's Encrypt's limits.

---

## 10. First-time set-up of the database, the website connection, email and the meal app's employees

### 10a. Create the tables and the first admin (once)

The database is private, so we run the set-up from the server, using the **tools** image from Part 8.
On the server (`TOOLS` is the tools image of the same version as the app):
```bash
TOOLS="$(sed -n 's/^ERP_IMAGE=\(.*\):\(.*\)$/\1:tools-\2/p' /opt/erpone/.env)"
sudo docker pull "$TOOLS"
sudo docker run -it --rm --env-file /run/erpone/erpone.env "$TOOLS" npm run setup:fresh
```
`setup:fresh` creates all tables in the empty database (HR Studio's too, with no demo people), turns on the **"AutoCluster go-live"** set of modules (change it later in Settings → Modules), loads Approvals' starting expense and HR request types, creates the Payment Desk organisation, and creates the first admin account. Demo mode stays off.

It asks, in this order: the organisation's name, a short code for document numbers (e.g. `ACDRI`), address, GSTIN, phone and email (the last four may be left empty), then the admin's name, email and password (twice). The password is **not shown** while you type and is never printed. Run it **once**: if the database already has any table, or `DEMO_MODE=true` is set, it stops and changes nothing.

**Check:** open `https://erp.autoclusterpune.org`, sign in with the new admin account. `/api/health` now shows `{"ok":true}`.

### 10b. The website connection keys

The AutoCluster website's server talks to ERPOne using two values.
1. In the secret (Part 6, step 2), set `WEBSITE_API_KEY_ID` and `WEBSITE_API_SECRET` (a NEW pair for this copy, not the demo's: an ID such as `autocluster-web`, and a secret made with `openssl rand -hex 32`), and `WEBSITE_URL` (the website's address).
2. On the website's own hosting, set `ERP_API_KEY_ID` and `ERP_API_SECRET` to the same two values, and the ERP address to `https://erp.autoclusterpune.org`.
3. Restart the app (Part 12).

**Check:** in ERPOne, Settings → Connections shows the website as connected; send a test enquiry from the website.

### 10c. Email (Resend)

1. In Resend (resend.com) → **Domains**: the sending domain must be **Verified** (it already is if the Vercel site sends emails).
2. Resend → **API Keys** → create a key with **Sending access** only, for that domain.
3. In the secret (Part 6, step 2): `RESEND_API_KEY` (the new key), `EMAIL_FROM` (for example `ERPOne <erp@autoclusterpune.org>`), optional `EMAIL_REPLY_TO`. For Payment Desk emails to really leave, also `EMAIL_MODE=live`.
4. Restart the app (Part 12).

**Check:** Settings → Connections shows Email as connected.

### 10d. Bringing in the meal app's employee list (once, from an export)

ERPOne only links to the meal app; it never connects to it. To start with the same employees, we copy the list **once**: an export file made on the meal app's server, carried through a private place in our Mumbai S3 bucket, and read on the ERP server. **Nothing changes on the meal app's network, firewall or database.** The export only reads (one `SELECT`).

The file holds names, phone numbers and emails: it never goes into email, chat or a laptop, and it is deleted at every stop.

**Step 0. Before you start.**
- The meal app runs in **Europe (Stockholm), eu-north-1** (confirmed 15 Dec 2026). The ERP stays in **Mumbai**: the export file is copied from Stockholm straight into the ERP's private bucket in Mumbai (one small file; the copy across regions costs practically nothing).
- AWS console → switch the region selector (top right) to **Europe (Stockholm)** → **RDS** → **Databases** → the meal app's database. Write down its **Endpoint** (Connectivity & security). It isn't secret.
- **Get the project lead's approval before running anything on the meal app's server.** It is a live system that another team depends on.
- **Pick a time outside meal serving times** (not during breakfast, lunch, dinner or shift changes; for example mid-afternoon or late evening), so the export's one read can't slow the scanners.
- On the meal server, check what is there: `aws --version` and `docker --version`. If the AWS tool is missing, Step 2 uses Amazon's aws-cli Docker image instead; nothing is installed.

**Step 1. Allow the meal server to drop the file in our bucket (temporary).**
EC2 (region **Europe (Stockholm)**) → the meal app's server → **Security** tab → click its **IAM role** → **Add permissions** → **Create inline policy** → **JSON**, paste (use your bucket name from Part 7), name it `erpone-transfer-temporary`:
```json
{
  "Version": "2012-10-17",
  "Statement": [
    { "Effect": "Allow", "Action": "s3:PutObject", "Resource": "arn:aws:s3:::erpone-files-live/transfer/meal-employees.jsonl" }
  ]
}
```
It can write that one file and nothing else. (If the meal server has no IAM role, ask for help instead of making an access key.)

**Step 2. Make the export on the meal app's server.**
1. Copy the file `scripts/meals/export-employees.sql` from the ERPOne code to the meal server (open it, copy its text, and on the meal server run `nano export-employees.sql`, paste, save). It only contains a `SELECT`.
2. On the meal server, in the folder with that file (`bash (meal server)`). It asks for the meal app's existing database password (the `DB_PASSWORD` in the meal app's settings file) and doesn't show it while you type:
   ```bash
   had_mysql_image=$(sudo docker image inspect mysql:8.4 >/dev/null 2>&1 && echo yes || echo no)
   read -rsp "Meal database password: " MYSQL_PWD; echo; export MYSQL_PWD
   sudo -E docker run --rm -i -e MYSQL_PWD mysql:8.4 mysql --ssl-mode=REQUIRED -h <meal-db-endpoint> -u <existing user> <db> -N -B -r < export-employees.sql > meal-employees.jsonl
   unset MYSQL_PWD
   wc -l meal-employees.jsonl
   ```
   `<existing user>` and `<db>` are `DB_USER` and `DB_NAME` from the meal app's settings file (usually `meal_runtime` and `meal_management`). The last line shows how many employees were exported.
3. Send it to our bucket in Mumbai, then delete it from the meal server:
   ```bash
   if command -v aws >/dev/null; then
     aws s3 cp meal-employees.jsonl s3://erpone-files-live/transfer/meal-employees.jsonl --region ap-south-1
   else
     # No AWS tool on the server: Amazon's aws-cli image, with the server's own role (nothing installed, no keys).
     sudo docker run --rm -v "$PWD/meal-employees.jsonl:/x/meal-employees.jsonl:ro" amazon/aws-cli:2.22.0 \
       s3 cp /x/meal-employees.jsonl s3://erpone-files-live/transfer/meal-employees.jsonl --region ap-south-1
   fi
   rm -f meal-employees.jsonl export-employees.sql
   ```
4. Leave the meal server as it was: remove the Docker images used only for this (the mysql image only if it wasn't there before).
   ```bash
   [ "$had_mysql_image" = no ] && sudo docker image rm mysql:8.4
   sudo docker image rm amazon/aws-cli:2.22.0 2>/dev/null || true
   sudo docker image ls
   ```
   The last line should show the same images as before the export.

**Step 3. Import it on the ERP server** (`TOOLS` as in Part 10a). First take a manual snapshot of the ERP database (Part 4, "Before big changes"). Then see what it would add (changes nothing):
```bash
sudo docker run --rm --env-file /run/erpone/erpone.env "$TOOLS" \
  npm run meals:import-employees -- s3://erpone-files-live/transfer/meal-employees.jsonl
```
If the list looks right, run it for real. `--delete-source` deletes the file from S3 once the import has worked: **every version** of it, so no copy stays behind in the bucket's old versions (it prints how many it removed):
```bash
sudo docker run --rm --env-file /run/erpone/erpone.env "$TOOLS" \
  npm run meals:import-employees -- s3://erpone-files-live/transfer/meal-employees.jsonl --apply --delete-source
```
**Check:** sign in to ERPOne → **Settings → Users** and **HR Studio**: pick three people from the meal app and find them. Running the import again changes nothing (it skips people already there).

**Step 4. Remove the temporary access.** IAM → the meal server's role → **Permissions** → tick `erpone-transfer-temporary` → **Remove**. Then S3 → `erpone-files-live` → `transfer/` should be empty (delete anything left there).

---

## 11. Scheduled jobs (the clock service)

ERPOne has two jobs that a clock must start:

| Job | Address | When |
|---|---|---|
| Reminders, venue holds and payments | `/api/cron/every-15-minutes` | every 15 minutes (:00, :15, :30, :45) |
| Nightly clean-up | `/api/cron/clean-up` | daily 21:00 UTC (2:30 am India) |

The **scheduler** service in `compose.yaml` (`deploy/aws/scheduler.sh`) is that clock. It runs on the same server, calls the app directly inside the server (not over the internet), and sends `Authorization: Bearer <CRON_SECRET>` with each call; the app refuses any call without it. The secret comes from the same settings as the app (Part 6), so the two always match. Nothing to set up in AWS: no EventBridge, no extra cost. It starts and restarts together with the app.

**Check:** after 15 minutes, on the server:
```bash
cd /opt/erpone && sudo docker compose logs --tail 5 scheduler
```
shows lines like `… every-15-minutes -> 200`. (The same lines are in CloudWatch → Log groups → `/erpone/app`.)
A plain test that the jobs are protected: in Terminal on the Mac, `curl -i https://erp.autoclusterpune.org/api/cron/every-15-minutes` (no header) must answer **401**.

---

## 12. Installing a new version

Live only changes when you do this: a push to GitHub builds the new version in ECR, but the server keeps running the fixed version in `/opt/erpone/.env` (`ERP_IMAGE=…/erpone:<branch>-<commit>`), across reboots and restarts too.

1. GitHub has already built and tested the new version when the change was pushed (Part 8): Actions → **Docker and S3 check** must be green for that commit. Note its full 40-character commit (`git rev-parse <short commit>` on the Mac).
2. If the developer says this version changes the database, first take a manual snapshot (Part 4) and wait until it is **Available**. Then run the SQL file(s) they name, from the tools image **of that same commit** (the app keeps running on the old version; db/manual files only add, so the old version ignores them):
   ```bash
   C=<the 40-character commit>
   TOOLS="$(sed -n 's/^ERP_IMAGE=\(.*\):\([a-z0-9._-]*\)-[0-9a-f]\{40\}$/\1:tools-\2/p' /opt/erpone/.env)-$C"
   sudo docker pull "$TOOLS"
   sudo docker run --rm --env-file /run/erpone/erpone.env "$TOOLS" \
     sh -c 'psql "$DATABASE_URL" --single-transaction -v ON_ERROR_STOP=1 -f db/manual/<the file>.sql'
   ```
3. Install it (about 30 seconds away; the new image is downloaded first, while the app still runs):
   ```bash
   sudo /opt/erpone/install-version.sh <the 40-character commit>
   ```
   It prints the version it replaced (`Was:`). To move from `erp-modules` to `main`, put `BRANCH=main` in front.
4. **Check:** `https://erp.autoclusterpune.org/api/health` shows `{"ok":true}`; sign in and open a few pages.

**Going back to the previous version:** `sudo /opt/erpone/install-version.sh <the commit printed as "Was:">`. A db/manual update stays: it only added things, so the older version works with it.

A changed setting in the secret (Part 6) needs only a restart, which keeps the same version: `sudo /opt/erpone/start-erpone.sh`.

Once a month, also update the server itself: `sudo dnf upgrade -y` then reboot it from the EC2 console (about 1 minute away; `erpone.service` starts everything again).

---

## 13. Watching it (monitoring and logs)

- **Logs:** CloudWatch → **Log groups** → `/erpone/app`. Set **Retention** to 30 days (Actions → Edit retention) so logs don't pile up. Use "Search log group" to find errors.
- **Is it up?** Free outside check: create an account at an uptime service (for example UptimeRobot) and watch `https://erp.autoclusterpune.org/api/health` every 5 minutes, with email alerts to two people. `{"ok":false}` (status 503) means the app can't reach the database.
- **Server auto-repair:** EC2 → `erpone-server` → **Actions → Monitor and troubleshoot → Manage CloudWatch alarms** → add an alarm on **Status check failed (system)** with action **Recover**. AWS then moves the server to healthy hardware by itself.
- **Database:** RDS → `erpone-db` → **Monitoring**: CPU should mostly be under 60% and "Freeable memory" above 100 MB. If not, change the size to db.t4g.small (Modify → a short restart).
- **Bill:** Billing → **Budgets** → Create a monthly budget of $50 with email alerts at 80% and 100%.

---

## 14. If something breaks

| What you see | What to do |
|---|---|
| The site doesn't open at all | EC2 → is `erpone-server` **Running**? If not, **Start** it. If it is, connect (Part 5c) and run `cd /opt/erpone && sudo docker compose ps`. Anything not "running"? Run `sudo docker compose up -d`. |
| Browser warns about the certificate | Check the DNS record still points to the Elastic IP (`dig +short erp.autoclusterpune.org`), and that ports 80 and 443 are open in `erpone-server-sg`. Then `sudo docker compose restart caddy`. Full list of causes: Part 9c. |
| `/api/health` shows `{"ok":false}` | The app can't reach the database. RDS → is `erpone-db` **Available**? Was the password or endpoint changed? Check `DATABASE_URL` in the secret (Part 6), then restart (Part 12, step 3). |
| Errors after a new version | Go back to the previous version (Part 12). Then look at the logs (Part 13) and send the error lines (never the settings or the secret) to the developer. |
| Uploads fail | S3 bucket name/region in the secret (Part 6); the CORS rule (Part 7, step 6); the role's `erpone-server` policy (Part 5a); the server's metadata hop limit is 2 (Part 5b, step 8). |
| Reminders/emails stop | `sudo docker compose logs --tail 20 scheduler` on the server (Part 11). No lines: `sudo /opt/erpone/start-erpone.sh`. A 401 means `CRON_SECRET` is missing from the secret. |
| The app doesn't start after a reboot | `sudo systemctl status erpone` and `sudo journalctl -u erpone --no-pager | tail -20`. "AccessDenied" on the secret: the role's `erpone-server` policy (Part 5a). |
| Data deleted or wrong by mistake | Don't change anything else. Restore to a point in time just before (Part 4, "Backups and how to restore"). |
| The server is gone or broken beyond repair | Nothing important is lost (data is in RDS and S3). Do Parts 5 and 9 again with a new server (the settings are safe in Secrets Manager) and attach the same Elastic IP. |

Keep a short private note (in your password manager) with: the AWS account number, the region (ap-south-1), the database endpoint, the bucket name, the Elastic IP, and who has the admin login. The secrets themselves stay in Secrets Manager (`erpone/app-env`), nowhere else.
