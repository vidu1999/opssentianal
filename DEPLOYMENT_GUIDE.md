# OpsSentinel — Deployment Guide

Two supported deployment modes: **Docker Compose (production-like)** and **native/bare-process (lightweight, no Docker)**.

---

## 1. Docker Compose Profiles (16 GB RAM budget)

`docker-compose.yml` splits services into profiles so a 16 GB laptop can run everything:

| Profile | Containers | RAM ceilings |
| :--- | :--- | :--- |
| *(core, always)* | `postgres`, `redis`, `api`, `web`, `ai-engine` | PG 384m · Redis 128m · API 1g · Web 512m · AI 1g |
| `demo` | `demo-store`, `demo-payment`, `demo-delivery` | 128m each |
| `observability` | `otel-collector`, `prometheus`, `loki`, `tempo`, `grafana` | OC 256m · Prom 512m · Loki 384m · Tempo 384m · Grafana 256m |
| `ollama` | `ollama` (optional if installed natively) | 2g |

```bash
# Full stack (recommended for demos)
docker compose --profile demo --profile observability up -d

# Core only
docker compose up -d

# Everything including containerized Ollama
docker compose --profile demo --profile observability --profile ollama up -d

# Stop
docker compose --profile demo --profile observability down
```

### Endpoints after `up`

| URL | Service |
| :--- | :--- |
| `http://localhost:3000` | Dashboard (proxies `/api/v1/*` → `api:4000`) |
| `http://localhost:4000` | Core API directly |
| `http://localhost:8000` | AI engine (`/health`, `/investigate`) |
| `http://localhost:3001` | Grafana (provisioned datasources + `OpsSentinel — Service Reliability Overview` dashboard) |
| `http://localhost:9090` | Prometheus (+ `infrastructure/prometheus/alert_rules.yml`) |
| `http://localhost:4101-4103` | Demo microservices |

Grafana login: `${GRAFANA_USER:-admin}` / `${GRAFANA_PASSWORD:-opssentinel_local}` — **override in production**.

## 2. Environment Variables

Defined in `.env.example`; Compose passes them through:

| Variable | Default | Notes |
| :--- | :--- | :--- |
| `DATABASE_URL` | `file:./data/opssentinel.db` | Compose sets `postgresql://opssentinel:…@postgres:5432/opssentinel` |
| `JWT_ACCESS_SECRET` / `JWT_REFRESH_SECRET` | local dev values | **≥32 chars; generate per environment** (`openssl rand -hex 32`) |
| `INTERNAL_API_URL` | `http://127.0.0.1:4000` | Web→API; Compose uses `http://api:4000` |
| `AI_ENGINE_URL` | `http://127.0.0.1:8000` | API→FastAPI bridge |
| `DEMO_CLUSTER_URL` | `http://127.0.0.1:4101` | Remediation sync + chaos control |
| `PROMETHEUS_URL` / `LOKI_URL` / `TEMPO_URL` | unset | Optional federation (ADR-002) — unset = local TSDB only |
| `SKIP_SEED` | `false` | `true` disables demo seed (production!) |
| `GRAFANA_USER` / `GRAFANA_PASSWORD` | admin / opssentinel_local | Override |
| `POSTGRES_PASSWORD` | opssentinel_local_dev | Override |

Secrets policy: no secret is committed; `.env` is git-ignored; Compose `${VAR:-default}` fallbacks are **local-only**.

## 3. Native (No-Docker) Deployment

Used by this sandbox/preview environment — all four processes run as bare binaries:

```bash
npm install && npm run build

# AI engine
cd apps/ai-engine && python3 -m venv .venv && .venv/bin/pip install -r requirements.txt
.venv/bin/uvicorn app.main:app --host 0.0.0.0 --port 8000 &

# API (SQLite WAL mode; DDL + seed applied automatically)
cd apps/api && node dist/main.js &

# Demo cluster (optional)
npx tsx scripts/run-demo-cluster.ts &

# Web
npm run start --workspace=@opssentianal/web -- -H 0.0.0.0 -p 3000 &
```

Bind `0.0.0.0` (not `127.0.0.1`) for browser-facing services behind the preview proxy.

## 4. CI/CD (GitHub Actions)

`.github/workflows/ci.yml` runs on `main`/`develop` pushes and PRs to `main`:

1. **node-quality-and-tests** — Node 22 → `npm install` → `build:packages` + `build:api` → `test:api` (9 tests) → `build:web`.
2. **python-ai-engine-tests** — Python 3.11 → `pip install -r apps/ai-engine/requirements.txt` → `pytest apps/ai-engine/tests -v` (5 tests).

E2E/load suites require running services and are executed pre-release (see [TESTING_GUIDE.md](TESTING_GUIDE.md)).

## 5. Production Hardening Checklist

- [ ] Generate unique `JWT_ACCESS_SECRET` / `JWT_REFRESH_SECRET` (≥32 chars, hex)
- [ ] Set strong `POSTGRES_PASSWORD`; disable demo seed (`SKIP_SEED=true`) and purge demo orgs
- [ ] Remove or firewall demo services (`4101-4103`) and `/api/v1/demo/*` routes
- [ ] Terminate TLS at a reverse proxy; set `Secure` cookies; restrict CORS origins
- [ ] Override Grafana admin password; disable anonymous access
- [ ] Point `PROMETHEUS_URL`/`LOKI_URL`/`TEMPO_URL` at managed stacks or keep local TSDB with disk volumes
- [ ] Ship logs to a central sink; alert on `opssentinel_api_up == 0`
- [ ] Backup Postgres volumes (`postgres_data`) + audit-log retention per compliance
- [ ] Run `GET /api/v1/audit-logs/verify` on a schedule; alert on `valid: false`
- [ ] Pin image digests; enable `restart: unless-stopped` (already set)
- [ ] Review `mem_limit` values against actual host capacity

## 6. Resource Expectations

| Tier | Idle | Under load (benchmark) |
| :--- | :--- | :--- |
| Core API (SQLite WAL) | ~80 MB RSS | 500 metrics / 86 ms ingest; query P95 ≈ 51 ms |
| Web (Next SSR) | ~120 MB | static export of 24 routes |
| AI engine | ~90 MB (fallback) | +Ollama 7B ≈ 4-6 GB when enabled |
| Full Compose (core+demo+obs) | — | fits 16 GB with all `mem_limit`s |

## 7. Upgrades & Migrations

```bash
git pull
npm install
npm run build
# PostgreSQL:
cd apps/api && npx prisma migrate deploy && cd ../..
# restart processes / docker compose up -d --build
npm run test && npm run test:e2e   # post-deploy smoke
```

Rollback: `git checkout <tag>`, rebuild; DB migrations are additive (`IF NOT EXISTS`) — destructive changes require a reviewed down-migration.

## 8. Health & Monitoring of OpsSentinel Itself

| Signal | Source |
| :--- | :--- |
| API liveness | `GET /api/v1/health` |
| API scrape | `GET /metrics` → `opssentinel_api_up` |
| Web | HTTP 200 on `/login` |
| AI engine | `GET http://:8000/health` |
| Audit integrity | `GET /api/v1/audit-logs/verify` |
| Compose | `docker compose ps` (all `healthy`) |
