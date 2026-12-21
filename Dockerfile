
# Dipin ke digest build sukses terakhir: rilis node:26-alpine yang lebih baru
# (Alpine baru) tidak lagi menyediakan postgresql16-client untuk pg_dump.
FROM node:26-alpine@sha256:0b8e30cad39525bc7475b098af04fae90f37a981945a51bc129288087ec9129f AS base
RUN apk add --no-cache libc6-compat openssl

# Install dependencies only when needed
FROM base AS deps
WORKDIR /app

# Install dependencies based on the preferred package manager
COPY package.json package-lock.json* ./
COPY vendor/node-domexception ./vendor/node-domexception
RUN \
  if [ -f package-lock.json ]; then npm ci; \
  else echo "Lockfile not found." && exit 1; \
  fi

# Rebuild the source code only when needed
FROM base AS builder
WORKDIR /app

# Deployment identity for Next.js version-skew protection. The value is baked
# into the build (and kept for runtime) so a stale client can detect a
# mismatch and reload instead of rendering an empty page.
ARG NEXT_DEPLOYMENT_ID
ENV NEXT_DEPLOYMENT_ID=${NEXT_DEPLOYMENT_ID}

COPY --from=deps /app/node_modules ./node_modules
COPY . .

# Generate Prisma Client
RUN npx prisma generate

# Aset saran wajah kiosk (model ONNX + WASM onnxruntime-web) ke public/; sha256
# model dicek, build gagal bila tidak cocok.
RUN node scripts/fetch-face-assets.mjs

# Next.js collects completely anonymous telemetry data about general usage.
# Learn more here: https://nextjs.org/telemetry
# Uncomment the following line in case you want to disable telemetry during the build.
# ENV NEXT_TELEMETRY_DISABLED 1


# Compile standalone tooling and its shared cores without emitting JS into src.
# Preserve the scripts/prisma entry paths when copying this isolated output.
RUN npx tsc \
  prisma/seed.ts \
  prisma/seed-baseline.ts \
  prisma/fix-coa.ts \
  scripts/provision-tenant.ts \
  scripts/migrate-all-tenants.ts \
  scripts/backup-release-databases.ts \
  scripts/cleanup-performance-metrics.ts \
  scripts/correct-sales-invoice-date.ts \
  scripts/recover-return-credit.ts \
  scripts/reconcile-production-scrap.ts \
  scripts/normalize-absorbed-scrap.ts \
  scripts/attribute-operational-opening.ts \
  --ignoreConfig --types node --module CommonJS --target ES2020 --esModuleInterop --skipLibCheck \
  --rootDir . --outDir /app/ops-dist

# Bundle the thin operational wrapper with the same service code as the UI.
RUN ./node_modules/.bin/esbuild scripts/start-production-cost-period.ts --bundle --platform=node --external:@prisma/client --format=cjs --outfile=/app/ops-dist/scripts/start-production-cost-period.js
RUN node /app/ops-dist/scripts/start-production-cost-period.js --help
RUN ./node_modules/.bin/esbuild scripts/close-stale-shells.ts --bundle --platform=node --external:@prisma/client --format=cjs --outfile=/app/ops-dist/scripts/close-stale-shells.js
RUN node /app/ops-dist/scripts/close-stale-shells.js --help
RUN ./node_modules/.bin/esbuild scripts/align-stock-ledger-rounding.ts --bundle --platform=node --external:@prisma/client --format=cjs --outfile=/app/ops-dist/scripts/align-stock-ledger-rounding.js
RUN node /app/ops-dist/scripts/align-stock-ledger-rounding.js --help
RUN ./node_modules/.bin/esbuild scripts/align-stock-ledger-material.ts --bundle --platform=node --external:@prisma/client --format=cjs --outfile=/app/ops-dist/scripts/align-stock-ledger-material.js
RUN node /app/ops-dist/scripts/align-stock-ledger-material.js --help
RUN ./node_modules/.bin/esbuild scripts/backfill-order-end-dates.ts --bundle --platform=node --external:@prisma/client --format=cjs --outfile=/app/ops-dist/scripts/backfill-order-end-dates.js
RUN node /app/ops-dist/scripts/backfill-order-end-dates.js --help
RUN ./node_modules/.bin/esbuild scripts/correct-operational-basis.ts --bundle --platform=node --external:@prisma/client --format=cjs --outfile=/app/ops-dist/scripts/correct-operational-basis.js
RUN node /app/ops-dist/scripts/correct-operational-basis.js --help

# The TypeScript worker exceeds Node's ~2 GiB default heap on CI.
# Scope the larger heap to this build command; do not change runtime limits.
RUN NODE_OPTIONS="--max-old-space-size=4096" npm run build

# Production image, copy all the files and run next
FROM base AS runner
WORKDIR /app

# Install PostgreSQL client (pg_dump) for pre-migration DB snapshots.
# Server runs postgres:15; pg_dump 16 is backward-compatible with v15 servers.
RUN apk add --no-cache postgresql16-client

ENV NODE_ENV=production
# Uncomment the following line in case you want to disable telemetry during runtime.
# ENV NEXT_TELEMETRY_DISABLED 1

RUN addgroup --system --gid 1001 nodejs
RUN adduser --system --uid 1001 nextjs




COPY --from=deps --chown=nextjs:nodejs /app/vendor/node-domexception ./vendor/node-domexception
COPY --from=builder /app/public ./public

# Set the correct permission for prerender cache
RUN mkdir .next
RUN chown nextjs:nodejs .next

# Automatically leverage output traces to reduce image size
# https://nextjs.org/docs/advanced-features/output-file-tracing
COPY --from=builder --chown=nextjs:nodejs /app/.next/standalone ./
COPY --from=builder --chown=nextjs:nodejs /app/.next/static ./.next/static

# Copy Prisma schema and migrations if needed for runtime migrations
COPY --from=builder /app/prisma ./prisma

# Explicit operational entrypoints: new scripts must be deliberately opted in.
# Keep current manual repair/audit capabilities until their owners retire them.
COPY --from=builder --chown=nextjs:nodejs \
  /app/ops-dist/scripts/provision-tenant.js \
  /app/ops-dist/scripts/migrate-all-tenants.js \
  /app/ops-dist/scripts/backup-release-databases.js \
  /app/ops-dist/scripts/cleanup-performance-metrics.js \
  /app/ops-dist/scripts/correct-sales-invoice-date.js \
  /app/ops-dist/scripts/recover-return-credit.js \
  /app/ops-dist/scripts/reconcile-production-scrap.js \
  /app/ops-dist/scripts/normalize-absorbed-scrap.js \
  /app/ops-dist/scripts/start-production-cost-period.js \
  /app/ops-dist/scripts/close-stale-shells.js \
  /app/ops-dist/scripts/align-stock-ledger-rounding.js \
  /app/ops-dist/scripts/align-stock-ledger-material.js \
  /app/ops-dist/scripts/backfill-order-end-dates.js \
  /app/ops-dist/scripts/attribute-operational-opening.js \
  /app/ops-dist/scripts/correct-operational-basis.js \
  /app/scripts/audit-duplicate-production-voids.js \
  /app/scripts/check-ob.js \
  /app/scripts/run-product-learning.mjs \
  /app/scripts/repair-maklon-sales-order-locations.js \
  /app/scripts/repair-maklon-stock-locations.js \
  ./scripts/
COPY --from=builder --chown=nextjs:nodejs \
  /app/ops-dist/src/lib/ops/tenant-migrations.js \
  /app/ops-dist/src/lib/ops/release-database-backups.js \
  /app/ops-dist/src/lib/ops/performance-metrics-cleanup.js \
  /app/ops-dist/src/lib/ops/return-credit-recovery.js \
  /app/ops-dist/src/lib/ops/production-scrap-reconciliation.js \
  /app/ops-dist/src/lib/ops/absorbed-scrap-normalization.js \
  /app/ops-dist/src/lib/ops/operational-opening-attribution.js \
  ./src/lib/ops/

# Operational CLIs are outside Next's route trace. Ship the installed Prisma CLI
# and its runtime dependencies explicitly; startup must not download tooling.
COPY --from=builder /app/node_modules/prisma ./node_modules/prisma
# seed-baseline uses bcryptjs; it is not guaranteed by the app's output trace.
COPY --from=builder /app/node_modules/bcryptjs ./node_modules/bcryptjs
COPY --from=builder /app/node_modules/@prisma/engines ./node_modules/@prisma/engines
COPY --from=builder /app/node_modules/@prisma/engines-version ./node_modules/@prisma/engines-version
COPY --from=builder /app/node_modules/@prisma/debug ./node_modules/@prisma/debug
COPY --from=builder /app/node_modules/@prisma/fetch-engine ./node_modules/@prisma/fetch-engine
COPY --from=builder /app/node_modules/@prisma/get-platform ./node_modules/@prisma/get-platform

# Pemeriksa mesin wajah server (dijalankan di layer akhir di bawah).
COPY --from=builder --chown=nextjs:nodejs \
  /app/scripts/check-face-runtime.mjs \
  ./scripts/check-face-runtime.mjs

# Copy runtime and one-shot release entrypoints.
COPY --chown=nextjs:nodejs entrypoint.sh release-migrate.sh ./
RUN chmod +x entrypoint.sh release-migrate.sh

# Retain the existing seed entrypoints and the seedCoA helper dependency.
COPY --from=builder --chown=nextjs:nodejs \
  /app/ops-dist/prisma/seed.js \
  /app/ops-dist/prisma/seed-baseline.js \
  /app/ops-dist/prisma/fix-coa.js \
  /app/ops-dist/prisma/seed-coa.js \
  ./prisma/

USER nextjs
# Test the final runtime layer, not merely the dependency-rich build stage.
RUN node scripts/start-production-cost-period.js --help
RUN node scripts/close-stale-shells.js --help
RUN node scripts/align-stock-ledger-rounding.js --help
RUN node scripts/align-stock-ledger-material.js --help
RUN node scripts/backfill-order-end-dates.js --help
# Mesin wajah server: model + WASM onnxruntime-web (node) harus ada di hasil
# standalone, sharp harus termuat, dan sesi YuNet harus bisa dibuat. Gagal =
# build gagal (berkas WASM dimuat lewat path runtime, tidak selalu ikut trace).
RUN node scripts/check-face-runtime.mjs

EXPOSE 3000

ENV PORT=3000
# set hostname to localhost
ENV HOSTNAME="0.0.0.0"

# Keep the runtime deployment id identical to the value used at build time.
ARG NEXT_DEPLOYMENT_ID
ENV NEXT_DEPLOYMENT_ID=${NEXT_DEPLOYMENT_ID}

ENTRYPOINT ["./entrypoint.sh"]
