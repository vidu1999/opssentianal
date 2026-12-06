'use client';

import React, { Suspense, useEffect, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { AlertCircle, Clock, ScrollText } from 'lucide-react';
import { AppShell } from '@/components/layout/app-shell';
import { useAuth } from '@/components/providers';
import { apiFetch } from '@/lib/api';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorState,
  Input,
  LoadingState,
  Select,
  healthVariant,
  severityVariant,
} from '@/components/ui/primitives';

function TracesContent() {
  const { session } = useAuth();
  const searchParams = useSearchParams();
  const [serviceName, setServiceName] = useState('ALL');
  const [statusCode, setStatusCode] = useState('ALL');
  const [minDurationMs, setMinDurationMs] = useState('');
  const [selectedTraceId, setSelectedTraceId] = useState<string | null>(null);

  useEffect(() => {
    const qSvc = searchParams?.get('serviceName');
    const qTrace = searchParams?.get('traceId');
    if (qSvc) setServiceName(qSvc);
    if (qTrace) setSelectedTraceId(qTrace);
  }, [searchParams]);

  const listQuery = useQuery({
    queryKey: ['traces-search', session?.activeOrganisation?.id, serviceName, statusCode, minDurationMs],
    queryFn: () => {
      const qs = new URLSearchParams({ rangeMinutes: '180' });
      if (serviceName !== 'ALL') qs.set('serviceName', serviceName);
      if (statusCode !== 'ALL') qs.set('statusCode', statusCode);
      if (minDurationMs) qs.set('minDurationMs', minDurationMs);
      return apiFetch<{ items: any[] }>(`/api/v1/traces/search?${qs.toString()}`);
    },
    enabled: Boolean(session),
    refetchInterval: 8000,
  });

  const traces = listQuery.data?.items || [];
  const activeTraceId = selectedTraceId || traces[0]?.traceId || null;

  const detailQuery = useQuery({
    queryKey: ['trace-detail', session?.activeOrganisation?.id, activeTraceId],
    queryFn: () => apiFetch(`/api/v1/traces/${activeTraceId}`),
    enabled: Boolean(session && activeTraceId),
  });

  const detail = detailQuery.data;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-50">Distributed Tracing Explorer</h1>
        <p className="mt-0.5 text-xs text-slate-400">
          OpenTelemetry W3C traceparent waterfall inspection, slow/error span isolation, and Trace-to-Log correlation.
        </p>
      </div>

      {/* Search Bar */}
      <Card className="p-4">
        <div className="grid gap-3 md:grid-cols-4">
          <Select value={serviceName} onChange={(e) => setServiceName(e.target.value)}>
            <option value="ALL">All Services</option>
            <option value="demo-store">demo-store</option>
            <option value="demo-payment">demo-payment</option>
            <option value="demo-delivery">demo-delivery</option>
          </Select>
          <Select value={statusCode} onChange={(e) => setStatusCode(e.target.value)}>
            <option value="ALL">All Statuses</option>
            <option value="ERROR">Errors Only (5xx / ERROR)</option>
            <option value="OK">Healthy Only (OK)</option>
          </Select>
          <Input
            type="number"
            placeholder="Min Duration (ms), e.g. 400"
            value={minDurationMs}
            onChange={(e) => setMinDurationMs(e.target.value)}
          />
          <Input
            placeholder="Jump to exact Trace ID..."
            value={selectedTraceId || ''}
            onChange={(e) => setSelectedTraceId(e.target.value || null)}
          />
        </div>
      </Card>

      {listQuery.isLoading && <LoadingState />}
      {listQuery.isError && (
        <ErrorState
          message={(listQuery.error as Error)?.message}
          onRetry={() => void listQuery.refetch()}
        />
      )}

      {listQuery.data && traces.length === 0 && (
        <EmptyState
          title="No distributed traces found"
          description="Clear your filters or inject a scenario via the Chaos Lab bar."
        />
      )}

      {traces.length > 0 && (
        <div className="grid gap-6 lg:grid-cols-12">
          {/* Trace List */}
          <Card className="max-h-[700px] overflow-y-auto divide-y divide-slate-800/80 lg:col-span-4">
            {traces.map((tr: any) => {
              const active = tr.traceId === activeTraceId;
              return (
                <button
                  key={tr.traceId}
                  onClick={() => setSelectedTraceId(tr.traceId)}
                  className={`w-full p-3.5 text-left text-xs transition-colors ${
                    active ? 'bg-sky-500/10 border-l-2 border-l-sky-400' : 'hover:bg-slate-800/30'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-slate-100">{tr.rootOperation}</span>
                    <Badge variant={healthVariant(tr.statusCode)}>{tr.durationMs} ms</Badge>
                  </div>
                  <div className="mt-1 flex items-center justify-between font-mono text-[11px] text-slate-400">
                    <span>{tr.traceId.slice(0, 14)}...</span>
                    <span>{tr.spanCount} spans</span>
                  </div>
                  <div className="mt-2 flex flex-wrap gap-1">
                    {tr.services.map((s: string) => (
                      <Badge key={s} className="text-[10px]">
                        {s}
                      </Badge>
                    ))}
                  </div>
                </button>
              );
            })}
          </Card>

          {/* Waterfall Inspector */}
          <div className="space-y-4 lg:col-span-8">
            {detailQuery.isLoading && <LoadingState label="Reconstructing trace waterfall..." />}
            {detail && (
              <>
                <Card className="p-5">
                  <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 pb-4">
                    <div>
                      <div className="font-mono text-xs text-sky-400">
                        Trace ID: {detail.traceId}
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-3 text-xs text-slate-300">
                        <span>Total Duration: {detail.totalDurationMs} ms</span>
                        <span>Spans: {detail.spanCount}</span>
                        {detail.errorSpanCount > 0 && (
                          <Badge variant="critical">
                            <AlertCircle className="h-3 w-3" /> {detail.errorSpanCount} Error Spans
                          </Badge>
                        )}
                        {detail.slowSpanCount > 0 && (
                          <Badge variant="warning">
                            <Clock className="h-3 w-3" /> {detail.slowSpanCount} Slow Spans
                          </Badge>
                        )}
                      </div>
                    </div>
                    <Link href={`/logs?traceId=${detail.traceId}`}>
                      <Button size="sm" variant="outline">
                        <ScrollText className="h-3.5 w-3.5" /> Open in Log Explorer
                      </Button>
                    </Link>
                  </div>

                  {/* Waterfall Rows */}
                  <div className="mt-4 space-y-2.5">
                    {detail.spans.map((sp: any) => (
                      <div
                        key={sp.id}
                        className="rounded-lg border border-slate-800/80 bg-[#070B14] p-3 text-xs"
                      >
                        <div className="mb-1.5 flex items-center justify-between gap-2">
                          <div
                            className="flex items-center gap-2 truncate"
                            style={{ paddingLeft: `${sp.depth * 18}px` }}
                          >
                            <Badge variant={sp.isError ? 'critical' : 'info'}>
                              {sp.serviceName}
                            </Badge>
                            <span className="font-mono font-medium text-slate-100">
                              {sp.operationName}
                            </span>
                            {sp.peerService && (
                              <span className="font-mono text-[11px] text-slate-400">
                                → {sp.peerService}
                              </span>
                            )}
                          </div>
                          <span className="shrink-0 font-mono text-slate-300 tabular-nums">
                            {sp.durationMs} ms
                          </span>
                        </div>

                        {/* Proportional Timeline Bar */}
                        <div className="relative h-2.5 w-full rounded bg-slate-900">
                          <div
                            className={`absolute top-0 h-2.5 rounded ${
                              sp.isError
                                ? 'bg-rose-500'
                                : sp.isSlow
                                  ? 'bg-amber-400'
                                  : 'bg-sky-400'
                            }`}
                            style={{
                              left: `${sp.offsetPercent}%`,
                              width: `${sp.widthPercent}%`,
                            }}
                          />
                        </div>

                        {sp.statusMessage && (
                          <div className="mt-1.5 font-mono text-[11px] text-rose-300">
                            Status: {sp.statusMessage}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                </Card>

                {/* Correlated Logs for this Trace */}
                <Card className="p-5">
                  <h3 className="text-sm font-semibold text-slate-100">
                    Correlated Logs for Trace ({detail.correlatedLogs.length})
                  </h3>
                  {detail.correlatedLogs.length === 0 ? (
                    <p className="mt-2 text-xs text-slate-500">
                      No structured logs tagged with this traceId.
                    </p>
                  ) : (
                    <div className="mt-3 space-y-2">
                      {detail.correlatedLogs.map((lg: any) => (
                        <div
                          key={lg.id}
                          className="rounded-lg border border-slate-800 bg-[#070B14] p-2.5 font-mono text-xs"
                        >
                          <div className="flex items-center gap-2">
                            <Badge variant={severityVariant(lg.severity)}>{lg.severity}</Badge>
                            <span className="text-sky-400">{lg.serviceName}</span>
                            <span className="text-slate-500">
                              {new Date(lg.recordedAt).toLocaleTimeString()}
                            </span>
                          </div>
                          <div className="mt-1 text-slate-200">{lg.message}</div>
                        </div>
                      ))}
                    </div>
                  )}
                </Card>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

export default function TracesExplorerPage() {
  return (
    <AppShell>
      <Suspense fallback={<LoadingState />}>
        <TracesContent />
      </Suspense>
    </AppShell>
  );
}
