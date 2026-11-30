#!/usr/bin/env bash
# Rolling deployment of new image tags (pipeline stage 12) with automatic rollback.
#
#  1. remember the image tags that are live now (SSM Parameter Store)
#  2. write the new tags to SSM - new instances read them at boot
#  3. start an Auto Scaling Group instance refresh: instances are replaced one at a
#     time, new ones must pass ALB health checks before old ones are terminated
#     (MinHealthyPercentage=100), so the app stays available throughout
#  4. run scripts/smoke-test.sh against the load balancer
#  5. if 3 or 4 fails: restore the previous tags and refresh again (auto rollback)
#
# Usage: scripts/deploy.sh [--frontend-tag TAG] [--backend-tag TAG] [--no-auto-rollback]
# Env:   AWS_REGION, ASG_NAME, ALB_URL (required); PARAM_PREFIX (default /linkly)
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=scripts/lib.sh
source "${SCRIPT_DIR}/lib.sh"
LOG_TAG=deploy

PARAM_PREFIX="${PARAM_PREFIX:-/linkly}"
REFRESH_TIMEOUT="${REFRESH_TIMEOUT:-2400}"
POLL_INTERVAL="${POLL_INTERVAL:-20}"
NEW_FRONTEND_TAG=""
NEW_BACKEND_TAG=""
AUTO_ROLLBACK=true

usage() {
  sed -n '2,16p' "$0"
  exit 2
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --frontend-tag) NEW_FRONTEND_TAG="${2:?}"; shift 2 ;;
    --backend-tag) NEW_BACKEND_TAG="${2:?}"; shift 2 ;;
    --no-auto-rollback) AUTO_ROLLBACK=false; shift ;;
    -h | --help) usage ;;
    *) die "unknown argument: $1" ;;
  esac
done

require_cmd aws
require_env AWS_REGION ASG_NAME ALB_URL
[[ -n "$NEW_FRONTEND_TAG$NEW_BACKEND_TAG" ]] || die "give --frontend-tag and/or --backend-tag"

get_tag() {
  aws ssm get-parameter --name "${PARAM_PREFIX}/$1/image-tag" --query Parameter.Value --output text
}

put_param() {
  aws ssm put-parameter --name "$1" --value "$2" --type String --overwrite >/dev/null
}

set_tags() {
  local frontend="$1" backend="$2"
  put_param "${PARAM_PREFIX}/frontend/image-tag" "$frontend"
  put_param "${PARAM_PREFIX}/backend/image-tag" "$backend"
  log "SSM image tags -> frontend=${frontend} backend=${backend}"
}

refresh_status() {
  aws autoscaling describe-instance-refreshes --auto-scaling-group-name "$ASG_NAME" \
    ${1:+--instance-refresh-ids "$1"} --max-records 1 \
    --query 'InstanceRefreshes[0].[Status,PercentageComplete,StatusReason]' --output text
}

wait_until_no_refresh_running() {
  local status
  while :; do
    status="$(refresh_status "" | cut -f1)"
    case "$status" in
      Pending | InProgress | Cancelling | RollbackInProgress | Baking)
        log "another instance refresh is ${status}; waiting"
        sleep "$POLL_INTERVAL"
        ;;
      *) return 0 ;;
    esac
  done
}

start_refresh() {
  aws autoscaling start-instance-refresh \
    --auto-scaling-group-name "$ASG_NAME" \
    --strategy Rolling \
    --preferences '{"MinHealthyPercentage":100,"MaxHealthyPercentage":150,"InstanceWarmup":60,"SkipMatching":false}' \
    --query InstanceRefreshId --output text
}

# Returns 0 when the refresh succeeds, 1 when it fails/cancels/times out.
wait_for_refresh() {
  local id="$1" started status pct reason
  started="$(date +%s)"
  while :; do
    IFS=$'\t' read -r status pct reason < <(refresh_status "$id")
    log "instance refresh ${id}: ${status} ${pct:-0}% ${reason:-}"
    case "$status" in
      Successful) return 0 ;;
      Failed | Cancelled | RollbackSuccessful | RollbackFailed) return 1 ;;
    esac
    if (($(date +%s) - started > REFRESH_TIMEOUT)); then
      log "timed out after ${REFRESH_TIMEOUT}s - cancelling refresh"
      aws autoscaling cancel-instance-refresh --auto-scaling-group-name "$ASG_NAME" >/dev/null || true
      return 1
    fi
    sleep "$POLL_INTERVAL"
  done
}

# Full rollout of a frontend/backend tag pair; returns non-zero on any failure.
roll_out() {
  local frontend="$1" backend="$2" id
  set_tags "$frontend" "$backend"
  wait_until_no_refresh_running
  id="$(start_refresh)" || return 1
  log "started instance refresh ${id}"
  wait_for_refresh "$id" || return 1
  "${SCRIPT_DIR}/smoke-test.sh" "$ALB_URL" "$backend"
}

prev_frontend="$(get_tag frontend)"
prev_backend="$(get_tag backend)"
new_frontend="${NEW_FRONTEND_TAG:-$prev_frontend}"
new_backend="${NEW_BACKEND_TAG:-$prev_backend}"

log "live now : frontend=${prev_frontend} backend=${prev_backend}"
log "deploying: frontend=${new_frontend} backend=${new_backend} (auto rollback: ${AUTO_ROLLBACK})"
put_param "${PARAM_PREFIX}/frontend/previous-image-tag" "$prev_frontend"
put_param "${PARAM_PREFIX}/backend/previous-image-tag" "$prev_backend"

if roll_out "$new_frontend" "$new_backend"; then
  log "deployment of frontend=${new_frontend} backend=${new_backend} succeeded"
  summary "### ✅ Deployed frontend \`${new_frontend}\`, backend \`${new_backend}\`" "" "Live: ${ALB_URL}"
  exit 0
fi

log "DEPLOYMENT FAILED for frontend=${new_frontend} backend=${new_backend}"
summary "### ❌ Deployment of \`${new_frontend}\` / \`${new_backend}\` failed"

if [[ "$AUTO_ROLLBACK" != true ]]; then
  exit 1
fi

log "AUTO ROLLBACK to frontend=${prev_frontend} backend=${prev_backend}"
aws autoscaling cancel-instance-refresh --auto-scaling-group-name "$ASG_NAME" >/dev/null 2>&1 || true
if roll_out "$prev_frontend" "$prev_backend"; then
  log "rollback succeeded - previous version is live again"
  summary "### ↩️ Rolled back automatically to \`${prev_frontend}\` / \`${prev_backend}\` (smoke test passing)"
  exit 1 # the pipeline must still go red: the new version did not ship
fi

log "ROLLBACK FAILED - manual intervention required (see docs/runbook.md)"
summary "### 🚨 Automatic rollback failed - follow docs/runbook.md"
exit 2
