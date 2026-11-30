#!/usr/bin/env bash
# Operational health check: ALB target health for both services, ASG capacity and
# the public endpoints. Exit code 0 = everything healthy, 1 = something is not.
# Handy during the failure-tolerance demo and incident drills.
#
# Usage: scripts/health-check.sh            (uses AWS_REGION, ASG_NAME, ALB_URL)
#        WATCH=5 scripts/health-check.sh    (repeat every 5 seconds until Ctrl-C)
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=scripts/lib.sh
source "${SCRIPT_DIR}/lib.sh"
LOG_TAG=health

require_cmd aws curl
require_env AWS_REGION ASG_NAME ALB_URL
PROJECT="${PROJECT:-linkly}"

check_once() {
  local healthy=0 tg arn states unhealthy code
  echo "=== $(date -u '+%Y-%m-%d %H:%M:%S') UTC ==="

  aws autoscaling describe-auto-scaling-groups --auto-scaling-group-names "$ASG_NAME" \
    --query 'AutoScalingGroups[0].{Desired:DesiredCapacity,Min:MinSize,Max:MaxSize,InService:length(Instances[?LifecycleState==`InService`])}' \
    --output table

  for tg in "${PROJECT}-frontend-tg" "${PROJECT}-backend-tg"; do
    arn="$(aws elbv2 describe-target-groups --names "$tg" --query 'TargetGroups[0].TargetGroupArn' --output text)"
    states="$(aws elbv2 describe-target-health --target-group-arn "$arn" \
      --query 'TargetHealthDescriptions[].[Target.Id,TargetHealth.State]' --output text)"
    printf '%s\n%s\n' "$tg:" "${states:-  (no targets)}"
    unhealthy="$(printf '%s\n' "$states" | awk '$2 != "healthy"' | grep -c . || true)"
    if [[ -z "$states" || "$unhealthy" -gt 0 ]]; then
      healthy=1
    fi
  done

  for path in /healthz /api/health; do
    code="$(curl -s -o /dev/null -w '%{http_code}' --max-time 5 "${ALB_URL%/}${path}" || true)"
    echo "GET ${path} -> ${code}"
    [[ "$code" == 200 ]] || healthy=1
  done

  if ((healthy == 0)); then echo "STATUS: HEALTHY"; else echo "STATUS: DEGRADED"; fi
  return "$healthy"
}

if [[ -n "${WATCH:-}" ]]; then
  while :; do
    check_once || true
    sleep "$WATCH"
  done
fi
check_once
