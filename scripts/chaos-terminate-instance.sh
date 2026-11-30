#!/usr/bin/env bash
# Failure-tolerance demo (requirement 4): terminates one InService instance of the
# Auto Scaling Group while continuously requesting the app through the ALB, then
# waits for the ASG to replace it. Prints a request log you can screenshot.
#
# Usage: scripts/chaos-terminate-instance.sh   (uses AWS_REGION, ASG_NAME, ALB_URL)
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=scripts/lib.sh
source "${SCRIPT_DIR}/lib.sh"
LOG_TAG=chaos

require_cmd aws curl
require_env AWS_REGION ASG_NAME ALB_URL
TIMEOUT="${TIMEOUT:-900}"
LOG_FILE="${LOG_FILE:-chaos-$(date +%Y%m%d-%H%M%S).log}"

in_service() {
  aws autoscaling describe-auto-scaling-groups --auto-scaling-group-names "$ASG_NAME" \
    --query 'AutoScalingGroups[0].Instances[?LifecycleState==`InService` && HealthStatus==`Healthy`].InstanceId' \
    --output text
}

# The ASG marks a new instance InService before the ALB has health-checked it, so
# recovery is measured on the load balancer: healthy targets in the backend TG.
healthy_targets() {
  local arn
  arn="$(aws elbv2 describe-target-groups --names "${PROJECT:-linkly}-backend-tg" \
    --query 'TargetGroups[0].TargetGroupArn' --output text)"
  aws elbv2 describe-target-health --target-group-arn "$arn" \
    --query 'TargetHealthDescriptions[?TargetHealth.State==`healthy`].Target.Id' --output text
}

desired="$(aws autoscaling describe-auto-scaling-groups --auto-scaling-group-names "$ASG_NAME" \
  --query 'AutoScalingGroups[0].DesiredCapacity' --output text)"
read -r -a instances <<<"$(in_service)"
((${#instances[@]} >= 2)) || die "need at least 2 healthy instances, found ${#instances[@]}"
victim="${instances[RANDOM % ${#instances[@]}]}"

# Background traffic: one request every second, logged with its status code.
(
  while :; do
    code="$(curl -s -o /dev/null -w '%{http_code}' --max-time 3 "${ALB_URL%/}/api/health" || echo 000)"
    printf '%s %s\n' "$(date -u +%H:%M:%S)" "$code"
    sleep 1
  done
) >"$LOG_FILE" &
traffic_pid=$!
trap 'kill "$traffic_pid" 2>/dev/null || true' EXIT

log "desired capacity ${desired}; healthy instances: ${instances[*]}"
log "terminating ${victim} (desired capacity stays ${desired}, so the ASG must replace it)"
aws autoscaling terminate-instance-in-auto-scaling-group \
  --instance-id "$victim" --no-should-decrement-desired-capacity \
  --query 'Activity.Description' --output text

started="$(date +%s)"
sleep 30
while :; do
  read -r -a now <<<"$(healthy_targets)"
  elapsed=$(($(date +%s) - started))
  log "t+${elapsed}s healthy ALB targets: ${#now[@]}/${desired} (${now[*]:-none})"
  if ((${#now[@]} >= desired)) && [[ " ${now[*]} " != *" ${victim} "* ]]; then
    break
  fi
  ((elapsed < TIMEOUT)) || die "ASG did not recover within ${TIMEOUT}s"
  sleep 15
done

total="$(wc -l <"$LOG_FILE")"
failed="$(grep -vc ' 200$' "$LOG_FILE" || true)"
log "RECOVERED in ~${elapsed}s. Requests during the test: ${total}, non-200: ${failed}"
log "request log: ${LOG_FILE}"
aws autoscaling describe-scaling-activities --auto-scaling-group-name "$ASG_NAME" --max-items 3 \
  --query 'Activities[].[StartTime,StatusCode,Description]' --output table
