#!/usr/bin/env bash
# Runs the k6 load test (local k6 if installed, otherwise the official Docker image)
# and prints the Auto Scaling activity history afterwards as evidence.
#
# Usage: scripts/load-test.sh BASE_URL
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"
# shellcheck source=scripts/lib.sh
source "${SCRIPT_DIR}/lib.sh"
LOG_TAG=load

BASE_URL="${1:?usage: load-test.sh BASE_URL}"
SUMMARY_FILE="${ROOT_DIR}/loadtest/summary-$(date +%Y%m%d-%H%M%S).json"

log "load testing ${BASE_URL} - watch the CloudWatch dashboard and ASG activity while it runs"
if command -v k6 >/dev/null 2>&1; then
  k6 run -e BASE_URL="$BASE_URL" --summary-export "$SUMMARY_FILE" "${ROOT_DIR}/loadtest/k6-load.js"
else
  require_cmd docker
  docker run --rm -i -v "${ROOT_DIR}/loadtest:/loadtest" -e BASE_URL="$BASE_URL" grafana/k6:1.3.0 \
    run --summary-export "/loadtest/$(basename "$SUMMARY_FILE")" /loadtest/k6-load.js
fi
log "k6 summary saved to ${SUMMARY_FILE}"

if [[ -n "${ASG_NAME:-}" ]] && command -v aws >/dev/null 2>&1; then
  log "recent Auto Scaling activity (scale-in follows ~15 min after the load stops):"
  aws autoscaling describe-scaling-activities --auto-scaling-group-name "$ASG_NAME" --max-items 10 \
    --query 'Activities[].[StartTime,StatusCode,Description]' --output table
fi
