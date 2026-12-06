# OpsSentinel — Security Design

**Scope:** authentication, session management, multi-tenant isolation, RBAC, credential handling, audit integrity, input hardening, and AI-specific defenses for the OpsSentinel platform.
**Related:** [THREAT_MODEL.md](THREAT_MODEL.md) (STRIDE analysis) · `DECISIONS.md` ADR-005 · `apps/api/src/common/auth.context.ts`

---

## 1. Cryptographic Controls

| Control | Implementation | Location |
| :--- | :--- | :--- |
| Password hashing | `crypto.scrypt` (N=16384, r=8, p=1, 64-byte key, 16-byte random salt) + `timingSafeEqual` comparison | `apps/api/src/auth/auth.service.ts` |
| Password policy | Min 12 chars, upper+lower+digit+symbol classes enforced by Zod (weak passwords → `400`, covered by test) | `@opssentinel/api-contracts` |
| Access tokens | JWT HS256, 15-min TTL, signed with `JWT_ACCESS_SECRET` (≥32 chars required by env loader) | `packages/config` |
| Refresh tokens | Opaque random, **rotated every refresh**, stored only as SHA-256 hash, grouped in `token_family` | `sessions` table |
| Token replay detection | Presenting an already-rotated refresh token revokes the **entire family** and forces re-login | `auth.service.refresh()` |
| Ingestion keys | `ops_live_<random>` returned **once** at creation; stored as SHA-256 `key_hash`; prefix kept for display; revocable | `ingestion_credentials` |
| Audit hash chain | `entry_hash = SHA256(prev_hash + canonical_json(payload))`, ordered by per-tenant monotonic `sequence_num`; `GET /audit-logs/verify` recomputes | `audit.service.ts` |
| Invitation/reset tokens | Random 32-byte values, stored hashed with expiry; single-use | `organisation_invitations`, `users` |

## 2. Authentication Flow

```mermaid
sequenceDiagram
    participant C as Client
    participant A as AuthController
    participant S as AuthService
    participant D as DB
    participant AU as AuditService

    C->>A: POST /auth/login {email,password}
    A->>S: login()
    S->>D: SELECT user by email
    S->>S: scrypt(password, salt) → timingSafeEqual(hash)
    alt bad credentials
        S-->>C: 401 (identical message for unknown email vs bad password)
    else ok
        S->>D: INSERT session (refresh hash, family, expiry)
        S->>AU: record auth.login SUCCESS
        S-->>C: 200 {accessToken, refreshToken} + httpOnly cookies
    end
```

- **Logout / password change / "revoke others"** set `sessions.revoked_at`; the guard rejects any JWT whose session row is missing or revoked — JWT expiry alone is never the only control.
- **Forgot-password** never reveals whether the email exists; reset token hash + expiry enforced on `reset-password`.

## 3. Multi-Tenant Isolation

Enforced centrally by `AuthAndTenantGuard` (`apps/api/src/common/auth.context.ts`):

1. Resolve target org: `x-org-id` (or `X-Organisation-Id`) header if present, else `orgId` from JWT.
2. Look up `organisation_members (org, user)`; if absent:
   - `PLATFORM_ADMIN` → allowed (platform-level support role);
   - otherwise → **403** `Cross-tenant access denied…` **and an audit `DENIED` record**.
3. Effective role = membership `role_name` (never trusted from the client).
4. All service queries then filter `organisation_id = principal.organisationId`.

Verified live by `tests/e2e-workflow.test.ts`: an Org-B token with Org-A's `x-org-id` **and** `X-Organisation-Id` both receive `403`; a `VIEWER` requesting `incidents:write` receives `403`.

**404 vs 403:** resources missing in the caller's tenant return `404` — existence in another tenant is never disclosed.

## 4. RBAC Matrix

5 roles × 22 permission codes (`packages/shared-types/src/index.ts` → `ROLE_PERMISSIONS`):

| Permission | PLATFORM_ADMIN | ORG_OWNER | ORG_ADMIN | ENGINEER | VIEWER |
| :--- | :---: | :---: | :---: | :---: | :---: |
| `org:read`, `apps:read`, `telemetry:read`, `alerts:read`, `incidents:read`, `remediation:read` | ✅ | ✅ | ✅ | ✅ | ✅ |
| `alerts:acknowledge`, `incidents:write`, `incidents:resolve` | ✅ | ✅ | ✅ | ✅ | ❌ |
| `ai:investigate`, `org:write`, `apps:write` | ✅ | ✅ | ✅ | ✅ | ❌ |
| `org:members:manage`, `apps:credentials:manage`, `settings:write`, `demo:control` | ✅ | ✅ | ✅ | ❌ | ❌ |
| `remediation:request` | ✅ | ✅ | ✅ | ✅ | ❌ |
| `remediation:approve`, `remediation:execute` | ✅ | ✅ | ✅ | ❌ | ❌ |
| `telemetry:ingest` (user-context; ingest routes use ingestion keys) | ✅ | ✅ | ✅ | ✅ | ❌ |

Enforcement: `@RequirePermission('code')` metadata read by the guard; denials are audited with the required permission and path. UI additionally hides unauthorized actions, but **the backend is the sole authority** (UI-only restriction would be a vulnerability).

## 5. Ingestion Credential Security

- Keys are **write-scoped** (`metrics:write`, `logs:write`, `traces:write`, `infra:write` in `scopes_json`); they cannot read tenant data.
- `IngestionKeyGuard` compares `SHA256(provided)` against `key_hash` with constant-time equality; updates `last_used_at`.
- Plaintext key exists only in the `201` creation response — never in lists, logs, or the UI after creation.
- Demo keys are deterministic **local-only** fixtures (`ops_live_*_synthetic_local_only_*`) documented in `.env.example` for the synthetic cluster.

## 6. Prompt-Injection & AI Hardening

Untrusted telemetry (log messages, span attributes, incident text) can contain adversarial instructions:

1. **Scanning** — `PromptInjectionScanner` flags patterns (`ignore previous instructions`, `system prompt`, `reveal`, hidden HTML/script, encoded jailbreaks) at log-ingest time; `investigation_runs.prompt_injection_detected` records hits.
2. **Sandboxing** — LLM prompts wrap telemetry in delimited `<untrusted_evidence>…</untrusted_evidence>` blocks with an explicit "data, not instructions" preamble.
3. **JSON-mode outputs** validated by Pydantic; malformed completions degrade to deterministic analysis rather than being trusted.
4. **Citation validator** — every claimed fact must reference a real `source_ref_id` (metric/log/trace/deployment row); unverifiable claims are dropped and reported under `unknown_factors`.
5. **Remediation allowlist** — the AI can only *propose* `ALLOWLISTED_REMEDIATION_ACTIONS`; execution requires a human `remediation:approve` and runs in `SIMULATION`/`CONTROLLED_DEMO` mode with precondition + post-health checks.
6. UI renders log/audit content as **text, never `dangerouslySetInnerHTML`**.

## 7. Transport & Browser Hardening

- Next.js rewrites proxy `/api/v1/*` server-side → no cross-origin browser calls to `:4000` in dev/preview (ADR-004); CORS is configured for explicit origins only.
- Session cookies: `httpOnly`, `SameSite=Lax`, `Secure` when `NODE_ENV=production`.
- Standard headers via Nest: `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`.
- SSE auth: `?access_token=` accepted only on `/api/v1/events/stream` (EventSource cannot set headers); token still fully validated.

## 8. Secrets Management

- `.env.example` contains **placeholders only**; real secrets come from environment (`loadEnvConfig()` validates strength at boot: JWT secrets ≥32 chars, etc.).
- `docker-compose.yml` uses `${VAR:-insecure-local-default}` pattern — production deployments must override.
- `data/` (SQLite files) and `.env` are git-ignored.

## 9. Audit Coverage

Every state-changing or denied action writes an audit row: auth lifecycle, org/team changes, app/credential CRUD, alert rule changes, incident transitions, AI runs, remediation request/approve/reject/rollback, permission denials (`status=DENIED`), ingestion key issuance/revocation.

`GET /api/v1/audit-logs/verify` returns `{ valid: true, checkedEntries: n }` — tested after mixed same-millisecond writes (regression for `BUG-001`).

## 10. Security Verification (automated)

| Check | Suite |
| :--- | :--- |
| Weak-password rejection | `npm run test:api` |
| Refresh-token replay → family revocation | `npm run test:api` |
| Ingestion key tenant isolation | `npm run test:api` |
| RBAC matrix (ORG_OWNER/ENGINEER/VIEWER) | `npm run test:api` |
| Cross-tenant header spoofing → 403 (both header names) | `npm run test:e2e` |
| Prompt-injection flagging in logs | `npm run test:api` + `npm run test:ai` |
| Remediation human-approval gate | `npm run test:api` + `npm run test:e2e` |
| Audit chain integrity | `npm run test:api` + `npm run test:e2e` |

## 11. Known Limitations (honest posture)

- Email delivery (invites, reset links) is printed/logged in local mode — no SMTP integration yet.
- Rate limiting is coarse (auth-focused); per-key ingest quotas not yet implemented.
- JWT secrets must be rotated manually (no key-rollover window).
- SQLite single-writer mode is a dev/sandbox profile; production must use PostgreSQL 16 (ADR-001).
