'use client';

import React, { useMemo, useState } from 'react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { Database, Network, Server } from 'lucide-react';
import { AppShell } from '@/components/layout/app-shell';
import { useAuth } from '@/components/providers';
import { apiFetch } from '@/lib/api';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorState,
  LoadingState,
  Select,
  healthVariant,
} from '@/components/ui/primitives';

export default function DependencyMapPage() {
  const { session } = useAuth();
  const [rangeMinutes, setRangeMinutes] = useState(60);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);

  const mapQuery = useQuery({
    queryKey: ['dependency-map', session?.activeOrganisation?.id, rangeMinutes],
    queryFn: () => apiFetch(`/api/v1/dependencies/map?rangeMinutes=${rangeMinutes}`),
    enabled: Boolean(session),
    refetchInterval: 8000,
  });

  const nodes: any[] = mapQuery.data?.nodes || [];
  const edges: any[] = mapQuery.data?.edges || [];

  // Deterministic layered coordinates computed from observed node types & connections
  const layout = useMemo(() => {
    const incomingCount = new Map<string, number>();
    nodes.forEach((n) => incomingCount.set(n.id, 0));
    edges.forEach((e) => incomingCount.set(e.target, (incomingCount.get(e.target) || 0) + 1));

    const tier0: any[] = [];
    const tier1: any[] = [];
    const tier2: any[] = [];

    for (const n of nodes) {
      if (n.type === 'DATABASE' || n.type === 'CACHE' || n.type === 'EXTERNAL') {
        tier2.push(n);
      } else if ((incomingCount.get(n.id) || 0) === 0) {
        tier0.push(n);
      } else {
        tier1.push(n);
      }
    }

    const coords = new Map<string, { x: number; y: number }>();
    const placeTier = (list: any[], x: number) => {
      const height = 420;
      list.forEach((n, idx) => {
        const y = Math.round(((idx + 1) / (list.length + 1)) * height);
        coords.set(n.id, { x, y });
      });
    };

    placeTier(tier0, 140);
    placeTier(tier1, 430);
    placeTier(tier2, 720);
    return coords;
  }, [nodes, edges]);

  const activeNode =
    nodes.find((n) => n.id === selectedNodeId) || nodes[0] || null;
  const upstreamEdges = edges.filter((e) => e.target === activeNode?.id);
  const downstreamEdges = edges.filter((e) => e.source === activeNode?.id);

  const strokeColorFor = (status: string) => {
    if (status === 'CRITICAL') return '#F43F5E';
    if (status === 'DEGRADED') return '#F59E0B';
    return '#10B981';
  };

  return (
    <AppShell>
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold text-slate-50">Service Dependency Map</h1>
            <p className="mt-0.5 text-xs text-slate-400">
              Constructed strictly from observed OpenTelemetry distributed trace spans (never hardcoded).
            </p>
          </div>
          <Select
            value={String(rangeMinutes)}
            onChange={(e) => setRangeMinutes(Number(e.target.value))}
          >
            <option value="15">Observed last 15m</option>
            <option value="60">Observed last 1h</option>
            <option value="360">Observed last 6h</option>
            <option value="1440">Observed last 24h</option>
          </Select>
        </div>

        {mapQuery.isLoading && <LoadingState />}
        {mapQuery.isError && (
          <ErrorState
            message={(mapQuery.error as Error)?.message}
            onRetry={() => void mapQuery.refetch()}
          />
        )}

        {mapQuery.data && nodes.length === 0 && (
          <EmptyState
            title="No service-to-service spans observed yet"
            description="Ingest distributed spans or run synthetic traffic to populate topology edges."
          />
        )}

        {nodes.length > 0 && (
          <div className="grid gap-6 lg:grid-cols-12">
            {/* Interactive Topology Canvas */}
            <Card className="overflow-x-auto p-4 lg:col-span-8">
              <div className="mb-2 flex items-center justify-between text-xs text-slate-400">
                <span className="flex items-center gap-1.5">
                  <Network className="h-4 w-4 text-sky-400" /> Click any service node to inspect upstream & downstream dependencies
                </span>
                <div className="flex items-center gap-3">
                  <span className="flex items-center gap-1">
                    <span className="h-2 w-2 rounded-full bg-emerald-400" /> Healthy
                  </span>
                  <span className="flex items-center gap-1">
                    <span className="h-2 w-2 rounded-full bg-amber-400" /> Degraded
                  </span>
                  <span className="flex items-center gap-1">
                    <span className="h-2 w-2 rounded-full bg-rose-500" /> Critical
                  </span>
                </div>
              </div>

              <svg viewBox="0 0 860 440" className="w-full min-w-[680px] rounded-lg bg-[#070B14]">
                <defs>
                  <marker
                    id="arrow-ok"
                    viewBox="0 0 10 10"
                    refX="9"
                    refY="5"
                    markerWidth="6"
                    markerHeight="6"
                    orient="auto-start-reverse"
                  >
                    <path d="M 0 0 L 10 5 L 0 10 z" fill="#64748B" />
                  </marker>
                </defs>

                {/* Directed Edges */}
                {edges.map((edge) => {
                  const s = layout.get(edge.source);
                  const t = layout.get(edge.target);
                  if (!s || !t) return null;
                  const midX = (s.x + t.x) / 2;
                  const midY = (s.y + t.y) / 2;
                  return (
                    <g key={edge.id}>
                      <line
                        x1={s.x + 80}
                        y1={s.y}
                        x2={t.x - 85}
                        y2={t.y}
                        stroke={strokeColorFor(edge.status)}
                        strokeWidth={edge.status === 'HEALTHY' ? 2 : 3}
                        markerEnd="url(#arrow-ok)"
                      />
                      <rect
                        x={midX - 54}
                        y={midY - 16}
                        width={108}
                        height={28}
                        rx={6}
                        fill="#0D1321"
                        stroke="#1E293B"
                      />
                      <text
                        x={midX}
                        y={midY - 3}
                        textAnchor="middle"
                        fill="#E2E8F0"
                        fontSize="9.5"
                        fontFamily="monospace"
                      >
                        {edge.callCount} calls · {edge.p95LatencyMs}ms
                      </text>
                      <text
                        x={midX}
                        y={midY + 8}
                        textAnchor="middle"
                        fill={edge.errorRate > 2 ? '#FB7185' : '#94A3B8'}
                        fontSize="9"
                        fontFamily="monospace"
                      >
                        err {edge.errorRate}%
                      </text>
                    </g>
                  );
                })}

                {/* Service & Datastore Nodes */}
                {nodes.map((node) => {
                  const pos = layout.get(node.id) || { x: 200, y: 200 };
                  const isSelected = activeNode?.id === node.id;
                  const borderCol = strokeColorFor(node.health);
                  return (
                    <g
                      key={node.id}
                      transform={`translate(${pos.x - 80}, ${pos.y - 34})`}
                      onClick={() => setSelectedNodeId(node.id)}
                      className="cursor-pointer"
                    >
                      <rect
                        width={160}
                        height={68}
                        rx={10}
                        fill={isSelected ? '#141D30' : '#0D1321'}
                        stroke={isSelected ? '#38BDF8' : borderCol}
                        strokeWidth={isSelected ? 2.5 : 1.6}
                      />
                      <circle cx={16} cy={18} r={4.5} fill={borderCol} />
                      <text x={26} y={22} fill="#F8FAFC" fontSize="11.5" fontWeight="600">
                        {node.name}
                      </text>
                      <text x={14} y={39} fill="#94A3B8" fontSize="9.5" fontFamily="monospace">
                        {node.type} · P95 {node.p95LatencyMs}ms
                      </text>
                      <text
                        x={14}
                        y={54}
                        fill={node.errorRate > 2 ? '#FB7185' : '#38BDF8'}
                        fontSize="9.5"
                        fontFamily="monospace"
                      >
                        {node.requestCount} spans · {node.errorRate}% err
                      </text>
                    </g>
                  );
                })}
              </svg>
            </Card>

            {/* Selected Node Dependency Inspector */}
            <Card className="p-5 lg:col-span-4">
              {activeNode && (
                <div className="space-y-4">
                  <div className="flex items-start justify-between">
                    <div className="flex items-center gap-2">
                      {activeNode.type === 'SERVICE' ? (
                        <Server className="h-4 w-4 text-sky-400" />
                      ) : (
                        <Database className="h-4 w-4 text-indigo-400" />
                      )}
                      <div>
                        <h2 className="text-base font-semibold text-slate-100">
                          {activeNode.name}
                        </h2>
                        <div className="font-mono text-[11px] text-slate-400">
                          {activeNode.type}
                        </div>
                      </div>
                    </div>
                    <Badge variant={healthVariant(activeNode.health)}>{activeNode.health}</Badge>
                  </div>

                  <div className="grid grid-cols-2 gap-2.5 text-xs">
                    <div className="rounded-lg border border-slate-800 bg-[#070B14] p-2.5">
                      <div className="text-slate-400">Observed Spans</div>
                      <div className="mt-1 font-mono text-sm font-semibold text-slate-100">
                        {activeNode.requestCount}
                      </div>
                    </div>
                    <div className="rounded-lg border border-slate-800 bg-[#070B14] p-2.5">
                      <div className="text-slate-400">Error Rate</div>
                      <div className="mt-1 font-mono text-sm font-semibold text-slate-100">
                        {activeNode.errorRate}%
                      </div>
                    </div>
                    <div className="rounded-lg border border-slate-800 bg-[#070B14] p-2.5">
                      <div className="text-slate-400">Avg Latency</div>
                      <div className="mt-1 font-mono text-sm font-semibold text-slate-100">
                        {activeNode.avgLatencyMs} ms
                      </div>
                    </div>
                    <div className="rounded-lg border border-slate-800 bg-[#070B14] p-2.5">
                      <div className="text-slate-400">P95 Latency</div>
                      <div className="mt-1 font-mono text-sm font-semibold text-slate-100">
                        {activeNode.p95LatencyMs} ms
                      </div>
                    </div>
                  </div>

                  <div>
                    <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                      Upstream Callers ({upstreamEdges.length})
                    </h3>
                    <div className="mt-2 space-y-1.5 text-xs">
                      {upstreamEdges.length === 0 ? (
                        <div className="text-slate-500">Entrypoint / No upstream callers</div>
                      ) : (
                        upstreamEdges.map((e) => (
                          <div
                            key={e.id}
                            className="flex items-center justify-between rounded border border-slate-800 bg-[#070B14] px-2.5 py-1.5"
                          >
                            <span className="font-mono text-slate-200">{e.source}</span>
                            <span className="font-mono text-slate-400">
                              {e.callCount}x · {e.errorRate}% err
                            </span>
                          </div>
                        ))
                      )}
                    </div>
                  </div>

                  <div>
                    <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                      Downstream Dependencies ({downstreamEdges.length})
                    </h3>
                    <div className="mt-2 space-y-1.5 text-xs">
                      {downstreamEdges.length === 0 ? (
                        <div className="text-slate-500">Leaf node / No downstream targets</div>
                      ) : (
                        downstreamEdges.map((e) => (
                          <div
                            key={e.id}
                            className="flex items-center justify-between rounded border border-slate-800 bg-[#070B14] px-2.5 py-1.5"
                          >
                            <span className="font-mono text-slate-200">{e.target}</span>
                            <Badge variant={healthVariant(e.status)}>{e.p95LatencyMs}ms</Badge>
                          </div>
                        ))
                      )}
                    </div>
                  </div>

                  {activeNode.type === 'SERVICE' && (
                    <div className="flex gap-2 pt-2">
                      <Link href={`/traces?serviceName=${activeNode.slug}`} className="flex-1">
                        <Button variant="outline" size="sm" className="w-full">
                          Inspect Traces
                        </Button>
                      </Link>
                      <Link href={`/logs?serviceName=${activeNode.slug}`} className="flex-1">
                        <Button variant="outline" size="sm" className="w-full">
                          Inspect Logs
                        </Button>
                      </Link>
                    </div>
                  )}
                </div>
              )}
            </Card>
          </div>
        )}
      </div>
    </AppShell>
  );
}
