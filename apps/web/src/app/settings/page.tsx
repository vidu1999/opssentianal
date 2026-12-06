'use client';

import React, { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Bot, Save } from 'lucide-react';
import { AppShell } from '@/components/layout/app-shell';
import { useAuth } from '@/components/providers';
import { apiFetch } from '@/lib/api';
import {
  Badge,
  Button,
  Card,
  ErrorState,
  Input,
  LoadingState,
  Select,
} from '@/components/ui/primitives';

export default function SettingsPage() {
  const { session, refreshMe } = useAuth();
  const queryClient = useQueryClient();

  const settingsQuery = useQuery({
    queryKey: ['settings', session?.activeOrganisation?.id],
    queryFn: () => apiFetch('/api/v1/settings'),
    enabled: Boolean(session),
  });

  const [orgName, setOrgName] = useState('');
  const [retentionMetricsDays, setRetentionMetricsDays] = useState(14);
  const [retentionLogsDays, setRetentionLogsDays] = useState(7);
  const [retentionTracesDays, setRetentionTracesDays] = useState(7);

  const [emailEnabled, setEmailEnabled] = useState(true);
  const [inAppEnabled, setInAppEnabled] = useState(true);
  const [webhookEnabled, setWebhookEnabled] = useState(false);
  const [webhookUrl, setWebhookUrl] = useState('');
  const [minSeverity, setMinSeverity] = useState('SEV2_HIGH');
  const [savedBanner, setSavedBanner] = useState<string | null>(null);

  useEffect(() => {
    if (!settingsQuery.data) return;
    const { organisation, notifications } = settingsQuery.data;
    setOrgName(organisation.name);
    setRetentionMetricsDays(organisation.retentionMetricsDays);
    setRetentionLogsDays(organisation.retentionLogsDays);
    setRetentionTracesDays(organisation.retentionTracesDays);
    setEmailEnabled(notifications.emailEnabled);
    setInAppEnabled(notifications.inAppEnabled);
    setWebhookEnabled(notifications.webhookEnabled);
    setWebhookUrl(notifications.webhookUrl || '');
    setMinSeverity(notifications.minSeverity);
  }, [settingsQuery.data]);

  const orgMutation = useMutation({
    mutationFn: () =>
      apiFetch('/api/v1/organisations/current', {
        method: 'PATCH',
        body: JSON.stringify({
          name: orgName,
          retentionMetricsDays: Number(retentionMetricsDays),
          retentionLogsDays: Number(retentionLogsDays),
          retentionTracesDays: Number(retentionTracesDays),
        }),
      }),
    onSuccess: async () => {
      setSavedBanner('Organisation & retention policies updated.');
      await refreshMe();
      await queryClient.invalidateQueries({ queryKey: ['settings'] });
    },
  });

  const notifMutation = useMutation({
    mutationFn: () =>
      apiFetch('/api/v1/settings/notifications', {
        method: 'PATCH',
        body: JSON.stringify({
          emailEnabled,
          inAppEnabled,
          webhookEnabled,
          webhookUrl: webhookUrl || null,
          minSeverity,
        }),
      }),
    onSuccess: async () => {
      setSavedBanner('Notification & escalation preferences saved.');
      await queryClient.invalidateQueries({ queryKey: ['settings'] });
    },
  });

  const canWrite = ['PLATFORM_ADMIN', 'ORG_OWNER', 'ORG_ADMIN'].includes(
    session?.activeRole || '',
  );

  return (
    <AppShell>
      <div className="space-y-6">
        <div>
          <h1 className="text-2xl font-bold text-slate-50">Platform & Workspace Settings</h1>
          <p className="mt-0.5 text-xs text-slate-400">
            Configure bounded 16 GB RAM telemetry retention policies, alert notifications, and inspect local Ollama AI status.
          </p>
        </div>

        {savedBanner && (
          <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-3 text-xs text-emerald-200">
            {savedBanner}
          </div>
        )}

        {settingsQuery.isLoading && <LoadingState />}
        {settingsQuery.isError && (
          <ErrorState
            message={(settingsQuery.error as Error)?.message}
            onRetry={() => void settingsQuery.refetch()}
          />
        )}

        {settingsQuery.data && (
          <div className="grid gap-6 lg:grid-cols-2">
            {/* Organisation & Retention */}
            <Card className="p-5">
              <h2 className="text-sm font-semibold text-slate-100">
                Organisation & Telemetry Retention
              </h2>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  orgMutation.mutate();
                }}
                className="mt-4 space-y-4 text-xs"
              >
                <div>
                  <label className="mb-1 block font-medium text-slate-300">Workspace Name</label>
                  <Input
                    disabled={!canWrite}
                    value={orgName}
                    onChange={(e) => setOrgName(e.target.value)}
                  />
                </div>
                <div className="grid gap-3 sm:grid-cols-3">
                  <div>
                    <label className="mb-1 block font-medium text-slate-300">
                      Metrics Retention (Days)
                    </label>
                    <Input
                      type="number"
                      min={1}
                      max={90}
                      disabled={!canWrite}
                      value={retentionMetricsDays}
                      onChange={(e) => setRetentionMetricsDays(Number(e.target.value))}
                    />
                  </div>
                  <div>
                    <label className="mb-1 block font-medium text-slate-300">
                      Logs Retention (Days)
                    </label>
                    <Input
                      type="number"
                      min={1}
                      max={90}
                      disabled={!canWrite}
                      value={retentionLogsDays}
                      onChange={(e) => setRetentionLogsDays(Number(e.target.value))}
                    />
                  </div>
                  <div>
                    <label className="mb-1 block font-medium text-slate-300">
                      Traces Retention (Days)
                    </label>
                    <Input
                      type="number"
                      min={1}
                      max={90}
                      disabled={!canWrite}
                      value={retentionTracesDays}
                      onChange={(e) => setRetentionTracesDays(Number(e.target.value))}
                    />
                  </div>
                </div>
                {canWrite && (
                  <Button type="submit" size="sm" loading={orgMutation.isPending}>
                    <Save className="h-3.5 w-3.5" /> Save Retention Policy
                  </Button>
                )}
              </form>
            </Card>

            {/* Alert Notifications */}
            <Card className="p-5">
              <h2 className="text-sm font-semibold text-slate-100">
                Alert Notification & Escalation Channels
              </h2>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  notifMutation.mutate();
                }}
                className="mt-4 space-y-4 text-xs"
              >
                <div className="flex flex-wrap gap-4">
                  <label className="flex items-center gap-2 text-slate-200">
                    <input
                      type="checkbox"
                      checked={inAppEnabled}
                      onChange={(e) => setInAppEnabled(e.target.checked)}
                    />
                    In-App Real-Time Stream
                  </label>
                  <label className="flex items-center gap-2 text-slate-200">
                    <input
                      type="checkbox"
                      checked={emailEnabled}
                      onChange={(e) => setEmailEnabled(e.target.checked)}
                    />
                    Email Dispatch
                  </label>
                  <label className="flex items-center gap-2 text-slate-200">
                    <input
                      type="checkbox"
                      checked={webhookEnabled}
                      onChange={(e) => setWebhookEnabled(e.target.checked)}
                    />
                    Outbound Webhook
                  </label>
                </div>

                <div className="grid gap-3 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block font-medium text-slate-300">
                      Minimum Alert Severity
                    </label>
                    <Select
                      className="w-full"
                      value={minSeverity}
                      onChange={(e) => setMinSeverity(e.target.value)}
                    >
                      <option value="SEV1_CRITICAL">SEV1_CRITICAL</option>
                      <option value="SEV2_HIGH">SEV2_HIGH</option>
                      <option value="SEV3_MEDIUM">SEV3_MEDIUM</option>
                      <option value="SEV4_LOW">SEV4_LOW</option>
                    </Select>
                  </div>
                  <div>
                    <label className="mb-1 block font-medium text-slate-300">Webhook URL</label>
                    <Input
                      placeholder="https://hooks.example.org/opssentinel"
                      value={webhookUrl}
                      onChange={(e) => setWebhookUrl(e.target.value)}
                    />
                  </div>
                </div>

                {canWrite && (
                  <Button type="submit" size="sm" loading={notifMutation.isPending}>
                    <Save className="h-3.5 w-3.5" /> Save Notification Preferences
                  </Button>
                )}
              </form>
            </Card>

            {/* Local AI / Ollama Runtime Diagnostics */}
            <Card className="p-5 lg:col-span-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="flex items-center gap-2 text-sm font-semibold text-slate-100">
                  <Bot className="h-4 w-4 text-sky-400" /> Local AI Investigation Engine & Ollama Runtime
                </h2>
                <Badge
                  variant={
                    settingsQuery.data.aiEngine.status?.status === 'ok' ? 'healthy' : 'warning'
                  }
                >
                  AI Engine:{' '}
                  {settingsQuery.data.aiEngine.status?.status === 'ok' ? 'ONLINE' : 'FALLBACK'}
                </Badge>
              </div>
              <div className="mt-3 grid gap-3 text-xs md:grid-cols-4">
                <div className="rounded-lg border border-slate-800 bg-[#070B14] p-3">
                  <div className="text-slate-400">FastAPI Service URL</div>
                  <div className="mt-1 font-mono text-slate-200">
                    {settingsQuery.data.aiEngine.serviceUrl}
                  </div>
                </div>
                <div className="rounded-lg border border-slate-800 bg-[#070B14] p-3">
                  <div className="text-slate-400">Configured Local Model</div>
                  <div className="mt-1 font-mono text-sky-400">
                    {settingsQuery.data.aiEngine.configuredModel}
                  </div>
                </div>
                <div className="rounded-lg border border-slate-800 bg-[#070B14] p-3">
                  <div className="text-slate-400">Ollama Daemon</div>
                  <div className="mt-1 font-mono text-slate-200">
                    {settingsQuery.data.aiEngine.status?.ollama?.reachable
                      ? 'Connected (Local GPU/CPU)'
                      : 'Graceful Deterministic Mode'}
                  </div>
                </div>
                <div className="rounded-lg border border-slate-800 bg-[#070B14] p-3">
                  <div className="text-slate-400">Remediation Safety Lock</div>
                  <div className="mt-1 font-mono text-emerald-400">
                    {settingsQuery.data.aiEngine.remediationMode}
                  </div>
                </div>
              </div>
            </Card>
          </div>
        )}
      </div>
    </AppShell>
  );
}
