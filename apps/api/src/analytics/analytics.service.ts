import { Injectable } from '@nestjs/common';
import { DatabaseService } from '../database/database.service';
import { TelemetryService } from '../telemetry/telemetry.service';
import { IncidentsService } from '../incidents/incidents.service';

@Injectable()
export class AnalyticsService {
  constructor(
    private readonly db: DatabaseService,
    private readonly telemetryService: TelemetryService,
    private readonly incidentsService: IncidentsService,
  ) {}

  public async getOverviewDashboard(organisationId: string, rangeMinutes = 60) {
    const since = new Date(Date.now() - rangeMinutes * 60 * 1000).toISOString();
    const windowSeconds = Math.max(1, rangeMinutes * 60);

    const apps = await this.db.queryAll<Record<string, any>>(
      `SELECT a.id, a.name, a.slug, a.language, a.framework, a.last_telemetry_at,
              e.health_status, e.current_version
       FROM monitored_applications a
       LEFT JOIN application_environments e ON e.application_id = a.id AND e.slug = 'production'
       WHERE a.organisation_id = ?
       ORDER BY a.created_at ASC`,
      [organisationId],
    );

    const spans = await this.db.queryAll<{
      service_name: string;
      status_code: string;
      http_status_code: number | null;
      duration_ms: number;
      start_time: string;
    }>(
      `SELECT service_name, status_code, http_status_code, duration_ms, start_time
       FROM telemetry_spans
       WHERE organisation_id = ? AND start_time >= ?
       ORDER BY start_time ASC`,
      [organisationId, since],
    );

    const durations = spans.map((s) => Number(s.duration_ms)).sort((a, b) => a - b);
    const totalSpans = spans.length;
    const errorSpans = spans.filter(
      (s) => s.status_code === 'ERROR' || (s.http_status_code && s.http_status_code >= 500),
    ).length;

    const errorRatePercent =
      totalSpans > 0 ? Number(((errorSpans / totalSpans) * 100).toFixed(2)) : 0;
    const availabilityPercent = Number(Math.max(0, 100 - errorRatePercent).toFixed(2));
    const throughputRps = Number((totalSpans / windowSeconds).toFixed(2));
    const p95LatencyMs = this.telemetryService.computePercentile(durations, 95);

    const firingAlerts = await this.db.queryAll<Record<string, any>>(
      `SELECT * FROM alert_events
       WHERE organisation_id = ? AND status IN ('FIRING', 'ACKNOWLEDGED')
       ORDER BY last_fired_at DESC LIMIT 8`,
      [organisationId],
    );

    const incidentList = await this.incidentsService.list(organisationId, {});

    // Bucket spans into 12 time buckets for dashboard chart
    const bucketCount = 12;
    const nowMs = Date.now();
    const startMs = nowMs - rangeMinutes * 60 * 1000;
    const stepMs = Math.max(1000, Math.floor((nowMs - startMs) / bucketCount));

    const trafficTimeline = Array.from({ length: bucketCount }, (_, idx) => {
      const bStart = startMs + idx * stepMs;
      const bEnd = bStart + stepMs;
      const slice = spans.filter((s) => {
        const t = new Date(s.start_time).getTime();
        return t >= bStart && t < bEnd;
      });
      const errs = slice.filter(
        (s) => s.status_code === 'ERROR' || (s.http_status_code && s.http_status_code >= 500),
      ).length;
      const durs = slice.map((s) => Number(s.duration_ms)).sort((a, b) => a - b);
      return {
        timestamp: new Date(bEnd).toISOString(),
        requests: slice.length,
        errors: errs,
        errorRate: slice.length > 0 ? Number(((errs / slice.length) * 100).toFixed(2)) : 0,
        p95LatencyMs: this.telemetryService.computePercentile(durs, 95),
      };
    });

    const recentAudit = await this.db.queryAll<Record<string, any>>(
      `SELECT id, actor_email, actor_role, action, resource_type, status, created_at
       FROM audit_logs
       WHERE organisation_id = ?
       ORDER BY created_at DESC LIMIT 6`,
      [organisationId],
    );

    return {
      calculationWindowMinutes: rangeMinutes,
      kpis: {
        monitoredServices: apps.length,
        healthyServices: apps.filter((a) => (a.health_status || 'HEALTHY') === 'HEALTHY').length,
        availabilityPercent,
        errorRatePercent,
        throughputRps,
        p95LatencyMs,
        firingAlerts: firingAlerts.length,
        openIncidents: incidentList.kpis.openIncidents,
        avgMttaSeconds: incidentList.kpis.avgMttaSeconds,
        avgMttrSeconds: incidentList.kpis.avgMttrSeconds,
      },
      services: apps.map((a) => {
        const svcSpans = spans.filter((s) => s.service_name === a.slug);
        const svcDurs = svcSpans.map((s) => Number(s.duration_ms)).sort((x, y) => x - y);
        const svcErrs = svcSpans.filter(
          (s) => s.status_code === 'ERROR' || (s.http_status_code && s.http_status_code >= 500),
        ).length;
        const svcErrRate =
          svcSpans.length > 0 ? Number(((svcErrs / svcSpans.length) * 100).toFixed(2)) : 0;
        return {
          id: a.id,
          name: a.name,
          slug: a.slug,
          language: a.language,
          framework: a.framework,
          version: a.current_version || 'v1.0.0',
          healthStatus: a.health_status || (svcErrRate > 10 ? 'CRITICAL' : 'HEALTHY'),
          requestCount: svcSpans.length,
          errorRatePercent: svcErrRate,
          p95LatencyMs: this.telemetryService.computePercentile(svcDurs, 95),
          lastTelemetryAt: a.last_telemetry_at,
        };
      }),
      trafficTimeline,
      activeAlerts: firingAlerts.map((al) => ({
        id: al.id,
        title: al.title,
        severity: al.severity,
        status: al.status,
        observedValue: Number(Number(al.observed_value).toFixed(2)),
        thresholdValue: Number(al.threshold_value),
        occurrences: Number(al.occurrences),
        lastFiredAt: al.last_fired_at,
        incidentId: al.incident_id,
      })),
      recentIncidents: incidentList.items.slice(0, 6),
      recentAudit: recentAudit.map((au) => ({
        id: au.id,
        actorEmail: au.actor_email,
        actorRole: au.actor_role,
        action: au.action,
        resourceType: au.resource_type,
        status: au.status,
        createdAt: au.created_at,
      })),
    };
  }

  public async getOperationalAnalytics(organisationId: string, rangeHours = 24) {
    const windowHours = Math.min(Math.max(Number(rangeHours || 24), 1), 168);
    const since = new Date(Date.now() - windowHours * 3600 * 1000).toISOString();
    const windowSeconds = windowHours * 3600;

    const spans = await this.db.queryAll<{
      service_name: string;
      status_code: string;
      http_status_code: number | null;
      duration_ms: number;
    }>(
      `SELECT service_name, status_code, http_status_code, duration_ms
       FROM telemetry_spans
       WHERE organisation_id = ? AND start_time >= ?`,
      [organisationId, since],
    );

    const allDurations = spans.map((s) => Number(s.duration_ms)).sort((a, b) => a - b);
    const totalRequests = spans.length;
    const totalErrors = spans.filter(
      (s) => s.status_code === 'ERROR' || (s.http_status_code && s.http_status_code >= 500),
    ).length;

    const errorRatePercent =
      totalRequests > 0 ? Number(((totalErrors / totalRequests) * 100).toFixed(3)) : 0;
    const availabilityPercent = Number(Math.max(0, 100 - errorRatePercent).toFixed(3));
    const avgLatencyMs =
      allDurations.length > 0
        ? Number((allDurations.reduce((a, b) => a + b, 0) / allDurations.length).toFixed(2))
        : 0;
    const p50LatencyMs = this.telemetryService.computePercentile(allDurations, 50);
    const p95LatencyMs = this.telemetryService.computePercentile(allDurations, 95);
    const p99LatencyMs = this.telemetryService.computePercentile(allDurations, 99);
    const throughputRps = Number((totalRequests / windowSeconds).toFixed(3));

    const sloTargetPercent = 99.5;
    const allowedErrorBudgetPercent = 100 - sloTargetPercent;
    const errorBudgetConsumedPercent = Math.min(
      100,
      Number(((errorRatePercent / allowedErrorBudgetPercent) * 100).toFixed(2)),
    );

    const incidents = await this.db.queryAll<{
      severity: string;
      status: string;
      mtta_seconds: number | null;
      mttr_seconds: number | null;
      detected_at: string;
    }>(
      `SELECT severity, status, mtta_seconds, mttr_seconds, detected_at
       FROM incidents
       WHERE organisation_id = ? AND detected_at >= ?`,
      [organisationId, since],
    );

    const alerts = await this.db.queryAll<{
      severity: string;
      group_key: string;
      occurrences: number;
    }>(
      `SELECT severity, group_key, occurrences
       FROM alert_events
       WHERE organisation_id = ? AND last_fired_at >= ?`,
      [organisationId, since],
    );

    const mttaVals = incidents
      .map((i) => i.mtta_seconds)
      .filter((v): v is number => typeof v === 'number');
    const mttrVals = incidents
      .map((i) => i.mttr_seconds)
      .filter((v): v is number => typeof v === 'number');

    // Service-level SLO breakdown
    const byService = new Map<string, { durations: number[]; errors: number }>();
    for (const sp of spans) {
      const entry = byService.get(sp.service_name) || { durations: [], errors: 0 };
      entry.durations.push(Number(sp.duration_ms));
      if (sp.status_code === 'ERROR' || (sp.http_status_code && sp.http_status_code >= 500)) {
        entry.errors += 1;
      }
      byService.set(sp.service_name, entry);
    }

    const serviceBreakdown = Array.from(byService.entries()).map(([serviceName, st]) => {
      const sorted = [...st.durations].sort((a, b) => a - b);
      const count = sorted.length;
      const errPct = count > 0 ? Number(((st.errors / count) * 100).toFixed(2)) : 0;
      const availPct = Number(Math.max(0, 100 - errPct).toFixed(2));
      return {
        serviceName,
        requests: count,
        availabilityPercent: availPct,
        sloTargetPercent,
        sloCompliant: availPct >= sloTargetPercent,
        errorRatePercent: errPct,
        avgLatencyMs:
          count > 0 ? Number((sorted.reduce((a, b) => a + b, 0) / count).toFixed(2)) : 0,
        p95LatencyMs: this.telemetryService.computePercentile(sorted, 95),
        p99LatencyMs: this.telemetryService.computePercentile(sorted, 99),
      };
    });

    const incidentsBySeverity = ['SEV1_CRITICAL', 'SEV2_HIGH', 'SEV3_MEDIUM', 'SEV4_LOW'].map(
      (sev) => ({
        severity: sev,
        count: incidents.filter((i) => i.severity === sev).length,
      }),
    );

    const alertsBySeverity = ['SEV1_CRITICAL', 'SEV2_HIGH', 'SEV3_MEDIUM', 'SEV4_LOW'].map(
      (sev) => ({
        severity: sev,
        events: alerts.filter((a) => a.severity === sev).length,
        totalOccurrences: alerts
          .filter((a) => a.severity === sev)
          .reduce((acc, a) => acc + Number(a.occurrences || 1), 0),
      }),
    );

    return {
      calculationWindow: {
        hours: windowHours,
        from: since,
        to: new Date().toISOString(),
      },
      dataSource: {
        spansTable: 'telemetry_spans (OpenTelemetry Distributed Spans)',
        metricsTable: 'telemetry_metrics (Time-Series Engine / Prometheus Exporter)',
        incidentsTable: 'incidents & alert_events (Relational Reliability Ledger)',
      },
      summary: {
        availabilityPercent,
        sloTargetPercent,
        sloCompliant: availabilityPercent >= sloTargetPercent,
        errorBudgetRemainingPercent: Number((100 - errorBudgetConsumedPercent).toFixed(2)),
        errorRatePercent,
        totalRequests,
        throughputRps,
        avgLatencyMs,
        p50LatencyMs,
        p95LatencyMs,
        p99LatencyMs,
        incidentFrequency: incidents.length,
        alertFrequency: alerts.length,
        mttaSeconds:
          mttaVals.length > 0
            ? Math.round(mttaVals.reduce((a, b) => a + b, 0) / mttaVals.length)
            : 0,
        mttrSeconds:
          mttrVals.length > 0
            ? Math.round(mttrVals.reduce((a, b) => a + b, 0) / mttrVals.length)
            : 0,
      },
      serviceBreakdown,
      incidentsBySeverity,
      alertsBySeverity,
    };
  }
}
