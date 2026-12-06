import { randomBytes } from 'node:crypto';
import * as os from 'node:os';
import type { LogSeverity } from '@opssentinel/shared-types';

export interface AppEnvConfig {
  nodeEnv: string;
  webPort: number;
  apiPort: number;
  aiEnginePort: number;
  internalApiUrl: string;
  aiEngineUrl: string;
  databaseUrl: string;
  redisUrl?: string;
  jwtAccessSecret: string;
  jwtAccessExpiresSeconds: number;
  refreshTokenExpiresDays: number;
  prometheusUrl?: string;
  lokiUrl?: string;
  tempoUrl?: string;
  ollamaBaseUrl: string;
  ollamaModel: string;
  remediationExecutionMode: 'SIMULATION' | 'CONTROLLED_DEMO';
  metricsRetentionHours: number;
  logsRetentionHours: number;
  tracesRetentionHours: number;
}

export function loadEnvConfig(): AppEnvConfig {
  return {
    nodeEnv: process.env.NODE_ENV || 'development',
    webPort: Number(process.env.WEB_PORT || 3000),
    apiPort: Number(process.env.API_PORT || 4000),
    aiEnginePort: Number(process.env.AI_ENGINE_PORT || 8000),
    internalApiUrl: process.env.INTERNAL_API_URL || 'http://127.0.0.1:4000',
    aiEngineUrl: process.env.AI_ENGINE_URL || 'http://127.0.0.1:8000',
    databaseUrl: process.env.DATABASE_URL || 'file:./data/opssentinel.sqlite',
    redisUrl: process.env.REDIS_URL || undefined,
    jwtAccessSecret:
      process.env.JWT_ACCESS_SECRET || 'opssentinel-local-dev-jwt-secret-key-min-32-chars',
    jwtAccessExpiresSeconds: Number(process.env.JWT_ACCESS_EXPIRES_SECONDS || 1800),
    refreshTokenExpiresDays: Number(process.env.REFRESH_TOKEN_EXPIRES_DAYS || 7),
    prometheusUrl: process.env.PROMETHEUS_URL || undefined,
    lokiUrl: process.env.LOKI_URL || undefined,
    tempoUrl: process.env.TEMPO_URL || undefined,
    ollamaBaseUrl: process.env.OLLAMA_BASE_URL || 'http://localhost:11434',
    ollamaModel: process.env.OLLAMA_MODEL || 'qwen2.5-coder:7b',
    remediationExecutionMode:
      process.env.REMEDIATION_EXECUTION_MODE === 'CONTROLLED_DEMO'
        ? 'CONTROLLED_DEMO'
        : 'SIMULATION',
    metricsRetentionHours: Number(process.env.METRICS_RETENTION_HOURS || 24),
    logsRetentionHours: Number(process.env.LOGS_RETENTION_HOURS || 48),
    tracesRetentionHours: Number(process.env.TRACES_RETENTION_HOURS || 24),
  };
}

// --- W3C Trace Context Utilities ---
export interface TraceContext {
  traceId: string;
  spanId: string;
  parentSpanId?: string | null;
}

export function generateTraceId(): string {
  return randomBytes(16).toString('hex');
}

export function generateSpanId(): string {
  return randomBytes(8).toString('hex');
}

export function parseTraceparent(header?: string | null): { traceId: string; parentSpanId: string } | null {
  if (!header || typeof header !== 'string') return null;
  const parts = header.trim().split('-');
  if (parts.length !== 4) return null;
  const [, traceId, parentSpanId] = parts;
  if (traceId.length !== 32 || parentSpanId.length !== 16) return null;
  return { traceId, parentSpanId };
}

export function formatTraceparent(traceId: string, spanId: string): string {
  return `00-${traceId}-${spanId}-01`;
}

// --- Lightweight OpenTelemetry-Compatible OpsSentinel SDK ---
export interface OpsSentinelSDKOptions {
  apiEndpoint: string;
  ingestionKey: string;
  serviceName: string;
  environment?: string;
  flushIntervalMs?: number;
}

export class OpsSentinelSDK {
  private readonly endpoint: string;
  private readonly ingestionKey: string;
  public readonly serviceName: string;
  public readonly environment: string;
  private metricBuffer: Array<Record<string, unknown>> = [];
  private logBuffer: Array<Record<string, unknown>> = [];
  private spanBuffer: Array<Record<string, unknown>> = [];
  private flushTimer?: NodeJS.Timeout;

  constructor(opts: OpsSentinelSDKOptions) {
    this.endpoint = opts.apiEndpoint.replace(/\/$/, '');
    this.ingestionKey = opts.ingestionKey;
    this.serviceName = opts.serviceName;
    this.environment = opts.environment || 'production';
    const interval = opts.flushIntervalMs ?? 2000;
    this.flushTimer = setInterval(() => {
      void this.flush();
    }, interval);
    this.flushTimer.unref();
  }

  public recordMetric(
    name: string,
    value: number,
    unit = 'count',
    metricType: 'gauge' | 'counter' | 'histogram' = 'gauge',
    labels: Record<string, string | number | boolean> = {},
  ): void {
    this.metricBuffer.push({
      name,
      value,
      unit,
      metricType,
      serviceName: this.serviceName,
      environment: this.environment,
      labels: { synthetic: true, ...labels },
      timestamp: new Date().toISOString(),
    });
  }

  public log(
    severity: LogSeverity,
    message: string,
    opts?: {
      traceId?: string | null;
      spanId?: string | null;
      exceptionType?: string | null;
      stackTrace?: string | null;
      attributes?: Record<string, unknown>;
    },
  ): void {
    this.logBuffer.push({
      severity,
      message,
      serviceName: this.serviceName,
      environment: this.environment,
      traceId: opts?.traceId ?? null,
      spanId: opts?.spanId ?? null,
      exceptionType: opts?.exceptionType ?? null,
      stackTrace: opts?.stackTrace ?? null,
      attributes: { synthetic: true, ...(opts?.attributes || {}) },
      timestamp: new Date().toISOString(),
    });
  }

  public recordSpan(span: {
    traceId: string;
    spanId: string;
    parentSpanId?: string | null;
    operationName: string;
    kind?: 'SERVER' | 'CLIENT' | 'INTERNAL';
    peerService?: string | null;
    peerType?: 'SERVICE' | 'DATABASE' | 'CACHE' | 'EXTERNAL' | null;
    statusCode?: 'OK' | 'ERROR' | 'UNSET';
    httpStatusCode?: number | null;
    statusMessage?: string | null;
    startTime: string;
    durationMs: number;
    attributes?: Record<string, unknown>;
  }): void {
    this.spanBuffer.push({
      traceId: span.traceId,
      spanId: span.spanId,
      parentSpanId: span.parentSpanId ?? null,
      serviceName: this.serviceName,
      peerService: span.peerService ?? null,
      peerType: span.peerType ?? null,
      environment: this.environment,
      operationName: span.operationName,
      kind: span.kind ?? 'SERVER',
      statusCode: span.statusCode ?? 'OK',
      httpStatusCode: span.httpStatusCode ?? 200,
      statusMessage: span.statusMessage ?? null,
      startTime: span.startTime,
      durationMs: Number(span.durationMs.toFixed(2)),
      attributes: { synthetic: true, ...(span.attributes || {}) },
      events: [],
    });
  }

  public async reportInfrastructure(overrides?: {
    cpuPercent?: number;
    memoryPercent?: number;
    memoryUsedMb?: number;
    diskPercent?: number;
    networkRxKbps?: number;
    networkTxKbps?: number;
    containerStatus?: 'running' | 'degraded' | 'unhealthy' | 'restarting' | 'stopped';
    processHealthy?: boolean;
  }): Promise<void> {
    const mem = process.memoryUsage();
    const usedMb = overrides?.memoryUsedMb ?? Math.round(mem.rss / (1024 * 1024));
    const snapshot = {
      hostName: os.hostname(),
      serviceName: this.serviceName,
      environment: this.environment,
      containerId: `ctr-${this.serviceName}-01`,
      containerStatus: overrides?.containerStatus ?? 'running',
      processHealthy: overrides?.processHealthy ?? true,
      cpuPercent: Number((overrides?.cpuPercent ?? 18 + Math.random() * 8).toFixed(2)),
      memoryPercent: Number((overrides?.memoryPercent ?? 34 + Math.random() * 6).toFixed(2)),
      memoryUsedMb: usedMb,
      memoryTotalMb: 16384,
      diskPercent: Number((overrides?.diskPercent ?? 41.2).toFixed(2)),
      networkRxKbps: Number((overrides?.networkRxKbps ?? 420 + Math.random() * 90).toFixed(2)),
      networkTxKbps: Number((overrides?.networkTxKbps ?? 380 + Math.random() * 80).toFixed(2)),
      uptimeSeconds: Math.floor(process.uptime()),
      timestamp: new Date().toISOString(),
    };
    await this.postBatch('/api/v1/ingest/infrastructure', { snapshots: [snapshot] });
  }

  public async flush(): Promise<void> {
    const metrics = this.metricBuffer.splice(0, 250);
    const logs = this.logBuffer.splice(0, 250);
    const spans = this.spanBuffer.splice(0, 250);

    await Promise.all([
      metrics.length > 0 ? this.postBatch('/api/v1/ingest/metrics', { metrics }) : Promise.resolve(),
      logs.length > 0 ? this.postBatch('/api/v1/ingest/logs', { logs }) : Promise.resolve(),
      spans.length > 0 ? this.postBatch('/api/v1/ingest/traces', { spans }) : Promise.resolve(),
    ]);
  }

  public async shutdown(): Promise<void> {
    if (this.flushTimer) clearInterval(this.flushTimer);
    await this.flush();
  }

  private async postBatch(path: string, body: unknown): Promise<void> {
    try {
      await fetch(`${this.endpoint}${path}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-ingestion-key': this.ingestionKey,
        },
        body: JSON.stringify(body),
      });
    } catch {
      // Non-blocking telemetry drop if collector is restarting
    }
  }
}
