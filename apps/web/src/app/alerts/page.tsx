'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Bell, Check, Play, Plus } from 'lucide-react';
import { AppShell } from '@/components/layout/app-shell';
import { useAuth } from '@/components/providers';
import { apiFetch, formatRelativeTime } from '@/lib/api';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorState,
  Input,
  LoadingState,
  Modal,
  Select,
  healthVariant,
  severityVariant,
} from '@/components/ui/primitives';

export default function AlertsPage() {
  const { session } = useAuth();
  const queryClient = useQueryClient();
  const [tab, setTab] = useState<'events' | 'rules'>('events');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [openCreate, setOpenCreate] = useState(false);

  const [name, setName] = useState('');
  const [ruleType, setRuleType] = useState('ERROR_RATE');
  const [metricName, setMetricName] = useState('http_error_rate_percent');
  const [operator, setOperator] = useState('GT');
  const [threshold, setThreshold] = useState(5);
  const [cooldownSeconds, setCooldownSeconds] = useState(180);
  const [severity, setSeverity] = useState('SEV1_CRITICAL');

  const eventsQuery = useQuery({
    queryKey: ['alert-events', session?.activeOrganisation?.id, statusFilter],
    queryFn: () => apiFetch<{ items: any[] }>(`/api/v1/alerts/events?status=${statusFilter}`),
    enabled: Boolean(session),
    refetchInterval: 8000,
  });

  const rulesQuery = useQuery({
    queryKey: ['alert-rules', session?.activeOrganisation?.id],
    queryFn: () => apiFetch<{ items: any[] }>('/api/v1/alerts/rules'),
    enabled: Boolean(session),
  });

  const evalMutation = useMutation({
    mutationFn: () => apiFetch('/api/v1/alerts/evaluate', { method: 'POST' }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['alert-events'] });
      await queryClient.invalidateQueries({ queryKey: ['incidents'] });
    },
  });

  const ackMutation = useMutation({
    mutationFn: (id: string) =>
      apiFetch(`/api/v1/alerts/events/${id}/acknowledge`, { method: 'POST' }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['alert-events'] });
    },
  });

  const resolveMutation = useMutation({
    mutationFn: (id: string) =>
      apiFetch(`/api/v1/alerts/events/${id}/resolve`, { method: 'POST' }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['alert-events'] });
    },
  });

  const createRuleMutation = useMutation({
    mutationFn: () =>
      apiFetch('/api/v1/alerts/rules', {
        method: 'POST',
        body: JSON.stringify({
          name,
          ruleType,
          metricName,
          operator,
          threshold: Number(threshold),
          cooldownSeconds: Number(cooldownSeconds),
          severity,
          autoCreateIncident: true,
        }),
      }),
    onSuccess: async () => {
      setOpenCreate(false);
      setName('');
      await queryClient.invalidateQueries({ queryKey: ['alert-rules'] });
    },
  });

  const toggleRuleMutation = useMutation({
    mutationFn: ({ id, enabled }: { id: string; enabled: boolean }) =>
      apiFetch(`/api/v1/alerts/rules/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ enabled }),
      }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['alert-rules'] });
    },
  });

  const canWrite = session?.activeRole !== 'VIEWER';

  return (
    <AppShell>
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold text-slate-50">Alert Management</h1>
            <p className="mt-0.5 text-xs text-slate-400">
              Threshold, error-rate, latency, and resource detection with fingerprint deduplication and cooldowns.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              size="sm"
              variant={tab === 'events' ? 'primary' : 'outline'}
              onClick={() => setTab('events')}
            >
              <Bell className="h-3.5 w-3.5" /> Alert Events
            </Button>
            <Button
              size="sm"
              variant={tab === 'rules' ? 'primary' : 'outline'}
              onClick={() => setTab('rules')}
            >
              Detection Rules ({rulesQuery.data?.items?.length || 0})
            </Button>
            {canWrite && (
              <>
                <Button
                  size="sm"
                  variant="secondary"
                  loading={evalMutation.isPending}
                  onClick={() => evalMutation.mutate()}
                >
                  <Play className="h-3.5 w-3.5" /> Evaluate Now
                </Button>
                <Button size="sm" onClick={() => setOpenCreate(true)}>
                  <Plus className="h-3.5 w-3.5" /> New Rule
                </Button>
              </>
            )}
          </div>
        </div>

        {tab === 'events' && (
          <>
            <div className="flex items-center justify-between">
              <Select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
                <option value="ALL">All Alert Statuses</option>
                <option value="FIRING">FIRING</option>
                <option value="ACKNOWLEDGED">ACKNOWLEDGED</option>
                <option value="RESOLVED">RESOLVED</option>
              </Select>
              <Link href="/settings" className="text-xs text-sky-400 hover:underline">
                Notification & Cooldown Preferences →
              </Link>
            </div>

            {eventsQuery.isLoading && <LoadingState />}
            {eventsQuery.isError && (
              <ErrorState
                message={(eventsQuery.error as Error)?.message}
                onRetry={() => void eventsQuery.refetch()}
              />
            )}

            {eventsQuery.data && eventsQuery.data.items.length === 0 && (
              <EmptyState
                title="No alert events in this filter"
                description="All monitored metrics are within configured SLO bounds."
              />
            )}

            <div className="space-y-3">
              {(eventsQuery.data?.items || []).map((ev: any) => (
                <Card key={ev.id} className="p-4 text-xs">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge variant={severityVariant(ev.severity)}>{ev.severity}</Badge>
                        <Badge variant={healthVariant(ev.status)}>{ev.status}</Badge>
                        <Badge variant="purple">{ev.occurrences}x deduplicated</Badge>
                        <span className="font-mono text-slate-400">{ev.groupKey}</span>
                      </div>
                      <h3 className="mt-2 text-sm font-semibold text-slate-100">{ev.title}</h3>
                      <p className="mt-1 text-slate-300">{ev.message}</p>
                      <div className="mt-2 flex flex-wrap items-center gap-4 text-[11px] text-slate-400">
                        <span>First fired: {formatRelativeTime(ev.firstFiredAt)}</span>
                        <span>Last seen: {formatRelativeTime(ev.lastFiredAt)}</span>
                        {ev.incidentId && (
                          <Link
                            href={`/incidents/${ev.incidentId}`}
                            className="font-semibold text-sky-400 hover:underline"
                          >
                            View Linked Incident →
                          </Link>
                        )}
                      </div>
                    </div>

                    {canWrite && ev.status !== 'RESOLVED' && (
                      <div className="flex items-center gap-2">
                        {ev.status === 'FIRING' && (
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => ackMutation.mutate(ev.id)}
                          >
                            Acknowledge
                          </Button>
                        )}
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() => resolveMutation.mutate(ev.id)}
                        >
                          <Check className="h-3.5 w-3.5" /> Resolve
                        </Button>
                      </div>
                    )}
                  </div>
                </Card>
              ))}
            </div>
          </>
        )}

        {tab === 'rules' && (
          <div className="grid gap-4 md:grid-cols-2">
            {(rulesQuery.data?.items || []).map((rule: any) => (
              <Card key={rule.id} className="p-5 text-xs">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="text-sm font-semibold text-slate-100">{rule.name}</div>
                    <div className="mt-0.5 font-mono text-[11px] text-sky-400">
                      {rule.metricName} {rule.operator} {rule.threshold}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <Badge variant={severityVariant(rule.severity)}>{rule.severity}</Badge>
                    <Badge variant={rule.enabled ? 'healthy' : 'default'}>
                      {rule.enabled ? 'ENABLED' : 'PAUSED'}
                    </Badge>
                  </div>
                </div>
                <p className="mt-2 text-slate-400">{rule.description}</p>
                <div className="mt-4 flex items-center justify-between border-t border-slate-800 pt-3 text-[11px] text-slate-400">
                  <span>
                    Window {rule.windowSeconds}s · Cooldown {rule.cooldownSeconds}s
                  </span>
                  {canWrite && (
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() =>
                        toggleRuleMutation.mutate({ id: rule.id, enabled: !rule.enabled })
                      }
                    >
                      {rule.enabled ? 'Disable' : 'Enable'}
                    </Button>
                  )}
                </div>
              </Card>
            ))}
          </div>
        )}

        <Modal
          open={openCreate}
          onClose={() => setOpenCreate(false)}
          title="Create Alert Detection Rule"
          description="Includes automatic fingerprint grouping and cooldown storm protection."
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              createRuleMutation.mutate();
            }}
            className="space-y-4"
          >
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-300">Rule Name</label>
              <Input
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Payment Gateway Latency Breach"
              />
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-300">Rule Type</label>
                <Select
                  className="w-full"
                  value={ruleType}
                  onChange={(e) => setRuleType(e.target.value)}
                >
                  <option value="ERROR_RATE">ERROR_RATE</option>
                  <option value="LATENCY_P95">LATENCY_P95</option>
                  <option value="RESOURCE_USAGE">RESOURCE_USAGE</option>
                  <option value="AVAILABILITY">AVAILABILITY</option>
                  <option value="METRIC_THRESHOLD">METRIC_THRESHOLD</option>
                </Select>
              </div>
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
            </div>
            <div className="grid gap-3 sm:grid-cols-3">
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-300">Metric Name</label>
                <Input
                  required
                  value={metricName}
                  onChange={(e) => setMetricName(e.target.value)}
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-300">Operator</label>
                <Select
                  className="w-full"
                  value={operator}
                  onChange={(e) => setOperator(e.target.value)}
                >
                  <option value="GT">&gt; (Greater Than)</option>
                  <option value="GTE">&gt;=</option>
                  <option value="LT">&lt; (Less Than)</option>
                </Select>
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-300">Threshold</label>
                <Input
                  type="number"
                  step="any"
                  required
                  value={threshold}
                  onChange={(e) => setThreshold(Number(e.target.value))}
                />
              </div>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-300">
                Cooldown Seconds (Storm Protection)
              </label>
              <Input
                type="number"
                min={15}
                value={cooldownSeconds}
                onChange={(e) => setCooldownSeconds(Number(e.target.value))}
              />
            </div>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="ghost" onClick={() => setOpenCreate(false)}>
                Cancel
              </Button>
              <Button type="submit" loading={createRuleMutation.isPending}>
                Create Rule
              </Button>
            </div>
          </form>
        </Modal>
      </div>
    </AppShell>
  );
}
