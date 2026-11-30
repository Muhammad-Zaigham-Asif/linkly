#!/usr/bin/env bash
# Tears EVERYTHING down: app stack (ALB, ASG, RDS, NAT, VPC...), foundation stack
# (ECR repos incl. images, IAM roles, OIDC provider if this stack created it,
# budget) and the SSM image-tag parameters. Do NOT run before grading is complete.
#
# Usage: AWS_REGION=us-east-1 infra/destroy-infra.sh [--yes]
#        infra/destroy-infra.sh --scale-to-zero   (cheap pause: ASG to 0, keeps everything else)
#        infra/destroy-infra.sh --scale-up        (undo the pause: back to 2 instances)
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"
# shellcheck source=scripts/lib.sh
source "${ROOT_DIR}/scripts/lib.sh"
LOG_TAG=destroy

require_cmd aws
require_env AWS_REGION
export AWS_DEFAULT_REGION="$AWS_REGION"
PROJECT="${PROJECT:-linkly}"
ASG="${PROJECT}-asg"

case "${1:-}" in
  --scale-to-zero)
    aws autoscaling update-auto-scaling-group --auto-scaling-group-name "$ASG" --min-size 0 --desired-capacity 0
    log "${ASG} scaled to 0 instances (ALB, NAT and RDS still bill - run with --scale-up before demos)"
    exit 0
    ;;
  --scale-up)
    aws autoscaling update-auto-scaling-group --auto-scaling-group-name "$ASG" --min-size 2 --desired-capacity 2
    log "${ASG} back to 2 instances"
    exit 0
    ;;
  --yes | "") ;;
  *) die "unknown argument $1" ;;
esac

if [[ "${1:-}" != "--yes" ]]; then
  read -r -p "This deletes ALL ${PROJECT} resources in ${AWS_REGION}. Type the project name to confirm: " answer
  [[ "$answer" == "$PROJECT" ]] || die "aborted"
fi

for stack in "${PROJECT}-app" "${PROJECT}-foundation"; do
  if aws cloudformation describe-stacks --stack-name "$stack" >/dev/null 2>&1; then
    log "deleting stack ${stack} (the app stack takes ~10-15 minutes)"
    aws cloudformation delete-stack --stack-name "$stack"
    aws cloudformation wait stack-delete-complete --stack-name "$stack"
    log "${stack} deleted"
  else
    log "${stack} not found - skipping"
  fi
done

for name in frontend/image-tag backend/image-tag frontend/previous-image-tag backend/previous-image-tag; do
  aws ssm delete-parameter --name "/${PROJECT}/${name}" >/dev/null 2>&1 && log "deleted /${PROJECT}/${name}" || true
done

log "teardown complete. Double-check Billing > Bills and the EC2/RDS consoles for anything left over."
