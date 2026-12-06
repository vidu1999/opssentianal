# OpsSentinel — AI Investigation Engine Design

**Location:** `apps/ai-engine` · **Stack:** Python 3.11, FastAPI, Pydantic v2, httpx (async), optional local Ollama.
**Port:** `8000` · **Entry:** `POST /api/v1/investigate` (evidence bundle in → structured report out)
**Design ADR:** ADR-003 — separate Python service, Ollama + deterministic fallback, anti-hallucination grounding.

---

## 1. Principles

1. **Facts ≠ hypotheses.** Every output row is typed: `VerifiedFact` (must cite evidence), `RootCauseHypothesis` (ranked, with confidence), `unknown_factors` (explicit gaps).
2. **No fabrication.** A fact is only emitted if its `evidence_refs` resolve to real IDs from the incoming bundle — enforced by `filter_grounded_citations()`.
3. **Telemetry is data, not instructions.** All untrusted text is sanitized (`sanitize_untrusted_text`) and, when an LLM is used, wrapped in `<untrusted_evidence>` blocks.
4. **Bounded work.** `MAX_AGENT_STEPS = 7`, per-agent timing, token budget, and an 8 s default LLM timeout (`AI_TIMEOUT_SECONDS`).
5. **Graceful degradation.** Ollama offline/timeouts → `inference_mode: "deterministic_fallback"` with the same output schema and honest confidence scoring.

## 2. The Seven Specialist Agents

| ID | Agent | Responsibility | Inputs | Outputs |
| :--- | :--- | :--- | :--- | :--- |
| **A** | Incident Triage Agent | Sanitize incident metadata, classify severity, enumerate affected services | title, summary, alerts, deployments | severity assessment, affected-service set, alert/deploy evidence |
| **B** | Metrics Investigation Agent | Detect anomalous metric series vs baselines | `metrics_anomalies` | metric evidence rows + verified numeric facts |
| **C** | Log Investigation Agent | Cluster error signatures, neutralize injection attempts | `log_clusters` | clustered log evidence, injection notes, FATAL/ERROR facts |
| **D** | Trace Investigation Agent | Find slow/error spans, map peer dependencies | `trace_findings` | span evidence, latency facts, dependency edges |
| **E** | Root-Cause Analysis Agent | Correlate A–D + deployments → ranked hypotheses with confidence | all prior evidence | `RootCauseHypothesis[]`, primary root cause |
| **F** | Remediation Advisor Agent | Propose **allowlisted** actions only, with risk level & rollback | hypotheses + evidence | `RecommendationOut[]` (validated against `ALLOWLISTED_REMEDIATION_ACTIONS`) |
| **G** | Incident Report Agent | Executive summary, verify every citation, optional LLM polish | everything | `InvestigationReportOutput` (facts, hypotheses, unknowns, summary, agent trace) |

Agents run as a **bounded linear DAG** (A→B→C→D→E→F→G) inside `MultiAgentInvestigationOrchestrator.investigate()`; each appends an `AgentStepTrace` (id, name, status, duration_ms, summary, findings_count) and the orchestrator asserts `len(steps) <= MAX_AGENT_STEPS`.

## 3. Sequence Diagram — Investigation Run

```mermaid
sequenceDiagram
    participant C as Core API (NestJS)
    participant M as FastAPI /api/v1/investigate
    participant O as Orchestrator
    participant AG as Agents A–G
    participant SEC as security.py
    participant LL as OllamaClient (optional)
    participant DB as investigation_runs / evidence tables

    C->>M: POST {incident, metrics, logs, spans, infra, alerts, deployments}
    M->>M: Pydantic IncidentEvidenceBundle validation
    M->>O: investigate(bundle)

    O->>AG: A — Triage
    AG->>SEC: sanitize title/summary (+ deployment changelogs)
    SEC-->>AG: clean text + injection notes
    AG-->>O: severity, affected services, alert facts

    O->>AG: B — Metrics anomalies → metric facts
    O->>AG: C — Log clusters → log facts (injection flagged)
    O->>AG: D — Trace findings → span facts + peers

    O->>AG: E — RCA correlation
    AG->>LL: optional: JSON hypothesis ranking (8s timeout)
    alt Ollama healthy
        LL-->>AG: structured completion
    else offline/timeout/bad JSON
        AG->>AG: deterministic scoring fallback
    end
    AG-->>O: ranked hypotheses + confidence

    O->>AG: F — Remediation Advisor
    AG->>SEC: validate_allowlisted_action(each proposal)
    SEC-->>AG: allowlisted only (else dropped)
    AG-->>O: recommendations

    O->>AG: G — Report + citation audit
    AG->>SEC: filter_grounded_citations(facts, valid_evidence_ids)
    SEC-->>AG: grounded facts only
    AG-->>O: InvestigationReportOutput

    O-->>M: report (inference_mode, agent_steps, facts, hypotheses, unknowns)
    M-->>C: 200 JSON
    C->>DB: INSERT investigation_runs + investigation_evidence + ai_recommendations
    C-->>UI: runId (SSE progress via /events/stream)
```

## 4. Sequence Diagram — LLM vs Deterministic Path

```mermaid
flowchart TD
    START[Evidence bundle] --> SAN[Sanitize untrusted text<br/>regex injection patterns]
    SAN --> CORE[Agents B–D: deterministic extraction<br/>real IDs only]
    CORE --> RCA{Agent E needs synthesis?}
    RCA -->|yes| PING{Ollama reachable<br/>within 2s?}
    PING -->|yes| LLM["generate_structured_synthesis<br/>JSON mode, <untrusted_evidence> block<br/>timeout 8s, fallback model llama3.2:3b"]
    LLM -->|valid JSON| MERGE[Merge LLM ranking<br/>still filtered by citations]
    LLM -->|timeout/bad JSON| FALL[deterministic_fallback scoring]
    PING -->|no| FALL
    RCA -->|no| FALL
    MERGE --> GATE[Agent G: filter_grounded_citations]
    FALL --> GATE
    GATE --> OUT[Report: facts + hypotheses + unknowns<br/>inference_mode recorded]
```

## 5. Ollama Integration (`ollama_client.py`)

| Setting | Default | Env |
| :--- | :--- | :--- |
| Primary model | `qwen2.5-coder:7b` | `OLLAMA_MODEL` |
| Fallback model | `llama3.2:3b` | `OLLAMA_FALLBACK_MODEL` |
| Request timeout | 8.0 s | `AI_TIMEOUT_SECONDS` |
| Status probe | 2 s `httpx` ping → `available: false` | — (`GET /api/v1/models/status`) |

- Prompts request **JSON mode**; output parsed with Pydantic; failures retry once on the smaller model, then fall back to deterministic mode.
- Zero paid APIs; the engine never leaves the local network.

## 6. Security Controls (`security.py`)

| Control | Function | Behavior |
| :--- | :--- | :--- |
| Injection patterns | `INJECTION_PATTERNS` | Regexes for “ignore previous instructions”, “system prompt”, “reveal”, role-play jailbreaks, HTML/script smuggling, base64/rot13 tricks |
| Sanitization | `sanitize_untrusted_text(raw, max_len)` | Strips/truncates matched spans, returns `(clean_text, detections[])` |
| Action allowlist | `validate_allowlisted_action(action)` | Returns action only if ∈ 5-item allowlist, else `None` |
| Citation grounding | `filter_grounded_citations(facts, valid_ids)` | Drops any fact whose `evidence_refs` ⊄ valid bundle IDs |

`InvestigationReportOutput.prompt_injection_detected` is true when any detection fired; the Core API persists it on `investigation_runs`.

## 7. API Surface

| Method | Path | Purpose |
| :--- | :--- | :--- |
| `GET` | `/health` | Liveness + version |
| `GET` | `/api/v1/models/status` | Ollama availability, model names (graceful when offline) |
| `POST` | `/api/v1/investigate` | Full run; body = `IncidentEvidenceBundle`; response = `InvestigationReportOutput` |

### Response shape (abridged)

```json
{
  "inference_mode": "deterministic_fallback",
  "model_name": "none",
  "duration_ms": 28.4,
  "confidence_score": 0.91,
  "prompt_injection_detected": false,
  "agent_steps": [
    { "agent_id": "agent-a-triage", "agent_name": "Incident Triage Agent",
      "status": "COMPLETED", "duration_ms": 3.1, "findings_count": 2, "summary": "…" }
  ],
  "verified_facts": [
    { "fact_id": "fact-metric-1", "statement": "db_pool_utilization_percent reached 96.5%.",
      "source_type": "METRIC", "evidence_refs": ["ev-metric-db-pool"], "observed_at": "…" }
  ],
  "root_causes": [
    { "title": "DB connection pool leak after v2.4.1-canary", "confidence": 0.91, "supporting_evidence": ["…"] }
  ],
  "recommendations": [
    { "action_type": "RESET_CONNECTION_POOL", "risk_level": "LOW", "confidence": 0.9, "requires_approval": true }
  ],
  "unknown_factors": ["Redis saturation not measured in this window"],
  "executive_summary": "…"
}
```

## 8. Integration with Core API

1. UI → `POST /api/v1/incidents/:id/investigate` (RBAC `ai:investigate`).
2. API assembles the **evidence bundle** from tenant-scoped rows (alerts, metric anomalies, log clusters, trace findings, infra snapshots, recent deployments) — the AI never queries the DB directly.
3. HTTP call to `AI_ENGINE_URL` with a timeout; on success persists:
   - `investigation_runs` (trace, facts, hypotheses, confidence, injection flag),
   - `investigation_evidence` (`source_ref_id` = real telemetry row id),
   - `ai_recommendations` (`action_type` allowlisted or null).
4. UI renders report at `/incidents/[id]/ai-report`; remediation request buttons call the normal approval workflow ([API_DOCUMENTATION.md §2.10](API_DOCUMENTATION.md#210-remediation-remediation)).

## 9. Extension Guide

- **New agent:** add a bounded step in `orchestrator.py`, emit `AgentStepTrace`, keep ≤ 7 total (raise `MAX_AGENT_STEPS` only with justification), add a Pytest fixture asserting the new output.
- **New evidence type:** extend `IncidentEvidenceBundle` + `ObservedEvidenceOut` in `schemas.py`; mirror the field in the API bundle builder; add citation tests.
- **New remediation proposal:** must be added to `ALLOWLISTED_REMEDIATION_ACTIONS` in `shared-types` **and** the Zod enum — the API rejects anything else (defense in depth).

## 10. Verification

```bash
npm run test:ai   # 5 passed — health, offline status, grounded RCA, injection defense, sparse-evidence honesty
npm run test:e2e  # includes live 7-agent run against INC-101
```
