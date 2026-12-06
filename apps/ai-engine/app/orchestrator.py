"""7 Controlled Specialist Agents for OpsSentinel Incident Investigation."""
from __future__ import annotations

import time
from typing import Any, Dict, List, Set, Tuple

from .ollama_client import OllamaClient
from .schemas import (
    AgentStepTrace,
    IncidentEvidenceBundle,
    InvestigationReportOutput,
    ObservedEvidenceOut,
    RecommendationOut,
    RootCauseHypothesis,
    SeverityLiteral,
    VerifiedFact,
)
from .security import filter_grounded_citations, sanitize_untrusted_text

MAX_AGENT_STEPS = 7


class MultiAgentInvestigationOrchestrator:
    """Bounded 7-agent DAG pipeline with deterministic evidence grounding + optional local Ollama synthesis."""

    def __init__(self, ollama_client: OllamaClient | None = None) -> None:
        self.ollama = ollama_client or OllamaClient()

    async def investigate(self, bundle: IncidentEvidenceBundle) -> InvestigationReportOutput:
        pipeline_start = time.perf_counter()
        agent_steps: List[AgentStepTrace] = []
        injection_notes: List[str] = []
        valid_evidence_ids: Set[str] = set()
        observed_evidence: List[ObservedEvidenceOut] = []
        verified_facts: List[VerifiedFact] = []
        unknowns: List[str] = []

        # ---------------------------------------------------------------------
        # AGENT A: Incident Triage Agent
        # ---------------------------------------------------------------------
        t0 = time.perf_counter()
        clean_title, det_t = sanitize_untrusted_text(bundle.title, 300)
        clean_summary, det_s = sanitize_untrusted_text(bundle.summary, 1500)
        for d in det_t + det_s:
            injection_notes.append(f"incident_metadata:{d}")

        affected_services: Set[str] = {bundle.service_name} if bundle.service_name else set()
        for m in bundle.metrics_anomalies:
            affected_services.add(m.service_name)
        for lg in bundle.log_clusters:
            affected_services.add(lg.service_name)
        for sp in bundle.trace_findings:
            affected_services.add(sp.service_name)
            if sp.peer_service:
                affected_services.add(sp.peer_service)
        for inf in bundle.infrastructure_snapshots:
            affected_services.add(inf.service_name)

        severity_assessment: SeverityLiteral = bundle.severity
        for alert in bundle.related_alerts:
            valid_evidence_ids.add(alert.evidence_id)
            observed_evidence.append(
                ObservedEvidenceOut(
                    evidence_id=alert.evidence_id,
                    evidence_type="ALERT_EVENT",
                    service_name=bundle.service_name,
                    summary=f"Alert '{alert.title}' fired ({alert.metric_name}={alert.observed_value} vs threshold {alert.threshold_value})",
                    raw_excerpt={
                        "metric_name": alert.metric_name,
                        "observed_value": alert.observed_value,
                        "threshold_value": alert.threshold_value,
                        "severity": alert.severity,
                    },
                    relevance_score=0.9,
                    observed_at=alert.first_fired_at,
                )
            )
            verified_facts.append(
                VerifiedFact(
                    fact_id=f"fact-alert-{len(verified_facts) + 1}",
                    statement=f"Alert '{alert.title}' breached threshold {alert.threshold_value} with value {alert.observed_value}.",
                    source_type="ALERT",
                    evidence_refs=[alert.evidence_id],
                    observed_at=alert.first_fired_at,
                )
            )
            if alert.severity == "SEV1_CRITICAL":
                severity_assessment = "SEV1_CRITICAL"

        for dep in bundle.recent_deployments:
            valid_evidence_ids.add(dep.evidence_id)
            clean_cl, det_dep = sanitize_untrusted_text(dep.changelog, 400)
            for d in det_dep:
                injection_notes.append(f"deployment:{dep.evidence_id}:{d}")
            observed_evidence.append(
                ObservedEvidenceOut(
                    evidence_id=dep.evidence_id,
                    evidence_type="DEPLOYMENT_CHANGE",
                    service_name=dep.service_name,
                    summary=f"Deployment {dep.version} ({dep.git_sha}) rolled out to {dep.environment}: {clean_cl}",
                    raw_excerpt={"version": dep.version, "git_sha": dep.git_sha, "changelog": clean_cl},
                    relevance_score=0.88,
                    observed_at=dep.deployed_at,
                )
            )
            verified_facts.append(
                VerifiedFact(
                    fact_id=f"fact-deploy-{len(verified_facts) + 1}",
                    statement=f"Service '{dep.service_name}' received deployment {dep.version} ({dep.git_sha}) at {dep.deployed_at}.",
                    source_type="DEPLOYMENT",
                    evidence_refs=[dep.evidence_id],
                    observed_at=dep.deployed_at,
                )
            )

        agent_steps.append(
            AgentStepTrace(
                agent_id="agent-a-triage",
                agent_name="Incident Triage Agent",
                status="COMPLETED",
                duration_ms=round((time.perf_counter() - t0) * 1000, 2),
                summary=f"Classified severity as {severity_assessment}; identified {len(affected_services)} affected service(s) and {len(bundle.related_alerts)} alert(s).",
                findings_count=len(bundle.related_alerts) + len(bundle.recent_deployments),
            )
        )

        # ---------------------------------------------------------------------
        # AGENT B: Metrics Investigation Agent
        # ---------------------------------------------------------------------
        t1 = time.perf_counter()
        metric_signals: Dict[str, List[str]] = {
            "error_rate": [],
            "latency": [],
            "db_pool": [],
            "memory": [],
            "cpu": [],
            "availability": [],
        }

        for m in bundle.metrics_anomalies:
            valid_evidence_ids.add(m.evidence_id)
            relevance = min(1.0, max(0.5, abs(m.z_score) / 5.0 if m.z_score else 0.75))
            observed_evidence.append(
                ObservedEvidenceOut(
                    evidence_id=m.evidence_id,
                    evidence_type="METRIC_ANOMALY",
                    service_name=m.service_name,
                    summary=f"{m.metric_name}={m.current_value} {m.unit} (baseline {m.baseline_value} {m.unit})",
                    raw_excerpt={
                        "metric_name": m.metric_name,
                        "current_value": m.current_value,
                        "baseline_value": m.baseline_value,
                        "p95_value": m.p95_value,
                        "z_score": m.z_score,
                    },
                    relevance_score=round(relevance, 2),
                    observed_at=m.observed_at,
                )
            )
            verified_facts.append(
                VerifiedFact(
                    fact_id=f"fact-metric-{len(verified_facts) + 1}",
                    statement=f"Metric '{m.metric_name}' on '{m.service_name}' reached {m.current_value} {m.unit} (baseline {m.baseline_value} {m.unit}).",
                    source_type="METRIC",
                    evidence_refs=[m.evidence_id],
                    observed_at=m.observed_at,
                )
            )
            lower_name = m.metric_name.lower()
            if "error" in lower_name or "5xx" in lower_name:
                metric_signals["error_rate"].append(m.evidence_id)
            if "latency" in lower_name or "duration" in lower_name:
                metric_signals["latency"].append(m.evidence_id)
            if "db" in lower_name or "pool" in lower_name or "connection" in lower_name:
                metric_signals["db_pool"].append(m.evidence_id)
            if "mem" in lower_name:
                metric_signals["memory"].append(m.evidence_id)
            if "cpu" in lower_name:
                metric_signals["cpu"].append(m.evidence_id)
            if "avail" in lower_name or "up" in lower_name:
                metric_signals["availability"].append(m.evidence_id)

        for inf in bundle.infrastructure_snapshots:
            valid_evidence_ids.add(inf.evidence_id)
            if inf.memory_percent >= 85 or inf.cpu_percent >= 85 or not inf.process_healthy or inf.container_status != "running":
                observed_evidence.append(
                    ObservedEvidenceOut(
                        evidence_id=inf.evidence_id,
                        evidence_type="INFRASTRUCTURE_SNAPSHOT",
                        service_name=inf.service_name,
                        summary=f"Infra state: container={inf.container_status}, healthy={inf.process_healthy}, CPU={inf.cpu_percent}%, RAM={inf.memory_percent}%",
                        raw_excerpt={
                            "cpu_percent": inf.cpu_percent,
                            "memory_percent": inf.memory_percent,
                            "disk_percent": inf.disk_percent,
                            "container_status": inf.container_status,
                            "process_healthy": inf.process_healthy,
                        },
                        relevance_score=0.92,
                        observed_at=inf.observed_at,
                    )
                )
                verified_facts.append(
                    VerifiedFact(
                        fact_id=f"fact-infra-{len(verified_facts) + 1}",
                        statement=(
                            f"Host/container telemetry for '{inf.service_name}' reported status='{inf.container_status}', "
                            f"process_healthy={inf.process_healthy}, CPU={inf.cpu_percent}%, Memory={inf.memory_percent}%."
                        ),
                        source_type="INFRASTRUCTURE",
                        evidence_refs=[inf.evidence_id],
                        observed_at=inf.observed_at,
                    )
                )
                if inf.memory_percent >= 85:
                    metric_signals["memory"].append(inf.evidence_id)
                if not inf.process_healthy or inf.container_status != "running":
                    metric_signals["availability"].append(inf.evidence_id)

        if not bundle.metrics_anomalies and not bundle.infrastructure_snapshots:
            unknowns.append("No anomalous time-series metrics or infrastructure snapshots were retrieved for the incident window.")

        agent_steps.append(
            AgentStepTrace(
                agent_id="agent-b-metrics",
                agent_name="Metrics Investigation Agent",
                status="COMPLETED",
                duration_ms=round((time.perf_counter() - t1) * 1000, 2),
                summary=f"Evaluated {len(bundle.metrics_anomalies)} metric series and {len(bundle.infrastructure_snapshots)} infrastructure snapshots.",
                findings_count=len(bundle.metrics_anomalies) + len(bundle.infrastructure_snapshots),
            )
        )

        # ---------------------------------------------------------------------
        # AGENT C: Log Investigation Agent
        # ---------------------------------------------------------------------
        t2 = time.perf_counter()
        log_signals: Dict[str, List[str]] = {
            "db_exhaustion": [],
            "null_exception": [],
            "oom_memory": [],
            "unavailable_503": [],
            "timeout": [],
        }

        for lg in bundle.log_clusters:
            valid_evidence_ids.add(lg.evidence_id)
            clean_msg, det_log = sanitize_untrusted_text(lg.sample_message, 800)
            for d in det_log:
                injection_notes.append(f"log:{lg.evidence_id}:{d}")

            observed_evidence.append(
                ObservedEvidenceOut(
                    evidence_id=lg.evidence_id,
                    evidence_type="LOG_CLUSTER",
                    service_name=lg.service_name,
                    summary=f"[{lg.severity}] ({lg.occurrences}x) {lg.exception_type or 'LogPattern'}: {clean_msg[:220]}",
                    raw_excerpt={
                        "severity": lg.severity,
                        "exception_type": lg.exception_type,
                        "occurrences": lg.occurrences,
                        "sample_message": clean_msg,
                        "trace_id": lg.trace_id,
                    },
                    relevance_score=0.95 if lg.severity in ("ERROR", "FATAL") else 0.72,
                    observed_at=lg.observed_at,
                )
            )
            verified_facts.append(
                VerifiedFact(
                    fact_id=f"fact-log-{len(verified_facts) + 1}",
                    statement=f"Service '{lg.service_name}' emitted {lg.occurrences} {lg.severity} log event(s) ({lg.exception_type or 'untyped'}): \"{clean_msg[:140]}\".",
                    source_type="LOG",
                    evidence_refs=[lg.evidence_id],
                    observed_at=lg.observed_at,
                )
            )
            haystack = f"{lg.exception_type or ''} {clean_msg}".lower()
            if "connection slot" in haystack or "pool" in haystack or "postgres" in haystack:
                log_signals["db_exhaustion"].append(lg.evidence_id)
            if "nullreference" in haystack or "500" in haystack or "gatewayerror" in haystack:
                log_signals["null_exception"].append(lg.evidence_id)
            if "heap" in haystack or "memory" in haystack or "gc pause" in haystack or "oom" in haystack:
                log_signals["oom_memory"].append(lg.evidence_id)
            if "503" in haystack or "unavailable" in haystack or "circuitbreaker" in haystack:
                log_signals["unavailable_503"].append(lg.evidence_id)
            if "timeout" in haystack or "deadline" in haystack or "slow" in haystack:
                log_signals["timeout"].append(lg.evidence_id)

        if not bundle.log_clusters:
            unknowns.append("No error or warning log clusters were recorded within the incident lookback window.")

        agent_steps.append(
            AgentStepTrace(
                agent_id="agent-c-logs",
                agent_name="Log Investigation Agent",
                status="COMPLETED",
                duration_ms=round((time.perf_counter() - t2) * 1000, 2),
                summary=f"Clustered {len(bundle.log_clusters)} error/warn log signatures; prompt-injection triggers blocked: {len(injection_notes)}.",
                findings_count=len(bundle.log_clusters),
            )
        )

        # ---------------------------------------------------------------------
        # AGENT D: Trace Investigation Agent
        # ---------------------------------------------------------------------
        t3 = time.perf_counter()
        slow_span_ids: List[str] = []
        error_span_ids: List[str] = []
        failing_dependencies: Set[str] = set()

        for sp in bundle.trace_findings:
            valid_evidence_ids.add(sp.evidence_id)
            clean_status, det_sp = sanitize_untrusted_text(sp.status_message or "", 300)
            for d in det_sp:
                injection_notes.append(f"trace:{sp.evidence_id}:{d}")

            is_error = sp.status_code == "ERROR" or (sp.http_status_code is not None and sp.http_status_code >= 500)
            is_slow = sp.duration_ms >= 450.0
            if is_error:
                error_span_ids.append(sp.evidence_id)
                if sp.peer_service:
                    failing_dependencies.add(sp.peer_service)
                else:
                    failing_dependencies.add(sp.service_name)
            if is_slow:
                slow_span_ids.append(sp.evidence_id)

            observed_evidence.append(
                ObservedEvidenceOut(
                    evidence_id=sp.evidence_id,
                    evidence_type="TRACE_SPAN",
                    service_name=sp.service_name,
                    summary=(
                        f"Span '{sp.operation_name}' on {sp.service_name}"
                        f"{f' -> {sp.peer_service}' if sp.peer_service else ''} took {sp.duration_ms}ms "
                        f"[status={sp.status_code}, http={sp.http_status_code or 'n/a'}]"
                    ),
                    raw_excerpt={
                        "trace_id": sp.trace_id,
                        "span_id": sp.span_id,
                        "operation_name": sp.operation_name,
                        "peer_service": sp.peer_service,
                        "duration_ms": sp.duration_ms,
                        "status_code": sp.status_code,
                        "http_status_code": sp.http_status_code,
                        "status_message": clean_status,
                    },
                    relevance_score=0.94 if is_error else (0.85 if is_slow else 0.6),
                    observed_at=sp.observed_at,
                )
            )
            verified_facts.append(
                VerifiedFact(
                    fact_id=f"fact-trace-{len(verified_facts) + 1}",
                    statement=(
                        f"Trace {sp.trace_id[:12]}... span '{sp.operation_name}' ({sp.service_name}) "
                        f"recorded duration {sp.duration_ms}ms with status {sp.status_code}."
                    ),
                    source_type="TRACE",
                    evidence_refs=[sp.evidence_id],
                    observed_at=sp.observed_at,
                )
            )

        if not bundle.trace_findings:
            unknowns.append("Distributed trace spans were not captured for the affected request window.")

        agent_steps.append(
            AgentStepTrace(
                agent_id="agent-d-traces",
                agent_name="Trace Investigation Agent",
                status="COMPLETED",
                duration_ms=round((time.perf_counter() - t3) * 1000, 2),
                summary=f"Inspected {len(bundle.trace_findings)} trace spans ({len(error_span_ids)} error spans, {len(slow_span_ids)} slow spans).",
                findings_count=len(error_span_ids) + len(slow_span_ids),
            )
        )

        # ---------------------------------------------------------------------
        # AGENT E: Root-Cause Analysis (RCA) Agent
        # ---------------------------------------------------------------------
        t4 = time.perf_counter()
        hypotheses: List[RootCauseHypothesis] = []
        deploy_ids = [d.evidence_id for d in bundle.recent_deployments]

        if log_signals["db_exhaustion"] or metric_signals["db_pool"]:
            ev = list(dict.fromkeys(log_signals["db_exhaustion"] + metric_signals["db_pool"] + error_span_ids[:2] + deploy_ids[:1]))
            hypotheses.append(
                RootCauseHypothesis(
                    hypothesis_id="hyp-db-pool-exhaustion",
                    rank=1,
                    title="Database Connection Pool Exhaustion Under Active Load",
                    explanation=(
                        "Retrieved database metrics and FATAL connection-slot logs indicate unclosed or stalled database "
                        "transactions saturated max_connections, causing downstream HTTP 5xx failures and elevated span durations."
                    ),
                    confidence=0.91 if (log_signals["db_exhaustion"] and metric_signals["db_pool"]) else 0.78,
                    supporting_evidence_ids=ev,
                    contradicting_or_missing=[] if bundle.trace_findings else ["Missing DB-level SQL lock wait trace attributes"],
                )
            )

        if log_signals["null_exception"] or (metric_signals["error_rate"] and deploy_ids):
            ev = list(dict.fromkeys(log_signals["null_exception"] + metric_signals["error_rate"] + deploy_ids + error_span_ids[:2]))
            hypotheses.append(
                RootCauseHypothesis(
                    hypothesis_id="hyp-canary-regression",
                    rank=len(hypotheses) + 1,
                    title="Application Code Regression Following Recent Deployment",
                    explanation=(
                        "Unhandled HTTP 500 exception clusters correlate temporally with recent service deployment activity, "
                        "causing immediate request failures across dependent callers."
                    ),
                    confidence=0.89 if deploy_ids else 0.74,
                    supporting_evidence_ids=ev,
                    contradicting_or_missing=[] if deploy_ids else ["No deployment change event recorded in registry"],
                )
            )

        if metric_signals["memory"] or log_signals["oom_memory"]:
            ev = list(dict.fromkeys(metric_signals["memory"] + log_signals["oom_memory"] + slow_span_ids[:2]))
            hypotheses.append(
                RootCauseHypothesis(
                    hypothesis_id="hyp-memory-pressure",
                    rank=len(hypotheses) + 1,
                    title="Container Heap Saturation & Garbage Collection Thrashing",
                    explanation=(
                        "Host/container memory utilization exceeded safe operating thresholds alongside GC pause warnings, "
                        "degrading worker responsiveness and request latency."
                    ),
                    confidence=0.88,
                    supporting_evidence_ids=ev,
                    contradicting_or_missing=["Heap allocation flamegraph profile not attached"],
                )
            )

        if metric_signals["availability"] or log_signals["unavailable_503"]:
            ev = list(dict.fromkeys(metric_signals["availability"] + log_signals["unavailable_503"] + error_span_ids[:2]))
            hypotheses.append(
                RootCauseHypothesis(
                    hypothesis_id="hyp-service-unavailability",
                    rank=len(hypotheses) + 1,
                    title="Downstream Service Readiness Failure & Circuit Breaker Tripping",
                    explanation=(
                        "Target service instances failed readiness checks (HTTP 503), causing upstream callers to trip "
                        "circuit breakers and reject dependent transactions."
                    ),
                    confidence=0.87,
                    supporting_evidence_ids=ev,
                    contradicting_or_missing=[],
                )
            )

        if slow_span_ids or metric_signals["latency"] or log_signals["timeout"]:
            ev = list(dict.fromkeys(slow_span_ids[:3] + metric_signals["latency"] + log_signals["timeout"]))
            hypotheses.append(
                RootCauseHypothesis(
                    hypothesis_id="hyp-downstream-latency-cascade",
                    rank=len(hypotheses) + 1,
                    title="Downstream Dependency Contention & Cascading Latency",
                    explanation=(
                        f"Distributed traces show critical-path latency concentrated in {', '.join(sorted(failing_dependencies)) or bundle.service_name}, "
                        "propagating tail-latency amplification to upstream endpoints."
                    ),
                    confidence=0.83,
                    supporting_evidence_ids=ev,
                    contradicting_or_missing=[],
                )
            )

        if not hypotheses:
            # Insufficient evidence case — explicitly honest per specification!
            fallback_ev = list(valid_evidence_ids)[:2]
            hypotheses.append(
                RootCauseHypothesis(
                    hypothesis_id="hyp-insufficient-evidence",
                    rank=1,
                    title="Insufficient Telemetry Evidence to Isolate Single Root Cause",
                    explanation=(
                        "Available metrics, logs, and traces in the queried window do not contain enough anomalous signals "
                        "to establish a high-confidence root cause without fabrication."
                    ),
                    confidence=0.25,
                    supporting_evidence_ids=fallback_ev,
                    contradicting_or_missing=[
                        "Insufficient correlated error logs, anomalous metrics, or failing spans in incident window."
                    ],
                )
            )
            unknowns.append("Root cause remains unconfirmed due to sparse telemetry evidence; expand time window or verify SDK ingestion.")

        # Re-rank by descending confidence
        hypotheses.sort(key=lambda h: h.confidence, reverse=True)
        for idx, h in enumerate(hypotheses, start=1):
            h.rank = idx

        agent_steps.append(
            AgentStepTrace(
                agent_id="agent-e-rca",
                agent_name="Root-Cause Analysis Agent",
                status="COMPLETED",
                duration_ms=round((time.perf_counter() - t4) * 1000, 2),
                summary=f"Synthesized {len(hypotheses)} ranked root-cause hypothesis(es); top confidence={hypotheses[0].confidence:.2f}.",
                findings_count=len(hypotheses),
            )
        )

        # ---------------------------------------------------------------------
        # AGENT F: Remediation Advisor Agent
        # ---------------------------------------------------------------------
        t5 = time.perf_counter()
        recommendations: List[RecommendationOut] = []
        top_hyp = hypotheses[0]
        primary_target = (
            next(iter(sorted(failing_dependencies)), None)
            or bundle.service_name
            or "demo-payment"
        )

        if top_hyp.hypothesis_id == "hyp-db-pool-exhaustion":
            recommendations.append(
                RecommendationOut(
                    category="REMEDIATION_ACTION",
                    priority="IMMEDIATE",
                    title=f"Reset Database Connection Pool on {primary_target}",
                    rationale="Drains leaked idle-in-transaction sessions and restores connection pool capacity.",
                    action_type="RESET_CONNECTION_POOL",
                    target_service=primary_target,
                    risk_level="LOW",
                    requires_human_approval=True,
                    confidence=top_hyp.confidence,
                    supporting_evidence_ids=top_hyp.supporting_evidence_ids[:4],
                )
            )
        elif top_hyp.hypothesis_id == "hyp-canary-regression":
            recommendations.append(
                RecommendationOut(
                    category="REMEDIATION_ACTION",
                    priority="IMMEDIATE",
                    title=f"Roll Back Canary Deployment on {primary_target}",
                    rationale="Reverts service to last known healthy release to halt HTTP 500 exception storm.",
                    action_type="ROLLBACK_DEMO_DEPLOYMENT",
                    target_service=primary_target,
                    risk_level="MEDIUM",
                    requires_human_approval=True,
                    confidence=top_hyp.confidence,
                    supporting_evidence_ids=top_hyp.supporting_evidence_ids[:4],
                )
            )
        elif top_hyp.hypothesis_id == "hyp-memory-pressure":
            recommendations.append(
                RecommendationOut(
                    category="REMEDIATION_ACTION",
                    priority="IMMEDIATE",
                    title=f"Controlled Rolling Restart of {primary_target}",
                    rationale="Reclaims leaked container heap memory and clears GC pause contention safely.",
                    action_type="RESTART_DEMO_SERVICE",
                    target_service=primary_target,
                    risk_level="LOW",
                    requires_human_approval=True,
                    confidence=top_hyp.confidence,
                    supporting_evidence_ids=top_hyp.supporting_evidence_ids[:4],
                )
            )
        elif top_hyp.hypothesis_id == "hyp-service-unavailability":
            recommendations.append(
                RecommendationOut(
                    category="REMEDIATION_ACTION",
                    priority="IMMEDIATE",
                    title=f"Isolate Unhealthy Instance & Restore {primary_target}",
                    rationale="Removes failing instance from load rotation and resets circuit breaker state.",
                    action_type="DISABLE_UNHEALTHY_INSTANCE",
                    target_service=primary_target,
                    risk_level="MEDIUM",
                    requires_human_approval=True,
                    confidence=top_hyp.confidence,
                    supporting_evidence_ids=top_hyp.supporting_evidence_ids[:4],
                )
            )
        elif top_hyp.hypothesis_id == "hyp-downstream-latency-cascade":
            recommendations.append(
                RecommendationOut(
                    category="REMEDIATION_ACTION",
                    priority="HIGH",
                    title=f"Restart Degraded Worker Pool on {primary_target}",
                    rationale="Clears contended downstream worker queues contributing to P95 tail latency.",
                    action_type="RESTART_DEMO_SERVICE",
                    target_service=primary_target,
                    risk_level="LOW",
                    requires_human_approval=True,
                    confidence=top_hyp.confidence,
                    supporting_evidence_ids=top_hyp.supporting_evidence_ids[:4],
                )
            )
        else:
            recommendations.append(
                RecommendationOut(
                    category="REMEDIATION_ACTION",
                    priority="MEDIUM",
                    title=f"Run Approved Diagnostic Health Task on {primary_target}",
                    rationale="Collects non-intrusive readiness, dependency, and resource diagnostics before taking invasive action.",
                    action_type="TRIGGER_DIAGNOSTIC_TASK",
                    target_service=primary_target,
                    risk_level="LOW",
                    requires_human_approval=True,
                    confidence=0.65,
                    supporting_evidence_ids=top_hyp.supporting_evidence_ids[:2],
                )
            )

        recommendations.append(
            RecommendationOut(
                category="INVESTIGATION_STEP",
                priority="HIGH",
                title="Inspect Correlated Trace Waterfalls & Error Log Signatures",
                rationale="Verify span-level HTTP status codes and correlation IDs across upstream callers before closing incident.",
                action_type=None,
                target_service=primary_target,
                risk_level="LOW",
                requires_human_approval=False,
                confidence=0.9,
                supporting_evidence_ids=list(valid_evidence_ids)[:3],
            )
        )
        recommendations.append(
            RecommendationOut(
                category="PREVENTIVE_MEASURE",
                priority="MEDIUM",
                title="Tighten Pre-Deployment Canary SLO Gate & Connection Timeouts",
                rationale="Enforce automated canary error-budget checks and bounded downstream client timeouts.",
                action_type=None,
                target_service=primary_target,
                risk_level="LOW",
                requires_human_approval=False,
                confidence=0.85,
                supporting_evidence_ids=list(valid_evidence_ids)[:2],
            )
        )

        agent_steps.append(
            AgentStepTrace(
                agent_id="agent-f-remediation",
                agent_name="Remediation Advisor Agent",
                status="COMPLETED",
                duration_ms=round((time.perf_counter() - t5) * 1000, 2),
                summary=f"Generated {len(recommendations)} allowlisted remediation & investigation recommendations (human approval enforced).",
                findings_count=len(recommendations),
            )
        )

        # ---------------------------------------------------------------------
        # AGENT G: Incident Report Agent (+ Optional Local Ollama LLM Synthesis)
        # ---------------------------------------------------------------------
        t6 = time.perf_counter()
        verified_facts, hypotheses, recommendations = filter_grounded_citations(
            verified_facts, hypotheses, recommendations, valid_evidence_ids
        )

        digest_for_llm: Dict[str, Any] = {
            "incident_id": bundle.incident_id,
            "title": clean_title,
            "service": bundle.service_name,
            "top_hypothesis": hypotheses[0].title,
            "verified_facts": [f.statement for f in verified_facts[:6]],
            "unknowns": unknowns,
        }
        llm_result, model_used = await self.ollama.generate_structured_synthesis(digest_for_llm)

        if llm_result and isinstance(llm_result.get("executive_summary"), str) and llm_result["executive_summary"].strip():
            inference_mode = "ollama_llm"
            exec_summary, det_llm = sanitize_untrusted_text(llm_result["executive_summary"], 900)
            for d in det_llm:
                injection_notes.append(f"llm_output:{d}")
            extra_unknowns = llm_result.get("additional_unknowns", [])
            if isinstance(extra_unknowns, list):
                for item in extra_unknowns[:3]:
                    if isinstance(item, str) and item.strip():
                        unknowns.append(item.strip()[:240])
        else:
            inference_mode = "deterministic_fallback"
            exec_summary = (
                f"Incident '{clean_title}' ({severity_assessment}) impacts {', '.join(sorted(affected_services)) or bundle.service_name}. "
                f"Across {len(observed_evidence)} retrieved telemetry evidence item(s), primary ranked hypothesis is "
                f"'{hypotheses[0].title}' (confidence {hypotheses[0].confidence * 100:.0f}%). "
                f"Recommended human-approved action: {recommendations[0].title}."
            )

        if not unknowns:
            unknowns.append("External third-party network carrier telemetry outside cluster boundary is not instrumented.")

        agent_steps.append(
            AgentStepTrace(
                agent_id="agent-g-report",
                agent_name="Incident Report Agent",
                status="COMPLETED",
                duration_ms=round((time.perf_counter() - t6) * 1000, 2),
                summary=f"Compiled structured evidence-verified report via {inference_mode} ({model_used}).",
                findings_count=len(verified_facts),
            )
        )

        assert len(agent_steps) <= MAX_AGENT_STEPS
        total_ms = round((time.perf_counter() - pipeline_start) * 1000, 2)

        return InvestigationReportOutput(
            incident_id=bundle.incident_id,
            inference_mode=inference_mode,  # type: ignore[arg-type]
            model_name=model_used,
            duration_ms=total_ms,
            severity_assessment=severity_assessment,
            affected_services=sorted(affected_services),
            executive_summary=exec_summary,
            confidence_score=hypotheses[0].confidence,
            prompt_injection_detected=len(injection_notes) > 0,
            prompt_injection_notes=injection_notes,
            agent_steps=agent_steps,
            verified_facts=verified_facts,
            observed_evidence=observed_evidence,
            hypotheses=hypotheses,
            recommendations=recommendations,
            unknown_information=list(dict.fromkeys(unknowns)),
        )
