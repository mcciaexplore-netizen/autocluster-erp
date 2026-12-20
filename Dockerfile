# syntax=docker/dockerfile:1.7
#
# ERPOne production image (for AWS: one EC2 server, ECS/Fargate or App Runner). Vercel does not use this file.
#
#   docker build -t erpone .                      the app (the last stage, "runner")
#   docker build --target tools -t erpone-tools .  the set-up tools (npm run setup:fresh, psql); see AWS-SETUP.md
#
# Settings and secrets are NOT baked in: they are given when the container starts (see AWS-SETUP.md).
# Debian "slim" (not Alpine): the image library (sharp) and the audio converter (ffmpeg-static) ship glibc builds.
# Builds for the machine it runs on; the AWS server (t3a, x86) gets linux/amd64 images from GitHub Actions (AWS-SETUP.md 8).

ARG NODE_IMAGE=node:22-bookworm-slim
ARG RDS_CA_URL=https://truststore.pki.rds.amazonaws.com/global/global-bundle.pem

# ---- 1. Libraries ---------------------------------------------------------------------------------
FROM ${NODE_IMAGE} AS deps
WORKDIR /app
COPY package.json package-lock.json ./
# Every library, including the build tools; ffmpeg-static downloads its Linux program here.
RUN --mount=type=cache,target=/root/.npm npm ci --no-audit --no-fund

# ---- 2. Build -------------------------------------------------------------------------------------
FROM ${NODE_IMAGE} AS builder
WORKDIR /app
# The type check inside next build needs more than Node's default memory since Module 5 (Projects): 8 GB, as in
# package.json's build and typecheck scripts.
ENV NEXT_TELEMETRY_DISABLED=1 \
    NEXT_OUTPUT=standalone \
    NODE_OPTIONS=--max-old-space-size=8192
COPY --from=deps /app/node_modules ./node_modules
COPY . .
# The Audio Translation browser bundle (committed already; rebuilt so it always matches the code), then the app.
RUN npm run audio:build && npm run build
# HR Studio's Excel import runs lib/hrstudio/server/excel-worker.cjs as a plain file in a worker thread, so the
# bundler never sees its one library (exceljs). Install that library, same version, in a folder of its own that
# is copied next to the worker (Node looks in the worker's own folder first).
RUN --mount=type=cache,target=/root/.npm \
    mkdir -p /worker-deps && cd /worker-deps && echo '{"private":true}' > package.json && \
    npm install --no-audit --no-fund --omit=dev --no-package-lock \
      "exceljs@$(node -p "require('/app/node_modules/exceljs/package.json').version")"

# ---- 3. Set-up tools (optional image; not used to serve the app) ------------------------------------
# The full source with every library, plus psql: for the one-time `npm run setup:fresh`, the SQL updates in
# db/manual/, and `npm run users:create-admin`, run once from inside AWS where the database can be reached.
FROM builder AS tools
ARG RDS_CA_URL
RUN apt-get update && apt-get install -y --no-install-recommends postgresql-client && rm -rf /var/lib/apt/lists/*
ADD --chmod=644 ${RDS_CA_URL} /etc/ssl/certs/rds-global-bundle.pem
ENV NODE_ENV=production \
    NODE_EXTRA_CA_CERTS=/etc/ssl/certs/rds-global-bundle.pem \
    PGSSLROOTCERT=/etc/ssl/certs/rds-global-bundle.pem
CMD ["bash"]

# ---- 4. Run (the app) -----------------------------------------------------------------------------
FROM ${NODE_IMAGE} AS runner
ARG RDS_CA_URL
WORKDIR /app
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    PORT=3000 \
    HOSTNAME=0.0.0.0 \
    APP_ENV=live \
    NODE_EXTRA_CA_CERTS=/etc/ssl/certs/rds-global-bundle.pem

# Amazon RDS certificates: the app checks the database's certificate in full, and Amazon's RDS certificate authority
# isn't in Node's built-in list, so add Amazon's published bundle (public certificates, no secrets).
# The slim image has no /etc/ssl: create it openable first, or ADD --chmod=644 makes the folders 644 too and Node,
# which looks for /etc/ssl/openssl.cnf at every start, fails with "Permission denied" as the app's user.
RUN mkdir -p -m 755 /etc/ssl /etc/ssl/certs
ADD --chmod=644 ${RDS_CA_URL} /etc/ssl/certs/rds-global-bundle.pem

# A normal user, not root.
RUN groupadd --system --gid 1001 nodejs && useradd --system --uid 1001 --gid nodejs --no-create-home nextjs

# The self-contained server (only the files it uses), the browser files and the public folder.
COPY --from=builder --chown=nextjs:nodejs /app/.next/standalone ./
COPY --from=builder --chown=nextjs:nodejs /app/.next/static ./.next/static
COPY --from=builder --chown=nextjs:nodejs /app/public ./public
# Files the server reads by path at run time that the build's file tracing leaves out (checked in .next/standalone,
# Next.js 16.4): HR Studio's Excel worker, its library and its database schema.
COPY --from=builder --chown=nextjs:nodejs /app/lib/hrstudio/server/excel-worker.cjs ./lib/hrstudio/server/excel-worker.cjs
COPY --from=builder --chown=nextjs:nodejs /worker-deps/node_modules ./lib/hrstudio/server/node_modules
COPY --from=builder --chown=nextjs:nodejs /app/lib/hrstudio/database/schema.sql ./lib/hrstudio/database/schema.sql

USER nextjs
# Fails the build (not the first start) if Node can't start as the app's user.
RUN node -e "require('node:crypto').randomBytes(1)"
EXPOSE 3000

# Healthy = the app answers and can reach its database (GET /api/health -> {"ok":true}).
HEALTHCHECK --interval=30s --timeout=5s --start-period=40s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/api/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"

CMD ["node", "server.js"]
