# OpsSentinel — Engineering Progress Log

## 2026-12-05 — Phase 0: Environment Discovery
- Inspected host environment: Debian GNU/Linux 12 (bookworm) x86_64, 3.8 GiB RAM, 20 GB free disk.
- Verified installed runtimes:
  - Node.js `v22.22.3` (with built-in `node:sqlite` `DatabaseSync`), `npm 10.9.8`, `yarn`.
  - Python `3.11.2`, `pip 23.0.1`, `venv`, `sqlite3 3.40.1`.
  - `git` and `gh` authenticated and operational.
- Identified sandbox constraints: Docker daemon, standalone PostgreSQL, Redis, and Ollama daemons are external/host-level; outbound network allowlisted to `registry.npmjs.org`, `pypi.org`, `files.pythonhosted.org`, and `github.com`.
- Formulated Dual-Mode Architecture (ADR-001 through ADR-005) ensuring full Docker Compose stack support on 16 GB Windows/Linux machines **and** 100% live execution inside zero-daemon environments.

## 2026-12-05 — Phase 1: Project Planning
- Defined monorepo workspace layout (`apps/web`, `apps/api`, `apps/ai-engine`, `services/demo-*`, `packages/*`, `infrastructure/*`, `docs/*`, `tests/*`).
- Designed 23-table multi-tenant relational schema + bounded telemetry store.
- Authored `PROJECT_STATUS.md`, `TASKS.md` (TASK-001…024), `DECISIONS.md`, `BUGS.md`, `PROGRESS_LOG.md`.

## 2026-12-05 — Phase 2: Monorepo Foundation
- Created npm workspaces: `packages/shared-types` (domain types + RBAC matrix + remediation allowlist), `packages/api-contracts` (Zod schemas), `packages/config` (env loader, traceparent, `OpsSentinelSDK`).
- Root `package.json` scripts (`build*`, `typecheck`, `test*`, `dev:*`), strict `tsconfig.base.json`, `.env.example` (placeholders only), `.gitignore` (excludes `data/`, `.env`).
- Built `docker-compose.yml` with `demo`/`observability`/`ollama` profiles and per-container `mem_limit`; wrote Dockerfiles (api/web/ai-engine/demo), OTel Collector, Prometheus + `alert_rules.yml`, Loki, Tempo, Grafana datasource provisioning; GitHub Actions CI (Node 22 + Python 3.11 jobs).
- Verified: `npm run build:packages` clean.

## 2026-12-05 — Phase 3: Auth, RBAC & Application Registry
- Implemented NestJS modules: `common` (guard, Zod pipe, crypto), `database` (dual-mode `pg`/`node:sqlite` service + auto-DDL + seed), `audit` (SHA-256 hash chain), `realtime` (SSE), `auth` (scrypt, rotating refresh families), `organisations` (members/invites/settings), `applications` (registry, envs, deployments, ingestion keys).
- Prisma schema (23 models) + PostgreSQL DDL migration + runtime telemetry tables.
- Seeded demo org `acme-commerce`, 3 accounts (`OpsSentinel#2026`), 3 services with local `ops_live_*` keys, 5 alert rules, `INC-100`/`INC-101` with completed AI run + pending remediation.
- Fixed `BUG-001` (audit `sequence_num` ordering) and passed **9/9** Jest+Supertest suites.

## 2026-12-05 — Phase 4: Observability Pipeline & Demo Cluster
- Telemetry module: key-gated ingest (metrics/logs/traces/infrastructure, ≤500/batch), prompt-injection scanning, Prometheus `/metrics`, query APIs (catalog, series, log search, error groups, trace search/waterfall, dependency map, infrastructure overview).
- Alerts module: rules, fingerprint dedup, cooldown, ack/resolve, auto-incident; incidents module: lifecycle, timeline, assignments, notes, MTTA/MTTR; analytics module: dashboard KPIs + operational series.
- Built `demo-store`/`demo-payment`/`demo-delivery` with `OpsSentinelSDK` + W3C `traceparent`; `scripts/run-demo-cluster.ts` traffic loop; 7 chaos scenarios wired through `POST /api/v1/demo/trigger`.

## 2026-12-05 — Phase 5: Enterprise Next.js Dashboard
- Next.js 14 app with dark-first design system (`globals.css`, `ui/primitives.tsx`), app shell (nav, org switcher, SSE indicator, chaos-control bar), `apiFetch` with automatic 401 refresh.
- Implemented all 24 routes (auth, dashboard, analytics, applications, infrastructure, metrics, logs, traces, dependencies, alerts, incidents + AI report, ai-investigations, remediation, team, audit, settings, profile).
- API rewrites for `/api/v1/*` + `/prometheus-metrics` (ADR-004). `tsc --noEmit` + `next build` clean (24 routes, zero warnings).

## 2026-12-05 — Phase 7: AI Investigation Engine
- Python FastAPI service on `:8000` with 7 bounded agents (`MAX_AGENT_STEPS = 7`), async `OllamaClient` (JSON mode, 8 s timeout, model fallback), deterministic evidence analyzer + grounded-citation filter, injection sanitizer.
- Endpoints `/health`, `/api/v1/models/status`, `/api/v1/investigate`; venv + `pytest` **5/5 passed** (works with Ollama offline).

## 2026-12-05 — Phase 8: Human-Approved Remediation
- Remediation module: 5-action allowlist, SIMULATION/CONTROLLED_DEMO modes, approval gate (`remediation:approve`), precondition checks, demo-cluster sync, post-action health check, incident auto-resolve, rollback, full audit coverage.

## 2026-12-05 — Phase 9: Quality Assurance & Live Verification
- Started 4 live processes (AI engine :8000, API :4000, demo cluster :4101-4103, web :3000) — zero preview warnings.
- Wrote `tests/e2e-workflow.test.ts` (10 security/workflow checks) and `tests/load-benchmark.ts` (concurrent ingest + query latency).
- Fixed during verification:
  - E2E metrics assertion aligned to real exposition (`opssentinel_api_up`, `opssentinel_http_latency_p95_ms`).
  - `BUG-002`: guard now honors both `x-org-id` **and** `X-Organisation-Id` (ADR-006) — spoofing 403 for both spellings.
  - E2E remediation assertions aligned to response shape (`postHealthCheck.healthy`, `preconditionCheck.passed`).
  - E2E chaos trigger aligned to contract (`scenarioId` enum, `db_connection_exhaustion`/`normal`).
  - `BUG-003`: benchmark `metricType` casing fixed to lowercase enum.
- Final results: `npm run typecheck` clean · `test:api` **9/9** · `test:ai` **5/5** · `test:e2e` **10/10** · `test:load` **passed** (500 pts in 86 ms ≈ 5.8k samples/s; 18 queries P50 24 ms / P95 51 ms).

## 2026-12-05 — Phase 10: Documentation & Deployment Readiness
- Added Grafana dashboard provisioning: `infrastructure/grafana/provisioning/dashboards/dashboards.yml` + `infrastructure/grafana/dashboards/opssentinel-overview.json` (11 panels) and Compose mount.
- Authored all 14 required docs: `README`, `ARCHITECTURE` (Mermaid architecture + dependency + request/AI/telemetry sequence diagrams), `DATABASE_SCHEMA` (Mermaid ER, 28 tables), `API_DOCUMENTATION`, `SECURITY`, `THREAT_MODEL` (STRIDE), `DEVELOPMENT_GUIDE`, `DEPLOYMENT_GUIDE`, `TESTING_GUIDE`, `AI_AGENT_DESIGN` (Mermaid sequences), `OBSERVABILITY_GUIDE`, `TROUBLESHOOTING`, `CONTRIBUTING`, `CHANGELOG`.
- Updated tracking docs: `PROJECT_STATUS.md` (all phases `COMPLETED`), `TASKS.md` (TASK-001…024 all done), `DECISIONS.md` (+ADR-006), `BUGS.md` (BUG-001…003 resolved), `PROGRESS_LOG.md`.
- CI workflow in place (`.github/workflows/ci.yml`); all four live processes healthy for preview delivery.
