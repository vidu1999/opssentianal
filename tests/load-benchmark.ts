/**
 * OpsSentinel Telemetry Ingestion & Query Latency Benchmark
 * Validates bounded 16 GB local performance under concurrent batch ingestion & dashboard reads.
 */

import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';

const API_BASE = process.env.BENCH_API_URL || 'http://127.0.0.1:4000';
const DEMO_KEY = 'ops_live_demostore_synthetic_local_only_0000000001';

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length));
  return Number(sorted[idx].toFixed(2));
}

async function runBenchmark() {
  console.log('=== OpsSentinel Telemetry Load & Query Latency Benchmark ===');

  const loginRes = await fetch(`${API_BASE}/api/v1/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      email: 'admin@opssentinel.local',
      password: 'OpsSentinel#2026',
    }),
  });
  assert.equal(loginRes.status, 200);
  const { accessToken, activeOrganisationId } = (await loginRes.json()) as any;
  const authHeaders = {
    Authorization: `Bearer ${accessToken}`,
    'X-Organisation-Id': activeOrganisationId,
  };

  // 1. Concurrent Metric & Span Batch Ingestion (20 batches x 25 points = 500 metrics)
  const ingestLatencies: number[] = [];
  const totalBatches = 20;
  const pointsPerBatch = 25;

  const tStartIngest = performance.now();
  await Promise.all(
    Array.from({ length: totalBatches }, async (_, bIdx) => {
      const b0 = performance.now();
      const resp = await fetch(`${API_BASE}/api/v1/ingest/metrics`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Ingestion-Key': DEMO_KEY,
        },
        body: JSON.stringify({
          metrics: Array.from({ length: pointsPerBatch }, (__, mIdx) => ({
            name: 'benchmark_request_latency_ms',
            value: 20 + ((bIdx * 7 + mIdx) % 45),
            unit: 'ms',
            metricType: 'gauge',
            labels: { worker: String(bIdx % 4), synthetic_bench: 'true' },
          })),
        }),
      });
      assert.equal(resp.status, 202);
      ingestLatencies.push(performance.now() - b0);
    }),
  );
  const ingestTotalMs = performance.now() - tStartIngest;
  ingestLatencies.sort((a, b) => a - b);

  const throughputPtsPerSec = Math.round(
    ((totalBatches * pointsPerBatch) / ingestTotalMs) * 1000,
  );
  console.log(
    `[BENCH] Ingested ${totalBatches * pointsPerBatch} metrics in ${ingestTotalMs.toFixed(1)} ms (${throughputPtsPerSec} samples/sec) | P50=${percentile(ingestLatencies, 50)}ms P95=${percentile(ingestLatencies, 95)}ms`,
  );

  // 2. Concurrent Read Query Latency across Dashboard, Trace Search & Dependency Map
  const readLatencies: number[] = [];
  const endpoints = [
    '/api/v1/dashboard/overview?rangeMinutes=60',
    '/api/v1/metrics/query?metricName=http_latency_p95_ms&rangeMinutes=60',
    '/api/v1/logs/search?rangeMinutes=60&limit=50',
    '/api/v1/traces/search?rangeMinutes=60&limit=30',
    '/api/v1/dependencies/map?rangeMinutes=60',
    '/api/v1/analytics/operational?rangeHours=24',
  ];

  for (let round = 0; round < 3; round++) {
    await Promise.all(
      endpoints.map(async (ep) => {
        const r0 = performance.now();
        const res = await fetch(`${API_BASE}${ep}`, { headers: authHeaders });
        assert.equal(res.status, 200);
        await res.json();
        readLatencies.push(performance.now() - r0);
      }),
    );
  }
  readLatencies.sort((a, b) => a - b);
  console.log(
    `[BENCH] 18 Analytical Queries | P50=${percentile(readLatencies, 50)}ms P95=${percentile(readLatencies, 95)}ms P99=${percentile(readLatencies, 99)}ms`,
  );

  assert.ok(percentile(readLatencies, 95) < 1500, 'P95 read latency should remain well under 1.5s');
  console.log('=== BENCHMARK PASSED ===');
}

runBenchmark().catch((err) => {
  console.error('[BENCHMARK FAILURE]', err);
  process.exit(1);
});
