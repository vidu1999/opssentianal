# OpsSentinel — Troubleshooting

Quick diagnosis table first, then per-component runbooks.

---

## 1. Quick Diagnosis

| Symptom | Most likely cause | Fix |
| :--- | :--- | :--- |
| Dashboard loads but every API call 500s | Core API down or wrong `INTERNAL_API_URL` | Restart API; check `apps/web` rewrite target `http://127.0.0.1:4000` |
| `401 Invalid or expired authentication token` | JWT secret mismatch between restarts, or revoked session | Use matching `JWT_ACCESS_SECRET`; re-login |
| `401 Valid ingestion credential (ops_live_*) is required` | Wrong/missing `x-ingestion-key` header | Use seeded demo keys (see README) or issue one in `/applications` |
| `403 Cross-tenant access denied` | `x-org-id` for an org you're not in | Remove header or switch org in UI (expected security behavior) |
| `400 VALIDATION_FAILED` | Body doesn't match Zod contract (e.g. `metricType: "GAUGE"` must be `"gauge"`) | Read `message`/`issues`; align with `packages/api-contracts` |
| E2E fails at step 3 (login) | DB seeded with different password / seed skipped | Delete `apps/api/data/*.db`, restart API once |
| E2E connection refused | One of the 4 processes died | Restart per DEVELOPMENT_GUIDE §2 |
| Load benchmark 400 on ingest | Batch >500 items or schema drift | Keep payload ≤500 points, fields per `MetricPointInputSchema` |
| `test:api` audit verify `valid:false` | Chain ordering regression (`sequence_num`) | Ensure `audit.service.ts` orders by `sequence_num` (BUG-001) |
| Pytest import/`httpx` errors | Broken venv | `rm -rf apps/ai-engine/.venv && recreate` (TESTING_GUIDE) |
| Port already in use | Stale process | `lsof -i :4000` (etc.), kill, restart |
| Next build fails on Node < 22 | `node:sqlite` / engine requirement | Use Node 22+ (`node -v`) |
| AI run returns `deterministic_fallback` | Ollama not running — **this is by design** | Start Ollama (`--profile ollama`) or accept fallback output |
| UI shows no live updates | SSE blocked/reconnecting | Check `/api/v1/events/stream` manually; proxy may buffer SSE |
| Demo chaos won't trigger | Not `demo:control` role | Use `admin@opssentinel.local` |
| Compose OOM / containers restarting | Host under 16 GB or limits too low | Check `docker compose ps`; raise `mem_limit` cautiously |
| Grafana dashboard missing | provisioning path/mount | Verify `dashboards.yml` + `./infrastructure/grafana/dashboards` mount |
| Postgres mode fails to start | `prisma migrate` not run / wrong `DATABASE_URL` | `npx prisma migrate deploy` in `apps/api` |

---

## 2. Core API (`apps/api`, :4000)

**Boot log essentials** — healthy start shows:

```
[Nest] … RoutesResolver … mapped routes
[Nest] Nest application successfully started
[OpsSentinel API] Listening on http://0.0.0.0:4000
```

| Problem | Diagnosis | Resolution |
| :--- | :--- | :--- |
| Exits immediately | `dist/` stale or TS errors | `npm run build:api` |
| SQLite `SQLITE_BUSY` | second writer on same DB file | only one API instance per DB file (WAL, single process) |
| Seed didn't run | `users` table non-empty or `SKIP_SEED=true` | delete `apps/api/data/*.db` for a clean reseed |
| Wrong port | `PORT` env | default 4000; ensure preview maps correctly |
| 500 on specific route | check Nest log stack; often missing permission decorator | add `@UseGuards` + `@RequirePermission` |

**Manual probes**

```bash
curl -s localhost:4000/api/v1/health
curl -s localhost:4000/metrics | head
curl -s -X POST localhost:4000/api/v1/auth/login -H 'Content-Type: application/json' \
  -d '{"email":"admin@opssentinel.local","password":"OpsSentinel#2026"}'
```

## 3. Web Dashboard (`apps/web`, :3000)

| Problem | Diagnosis | Resolution |
| :--- | :---| :---|
| Infinite "Initialising…" | auth/me failing | open devtools → `/api/v1/auth/me`; fix API/proxy |
| API 404 through proxy | rewrite config missing | check `next.config.mjs` rewrites for `/api/v1/:path*` and `/prometheus-metrics` |
| Hydration warnings | server/client render mismatch | keep initial data behind `useQuery` loading gates |
| Stale data after actions | React Query cache | queries invalidate via `invalidateQueries()` — ensure mutations await it |
| Build fails | type error | `npm run typecheck --workspace=@opssentianal/web` |

## 4. AI Engine (`apps/ai-engine`, :8000)

```bash
curl -s localhost:8000/health
curl -s localhost:8000/api/v1/models/status   # {"available": false} is OK without Ollama
```

| Problem | Diagnosis | Resolution |
| :--- | :--- | :---|
| Uvicorn won't start | venv missing packages | recreate venv, `pip install -r requirements.txt` |
| Investigate 500 | bundle schema mismatch | validate body against `IncidentEvidenceBundle` (Pydantic error in log) |
| Runs always fallback | Ollama down/slow >8s | start Ollama or lower expectations — output schema identical |
| Injection flag always true | noisy log content | inspect `injection_notes` in response; tune `INJECTION_PATTERNS` carefully |
| Slow runs | Ollama first-token latency | pre-pull models; reduce bundle window |

## 5. Demo Cluster (:4101-4103)

| Problem | Diagnosis | Resolution |
| :--- | :---| :---|
| Services up but no telemetry | ingestion key mismatch | keys are seeded per service (README table); `lastTelemetryAt` updates only on accepted ingest |
| Checkout returns 5xx forever | stuck chaos scenario | `POST /api/v1/demo/trigger {"scenarioId":"normal"}` or `POST :4101/internal/chaos {"scenarioId":"normal"}` |
| Traffic loop stopped | script exited | `npm run dev:demo` |
| Traces missing links | missing `traceparent` header propagation | ensure demo services forward headers between hops |

## 6. Tests

| Suite fails | First step |
| :--- | :---|
| `test:api` | read failing assertion; run single file: `cd apps/api && npx jest --runInBand test/api.spec.ts` |
| `test:ai` | `cd apps/ai-engine && .venv/bin/pytest tests -v -x` |
| `test:e2e` | confirm all 4 processes, then rerun — suite prints `[PASS]` per section to localize failure |
| `test:load` | confirm API on :4000 and valid login; check ingest contract |

## 7. Docker Compose

```bash
docker compose ps                # all services healthy?
docker compose logs -f api       # API logs
docker compose logs grafana      # provisioning errors
docker compose --profile observability up -d   # profile services missing?
```

| Problem | Resolution |
| :--- | :---|
| `grafana` dashboard absent | mount path `./infrastructure/grafana/dashboards` must exist; restart container |
| Prometheus "connection refused" to targets | target URLs use in-Compose DNS (`api:4000`), not `localhost` |
| Container restarting (OOM) | raise host free RAM or lower workload; limits are intentional |
| Postgres auth failed | `POSTGRES_PASSWORD` env must match `DATABASE_URL` |

## 8. Database

```bash
# SQLite quick look (dev)
sqlite3 apps/api/data/opssentinel.db "SELECT COUNT(*) FROM users;"
sqlite3 apps/api/data/opssentinel.db "PRAGMA integrity_check;"

# Audit chain
curl -s -H "Authorization: Bearer $T" localhost:4000/api/v1/audit-logs/verify
```

| Problem | Resolution |
| :--- | :---|
| `SQLITE_CORRUPT` | stop API, move DB aside, restart to reseed (dev data only) |
| Migration drift (Postgres) | `npx prisma migrate deploy`; never hand-edit applied migrations |
| Disk growth | retention pruning runs on schedule; lower org retention days in Settings |

## 9. Getting Help

1. Capture: `docker compose ps` (or process list), failing command + exit code, last 50 log lines.
2. Check [TESTING_GUIDE.md §8](TESTING_GUIDE.md#8-troubleshooting-failures) for suite-specific causes.
3. Confirm environment: Node ≥22, Python 3.11, free ports 3000/4000/8000/4101-4103.
