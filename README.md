# Linkly – DevSecOps final project

**Group 10** · FAST-NUCES Lahore · DevOps final project

| Member | Roll number | Owns |
|---|---|---|
| Muhammad Zaigham Asif | 23L-3058 | Application (backend + frontend), tests |
| Azaan Ali | 23L-3068 | Containers + Compose |
| Rana Danyal Mudassar | 23L-3057 | Pipeline + security scanners |
| Muhammad Armgan | 23L-3076 | AWS infrastructure (CloudFormation, networking, OIDC) |
| Rana Abdul Hannan | 23L-3106 | Monitoring, incident drill, docs |

Linkly is a small URL shortener. You paste a long URL, get a short `/r/<code>` link, and the app counts clicks. The app is kept deliberately small. The interesting part is everything around it: a 12-stage DevSecOps pipeline, containerised microservices, and a highly available, auto-scaling, monitored deployment on AWS with no long-lived AWS keys.

![Architecture](docs/architecture.svg)

| | |
|---|---|
| **Live link** | **http://linkly-alb-313455145.ap-southeast-2.elb.amazonaws.com** (ap-southeast-2). Health: `/healthz`, `/api/health`, `/api/ready`. Printed by `infra/deploy-infra.sh` and stored in the repo variable `ALB_URL` |
| **Services** | `frontend` (static UI, nginx-unprivileged, port 8080) · `backend` (Node.js 24 / Express 5 REST API, port 3000) |
| **Data layer** | PostgreSQL 17 (Docker locally, Amazon RDS in AWS) |
| **CI/CD** | GitHub Actions: `.github/workflows/pipeline.yml` (stages 1-12), `.github/workflows/rollback.yml` |
| **Infrastructure** | CloudFormation templates deployed with the AWS CLI: `infra/cloudformation/{foundation,app}.yml` |

---

## Contents

1. [Repository layout](#1-repository-layout)
2. [Run the stack locally](#2-run-the-stack-locally)
3. [The pipeline (12 stages)](#3-the-pipeline-12-stages)
4. [Deploy to AWS from scratch](#4-deploy-to-aws-from-scratch)
5. [Infrastructure configuration (rebuild reference)](#5-infrastructure-configuration-rebuild-reference)
6. [Security (DevSecOps)](#6-security-devsecops)
7. [Releases, rolling deploys and rollback](#7-releases-rolling-deploys-and-rollback)
8. [High availability and scalability demos](#8-high-availability-and-scalability-demos)
9. [Observability](#9-observability)
10. [Shell scripts](#10-shell-scripts)
11. [Tear everything down](#11-tear-everything-down)
12. [Cost control](#12-cost-control)
13. [Team and branching strategy](#13-team-and-branching-strategy)

More documents: [Network design](docs/network-design.md) · [Runbook](docs/runbook.md) · [Incident drill and post-incident note](docs/incident-drill.md) · [Evidence checklist for the report](docs/evidence-checklist.md) · [SECURITY.md](SECURITY.md) · [CONTRIBUTING.md](CONTRIBUTING.md)

---

## Live run (30 Nov 2026, ap-southeast-2)

The stack was deployed end to end from AWS CloudShell, exercised, then torn down. Screenshots are in the report (`Group10.pdf`, Figures 5-31).

| Check | Result |
|---|---|
| `infra/deploy-infra.sh` (both stacks) | CREATE_COMPLETE in ~15 min; first smoke test PASS |
| Rolling deploy v0.1.0 → v1.0.1 | Succeeded; 479 requests during the refresh, **all HTTP 200** |
| Broken release v1.0.2 (SQL typo) | `linkly-target-5xx-high` fired at 07:47:29 UTC; smoke test failed → **automatic rollback** succeeded |
| Fix v1.0.3 + regression test | Deployed, smoke test PASS |
| Instance terminated under traffic | **0 failed requests**; replacement healthy behind the ALB 2.5 min later |
| k6 load test (25 VUs, 9 min) | 65,355 requests, 0.00 % failed, p95 6.76 ms; ASG **scaled out 2 → 4** at 08:18:48 UTC, then back in to 2 |

## Live deployment for grading (2 Dec 2026)

The stack was rebuilt with `infra/deploy-infra.sh` and is left running for grading.

| Check | Result |
|---|---|
| Pipeline run #35 on `main` | **All 12 stages green**, release `v1.0.35` pushed to ECR and rolled out (report Figure 2) |
| `GET /api/ready` | `{"status":"ready","service":"backend","version":"v1.0.35"}` |
| Security gate blocking a PR | PR #9 (`lodash 4.17.20`) failed stage 8 (Snyk); merge blocked by branch protection (Figure 3) |
| Branch protection on `main` | PR + 1 approval, 13 required checks, up-to-date branch, resolved conversations (Figure 4) |
| OIDC incident | GitHub switched to an immutable-ID `sub` claim; roles now trust both forms ([docs/oidc-trust.md](docs/oidc-trust.md)) |

## 1. Repository layout

```
.
├── services/
│   ├── backend/            Express API · Dockerfile · .dockerignore · Jest tests
│   │   ├── src/            app.js (routes) · db.js (pool, migration) · linksRepository.js · config.js ...
│   │   └── tests/          app.test.js (API, supertest) · units.test.js
│   └── frontend/           static UI · nginx/default.conf · Dockerfile · Jest tests
├── docker-compose.yml      local stack: db + backend + frontend (one command)
├── docker-compose.prod.yml production variant run on every EC2 instance
├── .github/
│   ├── workflows/pipeline.yml   stages 1-12
│   ├── workflows/rollback.yml   manual rollback, input = image tag
│   ├── dependabot.yml · CODEOWNERS · pull_request_template.md
├── infra/
│   ├── cloudformation/foundation.yml   ECR, OIDC provider, CI and deploy IAM roles, budget
│   ├── cloudformation/app.yml          VPC, subnets, NAT, SGs, ALB, RDS, LT, ASG, scaling, CloudWatch, SNS
│   ├── deploy-infra.sh                 build everything (idempotent)
│   └── destroy-infra.sh                tear everything down / scale to zero
├── scripts/                smoke-test, deploy (with auto-rollback), health-check, chaos, load-test, build-and-test, branch protection
├── loadtest/k6-load.js     k6 scenario for the scale-out / scale-in demo
├── docs/                   architecture diagram, network design, runbook, incident drill, evidence checklist
├── SECURITY.md · CONTRIBUTING.md · VERSION
└── eslint.config.mjs · .prettierrc.json · .gitleaks.toml · .trivyignore · sonar-project.properties
```

## 2. Run the stack locally

Prerequisites: Docker with the Compose plugin. Node.js 24 is only needed to run the tests and linters outside Docker.

```bash
docker compose up --build        # db + backend + frontend
open http://localhost:8080        # UI
curl localhost:8080/api/health    # {"status":"ok","service":"backend","version":"local","db":"up"}
scripts/smoke-test.sh http://localhost:8080
docker compose down -v            # stop and delete the local database volume
```

Locally, nginx in the frontend container proxies `/api/*` and `/r/*` to `backend:3000` over the Compose network. In AWS the ALB does the same path routing, so the browser code is identical in both environments.

**Quality gates before you push** (runs stages 3-6 and 9-10 locally):

```bash
npm install && npm --prefix services/backend install && npm --prefix services/frontend install   # first time only, creates lockfiles
scripts/build-and-test.sh            # add --skip-docker to skip Hadolint/build/Trivy
```

> **First commit:** the pipeline uses `npm ci`, which needs `package-lock.json`. Run the three `npm install` commands above once and commit the three lockfiles (root, `services/backend`, `services/frontend`).

## 3. The pipeline (12 stages)

`.github/workflows/pipeline.yml`. Every stage is a separate, visible job that `needs` the one before it. A failing stage stops the run. Stages 1-10 are required status checks on `main`, so a red stage blocks the merge.

| # | Job name (status check) | Tool | Fails when |
|---|---|---|---|
| 1 | `1. Code commit` | git / bash | PR branch doesn't follow `feature/*`, `fix/*`, ... |
| 2 | `2. Secret scanning (Gitleaks)` | Gitleaks 8.28, **full history** (`fetch-depth: 0`) | any secret in any commit |
| 3 | `3. Linting (ESLint)` | ESLint 9 (+ ShellCheck for all scripts) | any error or warning |
| 4 | `4. Format check (Prettier)` | `prettier --check .` | any unformatted file |
| 5 | `5. Dockerfile lint (Hadolint)` | Hadolint, threshold `warning` | any warning |
| 6 | `6. Unit tests (Jest + coverage) (backend/frontend)` | Jest, lcov + summary | a test fails or coverage is below the threshold in `jest.config.js` |
| 7 | `7. Static analysis (SonarCloud)` | SonarCloud, `sonar.qualitygate.wait=true` | quality gate fails |
| 8 | `8. Dependency scan (Snyk)` | `snyk test --all-projects --severity-threshold=high` (Dependabot runs in parallel) | high or critical vulnerability |
| 9 | `9. Build image (backend/frontend)` | Docker multi-stage build, saved as an artifact | build error |
| 10 | `10. Image scan (Trivy, backend/frontend)` | Trivy on the exact built image | HIGH or CRITICAL vulnerability |
| 11 | `11. Push image to ECR (...)` | OIDC → `linkly-github-ci` role, push `:<sha>` and `:vX.Y.N` | main only |
| 12 | `12. Rolling deploy (ASG instance refresh) + smoke test` | OIDC → `linkly-github-deploy`, `scripts/deploy.sh` | main only; auto-rollback on failure |

Stages 1-10 run on every push and every pull request. Stages 11-12 run only on a push to `main`, which is what a merged PR produces. The image pushed in stage 11 is the same tarball that Trivy scanned in stage 10. It is never rebuilt.

### One-time GitHub setup

1. **Secrets** (Settings → Secrets and variables → Actions → *Secrets*): `SONAR_TOKEN`, `SNYK_TOKEN`. Add the same two under **Dependabot** secrets so Dependabot PRs can pass stages 7-8.
2. **Variables** (*Variables* tab): `SONAR_ORGANIZATION`, `SONAR_PROJECT_KEY`. `AWS_REGION`, `CI_ROLE_ARN`, `DEPLOY_ROLE_ARN`, `ASG_NAME` and `ALB_URL` are set automatically by `infra/deploy-infra.sh` when the `gh` CLI is logged in, or printed for you to paste.
3. **Environment** (Settings → Environments → New → `production`): optional deployment branch rule "`main` only". The deploy role trusts **only** jobs in this environment.
4. **SonarCloud**: import the repo at sonarcloud.io, then *Administration → Analysis Method →* turn **off** Automatic Analysis (CI analysis is used). Keep the default "Sonar way" quality gate.
5. **Snyk**: create an account with GitHub login, then *Account settings → Auth Token* → `SNYK_TOKEN`.
6. **Dependabot**: Settings → Code security → enable *Dependabot alerts* and *security updates*. Version updates come from `.github/dependabot.yml`.
7. **Branch protection**: `scripts/setup-branch-protection.sh <owner>/<repo>`. Run it after the pipeline has run once, so the check names exist. It requires a PR with 1 approval, all 13 check runs of stages 1-10, an up-to-date branch and resolved conversations. It blocks force-pushes and applies to admins too. Add every group member as a collaborator with *Write* access.

## 4. Deploy to AWS from scratch

Prerequisites: AWS CLI v2 configured with an **admin** profile for the one-time setup (your own user, never put into GitHub), Docker, bash (macOS/Linux/WSL), and optionally `gh` logged in.

```bash
export AWS_REGION=us-east-1
export GITHUB_REPOSITORY=<owner>/<repo>        # exactly as on GitHub
export GITHUB_REPOSITORY_IDS=<owner>@<id>/<repo>@<id>   # optional; looked up with gh if unset (docs/oidc-trust.md)
export ALERT_EMAIL=<group-email@example.com>   # alarms + budget alerts
infra/deploy-infra.sh                          # ~15-20 min on the first run
```

What it does, in order:

1. Deploys stack **`linkly-foundation`**: ECR repos with immutable tags, the GitHub OIDC provider (reused if your account already has one), roles `linkly-github-ci` and `linkly-github-deploy`, and an AWS Budget.
2. Builds and pushes bootstrap images `v0.1.0` (first run only) and creates SSM parameters `/linkly/{frontend,backend}/image-tag`.
3. Deploys stack **`linkly-app`**: VPC, 6 subnets in 2 AZs, NAT, security groups, ALB with path routing, RDS PostgreSQL, launch template, ASG with target tracking, log groups, alarms, SNS topic and dashboard. The production Compose file is embedded in the launch template.
4. Prints the GitHub variables and sets them with `gh` if it is logged in.

Then:

- **Confirm the SNS subscription email** (otherwise alarms are not delivered).
- Wait ~5 min for instances to boot, then `scripts/smoke-test.sh "$ALB_URL"`.
- Merge any PR to `main`: stages 11-12 build, push and roll out `v1.0.<run>` automatically.

Re-running `infra/deploy-infra.sh` is safe. CloudFormation only applies changes. A change to `docker-compose.prod.yml` creates a new launch template version, and the ASG rolls it out one instance at a time.

## 5. Infrastructure configuration (rebuild reference)

Everything below is created by the templates. The values are listed so the environment could also be rebuilt by hand in the console. Network reasoning is in [docs/network-design.md](docs/network-design.md).

| Component | Configuration |
|---|---|
| **VPC** | `10.20.0.0/16`, DNS support + hostnames on |
| **Subnets** (AZ a / AZ b) | public `10.20.0.0/24` / `10.20.1.0/24` · private-app `10.20.10.0/24` / `10.20.11.0/24` · private-data `10.20.20.0/24` / `10.20.21.0/24`. No auto-assigned public IPs anywhere |
| **Route tables** | public: `0.0.0.0/0 → IGW` · private-app-a/b: `0.0.0.0/0 → NAT` (1 NAT in AZ a by default, `NAT_GATEWAYS=2` for one per AZ) + S3 gateway endpoint · private-data: local only |
| **Security groups** | `alb-sg`: in 80/tcp from `0.0.0.0/0`, out 8080 + 3000 to `app-sg` only · `app-sg`: in 8080 + 3000 from `alb-sg` only, out 443 anywhere (AWS APIs, GitHub, CA bundle) + 5432 to `db-sg` · `db-sg`: in 5432 from `app-sg` only, no egress. **No port 22 anywhere** |
| **ALB** `linkly-alb` | internet-facing, both public subnets, HTTP :80, drop invalid headers. Default action → `linkly-frontend-tg`. Rule priority 10 `path /api/*, /r/*` → `linkly-backend-tg` |
| **Target groups** | frontend: HTTP 8080, health `/healthz` · backend: HTTP 3000, health `/api/health`. Both: interval 15 s, healthy/unhealthy threshold 2, timeout 5 s, matcher 200, deregistration delay 30 s |
| **Launch template** `linkly-app` | Amazon Linux 2023 (latest via SSM public parameter), `t3.micro`, instance profile `linkly-ec2-instance`, `app-sg`, IMDSv2 required + hop limit 1, encrypted 10 GB gp3, **no key pair**, user data = bootstrap (Docker, Compose, CloudWatch agent, config, `docker compose up`) |
| **Auto Scaling Group** `linkly-asg` | both private-app subnets, min 2 / max 4, both target groups, health check type **ELB**, grace 300 s, 1-minute group metrics. Policies: target tracking `ALBRequestCountPerTarget` = 600 on the backend TG, and `ASGAverageCPUUtilization` = 60 % |
| **RDS** `linkly-db` | PostgreSQL 17, `db.t4g.micro`, 20 GB gp3 encrypted, private-data subnets, `db-sg`, not public, master password managed by **Secrets Manager**, TLS enforced, 1-day backups, Multi-AZ optional (`DB_MULTI_AZ=true`) |
| **ECR** | `linkly-backend`, `linkly-frontend`: tag immutability **on**, scan on push, AES-256, keep last 30 images |
| **SSM Parameter Store** | `/linkly/frontend/image-tag`, `/linkly/backend/image-tag` (+ `previous-image-tag`) |
| **IAM** | see [§6](#6-security-devsecops) |
| **CloudWatch** | log groups `/linkly/backend`, `/linkly/frontend` (14 d), `/linkly/bootstrap` (7 d); dashboard `linkly-overview`; 6 alarms → SNS `linkly-alerts` |
| **Budget** | `linkly-monthly`, default $20, email at 50 % / 80 % actual and 100 % forecast |

## 6. Security (DevSecOps)

- **No code reaches AWS without passing stages 2-10.** Stages 11-12 `need` them, and branch protection requires them before a merge.
- **Security gates fail on high/critical**: Gitleaks (any finding), SonarCloud quality gate, Snyk `--severity-threshold=high`, Trivy `HIGH,CRITICAL` with exit code 1. No scanner is disabled and no threshold is lowered. Accepted findings must be justified in [SECURITY.md](SECURITY.md).
- **Least-privilege IAM, three separate roles:**
  - `linkly-github-ci`: can be assumed only by OIDC tokens with `sub = repo:<owner>/<repo>:ref:refs/heads/main`. It can only push to the two ECR repos.
  - `linkly-github-deploy`: can be assumed only with `sub = repo:<owner>/<repo>:environment:production`. It can only read/write `/linkly/*` SSM parameters, start/cancel an instance refresh on `linkly-asg`, and describe.
  - `linkly-ec2-instance`: can only pull the project's images, read `/linkly/*` parameters, read **only** the DB secret, write to `/linkly/*` logs, and use the SSM agent and CloudWatch agent.
- **No long-lived AWS keys**: GitHub OIDC → STS gives 1-hour credentials. There are no IAM users or access keys in GitHub.
- **Secrets** stay out of the repo. GitHub Secrets hold the SonarCloud and Snyk tokens. The DB password is generated by RDS and stored in Secrets Manager, and the instance writes it to a file only the container user can read (`0400`, uid 1000). Image tags live in SSM Parameter Store.
- **Network**: instances accept traffic only from the ALB security group. RDS accepts traffic only from instances. **SSH is closed** (no port 22, no key pair). Shell access is through **SSM Session Manager**: `aws ssm start-session --target <instance-id>`.
- **Containers**: non-root users (uid 1000 / 101), npm and yarn removed from the runtime image, IMDS hop limit 1 so containers can't steal instance credentials, CSP and security headers from nginx, `x-powered-by` disabled, parameterised SQL only, URL validation (http/https only), 10 kB body limit.

## 7. Releases, rolling deploys and rollback

**Versioning.** `VERSION` holds `MAJOR.MINOR` (e.g. `1.0`). Each pipeline run produces `v<MAJOR.MINOR>.<run number>`, e.g. `v1.0.57`. Every image is pushed as `:<full git SHA>` **and** `:v1.0.57`. Because ECR tags are immutable, a tag always points to the same bytes. To bump minor or major, edit `VERSION` in a PR.

**Rolling deploy (stage 12)** – `scripts/deploy.sh`:

1. reads the live tags from SSM and saves them as `previous-image-tag`
2. writes the new tags
3. starts an **ASG instance refresh** with `MinHealthyPercentage=100`, `MaxHealthyPercentage=150`. A new instance is launched and must pass ALB health checks before an old one is terminated, so capacity never drops and the app stays up.
4. runs `scripts/smoke-test.sh` against the ALB: UI health, DB readiness, the deployed version on every instance, create link, follow redirect
5. **on failure, rolls back automatically**: restores the previous tags, refreshes again, smoke-tests again, and fails the job so the bad release is visible

**Manual rollback**: Actions → *Manual rollback* → *Run workflow* → enter an existing image tag (e.g. `v1.0.41`) and choose `all`, `backend` or `frontend`. It verifies the tag exists in ECR and then does the same rolling refresh and smoke test. Choosing a single service is also how one service is deployed independently of the other.

## 8. High availability and scalability demos

```bash
export AWS_REGION=us-east-1 ASG_NAME=linkly-asg ALB_URL=http://<alb-dns>
scripts/health-check.sh                 # ASG capacity, target health of both TGs, endpoints
scripts/chaos-terminate-instance.sh     # kill one instance while sending 1 req/s; waits for the replacement
scripts/load-test.sh "$ALB_URL"         # k6: 25 virtual users for ~15 min -> scale-out, then scale-in
```

- **Failure tolerance**: the chaos script terminates a random healthy instance without lowering desired capacity. Requests keep succeeding through the instance in the other AZ, and the ASG launches a replacement that registers automatically. The script prints the request log (non-200 count) and the scaling activity.
- **Scalability**: the k6 load pushes `RequestCountPerTarget` far above 600/min, so target tracking scales out to 4. About 15 minutes after the load stops, the scale-in alarm returns the group to 2. Evidence: dashboard panels *Request rate* and *Capacity & target health*, plus EC2 → Auto Scaling Groups → `linkly-asg` → *Activity*.

## 9. Observability

- **Dashboard** `linkly-overview` (URL printed by `deploy-infra.sh`): request rate, errors (target 5xx/4xx, ALB 5xx), latency p50/p95/p99, CPU (ASG + RDS), memory (CloudWatch agent), capacity and target health, alarm status, and a Logs Insights table of backend errors and slow requests.
- **Logs**: every container logs to CloudWatch Logs through the Docker `awslogs` driver. The backend writes one JSON line per request (`method`, `path`, `status`, `durationMs`), so Logs Insights can query it directly:
  ```
  fields @timestamp, status, path, durationMs | filter status >= 500 | stats count() by bin(1m)
  ```
- **Alarms → SNS email**: `linkly-target-5xx-high`, `linkly-alb-5xx-high`, `linkly-backend-unhealthy-targets`, `linkly-frontend-unhealthy-targets`, `linkly-p95-latency-high`, `linkly-asg-cpu-high`.
- **Incident drill and post-incident note**: [docs/incident-drill.md](docs/incident-drill.md).

## 10. Shell scripts

All scripts use `set -euo pipefail`, pass ShellCheck (checked in stage 3) and share `scripts/lib.sh`.

| Script | Purpose | Called from |
|---|---|---|
| `scripts/smoke-test.sh` | post-deployment smoke test (stage 12) | `deploy.sh` → pipeline |
| `scripts/deploy.sh` | rolling deploy via instance refresh + automatic rollback | pipeline stage 12, rollback workflow |
| `scripts/build-and-test.sh` | run the CI gates locally | README (developers) |
| `scripts/health-check.sh` | target health, ASG capacity, endpoints (`WATCH=5` to repeat) | README / runbook |
| `scripts/chaos-terminate-instance.sh` | failure-tolerance demo | README |
| `scripts/load-test.sh` | k6 load test + scaling activity | README |
| `scripts/setup-branch-protection.sh` | protect `main` via the GitHub API | README (one-time) |
| `infra/deploy-infra.sh` / `infra/destroy-infra.sh` | build / tear down / pause AWS | README |

## 11. Tear everything down

**Only after grading is complete:**

```bash
AWS_REGION=us-east-1 infra/destroy-infra.sh        # asks you to type "linkly"
```

This deletes the app stack (ALB, ASG, instances, RDS without a final snapshot, NAT, EIP, VPC, alarms, dashboard, logs), then the foundation stack (ECR repos and their images, IAM roles, the OIDC provider if this stack created it, the budget), then the SSM parameters. Afterwards, check Billing and the EC2 / RDS / VPC consoles.

## 12. Cost control

The defaults are chosen to be cheap: `t3.micro` ×2, `db.t4g.micro` single-AZ, one NAT gateway, 14-day log retention, and a free S3 gateway endpoint so ECR layer downloads skip the NAT. The NAT gateway (~$1/day) and the ALB (~$0.55/day) bill even when idle. Between demos:

```bash
infra/destroy-infra.sh --scale-to-zero    # instances off (ALB/NAT/RDS keep billing)
infra/destroy-infra.sh --scale-up         # back to 2 before a demo or grading
```

The live link must work during grading, so **scale up and leave it running** until grading is complete.

## 13. Team and branching strategy

See [CONTRIBUTING.md](CONTRIBUTING.md): trunk-based with short-lived `feature/*` branches, PRs into a protected `main`, and at least one reviewer from the group. Each member owns one area (table at the top, and in CONTRIBUTING.md) and reviews the next member's pull requests.
