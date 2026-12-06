# OpsSentinel — Testing Guide

Five suites cover unit, integration, live end-to-end, AI-engine, and performance verification.

| Command | Stack required | Result (2026-12-05) |
| :--- | :--- | :--- |
| `npm run test:api` | none (in-process Nest + temp SQLite) | ✅ 9/9 |
| `npm run test:ai` | none (FastAPI TestClient; no Ollama needed) | ✅ 5/5 |
| `npm run test` | none | ✅ both of the above |
| `npm run test:e2e` | **live** :3000 :4000 :8000 :4101-4103 | ✅ 10/10 checks |
| `npm run test:load` | **live** :4000 | ✅ passed |
| `npm run typecheck` | none | ✅ packages + api + web clean |

---

## 1. API Suite — `apps/api/test/api.spec.ts` (Jest + Supertest)

Runs with `--runInBand` against an in-process Nest app (`NODE_OPTIONS='--no-warnings'`). Fresh SQLite database per run; no port binding.

| # | Test | What it proves |
| :--- | :--- | :--- |
| 1 | Health & Prometheus exposition | `/api/v1/health` + `/metrics` respond, `opssentinel_api_up` present |
| 2 | Weak-password rejection | Zod password policy → `400` on register (negative validation) |
| 3 | Two-tenant registration | Tenant A & B each get isolated workspaces/memberships |
| 4 | Refresh rotation + replay theft | Stolen old refresh token → `401` **and full token-family revocation** |
| 5 | Ingestion key lifecycle | One-time `ops_live_*` issuance, SHA-256 at rest, key from Tenant B cannot read/ingest Tenant A |
| 6 | RBAC matrix | ORG_OWNER / ENGINEER / VIEWER permission boundaries incl. `403` for VIEWER writes |
| 7 | Telemetry ingestion & graph | metrics/logs (prompt-injection flag)/traces accepted; dependency map built from spans |
| 8 | Alert → incident → AI → remediation gate | Rule evaluation with fingerprint dedup, auto-incident, AI run, remediation blocked until human approval |
| 9 | Analytics + audit chain | Operational analytics respond; SHA-256 chain `valid: true` after mixed writes (regression for BUG-001) |

```bash
npm run test:api
# Test Suites: 1 passed — Tests: 9 passed
```

## 2. AI Engine Suite — `apps/ai-engine/tests/test_ai_engine.py` (Pytest)

Uses FastAPI `TestClient`; **must pass with Ollama offline** (fallback path is the default sandbox mode).

| Test | What it proves |
| :--- | :--- |
| `test_health_endpoint` | `/health` returns service metadata |
| `test_models_status_graceful_when_ollama_offline` | `/api/v1/models/status` degrades cleanly, no exception |
| `test_db_exhaustion_investigation_produces_grounded_facts_and_allowlisted_remediation` | Full 7-agent run on a pool-exhaustion bundle: every fact cites real evidence; only allowlisted remediation proposed; confidence + agent trace present |
| `test_prompt_injection_in_logs_is_detected_and_neutralized` | Injection markers in log evidence flagged (`prompt_injection_detected`), sanitized, never treated as instructions |
| `test_sparse_evidence_explicitly_reports_insufficient_evidence_without_fabrication` | Empty bundle → honest `unknown_factors`, zero invented facts |

```bash
npm run test:ai        # or: apps/ai-engine/.venv/bin/pytest apps/ai-engine/tests -v
# 5 passed
```

## 3. Live End-to-End Suite — `tests/e2e-workflow.test.ts`

Drives the **running stack** through the public surface (dashboard proxy `:3000` and API `:4000`), exactly as a user would.

```bash
# requires all four processes up
npm run test:e2e
```

| Check | Assertion highlights |
| :--- | :--- |
| 1. UI routes | all 20 public+app routes return HTTP 200 from Next.js |
| 2. Health & metrics | Core API + AI engine health; `/prometheus-metrics` exposes `opssentinel_api_up 1` and latency gauges |
| 3. Auth | admin/sre/viewer logins issue JWTs with correct roles |
| 4. RBAC | VIEWER write attempt → `403` |
| 5. Tenant isolation | Org-B token + Org-A `x-org-id` **and** `X-Organisation-Id` → `403` (header spoofing both spellings) |
| 6. Chaos + traces | trigger `db_connection_exhaustion`, real checkout traffic across 4101→4102→4103, restore `normal`; W3C trace captured |
| 7. Dependency/analytics | observed dependency map, trace waterfall, operational analytics return populated data |
| 8. AI pipeline | live `POST /incidents/:id/investigate` → FastAPI 7-agent run completes with grounded facts |
| 9. Remediation | create diagnostic request → admin approve → `SUCCEEDED` with `preconditionCheck.passed` + `postHealthCheck.healthy` |
| 10. Audit chain | `GET /audit-logs/verify` → `valid: true`, ≥ 5 entries |

The suite **self-heals**: it restores the demo cluster to `normal` before finishing, so the live preview stays healthy.

## 4. Load & Latency Benchmark — `tests/load-benchmark.ts`

```bash
npm run test:load
```

- **Ingest phase:** 20 concurrent batches × 25 metric points (500 total) → `202` each; reports total ms, throughput (samples/s), P50/P95 batch latency.
- **Query phase:** 18 analytical queries (catalog, metrics, logs, traces, dependency map, analytics…) → reports P50/P95/P99.

Reference result (sandbox, SQLite WAL): **500 points in 86 ms ≈ 5,791 samples/s; query P50 24 ms / P95 51 ms.**

Acceptance gates: ingest `202` for every batch; no query > 1 s; exit code 0.

## 5. Typecheck / Build Gates

```bash
npm run typecheck   # build:packages + tsc --noEmit (api, web)
npm run build       # packages → api → web (next build: 24 routes, 0 warnings)
```

## 6. CI Mapping (`.github/workflows/ci.yml`)

| Job | Steps |
| :--- | :--- |
| `node-quality-and-tests` | Node 22 → install → `build:packages` + `build:api` → `test:api` → `build:web` |
| `python-ai-engine-tests` | Python 3.11 → `pip install -r requirements.txt` → `pytest apps/ai-engine/tests -v` |

E2E and load suites are intentionally **not** in CI (they need the full live stack); run them as a pre-release gate.

## 7. Writing New Tests

**API test** (in `apps/api/test/api.spec.ts`): the harness exposes `app` (Nest), helper login/register utilities, and a fresh DB. Always assert **negative paths** (403/400), not just happy paths.

**AI test**: build a minimal `IncidentEvidenceBundle` fixture; assert on `verified_facts[].evidence_refs`, `prompt_injection_detected`, and absence of fabricated IDs.

**E2E**: add a numbered section printing `[PASS] …`; use `assert` from `node:assert/strict`; restore any mutated demo state before exit.

## 8. Troubleshooting Failures

| Symptom | Likely cause | Fix |
| :--- | :--- | :--- |
| `test:e2e` 401 at step 3 | API restarted without seed / wrong DB | restart API once (auto-seed) or check `apps/api/data/` |
| `test:e2e` connection refused | a process down | restart the 4 processes (see DEVELOPMENT_GUIDE §2) |
| `test:load` 400 on ingest | contract drift (`metricType` casing, unknown fields) | keep benchmark payload aligned with `MetricPointInputSchema` |
| `test:api` audit verify false | chain ordering regression | ensure `sequence_num` monotonic ordering in `audit.service.ts` |
| Pytest import errors | venv missing | recreate `apps/ai-engine/.venv` |
