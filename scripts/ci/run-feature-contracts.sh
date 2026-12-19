#!/usr/bin/env bash
# Feature PostgreSQL contracts: suites that each own a dedicated disposable
# database (see scripts/ci/setup-feature-test-dbs.mjs). Needs a cluster on
# 127.0.0.1:55469 with shared_preload_libraries=pg_stat_statements.
set -euo pipefail

if [[ "${CI:-}" != "true" && "${POLYFLOW_LOCAL_PG_CONTRACT:-}" != "1" ]]; then
  echo "Feature contract runner is CI-only (or POLYFLOW_LOCAL_PG_CONTRACT=1 locally)." >&2
  exit 1
fi
if [[ -z "${FEATURE_TEST_ADMIN_URL:-}" ]]; then
  echo "Required disposable PostgreSQL URL is missing." >&2
  exit 1
fi

node scripts/ci/setup-feature-test-dbs.mjs

base="${FEATURE_TEST_ADMIN_URL%/postgres}"
export TEST_HISTORY_DATABASE_URL="$base/polyflow_history_test"
export BARTER_TEST_DATABASE_URL="$base/polyflow_barter_test"
export BARTER_TEST_DATABASE_URL_2="$base/polyflow_barter_test_2"
export TEST_DATABASE_URL="$base/polyflow_recognition_test"
export TEST_REGISTRY_URL="$base/polyflow_registry_test"
# finance-dry-run requires the main (registry) DB to be the disposable registry.
export DATABASE_URL="$TEST_REGISTRY_URL"
export PRICE_ADJUSTMENT_TEST_DATABASE_URL="$base/polyflow_return_credit_scope_test"
export ROUNDING_TEST_DATABASE_URL="$base/polyflow_rounding_test"
export SNAPSHOT_TEST_DATABASE_URL="$base/polyflow_snapshot_test"
export TEST_ASSISTANT_DATABASE_URL="$base/polyflow_assistant_test"
export BILL_SYNC_TEST_DATABASE_URL="$base/polyflow_bill_sync_test"
export PO_CLOSE_TEST_DATABASE_URL="$base/polyflow_po_close_test"
export GR_VALUATION_TEST_DATABASE_URL="$base/polyflow_gr_valuation_test"
export SO_REVISION_TEST_DATABASE_URL="$base/polyflow_so_revision_test"
export REVERSAL_TEST_DATABASE_URL="$base/polyflow_reversal_test"

npx vitest run --maxWorkers=1 --no-file-parallelism \
  src/lib/bot/__tests__/conversation-history-postgres.test.ts \
  src/services/finance/__tests__/barter-settlement-postgres.test.ts \
  src/services/finance/__tests__/finance-dry-run-postgres.test.ts \
  src/services/finance/__tests__/invoice-price-multi-account-postgres.test.ts \
  src/services/finance/__tests__/invoice-rounding-postgres.test.ts \
  src/services/finance/__tests__/invoice-snapshot-postgres.test.ts \
  src/services/production/__tests__/assistant-production-query-postgres.test.ts \
  src/services/purchasing/__tests__/bill-sync-postgres.test.ts \
  src/services/purchasing/__tests__/close-order-postgres.test.ts \
  src/services/purchasing/__tests__/close-order-tenant-postgres.test.ts \
  src/services/purchasing/__tests__/gr-valuation-postgres.test.ts \
  src/services/sales/__tests__/delivery-revision-postgres.test.ts \
  src/services/sales/__tests__/shipment-reversal-postgres.test.ts
