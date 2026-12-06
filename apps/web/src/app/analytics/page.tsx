'use client';

import React, { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Database } from 'lucide-react';
import { AppShell } from '@/components/layout/app-shell';
import { useAuth } from '@/components/providers';
import { apiFetch, formatDurationSeconds } from '@/lib/api';
import {
  Badge,
  Card,
  ErrorState,
  KpiCard,
  LoadingState,
  Select,
} from '@/components/ui/primitives';

export default function OperationalAnalyticsPage() {
  const { session } = useAuth();
  const [rangeHours, setRangeHours] = useState(24);

  const analyticsQuery = useQuery({
    queryKey: ['operational-analytics', session?.activeOrganisation?.id, rangeHours],
    queryFn: () => apiFetch(`/api/v1/analytics/operational?rangeHours=${rangeHours}`),
    enabled: Boolean(session),
    refetchInterval: 15000,
  });

  const data = analyticsQuery.data;

  return (
    <AppShell>
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold text-slate-50">
              Operational Analytics & SLO Ledger
            </h1>
            <p className="mt-0.5 text-xs text-slate-400">
              Service availability, 99.5% SLO error budgets, P50/P95/P99 latency distributions, MTTA, and MTTR.
            </p>
          </div>
          <Select
            value={String(rangeHours)}
            onChange={(e) => setRangeHours(Number(e.target.value))}
          >
            <option value="1">Last 1 Hour</option>
            <option value="6">Last 6 Hours</option>
            <option value="24">Last 24 Hours</option>
            <option value="72">Last 72 Hours</option>
            <option value="168">Last 7 Days</option>
          </Select>
        </div>

        {analyticsQuery.isLoading && <LoadingState />}
        {analyticsQuery.isError && (
          <ErrorState
            message={(analyticsQuery.error as Error)?.message}
            onRetry={() => void analyticsQuery.refetch()}
          />
        )}

        {data && (
          <>
            {/* Explicit Calculation Window & Provenance Banner */}
            <Card className="border-slate-800 bg-[#0A0F1D] p-4 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2 text-slate-300">
                  <Database className="h-4 w-4 text-sky-400" />
                  <span>
                    <strong>Calculation Window:</strong> {data.calculationWindow.hours}h (
                    {new Date(data.calculationWindow.from).toLocaleString()} →{' '}
                    {new Date(data.calculationWindow.to).toLocaleString()})
                  </span>
                </div>
                <div className="font-mono text-[11px] text-slate-400">
                  Sources: {data.dataSource.spansTable} + {data.dataSource.incidentsTable}
                </div>
              </div>
            </Card>

            {/* Primary SLO & Reliability KPIs */}
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <KpiCard
                label={`Availability (SLO ${data.summary.sloTargetPercent}%)`}
                value={`${data.summary.availabilityPercent}%`}
                subtext={data.summary.sloCompliant ? 'SLO COMPLIANT' : 'SLO BREACHED'}
                tone={data.summary.sloCompliant ? 'healthy' : 'critical'}
              />
              <KpiCard
                label="Error Budget Remaining"
                value={`${data.summary.errorBudgetRemainingPercent}%`}
                subtext={`Error Rate: ${data.summary.errorRatePercent}%`}
                tone={data.summary.errorBudgetRemainingPercent > 25 ? 'healthy' : 'warning'}
              />
              <KpiCard
                label="Latency Avg / P95 / P99"
                value={`${data.summary.avgLatencyMs} / ${data.summary.p95LatencyMs} / ${data.summary.p99LatencyMs} ms`}
                subtext={`P50: ${data.summary.p50LatencyMs} ms · ${data.summary.throughputRps} req/s`}
                tone="info"
              />
              <KpiCard
                label="MTTA / MTTR"
                value={`${formatDurationSeconds(data.summary.mttaSeconds)} / ${formatDurationSeconds(data.summary.mttrSeconds)}`}
                subtext={`${data.summary.incidentFrequency} incidents · ${data.summary.alertFrequency} alerts`}
              />
            </div>

            {/* Service-by-Service SLO Table */}
            <Card className="overflow-x-auto p-5">
              <h2 className="mb-3 text-sm font-semibold text-slate-100">
                Service-Level Objective (SLO) Attainment Breakdown
              </h2>
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-800 text-slate-400">
                  <tr>
                    <th className="py-2.5 font-medium">Service</th>
                    <th className="py-2.5 font-medium">Observed Spans</th>
                    <th className="py-2.5 font-medium">Availability</th>
                    <th className="py-2.5 font-medium">SLO Status (99.5%)</th>
                    <th className="py-2.5 font-medium">Error Rate</th>
                    <th className="py-2.5 font-medium">Avg Latency</th>
                    <th className="py-2.5 font-medium">P95 Latency</th>
                    <th className="py-2.5 font-medium">P99 Latency</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/70">
                  {data.serviceBreakdown.map((svc: any) => (
                    <tr key={svc.serviceName}>
                      <td className="py-3 font-mono font-semibold text-sky-400">
                        {svc.serviceName}
                      </td>
                      <td className="py-3 font-mono text-slate-300">{svc.requests}</td>
                      <td className="py-3 font-mono text-slate-100">
                        {svc.availabilityPercent}%
                      </td>
                      <td className="py-3">
                        <Badge variant={svc.sloCompliant ? 'healthy' : 'critical'}>
                          {svc.sloCompliant ? 'MEETING SLO' : 'BREACHED'}
                        </Badge>
                      </td>
                      <td className="py-3 font-mono text-slate-300">{svc.errorRatePercent}%</td>
                      <td className="py-3 font-mono text-slate-300">{svc.avgLatencyMs} ms</td>
                      <td className="py-3 font-mono text-slate-300">{svc.p95LatencyMs} ms</td>
                      <td className="py-3 font-mono text-slate-300">{svc.p99LatencyMs} ms</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Card>

            {/* Severity Distribution Charts */}
            <div className="grid gap-6 lg:grid-cols-2">
              <Card className="p-5">
                <h2 className="mb-4 text-sm font-semibold text-slate-100">
                  Incident Frequency by Severity
                </h2>
                <div className="h-56 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={data.incidentsBySeverity}>
                      <CartesianGrid stroke="#1E293B" strokeDasharray="3 3" />
                      <XAxis dataKey="severity" stroke="#64748B" fontSize={10} />
                      <YAxis stroke="#64748B" fontSize={11} allowDecimals={false} />
                      <Tooltip
                        contentStyle={{
                          backgroundColor: '#0D1321',
                          borderColor: '#1E293B',
                          fontSize: '12px',
                        }}
                      />
                      <Bar dataKey="count" fill="#F43F5E" radius={[6, 6, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </Card>

              <Card className="p-5">
                <h2 className="mb-4 text-sm font-semibold text-slate-100">
                  Alert Volume & Deduplicated Occurrences
                </h2>
                <div className="h-56 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={data.alertsBySeverity}>
                      <CartesianGrid stroke="#1E293B" strokeDasharray="3 3" />
                      <XAxis dataKey="severity" stroke="#64748B" fontSize={10} />
                      <YAxis stroke="#64748B" fontSize={11} allowDecimals={false} />
                      <Tooltip
                        contentStyle={{
                          backgroundColor: '#0D1321',
                          borderColor: '#1E293B',
                          fontSize: '12px',
                        }}
                      />
                      <Bar dataKey="events" name="Distinct Alert Groups" fill="#38BDF8" radius={[6, 6, 0, 0]} />
                      <Bar dataKey="totalOccurrences" name="Raw Firings" fill="#818CF8" radius={[6, 6, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </Card>
            </div>
          </>
        )}
      </div>
    </AppShell>
  );
}
