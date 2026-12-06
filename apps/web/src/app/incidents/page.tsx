'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowRight, Plus } from 'lucide-react';
import { AppShell } from '@/components/layout/app-shell';
import { useAuth } from '@/components/providers';
import { apiFetch, formatDurationSeconds, formatRelativeTime } from '@/lib/api';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorState,
  Input,
  KpiCard,
  LoadingState,
  Modal,
  Select,
  Textarea,
  healthVariant,
  severityVariant,
} from '@/components/ui/primitives';

export default function IncidentsPage() {
  const { session } = useAuth();
  const queryClient = useQueryClient();
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [severityFilter, setSeverityFilter] = useState('ALL');
  const [openCreate, setOpenCreate] = useState(false);

  const [title, setTitle] = useState('');
  const [summary, setSummary] = useState('');
  const [severity, setSeverity] = useState('SEV2_HIGH');
  const [applicationId, setApplicationId] = useState('');

  const incidentsQuery = useQuery({
    queryKey: ['incidents', session?.activeOrganisation?.id, statusFilter, severityFilter],
    queryFn: () =>
      apiFetch(`/api/v1/incidents?status=${statusFilter}&severity=${severityFilter}`),
    enabled: Boolean(session),
    refetchInterval: 8000,
  });

  const appsQuery = useQuery({
    queryKey: ['applications', session?.activeOrganisation?.id],
    queryFn: () => apiFetch<{ items: any[] }>('/api/v1/applications'),
    enabled: Boolean(session),
  });

  const createMutation = useMutation({
    mutationFn: () =>
      apiFetch('/api/v1/incidents', {
        method: 'POST',
        body: JSON.stringify({
          title,
          summary,
          severity,
          applicationId: applicationId || null,
          environment: 'production',
        }),
      }),
    onSuccess: async () => {
      setOpenCreate(false);
      setTitle('');
      setSummary('');
      await queryClient.invalidateQueries({ queryKey: ['incidents'] });
    },
  });

  const data = incidentsQuery.data;

  return (
    <AppShell>
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold text-slate-50">Incident Command</h1>
            <p className="mt-0.5 text-xs text-slate-400">
              Triage automated and manual incidents, track MTTA/MTTR, and launch 7-agent AI root-cause investigations.
            </p>
          </div>
          {session?.activeRole !== 'VIEWER' && (
            <Button onClick={() => setOpenCreate(true)}>
              <Plus className="h-4 w-4" /> Declare Incident
            </Button>
          )}
        </div>

        {incidentsQuery.isLoading && <LoadingState />}
        {incidentsQuery.isError && (
          <ErrorState
            message={(incidentsQuery.error as Error)?.message}
            onRetry={() => void incidentsQuery.refetch()}
          />
        )}

        {data && (
          <>
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <KpiCard
                label="Open Incidents"
                value={data.kpis.openIncidents}
                tone={data.kpis.openIncidents > 0 ? 'critical' : 'healthy'}
              />
              <KpiCard
                label="Critical SEV1 Active"
                value={data.kpis.criticalOpenIncidents}
                tone={data.kpis.criticalOpenIncidents > 0 ? 'critical' : 'default'}
              />
              <KpiCard
                label="Mean Time to Acknowledge"
                value={formatDurationSeconds(data.kpis.avgMttaSeconds)}
                tone="info"
              />
              <KpiCard
                label="Mean Time to Resolve"
                value={formatDurationSeconds(data.kpis.avgMttrSeconds)}
                tone="healthy"
              />
            </div>

            <div className="flex flex-wrap gap-3">
              <Select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
                <option value="ALL">All Statuses</option>
                <option value="OPEN">OPEN</option>
                <option value="ACKNOWLEDGED">ACKNOWLEDGED</option>
                <option value="INVESTIGATING">INVESTIGATING</option>
                <option value="MITIGATING">MITIGATING</option>
                <option value="RESOLVED">RESOLVED</option>
              </Select>
              <Select value={severityFilter} onChange={(e) => setSeverityFilter(e.target.value)}>
                <option value="ALL">All Severities</option>
                <option value="SEV1_CRITICAL">SEV1_CRITICAL</option>
                <option value="SEV2_HIGH">SEV2_HIGH</option>
                <option value="SEV3_MEDIUM">SEV3_MEDIUM</option>
                <option value="SEV4_LOW">SEV4_LOW</option>
              </Select>
            </div>

            {data.items.length === 0 ? (
              <EmptyState
                title="No incidents match current filters"
                description="Trigger a failure scenario in the Chaos Lab or declare a manual incident."
              />
            ) : (
              <Card className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-slate-800 bg-[#0A0F1D] text-slate-400">
                    <tr>
                      <th className="p-3.5 font-medium">Incident</th>
                      <th className="p-3.5 font-medium">Service</th>
                      <th className="p-3.5 font-medium">Severity</th>
                      <th className="p-3.5 font-medium">Status</th>
                      <th className="p-3.5 font-medium">Detected</th>
                      <th className="p-3.5 font-medium">MTTA / MTTR</th>
                      <th className="p-3.5 font-medium">Workspace</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/70">
                    {data.items.map((inc: any) => (
                      <tr key={inc.id} className="hover:bg-slate-800/30">
                        <td className="p-3.5">
                          <Link
                            href={`/incidents/${inc.id}`}
                            className="font-semibold text-slate-100 hover:text-sky-400 hover:underline"
                          >
                            <span className="mr-2 font-mono text-sky-400">{inc.code}</span>
                            {inc.title}
                          </Link>
                          {inc.rootCauseSummary && (
                            <div className="mt-1 text-[11px] text-slate-400">
                              AI RCA: {inc.rootCauseSummary}
                            </div>
                          )}
                        </td>
                        <td className="p-3.5 font-mono text-slate-300">{inc.applicationSlug}</td>
                        <td className="p-3.5">
                          <Badge variant={severityVariant(inc.severity)}>{inc.severity}</Badge>
                        </td>
                        <td className="p-3.5">
                          <Badge variant={healthVariant(inc.status)}>{inc.status}</Badge>
                        </td>
                        <td className="p-3.5 text-slate-400">
                          {formatRelativeTime(inc.detectedAt)}
                        </td>
                        <td className="p-3.5 font-mono text-slate-300">
                          {formatDurationSeconds(inc.mttaSeconds)} /{' '}
                          {formatDurationSeconds(inc.mttrSeconds)}
                        </td>
                        <td className="p-3.5">
                          <Link href={`/incidents/${inc.id}`}>
                            <Button size="sm" variant="outline">
                              Investigate <ArrowRight className="h-3.5 w-3.5" />
                            </Button>
                          </Link>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </Card>
            )}
          </>
        )}

        <Modal
          open={openCreate}
          onClose={() => setOpenCreate(false)}
          title="Declare Manual Incident"
          description="Opens an incident war-room, timeline ledger, and enables multi-agent AI evidence analysis."
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              createMutation.mutate();
            }}
            className="space-y-4"
          >
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-300">Incident Title</label>
              <Input
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Elevated Checkout API Timeouts in Production"
              />
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-300">Severity</label>
                <Select
                  className="w-full"
                  value={severity}
                  onChange={(e) => setSeverity(e.target.value)}
                >
                  <option value="SEV1_CRITICAL">SEV1_CRITICAL</option>
                  <option value="SEV2_HIGH">SEV2_HIGH</option>
                  <option value="SEV3_MEDIUM">SEV3_MEDIUM</option>
                  <option value="SEV4_LOW">SEV4_LOW</option>
                </Select>
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-300">
                  Affected Service
                </label>
                <Select
                  className="w-full"
                  value={applicationId}
                  onChange={(e) => setApplicationId(e.target.value)}
                >
                  <option value="">Platform-wide</option>
                  {(appsQuery.data?.items || []).map((a: any) => (
                    <option key={a.id} value={a.id}>
                      {a.name} ({a.slug})
                    </option>
                  ))}
                </Select>
              </div>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-300">
                Initial Symptoms & Impact Summary
              </label>
              <Textarea
                required
                rows={3}
                value={summary}
                onChange={(e) => setSummary(e.target.value)}
                placeholder="Describe observed customer impact and initial telemetry clues..."
              />
            </div>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="ghost" onClick={() => setOpenCreate(false)}>
                Cancel
              </Button>
              <Button type="submit" loading={createMutation.isPending}>
                Open Incident
              </Button>
            </div>
          </form>
        </Modal>
      </div>
    </AppShell>
  );
}
