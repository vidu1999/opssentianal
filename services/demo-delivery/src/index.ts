import * as http from 'node:http';
import {
  OpsSentinelSDK,
  generateSpanId,
  generateTraceId,
  parseTraceparent,
} from '@opssentinel/config';
import type { ChaosScenarioId } from '@opssentinel/shared-types';
import type { DemoServiceHandle } from '../../demo-payment/src/index';

export async function startDemoDeliveryServer(opts: {
  port?: number;
  bindHost?: string;
  apiEndpoint: string;
  ingestionKey: string;
}): Promise<DemoServiceHandle> {
  const port = opts.port || 4103;
  const host = opts.bindHost || '127.0.0.1';
  let scenario: ChaosScenarioId = 'normal';

  const sdk = new OpsSentinelSDK({
    apiEndpoint: opts.apiEndpoint,
    ingestionKey: opts.ingestionKey,
    serviceName: 'demo-delivery',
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
      const code = scenario === 'service_unavailability' ? 503 : 200;
      res.writeHead(code, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          status: code === 200 ? 'ok' : 'unavailable',
          service: 'demo-delivery',
          scenario,
          synthetic: true,
        }),
      );
      return;
    }

    if (req.method === 'POST' && req.url === '/api/shipments/schedule') {
      let simulatedDelay = 20 + Math.random() * 20;
      let statusCode = 200;
      let errorMsg: string | null = null;

      if (scenario === 'memory_pressure') {
        simulatedDelay = 680 + Math.random() * 140;
      } else if (scenario === 'service_unavailability' || scenario === 'dependency_failure') {
        simulatedDelay = 420;
        statusCode = 503;
        errorMsg = 'HTTP 503 Service Unavailable — Delivery worker readiness failed';
      }

      await new Promise((r) => setTimeout(r, Math.min(simulatedDelay, 250)));

      // Child span to Redis dispatch queue
      sdk.recordSpan({
        traceId,
        spanId: generateSpanId(),
        parentSpanId: spanId,
        operationName: 'XADD dispatch_stream',
        kind: 'CLIENT',
        peerService: 'dispatch-redis',
        peerType: 'CACHE',
        statusCode: statusCode >= 500 ? 'ERROR' : 'OK',
        httpStatusCode: null,
        statusMessage: errorMsg,
        startTime,
        durationMs: Math.max(4, simulatedDelay * 0.4),
      });

      sdk.recordSpan({
        traceId,
        spanId,
        parentSpanId: parent?.parentSpanId || null,
        operationName: 'POST /api/shipments/schedule',
        kind: 'SERVER',
        peerService: 'dispatch-redis',
        peerType: 'CACHE',
        statusCode: statusCode >= 500 ? 'ERROR' : 'OK',
        httpStatusCode: statusCode,
        statusMessage: errorMsg,
        startTime,
        durationMs: simulatedDelay,
      });

      sdk.recordMetric('http_latency_p95_ms', simulatedDelay, 'ms', 'histogram');
      sdk.recordMetric(
        'service_availability_percent',
        statusCode >= 500 ? 20.0 : 99.95,
        'percent',
        'gauge',
      );
      sdk.recordMetric(
        'container_memory_percent',
        scenario === 'memory_pressure' ? 94.2 : 36.5,
        'percent',
        'gauge',
      );

      if (scenario === 'memory_pressure') {
        sdk.log('WARN', '[SYNTHETIC] V8 Heap utilization at 94.2% — GC pause 460ms', {
          traceId,
          spanId,
          exceptionType: 'HeapMemoryPressureWarning',
        });
      } else if (errorMsg) {
        sdk.log('ERROR', `[SYNTHETIC] ${errorMsg}`, {
          traceId,
          spanId,
          exceptionType: 'ServiceUnavailableException',
        });
      }

      res.writeHead(statusCode, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          scheduled: statusCode === 200,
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
      cpuPercent: scenario === 'memory_pressure' ? 81.2 : 17 + Math.random() * 5,
      memoryPercent: scenario === 'memory_pressure' ? 94.2 : 35 + Math.random() * 4,
      containerStatus:
        scenario === 'service_unavailability'
          ? 'unhealthy'
          : scenario === 'memory_pressure'
            ? 'degraded'
            : 'running',
      processHealthy: scenario !== 'service_unavailability',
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
