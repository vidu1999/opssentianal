'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  Bot,
  CheckCircle2,
  Clock,
  Server,
  ShieldAlert,
} from 'lucide-react';
import { AppShell } from '@/components/layout/app-shell';
import { useAuth } from '@/components/providers';
import { apiFetch, formatDurationSeconds, formatRelativeTime } from '@/lib/api';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorState,
  KpiCard,
  LoadingState,
  Select,
  healthVariant,
  severityVariant,
} from '@/components/ui/primitives';

export default function DashboardPage() {
  const { session } = useAuth();
  const [rangeMinutes, setRangeMinutes] = useState(60);

  const overviewQuery = useQuery({
    queryKey: ['dashboard-overview', session?.activeOrganisation?.id, rangeMinutes],
    queryFn: () => apiFetch(`/api/v1/dashboard/overview?rangeMinutes=${rangeMinutes}`),
    enabled: Boolean(session),
    refetchInterval: 8000,
  });

  const data = overviewQuery.data;

  return (
    <AppShell>
      <div className="space-y-6">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-slate-50">
              Enterprise Reliability Overview
            </h1>
            <p className="mt-0.5 text-xs text-slate-400">
              Real-time OpenTelemetry health, anomaly alerts, active incidents, and AI root-cause status for{' '}
              <span className="font-semibold text-slate-200">
                {session?.activeOrganisation?.name}
              </span>
            </p>
          </div>
          <div className="flex items-center gap-2">
            <Select
              value={String(rangeMinutes)}
              onChange={(e) => setRangeMinutes(Number(e.target.value))}
            >
              <option value="15">Last 15 minutes</option>
              <option value="60">Last 1 hour</option>
              <option value="360">Last 6 hours</option>
              <option value="1440">Last 24 hours</option>
            </Select>
            <Link href="/incidents">
              <Button variant="secondary" size="sm">
                Incident Command <ArrowRight className="h-3.5 w-3.5" />
              </Button>
            </Link>
          </div>
        </div>

        {overviewQuery.isLoading && <LoadingState />}
        {overviewQuery.isError && (
          <ErrorState
            message={(overviewQuery.error as Error)?.message || 'Failed to load dashboard'}
            onRetry={() => void overviewQuery.refetch()}
          />
        )}

        {data && (
          <>
            {/* KPI Grid */}
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <KpiCard
                label="Service Availability"
                value={`${data.kpis.availabilityPercent}%`}
                subtext={`${data.kpis.healthyServices}/${data.kpis.monitoredServices} services healthy`}
                tone={data.kpis.availabilityPercent >= 99 ? 'healthy' : 'warning'}
                icon={<CheckCircle2 className="h-4 w-4 text-emerald-400" />}
              />
              <KpiCard
                label="HTTP Error Rate"
                value={`${data.kpis.errorRatePercent}%`}
                subtext={`Throughput: ${data.kpis.throughputRps} spans/s`}
                tone={data.kpis.errorRatePercent > 5 ? 'critical' : 'default'}
                icon={<Activity className="h-4 w-4 text-sky-400" />}
              />
              <KpiCard
                label="P95 Request Latency"
                value={`${data.kpis.p95LatencyMs} ms`}
                subtext={`Window: ${rangeMinutes}m observed traces`}
                tone={data.kpis.p95LatencyMs > 500 ? 'warning' : 'info'}
                icon={<Clock className="h-4 w-4 text-amber-400" />}
              />
              <KpiCard
                label="Active Incidents / Alerts"
                value={`${data.kpis.openIncidents} / ${data.kpis.firingAlerts}`}
                subtext={`Avg MTTA ${formatDurationSeconds(data.kpis.avgMttaSeconds)} · MTTR ${formatDurationSeconds(data.kpis.avgMttrSeconds)}`}
                tone={data.kpis.openIncidents > 0 ? 'critical' : 'healthy'}
                icon={<ShieldAlert className="h-4 w-4 text-rose-400" />}
              />
            </div>

            {/* Charts Row */}
            <div className="grid gap-6 lg:grid-cols-2">
              <Card className="p-5">
                <div className="mb-4 flex items-center justify-between">
                  <div>
                    <h2 className="text-sm font-semibold text-slate-100">
                      Observed Span Volume & Errors
                    </h2>
                    <p className="text-xs text-slate-400">
                      Live OpenTelemetry request spans vs HTTP/RPC errors
                    </p>
                  </div>
                  <Link href="/traces" className="text-xs text-sky-400 hover:underline">
                    Explore Traces →
                  </Link>
                </div>
                <div className="h-60">
                  <ResponsiveContainer width="100%" height="100%">
                    <AreaChart data={data.trafficTimeline}>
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
                      <Area
                        type="monotone"
                        dataKey="requests"
                        name="Requests"
                        stroke="#38BDF8"
                        fill="#38BDF8"
                        fillOpacity={0.18}
                      />
                      <Area
                        type="monotone"
                        dataKey="errors"
                        name="Errors"
                        stroke="#F43F5E"
                        fill="#F43F5E"
                        fillOpacity={0.28}
                      />
                    </AreaChart>
                  </ResponsiveContainer>
                </div>
              </Card>

              <Card className="p-5">
                <div className="mb-4 flex items-center justify-between">
                  <div>
                    <h2 className="text-sm font-semibold text-slate-100">
                      P95 End-to-End Latency Trend (ms)
                    </h2>
                    <p className="text-xs text-slate-400">
                      Computed across ingested distributed trace spans
                    </p>
                  </div>
                  <Link href="/metrics" className="text-xs text-sky-400 hover:underline">
                    Metrics Explorer →
                  </Link>
                </div>
                <div className="h-60">
                  <ResponsiveContainer width="100%" height="100%">
                    <AreaChart data={data.trafficTimeline}>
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
                      <Area
                        type="monotone"
                        dataKey="p95LatencyMs"
                        name="P95 Latency (ms)"
                        stroke="#F59E0B"
                        fill="#F59E0B"
                        fillOpacity={0.18}
                      />
                    </AreaChart>
                  </ResponsiveContainer>
                </div>
              </Card>
            </div>

            {/* Monitored Applications Health Matrix */}
            <Card className="p-5">
              <div className="mb-4 flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Server className="h-4 w-4 text-sky-400" />
                  <h2 className="text-sm font-semibold text-slate-100">
                    Monitored Services Health Matrix
                  </h2>
                </div>
                <Link href="/applications" className="text-xs text-sky-400 hover:underline">
                  Manage Applications →
                </Link>
              </div>

              {data.services.length === 0 ? (
                <EmptyState
                  title="No monitored applications registered"
                  description="Register your first application to receive OpenTelemetry metrics, logs, and traces."
                  action={
                    <Link href="/applications">
                      <Button size="sm">Register Application</Button>
                    </Link>
                  }
                />
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-slate-800 text-slate-400">
                      <tr>
                        <th className="pb-2.5 font-medium">Service</th>
                        <th className="pb-2.5 font-medium">Version</th>
                        <th className="pb-2.5 font-medium">Health</th>
                        <th className="pb-2.5 font-medium">Observed Spans</th>
                        <th className="pb-2.5 font-medium">Error Rate</th>
                        <th className="pb-2.5 font-medium">P95 Latency</th>
                        <th className="pb-2.5 font-medium">Last Telemetry</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/60">
                      {data.services.map((svc: any) => (
                        <tr key={svc.id} className="hover:bg-slate-800/30">
                          <td className="py-3 font-medium text-slate-100">
                            <Link
                              href={`/applications/${svc.id}`}
                              className="hover:text-sky-400 hover:underline"
                            >
                              {svc.name}
                            </Link>
                            <div className="font-mono text-[11px] text-slate-500">{svc.slug}</div>
                          </td>
                          <td className="py-3 font-mono text-slate-300">{svc.version}</td>
                          <td className="py-3">
                            <Badge variant={healthVariant(svc.healthStatus)}>
                              {svc.healthStatus}
                            </Badge>
                          </td>
                          <td className="py-3 tabular-nums text-slate-300">{svc.requestCount}</td>
                          <td className="py-3 tabular-nums text-slate-300">
                            {svc.errorRatePercent}%
                          </td>
                          <td className="py-3 tabular-nums text-slate-300">{svc.p95LatencyMs} ms</td>
                          <td className="py-3 text-slate-400">
                            {formatRelativeTime(svc.lastTelemetryAt)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </Card>

            {/* Bottom 3-Column Triage Grid */}
            <div className="grid gap-6 lg:grid-cols-3">
              {/* Active Incidents */}
              <Card className="p-5">
                <div className="mb-3 flex items-center justify-between">
                  <h3 className="flex items-center gap-2 text-sm font-semibold text-slate-100">
                    <Bot className="h-4 w-4 text-sky-400" /> Recent Incidents & AI RCA
                  </h3>
                  <Link href="/incidents" className="text-xs text-sky-400 hover:underline">
                    View all
                  </Link>
                </div>
                {data.recentIncidents.length === 0 ? (
                  <p className="py-6 text-center text-xs text-slate-500">No incidents recorded.</p>
                ) : (
                  <div className="space-y-3">
                    {data.recentIncidents.map((inc: any) => (
                      <Link
                        key={inc.id}
                        href={`/incidents/${inc.id}`}
                        className="block rounded-lg border border-slate-800 bg-[#070B14] p-3 hover:border-sky-500/40"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono text-xs font-semibold text-sky-400">
                            {inc.code}
                          </span>
                          <div className="flex items-center gap-1.5">
                            <Badge variant={severityVariant(inc.severity)}>{inc.severity}</Badge>
                            <Badge variant={healthVariant(inc.status)}>{inc.status}</Badge>
                          </div>
                        </div>
                        <div className="mt-1.5 text-xs font-medium text-slate-100">{inc.title}</div>
                        {inc.rootCauseSummary && (
                          <div className="mt-1 truncate text-[11px] text-slate-400">
                            RCA: {inc.rootCauseSummary}
                          </div>
                        )}
                      </Link>
                    ))}
                  </div>
                )}
              </Card>

              {/* Firing Alerts */}
              <Card className="p-5">
                <div className="mb-3 flex items-center justify-between">
                  <h3 className="flex items-center gap-2 text-sm font-semibold text-slate-100">
                    <AlertTriangle className="h-4 w-4 text-amber-400" /> Firing & Acked Alerts
                  </h3>
                  <Link href="/alerts" className="text-xs text-sky-400 hover:underline">
                    Manage
                  </Link>
                </div>
                {data.activeAlerts.length === 0 ? (
                  <p className="py-6 text-center text-xs text-slate-500">
                    All alert detectors nominal.
                  </p>
                ) : (
                  <div className="space-y-3">
                    {data.activeAlerts.map((al: any) => (
                      <div
                        key={al.id}
                        className="rounded-lg border border-slate-800 bg-[#070B14] p-3 text-xs"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <Badge variant={severityVariant(al.severity)}>{al.severity}</Badge>
                          <span className="font-mono text-[11px] text-slate-400">
                            {al.occurrences}x grouped
                          </span>
                        </div>
                        <div className="mt-1.5 font-medium text-slate-100">{al.title}</div>
                        <div className="mt-1 text-[11px] text-slate-400 tabular-nums">
                          Observed {al.observedValue} (threshold {al.thresholdValue}) ·{' '}
                          {formatRelativeTime(al.lastFiredAt)}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </Card>

              {/* Recent Audit Feed */}
              <Card className="p-5">
                <div className="mb-3 flex items-center justify-between">
                  <h3 className="text-sm font-semibold text-slate-100">
                    Recent Security & Audit Events
                  </h3>
                  <Link href="/audit-logs" className="text-xs text-sky-400 hover:underline">
                    Verify Chain
                  </Link>
                </div>
                <div className="space-y-2.5">
                  {data.recentAudit.map((au: any) => (
                    <div
                      key={au.id}
                      className="flex items-start justify-between gap-2 border-b border-slate-800/70 pb-2 text-xs last:border-none"
                    >
                      <div className="min-w-0">
                        <div className="truncate font-mono text-[11px] text-slate-200">
                          {au.action}
                        </div>
                        <div className="truncate text-[11px] text-slate-400">
                          {au.actorEmail} ({au.actorRole})
                        </div>
                      </div>
                      <Badge variant={healthVariant(au.status)}>{au.status}</Badge>
                    </div>
                  ))}
                </div>
              </Card>
            </div>
          </>
        )}
      </div>
    </AppShell>
  );
}
