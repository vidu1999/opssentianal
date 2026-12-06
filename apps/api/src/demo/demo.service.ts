import { Injectable } from '@nestjs/common';
import {
  CHAOS_SCENARIOS,
  type ChaosScenarioId,
} from '@opssentinel/shared-types';
import { generateSpanId, generateTraceId } from '@opssentinel/config';
import { DatabaseService } from '../database/database.service';
import { AlertsService } from '../alerts/alerts.service';
import { AuditService } from '../audit/audit.service';
import { RealtimeService } from '../realtime/realtime.service';
import { newId } from '../common/crypto.util';
import type { AuthenticatedPrincipal } from '../common/auth.context';

@Injectable()
export class DemoChaosService {
  private activeScenario: ChaosScenarioId = 'normal';

  constructor(
    private readonly db: DatabaseService,
    private readonly alertsService: AlertsService,
    private readonly audit: AuditService,
    private readonly realtime: RealtimeService,
  ) {}

  public getStatus() {
    return {
      syntheticLabel: 'SYNTHETIC_DEMONSTRATION_DATA',
      activeScenario: this.activeScenario,
      scenarios: CHAOS_SCENARIOS,
    };
  }

  public async triggerScenario(
    principal: AuthenticatedPrincipal,
    scenarioId: ChaosScenarioId,
  ) {
    this.activeScenario = scenarioId;

    // 1. Notify live demo microservice cluster if running on localhost:4101
    const demoControlUrl = process.env.DEMO_CLUSTER_URL || 'http://127.0.0.1:4101';
    let liveClusterUpdated = false;
    try {
      const resp = await fetch(`${demoControlUrl}/internal/chaos`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ scenarioId }),
        signal: AbortSignal.timeout(2000),
      });
      liveClusterUpdated = resp.ok;
    } catch {
      liveClusterUpdated = false;
    }

    // 2. Emit deterministic synthetic telemetry wave immediately so alerts & traces appear without delay
    await this.injectDeterministicScenarioWave(principal.organisationId, scenarioId);

    // 3. Evaluate alert rules immediately
    const evalResult = await this.alertsService.evaluateOrganisationRules(principal.organisationId);

    await this.audit.record({
      organisationId: principal.organisationId,
      actorUserId: principal.userId,
      actorEmail: principal.email,
      actorRole: principal.role,
      action: `demo.chaos_triggered:${scenarioId}`,
      resourceType: 'DEMO_SCENARIO',
      resourceId: scenarioId,
      ipAddress: principal.ipAddress,
      userAgent: principal.userAgent,
      details: { scenarioId, liveClusterUpdated, alertsFired: evalResult.fired },
    });

    this.realtime.publish(principal.organisationId, 'chaos.changed', {
      scenarioId,
      alertsFired: evalResult.fired,
    });

    return {
      activeScenario: this.activeScenario,
      liveClusterUpdated,
      alertsTriggered: evalResult.fired,
      alertsResolved: evalResult.resolved,
      synthetic: true,
    };
  }

  private async injectDeterministicScenarioWave(
    organisationId: string,
    scenarioId: ChaosScenarioId,
  ) {
    const apps = await this.db.queryAll<{ id: string; slug: string }>(
      `SELECT id, slug FROM monitored_applications WHERE organisation_id = ?`,
      [organisationId],
    );
    const appIdBySlug = new Map(apps.map((a) => [a.slug, a.id]));
    const now = new Date().toISOString();

    const insertMetric = async (svc: string, name: string, value: number, unit: string) => {
      await this.db.execute(
        `INSERT INTO telemetry_metrics (
          id, organisation_id, application_id, service_name, environment,
          metric_name, metric_type, value, unit, labels_json, recorded_at
        ) VALUES (?, ?, ?, ?, 'production', ?, 'gauge', ?, ?, '{"synthetic":true}', ?)`,
        [newId(), organisationId, appIdBySlug.get(svc) || null, svc, name, value, unit, now],
      );
    };

    const insertLog = async (
      svc: string,
      severity: string,
      message: string,
      traceId: string,
      exceptionType?: string,
    ) => {
      await this.db.execute(
        `INSERT INTO telemetry_logs (
          id, organisation_id, application_id, service_name, environment,
          severity, message, signature, trace_id, span_id, correlation_id,
          exception_type, stack_trace, prompt_injection_flag, attributes_json, recorded_at
        ) VALUES (?, ?, ?, ?, 'production', ?, ?, ?, ?, ?, ?, ?, ?, 0, '{"synthetic":true}', ?)`,
        [
          newId(),
          organisationId,
          appIdBySlug.get(svc) || null,
          svc,
          severity,
          message,
          `${svc}:${severity}:${exceptionType || 'Log'}:${message.slice(0, 80)}`,
          traceId,
          generateSpanId(),
          `corr-${traceId.slice(0, 12)}`,
          exceptionType || null,
          exceptionType ? `${exceptionType}: ${message}\n  at handler (/app/src/index.ts:84:15)` : null,
          now,
        ],
      );
    };

    const insertTraceChain = async (opts: {
      storeDuration: number;
      paymentDuration: number;
      deliveryDuration: number;
      paymentError?: boolean;
      deliveryError?: boolean;
      statusMessage?: string;
    }) => {
      const traceId = generateTraceId();
      const rootSpanId = generateSpanId();
      const paySpanId = generateSpanId();
      const dbSpanId = generateSpanId();
      const delSpanId = generateSpanId();
      const t0 = Date.now();

      // Root span: demo-store
      await this.db.execute(
        `INSERT INTO telemetry_spans (
          id, organisation_id, application_id, trace_id, span_id, parent_span_id,
          service_name, peer_service, peer_type, environment, operation_name,
          kind, status_code, http_status_code, status_message, start_time, duration_ms, attributes_json, events_json
        ) VALUES (?, ?, ?, ?, ?, NULL, 'demo-store', 'demo-payment', 'SERVICE', 'production',
                  'POST /api/checkout', 'SERVER', ?, ?, ?, ?, ?, '{"synthetic":true}', '[]')`,
        [
          newId(),
          organisationId,
          appIdBySlug.get('demo-store') || null,
          traceId,
          rootSpanId,
          opts.paymentError || opts.deliveryError ? 'ERROR' : 'OK',
          opts.paymentError || opts.deliveryError ? 500 : 200,
          opts.statusMessage || null,
          new Date(t0).toISOString(),
          opts.storeDuration,
        ],
      );

      // Child span 1: demo-payment
      await this.db.execute(
        `INSERT INTO telemetry_spans (
          id, organisation_id, application_id, trace_id, span_id, parent_span_id,
          service_name, peer_service, peer_type, environment, operation_name,
          kind, status_code, http_status_code, status_message, start_time, duration_ms, attributes_json, events_json
        ) VALUES (?, ?, ?, ?, ?, ?, 'demo-payment', 'payments-postgres', 'DATABASE', 'production',
                  'POST /api/payments/authorize', 'SERVER', ?, ?, ?, ?, ?, '{"synthetic":true}', '[]')`,
        [
          newId(),
          organisationId,
          appIdBySlug.get('demo-payment') || null,
          traceId,
          paySpanId,
          rootSpanId,
          opts.paymentError ? 'ERROR' : 'OK',
          opts.paymentError ? 500 : 200,
          opts.paymentError ? opts.statusMessage || 'Payment error' : null,
          new Date(t0 + 4).toISOString(),
          opts.paymentDuration,
        ],
      );

      // Grandchild DB span
      await this.db.execute(
        `INSERT INTO telemetry_spans (
          id, organisation_id, application_id, trace_id, span_id, parent_span_id,
          service_name, peer_service, peer_type, environment, operation_name,
          kind, status_code, http_status_code, status_message, start_time, duration_ms, attributes_json, events_json
        ) VALUES (?, ?, ?, ?, ?, ?, 'demo-payment', 'payments-postgres', 'DATABASE', 'production',
                  'SELECT FOR UPDATE payment_ledger', 'CLIENT', ?, NULL, ?, ?, ?, '{"db.system":"postgresql","synthetic":true}', '[]')`,
        [
          newId(),
          organisationId,
          appIdBySlug.get('demo-payment') || null,
          traceId,
          dbSpanId,
          paySpanId,
          opts.paymentError ? 'ERROR' : 'OK',
          opts.paymentError ? opts.statusMessage || 'DB error' : null,
          new Date(t0 + 8).toISOString(),
          Math.max(5, opts.paymentDuration - 12),
        ],
      );

      // Child span 2: demo-delivery
      await this.db.execute(
        `INSERT INTO telemetry_spans (
          id, organisation_id, application_id, trace_id, span_id, parent_span_id,
          service_name, peer_service, peer_type, environment, operation_name,
          kind, status_code, http_status_code, status_message, start_time, duration_ms, attributes_json, events_json
        ) VALUES (?, ?, ?, ?, ?, ?, 'demo-delivery', 'dispatch-redis', 'CACHE', 'production',
                  'POST /api/shipments/schedule', 'SERVER', ?, ?, ?, ?, ?, '{"synthetic":true}', '[]')`,
        [
          newId(),
          organisationId,
          appIdBySlug.get('demo-delivery') || null,
          traceId,
          delSpanId,
          rootSpanId,
          opts.deliveryError ? 'ERROR' : 'OK',
          opts.deliveryError ? 503 : 200,
          opts.deliveryError ? opts.statusMessage || 'Service unavailable' : null,
          new Date(t0 + 10).toISOString(),
          opts.deliveryDuration,
        ],
      );

      return traceId;
    };

    if (scenarioId === 'normal') {
      for (const svc of ['demo-store', 'demo-payment', 'demo-delivery']) {
        await insertMetric(svc, 'http_error_rate_percent', 0.2, 'percent');
        await insertMetric(svc, 'http_latency_p95_ms', 68.4, 'ms');
        await insertMetric(svc, 'service_availability_percent', 99.95, 'percent');
      }
      const tid = await insertTraceChain({
        storeDuration: 84,
        paymentDuration: 42,
        deliveryDuration: 31,
      });
      await insertLog('demo-store', 'INFO', '[SYNTHETIC] Checkout order completed cleanly', tid);
      return;
    }

    if (scenarioId === 'db_connection_exhaustion') {
      await insertMetric('demo-payment', 'db_pool_utilization_percent', 100.0, 'percent');
      await insertMetric('demo-payment', 'http_error_rate_percent', 44.8, 'percent');
      await insertMetric('demo-payment', 'http_latency_p95_ms', 1840.0, 'ms');
      for (let i = 0; i < 4; i++) {
        const tid = await insertTraceChain({
          storeDuration: 1920,
          paymentDuration: 1860,
          deliveryDuration: 34,
          paymentError: true,
          statusMessage: 'FATAL: remaining connection slots are reserved for superuser connections',
        });
        await insertLog(
          'demo-payment',
          'FATAL',
          '[SYNTHETIC] FATAL: remaining connection slots are reserved for non-replication superuser connections (pool 100/100 active)',
          tid,
          'PostgresPoolExhaustedError',
        );
      }
    } else if (scenarioId === 'http_500_storm') {
      await insertMetric('demo-payment', 'http_error_rate_percent', 38.6, 'percent');
      await insertMetric('demo-payment', 'http_latency_p95_ms', 310.0, 'ms');
      for (let i = 0; i < 4; i++) {
        const tid = await insertTraceChain({
          storeDuration: 320,
          paymentDuration: 270,
          deliveryDuration: 35,
          paymentError: true,
          statusMessage: 'NullReferencePaymentGatewayError in v2.4.1-canary',
        });
        await insertLog(
          'demo-payment',
          'ERROR',
          '[SYNTHETIC] Unhandled NullReferencePaymentGatewayError: Cannot read properties of undefined (reading merchantToken) in release v2.4.1-canary',
          tid,
          'NullReferencePaymentGatewayError',
        );
      }
    } else if (scenarioId === 'latency_spike') {
      await insertMetric('demo-payment', 'http_latency_p95_ms', 1340.0, 'ms');
      await insertMetric('demo-store', 'http_latency_p95_ms', 1410.0, 'ms');
      for (let i = 0; i < 3; i++) {
        const tid = await insertTraceChain({
          storeDuration: 1420,
          paymentDuration: 1350,
          deliveryDuration: 38,
        });
        await insertLog(
          'demo-payment',
          'WARN',
          '[SYNTHETIC] Fraud scoring lock contention exceeded 1200ms SLA threshold',
          tid,
          'SlowDownstreamWarning',
        );
      }
    } else if (scenarioId === 'memory_pressure') {
      await insertMetric('demo-delivery', 'container_memory_percent', 94.6, 'percent');
      await insertMetric('demo-delivery', 'http_latency_p95_ms', 780.0, 'ms');
      await this.db.execute(
        `INSERT INTO infrastructure_snapshots (
          id, organisation_id, application_id, host_name, service_name, environment,
          container_id, container_status, process_healthy, cpu_percent, memory_percent,
          memory_used_mb, memory_total_mb, disk_percent, network_rx_kbps, network_tx_kbps,
          uptime_seconds, recorded_at
        ) VALUES (?, ?, ?, 'opssentinel-node-01', 'demo-delivery', 'production',
                  'ctr-demo-delivery-01', 'degraded', 1, 78.4, 94.6, 1938, 2048, 44.0, 620, 580, 4200, ?)`,
        [newId(), organisationId, appIdBySlug.get('demo-delivery') || null, now],
      );
      const tid = await insertTraceChain({
        storeDuration: 820,
        paymentDuration: 45,
        deliveryDuration: 760,
      });
      await insertLog(
        'demo-delivery',
        'ERROR',
        '[SYNTHETIC] V8 Heap limit approaching OOM threshold (94.6% RSS used, GC pause 490ms)',
        tid,
        'HeapMemoryPressureWarning',
      );
    } else if (scenarioId === 'service_unavailability') {
      await insertMetric('demo-delivery', 'service_availability_percent', 18.5, 'percent');
      await insertMetric('demo-delivery', 'http_error_rate_percent', 81.5, 'percent');
      await this.db.execute(
        `INSERT INTO infrastructure_snapshots (
          id, organisation_id, application_id, host_name, service_name, environment,
          container_id, container_status, process_healthy, cpu_percent, memory_percent,
          memory_used_mb, memory_total_mb, disk_percent, network_rx_kbps, network_tx_kbps,
          uptime_seconds, recorded_at
        ) VALUES (?, ?, ?, 'opssentinel-node-01', 'demo-delivery', 'production',
                  'ctr-demo-delivery-01', 'unhealthy', 0, 4.2, 52.0, 412, 2048, 44.0, 12, 8, 4200, ?)`,
        [newId(), organisationId, appIdBySlug.get('demo-delivery') || null, now],
      );
      for (let i = 0; i < 3; i++) {
        const tid = await insertTraceChain({
          storeDuration: 540,
          paymentDuration: 44,
          deliveryDuration: 480,
          deliveryError: true,
          statusMessage: 'HTTP 503 Service Unavailable — CircuitBreakerOpen',
        });
        await insertLog(
          'demo-store',
          'ERROR',
          '[SYNTHETIC] Upstream CircuitBreakerOpen calling demo-delivery: HTTP 503 Service Unavailable',
          tid,
          'CircuitBreakerOpenException',
        );
      }
    } else if (scenarioId === 'dependency_failure') {
      await insertMetric('demo-store', 'http_error_rate_percent', 31.2, 'percent');
      await insertMetric('demo-payment', 'http_latency_p95_ms', 1650.0, 'ms');
      for (let i = 0; i < 3; i++) {
        const tid = await insertTraceChain({
          storeDuration: 1790,
          paymentDuration: 1680,
          deliveryDuration: 620,
          paymentError: true,
          deliveryError: true,
          statusMessage: 'Upstream dependency gateway deadline exceeded',
        });
        await insertLog(
          'demo-store',
          'ERROR',
          '[SYNTHETIC] Cascading dependency timeout across demo-payment and demo-delivery RPC edges',
          tid,
          'DependencyDeadlineExceededError',
        );
      }
    }
  }
}
