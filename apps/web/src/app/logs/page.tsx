'use client';

import React, { Suspense, useEffect, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { GitFork, Layers, ShieldAlert } from 'lucide-react';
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
  severityVariant,
} from '@/components/ui/primitives';

function LogsContent() {
  const { session } = useAuth();
  const searchParams = useSearchParams();
  const [tab, setTab] = useState<'stream' | 'groups'>('stream');
  const [severity, setSeverity] = useState('ALL');
  const [serviceName, setServiceName] = useState('ALL');
  const [traceId, setTraceId] = useState('');
  const [search, setSearch] = useState('');
  const [rangeMinutes, setRangeMinutes] = useState(180);
  const [expandedId, setExpandedId] = useState<string | null>(null);

  useEffect(() => {
    const qSvc = searchParams?.get('serviceName');
    const qTrace = searchParams?.get('traceId');
    if (qSvc) setServiceName(qSvc);
    if (qTrace) setTraceId(qTrace);
  }, [searchParams]);

  const logsQuery = useQuery({
    queryKey: [
      'logs-search',
      session?.activeOrganisation?.id,
      severity,
      serviceName,
      traceId,
      search,
      rangeMinutes,
    ],
    queryFn: () => {
      const qs = new URLSearchParams({
        severity,
        serviceName,
        rangeMinutes: String(rangeMinutes),
      });
      if (traceId) qs.set('traceId', traceId);
      if (search) qs.set('search', search);
      return apiFetch<{ items: any[] }>(`/api/v1/logs/search?${qs.toString()}`);
    },
    enabled: Boolean(session),
    refetchInterval: 8000,
  });

  const groupsQuery = useQuery({
    queryKey: ['logs-error-groups', session?.activeOrganisation?.id, rangeMinutes],
    queryFn: () => apiFetch<{ items: any[] }>(`/api/v1/logs/error-groups?rangeMinutes=${rangeMinutes}`),
    enabled: Boolean(session && tab === 'groups'),
  });

  const items = logsQuery.data?.items || [];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-50">Central Log Explorer</h1>
          <p className="mt-0.5 text-xs text-slate-400">
            Structured log search, exception signature grouping, untrusted payload scanning, and Log-to-Trace navigation.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button
            size="sm"
            variant={tab === 'stream' ? 'primary' : 'outline'}
            onClick={() => setTab('stream')}
          >
            Structured Stream
          </Button>
          <Button
            size="sm"
            variant={tab === 'groups' ? 'primary' : 'outline'}
            onClick={() => setTab('groups')}
          >
            <Layers className="h-3.5 w-3.5" /> Error Grouping
          </Button>
        </div>
      </div>

      {/* Filter Bar */}
      <Card className="p-4">
        <div className="grid gap-3 md:grid-cols-5">
          <Input
            placeholder="Search message or exception..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="md:col-span-2"
          />
          <Select value={severity} onChange={(e) => setSeverity(e.target.value)}>
            <option value="ALL">All Severities</option>
            <option value="FATAL">FATAL</option>
            <option value="ERROR">ERROR</option>
            <option value="WARN">WARN</option>
            <option value="INFO">INFO</option>
            <option value="DEBUG">DEBUG</option>
          </Select>
          <Select value={serviceName} onChange={(e) => setServiceName(e.target.value)}>
            <option value="ALL">All Services</option>
            <option value="demo-store">demo-store</option>
            <option value="demo-payment">demo-payment</option>
            <option value="demo-delivery">demo-delivery</option>
          </Select>
          <Select
            value={String(rangeMinutes)}
            onChange={(e) => setRangeMinutes(Number(e.target.value))}
          >
            <option value="30">Last 30m</option>
            <option value="180">Last 3h</option>
            <option value="720">Last 12h</option>
            <option value="2880">Last 48h</option>
          </Select>
        </div>
        {traceId && (
          <div className="mt-3 flex items-center justify-between rounded-lg border border-sky-500/30 bg-sky-500/10 px-3 py-1.5 text-xs">
            <span className="font-mono text-sky-300">Filtered by Trace ID: {traceId}</span>
            <button onClick={() => setTraceId('')} className="text-sky-400 hover:underline">
              Clear filter
            </button>
          </div>
        )}
      </Card>

      {tab === 'stream' && (
        <>
          {logsQuery.isLoading && <LoadingState />}
          {logsQuery.isError && (
            <ErrorState
              message={(logsQuery.error as Error)?.message}
              onRetry={() => void logsQuery.refetch()}
            />
          )}
          {logsQuery.data && items.length === 0 && (
            <EmptyState
              title="No log entries matched"
              description="Broaden your filters or trigger synthetic traffic from the Chaos Lab header."
            />
          )}
          {items.length > 0 && (
            <Card className="divide-y divide-slate-800/80 overflow-hidden">
              {items.map((log: any) => {
                const isExpanded = expandedId === log.id;
                return (
                  <div key={log.id} className="p-3.5 text-xs hover:bg-slate-800/25">
                    <div
                      className="flex cursor-pointer flex-wrap items-center justify-between gap-2"
                      onClick={() => setExpandedId(isExpanded ? null : log.id)}
                    >
                      <div className="flex min-w-0 flex-1 items-center gap-2.5">
                        <span className="shrink-0 font-mono text-[11px] text-slate-500">
                          {new Date(log.recordedAt).toLocaleTimeString()}
                        </span>
                        <Badge variant={severityVariant(log.severity)}>{log.severity}</Badge>
                        <span className="shrink-0 rounded bg-slate-800 px-2 py-0.5 font-mono text-[11px] text-sky-300">
                          {log.serviceName}
                        </span>
                        {log.promptInjectionFlagged && (
                          <Badge variant="critical">
                            <ShieldAlert className="h-3 w-3" /> Untrusted Directive Flagged
                          </Badge>
                        )}
                        <span className="truncate font-mono text-slate-200">{log.message}</span>
                      </div>

                      {log.traceId && (
                        <Link
                          href={`/traces?traceId=${log.traceId}`}
                          onClick={(e) => e.stopPropagation()}
                          className="inline-flex shrink-0 items-center gap-1 rounded border border-sky-500/30 bg-sky-500/10 px-2 py-0.5 font-mono text-[11px] text-sky-300 hover:bg-sky-500/20"
                        >
                          <GitFork className="h-3 w-3" /> Trace {log.traceId.slice(0, 8)}
                        </Link>
                      )}
                    </div>

                    {isExpanded && (
                      <div className="mt-3 space-y-2 rounded-lg border border-slate-800 bg-[#070B14] p-3 font-mono text-[11px] text-slate-300">
                        <div>
                          <span className="text-slate-500">Full Message: </span>
                          {log.message}
                        </div>
                        {log.exceptionType && (
                          <div>
                            <span className="text-slate-500">Exception: </span>
                            <span className="text-rose-300">{log.exceptionType}</span>
                          </div>
                        )}
                        {log.traceId && (
                          <div>
                            <span className="text-slate-500">Trace / Span: </span>
                            {log.traceId} / {log.spanId || 'root'}
                          </div>
                        )}
                        {log.stackTrace && (
                          <pre className="overflow-x-auto text-rose-300/90">{log.stackTrace}</pre>
                        )}
                        <pre className="overflow-x-auto text-slate-400">
                          {JSON.stringify(log.attributes, null, 2)}
                        </pre>
                      </div>
                    )}
                  </div>
                );
              })}
            </Card>
          )}
        </>
      )}

      {tab === 'groups' && (
        <div className="space-y-3">
          {groupsQuery.isLoading && <LoadingState />}
          {(groupsQuery.data?.items || []).length === 0 && !groupsQuery.isLoading && (
            <EmptyState
              title="No recurring error/warn groups"
              description="No WARN, ERROR, or FATAL signatures observed in this time window."
            />
          )}
          {(groupsQuery.data?.items || []).map((grp: any) => (
            <Card key={grp.signature} className="p-4 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Badge variant={severityVariant(grp.severity)}>{grp.severity}</Badge>
                  <span className="font-mono font-semibold text-sky-400">{grp.serviceName}</span>
                  {grp.exceptionType && <Badge>{grp.exceptionType}</Badge>}
                </div>
                <div className="flex items-center gap-3">
                  <span className="font-mono text-sm font-bold text-slate-100">
                    {grp.occurrences} occurrences
                  </span>
                  {grp.sampleTraceId && (
                    <Link href={`/traces?traceId=${grp.sampleTraceId}`}>
                      <Button size="sm" variant="outline">
                        Inspect Sample Trace
                      </Button>
                    </Link>
                  )}
                </div>
              </div>
              <div className="mt-2 font-mono text-slate-200">{grp.sampleMessage}</div>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}

export default function LogsExplorerPage() {
  return (
    <AppShell>
      <Suspense fallback={<LoadingState />}>
        <LogsContent />
      </Suspense>
    </AppShell>
  );
}
