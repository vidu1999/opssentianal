# OpsSentinel — Contributing Guide

Thanks for improving OpsSentinel. This document defines the workflow, quality bars, and review expectations for this repository.

---

## 1. Ground Rules

1. **Branch from `main`** — one topic per branch (`feat/<scope>`, `fix/<scope>`, `docs/<scope>`, `test/<scope>`).
2. **Conventional commits** — `feat(telemetry): add exemplar buckets`, `fix(audit): sequence ordering on same-ms writes`, `docs: deployment guide`.
3. **Green before review** — `npm run typecheck && npm run test` must pass locally.
4. **No secrets, no generated bulk** — never commit `.env`, `data/`, `node_modules/`, `.next/`, `.venv/`, or large datasets (see `.gitignore`).
5. **Design decisions go to `DECISIONS.md`** as ADRs — anything with lasting architectural impact (new datastore, auth change, AI behavior change).

## 2. Development Setup

See [DEVELOPMENT_GUIDE.md](DEVELOPMENT_GUIDE.md#1-first-time-setup). Minimum loop:

```bash
npm install && npm run build
npm run typecheck
npm run test          # API (9) + AI (5)
```

For UI/flow changes also run the live suites (start the 4 processes first):

```bash
npm run test:e2e
npm run test:load
```

## 3. Coding Standards

### TypeScript (apps/web, apps/api, packages/*)

- Strict TS; no `any` in exported signatures; prefer branded/new types for IDs at boundaries.
- **Contracts first:** change `packages/api-contracts` Zod schemas, rebuild, then update consumers. API and web must share one definition of every payload.
- NestJS: every tenant route carries `@UseGuards(AuthAndTenantGuard)` + `@RequirePermission(...)`; services receive `organisationId` from the principal, never from raw input.
- SQL is always parameterised; no string-built queries.
- Audit every state change (`audit.record`) including denials.
- Web: client components only where hooks are used; loading/empty/error states on every data view; dark-first Tailwind styling consistent with `src/components/ui/primitives.tsx`.

### Python (apps/ai-engine)

- Pydantic v2 models for all I/O; agents append `AgentStepTrace`; keep `MAX_AGENT_STEPS` discipline.
- Untrusted text passes through `sanitize_untrusted_text`; facts pass `filter_grounded_citations`.
- Tests must pass **without Ollama**.

### Documentation

- Update the relevant guide in the same PR (API surface → `API_DOCUMENTATION.md`, schema → `DATABASE_SCHEMA.md`, new env var → `.env.example` + `DEPLOYMENT_GUIDE.md`).
- Mermaid diagrams must stay valid (GitHub renders them natively).

## 4. Testing Requirements

| Change type | Required tests |
| :--- | :--- |
| New/changed API endpoint | API suite case: happy path **+ negative RBAC/tenant/validation case** |
| Auth/session/RBAC logic | explicit negative tests (401/403/400) |
| AI agent/prompt/citation logic | Pytest case asserting grounding and no fabrication |
| UI flow | `test:e2e` still green; add a check if the flow is security-relevant |
| Performance-sensitive path | `test:load` still within gates |

Run instructions and coverage tables: [TESTING_GUIDE.md](TESTING_GUIDE.md).

## 5. Pull Request Checklist

- [ ] `npm run typecheck` clean
- [ ] `npm run test` green (9 API + 5 AI)
- [ ] `npm run test:e2e` green (if services were touched)
- [ ] New/changed endpoints documented in `API_DOCUMENTATION.md`
- [ ] Schema changes: `schema.prisma` + `migration.sql` + `ensureSchema()` kept in sync
- [ ] `.env.example` updated for new configuration
- [ ] ADR added/updated in `DECISIONS.md` for architectural decisions
- [ ] No secrets, no `data/` artifacts, no unrelated refactors
- [ ] `PROJECT_STATUS.md` / `TASKS.md` / `PROGRESS_LOG.md` updated for tracked work

## 6. Review Standards

Reviewers look for, in order:

1. **Security** — tenant predicate present? permission decorator present? input validated by Zod? secrets handled (hash at rest, shown once)?
2. **Correctness** — negative paths tested; error envelopes consistent; no silent catches that hide failures.
3. **Consistency** — contracts shared, naming matches existing modules, audit events follow the action verb convention (`resource.verb`).
4. **Scope** — PR does one thing; generated/build output excluded.
5. **Docs/diagrams** — match the code that shipped.

## 7. Issue & Defect Workflow

- Bugs → `BUGS.md` table row (`BUG-0xx`, phase, severity, component, root cause, resolution, status) **and** a fix PR referencing the ID.
- Verified fixes only get `RESOLVED & VERIFIED` once a test reproduces then passes.
- Regressions get a dedicated test in the same PR as the fix (see `BUG-001` → audit `sequence_num` test).

## 8. Commit & PR Template

```
feat(<area>): <imperative summary>

<body: why + how, linked task/bug id>

Refs: TASK-0xx / BUG-0xx
```

PR description: what changed, why, how verified (paste suite outputs), screenshots for UI.

## 9. Release Flow

1. All suites green on `main`.
2. Update `CHANGELOG.md` (Keep a Changelog format).
3. Tag `vX.Y.Z`; CI re-runs build/test jobs.
4. For demos: `docker compose --profile demo --profile observability up -d --build`.

## 10. License & Data

All seeded orgs, users, keys, and telemetry are synthetic fixtures. Do not commit real customer data, real ingestion keys, or personal information of any kind.
