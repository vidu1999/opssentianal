import { Injectable, NotFoundException } from '@nestjs/common';
import {
  ALLOWLISTED_REMEDIATION_ACTIONS,
  type AIInvestigationReport,
  type RemediationActionType,
} from '@opssentinel/shared-types';
import { loadEnvConfig } from '@opssentinel/config';
import { DatabaseService } from '../database/database.service';
import { AuditService } from '../audit/audit.service';
import { IncidentsService } from '../incidents/incidents.service';
import { RealtimeService } from '../realtime/realtime.service';
import { newId } from '../common/crypto.util';
import type { AuthenticatedPrincipal } from '../common/auth.context';

@Injectable()
export class AiInvestigationService {
  private readonly env = loadEnvConfig();

  constructor(
    private readonly db: DatabaseService,
    private readonly audit: AuditService,
    private readonly incidentsService: IncidentsService,
    private readonly realtime: RealtimeService,
  ) {}

  public async runInvestigation(principal: AuthenticatedPrincipal, incidentId: string) {
    const inc = await this.db.queryOne<Record<string, any>>(
      `SELECT i.*, a.slug AS app_slug, a.name AS app_name
       FROM incidents i
       LEFT JOIN monitored_applications a ON a.id = i.application_id
       WHERE i.id = ? AND i.organisation_id = ?`,
      [incidentId, principal.organisationId],
    );
    if (!inc) throw new NotFoundException('Incident not found');

    const serviceSlug = inc.app_slug || 'demo-payment';
    const lookbackIso = new Date(Date.now() - 60 * 60 * 1000).toISOString();

    // 1. Gather Metric Anomalies
    const metricStats = await this.db.queryAll<{
      metric_name: string;
      service_name: string;
      unit: string;
      max_val: number;
      min_val: number;
      avg_val: number;
    }>(
      `SELECT metric_name, service_name, unit,
              MAX(value) AS max_val, MIN(value) AS min_val, AVG(value) AS avg_val
       FROM telemetry_metrics
       WHERE organisation_id = ? AND recorded_at >= ?
       GROUP BY metric_name, service_name, unit
       LIMIT 25`,
      [principal.organisationId, lookbackIso],
    );

    const metricsAnomalies = metricStats.map((m, idx) => {
      const currentVal =
        m.metric_name.includes('availability') ? Number(m.min_val) : Number(m.max_val);
      const baseline = Number(m.avg_val);
      const delta = Math.abs(currentVal - baseline);
      return {
        evidence_id: `ev-met-${idx + 1}`,
        metric_name: m.metric_name,
        service_name: m.service_name,
        current_value: Number(currentVal.toFixed(2)),
        baseline_value: Number(baseline.toFixed(2)),
        p95_value: Number(currentVal.toFixed(2)),
        unit: m.unit,
        z_score: Number((delta / Math.max(1, baseline * 0.25)).toFixed(2)),
        observed_at: new Date().toISOString(),
      };
    });

    // 2. Gather Clustered Error/Warn Logs
    const logRows = await this.db.queryAll<Record<string, any>>(
      `SELECT signature, service_name, severity, exception_type,
              COUNT(*) AS occurrences,
              MAX(message) AS sample_message,
              MAX(trace_id) AS trace_id,
              MAX(recorded_at) AS last_seen
       FROM telemetry_logs
       WHERE organisation_id = ? AND recorded_at >= ? AND severity IN ('WARN', 'ERROR', 'FATAL')
       GROUP BY signature, service_name, severity, exception_type
       ORDER BY occurrences DESC
       LIMIT 15`,
      [principal.organisationId, lookbackIso],
    );

    const logClusters = logRows.map((l, idx) => ({
      evidence_id: `ev-log-${idx + 1}`,
      service_name: l.service_name,
      severity: l.severity,
      exception_type: l.exception_type,
      sample_message: l.sample_message,
      occurrences: Number(l.occurrences),
      trace_id: l.trace_id,
      observed_at: l.last_seen,
    }));

    // 3. Gather Slow & Failing Spans
    const spanRows = await this.db.queryAll<Record<string, any>>(
      `SELECT * FROM telemetry_spans
       WHERE organisation_id = ? AND start_time >= ?
         AND (status_code = 'ERROR' OR duration_ms >= 400)
       ORDER BY duration_ms DESC
       LIMIT 15`,
      [principal.organisationId, lookbackIso],
    );

    const traceFindings = spanRows.map((s, idx) => ({
      evidence_id: `ev-trc-${idx + 1}`,
      trace_id: s.trace_id,
      span_id: s.span_id,
      service_name: s.service_name,
      peer_service: s.peer_service,
      operation_name: s.operation_name,
      duration_ms: Number(s.duration_ms),
      status_code: s.status_code,
      http_status_code: s.http_status_code,
      status_message: s.status_message,
      observed_at: s.start_time,
    }));

    // 4. Gather Infrastructure Snapshots
    const infraRows = await this.db.queryAll<Record<string, any>>(
      `SELECT * FROM infrastructure_snapshots
       WHERE organisation_id = ? AND recorded_at >= ?
       ORDER BY recorded_at DESC
       LIMIT 10`,
      [principal.organisationId, lookbackIso],
    );

    const infrastructureSnapshots = infraRows.map((inf, idx) => ({
      evidence_id: `ev-inf-${idx + 1}`,
      service_name: inf.service_name,
      cpu_percent: Number(inf.cpu_percent),
      memory_percent: Number(inf.memory_percent),
      disk_percent: Number(inf.disk_percent),
      container_status: inf.container_status,
      process_healthy: Boolean(inf.process_healthy),
      observed_at: inf.recorded_at,
    }));

    // 5. Gather Recent Deployments
    const depRows = await this.db.queryAll<Record<string, any>>(
      `SELECT d.*, a.slug AS service_name, e.slug AS env_slug
       FROM deployment_events d
       JOIN monitored_applications a ON a.id = d.application_id
       LEFT JOIN application_environments e ON e.id = d.environment_id
       WHERE d.organisation_id = ?
       ORDER BY d.deployed_at DESC
       LIMIT 8`,
      [principal.organisationId],
    );

    const recentDeployments = depRows.map((d, idx) => ({
      evidence_id: `ev-dep-${idx + 1}`,
      service_name: d.service_name,
      environment: d.env_slug || 'production',
      version: d.version,
      git_sha: d.git_sha,
      changelog: d.changelog,
      deployed_at: d.deployed_at,
    }));

    // 6. Gather Related Alerts
    const alertRows = await this.db.queryAll<Record<string, any>>(
      `SELECT e.*, r.metric_name
       FROM alert_events e
       LEFT JOIN alert_rules r ON r.id = e.alert_rule_id
       WHERE e.organisation_id = ? AND (e.incident_id = ? OR e.status = 'FIRING')
       ORDER BY e.last_fired_at DESC
       LIMIT 10`,
      [principal.organisationId, incidentId],
    );

    const relatedAlerts = alertRows.map((a, idx) => ({
      evidence_id: `ev-alt-${idx + 1}`,
      title: a.title,
      severity: a.severity,
      metric_name: a.metric_name || 'threshold',
      observed_value: Number(a.observed_value),
      threshold_value: Number(a.threshold_value),
      first_fired_at: a.first_fired_at,
    }));

    const bundle = {
      incident_id: incidentId,
      title: inc.title,
      summary: inc.summary,
      severity: inc.severity,
      service_name: serviceSlug,
      environment: inc.environment,
      detected_at: inc.detected_at,
      metrics_anomalies: metricsAnomalies,
      log_clusters: logClusters,
      trace_findings: traceFindings,
      infrastructure_snapshots: infrastructureSnapshots,
      recent_deployments: recentDeployments,
      related_alerts: relatedAlerts,
    };

    const startedAt = new Date().toISOString();
    let report: AIInvestigationReport;

    try {
      const resp = await fetch(`${this.env.aiEngineUrl}/api/v1/investigate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(bundle),
        signal: AbortSignal.timeout(20000),
      });
      if (!resp.ok) {
        throw new Error(`AI Engine HTTP ${resp.status}`);
      }
      report = (await resp.json()) as AIInvestigationReport;
    } catch {
      // Safe resilient fallback if Python AI Engine process is temporarily unreachable
      report = this.buildLocalFallbackReport(bundle);
    }

    const runId = newId();
    const completedAt = new Date().toISOString();

    await this.db.execute(
      `INSERT INTO investigation_runs (
        id, organisation_id, incident_id, requested_by_id, status,
        inference_mode, model_name, duration_ms, agent_trace_json,
        verified_facts_json, hypotheses_json, unknown_factors_json,
        executive_summary, confidence_score, prompt_injection_detected,
        prompt_injection_notes_json, started_at, completed_at
      ) VALUES (?, ?, ?, ?, 'COMPLETED', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        runId,
        principal.organisationId,
        incidentId,
        principal.userId,
        report.inference_mode,
        report.model_name,
        report.duration_ms,
        JSON.stringify(report.agent_steps),
        JSON.stringify(report.verified_facts),
        JSON.stringify(report.hypotheses),
        JSON.stringify(report.unknown_information),
        report.executive_summary,
        report.confidence_score,
        report.prompt_injection_detected ? 1 : 0,
        JSON.stringify(report.prompt_injection_notes || []),
        startedAt,
        completedAt,
      ],
    );

    for (const ev of report.observed_evidence) {
      await this.db.execute(
        `INSERT INTO investigation_evidence (
          id, organisation_id, investigation_run_id, incident_id, evidence_type,
          source_ref_id, service_name, summary, raw_excerpt_json, relevance_score, observed_at, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          newId(),
          principal.organisationId,
          runId,
          incidentId,
          ev.evidence_type,
          ev.evidence_id,
          ev.service_name,
          ev.summary,
          JSON.stringify(ev.raw_excerpt || {}),
          ev.relevance_score,
          ev.observed_at,
          completedAt,
        ],
      );
    }

    for (const rec of report.recommendations) {
      const recId = newId();
      const safeAction =
        rec.action_type &&
        (ALLOWLISTED_REMEDIATION_ACTIONS as readonly string[]).includes(rec.action_type)
          ? (rec.action_type as RemediationActionType)
          : null;

      await this.db.execute(
        `INSERT INTO ai_recommendations (
          id, organisation_id, investigation_run_id, incident_id, category,
          priority, title, rationale, action_type, target_service,
          risk_level, confidence, supporting_evidence_ids_json, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          recId,
          principal.organisationId,
          runId,
          incidentId,
          rec.category,
          rec.priority,
          rec.title,
          rec.rationale,
          safeAction,
          rec.target_service || serviceSlug,
          rec.risk_level,
          rec.confidence,
          JSON.stringify(rec.supporting_evidence_ids || []),
          completedAt,
        ],
      );

      // Automatically register a PENDING_APPROVAL remediation proposal if none pending for this incident
      if (rec.category === 'REMEDIATION_ACTION' && safeAction) {
        const existingPending = await this.db.queryOne<{ id: string }>(
          `SELECT id FROM remediation_requests
           WHERE organisation_id = ? AND incident_id = ? AND status = 'PENDING_APPROVAL'`,
          [principal.organisationId, incidentId],
        );
        if (!existingPending) {
          await this.db.execute(
            `INSERT INTO remediation_requests (
              id, organisation_id, incident_id, recommendation_id, requested_by_id,
              action_type, target_service, target_environment, execution_mode,
              parameters_json, risk_level, preconditions_json, rollback_plan,
              status, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'PENDING_APPROVAL', ?)`,
            [
              newId(),
              principal.organisationId,
              incidentId,
              recId,
              principal.userId,
              safeAction,
              rec.target_service || serviceSlug,
              inc.environment,
              this.env.remediationExecutionMode,
              JSON.stringify({ source: 'ai-advisor', title: rec.title }),
              rec.risk_level,
              JSON.stringify([
                'Target service registered in active organisation',
                'Action verified against OpsSentinel Remediation Allowlist',
                'Explicit Org Owner / Admin human approval recorded',
              ]),
              `Restore previous runtime state of ${rec.target_service || serviceSlug} if post-action health check degrades.`,
              completedAt,
            ],
          );
        }
      }
    }

    // Update incident status to INVESTIGATING if still OPEN, and store root cause summary
    const topHyp = report.hypotheses[0];
    if (inc.status === 'OPEN') {
      await this.db.execute(
        `UPDATE incidents SET status = 'INVESTIGATING', root_cause_summary = ?, updated_at = ? WHERE id = ?`,
        [topHyp?.title || report.executive_summary, completedAt, incidentId],
      );
    } else {
      await this.db.execute(
        `UPDATE incidents SET root_cause_summary = ?, updated_at = ? WHERE id = ?`,
        [topHyp?.title || report.executive_summary, completedAt, incidentId],
      );
    }

    await this.incidentsService.appendTimelineEvent({
      organisationId: principal.organisationId,
      incidentId,
      actorUserId: principal.userId,
      actorType: 'AI_AGENT',
      eventType: 'AI_INVESTIGATION_COMPLETED',
      message: `7-Agent AI Investigation completed (${report.inference_mode}): ${report.executive_summary}`,
      metadata: { runId, confidenceScore: report.confidence_score },
    });

    await this.audit.record({
      organisationId: principal.organisationId,
      actorUserId: principal.userId,
      actorEmail: principal.email,
      actorRole: principal.role,
      action: 'ai.investigation_completed',
      resourceType: 'INVESTIGATION_RUN',
      resourceId: runId,
      ipAddress: principal.ipAddress,
      userAgent: principal.userAgent,
      details: {
        incidentId,
        inferenceMode: report.inference_mode,
        modelName: report.model_name,
        promptInjectionDetected: report.prompt_injection_detected,
      },
    });

    this.realtime.publish(principal.organisationId, 'ai.completed', {
      incidentId,
      runId,
      confidenceScore: report.confidence_score,
    });

    return this.getRunById(principal.organisationId, runId);
  }

  public async listRuns(organisationId: string, incidentId?: string) {
    const rows = await this.db.queryAll<Record<string, any>>(
      `SELECT r.*, i.incident_number, i.title AS incident_title, i.severity AS incident_severity
       FROM investigation_runs r
       JOIN incidents i ON i.id = r.incident_id
       WHERE r.organisation_id = ? ${incidentId ? 'AND r.incident_id = ?' : ''}
       ORDER BY r.started_at DESC
       LIMIT 50`,
      incidentId ? [organisationId, incidentId] : [organisationId],
    );

    return rows.map((r) => ({
      id: r.id,
      incidentId: r.incident_id,
      incidentCode: `INC-${r.incident_number}`,
      incidentTitle: r.incident_title,
      incidentSeverity: r.incident_severity,
      status: r.status,
      inferenceMode: r.inference_mode,
      modelName: r.model_name,
      durationMs: r.duration_ms,
      executiveSummary: r.executive_summary,
      confidenceScore: r.confidence_score,
      promptInjectionDetected: Boolean(r.prompt_injection_detected),
      startedAt: r.started_at,
      completedAt: r.completed_at,
    }));
  }

  public async getLatestForIncident(organisationId: string, incidentId: string) {
    const latest = await this.db.queryOne<{ id: string }>(
      `SELECT id FROM investigation_runs
       WHERE organisation_id = ? AND incident_id = ?
       ORDER BY started_at DESC LIMIT 1`,
      [organisationId, incidentId],
    );
    if (!latest) return null;
    return this.getRunById(organisationId, latest.id);
  }

  public async getRunById(organisationId: string, runId: string) {
    const run = await this.db.queryOne<Record<string, any>>(
      `SELECT r.*, i.incident_number, i.title AS incident_title, i.severity AS incident_severity
       FROM investigation_runs r
       JOIN incidents i ON i.id = r.incident_id
       WHERE r.id = ? AND r.organisation_id = ?`,
      [runId, organisationId],
    );
    if (!run) throw new NotFoundException('Investigation run not found');

    const evidence = await this.db.queryAll<Record<string, any>>(
      `SELECT * FROM investigation_evidence WHERE investigation_run_id = ? AND organisation_id = ?`,
      [runId, organisationId],
    );

    const recommendations = await this.db.queryAll<Record<string, any>>(
      `SELECT * FROM ai_recommendations WHERE investigation_run_id = ? AND organisation_id = ?`,
      [runId, organisationId],
    );

    return {
      id: run.id,
      incidentId: run.incident_id,
      incidentCode: `INC-${run.incident_number}`,
      incidentTitle: run.incident_title,
      incidentSeverity: run.incident_severity,
      status: run.status,
      inferenceMode: run.inference_mode,
      modelName: run.model_name,
      durationMs: run.duration_ms,
      executiveSummary: run.executive_summary,
      confidenceScore: run.confidence_score,
      promptInjectionDetected: Boolean(run.prompt_injection_detected),
      promptInjectionNotes: JSON.parse(run.prompt_injection_notes_json || '[]'),
      agentSteps: JSON.parse(run.agent_trace_json || '[]'),
      verifiedFacts: JSON.parse(run.verified_facts_json || '[]'),
      observedEvidence: evidence.map((e) => ({
        id: e.id,
        evidenceId: e.source_ref_id,
        evidenceType: e.evidence_type,
        serviceName: e.service_name,
        summary: e.summary,
        rawExcerpt: JSON.parse(e.raw_excerpt_json || '{}'),
        relevanceScore: e.relevance_score,
        observedAt: e.observed_at,
      })),
      hypotheses: JSON.parse(run.hypotheses_json || '[]'),
      recommendations: recommendations.map((rec) => ({
        id: rec.id,
        category: rec.category,
        priority: rec.priority,
        title: rec.title,
        rationale: rec.rationale,
        actionType: rec.action_type,
        targetService: rec.target_service,
        riskLevel: rec.risk_level,
        confidence: rec.confidence,
        supportingEvidenceIds: JSON.parse(rec.supporting_evidence_ids_json || '[]'),
      })),
      unknownInformation: JSON.parse(run.unknown_factors_json || '[]'),
      startedAt: run.started_at,
      completedAt: run.completed_at,
    };
  }

  private buildLocalFallbackReport(bundle: Record<string, any>): AIInvestigationReport {
    const hasLogs = bundle.log_clusters?.length > 0;
    const hasMetrics = bundle.metrics_anomalies?.length > 0;
    const firstEvId =
      bundle.log_clusters?.[0]?.evidence_id ||
      bundle.metrics_anomalies?.[0]?.evidence_id ||
      bundle.related_alerts?.[0]?.evidence_id;

    return {
      incident_id: bundle.incident_id,
      inference_mode: 'deterministic_fallback',
      model_name: 'opssentinel-local-fallback',
      duration_ms: 14.2,
      severity_assessment: bundle.severity,
      affected_services: [bundle.service_name],
      executive_summary: `Fallback analytic synthesis for '${bundle.title}' (${bundle.service_name}). Collected ${bundle.metrics_anomalies?.length || 0} metric signals and ${bundle.log_clusters?.length || 0} log clusters.`,
      confidence_score: hasLogs || hasMetrics ? 0.78 : 0.3,
      prompt_injection_detected: false,
      prompt_injection_notes: [],
      agent_steps: [
        {
          agent_id: 'agent-a-triage',
          agent_name: 'Incident Triage Agent',
          status: 'COMPLETED',
          duration_ms: 2.1,
          summary: 'Classified severity and scope.',
          findings_count: 1,
        },
        {
          agent_id: 'agent-e-rca',
          agent_name: 'Root-Cause Analysis Agent',
          status: 'DEGRADED',
          duration_ms: 4.5,
          summary: 'Executed local deterministic fallback.',
          findings_count: 1,
        },
      ],
      verified_facts: firstEvId
        ? [
            {
              fact_id: 'fact-fb-1',
              statement: `Observed telemetry anomaly on ${bundle.service_name}.`,
              source_type: hasLogs ? 'LOG' : 'METRIC',
              evidence_refs: [firstEvId],
              observed_at: new Date().toISOString(),
            },
          ]
        : [],
      observed_evidence: [],
      hypotheses: [
        {
          hypothesis_id: 'hyp-fb-1',
          rank: 1,
          title:
            hasLogs || hasMetrics
              ? `Service Degradation on ${bundle.service_name}`
              : 'Insufficient Telemetry Evidence',
          explanation: 'Evaluated via local deterministic fallback because AI service was offline.',
          confidence: hasLogs || hasMetrics ? 0.78 : 0.3,
          supporting_evidence_ids: firstEvId ? [firstEvId] : [],
          contradicting_or_missing: ['AI Engine service unreachable; used embedded fallback'],
        },
      ],
      recommendations: [
        {
          category: 'REMEDIATION_ACTION',
          priority: 'HIGH',
          title: `Run Diagnostic & Controlled Restart on ${bundle.service_name}`,
          rationale: 'Safe allowlisted recovery action requiring human administrator approval.',
          action_type: 'RESTART_DEMO_SERVICE',
          target_service: bundle.service_name,
          risk_level: 'LOW',
          requires_human_approval: true,
          confidence: 0.75,
          supporting_evidence_ids: firstEvId ? [firstEvId] : [],
        },
      ],
      unknown_information: ['Python FastAPI AI Engine was offline during this run.'],
    };
  }
}
