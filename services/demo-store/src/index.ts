import * as http from 'node:http';
import {
  OpsSentinelSDK,
  formatTraceparent,
  generateSpanId,
  generateTraceId,
} from '@opssentinel/config';
import type { ChaosScenarioId } from '@opssentinel/shared-types';
import type { DemoServiceHandle } from '../../demo-payment/src/index';

export async function startDemoStoreServer(opts: {
  port?: number;
  bindHost?: string;
  apiEndpoint: string;
  ingestionKey: string;
  paymentUrl: string;
  deliveryUrl: string;
  onScenarioBroadcast?: (scenario: ChaosScenarioId) => void;
}): Promise<DemoServiceHandle> {
  const port = opts.port || 4101;
  const host = opts.bindHost || '127.0.0.1';
  let scenario: ChaosScenarioId = 'normal';

  const sdk = new OpsSentinelSDK({
    apiEndpoint: opts.apiEndpoint,
    ingestionKey: opts.ingestionKey,
    serviceName: 'demo-store',
    environment: 'production',
    flushIntervalMs: 3000,
  });

  const server = http.createServer(async (req, res) => {
    if (req.url === '/health') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ status: 'ok', service: 'demo-store', scenario, synthetic: true }));
      return;
    }

    if (req.method === 'POST' && req.url === '/internal/chaos') {
      let raw = '';
      req.on('data', (chunk) => (raw += chunk));
      req.on('end', () => {
        try {
          const parsed = JSON.parse(raw || '{}');
          if (parsed.scenarioId) {
            scenario = parsed.scenarioId as ChaosScenarioId;
            opts.onScenarioBroadcast?.(scenario);
          }
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: true, activeScenario: scenario }));
        } catch {
          res.writeHead(400);
          res.end();
        }
      });
      return;
    }

    if (req.method === 'POST' && req.url === '/api/checkout') {
      const startMs = Date.now();
      const startTime = new Date(startMs).toISOString();
      const traceId = generateTraceId();
      const rootSpanId = generateSpanId();
      const traceparent = formatTraceparent(traceId, rootSpanId);

      let statusCode = 200;
      let errMessage: string | null = null;

      try {
        const payStart = Date.now();
        const payResp = await fetch(`${opts.paymentUrl}/api/payments/authorize`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', traceparent },
          body: JSON.stringify({ orderId: `ord-${Date.now()}`, synthetic: true }),
          signal: AbortSignal.timeout(4000),
        });
        const payDur = Date.now() - payStart;
        sdk.recordSpan({
          traceId,
          spanId: generateSpanId(),
          parentSpanId: rootSpanId,
          operationName: 'HTTP POST demo-payment/authorize',
          kind: 'CLIENT',
          peerService: 'demo-payment',
          peerType: 'SERVICE',
          statusCode: payResp.ok ? 'OK' : 'ERROR',
          httpStatusCode: payResp.status,
          startTime: new Date(payStart).toISOString(),
          durationMs: payDur,
        });

        if (!payResp.ok) {
          statusCode = 502;
          errMessage = `Upstream demo-payment returned HTTP ${payResp.status}`;
        }

        const delStart = Date.now();
        const delResp = await fetch(`${opts.deliveryUrl}/api/shipments/schedule`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', traceparent },
          body: JSON.stringify({ orderId: `ord-${Date.now()}`, synthetic: true }),
          signal: AbortSignal.timeout(4000),
        });
        const delDur = Date.now() - delStart;
        sdk.recordSpan({
          traceId,
          spanId: generateSpanId(),
          parentSpanId: rootSpanId,
          operationName: 'HTTP POST demo-delivery/schedule',
          kind: 'CLIENT',
          peerService: 'demo-delivery',
          peerType: 'SERVICE',
          statusCode: delResp.ok ? 'OK' : 'ERROR',
          httpStatusCode: delResp.status,
          startTime: new Date(delStart).toISOString(),
          durationMs: delDur,
        });

        if (!delResp.ok) {
          statusCode = 503;
          errMessage = `Upstream demo-delivery returned HTTP ${delResp.status}`;
        }
      } catch (err: any) {
        statusCode = 504;
        errMessage = err?.message || 'Downstream RPC failed';
      }

      const totalMs = Math.max(12, Date.now() - startMs);
      sdk.recordSpan({
        traceId,
        spanId: rootSpanId,
        parentSpanId: null,
        operationName: 'POST /api/checkout',
        kind: 'SERVER',
        peerService: 'demo-payment',
        peerType: 'SERVICE',
        statusCode: statusCode >= 500 ? 'ERROR' : 'OK',
        httpStatusCode: statusCode,
        statusMessage: errMessage,
        startTime,
        durationMs: totalMs,
      });

      sdk.recordMetric('http_latency_p95_ms', totalMs, 'ms', 'histogram');
      sdk.recordMetric('http_requests_per_sec', 42 + Math.random() * 8, 'req/s', 'gauge');
      sdk.recordMetric(
        'http_error_rate_percent',
        statusCode >= 500 ? 32.0 : 0.15,
        'percent',
        'gauge',
      );

      if (statusCode >= 500 && errMessage) {
        sdk.log('ERROR', `[SYNTHETIC] Checkout failed: ${errMessage}`, {
          traceId,
          spanId: rootSpanId,
          exceptionType: 'UpstreamDependencyException',
        });
      } else {
        sdk.log('INFO', '[SYNTHETIC] Checkout order completed and dispatched', {
          traceId,
          spanId: rootSpanId,
        });
      }

      res.writeHead(statusCode, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: statusCode === 200, traceId, error: errMessage, synthetic: true }));
      return;
    }

    res.writeHead(404);
    res.end();
  });

  await new Promise<void>((resolve) => server.listen(port, host, () => resolve()));

  const infraTimer = setInterval(() => {
    void sdk.reportInfrastructure({
      cpuPercent: 21 + Math.random() * 6,
      memoryPercent: 37 + Math.random() * 4,
      containerStatus: 'running',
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
