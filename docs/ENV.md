# Environment Variables Reference

Source of truth: `.env.example`

## Required Variables

| Variable          | Description                                                            | Example                                                  |
| ----------------- | ---------------------------------------------------------------------- | -------------------------------------------------------- |
| `DATABASE_URL`    | PostgreSQL connection string                                           | `postgresql://polyflow:polyflow@localhost:5434/polyflow` |
| `AUTH_SECRET`     | NextAuth.js session secret                                             | Generate: `openssl rand -base64 32`                      |
| `NEXTAUTH_SECRET` | NextAuth.js encryption secret                                          | Generate: `openssl rand -base64 32`                      |
| `AUTH_TRUST_HOST` | Trust reverse-proxy host headers (required behind nginx, multi-tenant) | `true`                                                   |

> **Multi-tenant note:** Do **not** set `NEXTAUTH_URL`/`AUTH_URL` to a single
> canonical domain. This app is multi-tenant (each tenant is served on its own
> subdomain, e.g. `kiyowo.polyflow.uk`, and superadmin on `admin.polyflow.uk`).
> Pinning `NEXTAUTH_URL` to one host breaks auth on the other hosts. Instead set
> `AUTH_TRUST_HOST=true` so Auth.js trusts the `Host`/`X-Forwarded-*` headers the
> reverse proxy forwards. Only `NEXTAUTH_URL_INTERNAL=http://localhost:3000` is
> used (for internal container calls).

## Database (Docker Compose)

| Variable            | Required | Description         | Default      |
| ------------------- | -------- | ------------------- | ------------ |
| `POSTGRES_USER`     | Yes      | PostgreSQL username | `polyflow`   |
| `POSTGRES_PASSWORD` | Yes      | PostgreSQL password | — (must set) |
| `POSTGRES_DB`       | Yes      | Database name       | `polyflow`   |

## Migration Control

Production migrations run once in the release workflow from the tested immutable web image. Normal web startup does not run or skip migrations through an environment flag.

## AI / LLM (Optional)

| Variable       | Required | Description                    | Default                     |
| -------------- | -------- | ------------------------------ | --------------------------- |
| `LLM_BASE_URL` | No       | OpenAI-compatible endpoint URL | `http://localhost:11434/v1` |
| `LLM_API_KEY`  | No       | API key for LLM service        | —                           |
| `LLM_MODEL`    | No       | Model identifier               | `deepseek-r1:7b`            |
| `LLM_CONTEXT_WINDOW` | Worker | Explicit context window for the configured gateway model | `65536` |
| `LLM_MAX_TOKENS` | Worker | Maximum output tokens per durable model turn | `4096` |
| `ASSISTANT_RUNTIME` | Yes in production | `pi-durable` for direct replacement; `legacy` is the manual rollback switch only | `legacy` |
| `ASSISTANT_WORKER_URL` | App | Private container URL; never browser-facing | `http://assistant-worker:3010` |
| `ASSISTANT_WORKER_TOKEN` | App + worker | Shared service token, minimum 32 characters; server-only | — |
| `ASSISTANT_STORAGE_ROOT` | Worker | Persistent per-tenant SQLite root (opaque SHA-256 directories) | `/data/tenants` |
| `ASSISTANT_MAX_OPEN_HARNESSES` | Worker | Bounded open tenant harness cache | `20` |
| `ASSISTANT_HARNESS_IDLE_MS` | Worker | Idle close threshold when no task/watch is active | `300000` |
| `ASSISTANT_JEV_ENABLED` | No | Enable JEV preflight for semantic intent and tool routing | `false` |
| `SYSTEMONE_ENDPOINT` | No | Pinned TypeSafe System One evaluation endpoint | `https://api.typesafe.ai/v1/systemone` |
| `SYSTEMONE_API_KEY` | When JEV enabled | Server-only TypeSafe API credential | — |
| `ASSISTANT_JEV_TIMEOUT_MS` | No | Timeout per JEV evaluation, clamped to 1–15 seconds | `6000` |

## Telegram (dihapus 2026-12-05)

Aplikasi tidak lagi memakai Telegram. Semua variabel `TELEGRAM_*` (asisten, Mini App,
alert sistem, laporan bug) tidak dibaca lagi dan boleh dihapus dari `.env`. Alert error
VPS (`audit_monitor.py`) berjalan terpisah di luar repo dengan konfigurasinya sendiri.

JEV receives a minimized/redacted question for preflight routing and never evaluates the
final answer or raw tool evidence. It also never controls tenant access, permissions, tool
authorization, or mutations. The one exception is quality review of model-proposed query
recipes: with `ASSISTANT_JEV_ENABLED=true`, JEV may approve a recipe at p ≥ 0.7 after the
recipe passes its test runs. Recipe access is still derived from the Prisma tables its SQL
reads, not from JEV. Keep its key in runtime secrets and never
use a `NEXT_PUBLIC_` prefix. Production CI also requires the repository Actions secret
`SYSTEMONE_API_KEY` for the provider contract gate.

## Findings Lifecycle Rollout (Optional)

Per-tenant mode for the daily Finding sync run by `/api/cron/digest`
(`src/lib/findings/findings-mode.ts`). Values are comma-separated tenant
subdomains; unlisted tenants are `off`. Changing them needs an app container restart.

| Variable | Description | Default |
|----------|-------------|---------|
| `FINDINGS_OBSERVE_TENANTS` | Sync detectors into `Finding` as baseline (no SLA); sends nothing | empty |
| `FINDINGS_NOTIFY_TENANTS` | Sync with SLA for newly detected items; delivery arrives in later phases | empty |

A subdomain listed in both resolves to `observe`.

## Company Configuration (Optional)

Used for print templates (invoices, delivery orders, etc.):

| Variable                | Description                                                    | Example                                              |
| ----------------------- | -------------------------------------------------------------- | ---------------------------------------------------- |
| `COMPANY_NAME`          | Business name                                                  | `CV MELINDO JAYA`                                    |
| `COMPANY_LOGO_URL`      | Logo path                                                      | `/logos/melindo.png`                                 |
| `COMPANY_ADDRESS`       | Business address                                               | `Puri Niaga RT.005 RW.006, Sawahan...`               |
| `COMPANY_PHONE`         | Contact phone                                                  | `0271 82017580, 0271 6882007`                        |
| `COMPANY_EMAIL`         | Contact email                                                  | `jaya.melindo@gmail.com`                             |
| `COMPANY_SIGNER_NAME`   | Authorized signer                                              | `Nugroho Pramono`                                    |
| `COMPANY_FOOTER_NOTE`   | Print footer text                                              | `BARANG YANG SUDAH DITERIMA TIDAK BISA DIKEMBALIKAN` |
| `BANK_ACCOUNTS_NON_PPN` | Bank accounts (JSON array) for non-PPN sales (print templates) | `[{"holder":"...","bank":"...","account":"..."}]`    |
| `BANK_ACCOUNTS_PPN`     | Bank accounts (JSON array) for PPN sales (print templates)     | `[{"holder":"...","bank":"...","account":"..."}]`    |

Payment method labels (Transfer BCA/Mandiri + Cek/Giro clearing) use **in-app Settings**
stored per tenant in `AppSetting` (`payment.banks`), not env vars.

## Backup Script (Optional)

| Variable         | Description                  | Default                 |
| ---------------- | ---------------------------- | ----------------------- |
| `BACKUP_DIR`     | Backup file output directory | `/opt/backups/polyflow` |
| `DB_CONTAINER`   | Docker container name for DB | `polyflow-db`           |
| `RETENTION_DAYS` | Days to keep backup files    | `7`                     |
