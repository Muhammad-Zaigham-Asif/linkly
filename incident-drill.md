# Deliberate failure drill and post-incident note

Requirement 9 asks for one deliberate failure: show the alarm firing, diagnose it with logs and metrics, fix it, and write a short post-incident note. This drill is a **bad deployment** that gets past unit tests. It is realistic, it exercises the alarms, the logs, the smoke test and the automatic rollback, and it ends with a real fix to the pipeline.

## The fault

The backend unit tests use an in-memory fake repository, so they never run real SQL. A typo in a SQL table name therefore passes stages 1-10 and only breaks against the real database.

## Steps (about 30 minutes; take the screenshots marked 📸)

1. **Make the bad change** on a branch:
   ```bash
   git switch -c fix/incident-drill-bad-sql
   sed -i "s/INSERT INTO links (code, url)/INSERT INTO link (code, url)/" services/backend/src/linksRepository.js
   git commit -am "fix: simplify insert (incident drill - intentionally broken)"
   git push -u origin fix/incident-drill-bad-sql
   ```
   Open a PR. All checks pass 📸, which is the point. Get it reviewed and merge it.
2. **Generate traffic** while it deploys, so the error rate is visible:
   ```bash
   while true; do curl -s -o /dev/null -w '%{http_code}\n' -X POST -H 'Content-Type: application/json' \
     -d '{"url":"https://example.com/drill"}' "$ALB_URL/api/links"; sleep 0.5; done
   ```
3. **Watch it fail.** Once the instance refresh puts the new image behind the ALB:
   - the loop prints `500`
   - alarm **`linkly-target-5xx-high`** goes to ALARM and you get an SNS email 📸 (email + CloudWatch alarm page)
   - dashboard *Errors* panel spikes 📸
   - stage 12's smoke test fails at step *4/5 create a short link*, and `deploy.sh` logs `AUTO ROLLBACK` and refreshes to the previous tag 📸 (Actions log + job summary)
4. **Diagnose** using logs and metrics (as if the rollback hadn't happened):
   - Dashboard → *Backend errors and slow requests* table, or Logs Insights on `/linkly/backend`:
     ```
     fields @timestamp, msg, error, path, status
     | filter level = "error" or status >= 500
     | sort @timestamp desc | limit 20
     ```
     It shows `unhandled error  relation "link" does not exist  path=/api/links` 📸
   - `GET /api/ready` is still 200 (the DB is reachable) and *Capacity & target health* shows all targets healthy. So it isn't infrastructure: one endpoint is failing and the error names a missing table. Root cause: the SQL typo in the release you just merged.
5. **Recovery**: the automatic rollback restored the previous version. The alarm returns to OK and you get an OK email 📸. If it hadn't, you would run *Manual rollback* with the previous tag (the job summary and `/linkly/backend/previous-image-tag` show it).
6. **Fix properly**: revert the typo **and close the gap that let it through**. Add a repository test that runs real SQL against Postgres in CI, or at least assert the exact SQL text in `units.test.js`:
   ```js
   expect(pool.query.mock.calls[1][0]).toMatch(/^INSERT INTO links \(code, url\)/);
   ```
   Open the PR, merge it, and the deploy goes green 📸.

## Post-incident note: actual drill, 30 Nov 2026 (ap-southeast-2)

Written by Rana Abdul Hannan (23L-3106). Evidence: report Figures 18-19 and 22-25.

> **Incident:** link creation returned HTTP 500 after release `v1.0.2`.
> **Timeline (UTC):** first 500 at 07:44:38 → alarm `linkly-target-5xx-high` OK→ALARM at 07:47:29 (SNS published) → smoke test failed at 07:50:59 → automatic rollback to `v1.0.1` started → last 500 at 07:58:49 → rollback smoke test PASS at 08:00:10 → fix `v1.0.3` deployed at 08:09:49.
> **Impact:** ~14 min of failed link creation; 995 of 1,979 drill POSTs failed. Redirects and the UI were unaffected.
> **Root cause:** the INSERT targeted table `link` instead of `links`. Unit tests mock the database, so CI passed.
> **Diagnosis:** the dashboard Logs Insights widget showed `relation "link" does not exist` on `POST /api/links`, while `/api/ready` stayed 200 (DB reachable).
> **Fix:** reverted the typo and added a regression assertion on the INSERT statement in `units.test.js`.
> **Follow-ups:** add a canary step (smoke-test the first new instance before replacing the rest) to cut the impact window to ~3 min; add a Postgres service container to CI for repository tests.

## Alternative drill (infrastructure failure, 5 minutes)

Start a Session Manager shell on one instance (`aws ssm start-session --target i-…`) and run `sudo docker stop linkly-backend-1`.

What you should see:

- `linkly-backend-unhealthy-targets` goes to ALARM after about 2 minutes, and the ALB keeps serving from the other AZ.
- The ASG (ELB health checks) replaces the instance.
- Evidence of the diagnosis: target group *Targets* tab, `scripts/health-check.sh`, and the instance's last log lines in `/linkly/backend`.
- The alarm returns to OK.
