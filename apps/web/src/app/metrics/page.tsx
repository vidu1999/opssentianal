'use client';

import React, { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { AppShell } from '@/components/layout/app-shell';
import { useAuth } from '@/components/providers';
import { apiFetch } from '@/lib/api';
import {
  Badge,
  Card,
  EmptyState,
  ErrorState,
  KpiCard,
  LoadingState,
  Select,
} from '@/components/ui/primitives';

export default function MetricsExplorerPage() {
  const { session } = useAuth();
  const [metricName, setMetricName] = useState('http_latency_p95_ms');
  const [serviceName, setServiceName] = useState('');
  const [rangeMinutes, setRangeMinutes] = useState(60);

  const catalogQuery = useQuery({
    queryKey: ['metrics-catalog', session?.activeOrganisation?.id],
    queryFn: () => apiFetch<{ items: any[] }>('/api/v1/metrics/catalog'),
    enabled: Boolean(session),
  });

  const seriesQuery = useQuery({
    queryKey: [
      'metrics-query',
      session?.activeOrganisation?.id,
      metricName,
      serviceName,
      rangeMinutes,
    ],
    queryFn: () => {
      const qs = new URLSearchParams({
        metricName,
        rangeMinutes: String(rangeMinutes),
      });
      if (serviceName) qs.set('serviceName', serviceName);
      return apiFetch(`/api/v1/metrics/query?${qs.toString()}`);
    },
    enabled: Boolean(session),
    refetchInterval: 8000,
  });

  const catalog = catalogQuery.data?.items || [];
  const allServices = Array.from(
    new Set(catalog.flatMap((c: any) => c.services || [])),
  );
  const res = seriesQuery.data;

  return (
    <AppShell>
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold text-slate-50">Metrics Explorer</h1>
            <p className="mt-0.5 text-xs text-slate-400">
              Time-series querying, latency percentiles, error-rate telemetry, and Prometheus scrape federation.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Select value={metricName} onChange={(e) => setMetricName(e.target.value)}>
              {catalog.length === 0 ? (
                <option value="http_latency_p95_ms">http_latency_p95_ms</option>
              ) : (
                catalog.map((m: any) => (
                  <option key={m.name} value={m.name}>
                    {m.name} ({m.unit})
                  </option>
                ))
              )}
            </Select>
            <Select value={serviceName} onChange={(e) => setServiceName(e.target.value)}>
              <option value="">All Services</option>
              {allServices.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </Select>
            <Select
              value={String(rangeMinutes)}
              onChange={(e) => setRangeMinutes(Number(e.target.value))}
            >
              <option value="15">Last 15m</option>
              <option value="60">Last 1h</option>
              <option value="360">Last 6h</option>
              <option value="1440">Last 24h</option>
            </Select>
          </div>
        </div>

        {seriesQuery.isLoading && <LoadingState />}
        {seriesQuery.isError && (
          <ErrorState
            message={(seriesQuery.error as Error)?.message}
            onRetry={() => void seriesQuery.refetch()}
          />
        )}

        {res && (
          <>
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
              <KpiCard label="Latest Value" value={`${res.summary.latest} ${res.unit}`} />
              <KpiCard label="Average" value={`${res.summary.avg} ${res.unit}`} />
              <KpiCard label="P50 Median" value={`${res.summary.p50} ${res.unit}`} />
              <KpiCard label="P95 Tail" value={`${res.summary.p95} ${res.unit}`} tone="info" />
              <KpiCard label="P99 Peak" value={`${res.summary.p99} ${res.unit}`} tone="warning" />
            </div>

            <Card className="p-5">
              <div className="mb-4 flex items-center justify-between">
                <div>
                  <h2 className="font-mono text-sm font-semibold text-slate-100">{metricName}</h2>
                  <p className="text-xs text-slate-400">
                    {res.summary.count} time-series data points in window ({rangeMinutes}m)
                  </p>
                </div>
                <Badge variant="info">Prometheus / OTLP Compatible</Badge>
              </div>

              {res.series.length === 0 ? (
                <EmptyState
                  title="No samples in time window"
                  description="Expand the time range or select another metric from the catalog."
                />
              ) : (
                <div className="h-72">
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart data={res.series}>
                      <CartesianGrid stroke="#1E293B" strokeDasharray="3 3" />
                      <XAxis
                        dataKey="timestamp"
                        tickFormatter={(v) =>
                          new Date(v).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
                        }
                        stroke="#64748B"
                        fontSize={11}
                      />
                      <YAxis stroke="#64748B" fontSize={11} />
                      <Tooltip
                        contentStyle={{
                          backgroundColor: '#0D1321',
                          borderColor: '#1E293B',
                          fontSize: '12px',
                        }}
                      />
                      <Line
                        type="monotone"
                        dataKey="value"
                        name={metricName}
                        stroke="#38BDF8"
                        strokeWidth={2}
                        dot={false}
                      />
                    </LineChart>
                  </ResponsiveContainer>
                </div>
              )}
            </Card>

            {/* Metric Metadata Catalog */}
            <Card className="p-5">
              <h3 className="mb-3 text-sm font-semibold text-slate-100">
                Discovered Metric Metadata Catalog
              </h3>
              <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
                {catalog.map((item: any) => (
                  <button
                    key={item.name}
                    onClick={() => setMetricName(item.name)}
                    className={`rounded-lg border p-3 text-left text-xs transition-colors ${
                      metricName === item.name
                        ? 'border-sky-500 bg-sky-500/10'
                        : 'border-slate-800 bg-[#070B14] hover:border-slate-700'
                    }`}
                  >
                    <div className="font-mono font-semibold text-slate-100">{item.name}</div>
                    <div className="mt-1 flex items-center justify-between text-[11px] text-slate-400">
                      <span>
                        Type: {item.metricType} · Unit: {item.unit}
                      </span>
                      <span>{item.services.length} svc</span>
                    </div>
                  </button>
                ))}
              </div>
            </Card>
          </>
        )}
      </div>
    </AppShell>
  );
}
