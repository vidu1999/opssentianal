# OpsSentinel — Architectural Decision Records (DECISIONS.md)

## ADR-001: Dual-Mode Relational Persistence (PostgreSQL + Built-in SQLite WAL) alongside Prisma Schema
- **Context:** Target production/Docker Compose deployments run PostgreSQL 16, while lightweight 16 GB laptops running without Docker or sandboxed CI/preview environments may not have a running PostgreSQL daemon or access to `binaries.prisma.sh`.
- **Decision:**
  1. Ship complete `apps/api/prisma/schema.prisma` and PostgreSQL DDL migrations (`apps/api/prisma/migrations/`) for PostgreSQL 16 deployments.
  2. Implement a clean `DatabaseService` abstraction in `apps/api` supporting **both** `pg` (`DATABASE_URL=postgresql://...`) and Node 22's built-in `node:sqlite` (`DatabaseSync` with `PRAGMA journal_mode = WAL` and `PRAGMA foreign_keys = ON` when `DATABASE_URL=file:...`).
- **Consequences:** Zero external binary download failures, < 5 MB RAM database footprint in lightweight mode, 100% real SQL relational integrity (foreign keys, unique constraints, indexes, transactions), and seamless promotion to PostgreSQL 16 in Docker Compose.

## ADR-002: Dual-Mode Telemetry Pipeline (Prometheus / Loki / Tempo Federation + Bounded Local TSDB Ring)
- **Context:** Running Prometheus, Grafana Loki, Grafana Tempo, OpenTelemetry Collector, and Grafana simultaneously alongside Ollama and 3 app tiers can consume 6–10 GB RAM if unthrottled.
- **Decision:**
  1. Provide full production-grade configurations in `infrastructure/` (`otel`, `prometheus`, `loki`, `tempo`, `grafana`) with Docker Compose profiles (`core`, `observability`, `ai`, `demo`) and explicit container memory limits tuned for 16 GB RAM hosts.
  2. Equip `apps/api` with OTLP-compatible ingestion endpoints (`/api/v1/ingest/{metrics,logs,traces,infrastructure}`), Prometheus scrape exposition (`/metrics`), optional upstream forwarding/querying against Prometheus/Loki/Tempo URLs, and a retention-pruned local telemetry store so every chart, trace waterfall, log search, and dependency graph works even when heavy observability containers are stopped.

## ADR-003: Separate Python FastAPI AI Service with Ollama + Deterministic Analytic Fallback
- **Context:** Requirements mandate a standalone Python FastAPI AI Investigation Engine (`apps/ai-engine`) using local Ollama (`qwen2.5-coder:7b` / `llama3.2:3b`), zero paid API keys, strict separation of facts vs hypotheses, anti-hallucination evidence grounding, and graceful degradation when Ollama is unavailable.
- **Decision:**
  1. Implement `apps/ai-engine` on port `8000` with 7 isolated specialist agents (`Triage`, `Metrics`, `Logs`, `Traces`, `RCA`, `RemediationAdvisor`, `IncidentReport`) coordinated by a bounded DAG orchestrator (`MAX_AGENT_STEPS = 7`, strict timeout & token budget).
  2. Integrate async `OllamaClient` requesting JSON-mode structured completions with untrusted telemetry sandboxed inside delimited `<untrusted_evidence>` blocks.
  3. Pair every LLM synthesis step with a deterministic statistical/graph evidence analyzer and citation validator so if Ollama is offline or times out, the engine degrades gracefully (`inference_mode: "deterministic_fallback"`) while still citing real retrieved metric, log, trace, and deployment IDs and never fabricating data.

## ADR-004: Relative API Proxy Routing for Cloud/Iframe Preview Compatibility
- **Context:** Browser clients accessing OpsSentinel via reverse-proxied preview hosts cannot reach `127.0.0.1:4000` on the server directly.
- **Decision:** `apps/web` communicates exclusively via relative `/api/v1/*` paths, which Next.js proxies server-side to `INTERNAL_API_URL` (`http://127.0.0.1:4000` locally or `http://api:4000` in Docker Compose).

## ADR-005: Cryptographic Security Controls
- **Context:** Multi-tenant observability platforms handle sensitive operational data, credentials, and remediation workflows.
- **Decision:**
  - Passwords hashed with `crypto.scrypt` (N=16384, r=8, p=1, 64-byte key, 16-byte random salt) + `timingSafeEqual`.
  - Refresh tokens rotated on every refresh with `token_family` replay detection.
  - Ingestion API keys (`ops_live_<random>`) returned once at creation and stored strictly as SHA-256 hashes.
  - Audit log entries linked via SHA-256 hash chain (`entry_hash = SHA256(prev_hash + canonical_payload)`).
  - Untrusted log messages scanned for prompt-injection directives before AI ingestion and never rendered as raw HTML.
## ADR-006: Dual Org-Header Aliases (`x-org-id` + `X-Organisation-Id`)
- **Context:** The web client sends `x-org-id` while API documentation, SDK examples, and E2E security tests use `X-Organisation-Id`. HTTP headers are case-insensitive, but Node normalises only case — the two distinct names are different headers. The E2E suite originally failed its cross-tenant spoofing assertion (`200 !== 403`) because the guard honoured only `x-org-id`, silently ignoring `X-Organisation-Id`.
- **Decision:** `AuthAndTenantGuard` accepts **either** `x-org-id` or `X-Organisation-Id` (first non-empty wins) and applies the same membership re-verification to both: a non-member requesting another org's ID receives `403` with an audited `DENIED` record.
- **Consequences:** Both documented header spellings are now enforced identically; the E2E suite asserts 403 for both (`tests/e2e-workflow.test.ts` step 5); no client changes required.

