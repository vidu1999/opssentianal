# OpsSentinel — Observability Guide

How telemetry flows into OpsSentinel, how it is stored, and how to operate the optional Prometheus/Loki/Tempo/Grafana federation layer.

---

## 1. Pipeline Overview

```mermaid
flowchart LR
    subgraph Sources
        SDK["OpsSentinelSDK<br/>(demo-* services)"]
        OTLP["OTLP exporters / agents"]
        TRAFFIC[Chaos traffic loop]
    end
    subgraph Ingest["Core API — /api/v1/ingest/* (key-gated)"]
        M[metrics]
        L[logs + injection scan]
        T[traces + traceparent]
        I[infrastructure]
    end
    subgraph Local["Local TSDB (always on, ADR-002)"]
        TM[(telemetry_metrics)]
        TL[(telemetry_logs)]
        TT[(telemetry_spans)]
        TI[(infrastructure_snapshots)]
    end
    subgraph Serve["Serving"]
        Q[Query APIs]
        PX[Prometheus /metrics]
        SSE[SSE /events/stream]
        AN[Analytics]
    end
    subgraph Fed["Optional federation (Compose profile: observability)"]
        OC[OTel Collector] --> PROM[Prometheus :9090]
        OC --> LOKI[Loki :3100]
        OC --> TEMPO[Tempo :3200]
        PROM & LOKI & TEMPO --> GRAF[Grafana :3001 + dashboards]
    end
    SDK & OTLP --> M & L & T & I
    TRAFFIC --> SDK
    M --> TM & PX
    L --> TL
    T --> TT
    I --> TI
    TM & TL & TT & TI --> Q & AN
    TT -->|peer edges| DEP[(dependency map)]
    TM -->|optional remote write| OC
    Q --> SSE
```

**Invariant:** every dashboard feature works with the observability containers **stopped** — the local store is authoritative; federation is for long-term retention and Grafana.

## 2. Signal Reference

### 2.1 Metrics

- Ingest: `POST /api/v1/ingest/metrics` — `{ name, value, unit, metricType ∈ gauge|counter|histogram, serviceName, environment, labels, timestamp }`, ≤500/batch.
- Well-known names produced by the demo cluster & remediation health checks:
  `http_requests_per_sec`, `http_latency_p95_ms`, `http_error_rate_percent`, `db_pool_utilization_percent`, `container_memory_percent`, `service_availability_percent`.
- Prometheus exposition `GET /metrics` renders `opssentinel_<metric_name>{service,environment}` averages over a 5-minute window plus `opssentinel_api_up`.

### 2.2 Logs

- Ingest: `POST /api/v1/ingest/logs` — severity `DEBUG…FATAL`, optional `traceId`/`spanId`/`correlationId`.
- **Prompt-injection scanning at ingest:** suspicious directives flagged and neutralized; surfaced in `/api/v1/logs/error-groups` and AI runs.
- Query: `/api/v1/logs/search` (filter by severity/service/trace/free text) and `/api/v1/logs/error-groups` (clustered signatures).

### 2.3 Traces

- Ingest: `POST /api/v1/ingest/traces` — W3C `traceparent` compatible (`traceId`, `spanId`, `parentSpanId`, `peerService`, `operationName`, `kind`, `statusCode`, timings).
- Query: `/api/v1/traces/search` (summaries) → `/api/v1/traces/:traceId` (waterfall).
- **Dependency map:** `GET /api/v1/dependencies/map` derives nodes/edges from `peer_service` relationships in the window — no separate graph table.

### 2.4 Infrastructure

- Ingest: `POST /api/v1/ingest/infrastructure` — CPU/memory/disk %, container status, uptime.
- Query: `/api/v1/infrastructure/overview`.

## 3. Retention

Per-organisation settings on `organisations` (defaults): **metrics 7 d, logs 14 d, traces 7 d**. The API prunes on a background interval; Prometheus/Loki/Tempo retention is configured in their respective YAMLs (see `infrastructure/`).

## 4. Alert Rules

### 4.1 In-product rules (`alert_rules` table)

Configured in UI `/alerts` or `POST /api/v1/alerts/rules`:

| Field | Notes |
| :--- | :--- |
| `ruleType` | threshold / error-rate / latency / resource class |
| `metricName`, `operator`, `threshold` | compared over `windowSeconds` |
| `cooldownSeconds` | suppression after fire (default 180 s) |
| `severity` | `SEV1_CRITICAL` … `SEV4_LOW` |
| `autoCreateIncident` | links `alert_events.incident_id`, seeds incident timeline |

Evaluation: `POST /api/v1/alerts/evaluate` (manual/CI) or the background worker. **Fingerprint dedup** (`fingerprint` unique index) increments `occurrences` instead of spamming; first fire → auto-incident when enabled; ack sets MTTA, resolve sets status.

Seeded demo rules: High HTTP 5xx Error Rate, Elevated P95 Latency, DB Pool Saturation, Container Memory Pressure, Service Availability Breach.

### 4.2 Prometheus alerting (`infrastructure/prometheus/alert_rules.yml`)

Mirrors product rules for the federation layer: `HighHttpErrorRate` (>5% for 1m, SEV1), `ElevatedP95Latency` (>500 ms for 2m, SEV2), `ContainerMemoryPressure` (>88%), plus availability rules. Loaded automatically by the Prometheus container.

## 5. Grafana

Provisioned by `infrastructure/grafana/`:

| File | Purpose |
| :--- | :--- |
| `provisioning/datasources/datasources.yaml` | Prometheus, Loki (traceID derived field → Tempo), Tempo (tracesToLogs → Loki) |
| `provisioning/dashboards/dashboards.yml` | File provider → `/etc/grafana/dashboards`, folder **OpsSentinel**, 30 s refresh, UI edits allowed |
| `dashboards/opssentinel-overview.json` | **OpsSentinel — Service Reliability Overview** (uid `opssentinel-overview`) |

Dashboard panels: API Health · Min Availability · Worst P95 · Max Error Rate · Peak Memory (stats) · P95 by Service · Error Rate & DB Pool · Throughput · Container Memory · Loki error logs · Platform status.

Mounts (docker-compose): `./infrastructure/grafana/provisioning → /etc/grafana/provisioning:ro`, `./infrastructure/grafana/dashboards → /etc/grafana/dashboards:ro`.

```bash
docker compose --profile observability up -d grafana
# → http://localhost:3001  (admin / GRAFANA_PASSWORD)
```

## 6. OpenTelemetry Collector

`infrastructure/otel/otel-collector-config.yaml` receives OTLP (gRPC 4317 / HTTP 4318) from instrumented apps and exports to Prometheus (remote-write/scrape), Loki, and Tempo. Memory-limited to 256 MB in Compose.

Point any OTel SDK at it:

```
OTEL_EXPORTER_OTLP_ENDPOINT=http://localhost:4318
```

…or bypass the collector and post straight to OpsSentinel ingest endpoints with an ingestion key (the demo services do this via `OpsSentinelSDK`).

## 7. Realtime Updates

`GET /api/v1/events/stream` (SSE) broadcasts org-scoped events: `alert.fired`, `incident.created`, `incident.updated`, `remediation.updated`, telemetry heartbeats. The web client (`src/lib/api.ts`) auto-reconnects with `?access_token=`.

## 8. Operating the Stack

| Task | Command |
| :--- | :--- |
| Start everything | `docker compose --profile demo --profile observability up -d` |
| Scrape health | `curl localhost:4000/metrics \| grep opssentinel_api_up` |
| Check alert rules loaded | `curl localhost:9090/api/v1/rules` |
| Verify audit chain | `curl -H "Authorization: Bearer $T" localhost:4000/api/v1/audit-logs/verify` |
| Dashboard KPIs | `GET /api/v1/dashboard/overview` (availability, error budget, P95, MTTR) |

## 9. SLO & Error Budget

`analytics/operational` computes availability %, error budget remaining, avg/P95/P99 latency, throughput, and incident/alert trends from the local store; the dashboard `/analytics` renders them. Product SLO defaults: 99.9% availability, 5% error-rate budget, P95 < 500 ms (mirrored by Prometheus rules).

## 10. Troubleshooting Signals

| Symptom | Check |
| :--- | :--- |
| Empty charts | demo traffic loop running? `lastTelemetryAt` on `/applications` |
| Grafana "No data" | datasource URL `http://prometheus:9090` (in-Compose DNS), profile `observability` active |
| Alerts not firing | `POST /alerts/evaluate`; `enabled=true`; within cooldown |
| Trace waterfall broken | spans missing `parentSpanId`; check SDK context propagation |
| SSE not updating | proxy buffering — ensure `X-Accel-Buffering: no` / direct API access |

More in [TROUBLESHOOTING.md](TROUBLESHOOTING.md).
