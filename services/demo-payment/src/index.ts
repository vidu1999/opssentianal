import * as http from 'node:http';
import {
  OpsSentinelSDK,
  generateSpanId,
  generateTraceId,
  parseTraceparent,
} from '@opssentinel/config';
import type { ChaosScenarioId } from '@opssentinel/shared-types';

export interface DemoServiceHandle {
  port: number;
  setScenario: (scenario: ChaosScenarioId) => void;
  close: () => Promise<void>;
}

export async function startDemoPaymentServer(opts: {
  port?: number;
  bindHost?: string;
  apiEndpoint: string;
  ingestionKey: string;
}): Promise<DemoServiceHandle> {
  const port = opts.port || 4102;
  const host = opts.bindHost || '127.0.0.1';
  let scenario: ChaosScenarioId = 'normal';

  const sdk = new OpsSentinelSDK({
    apiEndpoint: opts.apiEndpoint,
    ingestionKey: opts.ingestionKey,
    serviceName: 'demo-payment',
    environment: 'production',
    flushIntervalMs: 3000,
  });

  const server = http.createServer(async (req, res) => {
    const startMs = Date.now();
    const startTime = new Date(startMs).toISOString();
    const parent = parseTraceparent(req.headers['traceparent'] as string | undefined);
    const traceId = parent?.traceId || generateTraceId();
    const spanId = generateSpanId();

    if (req.url === '/health') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ status: 'ok', service: 'demo-payment', scenario, synthetic: true }));
      return;
    }

    if (req.method === 'POST' && req.url === '/api/payments/authorize') {
      let simulatedDelay = 25 + Math.random() * 25;
      let statusCode = 200;
      let errorMsg: string | null = null;
      let dbPoolPct = 24 + Math.random() * 6;

      if (scenario === 'latency_spike' || scenario === 'dependency_failure') {
        simulatedDelay = 950 + Math.random() * 250;
      }
      if (scenario === 'db_connection_exhaustion') {
        simulatedDelay = 850 + Math.random() * 200;
        statusCode = 500;
        dbPoolPct = 100.0;
        errorMsg = 'FATAL: remaining connection slots are reserved for superuser connections';
      } else if (scenario === 'http_500_storm' || scenario === 'dependency_failure') {
        statusCode = 500;
        errorMsg = 'NullReferencePaymentGatewayError in release v2.4.1-canary';
      }

      await new Promise((r) => setTimeout(r, Math.min(simulatedDelay, 350)));
      const durationMs = simulatedDelay;

      // Record DB child span
      const dbSpanId = generateSpanId();
      sdk.recordSpan({
        traceId,
        spanId: dbSpanId,
        parentSpanId: spanId,
        operationName: 'INSERT INTO payment_authorizations',
        kind: 'CLIENT',
        peerService: 'payments-postgres',
        peerType: 'DATABASE',
        statusCode: statusCode >= 500 ? 'ERROR' : 'OK',
        httpStatusCode: null,
        statusMessage: errorMsg,
        startTime,
        durationMs: Math.max(8, durationMs - 10),
        attributes: { 'db.system': 'postgresql', synthetic: true },
      });

      // Record HTTP server span
      sdk.recordSpan({
        traceId,
        spanId,
        parentSpanId: parent?.parentSpanId || null,
        operationName: 'POST /api/payments/authorize',
        kind: 'SERVER',
        peerService: 'payments-postgres',
        peerType: 'DATABASE',
        statusCode: statusCode >= 500 ? 'ERROR' : 'OK',
        httpStatusCode: statusCode,
        statusMessage: errorMsg,
        startTime,
        durationMs,
      });

      sdk.recordMetric('http_latency_p95_ms', durationMs, 'ms', 'histogram');
      sdk.recordMetric('db_pool_utilization_percent', dbPoolPct, 'percent', 'gauge');
      sdk.recordMetric(
        'http_error_rate_percent',
        statusCode >= 500 ? 45.0 : 0.2,
        'percent',
        'gauge',
      );

      if (statusCode >= 500 && errorMsg) {
        sdk.log('ERROR', `[SYNTHETIC] ${errorMsg}`, {
          traceId,
          spanId,
          exceptionType:
            scenario === 'db_connection_exhaustion'
              ? 'PostgresPoolExhaustedError'
              : 'NullReferencePaymentGatewayError',
        });
      }

      res.writeHead(statusCode, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          authorized: statusCode === 200,
          traceId,
          error: errorMsg,
          synthetic: true,
        }),
      );
      return;
    }

    res.writeHead(404);
    res.end();
  });

  await new Promise<void>((resolve) => server.listen(port, host, () => resolve()));

  const infraTimer = setInterval(() => {
    void sdk.reportInfrastructure({
      cpuPercent: scenario === 'db_connection_exhaustion' ? 76.5 : 22 + Math.random() * 5,
      memoryPercent: 39 + Math.random() * 4,
      containerStatus: scenario === 'normal' ? 'running' : 'degraded',
      processHealthy: true,
    });
  }, 15000);
  infraTimer.unref();

  return {
    port,
    setScenario: (next) => {
      scenario = next;
    },
    close: async () => {
      clearInterval(infraTimer);
      await sdk.shutdown();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}
