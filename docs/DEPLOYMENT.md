# Deployment Instructions

## Prerequisites

- Docker Engine installed
- Docker Compose installed (v2.x recommended)

## Setup

1.  **Clone the repository** to your VPS.
2.  **Configure Environment Variables**:

    ```bash
    cp .env.example .env
    ```

    Edit `.env` and set a secure `AUTH_SECRET`:

    ```bash
    openssl rand -base64 32
    ```

    **Critical (multi-tenant)**: This app serves each tenant on its own subdomain
    (e.g. `kiyowo.polyflow.uk`) and the superadmin on `admin.polyflow.uk`. Do
    **not** pin `NEXTAUTH_URL`/`AUTH_URL` to a single domain — it breaks auth on
    the other hosts. Instead set `AUTH_TRUST_HOST=true` so Auth.js trusts the
    reverse proxy's `Host`/`X-Forwarded-*` headers:

    ```bash
    AUTH_TRUST_HOST=true
    NEXTAUTH_URL_INTERNAL=http://localhost:3000 # internal container calls only
    ```

    Ensure nginx forwards `Host $host` and `X-Forwarded-Proto $scheme` for every
    subdomain.

    Update `DATABASE_URL` if you are using an external database. If using the included Postgres service, use the internal container port 5432:
    `DATABASE_URL=postgresql://polyflow:polyflow@polyflow-db:5432/polyflow`

## CI/CD Pipeline (GitHub Actions)

This project uses two **GitHub Actions** workflows. `.github/workflows/ci.yml` runs the guard, lint/typecheck and Nginx validation and builds both immutable images on push; it does not run the test suite (owner decision 2026-12-18). The owner runs the full suite periodically via `.github/workflows/full-test.yml` (manual dispatch only, no image, manifest or deploy). `.github/workflows/production.yml` runs on the weekday schedule or urgent manual dispatch and only verifies that Push CI evidence before deploying it to the VPS via SSH.

### Prerequisites

To enable this workflow, you must verify the following in your repository settings:

1.  **Actions Secrets**:
    - `CR_PAT`: A **Personal Access Token (Classic)** with `write:packages` and `read:packages` scopes. Used to log in to GHCR (build push + VPS pull).
    - `SSH_HOST`, `SSH_USER`, `SSH_PRIVATE_KEY`: Used by the deploy job to SSH into the VPS and roll out the new image.

2.  **Workflow Permissions**:
    - Push CI grants `packages: write` only to its image-build job. Production grants `actions: read` to consume the exact Push CI artifact and `packages: write` only to the deploy job for immutable-tag promotion.

### How it Works

1.  **Push trigger**: Every non-docs push runs the Push CI release gate (guard, lint/typecheck, Nginx, image build; no tests). Docs-only pushes use the explicit lightweight classifier path and produce no image manifest.
2.  **Parallel gates**: Lint/typecheck (with Nginx validation) and both image builds run in Push CI. Coverage shards, both PostgreSQL contract jobs and the JEV contract run only in the manual Full Test workflow.
3.  **Test & Validate (Full Test, manual)**: Both shards must succeed. The stable gate merges blobs, reconciles complete discovery/counts, and enforces global coverage thresholds. It is not a dependency of the release manifest.
4.  **Build and evidence**: Push CI builds web and worker images with Buildx and GHCR cache, then publishes a closed manifest containing exact SHA, run/attempt, and immutable digests only after every Push CI gate succeeds; never build on the VPS.
5.  **Production trigger**: Weekdays at `14:17 UTC` (`21:17 WIB`), or manual **Run workflow**. Production downloads and validates the exact Push CI manifest; it does not install dependencies, test, or build source.
6.  **Migrate once**: Resolve the main and all active-tenant databases, create and verify a fail-closed custom-format snapshot for every unique target, then run main and tenant migrations in one ephemeral container from the tested immutable web image. Normal web startup does not mutate the database. Any backup or migration failure stops the release before worker or web recreation.
7.  **Deploy**: Promote verified digests to `latest`, check out the artifact SHA without discarding tracked server changes, and pass immutable digests to Compose. Pull must succeed before `up -d --no-deps --no-build`; backups, environment files and previous images are retained. The deploy waits for worker and web readiness, verifies both running image references, and requires a successful read-only HTTPS `/api/health` smoke check. See the private `docs/ops/vps.md` runbook for actual targets and rollback procedures.

### Usage in Production

To use the image built by this pipeline in your `docker-compose.yml`, update the `image` field:

```yaml
services:
    polyflow:
        image: ${POLYFLOW_IMAGE:-ghcr.io/clarinovist/polyflow:latest}
        # build: .  <-- Comment this out if pulling from registry
        # ...
```

## Build and Run

### Option A: Pull from GitHub Container Registry (Recommended)

Since you have a CI/CD pipeline, the recommended way is to pull the pre-built image from GHCR.

1.  **Log in to GHCR** (if private):

    ```bash
    echo $CR_PAT | docker login ghcr.io -u YOUR_GITHUB_USERNAME --password-stdin
    ```

2.  **Pull and Start**:
    ```bash
    docker compose pull
    docker compose up -d
    ```

### Option B: Build Locally (development only)

For local development only. Production images must be built in CI, not on the VPS:

```bash
docker compose up -d --build
```

The application will be accessible via your domain through the ceritakita nginx reverse proxy, e.g. `https://polyflow.uk`.

> [!NOTE]
> This compose setup does not publish an app port on the host by default (safer). If you need direct access for debugging, temporarily publish `3002:3000` in `docker-compose.yml`.

## Initial Data Seeding

> [!CAUTION]
> The seed command **modifies/resets data**. Run this only once during initial setup!

To populate the database with initial data (users, products, etc.):

```bash
docker compose exec polyflow node prisma/seed.js
```

**Note**: The seed script is now built into the Docker image, so no manual copying is required.

## One-time production cutover: purge SO/PO/WO history

> [!WARNING]
> The `scripts/purge-transaction-history.js` script referenced in this section **has not been created yet**. Do not run these commands until the script exists in the Docker image. The section below documents the intended runbook for when it is available.

This repo includes a safety-gated purge script that removes transactional history for:

- Sales Orders (SO) and dependent docs (delivery orders, invoices, related stock movements/reservations)
- Purchase Orders (PO) and dependent docs (goods receipts, purchase invoices/payments, related stock movements)
- Work Orders (WO) which are `ProductionOrder` and dependent docs (shifts, executions, materials, issues, inspections)

It is designed to **keep master data** intact (Products, BOM, Inventory balances, Batches, Locations, Customers, Suppliers).

### What this purge does

Deleted (transaction history)

- Sales: Sales Orders + items, deliveries, sales invoices, stock movements, stock reservations
- Purchasing: Purchase Orders + items, goods receipts + items, purchase invoices + payments, stock movements
- Production (WO = `ProductionOrder`): orders + shifts, executions, planned materials, issues/inspections/scrap
- Finance (optional): auto-generated journal entries that reference deleted transactional docs

Preserved (master data)

- Products, Product Variants, BOMs
- Locations, Customers, Suppliers, Machines

Optional behavior

- `--reset-inventory`: sets Inventory and Batch quantities to 0 (intended for fresh stock opname)

### Prerequisites / Checklist

- Do this in a maintenance window; stop users from creating transactions.
- Confirm you are operating on the correct server and project folder.
- Confirm containers are up: `docker compose ps`
- Confirm the app container has the script: `docker compose exec polyflow ls -la scripts/purge-transaction-history.js`
- Confirm `DATABASE_URL` inside the app container points to the intended DB.

### Backup first (recommended)

Create a compressed Postgres dump from the DB container (saved to the host):

```bash
mkdir -p backups
docker compose exec -T db pg_dump -U polyflow -d polyflow -Fc > backups/polyflow-before-purge.dump
```

### Runbook (docker container)

Dry-run (prints counts only, no changes)

```bash
docker compose exec -T polyflow node scripts/purge-transaction-history.js
```

Execute (delete history)

```bash
docker compose exec -T polyflow node scripts/purge-transaction-history.js --execute --yes --production --i-have-a-backup
```

Common production cutover (recommended for clean slate + stock opname)

```bash
docker compose exec -T polyflow node scripts/purge-transaction-history.js \
  --execute --yes --production --i-have-a-backup \
  --purge-finance --confirm-purge-finance \
  --reset-inventory --confirm-reset-inventory
```

Verify (run dry-run again; transactional counts should be zero)

```bash
docker compose exec -T polyflow node scripts/purge-transaction-history.js
```

Optional: SQL verification (directly on DB container)

```bash
# Any non-zero inventory after reset?
docker compose exec -T db psql -U polyflow -d polyflow -c 'SELECT COUNT(*) AS non_zero_inventory_rows FROM "Inventory" WHERE quantity <> 0;'

# Any remaining stock movements?
docker compose exec -T db psql -U polyflow -d polyflow -c 'SELECT COUNT(*) AS stock_movement_rows FROM "StockMovement";'

# Quick sanity: remaining SO/PO/WO
docker compose exec -T db psql -U polyflow -d polyflow -c 'SELECT (SELECT COUNT(*) FROM "SalesOrder") AS sales_orders, (SELECT COUNT(*) FROM "PurchaseOrder") AS purchase_orders, (SELECT COUNT(*) FROM "ProductionOrder") AS production_orders;'
```

Dry-run (recommended first)

- `docker compose exec polyflow node scripts/purge-transaction-history.js`

Execute

- `docker compose exec polyflow node scripts/purge-transaction-history.js --execute --yes --production`

Optional: purge auto-generated finance journals

- `docker compose exec polyflow node scripts/purge-transaction-history.js --execute --yes --production --purge-finance`

Optional: reset Inventory/Batch balances to 0 (for fresh stock opname)

- `docker compose exec polyflow node scripts/purge-transaction-history.js --execute --yes --production --reset-inventory`

### Notes

- Deleting stock movements removes audit trail. Use only if you intentionally want a clean transactional slate.
- If you use `--reset-inventory`, you are explicitly choosing to rebuild balances via stock opname.

### Troubleshooting & Rollback

Check DB connectivity (from inside app container)

```bash
docker compose exec -T polyflow sh -lc 'echo "$DATABASE_URL"'
```

If you suspect the container is pointing to the wrong DB, stop and fix `.env` / `DATABASE_URL` first.

Backup errors / disk space

- Ensure there is enough free space on the host: `df -h`
- Write backups to a dedicated folder (example below)

```bash
mkdir -p backups
docker compose exec -T db pg_dump -U polyflow -d polyflow -Fc > backups/polyflow-before-purge.dump
ls -lh backups/
```

Rollback (restore from dump)

> [!CAUTION]
> Restoring will overwrite data in the target database. Only run if you know the dump is correct.

```bash
# Drop & recreate public schema, then restore
docker compose exec -T db psql -U polyflow -d polyflow -c 'DROP SCHEMA public CASCADE; CREATE SCHEMA public;'
cat backups/polyflow-before-purge.dump | docker compose exec -T db pg_restore -U polyflow -d polyflow --no-owner --no-privileges
```

If purge fails mid-run

- The script runs inside a single transaction; if it errors, changes should rollback automatically.
- Re-run dry-run to see what remains:

```bash
docker compose exec -T polyflow node scripts/purge-transaction-history.js
```

Performance / timeouts

- Large datasets may take longer. Run during maintenance window.
- If you see timeouts, consider running on a stronger VM, or temporarily increase resources.

After purge

- Validate app pages load.
- Proceed with stock opname if using `--reset-inventory`.

## Initial Login

- **URL**: `http://your-server-ip:3002/login`
- **Email**: `admin@polyflow.com`
- **Password**: `admin123`

> [!IMPORTANT]
> Change this password immediately after logging in.

## Repair Maklon Sales Order Locations

If legacy `Maklon Jasa` sales orders still point `sourceLocationId` to an internal warehouse, use the repair script below. The script defaults to dry-run and is safe to execute on a VPS after taking a database backup.

Dry-run from the app container:

```bash
docker compose exec -T polyflow node scripts/repair-maklon-sales-order-locations.js
```

Apply the fix to all non-cancelled Maklon sales orders:

```bash
docker compose exec -T polyflow node scripts/repair-maklon-sales-order-locations.js --execute --yes
```

Target a single order first if you want a narrower rollout:

```bash
docker compose exec -T polyflow node scripts/repair-maklon-sales-order-locations.js --order-number SO-2026-0001
docker compose exec -T polyflow node scripts/repair-maklon-sales-order-locations.js --order-number SO-2026-0001 --execute --yes
```

If the default customer-owned warehouse slug does not exist yet, create it during execution:

```bash
docker compose exec -T polyflow node scripts/repair-maklon-sales-order-locations.js --execute --yes --create-missing
```

## Troubleshooting

### Database Schema Not Empty (P3005)

If you see migrations failing because the database is not empty (e.g., re-deploying over old volumes), and you want to **reset everything**:

```bash
docker compose down -v
docker compose up -d
```

### Port Conflicts

- **App Port**: This compose setup does not publish an app port on the host by default (access via reverse proxy).
- **DB Port**: Internal only (`5432`). Not exposed to the host by default for security.

## Maintenance

- **View Logs**:

    ```bash
    docker compose logs -f polyflow
    ```

- **Stop Services**:

    ```bash
    docker compose down
    ```

- **Run Migrations Manually**:

    ```bash
    docker compose exec polyflow npx prisma@5.22.0 migrate deploy
    ```

    If you prefer using npm scripts:

    ```bash
    docker compose exec polyflow npm run db:migrate:deploy
    ```

- **Reset Demo Catalog & Production Data (Keep Users)**:
  Use this if you want to start fresh (clear products, BOMs, inventory, production orders, etc.) but keep the admin user and master records.

    > [!NOTE]
    > The command below uses port `5434` which is the **local dev** host port (mapped from container port `5432` in `docker-compose.dev.yml`). For production, use `5432` directly inside the container via `docker compose exec -T db psql -U polyflow -d polyflow`.

    **Local dev:**

    ```bash
    docker exec -t polyflow-db psql -U polyflow -d polyflow -h localhost -p 5434 -v ON_ERROR_STOP=1 -c \
      'TRUNCATE TABLE "QualityInspection", "ScrapRecord", "MaterialIssue", "ProductionShift", "ProductionOrder", "ProductionExecution", "ProductionMaterial", "StockReservation", "StockOpnameItem", "StockOpname", "Batch", "BomItem", "Bom", "StockMovement", "Inventory", "SupplierProduct", "ProductVariant", "Product" CASCADE;'
    ```

    **Production (via container exec):**

    ```bash
    docker compose exec -T db psql -U polyflow -d polyflow -v ON_ERROR_STOP=1 -c \
      'TRUNCATE TABLE "QualityInspection", "ScrapRecord", "MaterialIssue", "ProductionShift", "ProductionOrder", "ProductionExecution", "ProductionMaterial", "StockReservation", "StockOpnameItem", "StockOpname", "Batch", "BomItem", "Bom", "StockMovement", "Inventory", "SupplierProduct", "ProductVariant", "Product" CASCADE;'
    ```

## Restore drill release database

Jalankan restore drill hanya pada PostgreSQL sementara yang terisolasi. Script berikut tidak
menggunakan koneksi database produksi sebagai target, tidak mem-publish port, memasang backup
read-only, dan membersihkan container/network/volume sementara melalui trap.

1. Catat jumlah database unik pada output backup release terbaru (main + tenant aktif).
2. Ambil immutable digest image yang sedang berjalan dan jalankan dari host produksi:

```bash
APP_IMAGE='<registry/image@sha256:digest>' \
EXPECTED_DATABASES='<jumlah dari release backup>' \
BACKUP_DIR=/opt/backups/polyflow-premigration \
./scripts/restore-release-backups.sh
```

`APP_IMAGE` wajib digest, bukan tag. Untuk menguji set tertentu, isi
`BACKUP_STAMP=YYYYMMDDHHMMSS`. Hasil sukses hanya mencetak ordinal database, jumlah
migration/tabel, durasi, dan status health; URL database, credential, nama tenant, serta isi row
tidak dicetak. Kegagalan restore, migration status, invariant, atau health membuat drill gagal.
Setelah selesai, pastikan tidak ada resource berlabel `polyflow.restore-drill` yang tertinggal
dan layanan produksi tetap healthy.

Baseline drill 8 Oktober 2026: tiga database dari satu set backup release berhasil dipulihkan
ke PostgreSQL terisolasi, masing-masing mempunyai 178 migration selesai dan 173/173/174 tabel
publik. Health probe aplikasi terhadap hasil restore berhasil. Total durasi 84 detik, dengan
restore dan verifikasi per database 24/28/24 detik. Angka ini adalah baseline teknis pada host
saat ini, bukan RTO yang sudah disetujui owner.

## Disaster recovery objectives and backup monitoring

Approved recovery objectives, accepted by the owner on 8 October 2026:

| Scope                                           |  Initial RPO target | Initial RTO target | Evidence                                                                                         |
| ----------------------------------------------- | ------------------: | -----------------: | ------------------------------------------------------------------------------------------------ |
| Main and active-tenant PostgreSQL databases     |            24 hours |            2 hours | Local release restore: 84 seconds; offsite daily-backup restore: 111 seconds for three databases |
| Durable assistant SQLite state                  |            24 hours |            2 hours | Consistent snapshot tooling exists; scheduled/offsite recovery evidence remains required         |
| Application images and deployment configuration | Last tested release |             1 hour | Immutable image deployment and health-gated rollout are active                                   |

The targets include operational diagnosis and access time, not only database restore runtime.
A breach requires incident escalation and a follow-up review of backup frequency or recovery capacity.

The scheduled PostgreSQL backup job must now exit non-zero if any configured R2 upload fails. Local
backup files are retained on that failure so monitoring can alert without sacrificing the recovery
artifact. Operations should alert when the daily job exits non-zero or when no successful completion
has been recorded for more than 26 hours. Disk warning/critical thresholds are 80% and 90%;
current utilization was 42% during the drill.

Offsite drill baseline, 8 October 2026: the newest complete three-database set was listed and
downloaded from R2, each gzip stream passed integrity validation, all databases restored into an
internal Docker network, 178 completed migrations and 173/174 public tables were verified, and the
application health probe succeeded. Total duration was 111 seconds. No production database was used
as a restore target and all temporary resources were removed.

### Scheduled backup and capacity monitoring

Production runs the PostgreSQL backup at 02:00 WIB. Schedule the assistant snapshot immediately
after it, followed by the health/alert check, so a non-zero backup result and stale artifacts remain
visible in separate logs:

```cron
10 2 * * * docker exec polyflow-assistant-worker node scripts/backup-assistant-sqlite.mjs >> /home/sekolahdesain/logs/polyflow-assistant-backup.log 2>&1
20 2 * * * /usr/bin/python3 /home/sekolahdesain/polyflow/scripts/run-backup-health-alert.py >> /home/sekolahdesain/logs/polyflow-backup-health.log 2>&1
*/30 * * * * /usr/bin/python3 /home/sekolahdesain/polyflow/scripts/run-backup-health-alert.py >> /home/sekolahdesain/logs/polyflow-backup-health.log 2>&1
```

The health check requires a complete PostgreSQL set newer than 26 hours, requires a recent assistant
snapshot only when durable SQLite files exist, and emits warning/critical disk signals at 80%/90%.
The alert wrapper sends only sanitized categories to the existing PolyFlow operations channel and
uses a six-hour per-issue cooldown. A healthy empty assistant store is valid; it does not fabricate
a backup artifact.
