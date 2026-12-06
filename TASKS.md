# OpsSentinel — Master Engineering Tasks

Task states: `NOT_STARTED` | `IN_PROGRESS` | `BLOCKED` | `TESTING` | `COMPLETED`

## Phase 0 & 1 — Discovery & Planning
- [x] `TASK-001` (`COMPLETED`) Inspect runtime environment, Node.js, Python, DB drivers, RAM, and network constraints.
- [x] `TASK-002` (`COMPLETED`) Record architectural decisions and resource-conscious dual-mode strategy in `DECISIONS.md`.

## Phase 2 — Monorepo Foundation
- [x] `TASK-003` (`COMPLETED`) Initialise monorepo workspaces (`packages/shared-types`, `packages/api-contracts`, `packages/config`).
- [x] `TASK-004` (`COMPLETED`) Configure `.env.example`, `tsconfig.base.json`, `.gitignore`, and shared OpenTelemetry SDK client.
- [x] `TASK-005` (`COMPLETED`) Create resource-conscious `docker-compose.yml` + `infrastructure/` configs (OTel Collector, Prometheus, Loki, Tempo, Grafana + dashboards, Dockerfiles).

## Phase 3 — Authentication, Multi-Tenancy, RBAC & Application Registry
- [x] `TASK-006` (`COMPLETED`) Implement relational schema & migration runner (23 tables + Prisma PostgreSQL schema & migrations + runtime telemetry tables).
- [x] `TASK-007` (`COMPLETED`) Implement Auth (register, login, logout, scrypt password hashing, password reset, rotating refresh tokens, session revocation).
- [x] `TASK-008` (`COMPLETED`) Implement Multi-tenant Organisations, Invitations, 5-Role RBAC (`PLATFORM_ADMIN`, `ORG_OWNER`, `ORG_ADMIN`, `ENGINEER`, `VIEWER`), and strict `TenantIsolationGuard`.
- [x] `TASK-009` (`COMPLETED`) Implement Application Registry, Environments, Deployment Events, SHA-256 Ingestion Credentials, and dynamic SDK integration snippets.
- [x] `TASK-010` (`COMPLETED`) Implement tamper-evident SHA-256 hash-chained Audit Logging across all state-changing & denied actions.

## Phase 4 — Observability Pipeline & Demo Cluster
- [x] `TASK-011` (`COMPLETED`) Implement Metrics, Structured Logs (with prompt-injection scanning), Distributed Traces, and Infrastructure Ingestion & Query APIs + Prometheus `/metrics` exporter.
- [x] `TASK-012` (`COMPLETED`) Implement dynamic Service Dependency Graph builder from observed distributed trace spans & metrics.
- [x] `TASK-013` (`COMPLETED`) Build `demo-store`, `demo-payment`, and `demo-delivery` microservices with W3C `traceparent` propagation and 7 deterministic chaos scenarios.

## Phase 5 & 6 — Alerts, Incidents & Operational Analytics
- [x] `TASK-014` (`COMPLETED`) Implement Alert Rules, background evaluation worker, fingerprint deduplication, cooldown suppression, acknowledgement, and resolution.
- [x] `TASK-015` (`COMPLETED`) Implement Incident Management (auto & manual creation, assignments, timeline, notes, correlated alerts/logs/traces, MTTA/MTTR).
- [x] `TASK-016` (`COMPLETED`) Implement Operational Analytics (Availability, SLO & error budget, Avg/P95/P99 latency, throughput, error rate, incident & alert trends).

## Phase 7 & 8 — Python AI Investigation Engine & Human-Approved Remediation
- [x] `TASK-017` (`COMPLETED`) Build `apps/ai-engine` FastAPI service with 7 controlled specialist agents, Ollama local LLM client, deterministic fallback, and anti-hallucination citation validator.
- [x] `TASK-018` (`COMPLETED`) Implement Human-Approved Remediation workflow (Simulation & Controlled Demo modes, strict action allowlist, admin RBAC approval, preconditions, post-action health check, rollback).

## Phase 5 (UI) — Enterprise Next.js Dashboard (All Screens)
- [x] `TASK-019` (`COMPLETED`) Build Next.js 14 + Tailwind CSS + shadcn/ui design system, dark-first layout, auth context, org switcher, and live chaos control bar.
- [x] `TASK-020` (`COMPLETED`) Implement all 24 interactive routes wired to real backend APIs with loading, empty, error, and live update states.

## Phase 9 & 10 — Quality Assurance, Security & Documentation
- [x] `TASK-021` (`COMPLETED`) Write and execute Jest unit, integration, API, auth, RBAC, tenant-isolation, ingestion, and remediation tests (`apps/api`) — 9/9 passed.
- [x] `TASK-022` (`COMPLETED`) Write and execute Pytest suite for 7-agent AI orchestrator, schema validation, prompt-injection defense, and Ollama fallback (`apps/ai-engine`) — 5/5 passed.
- [x] `TASK-023` (`COMPLETED`) Write and execute end-to-end full-workflow verification & load test scripts (`tests/`) — E2E 10/10 checks, load benchmark passed.
- [x] `TASK-024` (`COMPLETED`) Complete all 14 required documentation guides, architecture/ER/sequence diagrams, and CI/CD GitHub Actions workflows.
