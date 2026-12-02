# GitHub OIDC trust: why the roles accept two subject formats

Owner: Muhammad Armgan (23L-3076), AWS infrastructure.

## What happened

On 2 Dec 2026, stage 11 (push to ECR) failed with `AccessDenied` on `sts:AssumeRoleWithWebIdentity`, although the workflow, the roles and the OIDC provider had not changed since the successful run on 30 Nov.

CloudTrail showed the reason. GitHub now sends the `sub` claim for this repository in an immutable-ID form:

```
repo:Muhammad-Zaigham-Asif@208924807/linkly@1477681167:ref:refs/heads/main
repo:Muhammad-Zaigham-Asif@208924807/linkly@1477681167:environment:production
```

Our trust policies only accepted the name form (`repo:Muhammad-Zaigham-Asif/linkly:...`), so STS refused the token. Using the numeric IDs protects against a deleted repository being re-created under the same name by someone else.

## The fix

`infra/cloudformation/foundation.yml` has a new optional parameter, `GitHubRepositoryIds` (`owner@ownerId/repo@repoId`). When it is set, both role trust policies accept a **list** of two exact subjects, the name form and the ID form. Nothing is widened: there is still no wildcard, the CI role still trusts only `refs/heads/main`, and the deploy role still trusts only the `production` environment.

| Role | Trusted `sub` values (StringEquals) |
|---|---|
| `linkly-github-ci` | `repo:<owner>/<repo>:ref:refs/heads/main`, `repo:<owner>@<id>/<repo>@<id>:ref:refs/heads/main` |
| `linkly-github-deploy` | `repo:<owner>/<repo>:environment:production`, `repo:<owner>@<id>/<repo>@<id>:environment:production` |

`infra/deploy-infra.sh` passes the parameter from `GITHUB_REPOSITORY_IDS`. If that variable is empty and the `gh` CLI is logged in, the script looks the IDs up itself:

```bash
gh api repos/<owner>/<repo> --jq '"\(.owner.login)@\(.owner.id)/\(.name)@\(.id)"'
```

For this project:

```bash
export GITHUB_REPOSITORY_IDS=Muhammad-Zaigham-Asif@208924807/linkly@1477681167
infra/deploy-infra.sh
```

> **Important:** the live roles were patched with `aws iam update-assume-role-policy` during the incident so the pipeline could ship v1.0.35. If `deploy-infra.sh` is re-run **without** the IDs (no variable and no logged-in `gh`), CloudFormation will put the old single-subject policy back and stage 11 will fail again.

## How to check

```bash
aws iam get-role --role-name linkly-github-ci --query 'Role.AssumeRolePolicyDocument.Statement[0].Condition'
```

Both subjects should be listed under `token.actions.githubusercontent.com:sub`.
