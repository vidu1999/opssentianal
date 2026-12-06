import { Injectable, NotFoundException } from '@nestjs/common';
import type { IncidentStatus, Severity } from '@opssentinel/shared-types';
import { DatabaseService } from '../database/database.service';
import { AuditService } from '../audit/audit.service';
import { RealtimeService } from '../realtime/realtime.service';
import { newId } from '../common/crypto.util';
import type { AuthenticatedPrincipal } from '../common/auth.context';

@Injectable()
export class IncidentsService {
  constructor(
    private readonly db: DatabaseService,
    private readonly audit: AuditService,
    private readonly realtime: RealtimeService,
  ) {}

  private async nextIncidentNumber(organisationId: string): Promise<number> {
    const row = await this.db.queryOne<{ max_num: number | null }>(
      `SELECT MAX(incident_number) AS max_num FROM incidents WHERE organisation_id = ?`,
      [organisationId],
    );
    return (row?.max_num || 100) + 1;
  }

  public async list(
    organisationId: string,
    filters: { status?: string; severity?: string; applicationId?: string },
  ) {
    const clauses = ['i.organisation_id = ?'];
    const params: unknown[] = [organisationId];

    if (filters.status && filters.status !== 'ALL') {
      clauses.push('i.status = ?');
      params.push(filters.status);
    }
    if (filters.severity && filters.severity !== 'ALL') {
      clauses.push('i.severity = ?');
      params.push(filters.severity);
    }
    if (filters.applicationId) {
      clauses.push('i.application_id = ?');
      params.push(filters.applicationId);
    }

    const rows = await this.db.queryAll<Record<string, any>>(
      `SELECT i.*, a.name AS application_name, a.slug AS application_slug
       FROM incidents i
       LEFT JOIN monitored_applications a ON a.id = i.application_id
       WHERE ${clauses.join(' AND ')}
       ORDER BY i.detected_at DESC
       LIMIT 150`,
      params,
    );

    const kpis = await this.computeIncidentKpis(organisationId);

    return {
      kpis,
      items: rows.map((r) => this.mapIncidentRow(r)),
    };
  }

  public async computeIncidentKpis(organisationId: string) {
    const all = await this.db.queryAll<{
      status: string;
      severity: string;
      mtta_seconds: number | null;
      mttr_seconds: number | null;
    }>(
      `SELECT status, severity, mtta_seconds, mttr_seconds FROM incidents WHERE organisation_id = ?`,
      [organisationId],
    );

    const openCount = all.filter((i) => i.status !== 'RESOLVED' && i.status !== 'CLOSED').length;
    const criticalOpenCount = all.filter(
      (i) => i.severity === 'SEV1_CRITICAL' && i.status !== 'RESOLVED' && i.status !== 'CLOSED',
    ).length;

    const mttas = all.map((i) => i.mtta_seconds).filter((v): v is number => typeof v === 'number');
    const mttrs = all.map((i) => i.mttr_seconds).filter((v): v is number => typeof v === 'number');

    const avgMttaSeconds =
      mttas.length > 0 ? Math.round(mttas.reduce((a, b) => a + b, 0) / mttas.length) : 0;
    const avgMttrSeconds =
      mttrs.length > 0 ? Math.round(mttrs.reduce((a, b) => a + b, 0) / mttrs.length) : 0;

    return {
      totalIncidents: all.length,
      openIncidents: openCount,
      criticalOpenIncidents: criticalOpenCount,
      avgMttaSeconds,
      avgMttrSeconds,
    };
  }

  public async createManual(
    principal: AuthenticatedPrincipal,
    input: {
      title: string;
      summary: string;
      applicationId?: string | null;
      environment: string;
      severity: Severity;
    },
  ) {
    const id = newId();
    const num = await this.nextIncidentNumber(principal.organisationId);
    const now = new Date().toISOString();

    await this.db.execute(
      `INSERT INTO incidents (
        id, organisation_id, incident_number, application_id, environment,
        title, summary, severity, status, source, detected_at, created_by_id, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'OPEN', 'MANUAL', ?, ?, ?)`,
      [
        id,
        principal.organisationId,
        num,
        input.applicationId || null,
        input.environment,
        input.title,
        input.summary,
        input.severity,
        now,
        principal.userId,
        now,
      ],
    );

    await this.appendTimelineEvent({
      organisationId: principal.organisationId,
      incidentId: id,
      actorUserId: principal.userId,
      actorType: 'USER',
      eventType: 'CREATED',
      message: `Manual incident INC-${num} created by ${principal.fullName} (${input.severity}).`,
      metadata: { severity: input.severity },
    });

    await this.audit.record({
      organisationId: principal.organisationId,
      actorUserId: principal.userId,
      actorEmail: principal.email,
      actorRole: principal.role,
      action: 'incident.created',
      resourceType: 'INCIDENT',
      resourceId: id,
      ipAddress: principal.ipAddress,
      userAgent: principal.userAgent,
      details: { incidentNumber: num, severity: input.severity, title: input.title },
    });

    this.realtime.publish(principal.organisationId, 'incident.created', {
      incidentId: id,
      incidentNumber: num,
      title: input.title,
      severity: input.severity,
    });

    return this.getById(principal.organisationId, id);
  }

  public async findOrCreateFromAlert(input: {
    organisationId: string;
    applicationId: string | null;
    environment: string;
    title: string;
    summary: string;
    severity: Severity;
    alertEventId: string;
  }): Promise<string> {
    const existing = await this.db.queryOne<{ id: string; incident_number: number }>(
      `SELECT id, incident_number FROM incidents
       WHERE organisation_id = ?
         AND (application_id = ? OR (? IS NULL AND application_id IS NULL))
         AND environment = ?
         AND status IN ('OPEN', 'ACKNOWLEDGED', 'INVESTIGATING', 'MITIGATING')
       ORDER BY detected_at DESC LIMIT 1`,
      [input.organisationId, input.applicationId, input.applicationId, input.environment],
    );

    if (existing) {
      await this.db.execute(`UPDATE alert_events SET incident_id = ? WHERE id = ?`, [
        existing.id,
        input.alertEventId,
      ]);
      await this.appendTimelineEvent({
        organisationId: input.organisationId,
        incidentId: existing.id,
        actorType: 'SYSTEM',
        eventType: 'ALERT_LINKED',
        message: `Correlated alert '${input.title}' grouped into active incident INC-${existing.incident_number}.`,
        metadata: { alertEventId: input.alertEventId },
      });
      return existing.id;
    }

    const id = newId();
    const num = await this.nextIncidentNumber(input.organisationId);
    const now = new Date().toISOString();

    await this.db.execute(
      `INSERT INTO incidents (
        id, organisation_id, incident_number, application_id, environment,
        title, summary, severity, status, source, detected_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'OPEN', 'AUTO_ALERT', ?, ?)`,
      [
        id,
        input.organisationId,
        num,
        input.applicationId,
        input.environment,
        input.title,
        input.summary,
        input.severity,
        now,
        now,
      ],
    );

    await this.db.execute(`UPDATE alert_events SET incident_id = ? WHERE id = ?`, [
      id,
      input.alertEventId,
    ]);

    await this.appendTimelineEvent({
      organisationId: input.organisationId,
      incidentId: id,
      actorType: 'SYSTEM',
      eventType: 'CREATED',
      message: `Incident INC-${num} automatically triggered by alert '${input.title}'.`,
      metadata: { alertEventId: input.alertEventId, severity: input.severity },
    });

    this.realtime.publish(input.organisationId, 'incident.created', {
      incidentId: id,
      incidentNumber: num,
      title: input.title,
      severity: input.severity,
    });

    return id;
  }

  public async getById(organisationId: string, incidentId: string) {
    const inc = await this.db.queryOne<Record<string, any>>(
      `SELECT i.*, a.name AS application_name, a.slug AS application_slug
       FROM incidents i
       LEFT JOIN monitored_applications a ON a.id = i.application_id
       WHERE i.id = ? AND i.organisation_id = ?`,
      [incidentId, organisationId],
    );
    if (!inc) throw new NotFoundException('Incident not found');

    const timeline = await this.db.queryAll<Record<string, any>>(
      `SELECT e.*, u.full_name AS actor_name, u.email AS actor_email
       FROM incident_events e
       LEFT JOIN users u ON u.id = e.actor_user_id
       WHERE e.incident_id = ? AND e.organisation_id = ?
       ORDER BY e.created_at ASC`,
      [incidentId, organisationId],
    );

    const assignments = await this.db.queryAll<Record<string, any>>(
      `SELECT ia.*, u.full_name, u.email
       FROM incident_assignments ia
       JOIN users u ON u.id = ia.assignee_user_id
       WHERE ia.incident_id = ? AND ia.organisation_id = ? AND ia.unassigned_at IS NULL`,
      [incidentId, organisationId],
    );

    const relatedAlerts = await this.db.queryAll<Record<string, any>>(
      `SELECT * FROM alert_events
       WHERE organisation_id = ? AND (incident_id = ? OR (application_id = ? AND application_id IS NOT NULL))
       ORDER BY last_fired_at DESC LIMIT 20`,
      [organisationId, incidentId, inc.application_id],
    );

    const serviceSlug = inc.application_slug || '';
    const windowStart = new Date(
      new Date(inc.detected_at).getTime() - 30 * 60 * 1000,
    ).toISOString();

    const relatedLogs = await this.db.queryAll<Record<string, any>>(
      `SELECT * FROM telemetry_logs
       WHERE organisation_id = ?
         AND recorded_at >= ?
         AND severity IN ('WARN', 'ERROR', 'FATAL')
         ${serviceSlug ? 'AND service_name = ?' : ''}
       ORDER BY recorded_at DESC LIMIT 30`,
      serviceSlug ? [organisationId, windowStart, serviceSlug] : [organisationId, windowStart],
    );

    const relatedSpans = await this.db.queryAll<Record<string, any>>(
      `SELECT * FROM telemetry_spans
       WHERE organisation_id = ?
         AND start_time >= ?
         AND (status_code = 'ERROR' OR duration_ms >= 400)
         ${serviceSlug ? 'AND (service_name = ? OR peer_service = ?)' : ''}
       ORDER BY start_time DESC LIMIT 25`,
      serviceSlug
        ? [organisationId, windowStart, serviceSlug, serviceSlug]
        : [organisationId, windowStart],
    );

    const investigations = await this.db.queryAll<Record<string, any>>(
      `SELECT id, status, inference_mode, model_name, duration_ms, executive_summary,
              confidence_score, prompt_injection_detected, started_at, completed_at
       FROM investigation_runs
       WHERE incident_id = ? AND organisation_id = ?
       ORDER BY started_at DESC`,
      [incidentId, organisationId],
    );

    const remediations = await this.db.queryAll<Record<string, any>>(
      `SELECT * FROM remediation_requests
       WHERE incident_id = ? AND organisation_id = ?
       ORDER BY created_at DESC`,
      [incidentId, organisationId],
    );

    return {
      ...this.mapIncidentRow(inc),
      timeline: timeline.map((t) => ({
        id: t.id,
        actorUserId: t.actor_user_id,
        actorName: t.actor_name || (t.actor_type === 'AI_AGENT' ? 'OpsSentinel AI Engine' : 'System'),
        actorType: t.actor_type,
        eventType: t.event_type,
        message: t.message,
        metadata: JSON.parse(t.metadata_json || '{}'),
        createdAt: t.created_at,
      })),
      assignments: assignments.map((a) => ({
        id: a.id,
        assigneeUserId: a.assignee_user_id,
        fullName: a.full_name,
        email: a.email,
        role: a.role,
        assignedAt: a.assigned_at,
      })),
      relatedAlerts: relatedAlerts.map((al) => ({
        id: al.id,
        title: al.title,
        message: al.message,
        severity: al.severity,
        status: al.status,
        observedValue: al.observed_value,
        thresholdValue: al.threshold_value,
        occurrences: al.occurrences,
        firstFiredAt: al.first_fired_at,
        lastFiredAt: al.last_fired_at,
      })),
      relatedLogs: relatedLogs.map((l) => ({
        id: l.id,
        serviceName: l.service_name,
        severity: l.severity,
        message: l.message,
        exceptionType: l.exception_type,
        traceId: l.trace_id,
        recordedAt: l.recorded_at,
      })),
      relatedTraces: relatedSpans.map((s) => ({
        traceId: s.trace_id,
        spanId: s.span_id,
        serviceName: s.service_name,
        peerService: s.peer_service,
        operationName: s.operation_name,
        durationMs: s.duration_ms,
        statusCode: s.status_code,
        httpStatusCode: s.http_status_code,
        startTime: s.start_time,
      })),
      investigations: investigations.map((inv) => ({
        id: inv.id,
        status: inv.status,
        inferenceMode: inv.inference_mode,
        modelName: inv.model_name,
        durationMs: inv.duration_ms,
        executiveSummary: inv.executive_summary,
        confidenceScore: inv.confidence_score,
        promptInjectionDetected: Boolean(inv.prompt_injection_detected),
        startedAt: inv.started_at,
        completedAt: inv.completed_at,
      })),
      remediations: remediations.map((rem) => ({
        id: rem.id,
        actionType: rem.action_type,
        targetService: rem.target_service,
        executionMode: rem.execution_mode,
        riskLevel: rem.risk_level,
        status: rem.status,
        createdAt: rem.created_at,
        completedAt: rem.completed_at,
      })),
    };
  }

  public async updateIncident(
    principal: AuthenticatedPrincipal,
    incidentId: string,
    input: {
      status?: IncidentStatus;
      severity?: Severity;
      rootCauseSummary?: string;
      resolutionNotes?: string;
    },
  ) {
    const current = await this.db.queryOne<Record<string, any>>(
      `SELECT * FROM incidents WHERE id = ? AND organisation_id = ?`,
      [incidentId, principal.organisationId],
    );
    if (!current) throw new NotFoundException('Incident not found');

    const now = new Date().toISOString();
    const detectedMs = new Date(current.detected_at).getTime();

    let acknowledgedAt = current.acknowledged_at;
    let mttaSeconds = current.mtta_seconds;
    let resolvedAt = current.resolved_at;
    let mttrSeconds = current.mttr_seconds;

    if (
      input.status &&
      ['ACKNOWLEDGED', 'INVESTIGATING', 'MITIGATING', 'RESOLVED'].includes(input.status) &&
      !acknowledgedAt
    ) {
      acknowledgedAt = now;
      mttaSeconds = Math.max(1, Math.round((Date.now() - detectedMs) / 1000));
    }

    if (input.status === 'RESOLVED' && !resolvedAt) {
      resolvedAt = now;
      mttrSeconds = Math.max(1, Math.round((Date.now() - detectedMs) / 1000));
      // Also resolve linked alerts
      await this.db.execute(
        `UPDATE alert_events SET status = 'RESOLVED', resolved_at = ? WHERE incident_id = ? AND status != 'RESOLVED'`,
        [now, incidentId],
      );
    }

    await this.db.execute(
      `UPDATE incidents
       SET status = ?, severity = ?, root_cause_summary = ?, resolution_notes = ?,
           acknowledged_at = ?, resolved_at = ?, mtta_seconds = ?, mttr_seconds = ?, updated_at = ?
       WHERE id = ? AND organisation_id = ?`,
      [
        input.status || current.status,
        input.severity || current.severity,
        input.rootCauseSummary ?? current.root_cause_summary,
        input.resolutionNotes ?? current.resolution_notes,
        acknowledgedAt,
        resolvedAt,
        mttaSeconds,
        mttrSeconds,
        now,
        incidentId,
        principal.organisationId,
      ],
    );

    if (input.status && input.status !== current.status) {
      await this.appendTimelineEvent({
        organisationId: principal.organisationId,
        incidentId,
        actorUserId: principal.userId,
        actorType: 'USER',
        eventType: input.status === 'RESOLVED' ? 'RESOLVED' : 'STATUS_CHANGED',
        message: `Incident status changed from ${current.status} to ${input.status} by ${principal.fullName}.${
          input.resolutionNotes ? ` Notes: ${input.resolutionNotes}` : ''
        }`,
        metadata: { previousStatus: current.status, newStatus: input.status },
      });
    }

    if (input.severity && input.severity !== current.severity) {
      await this.appendTimelineEvent({
        organisationId: principal.organisationId,
        incidentId,
        actorUserId: principal.userId,
        actorType: 'USER',
        eventType: 'SEVERITY_CHANGED',
        message: `Severity reclassified from ${current.severity} to ${input.severity}.`,
      });
    }

    await this.audit.record({
      organisationId: principal.organisationId,
      actorUserId: principal.userId,
      actorEmail: principal.email,
      actorRole: principal.role,
      action: 'incident.updated',
      resourceType: 'INCIDENT',
      resourceId: incidentId,
      ipAddress: principal.ipAddress,
      userAgent: principal.userAgent,
      details: input as Record<string, unknown>,
    });

    this.realtime.publish(principal.organisationId, 'incident.updated', {
      incidentId,
      status: input.status || current.status,
    });

    return this.getById(principal.organisationId, incidentId);
  }

  public async addNote(principal: AuthenticatedPrincipal, incidentId: string, note: string) {
    const current = await this.db.queryOne<{ id: string }>(
      `SELECT id FROM incidents WHERE id = ? AND organisation_id = ?`,
      [incidentId, principal.organisationId],
    );
    if (!current) throw new NotFoundException('Incident not found');

    await this.appendTimelineEvent({
      organisationId: principal.organisationId,
      incidentId,
      actorUserId: principal.userId,
      actorType: 'USER',
      eventType: 'NOTE_ADDED',
      message: note,
    });

    return this.getById(principal.organisationId, incidentId);
  }

  public async assignMember(
    principal: AuthenticatedPrincipal,
    incidentId: string,
    assigneeUserId: string,
    role: string,
  ) {
    const current = await this.db.queryOne<{ id: string }>(
      `SELECT id FROM incidents WHERE id = ? AND organisation_id = ?`,
      [incidentId, principal.organisationId],
    );
    if (!current) throw new NotFoundException('Incident not found');

    const member = await this.db.queryOne<{ full_name: string }>(
      `SELECT u.full_name FROM organisation_members m JOIN users u ON u.id = m.user_id
       WHERE m.organisation_id = ? AND m.user_id = ?`,
      [principal.organisationId, assigneeUserId],
    );
    if (!member) throw new NotFoundException('Assignee is not a member of this organisation');

    const now = new Date().toISOString();
    await this.db.execute(
      `INSERT INTO incident_assignments (
        id, organisation_id, incident_id, assignee_user_id, assigned_by_id, role, assigned_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [newId(), principal.organisationId, incidentId, assigneeUserId, principal.userId, role, now],
    );

    await this.appendTimelineEvent({
      organisationId: principal.organisationId,
      incidentId,
      actorUserId: principal.userId,
      actorType: 'USER',
      eventType: 'ASSIGNED',
      message: `Assigned ${member.full_name} as ${role}.`,
    });

    return this.getById(principal.organisationId, incidentId);
  }

  public async appendTimelineEvent(input: {
    organisationId: string;
    incidentId: string;
    actorUserId?: string | null;
    actorType: 'USER' | 'SYSTEM' | 'AI_AGENT';
    eventType: string;
    message: string;
    metadata?: Record<string, unknown>;
  }) {
    await this.db.execute(
      `INSERT INTO incident_events (
        id, organisation_id, incident_id, actor_user_id, actor_type, event_type, message, metadata_json, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        newId(),
        input.organisationId,
        input.incidentId,
        input.actorUserId ?? null,
        input.actorType,
        input.eventType,
        input.message,
        JSON.stringify(input.metadata || {}),
        new Date().toISOString(),
      ],
    );
  }

  private mapIncidentRow(r: Record<string, any>) {
    return {
      id: r.id,
      incidentNumber: Number(r.incident_number),
      code: `INC-${r.incident_number}`,
      organisationId: r.organisation_id,
      applicationId: r.application_id,
      applicationName: r.application_name || 'Platform Service',
      applicationSlug: r.application_slug || 'platform',
      environment: r.environment,
      title: r.title,
      summary: r.summary,
      severity: r.severity,
      status: r.status,
      source: r.source,
      rootCauseSummary: r.root_cause_summary,
      resolutionNotes: r.resolution_notes,
      detectedAt: r.detected_at,
      acknowledgedAt: r.acknowledged_at,
      resolvedAt: r.resolved_at,
      mttaSeconds: r.mtta_seconds,
      mttrSeconds: r.mttr_seconds,
      updatedAt: r.updated_at,
    };
  }
}
