# OpsSentinel — API Documentation

**Base URL (dev):** `http://localhost:4000` · **Via dashboard proxy:** `http://localhost:3000/api/v1/*` (ADR-004)
**Versioning:** all endpoints prefixed `/api/v1` (except Prometheus exposition at `GET /metrics`).
**Validation:** every body is parsed by Zod contracts from `@opssentinel/api-contracts`; failures return `400 { error: "VALIDATION_FAILED", message, issues }`.

---

## 1. Authentication

Two credential types:

| Type | Header | Used by |
| :--- | :--- | :--- |
| **User JWT** | `Authorization: Bearer <accessToken>` (+ optional `x-org-id`) | Dashboard, operators |
| **Ingestion key** | `x-ingestion-key: ops_live_…` | SDK / OTLP agents on `/ingest/*` |

- Access token: JWT, 15-minute TTL, contains `sub`, `email`, `orgId`, `sessionId`.
- Refresh token: opaque, rotating on every refresh, bound to a `token_family`; replay of a used token revokes the entire family.
- Cookies: `ops_access_token` / `ops_refresh_token` (httpOnly) are also accepted; `?access_token=` is allowed **only** for SSE `EventSource` connections.

### Permission envelope

Guard chain on every tenant route (`AuthAndTenantGuard`):
`verify JWT → session not revoked → user active → membership in requested org (or PLATFORM_ADMIN) → ROLE_PERMISSIONS[role] contains @RequirePermission code`.
Denied attempts are written to `audit_logs` with `status=DENIED`.

---

## 2. Endpoint Reference

### 2.1 Health & Metrics (no auth / special)

| Method | Path | Auth | Description |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/v1/health` | none | Liveness + dependency summary `{ status, database, uptime }` |
| `GET` | `/metrics` | none | Prometheus text exposition (`opssentinel_api_up`, per-service gauges from last 5 min) |

### 2.2 Auth & Profile (`auth`, `profile`)

| Method | Path | Perm | Body / Notes |
| :--- | :--- | :--- | :--- |
| `POST` | `/api/v1/auth/register` | none | `{ email, password, fullName, organisationName }` → creates org + `ORG_OWNER` membership + session. Weak passwords rejected (`OpsSentinel#2026` policy: 12+ chars, mixed classes). |
| `POST` | `/api/v1/auth/login` | none | `{ email, password }` → `200 { accessToken, refreshToken, activeOrganisationId, user }` + httpOnly cookies |
| `POST` | `/api/v1/auth/refresh` | refresh cookie/body | Rotates refresh token; replay → `401` + family revocation |
| `POST` | `/api/v1/auth/logout` | session | Revokes session |
| `POST` | `/api/v1/auth/forgot-password` | none | `{ email }` → issues reset token (hash stored, expiry enforced) |
| `POST` | `/api/v1/auth/reset-password` | reset token | `{ token, password }` |
| `GET` | `/api/v1/auth/me` | JWT | Current user + memberships + active org |
| `PATCH` | `/api/v1/profile` | JWT | `{ fullName?, avatarUrl? }` (Zod: `UpdateProfileSchema`) |
| `POST` | `/api/v1/profile/change-password` | JWT | `{ currentPassword, newPassword }` |
| `GET` | `/api/v1/profile/sessions` | JWT | Active sessions |
| `DELETE` | `/api/v1/profile/sessions/:sessionId` | JWT | Revoke one session |
| `POST` | `/api/v1/profile/sessions/revoke-others` | JWT | Revoke all other sessions |

**Example — login**

```http
POST /api/v1/auth/login
Content-Type: application/json

{ "email": "admin@opssentinel.local", "password": "OpsSentinel#2026" }
```

```json
{
  "accessToken": "eyJhbGciOiJIUzI1NiIs…",
  "refreshToken": "rt_9f3c…",
  "activeOrganisationId": "bc8d9f77-4600-4bd3-9c23-e24574a09b68",
  "user": { "id": "…", "email": "admin@opssentinel.local", "platformRole": "PLATFORM_ADMIN" }
}
```

### 2.3 Organisations, Team, Settings

| Method | Path | Perm | Description |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/v1/organisations` | `org:read` | Orgs the user belongs to |
| `POST` | `/api/v1/organisations` | auth | Create additional org (caller → `ORG_OWNER`) |
| `GET` | `/api/v1/organisations/current` | `org:read` | Active org detail |
| `PATCH` | `/api/v1/organisations/current` | `org:write` | Rename / retention settings |
| `GET` | `/api/v1/team` | `org:read` | Members + roles + pending invitations |
| `POST` | `/api/v1/team/invitations` | `org:members:manage` | `{ email, roleName }` → returns invite link once |
| `POST` | `/api/v1/team/invitations/:token/accept` | auth | Accept invite (self-registration into org) |
| `DELETE` | `/api/v1/team/invitations/:id` | `org:members:manage` | Revoke invite |
| `PATCH` | `/api/v1/team/members/:memberId/role` | `org:members:manage` | Change member role (5-role RBAC) |
| `GET` | `/api/v1/settings` | `org:read` | Notification settings |
| `PATCH` | `/api/v1/settings/notifications` | `settings:write` | `{ emailEnabled, webhookUrl, minSeverity, digestFrequency, … }` |

### 2.4 Application Registry

| Method | Path | Perm | Description |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/v1/applications` | `apps:read` | List apps with environments + health |
| `POST` | `/api/v1/applications` | `apps:write` | `{ name, slug, language, framework, ownerTeam, … }` |
| `GET` | `/api/v1/applications/:id` | `apps:read` | Detail incl. environments, deployments |
| `POST` | `/api/v1/applications/:id/environments` | `apps:write` | Add env (`production`/`staging`) |
| `POST` | `/api/v1/applications/:id/credentials` | `apps:credentials:manage` | Issue ingestion key → **`key` returned exactly once** (stored SHA-256) |
| `DELETE` | `/api/v1/applications/:id/credentials/:credentialId` | `apps:credentials:manage` | Revoke key |
| `POST` | `/api/v1/applications/:id/deployments` | `apps:write` | Record deployment `{ version, gitSha, changelog }` (feeds RCA) |

### 2.5 Telemetry Ingestion (IngestionKeyGuard)

All return `202 { accepted: n }`. Max 500 points per batch.

| Method | Path | Body |
| :--- | :--- | :--- |
| `POST` | `/api/v1/ingest/metrics` | `{ metrics: [{ name, value, unit?, metricType?: gauge|counter|histogram, serviceName?, environment?, labels?, timestamp? }] }` |
| `POST` | `/api/v1/ingest/logs` | `{ logs: [{ severity: DEBUG…FATAL, message, serviceName?, traceId?, attributes?, timestamp? }] }` — messages scanned for prompt-injection markers |
| `POST` | `/api/v1/ingest/traces` | `{ spans: [{ traceId, spanId, parentSpanId?, serviceName, peerService?, operationName, kind?, statusCode?, startTime, endTime, attributes? }] }` — W3C `traceparent` values accepted |
| `POST` | `/api/v1/ingest/infrastructure` | `{ snapshots: [{ hostName, serviceName, cpuPercent, memoryPercent, diskPercent, containerStatus, … }] }` |

**Example**

```http
POST /api/v1/ingest/metrics
x-ingestion-key: ops_live_demostore_synthetic_local_only_0000000001
Content-Type: application/json

{ "metrics": [ { "name": "http_latency_p95_ms", "value": 64.5, "metricType": "gauge",
                 "serviceName": "demo-store", "labels": { "env": "prod" } } ] }
```

### 2.6 Telemetry Query (JWT + `telemetry:read`)

| Method | Path | Query params | Returns |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/v1/metrics/catalog` | — | Distinct metric names/units/services |
| `GET` | `/api/v1/metrics/query` | `metricName, serviceName, environment, rangeMinutes` | Time series points |
| `GET` | `/api/v1/logs/search` | `severity, serviceName, traceId, search, rangeMinutes, limit` | Matching log rows |
| `GET` | `/api/v1/logs/error-groups` | `rangeMinutes` | Clustered error groups (signature + count) |
| `GET` | `/api/v1/traces/search` | `serviceName, statusCode, rangeMinutes, limit` | Trace summaries (span count, duration) |
| `GET` | `/api/v1/traces/:traceId` | — | Full waterfall (spans ordered, parent/child) |
| `GET` | `/api/v1/dependencies/map` | `rangeMinutes` | Nodes + edges derived from span `peerService` |
| `GET` | `/api/v1/infrastructure/overview` | `rangeMinutes` | Host/container snapshots summary |

### 2.7 Alerts (`alerts:read` / `alerts:write` / `alerts:acknowledge`)

| Method | Path | Perm | Description |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/v1/alerts/rules` | `alerts:read` | List rules |
| `POST` | `/api/v1/alerts/rules` | `alerts:write` | `{ name, ruleType, metricName, operator, threshold, windowSeconds, cooldownSeconds, severity, autoCreateIncident }` |
| `PATCH` | `/api/v1/alerts/rules/:id` | `alerts:write` | Update / enable / disable |
| `GET` | `/api/v1/alerts/events` | `alerts:read` | `?status=FIRING|ACKNOWLEDGED|RESOLVED&severity=…` |
| `POST` | `/api/v1/alerts/events/:id/acknowledge` | `alerts:acknowledge` | Sets MTTA |
| `POST` | `/api/v1/alerts/events/:id/resolve` | `alerts:acknowledge` | Manual resolve |
| `POST` | `/api/v1/alerts/evaluate` | `alerts:write` | Manually run the evaluation worker now (dedup by fingerprint, cooldown, auto-incident) |

### 2.8 Incidents (`incidents:*`)

| Method | Path | Perm | Description |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/v1/incidents` | `incidents:read` | `?status=&severity=&applicationId=`; includes alerts, MTTA/MTTR |
| `POST` | `/api/v1/incidents` | `incidents:write` | Manual incident `{ title, summary, severity, … }` |
| `GET` | `/api/v1/incidents/:id` | `incidents:read` | Detail + timeline + correlated alerts/logs/traces |
| `PATCH` | `/api/v1/incidents/:id` | `incidents:resolve` (status change) | Status transitions `OPEN → INVESTIGATING → MITIGATED → RESOLVED` |
| `POST` | `/api/v1/incidents/:id/notes` | `incidents:write` | Timeline note |
| `POST` | `/api/v1/incidents/:id/assignments` | `incidents:write` | Assign owner (sets MTTA on first ack) |

### 2.9 AI Investigation (`ai:investigate`)

| Method | Path | Description |
| :--- | :--- | :--- |
| `POST` | `/api/v1/incidents/:id/investigate` | Bridges to FastAPI `:8000`; persists `investigation_runs` + `investigation_evidence` + `ai_recommendations` |
| `GET` | `/api/v1/incidents/:id/ai-report` | Latest report for incident (facts/hypotheses/evidence/remediation) |
| `GET` | `/api/v1/ai-investigations` | List runs |
| `GET` | `/api/v1/ai-investigations/:runId` | Run detail incl. 7-agent trace |

**Example — run an investigation**

```http
POST /api/v1/incidents/INC-101-<id>/investigate
Authorization: Bearer <engineer-jwt>
```

```json
{
  "runId": "…",
  "inferenceMode": "deterministic_fallback",
  "confidenceScore": 0.91,
  "agentTrace": [
    { "agent_id": "agent-a-triage", "status": "COMPLETED", "duration_ms": 3.1 },
    { "agent_id": "agent-b-metrics", "status": "COMPLETED", "duration_ms": 4.8 }
  ],
  "verifiedFacts": [ "db_pool_utilization_percent=96.5%", "…1420ms INSERT payment_authorizations" ],
  "promptInjectionDetected": false
}
```

### 2.10 Remediation (`remediation:*`)

| Method | Path | Perm | Description |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/v1/remediation/allowlist` | `remediation:read` | `{ defaultMode: "SIMULATION", actions: [...] }` |
| `GET` | `/api/v1/remediation/requests` | `remediation:read` | `?status=` — with approvals, precondition/health-check JSON |
| `POST` | `/api/v1/remediation/requests` | `remediation:request` | `{ incidentId, actionType∈allowlist, targetService, executionMode, parameters, rationale }` → `201 PENDING_APPROVAL` |
| `POST` | `/api/v1/remediation/requests/:id/decide` | `remediation:approve` | `{ decision: APPROVED\|REJECTED, comment }` → executes allowlisted action, post-health check, resolves incident |
| `POST` | `/api/v1/remediation/requests/:id/rollback` | `remediation:approve` | `SUCCEEDED/FAILED → ROLLED_BACK` |

**Allowlist (`ALLOWLISTED_REMEDIATION_ACTIONS`):** `RESTART_DEMO_SERVICE`, `ROLLBACK_DEMO_DEPLOYMENT`, `DISABLE_UNHEALTHY_INSTANCE`, `RESET_CONNECTION_POOL`, `TRIGGER_DIAGNOSTIC_TASK`. Anything else → `400 Blocked: action is not on allowlist`.

**Example — approve & execute**

```http
POST /api/v1/remediation/requests/<id>/decide
{ "decision": "APPROVED", "comment": "Approved diagnostic probe." }
```

```json
{
  "status": "SUCCEEDED",
  "preconditionCheck": { "passed": true, "checks": [ { "name": "allowlist_verification", "passed": true } ] },
  "executionOutput": { "demoClusterSynchronized": true, "stepsExecuted": ["…"] },
  "postHealthCheck": { "healthy": true, "errorRatePercent": 0.2, "p95LatencyMs": 64.5 }
}
```

### 2.11 Analytics

| Method | Path | Perm | Returns |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/v1/dashboard/overview` | `telemetry:read` | KPI tiles: availability, error budget, P95, open incidents, MTTR, throughput |
| `GET` | `/api/v1/analytics/operational` | `telemetry:read` | Time-bucketed series: latency percentiles, error rate, incident/alert trends, SLO burn |

### 2.12 Audit Trail (`audit:read`)

| Method | Path | Returns |
| :--- | :--- | :--- |
| `GET` | `/api/v1/audit-logs` | `?action=&actorEmail=&limit=` — hash-chained entries |
| `GET` | `/api/v1/audit-logs/verify` | `{ valid, checkedEntries, brokenAt? }` — recomputes SHA-256 chain per tenant |

### 2.13 Demo Chaos Control (`demo:control`)

| Method | Path | Body | Notes |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/v1/demo/scenarios` | — | Current scenario + 7 available scenarios |
| `POST` | `/api/v1/demo/trigger` | `{ scenarioId }` | Enum: `normal`, `latency_spike`, `http_500_storm`, `db_connection_exhaustion`, `memory_pressure`, `service_unavailability`, `dependency_failure` → returns `{ activeScenario, alertsTriggered }` |

### 2.14 Realtime (SSE)

| Method | Path | Notes |
| :--- | :--- | :--- |
| `GET` | `/api/v1/events/stream` | `text/event-stream`; org-scoped events (`incident.created`, `alert.fired`, `remediation.updated`, …). Browser may pass `?access_token=` (EventSource cannot set headers). Reconnect handled by `apps/web/src/lib/api.ts`. |

---

## 3. Error Envelope

```json
{
  "message": "Cross-tenant access denied: not a member of this organisation",
  "error": "Forbidden",
  "statusCode": 403
}
```

Validation failures add `error: "VALIDATION_FAILED"` and an `issues` array (Zod issues with `path`/`message`).

| Code | Meaning |
| :--- | :--- |
| `400` | Zod validation / allowlist block / illegal state transition |
| `401` | Missing/invalid/expired token, revoked session, bad ingestion key |
| `403` | RBAC denial or cross-tenant access (audited) |
| `404` | Resource not found **in this tenant** (never leaks existence across orgs) |
| `409` | Duplicate slug/email/constraint violation |
| `429` | Rate limited (auth endpoints) |

## 4. Rate Limits & Batch Limits

- Telemetry ingest: max **500** items/batch (Zod `.max(500)`).
- Audit list / log search: server-side `limit` caps (150 rows default for logs).
- Auth endpoints: throttled (login/forgot-password) per IP.

## 5. SDK Example (`@opssentinel/config` → `OpsSentinelSDK`)

```ts
import { OpsSentinelSDK } from '@opssentinel/config';

const sdk = new OpsSentinelSDK({
  endpoint: 'http://localhost:4000',
  ingestionKey: 'ops_live_demostore_synthetic_local_only_0000000001',
  serviceName: 'demo-store',
});

await sdk.sendMetrics([{ name: 'http_requests_per_sec', value: 42, metricType: 'counter' }]);
await sdk.sendLogs([{ severity: 'ERROR', message: 'Payment gateway timeout', traceId }]);
await sdk.sendSpans([{ traceId, spanId, operationName: 'POST /checkout', startTime, endTime }]);
```
