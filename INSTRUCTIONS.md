# Muhammad Armgan (23L-3076) – your part: AWS infrastructure

Repository: https://github.com/Muhammad-Zaigham-Asif/linkly
Your branch: `infra/oidc-immutable-sub`
Your reviewer: **Rana Abdul Hannan**
Merge order: you are **#2 of 4**. Merge only after the previous person's PR has merged **and** its deploy (stages 11-12) has finished green.

## What your change does (be ready to explain it in the viva)

- `foundation.yml`: a new optional parameter `GitHubRepositoryIds`. When it is set, the CI and deploy roles trust two exact `sub` values, the name form and the new ID form. No wildcard is added.
- `deploy-infra.sh` passes the parameter. If `GITHUB_REPOSITORY_IDS` is not set, it looks the IDs up with `gh api`. Without this, re-running the script would remove the fix that is currently applied by hand in IAM and break stage 11 again.
- `docs/oidc-trust.md` explains the incident: stage 11 got AccessDenied on 2 Dec, CloudTrail showed the new `sub` format, and the trust policies were fixed.

Likely viva questions:
- What is the `sub` claim and why do the roles check it? (it says which repo, branch or environment the token is for; it stops other repos from using our roles)
- Why is the ID form safer? (a deleted repo re-created under the same name by someone else gets new IDs)
- Why does the CI role trust `refs/heads/main` but the deploy role `environment:production`?

## Files in this folder

- `commit-1/` → commit message `infra: trust GitHub's immutable-ID OIDC subject in the CI and deploy roles`
   - `infra/cloudformation/foundation.yml`
   - `infra/deploy-infra.sh`
- `commit-2/` → commit message `docs: explain the OIDC subject change and how the roles trust both forms`
   - `docs/oidc-trust.md`

Each `commit-N/` folder has the same layout as the repo. Every file is the **complete new version**: copy it over the existing file, don't merge by hand.

## Before you start

1. Zaigham adds you as a collaborator: repo → *Settings → Collaborators → Add people* → your GitHub username. Accept the invitation email.
2. Sign in to GitHub with **your own account**. The commits count for whoever is signed in (website) or whoever is in `git config` (command line).

## Option A: command line (2 clean commits)

```bash
git clone https://github.com/Muhammad-Zaigham-Asif/linkly.git
cd linkly
git config user.name  "Muhammad Armgan"
git config user.email "<the email on your GitHub account>"
git switch -c infra/oidc-immutable-sub

cp -r ../2-Muhammad-Armgan-23L-3076/commit-1/. .
git add -A
git commit -m "infra: trust GitHub's immutable-ID OIDC subject in the CI and deploy roles"

cp -r ../2-Muhammad-Armgan-23L-3076/commit-2/. .
git add -A
git commit -m "docs: explain the OIDC subject change and how the roles trust both forms"

git push -u origin infra/oidc-immutable-sub
```

Run these from the folder that contains both `linkly/` and `2-Muhammad-Armgan-23L-3076/` (unzip next to each other). On Windows, use Git Bash.

## Option B: GitHub website only (no installs; one commit per file)

1. Open `infra/cloudformation/foundation.yml` on GitHub (on `main`), click the ✏️ pencil, select all (Ctrl+A), and paste the contents of `commit-1/infra/cloudformation/foundation.yml`. Click **Commit changes…**, set the message to `infra: trust GitHub's immutable-ID OIDC subject in the CI and deploy roles`, choose **Create a new branch for this commit**, name it `infra/oidc-immutable-sub`, and click **Propose changes**. Do not open the PR yet; finish the other files first.
2. Open `infra/deploy-infra.sh` on GitHub on branch `infra/oidc-immutable-sub`, click the ✏️ pencil, select all (Ctrl+A), and paste the contents of `commit-1/infra/deploy-infra.sh`. Click **Commit changes…**, set the message to `infra: trust GitHub's immutable-ID OIDC subject in the CI and deploy roles`, and commit **directly to `infra/oidc-immutable-sub`**.
3. On the repo page, switch to branch `infra/oidc-immutable-sub`, then **Add file → Create new file**. Name it `docs/oidc-trust.md` and paste the contents of `commit-2/docs/oidc-trust.md`. Click **Commit changes…**, set the message to `docs: explain the OIDC subject change and how the roles trust both forms`, and commit **directly to `infra/oidc-immutable-sub`**.

## Open the pull request

1. GitHub shows a yellow **Compare & pull request** banner for `infra/oidc-immutable-sub`. Click it (base `main` ← compare `infra/oidc-immutable-sub`).
2. Title: `infra: trust GitHub's immutable-ID OIDC subject`
3. Description: tick the template boxes that apply and paste the "What your change does" bullets above.
4. Reviewers (right sidebar): **Rana Abdul Hannan**.
5. Wait for checks **1-10** to go green (about 8 minutes). If one fails, open it, read the log, fix it on the same branch, and push again.
6. Rana Abdul Hannan opens *Files changed* → **Review changes → Approve**. You cannot approve your own PR.
7. If GitHub says *This branch is out-of-date with the base branch*, click **Update branch** and wait for the checks again.
8. Click **Merge pull request** (use *Create a merge commit* so your individual commits stay in the history) → **Confirm**. Then delete the branch.
9. Actions tab: wait for the run on `main` to finish stages 11-12 (push to ECR plus rolling deploy, about 10 more minutes). The next person merges only after that.
