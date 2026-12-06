# OpsSentinel — Enterprise SRE Observability & AI Incident Response Platform

**Intelligent Observability. Proactive Reliability. Smarter Incident Response.**

OpsSentinel is a full-stack, multi-tenant SRE platform that ingests metrics, logs, distributed traces, and infrastructure telemetry; detects anomalies through configurable alert rules; manages incident lifecycles; and runs a **7-agent AI Investigation Engine** that produces evidence-grounded root-cause analyses with **human-approved, allowlisted remediation** workflows.

---

## Live Stack (this workspace)

| Service | Tech | URL | Purpose |
| :--- | :--- | :--- | :--- |
| `apps/web` | Next.js 14 + Tailwind + React Query + Recharts | http://localhost:3000 | 24-screen dark-first enterprise dashboard |
| `apps/api` | NestJS 11 + Prisma/SQLite/PostgreSQL | http://localhost:4000 | Core API, RBAC, telemetry, alerts, incidents, remediation |
| `apps/ai-engine` | Python 3.11 + FastAPI + Pydantic v2 | http://localhost:8000 | 7-agent AI investigation orchestrator (Ollama + deterministic fallback) |
| `services/demo-store` | Node/TS + OpsSentinelSDK | http://127.0.0.1:4101 | Synthetic demo microservice (checkout flow) |
| `services/demo-payment` | Node/TS + OpsSentinelSDK | http://127.0.0.1:4102 | Synthetic demo microservice (payment flow) |
| `services/demo-delivery` | Node/TS + OpsSentinelSDK | http://127.0.0.1:4103 | Synthetic demo microservice (delivery flow) |

> The dashboard proxies `/api/v1/*` and `/prometheus-metrics` to the Core API (ADR-004), so the whole product is reachable through **http://localhost:3000** only.

## Demo Credentials (synthetic, auto-seeded)

| Role | Email | Password |
| :--- | :--- | :--- |
| Platform/Org Owner | `admin@opssentinel.local` | `OpsSentinel#2026` |
| Engineer | `sre@opssentinel.local` | `OpsSentinel#2026` |
| Viewer | `viewer@opssentinel.local` | `OpsSentinel#2026` |

Seeded organisation: **Acme Cloud Commerce (Synthetic Demo)** (`acme-commerce`) with 3 monitored applications, 5 alert rules, incident `INC-100` (resolved) and `INC-101` (SEV1 under investigation with a completed 7-agent AI run).

## Quick Start

```bash
# 1. Install
npm install

# 2. Build everything (shared packages, API, web)
npm run build

# 3. Run all verification suites
npm run typecheck     # packages + api + web
npm run test          # Jest API suite (9 tests) + Pytest AI suite (5 tests)
npm run test:e2e      # live full-stack end-to-end & security verification
npm run test:load     # concurrent ingestion + query latency benchmark

# 4. Start the stack (4 processes)
cd apps/ai-engine && .venv/bin/uvicorn app.main:app --host 0.0.0.0 --port 8000 &
cd apps/api && node dist/main.js &
npx tsx scripts/run-demo-cluster.ts &
cd apps/web && npm run start -- -- -H 0.0.0.0 -p 3000 &
```

With Docker available, the full production profile is:

```bash
docker compose --profile demo --profile observability up -d
```

## Repository Layout

```
opssentianal/
├── apps/
│   ├── api/             # NestJS Core API (auth, RBAC, telemetry, alerts, incidents, AI, remediation, audit)
│   ├── ai-engine/       # Python FastAPI 7-agent AI Investigation Engine
│   └── web/             # Next.js 14 enterprise dashboard (24 routes)
├── packages/
│   ├── shared-types/    # Shared TypeScript domain types, RBAC matrix, remediation allowlist
│   ├── api-contracts/   # Zod request/response contracts shared by API + web
│   └── config/          # Env loader + W3C traceparent utilities + OpsSentinelSDK
├── services/
│   ├── demo-store/      # Synthetic commerce microservice (4101)
│   ├── demo-payment/    # Synthetic payments microservice (4102)
│   └── demo-delivery/   # Synthetic logistics microservice (4103)
├── infrastructure/      # Dockerfiles, OTel Collector, Prometheus (+alert rules), Loki, Tempo, Grafana (+dashboards)
├── scripts/             # run-demo-cluster.ts (3 services + chaos traffic loop)
├── tests/               # e2e-workflow.test.ts + load-benchmark.ts
├── docker-compose.yml   # 16 GB RAM-conscious profiles: demo, observability, ollama
└── .github/workflows/   # CI: TS build/typecheck/tests + Python AI engine tests
```

## Documentation Suite

| Document | Contents |
| :--- | :--- |
| [ARCHITECTURE.md](ARCHITECTURE.md) | System architecture, Mermaid architecture + dependency diagrams, ADR summary |
| [DATABASE_SCHEMA.md](DATABASE_SCHEMA.md) | 23-table multi-tenant schema with Mermaid ER diagram |
| [API_DOCUMENTATION.md](API_DOCUMENTATION.md) | Complete REST endpoint reference with request/response examples |
| [SECURITY.md](SECURITY.md) | Cryptographic controls, auth flow, RBAC matrix, tenant isolation |
| [THREAT_MODEL.md](THREAT_MODEL.md) | STRIDE threat analysis and mitigations |
| [DEVELOPMENT_GUIDE.md](DEVELOPMENT_GUIDE.md) | Local development, coding conventions, adding features |
| [DEPLOYMENT_GUIDE.md](DEPLOYMENT_GUIDE.md) | Docker Compose profiles, production hardening checklist |
| [TESTING_GUIDE.md](TESTING_GUIDE.md) | Unit, integration, E2E, AI-engine, and load test suites |
| [AI_AGENT_DESIGN.md](AI_AGENT_DESIGN.md) | 7-agent orchestrator design with Mermaid sequence diagrams |
| [OBSERVABILITY_GUIDE.md](OBSERVABILITY_GUIDE.md) | Telemetry pipeline, Prometheus/Loki/Tempo, Grafana dashboards, alert rules |
| [TROUBLESHOOTING.md](TROUBLESHOOTING.md) | Common failure modes and fixes |
| [CONTRIBUTING.md](CONTRIBUTING.md) | Branching, PR checklist, code review standards |
| [CHANGELOG.md](CHANGELOG.md) | Release history |

## Current Verification Status (2026-12-05)

| Suite | Result |
| :--- | :--- |
| `npm run typecheck` | ✅ packages + API + web clean |
| `npm run test:api` | ✅ 9/9 (auth, RBAC, tenancy, telemetry, alerts, AI, remediation, audit chain) |
| `npm run test:ai` | ✅ 5/5 (health, Ollama fallback, RCA grounding, prompt-injection defense) |
| `npm run test:e2e` | ✅ 10/10 live checks (routes, RBAC, tenancy, chaos, traces, AI, remediation, audit) |
| `npm run test:load` | ✅ 500 metrics in 86 ms (~5.8k samples/s), 18 queries P95 = 51 ms |
| `next build` | ✅ 24 routes, zero errors/warnings |

## License

Synthetic demonstration project — all data, organisations, and keys are seeded fixtures for local evaluation only.
