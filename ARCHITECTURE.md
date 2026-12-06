# OpsSentinel — System Architecture

**Last Updated:** 2026-12-05 · **ADR References:** `DECISIONS.md` (ADR-001 … ADR-005)

OpsSentinel is a modular monorepo with three application tiers (web, core API, AI engine), a shared contract layer, a synthetic demo cluster, and a dual-mode observability stack.

---

## 1. High-Level Architecture (Mermaid)

```mermaid
flowchart TB
    subgraph Clients
        B[Browser — Next.js Dashboard :3000]
        SDK[OpsSentinelSDK / OTLP Agents]
    end

    subgraph Web["apps/web — Next.js 14"]
        UI[24 Screens — React Query + SSE + Recharts]
        PROXY["Next.js Rewrites<br/>/api/v1/* → Core API<br/>/prometheus-metrics → /metrics"]
    end

    subgraph Core["apps/api — NestJS 11 :4000"]
        AUTH["Auth & Session Module<br/>scrypt · rotating refresh JWT"]
        RBAC["AuthAndTenantGuard<br/>5-role RBAC + tenant isolation"]
        TEL["Telemetry Ingest & Query<br/>metrics · logs · traces · infra"]
        ALERT["Alert Engine<br/>rules · dedup · cooldown"]
        INC["Incident Management<br/>lifecycle · timeline · MTTA/MTTR"]
        AI["AI Investigation Bridge<br/>(HTTP client :8000)"]
        REM["Remediation Workflow<br/>allowlist · approval · health check"]
        AUD["SHA-256 Hash-Chained Audit Log"]
        SSE["SSE Realtime Bus<br/>org-scoped events"]
        DB[("Dual-Mode SQL Database<br/>PostgreSQL 16 / node:sqlite WAL<br/>23 tables + telemetry store")]
    end

    subgraph AIEngine["apps/ai-engine — Python FastAPI :8000"]
        ORCH["Bounded-DAG Orchestrator<br/>MAX_AGENT_STEPS = 7"]
        AG["7 Specialist Agents<br/>Triage · Metrics · Logs · Traces<br/>RCA · Remediation · Report"]
        OLL["OllamaClient (qwen2.5-coder:7b)<br/>JSON mode + token budget"]
        FB["Deterministic Evidence Analyzer<br/>+ Citation Validator (fallback)"]
    end

    subgraph Demo["Synthetic Demo Cluster :4101–4103"]
        S1[demo-store :4101]
        S2[demo-payment :4102]
        S3[demo-delivery :4103]
        CHAOS["7 Chaos Scenarios<br/>W3C traceparent propagation"]
    end

    subgraph Obs["Observability Profile (Docker, optional)"]
        OC[OTel Collector]
        PROM[Prometheus + alert_rules.yml]
        LOKI[Loki]
        TEMPO[Tempo]
        GRAF[Grafana + provisioned dashboards]
    end

    B --> UI --> PROXY
    PROXY --> AUTH & RBAC
    PROXY --> TEL & ALERT & INC & AI & REM & AUD & SSE
    RBAC --> DB
    TEL --> DB
    ALERT --> DB
    INC --> DB
    REM --> DB
    AUD --> DB
    AI -->|HTTP /investigate| ORCH
    ORCH --> AG --> DB
    AG --> OLL
    AG --> FB
    S1 --> S2 --> S3
    S1 & S2 & S3 -->|OTLP/SDK| TEL
    CHAOS --> S1 & S2 & S3
    SDK -->|POST /api/v1/ingest/*| TEL
    TEL -->|scrape /metrics| PROM
    TEL -->|optional forward| OC --> PROM & LOKI & TEMPO
    PROM & LOKI & TEMPO --> GRAF
    ALERT -.->|rules mirrored| PROM
```

### Key architectural invariants

1. **Single browser origin** — the dashboard talks only to relative `/api/v1/*`; Next.js server-side rewrites reach the Core API (ADR-004), which keeps cloud/iframe previews working without CORS to `localhost`.
2. **Guard chain on every tenant-scoped route** — `AuthAndTenantGuard` verifies JWT → session not revoked → membership (or `PLATFORM_ADMIN`) → permission from `ROLE_PERMISSIONS`; `x-org-id` header overrides are membership-checked (403 on spoofing).
3. **AI engine is a separate process** — Python FastAPI on `:8000`; the NestJS API is a thin bridge that stores `InvestigationRun` / `InvestigationEvidence` rows and streams progress.
4. **Telemetry always lands in the local store first** — Prometheus/Loki/Tempo are optional federation targets; every chart works with them stopped (ADR-002).

---

## 2. Module Dependency Graph (Mermaid)

Workspace-level dependencies (`npm` workspaces + runtime edges):

```mermaid
flowchart LR
    subgraph Shared["Shared Packages (built first)"]
        ST["@opssentinel/shared-types<br/>domain types · RBAC · allowlist"]
        CT["@opssentinel/api-contracts<br/>Zod schemas"]
        CFG["@opssentinel/config<br/>env loader · traceparent · SDK"]
    end

    subgraph Apps
        API["@opssentinel/api<br/>NestJS :4000"]
        WEB["@opssentinel/web<br/>Next.js :3000"]
        AIE["apps/ai-engine<br/>FastAPI :8000"]
    end

    subgraph Demo["Demo Cluster"]
        DS["demo-store :4101"]
        DP["demo-payment :4102"]
        DD["demo-delivery :4103"]
    end

    CT --> ST
    API --> ST
    API --> CT
    API --> CFG
    WEB --> ST
    WEB --> CT
    DS --> CFG
    DP --> CFG
    DD --> CFG
    WEB -->|proxy /api/v1/*| API
    API -->|HTTP JSON| AIE
    DS -->|traceparent| DP
    DP -->|traceparent| DD
    API -->|/internal/chaos control| DS
    CFG -->|OpsSentinelSDK| DS
```

**Build order:** `shared-types` → `api-contracts` → `config` → `api` → `web` (enforced by `npm run build:packages`).

---

## 3. Request & Auth Sequence (Mermaid)

```mermaid
sequenceDiagram
    participant U as Browser (apps/web)
    participant P as Next.js Proxy
    participant G as AuthAndTenantGuard (NestJS)
    participant D as Database (sqlite/pg)
    participant A as AuditService

    U->>P: POST /api/v1/auth/login {email, password}
    P->>G: forward (rewrite)
    G->>D: SELECT user, verify scrypt hash (timingSafeEqual)
    G->>D: INSERT session + refresh token family
    G-->>U: 200 {accessToken (JWT 15m), refreshToken, activeOrganisationId} + httpOnly cookies

    U->>P: GET /api/v1/incidents  (Bearer JWT + x-org-id)
    P->>G: forward
    G->>G: verifyAccessToken(JWT, JWT_ACCESS_SECRET)
    G->>D: session revoked? user active? membership in org?
    alt not a member & not PLATFORM_ADMIN
        G->>A: record permission.denied (DENIED)
        G-->>U: 403 Cross-tenant access denied
    else member
        G->>D: check ROLE_PERMISSIONS[role] contains incidents:read
        G->>U: controller executes tenant-scoped query (organisation_id = ?)
    end
```

---

## 4. AI Investigation Sequence (Mermaid)

Full detail lives in [AI_AGENT_DESIGN.md](AI_AGENT_DESIGN.md#sequence-diagram-investigation-run).

```mermaid
sequenceDiagram
    participant O as Operator (UI)
    participant API as Core API /incidents/:id/investigate
    participant ORCH as Orchestrator (FastAPI)
    participant AG as Agents A→G
    participant LLM as Ollama (optional)
    participant DB as InvestigationRun / Evidence tables

    O->>API: POST (RBAC ai:investigate)
    API->>ORCH: POST /investigate {incident, telemetry context}
    ORCH->>AG: A Triage → B Metrics → C Logs → D Traces
    AG->>LLM: JSON completion (sandboxed <untrusted_evidence>)
    LLM-->>AG: hypothesis (or timeout)
    AG-->>ORCH: findings + evidence citations
    ORCH->>AG: E RCA (rank causes, confidence)
    ORCH->>AG: F RemediationAdvisor (allowlist filter)
    ORCH->>AG: G Report (+ citation validator)
    ORCH-->>API: report {facts, hypotheses, evidence_ids, remediation}
    API->>DB: persist run, evidence rows, recommendations
    API-->>O: runId + streamed SSE progress
```

---

## 5. Data Flow: Telemetry Ingestion

```mermaid
flowchart LR
    subgraph Producers
        SDK[OpsSentinelSDK<br/>services/demo-*]
        APP[Instrumented apps<br/>via OTLP]
        CH[Chaos traffic loop<br/>scripts/run-demo-cluster.ts]
    end

    subgraph Ingest["apps/api (IngestionKeyGuard — ops_live_* keys)"]
        M[POST /ingest/metrics]
        L[POST /ingest/logs<br/>+ prompt-injection scan]
        T[POST /ingest/traces<br/>W3C traceparent]
        I[POST /ingest/infrastructure]
    end

    subgraph Store["Local TSDB (retention-pruned)"]
        TM[(telemetry_metrics)]
        TL[(telemetry_logs)]
        TT[(telemetry_spans)]
        TI[(infrastructure_snapshots)]
        DG[(service_dependencies<br/>derived from spans)]
    end

    subgraph Consumers
        Q[Query APIs<br/>catalog · search · waterfall]
        PROMX[Prometheus /metrics exposition]
        DEP[Dependency Map builder]
        AN[Operational Analytics]
        UI2[Dashboard screens]
    end

    SDK --> M & L & T & I
    APP --> M & T
    CH --> SDK
    M --> TM
    L --> TL
    T --> TT
    I --> TI
    TT --> DG
    TM & TL & TT & TI --> Q
    TM --> PROMX
    TT --> DEP
    TM & TL & TT --> AN
    Q --> UI2
    PROMX -->|optional| PROM[(Prometheus)]
    PROM --> GRAF[(Grafana)]
```

---

## 6. Decision Summary (ADR-001 … ADR-005)

| ADR | Decision | Why |
| :--- | :--- | :--- |
| **ADR-001** | Dual-mode persistence: Prisma/PostgreSQL DDL ships; runtime uses `pg` or `node:sqlite` WAL via `DatabaseService` | No Docker/Postgres needed in sandbox; full SQL integrity; seamless promotion |
| **ADR-002** | Dual-mode telemetry: local TSDB always on; Prometheus/Loki/Tempo/OTel optional via Compose profile | 16 GB RAM budget; every feature works with heavy containers stopped |
| **ADR-003** | Separate Python FastAPI AI service with Ollama + deterministic fallback + citation validator | Zero paid APIs; graceful degradation; anti-hallucination guarantee |
| **ADR-004** | Relative API proxy through Next.js rewrites | Preview/iframe hosts cannot reach `127.0.0.1:4000` from the browser |
| **ADR-005** | scrypt passwords, rotating refresh tokens, SHA-256 ingestion keys, hash-chained audit log, prompt-injection scanning | Defense-in-depth for a multi-tenant security product |

---

## 7. Runtime Processes (Live Preview)

| Process | Start command | Bind | Notes |
| :--- | :--- | :--- | :--- |
| AI Investigation Engine | `uvicorn app.main:app --host 0.0.0.0 --port 8000` | `0.0.0.0:8000` | `.venv` in `apps/ai-engine` |
| OpsSentinel API | `node dist/main.js` | `0.0.0.0:4000` | Seeds demo org on first boot |
| Synthetic Demo Services | `npx tsx scripts/run-demo-cluster.ts` | `127.0.0.1:4101-4103` | 3 services + traffic loop |
| OpsSentinel Platform | `npm run start --workspace=@opssentinel/web` | `0.0.0.0:3000` | `next start -H 0.0.0.0 -p 3000` |

Resource ceilings: Compose `mem_limit` on every container (Postgres 384 MB, Prometheus 512 MB, Grafana 256 MB, …) keeps the full stack inside 16 GB.
