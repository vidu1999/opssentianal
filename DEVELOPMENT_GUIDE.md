# OpsSentinel — Development Guide

**Prereqs:** Node.js ≥ 22 (uses built-in `node:sqlite`), npm ≥ 10, Python 3.11 + `venv`, optional Docker for the full Compose stack.

---

## 1. First-Time Setup

```bash
git clone <repo> && cd opssentianal
npm install                          # workspaces: packages/*, apps/api, apps/web, services/*
npm run build                        # shared-types → api-contracts → config → api → web

# Python AI engine
cd apps/ai-engine
python3 -m venv .venv
.venv/bin/pip install -r requirements.txt
.venv/bin/python -m pytest tests -v  # 5 passed expected
cd ../..
```

Copy `.env.example` → `.env` only if you need non-default secrets; defaults work for local SQLite mode.

## 2. Running the Stack

Four processes (open separate terminals or background them):

```bash
# 1) AI engine (:8000)
cd apps/ai-engine && .venv/bin/uvicorn app.main:app --host 0.0.0.0 --port 8000

# 2) Core API (:4000) — auto-creates SQLite DB + seeds demo org on first boot
cd apps/api && node dist/main.js        # or: npm run dev:api (watch mode)

# 3) Demo cluster (:4101-4103 + chaos traffic loop)
npm run dev:demo

# 4) Web dashboard (:3000)
npm run dev:web                         # dev server, or: npm run build && npm run start --workspace=@opssentinel/web
```

Open **http://localhost:3000** and sign in with `admin@opssentinel.local` / `OpsSentinel#2026`.

> All browser traffic uses relative `/api/v1/*` paths proxied by Next.js (ADR-004). Never hardcode `localhost:4000` in frontend code.

## 3. Workspace Layout & Conventions

```
packages/shared-types   # pure types + RBAC matrix + allowlist  (no runtime deps)
packages/api-contracts  # Zod schemas only — single source of request validation
packages/config         # env loader, traceparent utils, OpsSentinelSDK
apps/api                # NestJS modules: common, database, audit, realtime, auth,
                        #   organisations, applications, telemetry, incidents,
                        #   alerts, ai, remediation, analytics, demo
apps/ai-engine          # app/{main,schemas,security,ollama_client,orchestrator}.py
apps/web                # src/app/<route>/page.tsx + src/components + src/lib/api.ts
services/demo-*         # tiny HTTP services instrumented with OpsSentinelSDK
```

### Coding rules

1. **Contracts first** — add/modify Zod schemas in `packages/api-contracts`, export types, then consume in both API (`validateWithZod`) and web. Never duplicate field lists.
2. **RBAC on every tenant route** — `@UseGuards(AuthAndTenantGuard)` + `@RequirePermission('…')`. Forgetting either fails review.
3. **Tenant scoping** — services take `organisationId` from `AuthenticatedPrincipal`, never from user input. Every query includes the tenant predicate.
4. **Parameterised SQL only** — `db.queryAll('… WHERE id = ?', [id])`. No string interpolation into SQL.
5. **Audit state changes** — call `audit.record({...})` for creates/updates/deletes and denials.
6. **TypeScript** — strict mode; no `any` in exported signatures; web components are client components only where they use hooks (`'use client'`).
7. **Python** — Pydantic v2 models in `schemas.py`; agents return structured dicts validated against `AgentStepTrace`; never print raw telemetry into prompts outside sandbox blocks.
8. **Styling** — Tailwind utility classes, dark-first palette (`bg-[#070B14]`, `slate-*`, `sky-*` accents); shared primitives in `src/components/ui/primitives.tsx`.

## 4. Database Work

```bash
# PostgreSQL path (Docker): edit apps/api/prisma/schema.prisma, then
cd apps/api && npx prisma migrate dev --name <change>   # requires DATABASE_URL=postgresql://…
npx prisma generate

# SQLite path: mirror the DDL in apps/api/prisma/migrations/<ts>_init/migration.sql
# and in DatabaseService.ensureSchema() (both engines share statements)
```

- Keep `schema.prisma`, `migration.sql`, and `ensureSchema()` in sync — the E2E suite exercises the SQLite path, CI builds the Prisma path.
- Seed fixtures live in `apps/api/src/database/seed.service.ts`; add new demo data there idempotently.

## 5. Adding a Feature (checklist)

1. **Contract** — Zod schema + response type in `api-contracts`.
2. **Migration** — table/column + index (both engines).
3. **Service** — tenant-scoped CRUD/logic with audit calls.
4. **Controller** — guard + permission + `validateWithZod`.
5. **Tests** — add cases to `apps/api/test/api.spec.ts` (auth negative path included).
6. **UI** — route under `apps/web/src/app/<name>/page.tsx`, wire `apiFetch`, loading/empty/error states, add nav item in `app-shell.tsx`.
7. **Verify** — `npm run typecheck && npm run test && npm run test:e2e`.

## 6. Testing

```bash
npm run test:api     # Jest + Supertest (in-process Nest app, temp SQLite per run)
npm run test:ai      # Pytest (TestClient, no live server needed)
npm run test         # both
npm run test:e2e     # against the RUNNING stack (ports 3000/4000/8000/4101-4103)
npm run test:load    # 500-point concurrent ingest + 18 analytical queries
```

See [TESTING_GUIDE.md](TESTING_GUIDE.md) for what each suite covers.

## 7. Demo Chaos Workflow

1. Sign in as `admin@opssentinel.local` (needs `demo:control`).
2. Use the sidebar **Chaos Control** bar → pick a scenario (e.g. `db_connection_exhaustion`) → Trigger.
3. Observe: demo services start failing, alert rules fire, incident auto-creates, SSE banner updates.
4. Run **AI Investigation** on the incident → review evidence → request remediation → approve.
5. Cluster returns to `normal`; post-health check recorded; audit chain still verifies.

Programmatically: `POST /api/v1/demo/trigger { "scenarioId": "latency_spike" }`.

## 8. Debugging Tips

- **API won't start:** another process on `:4000`, or stale `dist/` → `npm run build:api`.
- **Web 500 on API calls:** `INTERNAL_API_URL` must point at the API (default `http://127.0.0.1:4000`).
- **E2E fails at login:** seed didn't run — delete `apps/api/data/*.db` and restart API once.
- **AI engine tests fail:** recreate venv; tests must pass *without* Ollama (fallback path).
- **Stale demo state after E2E:** the suite restores `scenarioId: "normal"` itself; if killed mid-run, trigger `normal` manually.

## 9. Git Workflow

See [CONTRIBUTING.md](CONTRIBUTING.md). Short version: branch from `main`, conventional commits, `npm run typecheck && npm run test` green before PR.
