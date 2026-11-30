# Contributing

## Branching strategy

We use trunk-based development with short-lived branches:

- `main` is always deployable. It is **protected**: no direct pushes (admins included), no force-push, no deletion.
- All work happens on a branch cut from `main` and named by type:
  - `feature/<short-description>`: new functionality
  - `fix/<...>` or `hotfix/<...>`: bug fixes
  - `infra/<...>`: AWS or CloudFormation changes
  - `ci/<...>`: pipeline changes
  - `docs/<...>`, `chore/<...>`
  - Stage 1 of the pipeline rejects PRs from branches that don't match this pattern.
- Open a **pull request into `main`** early and fill in the template.
- A PR can be merged only when:
  - **at least one other group member approved it** (stale approvals are dismissed when new commits are pushed),
  - **all required checks (stages 1-10) are green**,
  - the branch is up to date with `main`,
  - all review conversations are resolved.
- Use **squash merge** with a descriptive title. Merging to `main` triggers stages 11-12: the image is pushed to ECR and deployed automatically.
- Delete the branch after merging.

## Commit messages

Use short imperative messages, optionally with a Conventional Commits prefix: `feat: add click counter`, `fix(backend): reject data: URLs`, `ci: add trivy cache`.

## Before you push

```bash
scripts/build-and-test.sh --skip-docker   # lint, shellcheck (if installed), prettier, tests
npx prettier --write .                    # fix formatting
```

## Ownership (fill in)

Every member must have commits, PRs and reviews in the history. Rotate reviewers.

| Area | Owner | Backup reviewer |
|---|---|---|
| Application (backend + frontend) | Muhammad Zaigham Asif (23L-3058) | Azaan Ali |
| Containers + Compose | Azaan Ali (23L-3068) | Rana Danyal Mudassar |
| Pipeline + security scanners | Rana Danyal Mudassar (23L-3057) | Muhammad Armgan |
| AWS infrastructure (CloudFormation, networking) | Muhammad Armgan (23L-3076) | Rana Abdul Hannan |
| Monitoring, incident drill, docs | Rana Abdul Hannan (23L-3106) | Muhammad Zaigham Asif |
