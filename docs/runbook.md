# Runbook

All commands assume `export AWS_REGION=us-east-1 ASG_NAME=linkly-asg ALB_URL=http://<alb-dns>`.

## Quick status

```bash
scripts/health-check.sh            # ASG, target health for both TGs, endpoints
WATCH=5 scripts/health-check.sh    # live view during demos
```

## Get a shell on an instance (no SSH)

```bash
aws autoscaling describe-auto-scaling-groups --auto-scaling-group-names linkly-asg \
  --query 'AutoScalingGroups[0].Instances[].[InstanceId,AvailabilityZone,HealthStatus]' --output table
aws ssm start-session --target i-0123456789abcdef0     # needs the Session Manager plugin locally
sudo docker compose -f /opt/linkly/docker-compose.yml ps
sudo docker logs --tail 50 linkly-backend-1
sudo tail -100 /var/log/linkly-bootstrap.log
```

## Alarm responses

| Alarm | First checks | Typical fix |
|---|---|---|
| `linkly-target-5xx-high` | Logs Insights on `/linkly/backend` filtered by `level="error"`. Did a release just go out? (Actions history, `/linkly/backend/image-tag`) | roll back (below), then fix forward |
| `linkly-alb-5xx-high` | Are there no healthy targets? `scripts/health-check.sh`, ASG *Activity* tab | instances failing to boot → check `/linkly/bootstrap` logs |
| `linkly-*-unhealthy-targets` | TG *Targets* tab (reason code), container status over Session Manager | the ASG replaces unhealthy instances automatically. If it keeps happening, check the bootstrap log and the image tag |
| `linkly-p95-latency-high` | dashboard CPU/memory, RDS CPU, request rate | let target tracking scale out. If RDS-bound, look at the queries |
| `linkly-asg-cpu-high` | is the ASG already at max (4)? | raise `AsgMaxSize` or the instance size in the stack |

## Roll back

- **From GitHub**: Actions → *Manual rollback* → tag = the last good version (see `/linkly/backend/previous-image-tag` or the ECR console) → `all`.
- **From a laptop** (with deploy rights):
  ```bash
  scripts/deploy.sh --frontend-tag v1.0.41 --backend-tag v1.0.41 --no-auto-rollback
  ```

## Instances never become healthy after the first deploy

1. Read the `/linkly/bootstrap` log group (one stream per instance), or `/var/log/linkly-bootstrap.log` over Session Manager.
2. Common causes:
   - `docker compose pull` → `manifest unknown`: the tag in SSM doesn't exist in ECR.
   - Secrets Manager `AccessDenied`: the stack was edited by hand.
   - `curl` to GitHub fails: NAT route or `app-sg` egress 443 is missing.
3. The backend logs `database not ready, retrying` while RDS is still starting. It retries 10 times with back-off, then exits, and Docker restarts it.

## An instance refresh is stuck or failed

```bash
aws autoscaling describe-instance-refreshes --auto-scaling-group-name linkly-asg --max-records 3
aws autoscaling cancel-instance-refresh --auto-scaling-group-name linkly-asg
```

`MinHealthyPercentage=100` means old instances are only terminated after their replacements are healthy, so a failed refresh leaves the old version serving.

## Pause and resume (cost)

```bash
infra/destroy-infra.sh --scale-to-zero
infra/destroy-infra.sh --scale-up
```
