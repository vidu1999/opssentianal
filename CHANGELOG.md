# Changelog

All notable changes to OpsSentinel are documented here.
Format: [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) · Semantic Versioning.

---

## [Unreleased]

## [1.0.0] — 2026-12-05

First complete release of the OpsSentinel enterprise SRE & AI incident-response platform: full monorepo, three application tiers, synthetic demo cluster, dual-mode observability stack, 14-documentation suite, and five green verification suites.

### Added

#### Foundation (Phases 0–2)
- npm workspaces monorepo: `packages/shared-types`, `packages/api-contracts`, `packages/config`, `apps/api`, `apps/web`, `apps/ai-engine`, `services/demo-*`.
- `tsconfig.base.json` strict TypeScript, `.env.example` (secrets placeholders only), `.gitignore` (excludes `data/`, `.env`, build output).
- Architectural decision records `DECISIONS.md` (ADR-001 … ADR-005): dual-mode persistence, dual-mode telemetry, separate AI service, relative API proxy, cryptographic controls.
- Resource-conscious `docker-compose.yml` with `demo` / `observability` / `ollama` profiles and per-container `mem_limit` (16 GB host budget).

#### Core API — NestJS 11 (Phase 3–4, 6, 8)
- Auth: register/login/logout, scrypt password hashing (N=16384), rotating refresh tokens with token-family replay detection, password reset, session management, profile endpoints.
- Multi-tenancy: organisations, invitations, memberships; `AuthAndTenantGuard` with membership-verified `x-org-id` override (403 on cross-tenant spoofing) and 5-role RBAC (`PLATFORM_ADMIN`, `ORG_OWNER`, `ORG_ADMIN`, `ENGINEER`, `VIEWER`) over 22 permission codes.
- Application registry: apps, environments, deployments, one-time SHA-256 ingestion credentials (`ops_live_*`), revocation.
- Telemetry: OTLP-shaped ingest for metrics/logs/traces/infrastructure (≤500/batch, key-gated), prompt-injection scanning on logs, Prometheus `/metrics` exposition, query APIs (catalog, series, log search, error groups, trace search/waterfall, dependency map, infrastructure overview).
- Alerts: threshold rules with window/cooldown, fingerprint deduplication, occurrence counting, ack/resolve with MTTA, auto-incident creation, manual `evaluate` endpoint.
- Incidents: lifecycle (`OPEN → INVESTIGATING → MITIGATED → RESOLVED`), timeline events, assignments, notes, correlated alerts/logs/traces, MTTA/MTTR.
- AI bridge: `POST /incidents/:id/investigate` + report/list endpoints persisting `investigation_runs`, `investigation_evidence`, `ai_recommendations`.
- Remediation: allowlist (5 actions), `SIMULATION`/`CONTROLLED_DEMO` modes, human approval gate, precondition checks, execution, post-action health check, rollback, incident auto-resolve.
- Audit: SHA-256 hash-chained `audit_logs` with per-tenant monotonic `sequence_num` + `/audit-logs/verify`.
- Analytics: `dashboard/overview` KPIs and `analytics/operational` time-bucketed SLO/latency/trend series.
- SSE realtime: org-scoped `/api/v1/events/stream`.
- Demo chaos control: 7 scenarios (`normal`, `latency_spike`, `http_500_storm`, `db_connection_exhaustion`, `memory_pressure`, `service_unavailability`, `dependency_failure`).
- 23-table Prisma schema + PostgreSQL DDL migration; runtime telemetry tables via `DatabaseService` (dual-mode `pg` / `node:sqlite` WAL, ADR-001).
- Auto-seed: demo organisation, 3 accounts, 3 services + local ingestion keys, 5 alert rules, `INC-100`/`INC-101` with completed AI run and pending remediation.

#### AI Investigation Engine — Python FastAPI (Phase 7)
- 7 bounded specialist agents (Triage, Metrics, Logs, Traces, RCA, Remediation Advisor, Report) with `MAX_AGENT_STEPS = 7`.
- Async `OllamaClient` (primary `qwen2.5-coder:7b`, fallback `llama3.2:3b`, 8 s timeout, JSON mode) with graceful `deterministic_fallback`.
- Security module: injection pattern scanner, untrusted-text sanitizer, action-allowlist validator, grounded-citation filter (anti-hallucination).
- Endpoints: `/health`, `/api/v1/models/status`, `/api/v1/investigate`.

#### Web Dashboard — Next.js 14 (Phase 5)
- 24 routes: login/register/forgot-password/onboarding, dashboard, analytics, applications (+detail), infrastructure, metrics, logs, traces, dependencies, alerts, incidents (+detail, +AI report), ai-investigations, remediation, team, audit-logs, settings, profile.
- Dark-first design system (`globals.css`, `ui/primitives.tsx`), app shell with org switcher, SSE connection indicator, live chaos-control bar.
- React Query data layer, `apiFetch` with automatic 401 refresh, relative `/api/v1/*` proxy (ADR-004).

#### Synthetic Demo Cluster (Phase 4)
- `demo-store` (:4101), `demo-payment` (:4102), `demo-delivery` (:4103) with `OpsSentinelSDK` + W3C `traceparent` propagation across all 7 chaos scenarios; `scripts/run-demo-cluster.ts` traffic loop.

#### Observability Infrastructure (Phase 2/4)
- Dockerfiles (api, web, ai-engine, demo), OTel Collector config, Prometheus + `alert_rules.yml`, Loki, Tempo, Grafana datasource provisioning.
- Grafana dashboard provisioning: `provisioning/dashboards/dashboards.yml` + `dashboards/opssentinel-overview.json` (11 panels) mounted in Compose.

#### Quality (Phase 9)
- Jest + Supertest API suite — **9/9** (health/metrics, weak-password rejection, two-tenant isolation, refresh replay theft, ingestion keys, RBAC, telemetry + dependency graph, alert→incident→AI→remediation gate, analytics + audit chain).
- Pytest AI suite — **5/5** (health, offline-Ollama status, grounded RCA, prompt-injection neutralization, sparse-evidence honesty).
- Live E2E suite `tests/e2e-workflow.test.ts` — **10/10** (20 UI routes, health/metrics, multi-role auth, RBAC 403, cross-tenant header spoofing 403 ×2 spellings, chaos + W3C traces, dependency/waterfall/analytics, live 7-agent AI run, human-approved remediation with health checks, audit chain ≥5 entries).
- Load benchmark `tests/load-benchmark.ts` — 500 metrics in 86 ms (~5.8k samples/s), 18 analytical queries P50 24 ms / P95 51 ms.
- GitHub Actions CI: Node 22 build/typecheck/API tests/web build + Python 3.11 Pytest job.

#### Documentation (Phase 10)
- 14-document suite: `README`, `ARCHITECTURE` (Mermaid architecture + dependency + request/AI/telemetry sequence diagrams), `DATABASE_SCHEMA` (Mermaid ER, 28 tables), `API_DOCUMENTATION`, `SECURITY`, `THREAT_MODEL` (STRIDE), `DEVELOPMENT_GUIDE`, `DEPLOYMENT_GUIDE`, `TESTING_GUIDE`, `AI_AGENT_DESIGN` (Mermaid sequences), `OBSERVABILITY_GUIDE`, `TROUBLESHOOTING`, `CONTRIBUTING`, `CHANGELOG`.
- Tracking: `PROJECT_STATUS.md`, `TASKS.md` (TASK-001…024), `DECISIONS.md`, `BUGS.md`, `PROGRESS_LOG.md`.

### Fixed
- **BUG-001** — audit chain `prev_hash mismatch` on same-millisecond writes: introduced per-tenant monotonic `sequence_num` used by both chain creation and verification; regression covered in API + E2E suites.

### Security
- scrypt + `timingSafeEqual`; refresh rotation with family revocation; ingestion keys hashed SHA-256 and shown once; membership-verified tenant headers; RBAC enforced server-side with audited denials; prompt-injection scanning + LLM sandboxing; remediation allowlist with mandatory human approval; hash-chained audit log with verification endpoint.

[Unreleased]: https://github.com/vidu1999/opssentianal/compare/v1.0.0...HEAD
[1.0.0]: https://github.com/vidu1999/opssentianal/releases/tag/v1.0.0
