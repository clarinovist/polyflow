#!/usr/bin/env bash
# Durable assistant PostgreSQL & crash contracts. Shared by full-test.yml
# (assistant-contract job) and scripts/test-postgres-local.sh.
set -euo pipefail

if [[ "${CI:-}" != "true" && "${POLYFLOW_LOCAL_PG_CONTRACT:-}" != "1" ]]; then
  echo "Assistant contract runner is CI-only (or POLYFLOW_LOCAL_PG_CONTRACT=1 locally)." >&2
  exit 1
fi

for name in ASSISTANT_TEST_ADMIN_URL ASSISTANT_TEST_MAIN_DATABASE_URL ASSISTANT_TEST_TENANT_A_DATABASE_URL ASSISTANT_TEST_TENANT_B_DATABASE_URL; do
  if [[ -z "${!name:-}" ]]; then
    echo "Required disposable PostgreSQL URL is missing." >&2
    exit 1
  fi
done

npx vitest run --maxWorkers=1 --no-file-parallelism \
  src/lib/bot/durable/__tests__ \
  src/lib/bot/recipes/__tests__/recipe-executor-postgres.test.ts \
  src/services/admin/__tests__/product-learning-postgres.test.ts \
  src/services/admin/__tests__/owner-learning-postgres.test.ts
