#!/usr/bin/env bash
# Post-deployment smoke test (pipeline stage 12). Exercises the live stack through
# the load balancer exactly like a user would. Non-zero exit = deployment is bad,
# which makes scripts/deploy.sh roll back to the previous image tag.
#
# Usage: scripts/smoke-test.sh BASE_URL [EXPECTED_BACKEND_VERSION]
#   e.g. scripts/smoke-test.sh http://linkly-alb-123.us-east-1.elb.amazonaws.com v1.0.42
#        scripts/smoke-test.sh http://localhost:8080
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=scripts/lib.sh
source "${SCRIPT_DIR}/lib.sh"
LOG_TAG=smoke

BASE_URL="${1:?usage: smoke-test.sh BASE_URL [EXPECTED_BACKEND_VERSION]}"
BASE_URL="${BASE_URL%/}"
EXPECTED_VERSION="${2:-}"
RETRIES="${SMOKE_RETRIES:-10}"
DELAY="${SMOKE_DELAY:-6}"
CURL=(curl -sS --max-time 10)

require_cmd curl

retry() {
  local attempt=1
  until "$@"; do
    if ((attempt >= RETRIES)); then
      return 1
    fi
    log "  '$1' not passing yet (attempt ${attempt}/${RETRIES}), retrying in ${DELAY}s"
    attempt=$((attempt + 1))
    sleep "$DELAY"
  done
}

# Bodies are captured first (rather than piped into `grep -q`) so an early grep
# exit can never SIGPIPE curl and trip `pipefail`.
body_contains() {
  local url="$1" needle="$2" body
  body="$("${CURL[@]}" -f "$url")" || return 1
  [[ "$body" == *"$needle"* ]]
}

check_frontend() {
  body_contains "${BASE_URL}/healthz" '"status":"ok"' &&
    body_contains "${BASE_URL}/" '<title>Linkly'
}

check_backend_ready() {
  body_contains "${BASE_URL}/api/ready" '"status":"ready"'
}

# Several requests so that every instance behind the ALB is likely to be hit.
check_version() {
  [[ -z "$EXPECTED_VERSION" ]] && return 0
  local i body
  for i in 1 2 3 4 5 6; do
    body="$("${CURL[@]}" -f "${BASE_URL}/api/health")" || return 1
    if [[ "$body" != *"\"version\":\"${EXPECTED_VERSION}\""* ]]; then
      log "  request ${i}: unexpected version in ${body}"
      return 1
    fi
  done
}

log "smoke testing ${BASE_URL} ${EXPECTED_VERSION:+(expecting backend ${EXPECTED_VERSION})}"

log "1/5 frontend health + index page"
retry check_frontend || die "frontend health check failed"

log "2/5 backend readiness (database reachable)"
retry check_backend_ready || die "backend is not ready"

log "3/5 deployed version"
retry check_version || die "backend is not serving ${EXPECTED_VERSION}"

log "4/5 create a short link"
target="https://example.com/smoke-test/$(date +%s)"
response="$("${CURL[@]}" -f -X POST -H 'Content-Type: application/json' \
  -d "{\"url\":\"${target}\"}" "${BASE_URL}/api/links")" || die "POST /api/links failed"
code="$(printf '%s' "$response" | sed -n 's/.*"code":"\([A-Za-z0-9]*\)".*/\1/p')"
[[ -n "$code" ]] || die "no code in response: ${response}"

log "5/5 follow the short link (expect 302 -> ${target})"
read -r status location < <("${CURL[@]}" -o /dev/null -w '%{http_code} %{redirect_url}\n' "${BASE_URL}/r/${code}")
[[ "$status" == "302" ]] || die "expected 302 from /r/${code}, got ${status}"
[[ "$location" == "$target" ]] || die "redirect went to '${location}', expected '${target}'"

log "PASS - all smoke checks succeeded"
summary "✅ Smoke test passed against ${BASE_URL} ${EXPECTED_VERSION}"
