#!/usr/bin/env bash
# Builds the whole AWS environment from scratch (idempotent - safe to re-run to
# apply changes). Uses only the AWS CLI + CloudFormation:
#
#   1. foundation stack  - ECR repos, GitHub OIDC provider, CI + deploy roles, budget
#   2. bootstrap images  - first images pushed to ECR (only if the tags don't exist)
#   3. SSM parameters    - /linkly/{frontend,backend}/image-tag (created once)
#   4. app stack         - VPC, subnets, NAT, SGs, ALB, RDS, launch template, ASG,
#                          scaling policies, CloudWatch logs/alarms/dashboard, SNS
#   5. prints (and, if `gh` is logged in, sets) the GitHub Actions variables
#
# Usage:
#   export AWS_REGION=us-east-1 GITHUB_REPOSITORY=my-org/linkly ALERT_EMAIL=me@example.com
#   infra/deploy-infra.sh
# Optional env: PROJECT (linkly), BUDGET_USD (20), NAT_GATEWAYS (1|2), DB_MULTI_AZ (false|true),
#               GITHUB_REPOSITORY_IDS (owner@ownerId/repo@repoId, looked up with gh if unset)
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"
# shellcheck source=scripts/lib.sh
source "${ROOT_DIR}/scripts/lib.sh"
LOG_TAG=infra

require_cmd aws docker base64
require_env AWS_REGION GITHUB_REPOSITORY ALERT_EMAIL
export AWS_DEFAULT_REGION="$AWS_REGION"
PROJECT="${PROJECT:-linkly}"
BUDGET_USD="${BUDGET_USD:-20}"
NAT_GATEWAYS="${NAT_GATEWAYS:-1}"
DB_MULTI_AZ="${DB_MULTI_AZ:-false}"
BOOTSTRAP_TAG="${BOOTSTRAP_TAG:-v0.1.0}"
FOUNDATION_STACK="${PROJECT}-foundation"
APP_STACK="${PROJECT}-app"

stack_output() {
  aws cloudformation describe-stacks --stack-name "$1" \
    --query "Stacks[0].Outputs[?OutputKey=='$2'].OutputValue" --output text
}

account_id="$(aws sts get-caller-identity --query Account --output text)"
log "account ${account_id}, region ${AWS_REGION}, repo ${GITHUB_REPOSITORY}"

# ---------------------------------------------------------------- 1. foundation
oidc_arn="arn:aws:iam::${account_id}:oidc-provider/token.actions.githubusercontent.com"
create_oidc=true
if aws iam get-open-id-connect-provider --open-id-connect-provider-arn "$oidc_arn" >/dev/null 2>&1; then
  # Already present - either from a previous run of this stack or created by hand.
  owner="$(aws cloudformation describe-stack-resources --stack-name "$FOUNDATION_STACK" \
    --logical-resource-id GitHubOidcProvider --query 'StackResources[0].PhysicalResourceId' --output text 2>/dev/null || true)"
  [[ "$owner" == "$oidc_arn" ]] || create_oidc=false
fi
# GitHub can put an immutable-ID form of the repository in the OIDC sub claim
# (repo:owner@ownerId/repo@repoId:...). The roles trust both forms; look the
# IDs up with gh when they were not given, so a re-run never drops the second form.
if [[ -z "${GITHUB_REPOSITORY_IDS:-}" ]] && command -v gh >/dev/null 2>&1 && gh auth status >/dev/null 2>&1; then
  GITHUB_REPOSITORY_IDS="$(gh api "repos/${GITHUB_REPOSITORY}" \
    --jq '"\(.owner.login)@\(.owner.id)/\(.name)@\(.id)"' 2>/dev/null || true)"
fi
log "OIDC subject ID form: ${GITHUB_REPOSITORY_IDS:-none}"
log "deploying ${FOUNDATION_STACK} (create OIDC provider: ${create_oidc})"
aws cloudformation deploy \
  --stack-name "$FOUNDATION_STACK" \
  --template-file "${SCRIPT_DIR}/cloudformation/foundation.yml" \
  --capabilities CAPABILITY_NAMED_IAM \
  --no-fail-on-empty-changeset \
  --tags Project="$PROJECT" \
  --parameter-overrides \
  Project="$PROJECT" \
  GitHubRepository="$GITHUB_REPOSITORY" \
  GitHubRepositoryIds="${GITHUB_REPOSITORY_IDS:-}" \
  CreateOidcProvider="$create_oidc" \
  BudgetEmail="$ALERT_EMAIL" \
  MonthlyBudgetUsd="$BUDGET_USD"

registry="$(stack_output "$FOUNDATION_STACK" RegistryHost)"

# ---------------------------------------------------------------- 2+3. bootstrap images + SSM tags
param_exists() {
  aws ssm get-parameter --name "$1" >/dev/null 2>&1
}

image_exists() {
  aws ecr describe-images --repository-name "$1" --image-ids imageTag="$2" >/dev/null 2>&1
}

need_bootstrap=false
for svc in frontend backend; do
  param_exists "/${PROJECT}/${svc}/image-tag" || need_bootstrap=true
done

if [[ "$need_bootstrap" == true ]]; then
  log "first run: building and pushing bootstrap images ${BOOTSTRAP_TAG}"
  aws ecr get-login-password | docker login --username AWS --password-stdin "$registry"
  for svc in frontend backend; do
    repo="${PROJECT}-${svc}"
    if image_exists "$repo" "$BOOTSTRAP_TAG"; then
      log "${repo}:${BOOTSTRAP_TAG} already in ECR"
    else
      [[ -f "${ROOT_DIR}/services/${svc}/package-lock.json" || "$svc" == frontend ]] ||
        die "services/${svc}/package-lock.json missing - run 'npm install' in services/${svc} and commit the lockfile"
      docker build --build-arg APP_VERSION="$BOOTSTRAP_TAG" -t "${registry}/${repo}:${BOOTSTRAP_TAG}" "${ROOT_DIR}/services/${svc}"
      docker push "${registry}/${repo}:${BOOTSTRAP_TAG}"
    fi
    param_exists "/${PROJECT}/${svc}/image-tag" ||
      aws ssm put-parameter --name "/${PROJECT}/${svc}/image-tag" --type String --value "$BOOTSTRAP_TAG" \
        --description "Image tag deployed for ${svc} (managed by the pipeline)" >/dev/null
  done
fi

# ---------------------------------------------------------------- 4. app stack
# The production compose file travels inside the launch template (comments and
# blank lines stripped to stay under the 4 KB CloudFormation parameter limit).
compose_b64="$(grep -vE '^[[:space:]]*(#|$)' "${ROOT_DIR}/docker-compose.prod.yml" | base64 | tr -d '\n')"
((${#compose_b64} < 4096)) || die "docker-compose.prod.yml is too large for a stack parameter"

log "deploying ${APP_STACK} (first run takes ~15 minutes: NAT gateway, RDS, instances)"
aws cloudformation deploy \
  --stack-name "$APP_STACK" \
  --template-file "${SCRIPT_DIR}/cloudformation/app.yml" \
  --capabilities CAPABILITY_NAMED_IAM \
  --no-fail-on-empty-changeset \
  --tags Project="$PROJECT" \
  --parameter-overrides \
  Project="$PROJECT" \
  AlertEmail="$ALERT_EMAIL" \
  ComposeFileB64="$compose_b64" \
  NatGateways="$NAT_GATEWAYS" \
  DbMultiAz="$DB_MULTI_AZ"

# ---------------------------------------------------------------- 5. outputs -> GitHub
alb_url="$(stack_output "$APP_STACK" AlbUrl)"
asg_name="$(stack_output "$APP_STACK" AsgName)"
gh_vars=(
  "AWS_REGION=${AWS_REGION}"
  "CI_ROLE_ARN=$(stack_output "$FOUNDATION_STACK" CiRoleArn)"
  "DEPLOY_ROLE_ARN=$(stack_output "$FOUNDATION_STACK" DeployRoleArn)"
  "ASG_NAME=${asg_name}"
  "ALB_URL=${alb_url}"
)

echo
echo "GitHub Actions repository variables (Settings > Secrets and variables > Actions > Variables):"
printf '  %s\n' "${gh_vars[@]}"

if command -v gh >/dev/null 2>&1 && gh auth status >/dev/null 2>&1; then
  for pair in "${gh_vars[@]}"; do
    gh variable set "${pair%%=*}" --repo "$GITHUB_REPOSITORY" --body "${pair#*=}"
  done
  log "variables written to ${GITHUB_REPOSITORY} with gh"
fi

echo
log "live app:   ${alb_url}   (instances need ~3-5 minutes after the stack finishes)"
log "dashboard:  $(stack_output "$APP_STACK" DashboardUrl)"
log "check the inbox of ${ALERT_EMAIL} and CONFIRM the SNS subscription, or alarms will not email you"
log "smoke test: AWS_REGION=${AWS_REGION} scripts/smoke-test.sh ${alb_url}"
