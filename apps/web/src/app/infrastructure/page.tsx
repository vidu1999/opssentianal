'use client';

import React, { useState } from 'react';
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
import { Cpu, HardDrive, Network } from 'lucide-react';
import { AppShell } from '@/components/layout/app-shell';
import { useAuth } from '@/components/providers';
import { apiFetch, formatDurationSeconds } from '@/lib/api';
import {
  Badge,
  Card,
  EmptyState,
  ErrorState,
  LoadingState,
  Select,
  healthVariant,
} from '@/components/ui/primitives';

export default function InfrastructurePage() {
  const { session } = useAuth();
  const [rangeMinutes, setRangeMinutes] = useState(60);

  const infraQuery = useQuery({
    queryKey: ['infrastructure-overview', session?.activeOrganisation?.id, rangeMinutes],
    queryFn: () => apiFetch(`/api/v1/infrastructure/overview?rangeMinutes=${rangeMinutes}`),
    enabled: Boolean(session),
    refetchInterval: 8000,
  });

  const data = infraQuery.data;

  return (
    <AppShell>
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold text-slate-50">Infrastructure Monitoring</h1>
            <p className="mt-0.5 text-xs text-slate-400">
              CPU, memory, disk utilization, network throughput, and container/process health.
            </p>
          </div>
          <Select
            value={String(rangeMinutes)}
            onChange={(e) => setRangeMinutes(Number(e.target.value))}
          >
            <option value="15">Last 15 minutes</option>
            <option value="60">Last 1 hour</option>
            <option value="360">Last 6 hours</option>
            <option value="1440">Last 24 hours</option>
          </Select>
        </div>

        {infraQuery.isLoading && <LoadingState />}
        {infraQuery.isError && (
          <ErrorState
            message={(infraQuery.error as Error)?.message}
            onRetry={() => void infraQuery.refetch()}
          />
        )}

        {data && data.nodes.length === 0 && (
          <EmptyState
            title="No infrastructure snapshots received"
            description="Start the demo cluster or send snapshots to POST /api/v1/ingest/infrastructure."
          />
        )}

        {data && data.nodes.length > 0 && (
          <>
            <div className="grid gap-4 md:grid-cols-3">
              {data.nodes.map((node: any) => (
                <Card key={node.serviceName} className="p-5">
                  <div className="flex items-start justify-between">
                    <div>
                      <div className="text-sm font-semibold text-slate-100">
                        {node.serviceName}
                      </div>
                      <div className="font-mono text-[11px] text-slate-400">
                        {node.containerId} · {node.hostName}
                      </div>
                    </div>
                    <Badge variant={healthVariant(node.health)}>{node.health}</Badge>
                  </div>

                  <div className="mt-4 space-y-3 text-xs">
                    <div>
                      <div className="mb-1 flex justify-between text-slate-300">
                        <span className="flex items-center gap-1">
                          <Cpu className="h-3.5 w-3.5 text-sky-400" /> CPU Usage
                        </span>
                        <span className="font-mono">{node.cpuPercent}%</span>
                      </div>
                      <div className="h-2 rounded-full bg-slate-800">
                        <div
                          className={`h-2 rounded-full ${
                            node.cpuPercent > 85 ? 'bg-rose-500' : 'bg-sky-400'
                          }`}
                          style={{ width: `${Math.min(100, node.cpuPercent)}%` }}
                        />
                      </div>
                    </div>

                    <div>
                      <div className="mb-1 flex justify-between text-slate-300">
                        <span className="flex items-center gap-1">
                          <HardDrive className="h-3.5 w-3.5 text-emerald-400" /> Memory Usage
                        </span>
                        <span className="font-mono">
                          {node.memoryPercent}% ({node.memoryUsedMb} MB)
                        </span>
                      </div>
                      <div className="h-2 rounded-full bg-slate-800">
                        <div
                          className={`h-2 rounded-full ${
                            node.memoryPercent > 88 ? 'bg-rose-500' : 'bg-emerald-400'
                          }`}
                          style={{ width: `${Math.min(100, node.memoryPercent)}%` }}
                        />
                      </div>
                    </div>

                    <div className="flex items-center justify-between border-t border-slate-800 pt-2.5 text-[11px] text-slate-400">
                      <span className="flex items-center gap-1">
                        <Network className="h-3.5 w-3.5" /> Rx {node.networkRxKbps} / Tx{' '}
                        {node.networkTxKbps} KB/s
                      </span>
                      <span>Uptime {formatDurationSeconds(node.uptimeSeconds)}</span>
                    </div>
                  </div>
                </Card>
              ))}
            </div>

            <div className="grid gap-6 lg:grid-cols-2">
              <Card className="p-5">
                <h2 className="mb-3 text-sm font-semibold text-slate-100">
                  CPU & Memory Consumption Trend (%)
                </h2>
                <div className="h-64">
                  <ResponsiveContainer width="100%" height="100%">
                    <AreaChart data={data.history}>
                      <CartesianGrid stroke="#1E293B" strokeDasharray="3 3" />
                      <XAxis
                        dataKey="timestamp"
                        tickFormatter={(v) =>
                          new Date(v).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
                        }
                        stroke="#64748B"
                        fontSize={11}
                      />
                      <YAxis domain={[0, 100]} stroke="#64748B" fontSize={11} />
                      <Tooltip
                        contentStyle={{
                          backgroundColor: '#0D1321',
                          borderColor: '#1E293B',
                          fontSize: '12px',
                        }}
                      />
                      <Area
                        type="monotone"
                        dataKey="cpuPercent"
                        name="CPU %"
                        stroke="#38BDF8"
                        fill="#38BDF8"
                        fillOpacity={0.18}
                      />
                      <Area
                        type="monotone"
                        dataKey="memoryPercent"
                        name="Memory %"
                        stroke="#10B981"
                        fill="#10B981"
                        fillOpacity={0.18}
                      />
                    </AreaChart>
                  </ResponsiveContainer>
                </div>
              </Card>

              <Card className="p-5">
                <h2 className="mb-3 text-sm font-semibold text-slate-100">
                  Network Throughput (KB/s)
                </h2>
                <div className="h-64">
                  <ResponsiveContainer width="100%" height="100%">
                    <AreaChart data={data.history}>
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
                        dataKey="networkRxKbps"
                        name="Rx KB/s"
                        stroke="#818CF8"
                        fill="#818CF8"
                        fillOpacity={0.2}
                      />
                      <Area
                        type="monotone"
                        dataKey="networkTxKbps"
                        name="Tx KB/s"
                        stroke="#F59E0B"
                        fill="#F59E0B"
                        fillOpacity={0.15}
                      />
                    </AreaChart>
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
