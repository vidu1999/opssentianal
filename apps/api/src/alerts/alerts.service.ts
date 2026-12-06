import { Injectable, NotFoundException, OnModuleInit } from '@nestjs/common';
import type { AlertOperator, Severity } from '@opssentinel/shared-types';
import { DatabaseService } from '../database/database.service';
import { AuditService } from '../audit/audit.service';
import { QueueAndCacheService } from '../common/queue.service';
import { RealtimeService } from '../realtime/realtime.service';
import { IncidentsService } from '../incidents/incidents.service';
import { newId, sha256Hex } from '../common/crypto.util';
import type { AuthenticatedPrincipal } from '../common/auth.context';

@Injectable()
export class AlertsService implements OnModuleInit {
  private evaluatingOrgs = new Set<string>();

  constructor(
    private readonly db: DatabaseService,
    private readonly audit: AuditService,
    private readonly queue: QueueAndCacheService,
    private readonly realtime: RealtimeService,
    private readonly incidentsService: IncidentsService,
  ) {}

  onModuleInit(): void {
    this.queue.registerWorker<{ organisationId: string }>('alerts.evaluate', async (payload) => {
      await this.evaluateOrganisationRules(payload.organisationId);
    });

    this.queue.registerInterval(async () => {
      const orgs = await this.db.queryAll<{ id: string }>(`SELECT id FROM organisations`);
      for (const o of orgs) {
        await this.evaluateOrganisationRules(o.id);
      }
    }, 10000);
  }

  private compare(observed: number, op: AlertOperator, threshold: number): boolean {
    switch (op) {
      case 'GT':
        return observed > threshold;
      case 'GTE':
        return observed >= threshold;
      case 'LT':
        return observed < threshold;
      case 'LTE':
        return observed <= threshold;
      case 'EQ':
        return Math.abs(observed - threshold) < 0.0001;
      default:
        return observed > threshold;
    }
  }

  public async listRules(organisationId: string) {
    const rows = await this.db.queryAll<Record<string, any>>(
      `SELECT r.*, a.name AS application_name, a.slug AS application_slug
       FROM alert_rules r
       LEFT JOIN monitored_applications a ON a.id = r.application_id
       WHERE r.organisation_id = ?
       ORDER BY r.created_at DESC`,
      [organisationId],
    );
    return rows.map((r) => ({
      id: r.id,
      organisationId: r.organisation_id,
      applicationId: r.application_id,
      applicationName: r.application_name || 'All Monitored Services',
      applicationSlug: r.application_slug || null,
      environment: r.environment,
      name: r.name,
      description: r.description,
      ruleType: r.rule_type,
      metricName: r.metric_name,
      operator: r.operator,
      threshold: r.threshold,
      windowSeconds: r.window_seconds,
      cooldownSeconds: r.cooldown_seconds,
      severity: r.severity,
      autoCreateIncident: Boolean(r.auto_create_incident),
      enabled: Boolean(r.enabled),
      lastTriggeredAt: r.last_triggered_at,
      createdAt: r.created_at,
    }));
  }

  public async createRule(principal: AuthenticatedPrincipal, input: Record<string, any>) {
    const id = newId();
    const now = new Date().toISOString();
    await this.db.execute(
      `INSERT INTO alert_rules (
        id, organisation_id, application_id, environment, name, description,
        rule_type, metric_name, operator, threshold, window_seconds, cooldown_seconds,
        severity, auto_create_incident, enabled, created_by_id, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        id,
        principal.organisationId,
        input.applicationId || null,
        input.environment || 'production',
        input.name,
        input.description || '',
        input.ruleType,
        input.metricName,
        input.operator || 'GT',
        input.threshold,
        input.windowSeconds || 120,
        input.cooldownSeconds || 180,
        input.severity || 'SEV2_HIGH',
        input.autoCreateIncident === false ? 0 : 1,
        input.enabled === false ? 0 : 1,
        principal.userId,
        now,
        now,
      ],
    );

    await this.audit.record({
      organisationId: principal.organisationId,
      actorUserId: principal.userId,
      actorEmail: principal.email,
      actorRole: principal.role,
      action: 'alert_rule.created',
      resourceType: 'ALERT_RULE',
      resourceId: id,
      ipAddress: principal.ipAddress,
      userAgent: principal.userAgent,
      details: { name: input.name, metricName: input.metricName, threshold: input.threshold },
    });

    const rules = await this.listRules(principal.organisationId);
    return rules.find((r) => r.id === id);
  }

  public async updateRule(
    principal: AuthenticatedPrincipal,
    ruleId: string,
    input: Record<string, any>,
  ) {
    const existing = await this.db.queryOne<Record<string, any>>(
      `SELECT * FROM alert_rules WHERE id = ? AND organisation_id = ?`,
      [ruleId, principal.organisationId],
    );
    if (!existing) throw new NotFoundException('Alert rule not found');

    const now = new Date().toISOString();
    await this.db.execute(
      `UPDATE alert_rules
       SET name = ?, description = ?, rule_type = ?, metric_name = ?, operator = ?,
           threshold = ?, window_seconds = ?, cooldown_seconds = ?, severity = ?,
           auto_create_incident = ?, enabled = ?, updated_at = ?
       WHERE id = ? AND organisation_id = ?`,
      [
        input.name ?? existing.name,
        input.description ?? existing.description,
        input.ruleType ?? existing.rule_type,
        input.metricName ?? existing.metric_name,
        input.operator ?? existing.operator,
        input.threshold ?? existing.threshold,
        input.windowSeconds ?? existing.window_seconds,
        input.cooldownSeconds ?? existing.cooldown_seconds,
        input.severity ?? existing.severity,
        input.autoCreateIncident !== undefined
          ? input.autoCreateIncident
            ? 1
            : 0
          : existing.auto_create_incident,
        input.enabled !== undefined ? (input.enabled ? 1 : 0) : existing.enabled,
        now,
        ruleId,
        principal.organisationId,
      ],
    );

    await this.audit.record({
      organisationId: principal.organisationId,
      actorUserId: principal.userId,
      actorEmail: principal.email,
      actorRole: principal.role,
      action: 'alert_rule.updated',
      resourceType: 'ALERT_RULE',
      resourceId: ruleId,
      ipAddress: principal.ipAddress,
      userAgent: principal.userAgent,
      details: input,
    });

    const rules = await this.listRules(principal.organisationId);
    return rules.find((r) => r.id === ruleId);
  }

  public async listEvents(
    organisationId: string,
    filters: { status?: string; severity?: string; limit?: number },
  ) {
    const clauses = ['e.organisation_id = ?'];
    const params: unknown[] = [organisationId];

    if (filters.status && filters.status !== 'ALL') {
      clauses.push('e.status = ?');
      params.push(filters.status);
    }
    if (filters.severity && filters.severity !== 'ALL') {
      clauses.push('e.severity = ?');
      params.push(filters.severity);
    }

    const limit = Math.min(Math.max(Number(filters.limit || 100), 1), 300);
    params.push(limit);

    const rows = await this.db.queryAll<Record<string, any>>(
      `SELECT e.*, r.name AS rule_name, a.name AS application_name, a.slug AS application_slug
       FROM alert_events e
       LEFT JOIN alert_rules r ON r.id = e.alert_rule_id
       LEFT JOIN monitored_applications a ON a.id = e.application_id
       WHERE ${clauses.join(' AND ')}
       ORDER BY e.last_fired_at DESC
       LIMIT ?`,
      params,
    );

    return rows.map((e) => ({
      id: e.id,
      alertRuleId: e.alert_rule_id,
      ruleName: e.rule_name || 'Threshold Rule',
      applicationId: e.application_id,
      applicationName: e.application_name || 'Platform',
      applicationSlug: e.application_slug || null,
      environment: e.environment,
      fingerprint: e.fingerprint,
      groupKey: e.group_key,
      title: e.title,
      message: e.message,
      severity: e.severity,
      status: e.status,
      observedValue: Number(Number(e.observed_value).toFixed(2)),
      thresholdValue: Number(e.threshold_value),
      occurrences: Number(e.occurrences),
      firstFiredAt: e.first_fired_at,
      lastFiredAt: e.last_fired_at,
      acknowledgedAt: e.acknowledged_at,
      resolvedAt: e.resolved_at,
      incidentId: e.incident_id,
    }));
  }

  public async acknowledgeEvent(principal: AuthenticatedPrincipal, alertEventId: string) {
    const ev = await this.db.queryOne<Record<string, any>>(
      `SELECT * FROM alert_events WHERE id = ? AND organisation_id = ?`,
      [alertEventId, principal.organisationId],
    );
    if (!ev) throw new NotFoundException('Alert event not found');

    const now = new Date().toISOString();
    await this.db.execute(
      `UPDATE alert_events SET status = 'ACKNOWLEDGED', acknowledged_by_id = ?, acknowledged_at = ? WHERE id = ?`,
      [principal.userId, now, alertEventId],
    );

    await this.audit.record({
      organisationId: principal.organisationId,
      actorUserId: principal.userId,
      actorEmail: principal.email,
      actorRole: principal.role,
      action: 'alert.acknowledged',
      resourceType: 'ALERT_EVENT',
      resourceId: alertEventId,
      ipAddress: principal.ipAddress,
      userAgent: principal.userAgent,
    });

    this.realtime.publish(principal.organisationId, 'alert.updated', {
      alertEventId,
      status: 'ACKNOWLEDGED',
    });

    return { success: true, status: 'ACKNOWLEDGED', acknowledgedAt: now };
  }

  public async resolveEvent(principal: AuthenticatedPrincipal, alertEventId: string) {
    const ev = await this.db.queryOne<Record<string, any>>(
      `SELECT * FROM alert_events WHERE id = ? AND organisation_id = ?`,
      [alertEventId, principal.organisationId],
    );
    if (!ev) throw new NotFoundException('Alert event not found');

    const now = new Date().toISOString();
    await this.db.execute(
      `UPDATE alert_events SET status = 'RESOLVED', resolved_at = ? WHERE id = ?`,
      [now, alertEventId],
    );

    await this.audit.record({
      organisationId: principal.organisationId,
      actorUserId: principal.userId,
      actorEmail: principal.email,
      actorRole: principal.role,
      action: 'alert.resolved',
      resourceType: 'ALERT_EVENT',
      resourceId: alertEventId,
      ipAddress: principal.ipAddress,
      userAgent: principal.userAgent,
    });

    this.realtime.publish(principal.organisationId, 'alert.updated', {
      alertEventId,
      status: 'RESOLVED',
    });

    return { success: true, status: 'RESOLVED', resolvedAt: now };
  }

  public async evaluateOrganisationRules(organisationId: string): Promise<{ fired: number; resolved: number }> {
    if (this.evaluatingOrgs.has(organisationId)) {
      return { fired: 0, resolved: 0 };
    }
    this.evaluatingOrgs.add(organisationId);
    let firedCount = 0;
    let resolvedCount = 0;

    try {
      const rules = await this.db.queryAll<Record<string, any>>(
        `SELECT r.*, a.slug AS app_slug, a.name AS app_name
         FROM alert_rules r
         LEFT JOIN monitored_applications a ON a.id = r.application_id
         WHERE r.organisation_id = ? AND r.enabled = 1`,
        [organisationId],
      );

      for (const rule of rules) {
        const since = new Date(Date.now() - Number(rule.window_seconds) * 1000).toISOString();
        const metricRows = await this.db.queryAll<{
          service_name: string;
          application_id: string | null;
          avg_val: number;
          max_val: number;
        }>(
          `SELECT service_name, application_id, AVG(value) AS avg_val, MAX(value) AS max_val
           FROM telemetry_metrics
           WHERE organisation_id = ?
             AND metric_name = ?
             AND recorded_at >= ?
             ${rule.application_id ? 'AND application_id = ?' : ''}
           GROUP BY service_name, application_id`,
          rule.application_id
            ? [organisationId, rule.metric_name, since, rule.application_id]
            : [organisationId, rule.metric_name, since],
        );

        for (const sample of metricRows) {
          const observed =
            rule.operator === 'LT' || rule.operator === 'LTE'
              ? Number(sample.avg_val)
              : Number(sample.max_val);

          const breached = this.compare(observed, rule.operator as AlertOperator, Number(rule.threshold));
          const appId = sample.application_id || rule.application_id || null;
          const fingerprint = sha256Hex(
            `${organisationId}:${rule.id}:${sample.service_name}:${rule.environment}`,
          );

          const activeAlert = await this.db.queryOne<Record<string, any>>(
            `SELECT * FROM alert_events
             WHERE organisation_id = ? AND fingerprint = ? AND status IN ('FIRING', 'ACKNOWLEDGED')
             LIMIT 1`,
            [organisationId, fingerprint],
          );

          if (breached) {
            const now = new Date().toISOString();
            if (activeAlert) {
              await this.db.execute(
                `UPDATE alert_events
                 SET occurrences = occurrences + 1, observed_value = ?, last_fired_at = ?
                 WHERE id = ?`,
                [observed, now, activeAlert.id],
              );
            } else {
              // Check cooldown from last resolved alert with same fingerprint
              const lastResolved = await this.db.queryOne<{ resolved_at: string }>(
                `SELECT resolved_at FROM alert_events
                 WHERE organisation_id = ? AND fingerprint = ? AND status = 'RESOLVED'
                 ORDER BY resolved_at DESC LIMIT 1`,
                [organisationId, fingerprint],
              );
              if (
                lastResolved?.resolved_at &&
                Date.now() - new Date(lastResolved.resolved_at).getTime() <
                  Number(rule.cooldown_seconds) * 1000
              ) {
                continue;
              }

              const alertId = newId();
              const title = `${rule.name} on ${sample.service_name}`;
              const message = `Metric '${rule.metric_name}' observed at ${observed.toFixed(2)} (${rule.operator} ${rule.threshold}) on ${sample.service_name} (${rule.environment}).`;
              const groupKey = `${sample.service_name}:${rule.environment}`;

              await this.db.execute(
                `INSERT INTO alert_events (
                  id, organisation_id, alert_rule_id, application_id, environment,
                  fingerprint, group_key, title, message, severity, status,
                  observed_value, threshold_value, occurrences, first_fired_at, last_fired_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'FIRING', ?, ?, 1, ?, ?)`,
                [
                  alertId,
                  organisationId,
                  rule.id,
                  appId,
                  rule.environment,
                  fingerprint,
                  groupKey,
                  title,
                  message,
                  rule.severity,
                  observed,
                  rule.threshold,
                  now,
                  now,
                ],
              );

              await this.db.execute(`UPDATE alert_rules SET last_triggered_at = ? WHERE id = ?`, [
                now,
                rule.id,
              ]);

              if (rule.auto_create_incident) {
                await this.incidentsService.findOrCreateFromAlert({
                  organisationId,
                  applicationId: appId,
                  environment: rule.environment,
                  title,
                  summary: message,
                  severity: rule.severity as Severity,
                  alertEventId: alertId,
                });
              }

              firedCount += 1;
              this.realtime.publish(organisationId, 'alert.fired', {
                alertEventId: alertId,
                title,
                severity: rule.severity,
                serviceName: sample.service_name,
              });
            }
          } else if (activeAlert) {
            // Healthy recovery — auto-resolve firing alert
            const now = new Date().toISOString();
            await this.db.execute(
              `UPDATE alert_events SET status = 'RESOLVED', resolved_at = ? WHERE id = ?`,
              [now, activeAlert.id],
            );
            resolvedCount += 1;
          }
        }
      }
    } finally {
      this.evaluatingOrgs.delete(organisationId);
    }

    return { fired: firedCount, resolved: resolvedCount };
  }
}
