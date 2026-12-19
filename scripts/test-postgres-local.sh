#!/usr/bin/env bash
# Run the PostgreSQL contracts from .github/workflows/full-test.yml locally,
# without Docker: a throwaway native PostgreSQL 15 cluster per phase, on the
# same 127.0.0.1 ports the CI service containers use (55439, 55440), plus
# 55469 for the feature contracts that each own a database (Full Test job
# feature-contract runs the same script against a postgres:15 container).
#
#   bash scripts/test-postgres-local.sh [all|postgres|assistant|feature]
#
# Needs: brew install postgresql@15 (keg-only; never started as a service).
# Load guard: each heavy step waits until the 1-minute load average is below
# MAX_LOAD (default 3) and gives up after LOAD_WAIT_TRIES checks. The 1-minute
# load average lags: a vitest + PostgreSQL step adds up to ~2.5 on top of it
# (measured 2.8 -> 5.3), so 3 keeps the machine near or under the hard limit
# of 5. It lowers the risk; it cannot guarantee it.
set -euo pipefail

PHASE="${1:-all}"
PG_BIN="${PG_BIN:-/opt/homebrew/opt/postgresql@15/bin}"
DEFAULT_MAX_LOAD=3
MAX_LOAD="${MAX_LOAD:-$DEFAULT_MAX_LOAD}"
LOAD_WAIT_SECONDS=15
LOAD_WAIT_TRIES=40
LOCAL_PASSWORD="local-disposable-only"
WORKER_SMOKE_PORT=3011
WORK_ROOT="$(mktemp -d "${TMPDIR:-/tmp}/polyflow-pg-contract.XXXXXX")"
PG_DATA=""

export TZ=UTC
export POLYFLOW_LOCAL_PG_CONTRACT=1
unset CI DATABASE_URL

fail() { echo "ERROR: $*" >&2; exit 1; }

load_average() {
  uptime | sed -E 's/.*load averages?: *//' | awk '{gsub(",", "", $1); print $1}'
}

wait_for_load() {
  local step="$1" load
  for _ in $(seq 1 "$LOAD_WAIT_TRIES"); do
    load="$(load_average)"
    if awk -v l="$load" -v m="$MAX_LOAD" 'BEGIN { exit !(l < m) }'; then
      echo "== [$step] load $load < $MAX_LOAD"
      return 0
    fi
    echo "== [$step] load $load >= $MAX_LOAD, waiting ${LOAD_WAIT_SECONDS}s"
    sleep "$LOAD_WAIT_SECONDS"
  done
  fail "load stayed >= $MAX_LOAD; stopped before $step"
}

stop_pg() {
  if [[ -n "$PG_DATA" && -f "$PG_DATA/postmaster.pid" ]]; then
    "$PG_BIN/pg_ctl" -D "$PG_DATA" -m fast -w stop >/dev/null || true
  fi
  PG_DATA=""
}

cleanup() {
  stop_pg
  rm -rf "$WORK_ROOT"
}
trap cleanup EXIT

start_pg() {
  local port="$1" extra="${2:-}"
  if lsof -nP -iTCP:"$port" -sTCP:LISTEN >/dev/null 2>&1; then
    fail "port $port is already in use; refusing to reuse a database not created here"
  fi
  PG_DATA="$WORK_ROOT/data-$port"
  # C collation approximates the musl-based postgres:15-alpine CI image.
  "$PG_BIN/initdb" -D "$PG_DATA" -U postgres --auth=trust -E UTF8 --locale=C >/dev/null
  # Disposable cluster: durability off keeps disk I/O and CPU low.
  "$PG_BIN/pg_ctl" -D "$PG_DATA" -l "$WORK_ROOT/postgres-$port.log" -w \
    -o "-c listen_addresses=127.0.0.1 -p $port -k $WORK_ROOT -c shared_buffers=64MB -c fsync=off -c synchronous_commit=off -c full_page_writes=off -c timezone=UTC $extra" \
    start >/dev/null
  echo "== disposable PostgreSQL on 127.0.0.1:$port ($PG_DATA)"
}

run_postgres_contracts() {
  local base="postgresql://postgres:$LOCAL_PASSWORD@127.0.0.1:55439"
  wait_for_load "postgres-contract setup"
  start_pg 55439
  export RETURN_CREDIT_TEST_DATABASE_URL="$base/polyflow_return_credit_scope_test"
  export CENTRAL_IDENTITY_TEST_ADMIN_URL="$base/postgres"
  export TEST_DATABASE_URL="$base/polyflow_recognition_test"
  # run-postgres-contracts.sh = the exact CI setup + file list (single source).
  nice -n 10 bash scripts/ci/run-postgres-contracts.sh
  unset RETURN_CREDIT_TEST_DATABASE_URL CENTRAL_IDENTITY_TEST_ADMIN_URL TEST_DATABASE_URL
  stop_pg
}

smoke_assistant_worker() {
  local storage="$WORK_ROOT/assistant-worker" pid
  mkdir -p "$storage"
  ASSISTANT_WORKER_TOKEN=local-only-assistant-worker-token-0001 \
  ASSISTANT_STORAGE_ROOT="$storage" \
  LLM_BASE_URL=http://127.0.0.1:9/v1 LLM_API_KEY=local-only LLM_MODEL=local-faux \
  ASSISTANT_WORKER_PORT="$WORKER_SMOKE_PORT" \
  DATABASE_URL="$ASSISTANT_TEST_MAIN_DATABASE_URL" \
    nice -n 10 node dist/assistant-worker/index.mjs >"$WORK_ROOT/assistant-worker.log" 2>&1 &
  pid=$!
  for attempt in $(seq 1 30); do
    curl -fsS "http://127.0.0.1:$WORKER_SMOKE_PORT/health/ready" >/dev/null 2>&1 && break
    if [[ "$attempt" -eq 30 ]]; then
      kill -TERM "$pid" 2>/dev/null || true
      cat "$WORK_ROOT/assistant-worker.log" >&2
      fail "assistant worker never became ready"
    fi
    sleep 1
  done
  kill -TERM "$pid"
  wait "$pid" || fail "assistant worker did not shut down cleanly"
  echo "== assistant worker smoke: ready + graceful shutdown OK"
}

run_assistant_contracts() {
  local base="postgresql://postgres:$LOCAL_PASSWORD@127.0.0.1:55440"
  wait_for_load "assistant-contract setup"
  start_pg 55440
  export ASSISTANT_TEST_ADMIN_URL="$base/postgres"
  export ASSISTANT_TEST_MAIN_DATABASE_URL="$base/polyflow_assistant_main_test"
  export ASSISTANT_TEST_TENANT_A_DATABASE_URL="$base/polyflow_assistant_tenant_a_test"
  export ASSISTANT_TEST_TENANT_B_DATABASE_URL="$base/polyflow_assistant_tenant_b_test"
  nice -n 10 node scripts/ci/setup-assistant-test-dbs.mjs
  wait_for_load "assistant-contract vitest"
  nice -n 10 bash scripts/ci/run-assistant-contracts.sh
  wait_for_load "assistant worker build"
  nice -n 10 npm run typecheck:assistant-worker
  nice -n 10 npm run build:assistant-worker
  smoke_assistant_worker
  unset ASSISTANT_TEST_ADMIN_URL ASSISTANT_TEST_MAIN_DATABASE_URL ASSISTANT_TEST_TENANT_A_DATABASE_URL ASSISTANT_TEST_TENANT_B_DATABASE_URL
  stop_pg
}

run_feature_contracts() {
  wait_for_load "feature-contract setup"
  start_pg 55469 "-c shared_preload_libraries=pg_stat_statements"
  export FEATURE_TEST_ADMIN_URL="postgresql://postgres:$LOCAL_PASSWORD@127.0.0.1:55469/postgres"
  nice -n 10 bash scripts/ci/run-feature-contracts.sh
  unset FEATURE_TEST_ADMIN_URL
  stop_pg
}

[[ -x "$PG_BIN/initdb" ]] || fail "PostgreSQL 15 not found at $PG_BIN (brew install postgresql@15)"
cd "$(dirname "$0")/.."

case "$PHASE" in
  all) run_postgres_contracts; run_assistant_contracts; run_feature_contracts ;;
  postgres) run_postgres_contracts ;;
  assistant) run_assistant_contracts ;;
  feature) run_feature_contracts ;;
  *) fail "unknown phase '$PHASE' (all|postgres|assistant|feature)" ;;
esac
echo "== local PostgreSQL contracts ($PHASE): OK"
