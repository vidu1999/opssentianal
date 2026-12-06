import { Injectable, OnApplicationBootstrap } from '@nestjs/common';
import { ROLE_PERMISSIONS, USER_ROLES } from '@opssentinel/shared-types';
import { generateSpanId, generateTraceId } from '@opssentinel/config';
import { DatabaseService } from './database.service';
import { AuditService } from '../audit/audit.service';
import { hashPassword, newId, sha256Hex } from '../common/crypto.util';

export const LOCAL_DEMO_KEYS = {
  'demo-store': 'ops_live_demostore_synthetic_local_only_0000000001',
  'demo-payment': 'ops_live_demopayment_synthetic_local_only_00000002',
  'demo-delivery': 'ops_live_demodelivery_synthetic_local_only_0000003',
} as const;

@Injectable()
export class SeedService implements OnApplicationBootstrap {
  constructor(
    private readonly db: DatabaseService,
    private readonly audit: AuditService,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    if (process.env.SKIP_SEED === 'true') return;

    const existingUser = await this.db.queryOne<{ id: string }>(`SELECT id FROM users LIMIT 1`);
    if (existingUser) return;

    const now = new Date().toISOString();

    // 1. Seed Roles & Permissions
    const permIdByCode = new Map<string, string>();
    const allPermCodes = Array.from(
      new Set(Object.values(ROLE_PERMISSIONS).flat()),
    );
    for (const code of allPermCodes) {
      const pid = newId();
      permIdByCode.set(code, pid);
      const [mod] = code.split(':');
      await this.db.execute(
        `INSERT INTO permissions (id, code, module, description) VALUES (?, ?, ?, ?)`,
        [pid, code, mod, `Permission for ${code}`],
      );
    }

    for (const roleName of USER_ROLES) {
      const rid = newId();
      await this.db.execute(
        `INSERT INTO roles (id, organisation_id, name, slug, description, is_system, created_at)
         VALUES (?, NULL, ?, ?, ?, 1, ?)`,
        [rid, roleName, roleName.toLowerCase(), `System RBAC role ${roleName}`, now],
      );
      for (const pcode of ROLE_PERMISSIONS[roleName]) {
        const pid = permIdByCode.get(pcode);
        if (pid) {
          await this.db.execute(
            `INSERT INTO role_permissions (role_id, permission_id) VALUES (?, ?)`,
            [rid, pid],
          );
        }
      }
    }

    // 2. Seed Synthetic Demo Users & Organisation
    const demoPasswordHash = hashPassword('OpsSentinel#2026');
    const adminId = newId();
    const sreId = newId();
    const viewerId = newId();

    await this.db.execute(
      `INSERT INTO users (id, email, password_hash, full_name, platform_role, email_verified_at, is_active, created_at, updated_at)
       VALUES (?, 'admin@opssentinel.local', ?, 'Elena Vance (Org Owner)', 'PLATFORM_ADMIN', ?, 1, ?, ?)`,
      [adminId, demoPasswordHash, now, now, now],
    );
    await this.db.execute(
      `INSERT INTO users (id, email, password_hash, full_name, platform_role, email_verified_at, is_active, created_at, updated_at)
       VALUES (?, 'sre@opssentinel.local', ?, 'Marcus Chen (Lead SRE)', 'USER', ?, 1, ?, ?)`,
      [sreId, demoPasswordHash, now, now, now],
    );
    await this.db.execute(
      `INSERT INTO users (id, email, password_hash, full_name, platform_role, email_verified_at, is_active, created_at, updated_at)
       VALUES (?, 'viewer@opssentinel.local', ?, 'Priya Nair (Observer)', 'USER', ?, 1, ?, ?)`,
      [viewerId, demoPasswordHash, now, now, now],
    );

    const orgId = newId();
    await this.db.execute(
      `INSERT INTO organisations (
        id, name, slug, plan_tier, telemetry_retention_days,
        log_retention_days, trace_retention_days, created_by_id, created_at, updated_at
      ) VALUES (?, 'Acme Cloud Commerce (Synthetic Demo)', 'acme-commerce', 'ENTERPRISE_LOCAL', 7, 14, 7, ?, ?, ?)`,
      [orgId, adminId, now, now],
    );

    for (const [uid, rname] of [
      [adminId, 'ORG_OWNER'],
      [sreId, 'ENGINEER'],
      [viewerId, 'VIEWER'],
    ] as const) {
      await this.db.execute(
        `INSERT INTO organisation_members (id, organisation_id, user_id, role_name, status, joined_at)
         VALUES (?, ?, ?, ?, 'ACTIVE', ?)`,
        [newId(), orgId, uid, rname, now],
      );
    }

    await this.db.execute(
      `INSERT INTO notification_settings (
        id, organisation_id, user_id, email_enabled, webhook_enabled,
        in_app_enabled, min_severity, digest_frequency, updated_at
      ) VALUES (?, ?, ?, 1, 0, 1, 'SEV2_HIGH', 'IMMEDIATE', ?)`,
      [newId(), orgId, adminId, now],
    );

    // 3. Seed 3 Monitored Demo Services + Environments + Hashed Ingestion Keys + Deployments
    const demoServices = [
      {
        slug: 'demo-store',
        name: 'Demo Store API',
        team: 'Checkout Experience',
        desc: 'Synthetic storefront gateway orchestrating checkout, cart, payment, and delivery.',
        version: 'v2.4.0',
      },
      {
        slug: 'demo-payment',
        name: 'Demo Payment API',
        team: 'Payments & Ledger',
        desc: 'Synthetic payment authorization engine backed by PostgreSQL ledger.',
        version: 'v2.4.1-canary',
      },
      {
        slug: 'demo-delivery',
        name: 'Demo Delivery API',
        team: 'Logistics & Dispatch',
        desc: 'Synthetic shipment routing and warehouse dispatch service backed by Redis.',
        version: 'v1.9.3',
      },
    ] as const;

    const appIds = new Map<string, string>();
    const prodEnvIds = new Map<string, string>();

    for (const svc of demoServices) {
      const appId = newId();
      appIds.set(svc.slug, appId);
      await this.db.execute(
        `INSERT INTO monitored_applications (
          id, organisation_id, name, slug, service_namespace, language, framework,
          repository_url, owner_team, description, status, last_telemetry_at,
          instrumentation_config_json, created_at, updated_at
        ) VALUES (?, ?, ?, ?, 'commerce-prod', 'TypeScript', 'Node.js + OTel',
                  'https://github.com/example/opssentinel-demo', ?, ?, 'ACTIVE', ?,
                  '{"samplingRatio":1.0,"syntheticDemo":true}', ?, ?)`,
        [appId, orgId, svc.name, svc.slug, svc.team, svc.desc, now, now, now],
      );

      const prodEnvId = newId();
      prodEnvIds.set(svc.slug, prodEnvId);
      await this.db.execute(
        `INSERT INTO application_environments (
          id, organisation_id, application_id, name, slug, region,
          current_version, deployed_at, health_status, created_at, updated_at
        ) VALUES (?, ?, ?, 'production', 'production', 'local-1', ?, ?, ?, ?, ?)`,
        [
          prodEnvId,
          orgId,
          appId,
          svc.version,
          now,
          svc.slug === 'demo-payment' ? 'DEGRADED' : 'HEALTHY',
          now,
          now,
        ],
      );

      await this.db.execute(
        `INSERT INTO application_environments (
          id, organisation_id, application_id, name, slug, region,
          current_version, deployed_at, health_status, created_at, updated_at
        ) VALUES (?, ?, ?, 'staging', 'staging', 'local-1', ?, ?, 'HEALTHY', ?, ?)`,
        [newId(), orgId, appId, svc.version, now, now, now],
      );

      const rawKey = LOCAL_DEMO_KEYS[svc.slug];
      await this.db.execute(
        `INSERT INTO ingestion_credentials (
          id, organisation_id, application_id, environment_id, name,
          key_prefix, key_hash, scopes_json, last_used_at, created_by_id, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          newId(),
          orgId,
          appId,
          prodEnvId,
          `${svc.slug}-otel-collector`,
          rawKey.slice(0, 16),
          sha256Hex(rawKey),
          JSON.stringify(['metrics:write', 'logs:write', 'traces:write', 'infra:write']),
          now,
          adminId,
          now,
        ],
      );

      await this.db.execute(
        `INSERT INTO deployment_events (
          id, organisation_id, application_id, environment_id, version, git_sha, changelog, triggered_by, deployed_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, 'GitHub Actions CI', ?)`,
        [
          newId(),
          orgId,
          appId,
          prodEnvId,
          svc.version,
          svc.slug === 'demo-payment' ? '9f4b2c1' : '3a8e1d0',
          svc.slug === 'demo-payment'
            ? '[SYNTHETIC] Canary rollout: refactored async ledger connection pool acquisition'
            : '[SYNTHETIC] Scheduled reliability & OpenTelemetry exporter update',
          new Date(Date.now() - 18 * 60 * 1000).toISOString(),
        ],
      );
    }

    // 4. Seed Alert Rules
    const rules = [
      {
        name: 'High HTTP 5xx Error Rate',
        ruleType: 'ERROR_RATE',
        metricName: 'http_error_rate_percent',
        operator: 'GT',
        threshold: 5.0,
        severity: 'SEV1_CRITICAL',
      },
      {
        name: 'Elevated P95 API Latency',
        ruleType: 'LATENCY_P95',
        metricName: 'http_latency_p95_ms',
        operator: 'GT',
        threshold: 500.0,
        severity: 'SEV2_HIGH',
      },
      {
        name: 'Database Connection Pool Saturation',
        ruleType: 'RESOURCE_USAGE',
        metricName: 'db_pool_utilization_percent',
        operator: 'GT',
        threshold: 90.0,
        severity: 'SEV1_CRITICAL',
      },
      {
        name: 'Container Memory Pressure',
        ruleType: 'RESOURCE_USAGE',
        metricName: 'container_memory_percent',
        operator: 'GT',
        threshold: 88.0,
        severity: 'SEV2_HIGH',
      },
      {
        name: 'Service Availability Breach',
        ruleType: 'AVAILABILITY',
        metricName: 'service_availability_percent',
        operator: 'LT',
        threshold: 95.0,
        severity: 'SEV1_CRITICAL',
      },
    ];

    let dbPoolRuleId = '';
    for (const r of rules) {
      const rid = newId();
      if (r.metricName === 'db_pool_utilization_percent') dbPoolRuleId = rid;
      await this.db.execute(
        `INSERT INTO alert_rules (
          id, organisation_id, application_id, environment, name, description,
          rule_type, metric_name, operator, threshold, window_seconds, cooldown_seconds,
          severity, auto_create_incident, enabled, created_by_id, created_at, updated_at
        ) VALUES (?, ?, NULL, 'production', ?, ?, ?, ?, ?, ?, 120, 180, ?, 1, 1, ?, ?, ?)`,
        [
          rid,
          orgId,
          r.name,
          `Automated ${r.ruleType} reliability detector for ${r.metricName}`,
          r.ruleType,
          r.metricName,
          r.operator,
          r.threshold,
          r.severity,
          adminId,
          now,
          now,
        ],
      );
    }

    // 5. Seed Historical Time-Series Metrics, Infra, Correlated Traces & Logs (last 40 mins)
    for (let step = 20; step >= 1; step--) {
      const ts = new Date(Date.now() - step * 2 * 60 * 1000).toISOString();
      const isSpikeWindow = step <= 3;

      for (const svc of ['demo-store', 'demo-payment', 'demo-delivery'] as const) {
        const appId = appIds.get(svc)!;
        const errRate =
          svc === 'demo-payment' && isSpikeWindow ? 28.4 + step * 2 : 0.15 + (step % 3) * 0.08;
        const p95 =
          svc === 'demo-payment' && isSpikeWindow ? 1280 + step * 60 : 52 + (step % 5) * 7;
        const rps = svc === 'demo-store' ? 44 + (step % 6) * 3 : 38 + (step % 5) * 2;
        const dbPool = svc === 'demo-payment' && isSpikeWindow ? 96.5 : 26 + (step % 4) * 3;
        const cpu = svc === 'demo-payment' && isSpikeWindow ? 74.2 : 21 + (step % 5) * 2.5;
        const mem = 38 + (step % 6) * 1.8;

        for (const [mName, val, unit] of [
          ['http_error_rate_percent', errRate, 'percent'],
          ['http_latency_p95_ms', p95, 'ms'],
          ['http_requests_per_sec', rps, 'req/s'],
          ['db_pool_utilization_percent', dbPool, 'percent'],
          ['service_availability_percent', Number((100 - errRate).toFixed(2)), 'percent'],
          ['container_memory_percent', mem, 'percent'],
        ] as const) {
          await this.db.execute(
            `INSERT INTO telemetry_metrics (
              id, organisation_id, application_id, service_name, environment,
              metric_name, metric_type, value, unit, labels_json, recorded_at
            ) VALUES (?, ?, ?, ?, 'production', ?, 'gauge', ?, ?, '{"synthetic":true}', ?)`,
            [newId(), orgId, appId, svc, mName, Number(val.toFixed(2)), unit, ts],
          );
        }

        await this.db.execute(
          `INSERT INTO infrastructure_snapshots (
            id, organisation_id, application_id, host_name, service_name, environment,
            container_id, container_status, process_healthy, cpu_percent, memory_percent,
            memory_used_mb, memory_total_mb, disk_percent, network_rx_kbps, network_tx_kbps,
            uptime_seconds, recorded_at
          ) VALUES (?, ?, ?, 'opssentinel-node-01', ?, 'production', ?, ?, 1, ?, ?, ?, 16384, 41.5, 480, 430, ?, ?)`,
          [
            newId(),
            orgId,
            appId,
            svc,
            `ctr-${svc}-01`,
            svc === 'demo-payment' && isSpikeWindow ? 'degraded' : 'running',
            Number(cpu.toFixed(2)),
            Number(mem.toFixed(2)),
            Math.round((mem / 100) * 1024),
            3600 + (20 - step) * 120,
            ts,
          ],
        );
      }

      // Multi-service Distributed Trace per interval
      const traceId = generateTraceId();
      const rootSpanId = generateSpanId();
      const paySpanId = generateSpanId();
      const dbSpanId = generateSpanId();
      const delSpanId = generateSpanId();
      const hasFault = isSpikeWindow && step === 2;

      await this.db.execute(
        `INSERT INTO telemetry_spans (
          id, organisation_id, application_id, trace_id, span_id, parent_span_id,
          service_name, peer_service, peer_type, environment, operation_name,
          kind, status_code, http_status_code, status_message, start_time, duration_ms, attributes_json, events_json
        ) VALUES (?, ?, ?, ?, ?, NULL, 'demo-store', 'demo-payment', 'SERVICE', 'production',
                  'POST /api/checkout', 'SERVER', ?, ?, ?, ?, ?, '{"synthetic":true,"http.route":"/api/checkout"}', '[]')`,
        [
          newId(),
          orgId,
          appIds.get('demo-store'),
          traceId,
          rootSpanId,
          hasFault ? 'ERROR' : 'OK',
          hasFault ? 500 : 200,
          hasFault ? 'Upstream payment authorization timeout' : null,
          ts,
          hasFault ? 1520.4 : 88.2,
        ],
      );

      await this.db.execute(
        `INSERT INTO telemetry_spans (
          id, organisation_id, application_id, trace_id, span_id, parent_span_id,
          service_name, peer_service, peer_type, environment, operation_name,
          kind, status_code, http_status_code, status_message, start_time, duration_ms, attributes_json, events_json
        ) VALUES (?, ?, ?, ?, ?, ?, 'demo-payment', 'payments-postgres', 'DATABASE', 'production',
                  'POST /api/payments/authorize', 'SERVER', ?, ?, ?, ?, ?, '{"synthetic":true}', '[]')`,
        [
          newId(),
          orgId,
          appIds.get('demo-payment'),
          traceId,
          paySpanId,
          rootSpanId,
          hasFault ? 'ERROR' : 'OK',
          hasFault ? 500 : 200,
          hasFault ? 'DB pool acquire timeout after 1400ms' : null,
          ts,
          hasFault ? 1465.0 : 46.5,
        ],
      );

      await this.db.execute(
        `INSERT INTO telemetry_spans (
          id, organisation_id, application_id, trace_id, span_id, parent_span_id,
          service_name, peer_service, peer_type, environment, operation_name,
          kind, status_code, http_status_code, status_message, start_time, duration_ms, attributes_json, events_json
        ) VALUES (?, ?, ?, ?, ?, ?, 'demo-payment', 'payments-postgres', 'DATABASE', 'production',
                  'INSERT INTO payment_authorizations', 'CLIENT', ?, NULL, ?, ?, ?, '{"db.system":"postgresql","synthetic":true}', '[]')`,
        [
          newId(),
          orgId,
          appIds.get('demo-payment'),
          traceId,
          dbSpanId,
          paySpanId,
          hasFault ? 'ERROR' : 'OK',
          hasFault ? 'FATAL: remaining connection slots are reserved' : null,
          ts,
          hasFault ? 1420.0 : 18.4,
        ],
      );

      await this.db.execute(
        `INSERT INTO telemetry_spans (
          id, organisation_id, application_id, trace_id, span_id, parent_span_id,
          service_name, peer_service, peer_type, environment, operation_name,
          kind, status_code, http_status_code, status_message, start_time, duration_ms, attributes_json, events_json
        ) VALUES (?, ?, ?, ?, ?, ?, 'demo-store', 'demo-delivery', 'SERVICE', 'production',
                  'POST /api/shipments/schedule', 'CLIENT', 'OK', 200, NULL, ?, 32.8, '{"synthetic":true}', '[]')`,
        [newId(), orgId, appIds.get('demo-store'), traceId, delSpanId, rootSpanId, ts],
      );

      await this.db.execute(
        `INSERT INTO telemetry_logs (
          id, organisation_id, application_id, service_name, environment,
          severity, message, signature, trace_id, span_id, correlation_id,
          exception_type, stack_trace, prompt_injection_flag, attributes_json, recorded_at
        ) VALUES (?, ?, ?, ?, 'production', ?, ?, ?, ?, ?, ?, ?, NULL, 0, '{"synthetic":true}', ?)`,
        [
          newId(),
          orgId,
          appIds.get(hasFault ? 'demo-payment' : 'demo-store'),
          hasFault ? 'demo-payment' : 'demo-store',
          hasFault ? 'FATAL' : 'INFO',
          hasFault
            ? '[SYNTHETIC] FATAL: remaining connection slots are reserved for non-replication superuser connections (pool 97/100)'
            : '[SYNTHETIC] Order checkout pipeline authorized and scheduled for dispatch',
          hasFault
            ? 'demo-payment:FATAL:PostgresPoolExhaustedError:remaining connection slots'
            : 'demo-store:INFO:Log:Order checkout pipeline authorized',
          traceId,
          hasFault ? paySpanId : rootSpanId,
          `corr-${traceId.slice(0, 10)}`,
          hasFault ? 'PostgresPoolExhaustedError' : null,
          ts,
        ],
      );
    }

    // 6. Seed 1 Resolved Historical Incident (for MTTA/MTTR metrics) + 1 Active Incident with AI Report & Pending Remediation
    const resolvedIncId = newId();
    const pastDetect = new Date(Date.now() - 4 * 3600 * 1000).toISOString();
    const pastAck = new Date(Date.now() - 4 * 3600 * 1000 + 95 * 1000).toISOString();
    const pastRes = new Date(Date.now() - 4 * 3600 * 1000 + 640 * 1000).toISOString();
    await this.db.execute(
      `INSERT INTO incidents (
        id, organisation_id, incident_number, application_id, environment,
        title, summary, severity, status, source, root_cause_summary, resolution_notes,
        detected_at, acknowledged_at, resolved_at, mtta_seconds, mttr_seconds, created_by_id, updated_at
      ) VALUES (?, ?, 100, ?, 'production',
                'Elevated Dispatch Route Cache Memory on demo-delivery',
                'Synthetic memory pressure spike exceeded 89% container limit.',
                'SEV2_HIGH', 'RESOLVED', 'AUTO_ALERT',
                'Unbounded route optimizer cache TTL',
                'Approved rolling restart reclaimed heap memory; post-check healthy.',
                ?, ?, ?, 95, 640, ?, ?)`,
      [resolvedIncId, orgId, appIds.get('demo-delivery'), pastDetect, pastAck, pastRes, sreId, pastRes],
    );

    const activeIncId = newId();
    const activeDetect = new Date(Date.now() - 6 * 60 * 1000).toISOString();
    const activeAck = new Date(Date.now() - 5 * 60 * 1000).toISOString();
    await this.db.execute(
      `INSERT INTO incidents (
        id, organisation_id, incident_number, application_id, environment,
        title, summary, severity, status, source, root_cause_summary,
        detected_at, acknowledged_at, mtta_seconds, updated_at
      ) VALUES (?, ?, 101, ?, 'production',
                'Database Connection Pool Saturation on demo-payment (v2.4.1-canary)',
                'Synthetic canary release v2.4.1 triggered PostgreSQL connection pool saturation (96.5%) and HTTP 500 checkout errors.',
                'SEV1_CRITICAL', 'INVESTIGATING', 'AUTO_ALERT',
                'Database Connection Pool Exhaustion Under Active Load',
                ?, ?, 60, ?)`,
      [activeIncId, orgId, appIds.get('demo-payment'), activeDetect, activeAck, now],
    );

    const firingAlertId = newId();
    await this.db.execute(
      `INSERT INTO alert_events (
        id, organisation_id, alert_rule_id, application_id, environment,
        fingerprint, group_key, title, message, severity, status,
        observed_value, threshold_value, occurrences, first_fired_at, last_fired_at, incident_id
      ) VALUES (?, ?, ?, ?, 'production', ?, 'demo-payment:production',
                'Database Connection Pool Saturation on demo-payment',
                'Metric db_pool_utilization_percent reached 96.5% (> 90%) on demo-payment.',
                'SEV1_CRITICAL', 'FIRING', 96.5, 90.0, 4, ?, ?, ?)`,
      [
        firingAlertId,
        orgId,
        dbPoolRuleId,
        appIds.get('demo-payment'),
        sha256Hex(`${orgId}:${dbPoolRuleId}:demo-payment:production`),
        activeDetect,
        now,
        activeIncId,
      ],
    );

    await this.db.execute(
      `INSERT INTO incident_assignments (
        id, organisation_id, incident_id, assignee_user_id, assigned_by_id, role, assigned_at
      ) VALUES (?, ?, ?, ?, ?, 'COMMANDER', ?)`,
      [newId(), orgId, activeIncId, sreId, adminId, activeAck],
    );

    const runId = newId();
    await this.db.execute(
      `INSERT INTO investigation_runs (
        id, organisation_id, incident_id, requested_by_id, status,
        inference_mode, model_name, duration_ms, agent_trace_json,
        verified_facts_json, hypotheses_json, unknown_factors_json,
        executive_summary, confidence_score, prompt_injection_detected,
        prompt_injection_notes_json, started_at, completed_at
      ) VALUES (?, ?, ?, ?, 'COMPLETED', 'deterministic_fallback', 'opssentinel-analytic-fallback-v1', 28.4, ?, ?, ?, ?, ?, 0.91, 0, '[]', ?, ?)`,
      [
        runId,
        orgId,
        activeIncId,
        sreId,
        JSON.stringify([
          { agent_id: 'agent-a-triage', agent_name: 'Incident Triage Agent', status: 'COMPLETED', duration_ms: 3.1, summary: 'Classified SEV1_CRITICAL across demo-payment and demo-store.', findings_count: 2 },
          { agent_id: 'agent-b-metrics', agent_name: 'Metrics Investigation Agent', status: 'COMPLETED', duration_ms: 4.8, summary: 'Detected db_pool_utilization_percent=96.5% and P95 latency=1400ms.', findings_count: 3 },
          { agent_id: 'agent-c-logs', agent_name: 'Log Investigation Agent', status: 'COMPLETED', duration_ms: 4.2, summary: 'Clustered FATAL PostgresPoolExhaustedError log events.', findings_count: 1 },
          { agent_id: 'agent-d-traces', agent_name: 'Trace Investigation Agent', status: 'COMPLETED', duration_ms: 5.1, summary: 'Isolated 1420ms error span in INSERT INTO payment_authorizations.', findings_count: 2 },
          { agent_id: 'agent-e-rca', agent_name: 'Root-Cause Analysis Agent', status: 'COMPLETED', duration_ms: 4.6, summary: 'Ranked DB connection pool leak following v2.4.1-canary at 91% confidence.', findings_count: 2 },
          { agent_id: 'agent-f-remediation', agent_name: 'Remediation Advisor Agent', status: 'COMPLETED', duration_ms: 3.4, summary: 'Proposed allowlisted RESET_CONNECTION_POOL requiring admin approval.', findings_count: 2 },
          { agent_id: 'agent-g-report', agent_name: 'Incident Report Agent', status: 'COMPLETED', duration_ms: 3.2, summary: 'Verified all evidence citations and compiled report.', findings_count: 4 },
        ]),
        JSON.stringify([
          { fact_id: 'fact-1', statement: 'Metric db_pool_utilization_percent on demo-payment reached 96.5% (threshold 90%).', source_type: 'METRIC', evidence_refs: ['ev-seed-met-1'], observed_at: now },
          { fact_id: 'fact-2', statement: 'Deployment v2.4.1-canary (9f4b2c1) rolled out to demo-payment 18 minutes prior to incident.', source_type: 'DEPLOYMENT', evidence_refs: ['ev-seed-dep-1'], observed_at: activeDetect },
          { fact_id: 'fact-3', statement: 'FATAL PostgresPoolExhaustedError emitted on demo-payment during POST /api/payments/authorize.', source_type: 'LOG', evidence_refs: ['ev-seed-log-1'], observed_at: now },
        ]),
        JSON.stringify([
          {
            hypothesis_id: 'hyp-db-pool-exhaustion',
            rank: 1,
            title: 'Database Connection Pool Exhaustion Introduced by Canary v2.4.1',
            explanation: 'Refactored async ledger handler in v2.4.1-canary fails to release PostgreSQL connections on timeout paths, saturating pool slots.',
            confidence: 0.91,
            supporting_evidence_ids: ['ev-seed-met-1', 'ev-seed-log-1', 'ev-seed-dep-1'],
            contradicting_or_missing: [],
          },
          {
            hypothesis_id: 'hyp-downstream-latency-cascade',
            rank: 2,
            title: 'Upstream Checkout Retry Amplification from demo-store',
            explanation: 'Client retries on demo-store amplify concurrent connection demand on demo-payment.',
            confidence: 0.64,
            supporting_evidence_ids: ['ev-seed-met-1'],
            contradicting_or_missing: ['Retry header telemetry not enabled on storefront client'],
          },
        ]),
        JSON.stringify(['Database-internal pg_stat_activity lock wait table was not directly queried.']),
        'Incident INC-101 (SEV1_CRITICAL) impacts demo-payment and upstream caller demo-store. Evidence across metrics (96.5% pool utilization), FATAL PostgresPoolExhaustedError logs, and canary deployment v2.4.1-canary indicates a connection leak with 91% confidence.',
        activeAck,
        now,
      ],
    );

    for (const ev of [
      { id: 'ev-seed-met-1', type: 'METRIC_ANOMALY', svc: 'demo-payment', sum: 'db_pool_utilization_percent = 96.5% (baseline 28%)' },
      { id: 'ev-seed-log-1', type: 'LOG_CLUSTER', svc: 'demo-payment', sum: '[FATAL] PostgresPoolExhaustedError: remaining connection slots are reserved' },
      { id: 'ev-seed-dep-1', type: 'DEPLOYMENT_CHANGE', svc: 'demo-payment', sum: 'Deployment v2.4.1-canary (git 9f4b2c1) deployed 18m ago' },
    ]) {
      await this.db.execute(
        `INSERT INTO investigation_evidence (
          id, organisation_id, investigation_run_id, incident_id, evidence_type,
          source_ref_id, service_name, summary, raw_excerpt_json, relevance_score, observed_at, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, '{"synthetic":true}', 0.94, ?, ?)`,
        [newId(), orgId, runId, activeIncId, ev.type, ev.id, ev.svc, ev.sum, now, now],
      );
    }

    const recId = newId();
    await this.db.execute(
      `INSERT INTO ai_recommendations (
        id, organisation_id, investigation_run_id, incident_id, category,
        priority, title, rationale, action_type, target_service,
        risk_level, confidence, supporting_evidence_ids_json, created_at
      ) VALUES (?, ?, ?, ?, 'REMEDIATION_ACTION', 'IMMEDIATE',
                'Reset Database Connection Pool & Drain Stalled Sessions on demo-payment',
                'Safely recycles leaked idle-in-transaction pool connections in Simulation Mode.',
                'RESET_CONNECTION_POOL', 'demo-payment', 'LOW', 0.91, '["ev-seed-met-1","ev-seed-log-1"]', ?)`,
      [recId, orgId, runId, activeIncId, now],
    );

    await this.db.execute(
      `INSERT INTO remediation_requests (
        id, organisation_id, incident_id, recommendation_id, requested_by_id,
        action_type, target_service, target_environment, execution_mode,
        parameters_json, risk_level, preconditions_json, rollback_plan,
        status, created_at
      ) VALUES (?, ?, ?, ?, ?, 'RESET_CONNECTION_POOL', 'demo-payment', 'production', 'SIMULATION',
                '{"synthetic":true,"poolTarget":"payments-postgres"}', 'LOW',
                '["Target service registered in active organisation","Action verified against Remediation Allowlist","Requires explicit Org Owner or Admin approval"]',
                'Restore previous pool configuration and route traffic to standby replica.',
                'PENDING_APPROVAL', ?)`,
      [newId(), orgId, activeIncId, recId, sreId, now],
    );

    await this.db.execute(
      `INSERT INTO incident_events (id, organisation_id, incident_id, actor_type, event_type, message, metadata_json, created_at)
       VALUES (?, ?, ?, 'SYSTEM', 'CREATED', 'Incident INC-101 automatically triggered by Database Connection Pool Saturation alert.', '{}', ?)`,
      [newId(), orgId, activeIncId, activeDetect],
    );
    await this.db.execute(
      `INSERT INTO incident_events (id, organisation_id, incident_id, actor_user_id, actor_type, event_type, message, metadata_json, created_at)
       VALUES (?, ?, ?, ?, 'AI_AGENT', 'AI_INVESTIGATION_COMPLETED', '7-Agent AI Investigation completed (91% confidence): Database Connection Pool Exhaustion Introduced by Canary v2.4.1.', '{}', ?)`,
      [newId(), orgId, activeIncId, sreId, now],
    );

    await this.audit.record({
      organisationId: orgId,
      actorUserId: adminId,
      actorEmail: 'admin@opssentinel.local',
      actorRole: 'ORG_OWNER',
      action: 'system.demo_workspace_seeded',
      resourceType: 'ORGANISATION',
      resourceId: orgId,
      details: { synthetic: true, servicesCount: 3 },
    });
  }
}
