---
title: DevOps handoff
parent: Deploying and operating
nav_order: 1
---

# Guide Engine — DevOps handoff

**Date:** 2026-10-26 · **From:** Guide Engine integration (WISE) · **For:** DevOps

Guide Engine puts in-app guides (tooltips, tours, a help center) into the WISE staff console and the
OPAC. The proof of concept is done and approved for production, and this is the first time it is
deployed. This page lists what DevOps needs to run it: what to deploy, the servers, the decisions we
need from you, the settings, the go-live steps and how to check it works.

Background reading, all optional:

- [Deploying and operating](operations.md): the `deploy/` stack, first install, everyday commands,
  backups, monitoring and troubleshooting
- [How Guide Engine is built](architecture.md)
- [WISE integration](wise/index.md): the [integration and production TODO](wise/integration.md),
  the [signed identity spec for the WISE API](wise/signed-identity.md) and the
  [project handbook](wise/handbook.md) (projects, hosts, configuration files)

---

## 1. What runs

One **production** Guide Engine service, shared by the console and the OPAC, serves every WISE
environment. Dev, Test, Accept and Prod are release stages *inside* each Studio application: each
stage lists its own WISE websites, authors publish to the first stage and promote guides towards
production (with revert), and analytics are kept apart per stage and can be switched off per stage.
So the WISE environments do not each need their own Guide Engine. A separate **staging** Guide
Engine is still worth having, to try Guide Engine upgrades and restores before production.

| Component | Image | Notes |
|---|---|---|
| Backend (API + agent script) | `ghcr.io/mohanvegi4/guide/backend:<sha>` | Node 22, port 3000, stateless. Runs database migrations on start (locked, safe with several replicas). Liveness `/health`, readiness `/ready`. |
| Studio (authoring website) | `ghcr.io/mohanvegi4/guide/studio:<sha>` | nginx, port 80. Proxies `/api/*` to the backend. |
| Keycloak (Studio sign-in) | `quay.io/keycloak/keycloak:26.0` | Production mode, port 8080 (health on 9000), its own database. Only Studio authors sign in here; WISE staff and patrons never do. Not needed if you use your existing Keycloak (section 2). |
| PostgreSQL | `postgres:16` | Two databases, `guide_engine` and `keycloak`, each with its own role. |
| Caddy (optional) | `caddy:2-alpine` | TLS and routing in our compose stack. Not needed behind your load balancer (section 2). |
| Prometheus + Alertmanager (optional) | `prom/prometheus:v3`, `prom/alertmanager:v0.34.1` | Or point your existing monitoring at the backend's `/metrics`. |

A ready-made single-host stack is in this repository under `deploy/` (compose file, Caddyfile,
backup and restore scripts, alert rules). Use it as is, or as the reference for your platform.

**The database schema.** The backend creates and upgrades the `guide_engine` schema itself; there
is no separate schema tool or SQL to run by hand. The files are in `apps/backend/migrations/`
(inside the backend image; [what each one does](reference.md#migrations)).

- On start (or `node apps/backend/dist/migrate.js` as a release step, with
  `RUN_MIGRATIONS=false` on the containers), the backend applies the files its
  `schema_migrations` table hasn't recorded, in order, each in its own transaction, under an
  advisory lock, so several replicas can start together.
- **Start from an empty `guide_engine` database.** A database created by an image older than the
  release in section 8 (a trial deployment, say) recorded the pre-squash file names and can't be
  upgraded: drop and recreate it. Production has never run them, so this only concerns trials.
- Later schema changes arrive as new numbered files in a new image and apply on its
  first start. Take a backup before every deploy. The backend refuses to start in production while
  a file is unapplied, and names it.
- The `guide_engine` role must own the schema it creates, and must not be a superuser or have
  `BYPASSRLS` (section 4).

**Who calls what**

| Caller | Calls | Must be reachable from |
|---|---|---|
| Browsers of WISE staff and **patrons** | `API_HOST` (agent script and agent API) | The internet, wherever the OPAC is used |
| Studio authors | `STUDIO_HOST`, and `AUTH_HOST` or your Keycloak | Your staff network or VPN is enough |
| Backend | Keycloak (token signing keys), Postgres, optional SMTP and Sentry | Internal |
| Keycloak admins (our own Keycloak only) | `AUTH_HOST/admin` | Only the networks in `ADMIN_ALLOW_CIDRS` |

---

## 2. Servers

These are **starting sizes** for the first deployment. No load test has been done yet: they come
from each component's own needs and from how the backend works (stateless, a few small Postgres
queries per page view). Load test on staging and resize before production traffic grows.

**Production**

| Server | Runs | vCPU | Memory | Disk | Reachable from | How many |
|---|---|---|---|---|---|---|
| Load balancer / ingress | TLS for the hostnames and routing (your F5 or other load balancer, or Caddy in our stack) | shared | shared | — | Internet: 443, and 80 for redirects | Your existing one, or Caddy on the app servers |
| App server | Backend and Studio containers | 2 | 4 GB | 30 GB | Load balancer only | 2: one works, two allow deploys without downtime |
| Keycloak server | Keycloak 26 | 2 | 2 GB | 20 GB | Load balancer only | 1 (can share the app servers to start); none with your existing Keycloak |
| Database server | PostgreSQL 16 with both databases | 2 | 8 GB | 100 GB SSD | App and Keycloak servers only | 1; managed Postgres with point-in-time recovery preferred |
| Backup storage | Nightly dumps of both databases, kept 14 days | — | — | 20 GB to start | Database or backup host only | 1 bucket or share, off the database server |
| Monitoring | Prometheus and Alertmanager | 1 | 2 GB | 20 GB | Internal only | Your existing stack, or 1 |

**Staging**

| Server | Runs | vCPU | Memory | Disk |
|---|---|---|---|---|
| One VM | The whole `deploy/` stack: Caddy, backend, Studio, Keycloak, Postgres, backups | 4 | 8 GB | 80 GB |

Production can also start on a single VM running the `deploy/` stack (4 vCPU, 16 GB, 150 GB SSD),
with no redundancy: one machine down means no guides and no Studio until it is back. WISE pages keep
working either way, because the agent fails silent.

**What drives the database disk.** The `guide_event` table: one row per guide shown, step viewed,
completed or dismissed, kept for `EVENT_RETENTION_DAYS` (400 by default). As a rough estimate, allow
1 KB per event with its indexes; 100,000 events a day kept 400 days is about 40 GB. Everything else
(guides, users, Keycloak) stays under a few hundred MB.

**Ports between servers**

| From | To | Port |
|---|---|---|
| Load balancer | Backend | 3000 |
| Load balancer | Studio | 80 |
| Load balancer | Keycloak (our own only) | 8080 |
| Backend | PostgreSQL | 5432 |
| Keycloak (our own only) | PostgreSQL | 5432 |
| Backend | Keycloak (token signing keys) | 8080, or HTTPS to your Keycloak |
| Studio (nginx) | Backend | 3000 |
| Prometheus | Backend `/metrics` | 3000 |
| Health checks | Backend `/ready`, Studio `/healthz`, Keycloak `/health/ready` | 3000, 80, 9000 |

**DNS:** one record per hostname per environment (see *Hostnames* below). With your existing
Keycloak that is two names, so four records for staging and production.

**Behind your load balancer (F5 or other).** Caddy is in `deploy/` only so the stack can run on its
own. Behind your load balancer, leave it out: the certificates live only on the load balancer, which
forwards plain HTTP to the Studio (port 80) and the backend (port 3000), and to Keycloak (port 8080)
if you run ours. The load balancer then has to do what Caddy does:

| What | Why |
|---|---|
| Send `X-Forwarded-Proto: https` | The backend and Keycloak trust the forwarded headers (`TRUST_PROXY=true`, `KC_PROXY_HEADERS=xforwarded`) |
| **Replace**, never append to, any `X-Forwarded-For` the client sent | The backend rate-limits on the leftmost address in it, so a client-supplied value would let anyone pick their own address |
| Add `Strict-Transport-Security: max-age=31536000; includeSubDomains` | None of the services behind it sends HSTS |
| With our own Keycloak only: answer 403 for `/admin*` on the auth hostname, except from your admin networks | The Keycloak admin console is protected by its password alone |

Keep the app ports reachable from the load balancer only, because the services believe the
forwarded headers. With the `deploy/` stack, start every service except `caddy`
(`docker compose up -d --wait postgres backup keycloak backend studio`) and publish `studio` port 80
and `backend` port 3000 in a `docker-compose.override.yml`.

**Hostnames.**

| Layout | Hostnames | Load balancer routing |
|---|---|---|
| As built | Studio, API, auth | Studio → 80, API → 3000, auth → Keycloak 8080 |
| **With your existing Keycloak (our choice)** | `guide-studio`, `guide-api` | `guide-studio` → 80, `guide-api` → 3000 |

**Only `guide-api` is reachable from the internet.** Patrons' browsers load the agent from it
wherever the OPAC is used. `guide-studio` is for authors and can stay on the staff network or VPN.
On `guide-api`, forward only the agent's paths, `/embed-agent/*` and `/v1/embed-agent/*`, and
answer 404 for the rest. The backend also serves the Studio API (`/v1/*`, `/auth/*`), `/health`,
`/ready` and `/metrics`, but the Studio reaches those through its own nginx (`/api/*`), and the
health checks go to port 3000 directly.

**Using your existing Keycloak.** The backend speaks plain OpenID Connect, and our realm defines no
roles (those live in Guide Engine's database). Import the realm `deploy/render-realm.sh` produces,
or add just the client to an existing realm so authors sign in with accounts they already have. It
needs:

- a public client `guide-studio`: standard flow only, PKCE `S256`, refresh tokens on; redirect and
  post-logout redirect URI `https://STUDIO_HOST/*`, web origin `https://STUDIO_HOST`
- an audience mapper that adds `guide-engine-api` to the access token
- `email` and `email_verified` in the token: accepting a Studio invitation needs a verified email

Anyone who can sign in to that realm reaches the Studio, but sees nothing until an owner invites
them. The backend needs outbound HTTPS to your Keycloak for its signing keys. Our Keycloak server,
its database, `AUTH_HOST`, `KEYCLOAK_ADMIN_*` and `ADMIN_ALLOW_CIDRS` are then not needed.

---

## 3. Decisions we need from DevOps

| # | Decision | Options | Our suggestion |
|---|---|---|---|
| 1 | Where it runs | Our `deploy/` compose stack on VMs, or your platform (Kubernetes, ECS…) | Your standard platform; `deploy/` shows every piece it needs |
| 2 | Environments | Staging and production at least | Staging first, same setup as production. Staging is for Guide Engine's own changes; production serves every WISE environment |
| 3 | Hostnames per environment | Three (Studio, API, auth), or two with your existing Keycloak (section 2) | Two: `guide-studio.…` (internal) and `guide-api.…` (internet) under an OCLC domain |
| 4 | TLS | Caddy with Let's Encrypt, or your load balancer (F5) with your certificates | Your F5, set up as in section 2 |
| 5 | PostgreSQL | Container with nightly dumps, or managed Postgres | Managed, with point-in-time recovery |
| 6 | Image registry | Pull from GHCR, or mirror into your internal registry | Mirror into your internal registry (Nexus); the GHCR images sit under a personal GitHub account today |
| 7 | Source location | GitHub `mohanvegi4/guide` today | Move to an OCLC organization or Bitbucket before go-live, with CI rebuilt there |
| 8 | Secrets | Where the settings in section 4 live | Your secret store; never only on a host |
| 9 | Monitoring and paging | Bundled Prometheus/Alertmanager, or your stack | Your stack, importing the rules in `deploy/monitoring/alerts.yml` |
| 10 | Logs | JSON lines on stdout | Ship to your log platform |
| 11 | Email | SMTP relay for Studio invitations | Optional; without it, invitations are links to copy |
| 12 | Error tracking | Sentry DSN | Optional |
| 13 | CDN for the agent script | None, or a CDN in front of `API_HOST/embed-agent/v1/*` | Not needed at first |
| 14 | Sizing | Section 2 | Confirm after a staging load test |
| 15 | Keycloak | Our own Keycloak server, or a realm or client in your existing Keycloak | Your existing Keycloak (section 2) |

---

## 4. Settings

Every setting is listed with its comment in `deploy/.env.example`. For your platform, these are the
values to provide per environment.

**Required**

| Setting | Value |
|---|---|
| `STUDIO_HOST`, `API_HOST`, `AUTH_HOST` | The hostnames (decision 3); `AUTH_HOST` only with our own Keycloak |
| `DATABASE_URL` | `postgres://guide_engine:…@…/guide_engine`. The role **must not** be a superuser or have `BYPASSRLS`: the backend refuses to start otherwise, because row-level security keeps customers apart |
| Keycloak database | Its own database and role (`KC_DB_URL`, `KC_DB_USERNAME`, `KC_DB_PASSWORD`). Only with our own Keycloak |
| `KEYCLOAK_ADMIN_USER`, `KEYCLOAK_ADMIN_PASSWORD` | Bootstrap admin for the Keycloak console. Only with our own Keycloak |
| `ADMIN_ALLOW_CIDRS` | Office or VPN ranges allowed to open the Keycloak admin console. Empty means nobody. Only with Caddy and our own Keycloak; behind your load balancer, the load balancer enforces this (section 2) |
| `PREVIEW_TOKEN_SECRET` | `openssl rand -hex 32` |
| `SECRETS_KEY` | `openssl rand -hex 32`. Encrypts apps' signing secrets. **Back it up with the database**: losing it means every app must generate a new signing secret |
| `NODE_ENV=production`, `TRUST_PROXY=true`, `RATE_LIMIT_STORE=postgres` | Fixed values; `deploy/docker-compose.yml` sets them |
| `PUBLIC_API_URL` | `https://API_HOST` |
| `OIDC_ISSUER`, `OIDC_AUDIENCE`, `OIDC_JWKS_URI`, `OIDC_STUDIO_CLIENT_ID` | Keycloak realm `guide-engine`, audience `guide-engine-api`, client `guide-studio` (see `deploy/docker-compose.yml`). With your Keycloak: `OIDC_ISSUER=https://<your-keycloak>/realms/<realm>`, and `OIDC_JWKS_URI` left empty (the backend reads it from the issuer) |
| Studio image: `BACKEND_URL`, `OIDC_ORIGIN` | Where nginx proxies `/api`, and `https://AUTH_HOST` or your Keycloak's origin (needed for the security policy, or sign-in fails) |

**Optional**

| Setting | Effect |
|---|---|
| `METRICS_TOKEN` | Bearer token for `/metrics`; without it the endpoint answers 404 |
| `ALERT_WEBHOOK_URL` | Where the bundled Alertmanager posts |
| `SMTP_URL`, `MAIL_FROM` | Invitation emails |
| `SENTRY_DSN` | Server errors to Sentry |
| `BACKEND_REPLICAS` | More backend instances; nothing else changes |
| `EVENT_RETENTION_DAYS` | Default 400; must match what the privacy notice says |
| `BACKUP_AT`, `BACKUP_KEEP_DAYS`, `BACKUP_COPY_CMD` | Only with the bundled backup service |

---

## 5. Go-live steps (per environment)

1. **Servers and DNS.** Provision the servers in section 2 and the DNS names (decision 3).
2. **Images.** Deploy the release images named in section 8. Mirror them into
   your registry if you chose that.
3. **Databases.** Create the two databases and roles (`deploy/init.sh` shows the exact SQL).
4. **Keycloak realm.** Run `deploy/render-realm.sh` with the environment's settings: it produces the
   production realm (no test users, brute-force protection on, redirect URIs set to the Studio
   host). Our Keycloak imports it on first start only. With your existing Keycloak, import it there
   or set up the client as in section 2.
5. **Start** PostgreSQL, Keycloak (if ours), backend, Studio and the load balancer. The backend
   creates the schema in the empty `guide_engine` database on its first start (`001_schema.sql`,
   then the later numbered files; see section 1). Check with `SELECT filename FROM schema_migrations;` (one row per
   file in `apps/backend/migrations/`).
6. **First user.** In the Keycloak admin console, realm `guide-engine`: add a user, tick *Email
   verified*, set a password. Also create a permanent admin in the `master` realm and turn on its
   brute-force detection. With your existing Keycloak and an existing realm, use an account that
   is already there.
7. **First platform admin.** After that user has signed in to the Studio once:
   `UPDATE studio_user SET platform_admin = TRUE WHERE email = '…';`
8. **Backups.** Nightly dumps of both databases (or managed backups), copied off the database
   server. Rehearse one restore (`deploy/restore.sh`) on staging.
9. **Monitoring.** Scrape `/metrics` with `METRICS_TOKEN`, load the alert rules, send alerts to your
   on-call channel.
10. **Hand back to us** the URLs and a Studio login. We then create the WISE applications in
    the Studio and give the frontend team the production keys (section 7).

---

## 6. How to check it works

```bash
curl -s http://<backend>:3000/health           # {"ok":true}
curl -s http://<backend>:3000/ready            # {"ok":true} when the database is reachable
curl -s https://API_HOST/embed-agent/v1/version     # {"version":"…","hash":"…"} = the deployed agent
```

| Check | Expected |
|---|---|
| Studio at `https://STUDIO_HOST` | "Sign in with SSO" goes to Keycloak and back |
| `https://AUTH_HOST/admin` from outside the admin networks (our own Keycloak only) | 403 |
| `/metrics` without the token | 401 (404 when no token is configured) |
| `https://API_HOST/v1/me` or `https://API_HOST/ready` from the internet | 404 from the load balancer: only the agent paths are public |
| Response headers on the Studio and the API | HSTS; on the Studio also `X-Frame-Options: DENY` and a Content-Security-Policy |
| Smoke test (`e2e/` in this repository) | Signs in, creates an organization and a guide, sees it on a test page, deletes the organization. Needs a Keycloak test user. |
| Restore rehearsal | `/ready` answers after `restore.sh` on staging |
| Alert test | Stopping the backend pages on-call within about 2 minutes (`BackendDown`) |

---

## 7. What other teams do (not DevOps, but go-live depends on it)

| Who | What |
|---|---|
| Guide Engine integration | Create the "WISE Staff console" and "WISE OPAC" applications in the production Studio, each with environments Dev, Test, Accept and Production holding that stage's WISE site origins, and re-create the guides with their permission tags (the [guide catalogue](wise/integration.md#13-studio-content-and-the-guide-catalogue)). |
| WISE frontend | Merge the two `poc/guide-engine` branches through the normal review. Every WISE environment points at the production Guide Engine API with the same app key per product (in the `environment.*` files; `environment.prod.ts` is `null` today, so guides are off). The page's origin tells Guide Engine which stage it is. |
| WISE API team | Build the two signed-identity endpoints ([Signed identity for the WISE API](wise/signed-identity.md), on top of the generic [Signed identity](integration/signed-identity.md) contract). They need each app's signing secret from the Studio, stored in the WISE backend configuration: one secret per product, the same in every WISE environment, for DevOps to manage. |
| Product, legal | Privacy notice wording for patrons and the event retention period. |

---

## 8. Status and known limits

- **Release to deploy.** Commit `b3d0b5b` on `main`. CI published its images as
  `ghcr.io/mohanvegi4/guide/backend:b3d0b5b3aef1e36d9bb7dc139faf226710ff5747` and
  `ghcr.io/mohanvegi4/guide/studio:b3d0b5b3aef1e36d9bb7dc139faf226710ff5747`. Deploy by that tag,
  not `latest`, so every environment runs the same build.
- **Graceful shutdown.** The backend does not drain requests on `SIGTERM`. Take an instance out of
  the load balancer (readiness) before stopping it during a rolling deploy.
- **Rate limiting** is counted in PostgreSQL: one small write per agent request.
- **Retention** runs inside the backend once a day; the events table is not partitioned.
- **Key rotation** in the Studio breaks the installed snippets until they are updated. Only do it
  on purpose. A rollback, by contrast, never needs a snippet change.
- **Not done yet:** a load test (section 2).
