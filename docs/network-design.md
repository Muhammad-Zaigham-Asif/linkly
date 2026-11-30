# Network design and service communication

## Address plan

`VpcCidr` = `10.20.0.0/16` is split into `/24` blocks with `Fn::Cidr` (256 addresses each, 251 usable). The third octet encodes the tier: `0-9` public, `10-19` private app, `20-29` private data. The second digit is the AZ. This leaves room for more AZs or tiers without renumbering, and the /16 doesn't overlap common home or VPN ranges (`192.168.x`, `10.0.x`).

| Tier | AZ a | AZ b | Route table | What lives there |
|---|---|---|---|---|
| Public | 10.20.0.0/24 | 10.20.1.0/24 | `0.0.0.0/0 → Internet Gateway` | ALB nodes, NAT gateway(s) |
| Private app | 10.20.10.0/24 | 10.20.11.0/24 | `0.0.0.0/0 → NAT` + S3 gateway endpoint | EC2 instances (ASG) |
| Private data | 10.20.20.0/24 | 10.20.21.0/24 | local only | RDS primary (+ standby if Multi-AZ) |

## Why it is built this way

- **Public vs private.** Only the load balancer and the NAT gateway need public addresses. Instances have no public IP and can't be reached from the internet even if a security group were misconfigured, because there is no route in.
- **A separate data tier with no internet route.** The database never needs to start outbound connections, so its subnets have no default route at all. RDS requires a subnet group in at least 2 AZs, which also lets us switch to Multi-AZ with one parameter.
- **NAT gateway.** Instances need outbound HTTPS at boot and runtime: ECR API, SSM, Secrets Manager, CloudWatch, the Compose binary from GitHub, and the RDS CA bundle. The default is **one NAT in AZ a** to keep cost low. The trade-off is that if AZ a fails, instances in AZ b lose outbound internet, but they keep serving traffic because everything they need was fetched at boot. `NAT_GATEWAYS=2` removes this cross-AZ dependency for about $1/day more.
- **S3 gateway endpoint (free).** ECR stores image layers in S3, and the Amazon Linux package repos are on S3, so most boot traffic bypasses the NAT. That saves NAT data-processing charges.
- **Interface endpoints** for ECR/SSM/Logs/Secrets Manager would remove the NAT entirely, but they cost about $7/month each per AZ, which is more than the NAT for this project.

## Security groups (stateful, least privilege, chained by SG reference)

| SG | Inbound | Outbound |
|---|---|---|
| `alb-sg` | TCP 80 from `0.0.0.0/0` | TCP 8080 and 3000 → `app-sg` only |
| `app-sg` | TCP 8080, 3000 **from `alb-sg` only** | TCP 443 → `0.0.0.0/0` (AWS APIs, GitHub, CA bundle) · TCP 5432 → `db-sg` |
| `db-sg` | TCP 5432 **from `app-sg` only** | none (placeholder rule to `127.0.0.1/32` replaces the default allow-all) |

There is no port 22 anywhere and no key pair. Administration goes through **SSM Session Manager**, which reaches the instance over the SSM agent's outbound 443 connection. IMDSv2 is required, with hop limit 1, so containers can't read the instance's credentials.

## How a request flows

1. Browser → `http://linkly-alb-….elb.amazonaws.com` → Internet Gateway → ALB node in either public subnet.
2. ALB listener :80 evaluates rules:
   - `/api/*`, `/r/*` (priority 10) → **backend target group**, instance port 3000
   - everything else (default) → **frontend target group**, instance port 8080
3. The target group sends the request to a healthy instance in either AZ. Cross-zone load balancing is on by default for ALBs.
4. The backend container queries RDS over TLS on 5432, using the endpoint DNS name from the launch template and credentials from Secrets Manager.

## How the services find each other

| Environment | Frontend → backend | Backend → database |
|---|---|---|
| Local (`docker-compose.yml`) | nginx proxies `/api/*` and `/r/*` to `http://backend:3000`, resolved by Docker's embedded DNS (`127.0.0.11`) on the Compose network | `db:5432` via Compose DNS |
| AWS (`docker-compose.prod.yml`) | the **browser** calls same-origin `/api/...`, and the **ALB path rule** sends it to the backend target group (nginx's proxy is not used) | RDS endpoint DNS name + TLS |

Because the UI only uses relative, same-origin URLs, the same frontend image works in both environments without CORS.

## Independent build and deploy

- Each service has its own directory, `Dockerfile`, `.dockerignore`, `package.json`, tests, ECR repository and SSM tag parameter.
- nginx resolves `backend` per request (`resolver` + variable), so the frontend starts even when the backend isn't running.
- The *Manual rollback* workflow with `service=backend` or `service=frontend` changes only that service's tag. The rolling refresh then runs the new backend with the unchanged frontend, or the reverse.

## Health endpoints

| Service | Endpoint | Used by | Semantics |
|---|---|---|---|
| frontend | `GET /healthz` | ALB frontend TG, Docker HEALTHCHECK, smoke test | nginx is serving |
| backend | `GET /api/health` | ALB backend TG, Docker HEALTHCHECK | process alive. Reports `db: up/down` but still returns 200, so a database outage doesn't make the ASG recycle every instance |
| backend | `GET /api/ready` | smoke test | 503 unless the database answers |
