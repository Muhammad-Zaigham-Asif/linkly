#!/usr/bin/env bash
# Protects main: no direct pushes, PR with >= 1 approving review, every CI stage
# (1-10) must pass, branch must be up to date, conversations resolved.
# Needs the GitHub CLI logged in as a repo admin (gh auth login).
#
# Usage: scripts/setup-branch-protection.sh OWNER/REPO
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=scripts/lib.sh
source "${SCRIPT_DIR}/lib.sh"
LOG_TAG=protect

REPO="${1:?usage: setup-branch-protection.sh OWNER/REPO}"
require_cmd gh

# Must match the job `name:` values in .github/workflows/pipeline.yml exactly.
CHECKS=(
  "1. Code commit"
  "2. Secret scanning (Gitleaks)"
  "3. Linting (ESLint)"
  "4. Format check (Prettier)"
  "5. Dockerfile lint (Hadolint)"
  "6. Unit tests (Jest + coverage) (backend)"
  "6. Unit tests (Jest + coverage) (frontend)"
  "7. Static analysis (SonarCloud)"
  "8. Dependency scan (Snyk)"
  "9. Build image (backend)"
  "9. Build image (frontend)"
  "10. Image scan (Trivy, backend)"
  "10. Image scan (Trivy, frontend)"
)

contexts_json="$(printf '%s\n' "${CHECKS[@]}" | sed 's/.*/"&"/' | paste -sd, -)"

gh api --method PUT "repos/${REPO}/branches/main/protection" --input - <<JSON
{
  "required_status_checks": { "strict": true, "contexts": [${contexts_json}] },
  "enforce_admins": true,
  "required_pull_request_reviews": {
    "required_approving_review_count": 1,
    "dismiss_stale_reviews": true
  },
  "restrictions": null,
  "required_linear_history": false,
  "allow_force_pushes": false,
  "allow_deletions": false,
  "required_conversation_resolution": true
}
JSON

log "main is protected in ${REPO}. Required checks:"
printf '  - %s\n' "${CHECKS[@]}" >&2
