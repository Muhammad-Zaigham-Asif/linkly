# Evidence checklist (screenshots for Group10.pdf)

Every item below is covered in the submitted report, `Group10.pdf`. The last column gives the figure numbers.

| # | Required evidence | How to produce it | File | Report |
|---|---|---|---|---|
| 1 | CI run with every stage as a separate job | Actions → a `main` run → workflow graph showing jobs 1-12 | `01-pipeline-graph.png` | Fig. 2 |
| 2 | Each security/quality stage's output | open jobs 2, 3, 4, 5, 6 (coverage summary), 7, 8, 9, 10 | `02-stage-<n>.png` | Fig. 2 (all stages in run #35) |
| 3 | A security stage failed and **blocked a PR** | branch `feature/vuln-demo`: add `"lodash": "4.17.20"` to `services/backend/package.json` dependencies (known high CVEs), `npm install`, push and open a PR → stage 8 (Snyk) red, **Merge** button blocked. Close the PR and delete the branch afterwards. (Don't demo Gitleaks with a fake key in a pushed commit: the brief deducts marks for any secret in history. Show Gitleaks locally instead with `gitleaks git .` on a throwaway clone.) | `03-pr-blocked.png` | Fig. 3 (PR #9) |
| 4 | Branch protection on `main` | Settings → Branches → rule for `main` (required checks list visible) | `04-branch-protection.png` | Fig. 4 |
| 5 | ECR with tagged images | ECR → `linkly-backend` → images with `<sha>` + `v1.0.N` tags, *Tag immutability: Immutable* | `05-ecr-tags.png` | Fig. 6, 7 |
| 6 | IAM OIDC trust policy | IAM → Roles → `linkly-github-ci` and `linkly-github-deploy` → *Trust relationships* | `06-oidc-trust.png` | Fig. 8 |
| 7 | Multi-AZ setup | VPC → Subnets (6 subnets, 2 AZs) · EC2 → ASG → Instance management (instances in 2 AZs) · Target groups → Targets healthy | `07-multi-az-*.png` | Fig. 9, 10, 15 |
| 8 | Failure recovery | `scripts/chaos-terminate-instance.sh` terminal output + ASG *Activity* + target group view | `08-failover-*.png` | Fig. 20, 21, 30 |
| 9 | Load test: scale-out **and** scale-in | `scripts/load-test.sh $ALB_URL` k6 summary + dashboard *Capacity* panel 2→4→2 + ASG *Activity* history + CloudWatch target-tracking alarms | `09-scaling-*.png` | Fig. 26-30 |
| 10 | A commit deployed automatically | merged PR → run with 11-12 green → job summary "Deployed v1.0.N" → app footer showing the new version | `10-auto-deploy-*.png` | Fig. 2, 16, 17, 25 |
| 11 | A rollback | *Manual rollback* run to an older tag (+ the automatic rollback from the incident drill) → footer shows the old version | `11-rollback-*.png` | Fig. 18, 19 |
| 12 | Dashboard and a fired alarm | `linkly-overview` dashboard during load · alarm in ALARM + SNS email | `12-dashboard.png`, `12-alarm-*.png` | Fig. 22-24, 28 |
| 13 | Incident drill | see `docs/incident-drill.md` (Logs Insights query result) | `13-incident-*.png` | Fig. 22-25, docs/incident-drill.md |
| 14 | Dependabot + Snyk | Security tab → Dependabot alerts/PRs · Snyk project page | `14-deps.png` | Fig. 3, Dependabot PR #5 |
| 15 | SSH closed / Session Manager | `app-sg` inbound rules · a Session Manager session | `15-ssm.png` | Fig. 12 |
| 16 | Budget alert | Billing → Budgets → `linkly-monthly` | `16-budget.png` | not captured (budget is in the foundation stack) |
| 17 | Contributions | Insights → Contributors · closed PRs with reviews | `17-contributors.png` | GitHub Insights → Contributors, closed PRs |

**Live demo (viva):** every member should be able to:

- push a small UI text change and walk it through all 12 stages
- show a vulnerable dependency being blocked at stage 8
- run the manual rollback
