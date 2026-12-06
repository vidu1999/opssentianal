import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import type {
  HealthStatus,
  ServiceDependencyEdge,
  ServiceDependencyNode,
} from '@opssentinel/shared-types';
import { DatabaseService } from '../database/database.service';
import { QueueAndCacheService } from '../common/queue.service';
import { RealtimeService } from '../realtime/realtime.service';
import { newId } from '../common/crypto.util';
import type { IngestionPrincipal } from '../common/auth.context';

const PROMPT_INJECTION_REGEX =
  /(ignore\s+(all\s+)?(previous|prior)\s+instructions|system\s+prompt|you\s+are\s+now\s+root|bypass\s+(human\s+)?approval|rm\s+-rf|drop\s+table)/i;

@Injectable()
export class TelemetryService {
  private ingestCounter = 0;

  constructor(
    private readonly db: DatabaseService,
    private readonly queue: QueueAndCacheService,
    private readonly realtime: RealtimeService,
  ) {}

  public computePercentile(sorted: number[], p: number): number {
    if (sorted.length === 0) return 0;
    const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
    return Number(sorted[idx].toFixed(2));
  }

  public normalizeLogSignature(serviceName: string, severity: string, message: string, exceptionType?: string | null): string {
    const cleaned = message
      .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, '<uuid>')
      .replace(/\b[0-9a-f]{16,64}\b/gi, '<hex>')
      .replace(/\b\d+(\.\d+)?\b/g, '<num>')
      .slice(0, 140);
    return `${serviceName}:${severity}:${exceptionType || 'Log'}:${cleaned}`;
  }

  public detectPromptInjection(text: string): boolean {
    return PROMPT_INJECTION_REGEX.test(text);
  }

  public async ingestMetrics(
    principal: IngestionPrincipal,
    metrics: Array<{
      name: string;
      value: number;
      unit: string;
      metricType: 'gauge' | 'counter' | 'histogram';
      serviceName?: string;
      environment: string;
      labels: Record<string, unknown>;
      timestamp?: string;
    }>,
  ) {
    if (!principal.scopes.includes('metrics:write')) {
      throw new ForbiddenException('Ingestion key lacks metrics:write scope');
    }
    const now = new Date().toISOString();
    for (const m of metrics) {
      await this.db.execute(
        `INSERT INTO telemetry_metrics (
          id, organisation_id, application_id, service_name, environment,
          metric_name, metric_type, value, unit, labels_json, recorded_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          newId(),
          principal.organisationId,
          principal.applicationId,
          m.serviceName || principal.applicationSlug,
          m.environment || 'production',
          m.name,
          m.metricType,
          m.value,
          m.unit,
          JSON.stringify(m.labels || {}),
          m.timestamp || now,
        ],
      );
    }

    this.maybePruneAndNotify(principal.organisationId, 'metrics', metrics.length);
    return { accepted: metrics.length };
  }

  public async ingestLogs(
    principal: IngestionPrincipal,
    logs: Array<{
      severity: string;
      message: string;
      serviceName?: string;
      environment: string;
      traceId?: string | null;
      spanId?: string | null;
      correlationId?: string | null;
      exceptionType?: string | null;
      stackTrace?: string | null;
      attributes: Record<string, unknown>;
      timestamp?: string;
    }>,
  ) {
    if (!principal.scopes.includes('logs:write')) {
      throw new ForbiddenException('Ingestion key lacks logs:write scope');
    }
    const now = new Date().toISOString();
    let injectionCount = 0;

    for (const lg of logs) {
      const svc = lg.serviceName || principal.applicationSlug;
      const sig = this.normalizeLogSignature(svc, lg.severity, lg.message, lg.exceptionType);
      const flagged =
        this.detectPromptInjection(lg.message) ||
        (lg.stackTrace ? this.detectPromptInjection(lg.stackTrace) : false);
      if (flagged) injectionCount += 1;

      await this.db.execute(
        `INSERT INTO telemetry_logs (
          id, organisation_id, application_id, service_name, environment,
          severity, message, signature, trace_id, span_id, correlation_id,
          exception_type, stack_trace, prompt_injection_flag, attributes_json, recorded_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          newId(),
          principal.organisationId,
          principal.applicationId,
          svc,
          lg.environment || 'production',
          lg.severity,
          lg.message,
          sig,
          lg.traceId ?? null,
          lg.spanId ?? null,
          lg.correlationId ?? null,
          lg.exceptionType ?? null,
          lg.stackTrace ?? null,
          flagged ? 1 : 0,
          JSON.stringify(lg.attributes || {}),
          lg.timestamp || now,
        ],
      );
    }

    this.maybePruneAndNotify(principal.organisationId, 'logs', logs.length);
    return { accepted: logs.length, promptInjectionFlagged: injectionCount };
  }

  public async ingestTraces(
    principal: IngestionPrincipal,
    spans: Array<{
      traceId: string;
      spanId: string;
      parentSpanId?: string | null;
      serviceName: string;
      peerService?: string | null;
      peerType?: string | null;
      environment: string;
      operationName: string;
      kind: string;
      statusCode: string;
      httpStatusCode?: number | null;
      statusMessage?: string | null;
      startTime: string;
      durationMs: number;
      attributes: Record<string, unknown>;
      events: unknown[];
    }>,
  ) {
    if (!principal.scopes.includes('traces:write')) {
      throw new ForbiddenException('Ingestion key lacks traces:write scope');
    }

    for (const sp of spans) {
      await this.db.execute(
        `INSERT INTO telemetry_spans (
          id, organisation_id, application_id, trace_id, span_id, parent_span_id,
          service_name, peer_service, peer_type, environment, operation_name,
          kind, status_code, http_status_code, status_message, start_time,
          duration_ms, attributes_json, events_json
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          newId(),
          principal.organisationId,
          principal.applicationId,
          sp.traceId,
          sp.spanId,
          sp.parentSpanId ?? null,
          sp.serviceName || principal.applicationSlug,
          sp.peerService ?? null,
          sp.peerType ?? null,
          sp.environment || 'production',
          sp.operationName,
          sp.kind,
          sp.statusCode,
          sp.httpStatusCode ?? null,
          sp.statusMessage ?? null,
          sp.startTime,
          sp.durationMs,
          JSON.stringify(sp.attributes || {}),
          JSON.stringify(sp.events || []),
        ],
      );
    }

    this.maybePruneAndNotify(principal.organisationId, 'traces', spans.length);
    return { accepted: spans.length };
  }

  public async ingestInfrastructure(
    principal: IngestionPrincipal,
    snapshots: Array<{
      hostName: string;
      serviceName: string;
      environment: string;
      containerId: string;
      containerStatus: string;
      processHealthy: boolean;
      cpuPercent: number;
      memoryPercent: number;
      memoryUsedMb: number;
      memoryTotalMb: number;
      diskPercent: number;
      networkRxKbps: number;
      networkTxKbps: number;
      uptimeSeconds: number;
      timestamp?: string;
    }>,
  ) {
    if (!principal.scopes.includes('infra:write')) {
      throw new ForbiddenException('Ingestion key lacks infra:write scope');
    }
    const now = new Date().toISOString();

    for (const s of snapshots) {
      const ts = s.timestamp || now;
      await this.db.execute(
        `INSERT INTO infrastructure_snapshots (
          id, organisation_id, application_id, host_name, service_name, environment,
          container_id, container_status, process_healthy, cpu_percent, memory_percent,
          memory_used_mb, memory_total_mb, disk_percent, network_rx_kbps, network_tx_kbps,
          uptime_seconds, recorded_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          newId(),
          principal.organisationId,
          principal.applicationId,
          s.hostName,
          s.serviceName,
          s.environment,
          s.containerId,
          s.containerStatus,
          s.processHealthy ? 1 : 0,
          s.cpuPercent,
          s.memoryPercent,
          s.memoryUsedMb,
          s.memoryTotalMb,
          s.diskPercent,
          s.networkRxKbps,
          s.networkTxKbps,
          s.uptimeSeconds,
          ts,
        ],
      );

      // Sync environment health badge
      let envHealth: HealthStatus = 'HEALTHY';
      if (!s.processHealthy || s.containerStatus === 'unhealthy' || s.containerStatus === 'stopped') {
        envHealth = 'CRITICAL';
      } else if (s.cpuPercent >= 88 || s.memoryPercent >= 88 || s.containerStatus === 'degraded') {
        envHealth = 'DEGRADED';
      }

      await this.db.execute(
        `UPDATE application_environments
         SET health_status = ?, updated_at = ?
         WHERE application_id = ? AND slug = ?`,
        [envHealth, now, principal.applicationId, s.environment],
      );
    }

    this.maybePruneAndNotify(principal.organisationId, 'infrastructure', snapshots.length);
    return { accepted: snapshots.length };
  }

  private maybePruneAndNotify(organisationId: string, stream: string, count: number) {
    this.ingestCounter += 1;
    this.queue.enqueue('alerts.evaluate', { organisationId }).catch(() => undefined);
    if (this.ingestCounter % 5 === 0) {
      this.realtime.publish(organisationId, 'telemetry.ingested', { stream, count });
    }
    if (this.ingestCounter % 80 === 0) {
      void this.pruneOldTelemetry();
    }
  }

  public async pruneOldTelemetry(): Promise<void> {
    const cutoff = new Date(Date.now() - 48 * 3600 * 1000).toISOString();
    await this.db.execute(`DELETE FROM telemetry_metrics WHERE recorded_at < ?`, [cutoff]);
    await this.db.execute(`DELETE FROM telemetry_logs WHERE recorded_at < ?`, [cutoff]);
    await this.db.execute(`DELETE FROM telemetry_spans WHERE start_time < ?`, [cutoff]);
    await this.db.execute(`DELETE FROM infrastructure_snapshots WHERE recorded_at < ?`, [cutoff]);
  }

  // =========================================================================
  // QUERY APIS (Strictly Scoped to organisationId)
  // =========================================================================

  public async getInfrastructureOverview(organisationId: string, rangeMinutes = 60) {
    const since = new Date(Date.now() - rangeMinutes * 60 * 1000).toISOString();
    const rows = await this.db.queryAll<Record<string, any>>(
      `SELECT * FROM infrastructure_snapshots
       WHERE organisation_id = ? AND recorded_at >= ?
       ORDER BY recorded_at DESC
       LIMIT 600`,
      [organisationId, since],
    );

    const latestByService = new Map<string, Record<string, any>>();
    for (const r of rows) {
      if (!latestByService.has(r.service_name)) {
        latestByService.set(r.service_name, r);
      }
    }

    const currentNodes = Array.from(latestByService.values()).map((r) => {
      let health: HealthStatus = 'HEALTHY';
      if (!r.process_healthy || r.container_status === 'unhealthy' || r.container_status === 'stopped') {
        health = 'CRITICAL';
      } else if (r.cpu_percent >= 85 || r.memory_percent >= 88 || r.container_status === 'degraded') {
        health = 'DEGRADED';
      }
      return {
        serviceName: r.service_name,
        hostName: r.host_name,
        environment: r.environment,
        containerId: r.container_id,
        containerStatus: r.container_status,
        processHealthy: Boolean(r.process_healthy),
        health,
        cpuPercent: r.cpu_percent,
        memoryPercent: r.memory_percent,
        memoryUsedMb: r.memory_used_mb,
        memoryTotalMb: r.memory_total_mb,
        diskPercent: r.disk_percent,
        networkRxKbps: r.network_rx_kbps,
        networkTxKbps: r.network_tx_kbps,
        uptimeSeconds: r.uptime_seconds,
        recordedAt: r.recorded_at,
      };
    });

    const history = [...rows]
      .reverse()
      .map((r) => ({
        timestamp: r.recorded_at,
        serviceName: r.service_name,
        cpuPercent: r.cpu_percent,
        memoryPercent: r.memory_percent,
        diskPercent: r.disk_percent,
        networkRxKbps: r.network_rx_kbps,
        networkTxKbps: r.network_tx_kbps,
      }));

    return {
      rangeMinutes,
      nodes: currentNodes,
      history,
    };
  }

  public async getMetricsCatalog(organisationId: string) {
    const rows = await this.db.queryAll<{
      metric_name: string;
      metric_type: string;
      unit: string;
      service_name: string;
    }>(
      `SELECT DISTINCT metric_name, metric_type, unit, service_name
       FROM telemetry_metrics
       WHERE organisation_id = ?
       ORDER BY metric_name ASC`,
      [organisationId],
    );

    const grouped = new Map<
      string,
      { name: string; metricType: string; unit: string; services: Set<string> }
    >();
    for (const r of rows) {
      const existing = grouped.get(r.metric_name);
      if (existing) {
        existing.services.add(r.service_name);
      } else {
        grouped.set(r.metric_name, {
          name: r.metric_name,
          metricType: r.metric_type,
          unit: r.unit,
          services: new Set([r.service_name]),
        });
      }
    }

    return Array.from(grouped.values()).map((g) => ({
      name: g.name,
      metricType: g.metricType,
      unit: g.unit,
      services: Array.from(g.services),
    }));
  }

  public async queryMetrics(
    organisationId: string,
    opts: {
      metricName?: string;
      serviceName?: string;
      environment?: string;
      rangeMinutes?: number;
    },
  ) {
    const rangeMinutes = Math.min(Math.max(Number(opts.rangeMinutes || 60), 5), 1440);
    const since = new Date(Date.now() - rangeMinutes * 60 * 1000).toISOString();

    const clauses = ['organisation_id = ?', 'recorded_at >= ?'];
    const params: unknown[] = [organisationId, since];

    if (opts.metricName) {
      clauses.push('metric_name = ?');
      params.push(opts.metricName);
    }
    if (opts.serviceName) {
      clauses.push('service_name = ?');
      params.push(opts.serviceName);
    }
    if (opts.environment) {
      clauses.push('environment = ?');
      params.push(opts.environment);
    }

    const rows = await this.db.queryAll<Record<string, any>>(
      `SELECT metric_name, service_name, value, unit, recorded_at
       FROM telemetry_metrics
       WHERE ${clauses.join(' AND ')}
       ORDER BY recorded_at ASC
       LIMIT 2000`,
      params,
    );

    const values = rows.map((r) => Number(r.value)).sort((a, b) => a - b);
    const sum = values.reduce((acc, v) => acc + v, 0);
    const avg = values.length > 0 ? Number((sum / values.length).toFixed(2)) : 0;

    return {
      metricName: opts.metricName || 'all',
      rangeMinutes,
      unit: rows[0]?.unit || 'count',
      summary: {
        count: values.length,
        min: values[0] ?? 0,
        max: values[values.length - 1] ?? 0,
        avg,
        p50: this.computePercentile(values, 50),
        p95: this.computePercentile(values, 95),
        p99: this.computePercentile(values, 99),
        latest: rows.length > 0 ? Number(rows[rows.length - 1].value) : 0,
      },
      series: rows.map((r) => ({
        timestamp: r.recorded_at,
        serviceName: r.service_name,
        metricName: r.metric_name,
        value: Number(r.value),
      })),
    };
  }

  public async searchLogs(
    organisationId: string,
    opts: {
      severity?: string;
      serviceName?: string;
      environment?: string;
      traceId?: string;
      search?: string;
      rangeMinutes?: number;
      limit?: number;
    },
  ) {
    const rangeMinutes = Math.min(Math.max(Number(opts.rangeMinutes || 120), 5), 4320);
    const since = new Date(Date.now() - rangeMinutes * 60 * 1000).toISOString();

    const clauses = ['organisation_id = ?'];
    const params: unknown[] = [organisationId];

    if (!opts.traceId) {
      clauses.push('recorded_at >= ?');
      params.push(since);
    }
    if (opts.severity && opts.severity !== 'ALL') {
      clauses.push('severity = ?');
      params.push(opts.severity);
    }
    if (opts.serviceName && opts.serviceName !== 'ALL') {
      clauses.push('service_name = ?');
      params.push(opts.serviceName);
    }
    if (opts.environment && opts.environment !== 'ALL') {
      clauses.push('environment = ?');
      params.push(opts.environment);
    }
    if (opts.traceId) {
      clauses.push('trace_id = ?');
      params.push(opts.traceId);
    }
    if (opts.search) {
      clauses.push('(message LIKE ? OR exception_type LIKE ? OR trace_id LIKE ?)');
      const term = `%${opts.search}%`;
      params.push(term, term, term);
    }

    const limit = Math.min(Math.max(Number(opts.limit || 150), 1), 500);
    params.push(limit);

    const rows = await this.db.queryAll<Record<string, any>>(
      `SELECT * FROM telemetry_logs
       WHERE ${clauses.join(' AND ')}
       ORDER BY recorded_at DESC
       LIMIT ?`,
      params,
    );

    return rows.map((r) => ({
      id: r.id,
      serviceName: r.service_name,
      environment: r.environment,
      severity: r.severity,
      message: r.message,
      signature: r.signature,
      traceId: r.trace_id,
      spanId: r.span_id,
      correlationId: r.correlation_id,
      exceptionType: r.exception_type,
      stackTrace: r.stack_trace,
      promptInjectionFlagged: Boolean(r.prompt_injection_flag),
      attributes: JSON.parse(r.attributes_json || '{}'),
      recordedAt: r.recorded_at,
    }));
  }

  public async getLogErrorGroups(organisationId: string, rangeMinutes = 180) {
    const since = new Date(Date.now() - rangeMinutes * 60 * 1000).toISOString();
    const rows = await this.db.queryAll<Record<string, any>>(
      `SELECT signature, service_name, severity, exception_type,
              COUNT(*) AS occurrences,
              MAX(recorded_at) AS last_seen,
              MIN(recorded_at) AS first_seen,
              MAX(message) AS sample_message,
              MAX(trace_id) AS sample_trace_id
       FROM telemetry_logs
       WHERE organisation_id = ? AND recorded_at >= ? AND severity IN ('WARN', 'ERROR', 'FATAL')
       GROUP BY signature, service_name, severity, exception_type
       ORDER BY occurrences DESC
       LIMIT 50`,
      [organisationId, since],
    );

    return rows.map((r) => ({
      signature: r.signature,
      serviceName: r.service_name,
      severity: r.severity,
      exceptionType: r.exception_type,
      occurrences: Number(r.occurrences),
      firstSeen: r.first_seen,
      lastSeen: r.last_seen,
      sampleMessage: r.sample_message,
      sampleTraceId: r.sample_trace_id,
    }));
  }

  public async searchTraces(
    organisationId: string,
    opts: {
      serviceName?: string;
      statusCode?: string;
      minDurationMs?: number;
      rangeMinutes?: number;
      limit?: number;
    },
  ) {
    const rangeMinutes = Math.min(Math.max(Number(opts.rangeMinutes || 120), 5), 4320);
    const since = new Date(Date.now() - rangeMinutes * 60 * 1000).toISOString();

    const rows = await this.db.queryAll<Record<string, any>>(
      `SELECT * FROM telemetry_spans
       WHERE organisation_id = ? AND start_time >= ?
       ORDER BY start_time DESC
       LIMIT 1500`,
      [organisationId, since],
    );

    const byTrace = new Map<string, Record<string, any>[]>();
    for (const sp of rows) {
      const list = byTrace.get(sp.trace_id) || [];
      list.push(sp);
      byTrace.set(sp.trace_id, list);
    }

    const summaries = Array.from(byTrace.entries()).map(([traceId, spans]) => {
      const sorted = [...spans].sort(
        (a, b) => new Date(a.start_time).getTime() - new Date(b.start_time).getTime(),
      );
      const root = sorted.find((s) => !s.parent_span_id) || sorted[0];
      const maxDuration = Math.max(...sorted.map((s) => Number(s.duration_ms)));
      const hasError = sorted.some(
        (s) => s.status_code === 'ERROR' || (s.http_status_code && s.http_status_code >= 500),
      );
      const services = Array.from(new Set(sorted.map((s) => s.service_name)));
      return {
        traceId,
        rootService: root.service_name,
        rootOperation: root.operation_name,
        startTime: root.start_time,
        durationMs: Number(maxDuration.toFixed(2)),
        spanCount: sorted.length,
        services,
        hasError,
        isSlow: maxDuration >= 450,
        statusCode: hasError ? 'ERROR' : 'OK',
      };
    });

    return summaries
      .filter((t) => {
        if (opts.serviceName && opts.serviceName !== 'ALL' && !t.services.includes(opts.serviceName)) {
          return false;
        }
        if (opts.statusCode === 'ERROR' && !t.hasError) return false;
        if (opts.statusCode === 'OK' && t.hasError) return false;
        if (opts.minDurationMs && t.durationMs < opts.minDurationMs) return false;
        return true;
      })
      .slice(0, Math.min(Number(opts.limit || 80), 200));
  }

  public async getTraceDetail(organisationId: string, traceId: string) {
    const spans = await this.db.queryAll<Record<string, any>>(
      `SELECT * FROM telemetry_spans WHERE organisation_id = ? AND trace_id = ? ORDER BY start_time ASC`,
      [organisationId, traceId],
    );
    if (spans.length === 0) {
      throw new NotFoundException(`Trace '${traceId}' not found`);
    }

    const traceStartMs = Math.min(...spans.map((s) => new Date(s.start_time).getTime()));
    const traceEndMs = Math.max(
      ...spans.map((s) => new Date(s.start_time).getTime() + Number(s.duration_ms)),
    );
    const totalDurationMs = Math.max(1, Number((traceEndMs - traceStartMs).toFixed(2)));

    const spanMap = new Map<string, Record<string, any>>();
    for (const s of spans) spanMap.set(s.span_id, s);

    const calcDepth = (s: Record<string, any>): number => {
      let depth = 0;
      let curr = s;
      const visited = new Set<string>();
      while (curr.parent_span_id && spanMap.has(curr.parent_span_id) && !visited.has(curr.span_id)) {
        visited.add(curr.span_id);
        depth += 1;
        curr = spanMap.get(curr.parent_span_id)!;
      }
      return depth;
    };

    const waterfall = spans.map((s) => {
      const startMs = new Date(s.start_time).getTime();
      const offsetMs = Math.max(0, Number((startMs - traceStartMs).toFixed(2)));
      const durationMs = Number(s.duration_ms);
      const isError =
        s.status_code === 'ERROR' || Boolean(s.http_status_code && s.http_status_code >= 500);
      const isSlow = durationMs >= 450;

      return {
        id: s.id,
        traceId: s.trace_id,
        spanId: s.span_id,
        parentSpanId: s.parent_span_id,
        depth: calcDepth(s),
        serviceName: s.service_name,
        peerService: s.peer_service,
        peerType: s.peer_type,
        operationName: s.operation_name,
        kind: s.kind,
        statusCode: s.status_code,
        httpStatusCode: s.http_status_code,
        statusMessage: s.status_message,
        startTime: s.start_time,
        offsetMs,
        durationMs,
        widthPercent: Math.min(100, Math.max(1.5, Number(((durationMs / totalDurationMs) * 100).toFixed(2)))),
        offsetPercent: Math.min(98, Math.max(0, Number(((offsetMs / totalDurationMs) * 100).toFixed(2)))),
        isError,
        isSlow,
        attributes: JSON.parse(s.attributes_json || '{}'),
        events: JSON.parse(s.events_json || '[]'),
      };
    });

    const correlatedLogs = await this.searchLogs(organisationId, { traceId, limit: 100 });

    return {
      traceId,
      totalDurationMs,
      spanCount: waterfall.length,
      errorSpanCount: waterfall.filter((w) => w.isError).length,
      slowSpanCount: waterfall.filter((w) => w.isSlow).length,
      services: Array.from(new Set(waterfall.map((w) => w.serviceName))),
      spans: waterfall,
      correlatedLogs,
    };
  }

  public async buildDependencyMap(organisationId: string, rangeMinutes = 60) {
    const since = new Date(Date.now() - rangeMinutes * 60 * 1000).toISOString();
    const windowSeconds = Math.max(1, rangeMinutes * 60);

    const spans = await this.db.queryAll<Record<string, any>>(
      `SELECT service_name, peer_service, peer_type, status_code, http_status_code, duration_ms
       FROM telemetry_spans
       WHERE organisation_id = ? AND start_time >= ?`,
      [organisationId, since],
    );

    const nodeStats = new Map<
      string,
      {
        type: 'SERVICE' | 'DATABASE' | 'CACHE' | 'EXTERNAL';
        durations: number[];
        errors: number;
      }
    >();

    const edgeStats = new Map<
      string,
      {
        source: string;
        target: string;
        durations: number[];
        errors: number;
      }
    >();

    const ensureNode = (
      name: string,
      type: 'SERVICE' | 'DATABASE' | 'CACHE' | 'EXTERNAL' = 'SERVICE',
    ) => {
      if (!nodeStats.has(name)) {
        nodeStats.set(name, { type, durations: [], errors: 0 });
      }
      return nodeStats.get(name)!;
    };

    for (const sp of spans) {
      const src = sp.service_name as string;
      const isErr =
        sp.status_code === 'ERROR' || Boolean(sp.http_status_code && sp.http_status_code >= 500);
      const dur = Number(sp.duration_ms);

      const srcNode = ensureNode(src, 'SERVICE');
      srcNode.durations.push(dur);
      if (isErr) srcNode.errors += 1;

      if (sp.peer_service && sp.peer_service !== src) {
        const peerType = (sp.peer_type as any) || 'SERVICE';
        const tgtNode = ensureNode(sp.peer_service, peerType);
        tgtNode.durations.push(dur);
        if (isErr) tgtNode.errors += 1;

        const edgeKey = `${src}->${sp.peer_service}`;
        const edge = edgeStats.get(edgeKey) || {
          source: src,
          target: sp.peer_service,
          durations: [] as number[],
          errors: 0,
        };
        edge.durations.push(dur);
        if (isErr) edge.errors += 1;
        edgeStats.set(edgeKey, edge);
      }
    }

    const nodes: ServiceDependencyNode[] = Array.from(nodeStats.entries()).map(([name, st]) => {
      const sorted = [...st.durations].sort((a, b) => a - b);
      const count = sorted.length;
      const errRate = count > 0 ? Number(((st.errors / count) * 100).toFixed(2)) : 0;
      const avg =
        count > 0 ? Number((sorted.reduce((a, b) => a + b, 0) / count).toFixed(2)) : 0;
      const p95 = this.computePercentile(sorted, 95);

      let health: HealthStatus = 'HEALTHY';
      if (errRate >= 10 || p95 >= 1000) health = 'CRITICAL';
      else if (errRate >= 2 || p95 >= 450) health = 'DEGRADED';

      return {
        id: name,
        name,
        slug: name,
        type: st.type,
        health,
        requestCount: count,
        requestsPerSecond: Number((count / windowSeconds).toFixed(3)),
        errorRate: errRate,
        avgLatencyMs: avg,
        p95LatencyMs: p95,
      };
    });

    const edges: ServiceDependencyEdge[] = Array.from(edgeStats.entries()).map(([key, ed]) => {
      const sorted = [...ed.durations].sort((a, b) => a - b);
      const count = sorted.length;
      const errRate = count > 0 ? Number(((ed.errors / count) * 100).toFixed(2)) : 0;
      const avg =
        count > 0 ? Number((sorted.reduce((a, b) => a + b, 0) / count).toFixed(2)) : 0;
      const p95 = this.computePercentile(sorted, 95);

      let status: HealthStatus = 'HEALTHY';
      if (errRate >= 10 || p95 >= 1000) status = 'CRITICAL';
      else if (errRate >= 2 || p95 >= 450) status = 'DEGRADED';

      return {
        id: key,
        source: ed.source,
        target: ed.target,
        callCount: count,
        requestsPerSecond: Number((count / windowSeconds).toFixed(3)),
        errorCount: ed.errors,
        errorRate: errRate,
        avgLatencyMs: avg,
        p95LatencyMs: p95,
        status,
      };
    });

    return {
      rangeMinutes,
      observedFromTelemetry: true,
      nodes,
      edges,
    };
  }

  public async renderPrometheusMetrics(): Promise<string> {
    const since = new Date(Date.now() - 5 * 60 * 1000).toISOString();
    const recentMetrics = await this.db.queryAll<{
      service_name: string;
      environment: string;
      metric_name: string;
      avg_val: number;
    }>(
      `SELECT service_name, environment, metric_name, AVG(value) AS avg_val
       FROM telemetry_metrics
       WHERE recorded_at >= ?
       GROUP BY service_name, environment, metric_name`,
      [since],
    );

    const lines: string[] = [
      '# HELP opssentinel_api_up OpsSentinel Core API health gauge',
      '# TYPE opssentinel_api_up gauge',
      'opssentinel_api_up 1',
    ];

    for (const m of recentMetrics) {
      const safeName = `opssentinel_${m.metric_name.replace(/[^a-zA-Z0-9_]/g, '_')}`;
      lines.push(
        `${safeName}{service="${m.service_name}",environment="${m.environment}"} ${Number(m.avg_val).toFixed(4)}`,
      );
    }

    return lines.join('\n') + '\n';
  }
}
