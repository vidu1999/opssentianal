// ============================================================================
// @opssentinel/shared-types — Canonical Enterprise Domain Model
// ============================================================================

export type UserRole =
  | 'PLATFORM_ADMIN'
  | 'ORG_OWNER'
  | 'ORG_ADMIN'
  | 'ENGINEER'
  | 'VIEWER';

export const USER_ROLES: readonly UserRole[] = [
  'PLATFORM_ADMIN',
  'ORG_OWNER',
  'ORG_ADMIN',
  'ENGINEER',
  'VIEWER',
] as const;

export type PermissionCode =
  | 'org:read'
  | 'org:write'
  | 'org:members:manage'
  | 'apps:read'
  | 'apps:write'
  | 'apps:credentials:manage'
  | 'telemetry:read'
  | 'telemetry:ingest'
  | 'alerts:read'
  | 'alerts:write'
  | 'alerts:acknowledge'
  | 'incidents:read'
  | 'incidents:write'
  | 'incidents:resolve'
  | 'ai:investigate'
  | 'remediation:read'
  | 'remediation:request'
  | 'remediation:approve'
  | 'remediation:execute'
  | 'audit:read'
  | 'settings:write'
  | 'demo:control';

export const ROLE_PERMISSIONS: Record<UserRole, PermissionCode[]> = {
  PLATFORM_ADMIN: [
    'org:read',
    'org:write',
    'org:members:manage',
    'apps:read',
    'apps:write',
    'apps:credentials:manage',
    'telemetry:read',
    'telemetry:ingest',
    'alerts:read',
    'alerts:write',
    'alerts:acknowledge',
    'incidents:read',
    'incidents:write',
    'incidents:resolve',
    'ai:investigate',
    'remediation:read',
    'remediation:request',
    'remediation:approve',
    'remediation:execute',
    'audit:read',
    'settings:write',
    'demo:control',
  ],
  ORG_OWNER: [
    'org:read',
    'org:write',
    'org:members:manage',
    'apps:read',
    'apps:write',
    'apps:credentials:manage',
    'telemetry:read',
    'telemetry:ingest',
    'alerts:read',
    'alerts:write',
    'alerts:acknowledge',
    'incidents:read',
    'incidents:write',
    'incidents:resolve',
    'ai:investigate',
    'remediation:read',
    'remediation:request',
    'remediation:approve',
    'remediation:execute',
    'audit:read',
    'settings:write',
    'demo:control',
  ],
  ORG_ADMIN: [
    'org:read',
    'org:write',
    'org:members:manage',
    'apps:read',
    'apps:write',
    'apps:credentials:manage',
    'telemetry:read',
    'telemetry:ingest',
    'alerts:read',
    'alerts:write',
    'alerts:acknowledge',
    'incidents:read',
    'incidents:write',
    'incidents:resolve',
    'ai:investigate',
    'remediation:read',
    'remediation:request',
    'remediation:approve',
    'remediation:execute',
    'audit:read',
    'settings:write',
    'demo:control',
  ],
  ENGINEER: [
    'org:read',
    'apps:read',
    'apps:write',
    'telemetry:read',
    'telemetry:ingest',
    'alerts:read',
    'alerts:write',
    'alerts:acknowledge',
    'incidents:read',
    'incidents:write',
    'incidents:resolve',
    'ai:investigate',
    'remediation:read',
    'remediation:request',
    'demo:control',
  ],
  VIEWER: [
    'org:read',
    'apps:read',
    'telemetry:read',
    'alerts:read',
    'incidents:read',
    'remediation:read',
  ],
};

export type Severity = 'SEV1_CRITICAL' | 'SEV2_HIGH' | 'SEV3_MEDIUM' | 'SEV4_LOW';

export type LogSeverity = 'DEBUG' | 'INFO' | 'WARN' | 'ERROR' | 'FATAL';

export type HealthStatus = 'HEALTHY' | 'DEGRADED' | 'CRITICAL' | 'UNKNOWN';

export type AlertRuleType =
  | 'METRIC_THRESHOLD'
  | 'ERROR_RATE'
  | 'LATENCY_P95'
  | 'RESOURCE_USAGE'
  | 'AVAILABILITY';

export type AlertOperator = 'GT' | 'GTE' | 'LT' | 'LTE' | 'EQ';

export type AlertStatus = 'FIRING' | 'ACKNOWLEDGED' | 'RESOLVED' | 'SUPPRESSED';

export type IncidentStatus =
  | 'OPEN'
  | 'ACKNOWLEDGED'
  | 'INVESTIGATING'
  | 'MITIGATING'
  | 'RESOLVED'
  | 'CLOSED';

export type RemediationActionType =
  | 'RESTART_DEMO_SERVICE'
  | 'ROLLBACK_DEMO_DEPLOYMENT'
  | 'DISABLE_UNHEALTHY_INSTANCE'
  | 'RESET_CONNECTION_POOL'
  | 'TRIGGER_DIAGNOSTIC_TASK';

export const ALLOWLISTED_REMEDIATION_ACTIONS: readonly RemediationActionType[] = [
  'RESTART_DEMO_SERVICE',
  'ROLLBACK_DEMO_DEPLOYMENT',
  'DISABLE_UNHEALTHY_INSTANCE',
  'RESET_CONNECTION_POOL',
  'TRIGGER_DIAGNOSTIC_TASK',
] as const;

export type RemediationStatus =
  | 'PENDING_APPROVAL'
  | 'APPROVED'
  | 'REJECTED'
  | 'EXECUTING'
  | 'SUCCEEDED'
  | 'FAILED'
  | 'ROLLED_BACK';

export type ChaosScenarioId =
  | 'normal'
  | 'latency_spike'
  | 'http_500_storm'
  | 'db_connection_exhaustion'
  | 'memory_pressure'
  | 'service_unavailability'
  | 'dependency_failure';

export interface ChaosScenarioMeta {
  id: ChaosScenarioId;
  name: string;
  targetService: string;
  description: string;
  expectedSymptoms: string[];
  recommendedAction: RemediationActionType;
}

export const CHAOS_SCENARIOS: ChaosScenarioMeta[] = [
  {
    id: 'normal',
    name: 'Normal Baseline Traffic',
    targetService: 'all',
    description: 'Healthy synthetic e-commerce traffic across Store, Payment, and Delivery APIs.',
    expectedSymptoms: ['Error rate < 0.5%', 'P95 latency < 140ms', 'All spans OK'],
    recommendedAction: 'TRIGGER_DIAGNOSTIC_TASK',
  },
  {
    id: 'latency_spike',
    name: 'Downstream Payment Latency Surge',
    targetService: 'demo-payment',
    description: 'Simulates fraud-engine lock contention pushing P95 latency above 1,200ms.',
    expectedSymptoms: ['P95 latency > 1100ms', 'Slow spans in demo-payment', 'Upstream store slowdown'],
    recommendedAction: 'RESTART_DEMO_SERVICE',
  },
  {
    id: 'http_500_storm',
    name: 'HTTP 500 Regression (Canary v2.4.1)',
    targetService: 'demo-payment',
    description: 'Simulates a NullReferencePaymentGatewayError surge on /api/payments/authorize.',
    expectedSymptoms: ['HTTP 500 error rate > 35%', 'Clustered stack trace exceptions', 'Failed checkout traces'],
    recommendedAction: 'ROLLBACK_DEMO_DEPLOYMENT',
  },
  {
    id: 'db_connection_exhaustion',
    name: 'Database Connection Pool Exhaustion',
    targetService: 'demo-payment',
    description: 'Simulates leaked PostgreSQL transactions exhausting max_connections (100/100).',
    expectedSymptoms: ['DB pool utilization 100%', 'FATAL: remaining connection slots reserved', 'DB query timeout spans'],
    recommendedAction: 'RESET_CONNECTION_POOL',
  },
  {
    id: 'memory_pressure',
    name: 'Container Memory Leak & GC Thrashing',
    targetService: 'demo-delivery',
    description: 'Simulates unbounded route-cache growth pushing container memory > 93%.',
    expectedSymptoms: ['Memory usage > 92%', 'GC pause warning logs', 'Elevated dispatch latency'],
    recommendedAction: 'RESTART_DEMO_SERVICE',
  },
  {
    id: 'service_unavailability',
    name: 'Delivery Service Unavailability (503)',
    targetService: 'demo-delivery',
    description: 'Simulates readiness probe failure returning HTTP 503 on demo-delivery.',
    expectedSymptoms: ['Service availability < 30%', 'CircuitBreakerOpen errors in demo-store', 'Critical health status'],
    recommendedAction: 'DISABLE_UNHEALTHY_INSTANCE',
  },
  {
    id: 'dependency_failure',
    name: 'Cascading Upstream/Downstream Timeout',
    targetService: 'demo-store',
    description: 'Simulates cascading network timeouts across Store -> Payment & Delivery dependencies.',
    expectedSymptoms: ['Multi-hop trace timeouts', 'Degraded edges on Dependency Map', 'Correlated gateway logs'],
    recommendedAction: 'ROLLBACK_DEMO_DEPLOYMENT',
  },
];

export interface ServiceDependencyNode {
  id: string;
  name: string;
  slug: string;
  type: 'SERVICE' | 'DATABASE' | 'CACHE' | 'EXTERNAL';
  health: HealthStatus;
  requestCount: number;
  requestsPerSecond: number;
  errorRate: number;
  avgLatencyMs: number;
  p95LatencyMs: number;
}

export interface ServiceDependencyEdge {
  id: string;
  source: string;
  target: string;
  callCount: number;
  requestsPerSecond: number;
  errorCount: number;
  errorRate: number;
  avgLatencyMs: number;
  p95LatencyMs: number;
  status: HealthStatus;
}

export interface AIInvestigationAgentStep {
  agent_id: string;
  agent_name: string;
  status: 'COMPLETED' | 'DEGRADED' | 'SKIPPED';
  duration_ms: number;
  summary: string;
  findings_count: number;
}

export interface AIVerifiedFact {
  fact_id: string;
  statement: string;
  source_type: 'METRIC' | 'LOG' | 'TRACE' | 'DEPLOYMENT' | 'INFRASTRUCTURE' | 'ALERT';
  evidence_refs: string[];
  observed_at: string;
}

export interface AIObservedEvidence {
  evidence_id: string;
  evidence_type: 'METRIC_ANOMALY' | 'LOG_CLUSTER' | 'TRACE_SPAN' | 'INFRASTRUCTURE_SNAPSHOT' | 'DEPLOYMENT_CHANGE' | 'ALERT_EVENT';
  service_name: string;
  summary: string;
  raw_excerpt: Record<string, unknown>;
  relevance_score: number;
  observed_at: string;
}

export interface AIRootCauseHypothesis {
  hypothesis_id: string;
  rank: number;
  title: string;
  explanation: string;
  confidence: number;
  supporting_evidence_ids: string[];
  contradicting_or_missing: string[];
}

export interface AIRecommendationItem {
  category: 'INVESTIGATION_STEP' | 'REMEDIATION_ACTION' | 'PREVENTIVE_MEASURE';
  priority: 'IMMEDIATE' | 'HIGH' | 'MEDIUM' | 'LOW';
  title: string;
  rationale: string;
  action_type?: RemediationActionType;
  target_service?: string;
  risk_level: 'LOW' | 'MEDIUM' | 'HIGH';
  requires_human_approval: boolean;
  confidence: number;
  supporting_evidence_ids: string[];
}

export interface AIInvestigationReport {
  incident_id: string;
  inference_mode: 'ollama_llm' | 'deterministic_fallback';
  model_name: string;
  duration_ms: number;
  severity_assessment: Severity;
  affected_services: string[];
  executive_summary: string;
  confidence_score: number;
  prompt_injection_detected: boolean;
  prompt_injection_notes: string[];
  agent_steps: AIInvestigationAgentStep[];
  verified_facts: AIVerifiedFact[];
  observed_evidence: AIObservedEvidence[];
  hypotheses: AIRootCauseHypothesis[];
  recommendations: AIRecommendationItem[];
  unknown_information: string[];
}
