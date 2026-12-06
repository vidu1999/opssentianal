# OpsSentinel — Database Schema

**Source of truth:** `apps/api/prisma/schema.prisma` (Prisma / PostgreSQL 16) + DDL migration `apps/api/prisma/migrations/20261205000000_init/migration.sql` + runtime telemetry tables created by `apps/api/src/database/database.service.ts`.

**Dual-mode (ADR-001):** `DATABASE_URL=postgresql://…` → `pg` driver against PostgreSQL 16 (Docker). `DATABASE_URL=file:./data/opssentinel.db` → Node 22 built-in `node:sqlite` (`DatabaseSync`) with `PRAGMA journal_mode = WAL` and `PRAGMA foreign_keys = ON`. The same DDL runs on both engines (SQLite-compatible subset: `TEXT` ids, `INTEGER` booleans/timestamps stored as ISO-8601 text).

---

## 1. Entity-Relationship Diagram (Mermaid)

```mermaid
erDiagram
    users ||--o{ organisation_members : "belongs to orgs"
    users ||--o{ sessions : "owns sessions"
    users ||--o{ organisation_invitations : "invited by"
    organisations ||--|{ organisation_members : "has members"
    organisations ||--o{ organisation_invitations : "sends invites"
    organisations ||--o{ monitored_applications : "owns apps"
    organisations ||--o{ alert_rules : "defines"
    organisations ||--o{ incidents : "tracks"
    organisations ||--o{ audit_logs : "chains (SHA-256)"
    organisations ||--o{ notification_settings : "prefs"

    roles ||--o{ organisation_members : "role assignment"
    permissions ||--o{ role_permissions : "granted via"
    roles ||--o{ role_permissions : "grants"

    monitored_applications ||--|{ application_environments : "has envs"
    monitored_applications ||--o{ ingestion_credentials : "issues keys"
    monitored_applications ||--o{ deployment_events : "deploys"
    application_environments ||--o{ deployment_events : "deploys into"

    alert_rules ||--o{ alert_events : "fires"
    alert_events }o--|| incidents : "auto-creates (dedup)"
    incidents ||--o{ incident_events : "timeline"
    incidents ||--o{ incident_assignments : "assigned to"
    incidents ||--o{ investigation_runs : "AI investigated by"
    investigation_runs ||--|{ investigation_evidence : "cites"
    investigation_runs ||--o{ ai_recommendations : "proposes"
    ai_recommendations ||--o{ remediation_requests : "requests (allowlisted)"
    incidents ||--o{ remediation_requests : "remediated by"
    remediation_requests ||--o{ remediation_approvals : "approved/rejected by"

    telemetry_metrics }o--|| monitored_applications : "emitted by"
    telemetry_logs }o--|| monitored_applications : "emitted by"
    telemetry_spans }o--|| monitored_applications : "emitted by"
    infrastructure_snapshots }o--|| monitored_applications : "observed on"

    users {
        string id PK
        string email UK
        string password_hash "scrypt N=16384"
        string full_name
        string platform_role "USER | PLATFORM_ADMIN"
        boolean is_active
    }
    organisations {
        string id PK
        string name
        string slug UK
        int telemetry_retention_days
        int log_retention_days
        int trace_retention_days
    }
    organisation_members {
        string id PK
        string organisation_id FK
        string user_id FK
        string role_name "5-role RBAC"
        string status "ACTIVE | INVITED | SUSPENDED"
    }
    sessions {
        string id PK
        string user_id FK
        string refresh_token_hash UK
        string token_family "replay detection"
        datetime replaced_by_session_id
        datetime revoked_at
    }
    monitored_applications {
        string id PK
        string organisation_id FK
        string slug "unique per org"
        string owner_team
        string status
    }
    alert_rules {
        string id PK
        string organisation_id FK
        string rule_type "THRESHOLD | ERROR_RATE | LATENCY | RESOURCE"
        float threshold
        int window_seconds
        int cooldown_seconds
        string severity "SEV1..SEV4"
    }
    alert_events {
        string id PK
        string alert_rule_id FK
        string fingerprint "dedup key"
        string status "FIRING | ACKNOWLEDGED | RESOLVED"
        int occurrences
        string incident_id FK "nullable"
    }
    incidents {
        string id PK
        string organisation_id FK
        int incident_number "unique per org"
        string severity "SEV1_CRITICAL..SEV4_LOW"
        string status "OPEN | INVESTIGATING | MITIGATED | RESOLVED"
        int mtta_seconds
        int mttr_seconds
    }
    investigation_runs {
        string id PK
        string incident_id FK
        string inference_mode "ollama | deterministic_fallback"
        float confidence_score
        boolean prompt_injection_detected
    }
    investigation_evidence {
        string id PK
        string investigation_run_id FK
        string evidence_type "METRIC | LOG | TRACE | DEPLOY"
        string source_ref_id "real row id (anti-hallucination)"
        float relevance_score
    }
    remediation_requests {
        string id PK
        string incident_id FK
        string action_type "allowlist enum"
        string execution_mode "SIMULATION | CONTROLLED_DEMO"
        string status "PENDING_APPROVAL | EXECUTING | SUCCEEDED | REJECTED | ROLLED_BACK"
    }
    audit_logs {
        string id PK
        string organisation_id FK
        int sequence_num "monotonic per org (BUG-001)"
        string prev_hash "SHA-256 chain"
        string entry_hash "SHA-256(prev_hash + payload)"
    }
    telemetry_metrics {
        string id PK
        string application_id FK "nullable"
        string service_name
        string metric_name
        float value
        datetime recorded_at
    }
    telemetry_logs {
        string id PK
        string trace_id "W3C correlation"
        string severity "DEBUG..FATAL"
        string message "prompt-injection scanned"
    }
    telemetry_spans {
        string id PK
        string trace_id
        string span_id
        string parent_span_id "builds waterfall + deps"
        string peer_service "dependency edges"
        int duration_ms
    }
    infrastructure_snapshots {
        string id PK
        string host_name
        string container_status
        float cpu_percent
        float memory_percent
        float disk_percent
    }
```

---

## 2. Table Inventory (28 tables)

### 2.1 Identity & Tenancy (8)

| Table | Purpose | Key constraints |
| :--- | :--- | :--- |
| `users` | Global user accounts | `email` UNIQUE; `password_hash` (scrypt); `platform_role` (`USER`/`PLATFORM_ADMIN`) |
| `organisations` | Tenant boundary | `slug` UNIQUE; per-org retention settings |
| `roles` | Role catalogue (seeded 5 roles) | `slug` UNIQUE; `is_system` guard |
| `permissions` | Permission catalogue (22 codes) | `code` UNIQUE (e.g. `incidents:resolve`, `remediation:approve`) |
| `role_permissions` | Role→permission grants | composite PK; mirrors `ROLE_PERMISSIONS` in `shared-types` |
| `organisation_members` | User membership + role | UNIQUE `(organisation_id, user_id)`; `status` lifecycle |
| `organisation_invitations` | Invite links | `token_hash` UNIQUE; `expires_at`; `status` |
| `sessions` | Refresh-token families | `refresh_token_hash` UNIQUE; `token_family` replay detection; `revoked_at`, `replaced_by_session_id` |

### 2.2 Application Registry (4)

| Table | Purpose | Key constraints |
| :--- | :--- | :--- |
| `monitored_applications` | Service catalogue | UNIQUE `(organisation_id, slug)`; `lastTelemetryAt` heartbeat |
| `application_environments` | env/version/health | UNIQUE `(application_id, slug)`; `health_status` |
| `ingestion_credentials` | `ops_live_*` keys | `key_hash` UNIQUE (SHA-256, plaintext shown once); `scopes_json`; `revoked_at` |
| `deployment_events` | Deployment history | `version`, `git_sha`, `triggered_by`; feeds RCA correlation |

### 2.3 Alerting & Incidents (5)

| Table | Purpose | Key constraints |
| :--- | :--- | :--- |
| `alert_rules` | Threshold rules | `window_seconds`, `cooldown_seconds`, `severity`, `auto_create_incident` |
| `alert_events` | Fired alerts | `fingerprint` dedup (UNIQUE index); `occurrences` counter; status transitions; optional `incident_id` |
| `incidents` | Incident lifecycle | UNIQUE `(organisation_id, incident_number)`; `mtta_seconds`/`mttr_seconds` |
| `incident_events` | Append-only timeline | `actor_type` (`SYSTEM`/`USER`/`AI`); `metadata_json` |
| `incident_assignments` | Ownership | `role` (`INVESTIGATOR`/`APPROVER`); `assigned_at`/`unassigned_at` |

### 2.4 AI Investigation & Remediation (5)

| Table | Purpose | Key constraints |
| :--- | :--- | :--- |
| `investigation_runs` | One per 7-agent run | `inference_mode` (`ollama`/`deterministic_fallback`); `agent_trace_json`; `confidence_score`; `prompt_injection_detected` |
| `investigation_evidence` | Cited evidence rows | `source_ref_id` must point at a **real** telemetry row (anti-hallucination validator) |
| `ai_recommendations` | Ranked suggestions | `supporting_evidence_ids_json`; `risk_level`; `confidence` |
| `remediation_requests` | Approval workflow | `action_type` ∈ allowlist; `execution_mode` (`SIMULATION`/`CONTROLLED_DEMO`); status machine `PENDING_APPROVAL → EXECUTING → SUCCEEDED/REJECTED → ROLLED_BACK`; JSON blobs for preconditions/execution/health-check |
| `remediation_approvals` | Human decision record | `decision` (`APPROVED`/`REJECTED`); `reviewer_user_id`; `comment` |

### 2.5 Governance (2)

| Table | Purpose | Key constraints |
| :--- | :--- | :--- |
| `audit_logs` | Tamper-evident chain | UNIQUE `(organisation_id, sequence_num)`; `prev_hash`/`entry_hash` SHA-256 chain (see `BUG-001` — monotonic `sequence_num` fixes same-millisecond ordering) |
| `notification_settings` | Per-org/user prefs | `min_severity`, `digest_frequency`, optional `webhook_url` |

### 2.6 Telemetry Store (runtime-created, 4)

Created by `DatabaseService.ensureSchema()` on boot (`apps/api/src/database/database.service.ts`), retention-pruned by org settings:

| Table | Purpose | Notable columns |
| :--- | :--- | :--- |
| `telemetry_metrics` | Gauge/counter/histogram points | `metric_name`, `value`, `unit`, `labels_json`, `recorded_at` (indexed) |
| `telemetry_logs` | Structured logs | `severity`, `message` (prompt-injection scanned), `trace_id`, `attributes_json` |
| `telemetry_spans` | Distributed trace spans | `trace_id`, `span_id`, `parent_span_id`, `peer_service`, `duration_ms`, `status_code` |
| `infrastructure_snapshots` | Host/container health | `cpu_percent`, `memory_percent`, `disk_percent`, `container_status`, `process_healthy` |

> The **service dependency graph** is not stored — it is derived at query time from `telemetry_spans.peer_service` edges via `buildDependencyMap()` (`GET /api/v1/dependencies/map`).

---

## 3. Multi-Tenant Isolation Rules

1. Every tenant-scoped table carries `organisation_id` with `ON DELETE CASCADE` from `organisations`.
2. All queries filter `organisation_id = <principal.organisationId>` resolved by `AuthAndTenantGuard` (membership-verified `x-org-id` override or JWT default).
3. `users`, `sessions`, `roles`, `permissions` are global; access to tenant data always passes through `organisation_members`.
4. Cross-tenant reads return **403** (`Cross-tenant access denied: not a member of this organisation`) — verified by `tests/e2e-workflow.test.ts` with both `x-org-id` and `X-Organisation-Id` spoofing attempts.

## 4. Index Strategy

- Lookup paths: `(organisation_id)` on every child table; `(organisation_id, status)` for incident/alert/remediation lists; `(fingerprint)` for alert dedup; `(trace_id)` on logs/spans; `(recorded_at)` on telemetry.
- Audit: `(organisation_id, sequence_num)` UNIQUE for chain ordering; `(organisation_id, createdAt)` for listing.
- SQLite WAL + covering indexes keep analytical queries P95 ≈ 51 ms at benchmark load (18 queries over 500+ points).

## 5. Migrations

```bash
# PostgreSQL (Docker) — Prisma migrate
cd apps/api && npx prisma migrate deploy

# SQLite mode — DDL applied automatically by DatabaseService.ensureSchema()
# (identical statements from migration.sql, IF NOT EXISTS guarded)
```

Seed data (`apps/api/src/database/seed.service.ts`) runs on first boot unless `SKIP_SEED=true` or `users` is non-empty: demo org, 3 accounts, 3 apps + ingestion keys, 5 alert rules, incidents `INC-100`/`INC-101` with a completed AI run.
