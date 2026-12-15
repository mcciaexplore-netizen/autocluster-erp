# Moving ERPOne to AWS (Mumbai)

A step-by-step guide for the AutoCluster team. It is written for people who are not engineers.
Take it one part at a time. Each part ends with a check, so you know it worked before you go on.

- Commands shown as `zsh` run in **Terminal on your Mac**.
- Commands shown as `bash (server)` run **on the AWS server**, in the browser window AWS opens for you (Part 5).
- Never paste a password, key or secret into this file, an email or a chat. Only the **names** of settings appear here.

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
| Scheduled jobs | EventBridge Scheduler calls the two job addresses | Same | Same |
| Monthly cost (estimate) | **about $34 (₹3,300)** | about $71 (₹6,800) | about $87 (₹8,300), because it needs a paid network gateway (about $41) to reach a private database and the internet together |

**Our choice: one EC2 server.**

1. It is how your meal app already runs, so the team knows the screens.
2. It costs about half of the other options.
3. Nothing important lives on the server. The data is in the database (RDS, with daily backups) and files are in S3. If the server is lost, we make a new one from this guide in about an hour.
4. The database stays private (no internet access at all), and we need no extra paid network gateway.
5. If we grow, the same Docker image moves to ECS Express Mode without changes.

What we give up: during an update the site is away for about 30 seconds. Do updates outside office hours.

---

## 2. The cost estimate

Prices are AWS's published on-demand prices for **Asia Pacific (Mumbai), ap-south-1**, read from AWS's price lists on **11 December 2026**. They are **estimates**: the real bill depends on use. AWS India bills in rupees and adds **18% GST**.
Rupees use **₹96 per US dollar** (the 2026 rate; check today's rate).

| Item | Size | Price | Per month |
|---|---|---|---|
| EC2 server t4g.small (2 vCPU, 2 GB, ARM) | always on | $0.0112 an hour | $8.18 |
| Server disk (gp3) | 30 GB | $0.0912 per GB | $2.74 |
| Fixed public address (Elastic IP) | 1 | $0.005 an hour | $3.65 |
| Database RDS PostgreSQL db.t4g.micro, Single-AZ | always on | $0.021 an hour | $15.33 |
| Database disk (gp3) | 20 GB | $0.131 per GB | $2.62 |
| Database backups (7 days) | up to 20 GB | free up to the database's size | $0.00 |
| S3 file storage | 20 GB | $0.025 per GB, plus requests | $0.60 |
| ECR (Docker image storage) | 2 GB | $0.10 per GB | $0.20 |
| CloudWatch logs | about 1 GB | $0.67 per GB in, $0.03 per GB kept | $0.70 |
| EventBridge Scheduler | about 3,000 runs | first 14 million free | $0.00 |
| EventBridge API destination calls | about 3,000 | $0.24 per million | $0.00 |
| HTTPS certificate | Caddy + Let's Encrypt | free | $0.00 |
| DNS | stays at your DNS provider | | $0.00 (Route 53 would be $0.50) |
| Data sent out to users | under 100 GB | first 100 GB a month free | $0.00 |
| **Total** | | | **about $34 a month (₹3,300)** |
| **Total with 18% GST** | | | **about $40 a month (₹3,850)** |

If the database feels slow later: db.t4g.small adds $15.33 a month. A standby database copy in a second data centre (Multi-AZ) doubles the database lines.

For comparison, ECS Express Mode: Fargate 1 vCPU / 2 GB ARM ($21.21) + load balancer ($17.45 + about $2 use) + 3 public addresses ($10.95) + the same database, S3 and logs ($19.50) = about $71 (₹6,800).

Sources: AWS Price List files for ap-south-1 (EC2, RDS, S3, ECR, ECS/Fargate, Elastic Load Balancing, VPC, CloudWatch, EventBridge, Data Transfer, App Runner), published 10–11 December 2026; AWS App Runner availability change page; AWS ECS Express Mode documentation.

---

## 3. Before you start

You need:

1. The AWS account login (the same account as the meal app is fine) with administrator rights.
2. Access to your domain's DNS settings (where `autoclusterpune.org` is managed), to add one record.
3. A Mac with:
   - **Docker Desktop** (docker.com → Download for Mac. Choose "Apple chip" or "Intel chip" to match your Mac: Apple menu → About This Mac).
   - **AWS command line tool**. In Terminal:
     ```zsh
     brew install awscli
     ```
     (No Homebrew? Download the macOS installer from aws.amazon.com/cli.)
   - The ERPOne code folder (from GitHub), with Node.js 22 installed.
4. The current settings of the Vercel site (Vercel → the project → Settings → Environment Variables), to copy values from. Copy them straight into the server file in Part 6; never into a document.

In the AWS console, pick the region **Asia Pacific (Mumbai) ap-south-1** at the top right. Check it every time you open a new AWS page.

Sign the Mac's AWS tool in once (it asks for an access key of your own admin user; create one in IAM → Users → your user → Security credentials, and delete it when the move is finished):
```zsh
aws configure
# Default region name: ap-south-1     Default output format: json
```

---

## 4. The database (RDS PostgreSQL) with daily backups

1. AWS console → **RDS** → **Create database**.
2. Choose **Standard create**, engine **PostgreSQL**, the newest version offered (17 or later).
3. Template: **Dev/Test** (then change the settings below).
4. Deployment: **Single-AZ DB instance**.
5. DB instance identifier: `erpone-db`. Master username: `erpone_admin`.
6. Credentials: choose **Self managed**, tick **Auto generate password**. You will see the password **once** after creation: copy it straight into your password manager.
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
11. **Create database**. It takes about 10 minutes. Copy the password shown in the blue bar into your password manager now.
12. Open the database → **Connectivity & security** → copy the **Endpoint** (looks like `erpone-db.xxxx.ap-south-1.rds.amazonaws.com`).

The database address for the app is then (fill in the parts in your password manager, not here):
`postgres://erpone_admin:<password>@<endpoint>:5432/erpone?sslmode=verify-full`
If the password contains `@ : / ? # &` characters, ask for help to write it safely (they must be "percent-encoded").

**Check:** the database status says **Available**.

### Backups and how to restore

- AWS takes a **full backup every night** and also keeps the changes in between. You can go back to **any second** in the last 7 days ("point-in-time restore").
- Restore never overwrites the running database. It makes a **new copy** next to it:
  1. RDS → Databases → `erpone-db` → **Actions** → **Restore to point in time**.
  2. Pick the time just before the problem (times are in UTC: India time minus 5:30).
  3. Name the new copy `erpone-db-restored`, same size and settings as the original, same security group `erpone-db-sg`, Public access **No**.
  4. When it is Available, copy its endpoint, change `DATABASE_URL` in the server settings file (Part 6) to the new endpoint, and restart the app (Part 11, step 4).
  5. When everything is checked, rename or delete the old one.
- Before big changes (a new version that changes tables), also take a manual snapshot: `erpone-db` → **Actions** → **Take snapshot**. Snapshots stay until you delete them.

---

## 5. The server (EC2)

### 5a. A role for the server (permissions, no passwords)

1. AWS console → **IAM** → **Roles** → **Create role** → Trusted entity **AWS service**, use case **EC2** → Next.
2. Tick these AWS-managed policies:
   - `AmazonSSMManagedInstanceCore` (lets you open the server in the browser; no SSH keys needed)
   - `AmazonEC2ContainerRegistryReadOnly` (lets the server download the app image)
   - `CloudWatchAgentServerPolicy` (lets the server send its logs)
3. Name: `erpone-server-role` → **Create role**.
4. Open the role → **Add permissions** → **Create inline policy** → **JSON**, paste this (replace `erpone-files-live` if you choose another bucket name in Part 7), name it `erpone-files`:
   ```json
   {
     "Version": "2012-10-17",
     "Statement": [
       { "Effect": "Allow", "Action": ["s3:ListBucket"], "Resource": "arn:aws:s3:::erpone-files-live" },
       { "Effect": "Allow",
         "Action": ["s3:GetObject", "s3:PutObject", "s3:DeleteObject", "s3:AbortMultipartUpload", "s3:ListMultipartUploadParts"],
         "Resource": "arn:aws:s3:::erpone-files-live/*" },
       { "Effect": "Allow", "Action": ["logs:CreateLogGroup", "logs:CreateLogStream", "logs:PutLogEvents"], "Resource": "*" }
     ]
   }
   ```

### 5b. Start the server

1. AWS console → **EC2** → **Launch instance**.
2. Name: `erpone-server`.
3. Image: **Amazon Linux 2023**, architecture **64-bit (Arm)**.
4. Instance type: **t4g.small**.
5. Key pair: **Proceed without a key pair** (we use the browser connection).
6. Network settings → **Edit**: same VPC as the database. Create security group `erpone-server-sg` with these inbound rules:
   - HTTP, port 80, source Anywhere (needed for the certificate and to send visitors to https)
   - HTTPS, port 443, source Anywhere
   - Nothing else (no SSH).
7. Storage: **30 GiB gp3**.
8. Advanced details: IAM instance profile **erpone-server-role**. Metadata version **V2 only**, **Metadata response hop limit: 2** (needed so the app inside Docker can use the role).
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
   sudo curl -fsSL https://github.com/docker/compose/releases/latest/download/docker-compose-linux-aarch64 -o /usr/local/lib/docker/cli-plugins/docker-compose
   sudo chmod +x /usr/local/lib/docker/cli-plugins/docker-compose
   # 2 GB of extra memory on disk, so a busy moment can't stop the app
   sudo dd if=/dev/zero of=/swapfile bs=1M count=2048 && sudo chmod 600 /swapfile && sudo mkswap /swapfile && sudo swapon /swapfile
   echo '/swapfile swap swap defaults 0 0' | sudo tee -a /etc/fstab
   sudo mkdir -p /opt/erpone && cd /opt/erpone
   sudo docker compose version
   ```

**Check:** the last line prints a Docker Compose version.

---

## 6. The settings file on the server

The app reads its settings from one private file on the server: `/opt/erpone/erpone.env`.
Only the server and AWS administrators can read it. It is never in GitHub or in the Docker image.

1. On the server:
   ```bash
   sudo touch /opt/erpone/erpone.env && sudo chmod 600 /opt/erpone/erpone.env
   sudo nano /opt/erpone/erpone.env
   ```
2. Type one setting per line as `NAME=value`, with no spaces around `=` and no quotes. Paste each value from your password manager or Vercel. Save with **Ctrl+O, Enter**, close with **Ctrl+X**.

**Required**

| Name | What to put |
|---|---|
| `DATABASE_URL` | The database address from Part 4 |
| `AUTH_SECRET` | The same value as on Vercel live (keeps everyone's settings working). New site: make one with `openssl rand -hex 32` |
| `APP_ENV` | `live` |
| `APP_HOSTS` | `erp.autoclusterpune.org` (the address people type; lets sign-in accept it) |
| `BETTER_AUTH_URL` | `https://erp.autoclusterpune.org` |
| `STORAGE_PROVIDER` | `s3` |
| `S3_BUCKET` | `erpone-files-live` (Part 7) |
| `S3_REGION` | `ap-south-1` |
| `CRON_SECRET` | A new long random value: `openssl rand -hex 32`. You will need it again in Part 9. |

**Optional (copy from Vercel those you use)**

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
7. Optional, to save money on unfinished uploads: **Management** → **Create lifecycle rule** → "Delete expired object delete markers or incomplete multipart uploads" → incomplete uploads after **7 days**.

Files already on Vercel Blob need moving once; ask the developer for the copy step when you are ready to switch.

---

## 8. Build the app image and send it to AWS (ECR)

Do this on your Mac, in Terminal, inside the ERPOne folder.

1. Once: create the image store and look up your account number (a 12-digit number; not secret):
   ```zsh
   aws ecr create-repository --repository-name erpone --region ap-south-1
   aws ecr create-repository --repository-name erpone-tools --region ap-south-1
   ACCOUNT=$(aws sts get-caller-identity --query Account --output text)
   REG="$ACCOUNT.dkr.ecr.ap-south-1.amazonaws.com"
   ```
2. Optional but recommended: test the image on your Mac first (needs a test database, never live):
   ```zsh
   DATABASE_URL='postgres://…a test database…' scripts/docker-check.sh
   ```
   It builds the image, starts it with throwaway settings, and prints **PASS** or **FAIL**.
   GitHub also runs this check by itself on every push to `erp-modules` (GitHub → the repository → **Actions** → **Docker and S3 check**), together with a test of file storage against a stand-in for S3. A green tick there means the image builds and starts. That check runs on Intel-type machines; to also try a build for the server's ARM chip, open that check → **Run workflow** → tick **Also build for arm64** (it takes a long time).
3. Build for the server's chip (ARM) and send it (each time there is a new version):
   ```zsh
   aws ecr get-login-password --region ap-south-1 | docker login --username AWS --password-stdin "$REG"
   VERSION=$(git rev-parse --short HEAD)
   docker build --platform linux/arm64 -t "$REG/erpone:$VERSION" -t "$REG/erpone:latest" .
   docker push "$REG/erpone:$VERSION" && docker push "$REG/erpone:latest"
   docker build --platform linux/arm64 --target tools -t "$REG/erpone-tools:latest" .
   docker push "$REG/erpone-tools:latest"
   ```
   The first build takes 5–15 minutes. On an Intel Mac it is slower (it imitates the ARM chip).
4. Optional: in ECR → `erpone` → **Lifecycle policy**, keep only the last 5 images.

**Check:** ECR → Repositories → `erpone` shows an image tagged `latest`.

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

On the server. Replace `123456789012` with your account number in the first line:
```bash
REG=123456789012.dkr.ecr.ap-south-1.amazonaws.com
cd /opt/erpone
sudo tee Caddyfile >/dev/null <<'EOF'
erp.autoclusterpune.org {
    encode gzip
    reverse_proxy erp:3000
}
EOF
sudo tee compose.yaml >/dev/null <<EOF
services:
  erp:
    image: $REG/erpone:latest
    env_file: /opt/erpone/erpone.env
    restart: unless-stopped
    logging:
      driver: awslogs
      options:
        awslogs-region: ap-south-1
        awslogs-group: /erpone/app
        awslogs-create-group: "true"
  caddy:
    image: caddy:2
    restart: unless-stopped
    ports: ["80:80", "443:443"]
    volumes:
      - ./Caddyfile:/etc/caddy/Caddyfile:ro
      - caddy_data:/data
      - caddy_config:/config
    depends_on: [erp]
volumes:
  caddy_data:
  caddy_config:
EOF
aws ecr get-login-password --region ap-south-1 | sudo docker login --username AWS --password-stdin "$REG"
sudo docker compose pull && sudo docker compose up -d
```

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
On the server:
```bash
REG=123456789012.dkr.ecr.ap-south-1.amazonaws.com
aws ecr get-login-password --region ap-south-1 | sudo docker login --username AWS --password-stdin "$REG"
sudo docker run -it --rm --env-file /opt/erpone/erpone.env "$REG/erpone-tools:latest" npm run setup:fresh
```
`setup:fresh` creates all tables in the empty database (HR Studio's too, with no demo people), turns on the **"AutoCluster go-live"** set of modules (change it later in Settings → Modules), loads Approvals' starting expense and HR request types, creates the Payment Desk organisation, and creates the first admin account. Demo mode stays off.

It asks, in this order: the organisation's name, a short code for document numbers (e.g. `ACDRI`), address, GSTIN, phone and email (the last four may be left empty), then the admin's name, email and password (twice). The password is **not shown** while you type and is never printed. Run it **once**: if the database already has any table, or `DEMO_MODE=true` is set, it stops and changes nothing.

**Check:** open `https://erp.autoclusterpune.org`, sign in with the new admin account. `/api/health` now shows `{"ok":true}`.

### 10b. The website connection keys

The AutoCluster website's server talks to ERPOne using two values.
1. In the server settings file (Part 6), set `WEBSITE_API_KEY_ID` and `WEBSITE_API_SECRET` (a NEW pair for this copy, not the demo's: an ID such as `autocluster-web`, and a secret made with `openssl rand -hex 32`), and `WEBSITE_URL` (the website's address).
2. On the website's own hosting, set `ERP_API_KEY_ID` and `ERP_API_SECRET` to the same two values, and the ERP address to `https://erp.autoclusterpune.org`.
3. Restart the app (Part 11, step 4).

**Check:** in ERPOne, Settings → Connections shows the website as connected; send a test enquiry from the website.

### 10c. Email (Resend)

1. In Resend (resend.com) → **Domains**: the sending domain must be **Verified** (it already is if the Vercel site sends emails).
2. Resend → **API Keys** → create a key with **Sending access** only, for that domain.
3. In the server settings file: `RESEND_API_KEY` (the new key), `EMAIL_FROM` (for example `ERPOne <erp@autoclusterpune.org>`), optional `EMAIL_REPLY_TO`. For Payment Desk emails to really leave, also `EMAIL_MODE=live`.
4. Restart the app (Part 11, step 4).

**Check:** Settings → Connections shows Email as connected.

### 10d. Bringing in the meal app's employee list (once, from an export)

ERPOne only links to the meal app; it never connects to it. To start with the same employees, we copy the list **once**: an export file made on the meal app's server, carried through a private place in our Mumbai S3 bucket, and read on the ERP server. **Nothing changes on the meal app's network, firewall or database.** The export only reads (one `SELECT`).

The file holds names, phone numbers and emails: it never goes into email, chat or a laptop, and it is deleted at every stop.

**Step 0. Before you start.**
- The meal app runs in **Europe (Stockholm), eu-north-1** (confirmed 15 Dec 2026). The ERP stays in **Mumbai**: the export file is copied from Stockholm straight into the ERP's private bucket in Mumbai (one small file; the copy across regions costs practically nothing).
- AWS console → switch the region selector (top right) to **Europe (Stockholm)** → **RDS** → **Databases** → the meal app's database. Write down its **Endpoint** (Connectivity & security). It isn't secret.
- **Get the project lead's approval before running anything on the meal app's server.** It is a live system that another team depends on.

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
   read -rsp "Meal database password: " MYSQL_PWD; echo; export MYSQL_PWD
   sudo -E docker run --rm -i -e MYSQL_PWD mysql:8.4 mysql --ssl-mode=REQUIRED -h <meal-db-endpoint> -u <existing user> <db> -N -B -r < export-employees.sql > meal-employees.jsonl
   unset MYSQL_PWD
   wc -l meal-employees.jsonl
   ```
   `<existing user>` and `<db>` are `DB_USER` and `DB_NAME` from the meal app's settings file (usually `meal_runtime` and `meal_management`). The last line shows how many employees were exported.
3. Send it to our bucket in Mumbai, then delete it from the meal server:
   ```bash
   aws s3 cp meal-employees.jsonl s3://erpone-files-live/transfer/meal-employees.jsonl --region ap-south-1
   rm -f meal-employees.jsonl export-employees.sql
   ```

**Step 3. Import it on the ERP server** (`REG` as in Part 10a). First take a manual snapshot of the ERP database (Part 4, "Before big changes"). Then see what it would add (changes nothing):
```bash
sudo docker run --rm --env-file /opt/erpone/erpone.env "$REG/erpone-tools:latest" \
  npm run meals:import-employees -- s3://erpone-files-live/transfer/meal-employees.jsonl
```
If the list looks right, run it for real. `--delete-source` deletes the file from S3 once the import has worked:
```bash
sudo docker run --rm --env-file /opt/erpone/erpone.env "$REG/erpone-tools:latest" \
  npm run meals:import-employees -- s3://erpone-files-live/transfer/meal-employees.jsonl --apply --delete-source
```
**Check:** sign in to ERPOne → **Settings → Users** and **HR Studio**: pick three people from the meal app and find them. Running the import again changes nothing (it skips people already there).

**Step 4. Remove the temporary access.** IAM → the meal server's role → **Permissions** → tick `erpone-transfer-temporary` → **Remove**. Then S3 → `erpone-files-live` → `transfer/` should be empty (delete anything left there).

---

## 11. Scheduled jobs (EventBridge)

ERPOne has two jobs that a clock must start:

| Job | Address | When |
|---|---|---|
| Reminders, venue holds and payments | `https://erp.autoclusterpune.org/api/cron/every-15-minutes` | every 15 minutes |
| Nightly clean-up | `https://erp.autoclusterpune.org/api/cron/clean-up` | daily 21:00 UTC (2:30 am India) |

Each call must carry this header, or the app refuses it:
`Authorization: Bearer <the CRON_SECRET value>`

How the header gets sent: an EventBridge **Connection** stores the header (as an "API key" whose name is `Authorization` and whose value is the word `Bearer`, one space, then the secret). AWS keeps it encrypted and adds it to every call. EventBridge **Scheduler** is the clock; it drops a small message on the event bus; a **Rule** passes that message to the **API destination**, which makes the call with the header.

1. **Connection** (once): AWS console → **Amazon EventBridge** → **Integration → Connections** → **Create connection**.
   - Name `erpone-cron`. Destination type **Other**. Authorization type **API Key**.
   - API key name: `Authorization`
   - Value: `Bearer ` followed by the CRON_SECRET (paste from your password manager).
   - Create.
2. **API destinations** (two): **Integration → API destinations** → **Create API destination**.
   - `erpone-every-15-minutes`: endpoint the first address above, HTTP method **GET**, connection `erpone-cron`, rate limit 1 per second.
   - `erpone-clean-up`: endpoint the second address, **GET**, connection `erpone-cron`.
3. **Rules** (two): **Buses → Rules** → bus **default** → **Create rule**, type **Rule with an event pattern**.
   - Name `erpone-every-15-minutes`. Event source **Other**. Event pattern → **Custom pattern (JSON editor)**:
     ```json
     { "source": ["erpone.schedule"], "detail-type": ["every-15-minutes"] }
     ```
   - Target: **EventBridge API destination** → `erpone-every-15-minutes`. Let it create a new role.
   - Additional settings → **Retry policy**: maximum age **5 minutes**, retry attempts **0**. (EventBridge stops waiting after 5 seconds, but the app keeps working on the job; a retry would start it twice.)
   - Do the same for `erpone-clean-up` with `"detail-type": ["clean-up"]` and the second API destination.
4. **Schedules** (two): **Amazon EventBridge Scheduler** → **Schedules** → **Create schedule**.
   - Name `erpone-every-15-minutes`. **Recurring**, **Rate-based**: `15 minutes`. Flexible time window **Off**. Time zone **UTC**.
   - Target: **EventBridge PutEvents** (under templated targets) → event bus **default** → Detail-type `every-15-minutes`, Source `erpone.schedule`, Detail `{}`.
   - Retry policy: **off**. Let it create a new role.
   - The second one: name `erpone-clean-up`, **Cron-based**: `0 21 * * ? *` (UTC), detail-type `clean-up`, same source.

**Check:** after 15 minutes, CloudWatch → Log groups → `/erpone/app` shows a line for the every-15-minutes call; EventBridge → Rules → `erpone-every-15-minutes` → **Monitoring** shows invocations and no failed ones.
(A plain test: in Terminal, `curl -i https://erp.autoclusterpune.org/api/cron/every-15-minutes` without the header must answer **401**, which proves it's protected.)

---

## 12. Installing a new version

1. On the Mac: Part 8, step 3 (build and push). Note the version printed by `git rev-parse --short HEAD`.
2. If the developer says this version changes the database, first take a manual snapshot (Part 4), then run the SQL file(s) they name, on the server:
   ```bash
   sudo docker run --rm --env-file /opt/erpone/erpone.env "$REG/erpone-tools:latest" \
     sh -c 'psql "$DATABASE_URL" --single-transaction -v ON_ERROR_STOP=1 -f db/manual/<the file>.sql'
   ```
3. Choose a quiet time (evening).
4. On the server:
   ```bash
   cd /opt/erpone
   aws ecr get-login-password --region ap-south-1 | sudo docker login --username AWS --password-stdin "$REG"
   sudo docker compose pull && sudo docker compose up -d
   ```
   (After changing only the settings file, just the last line is needed: `sudo docker compose up -d --force-recreate erp`.)
5. **Check:** `https://erp.autoclusterpune.org/api/health` shows `{"ok":true}`; sign in and open a few pages.

**Going back to the previous version:** in `compose.yaml` change `erpone:latest` to `erpone:<previous version>` and run step 4 again.

Once a month, also update the server itself: `sudo dnf upgrade -y` then reboot it from the EC2 console (about 1 minute away).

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
| `/api/health` shows `{"ok":false}` | The app can't reach the database. RDS → is `erpone-db` **Available**? Was the password or endpoint changed? Check `DATABASE_URL` in the settings file, then restart (Part 12, step 4, last line). |
| Errors after a new version | Go back to the previous version (Part 12). Then look at the logs (Part 13) and send the error lines (never the settings file) to the developer. |
| Uploads fail | S3 bucket name/region in the settings file; the CORS rule (Part 7, step 6); the role's `erpone-files` policy (Part 5a); the server's metadata hop limit is 2 (Part 5b, step 8). |
| Reminders/emails stop | EventBridge → Rules → Monitoring for failed calls. A 401 means the `CRON_SECRET` in the settings file and the Connection differ: make them the same. |
| Data deleted or wrong by mistake | Don't change anything else. Restore to a point in time just before (Part 4, "Backups and how to restore"). |
| The server is gone or broken beyond repair | Nothing important is lost (data is in RDS and S3). Do Parts 5, 6 and 9 again with a new server and attach the same Elastic IP. |

Keep a short private note (in your password manager) with: the AWS account number, the region (ap-south-1), the database endpoint, the bucket name, the Elastic IP, and who has the admin login. Never the secrets themselves outside the password manager.
