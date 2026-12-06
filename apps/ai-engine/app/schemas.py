"""Pydantic v2 contracts for OpsSentinel AI Investigation Engine."""
from __future__ import annotations

from typing import Any, Dict, List, Literal, Optional
from pydantic import BaseModel, ConfigDict, Field

SeverityLiteral = Literal["SEV1_CRITICAL", "SEV2_HIGH", "SEV3_MEDIUM", "SEV4_LOW"]

AllowlistedActionLiteral = Literal[
    "RESTART_DEMO_SERVICE",
    "ROLLBACK_DEMO_DEPLOYMENT",
    "DISABLE_UNHEALTHY_INSTANCE",
    "RESET_CONNECTION_POOL",
    "TRIGGER_DIAGNOSTIC_TASK",
]


class MetricAnomalyEvidence(BaseModel):
    model_config = ConfigDict(extra="ignore")
    evidence_id: str
    metric_name: str
    service_name: str
    current_value: float
    baseline_value: float = 0.0
    p95_value: Optional[float] = None
    unit: str = "count"
    z_score: float = 0.0
    observed_at: str


class LogClusterEvidence(BaseModel):
    model_config = ConfigDict(extra="ignore")
    evidence_id: str
    service_name: str
    severity: Literal["DEBUG", "INFO", "WARN", "ERROR", "FATAL"]
    exception_type: Optional[str] = None
    sample_message: str
    occurrences: int = 1
    trace_id: Optional[str] = None
    observed_at: str


class TraceSpanEvidence(BaseModel):
    model_config = ConfigDict(extra="ignore")
    evidence_id: str
    trace_id: str
    span_id: str
    service_name: str
    peer_service: Optional[str] = None
    operation_name: str
    duration_ms: float
    status_code: Literal["OK", "ERROR", "UNSET"]
    http_status_code: Optional[int] = None
    status_message: Optional[str] = None
    observed_at: str


class InfraSnapshotEvidence(BaseModel):
    model_config = ConfigDict(extra="ignore")
    evidence_id: str
    service_name: str
    cpu_percent: float
    memory_percent: float
    disk_percent: float
    container_status: str = "running"
    process_healthy: bool = True
    observed_at: str


class DeploymentChangeEvidence(BaseModel):
    model_config = ConfigDict(extra="ignore")
    evidence_id: str
    service_name: str
    environment: str = "production"
    version: str
    git_sha: str = "HEAD"
    changelog: str = ""
    deployed_at: str


class RelatedAlertEvidence(BaseModel):
    model_config = ConfigDict(extra="ignore")
    evidence_id: str
    title: str
    severity: SeverityLiteral
    metric_name: str
    observed_value: float
    threshold_value: float
    first_fired_at: str


class IncidentEvidenceBundle(BaseModel):
    model_config = ConfigDict(extra="ignore")
    incident_id: str = Field(..., min_length=1, max_length=128)
    title: str = Field(..., min_length=1, max_length=300)
    summary: str = Field(default="", max_length=4000)
    severity: SeverityLiteral = "SEV2_HIGH"
    service_name: str = Field(default="unknown-service", max_length=120)
    environment: str = Field(default="production", max_length=64)
    detected_at: str
    metrics_anomalies: List[MetricAnomalyEvidence] = Field(default_factory=list)
    log_clusters: List[LogClusterEvidence] = Field(default_factory=list)
    trace_findings: List[TraceSpanEvidence] = Field(default_factory=list)
    infrastructure_snapshots: List[InfraSnapshotEvidence] = Field(default_factory=list)
    recent_deployments: List[DeploymentChangeEvidence] = Field(default_factory=list)
    related_alerts: List[RelatedAlertEvidence] = Field(default_factory=list)


class AgentStepTrace(BaseModel):
    agent_id: str
    agent_name: str
    status: Literal["COMPLETED", "DEGRADED", "SKIPPED"]
    duration_ms: float
    summary: str
    findings_count: int


class VerifiedFact(BaseModel):
    fact_id: str
    statement: str
    source_type: Literal["METRIC", "LOG", "TRACE", "DEPLOYMENT", "INFRASTRUCTURE", "ALERT"]
    evidence_refs: List[str] = Field(..., min_length=1)
    observed_at: str


class ObservedEvidenceOut(BaseModel):
    evidence_id: str
    evidence_type: Literal[
        "METRIC_ANOMALY",
        "LOG_CLUSTER",
        "TRACE_SPAN",
        "INFRASTRUCTURE_SNAPSHOT",
        "DEPLOYMENT_CHANGE",
        "ALERT_EVENT",
    ]
    service_name: str
    summary: str
    raw_excerpt: Dict[str, Any]
    relevance_score: float = Field(..., ge=0.0, le=1.0)
    observed_at: str


class RootCauseHypothesis(BaseModel):
    hypothesis_id: str
    rank: int = Field(..., ge=1)
    title: str
    explanation: str
    confidence: float = Field(..., ge=0.0, le=1.0)
    supporting_evidence_ids: List[str]
    contradicting_or_missing: List[str] = Field(default_factory=list)


class RecommendationOut(BaseModel):
    category: Literal["INVESTIGATION_STEP", "REMEDIATION_ACTION", "PREVENTIVE_MEASURE"]
    priority: Literal["IMMEDIATE", "HIGH", "MEDIUM", "LOW"]
    title: str
    rationale: str
    action_type: Optional[AllowlistedActionLiteral] = None
    target_service: Optional[str] = None
    risk_level: Literal["LOW", "MEDIUM", "HIGH"] = "LOW"
    requires_human_approval: bool = True
    confidence: float = Field(..., ge=0.0, le=1.0)
    supporting_evidence_ids: List[str] = Field(default_factory=list)


class InvestigationReportOutput(BaseModel):
    incident_id: str
    inference_mode: Literal["ollama_llm", "deterministic_fallback"]
    model_name: str
    duration_ms: float
    severity_assessment: SeverityLiteral
    affected_services: List[str]
    executive_summary: str
    confidence_score: float = Field(..., ge=0.0, le=1.0)
    prompt_injection_detected: bool
    prompt_injection_notes: List[str]
    agent_steps: List[AgentStepTrace]
    verified_facts: List[VerifiedFact]
    observed_evidence: List[ObservedEvidenceOut]
    hypotheses: List[RootCauseHypothesis]
    recommendations: List[RecommendationOut]
    unknown_information: List[str]
