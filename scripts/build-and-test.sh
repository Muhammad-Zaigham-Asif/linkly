#!/usr/bin/env bash
# Runs the CI quality gates locally before you push (stages 3-6, 9 and 10), so a
# PR is not the first place you find out something is broken.
#
# Usage: scripts/build-and-test.sh [--skip-docker]
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"
# shellcheck source=scripts/lib.sh
source "${SCRIPT_DIR}/lib.sh"
LOG_TAG=build

SKIP_DOCKER=false
[[ "${1:-}" == "--skip-docker" ]] && SKIP_DOCKER=true
SERVICES=(backend frontend)
TAG="local-$(git -C "$ROOT_DIR" rev-parse --short HEAD 2>/dev/null || echo dev)"

require_cmd node npm
cd "$ROOT_DIR"

log "installing dependencies (npm ci)"
npm ci --no-audit --no-fund
for svc in "${SERVICES[@]}"; do
  npm --prefix "services/${svc}" ci --no-audit --no-fund
done

log "stage 3: ESLint"
npx eslint . --max-warnings 0

if command -v shellcheck >/dev/null 2>&1; then
  log "stage 3: ShellCheck"
  shellcheck -x scripts/*.sh infra/*.sh
else
  log "shellcheck not installed - skipping (CI runs it)"
fi

log "stage 4: Prettier"
npx prettier --check .

for svc in "${SERVICES[@]}"; do
  log "stage 6: Jest + coverage (${svc})"
  npm --prefix "services/${svc}" test -- --ci
done

if [[ "$SKIP_DOCKER" == true ]]; then
  log "skipping Docker stages"
  exit 0
fi
require_cmd docker

for svc in "${SERVICES[@]}"; do
  log "stage 5: Hadolint (${svc})"
  docker run --rm -i hadolint/hadolint:v2.12.0 hadolint --failure-threshold warning - <"services/${svc}/Dockerfile"

  log "stage 9: docker build (${svc})"
  docker build --build-arg APP_VERSION="$TAG" -t "linkly-${svc}:${TAG}" "services/${svc}"

  log "stage 10: Trivy (${svc})"
  docker run --rm -v /var/run/docker.sock:/var/run/docker.sock -v "${ROOT_DIR}/.trivyignore:/.trivyignore:ro" \
    aquasec/trivy:0.67.2 image --severity HIGH,CRITICAL --exit-code 1 --ignorefile /.trivyignore "linkly-${svc}:${TAG}"
done

log "all local checks passed - images linkly-{backend,frontend}:${TAG}"
