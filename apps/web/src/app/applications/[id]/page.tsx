'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Code2, Copy, KeyRound, Plus, Rocket, Trash2 } from 'lucide-react';
import { AppShell } from '@/components/layout/app-shell';
import { useAuth } from '@/components/providers';
import { apiFetch, formatRelativeTime } from '@/lib/api';
import {
  Badge,
  Button,
  Card,
  ErrorState,
  Input,
  LoadingState,
  Modal,
  Select,
  healthVariant,
} from '@/components/ui/primitives';

export default function ApplicationDetailPage() {
  const params = useParams<{ id: string }>();
  const appId = params?.id || '';
  const { session } = useAuth();
  const queryClient = useQueryClient();

  const [newKeyName, setNewKeyName] = useState('');
  const [revealedKey, setRevealedKey] = useState<string | null>(null);
  const [openDeploy, setOpenDeploy] = useState(false);
  const [depEnvId, setDepEnvId] = useState('');
  const [depVersion, setDepVersion] = useState('v2.5.0');
  const [depSha, setDepSha] = useState('a7d91e2');
  const [depChangelog, setDepChangelog] = useState('');

  const detailQuery = useQuery({
    queryKey: ['application-detail', appId, session?.activeOrganisation?.id],
    queryFn: () => apiFetch(`/api/v1/applications/${appId}`),
    enabled: Boolean(session && appId),
  });

  const createKeyMutation = useMutation({
    mutationFn: () =>
      apiFetch(`/api/v1/applications/${appId}/credentials`, {
        method: 'POST',
        body: JSON.stringify({
          name: newKeyName || 'ci-ingestion-key',
          scopes: ['metrics:write', 'logs:write', 'traces:write', 'infra:write'],
        }),
      }),
    onSuccess: async (res: any) => {
      setNewKeyName('');
      setRevealedKey(res.plainKey);
      await queryClient.invalidateQueries({ queryKey: ['application-detail', appId] });
    },
  });

  const revokeKeyMutation = useMutation({
    mutationFn: (credId: string) =>
      apiFetch(`/api/v1/applications/${appId}/credentials/${credId}`, {
        method: 'DELETE',
      }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['application-detail', appId] });
    },
  });

  const deployMutation = useMutation({
    mutationFn: () =>
      apiFetch(`/api/v1/applications/${appId}/deployments`, {
        method: 'POST',
        body: JSON.stringify({
          environmentId: depEnvId || detailQuery.data?.environments?.[0]?.id,
          version: depVersion,
          gitSha: depSha,
          changelog: depChangelog,
          triggeredBy: session?.user.fullName || 'Manual Release',
        }),
      }),
    onSuccess: async () => {
      setOpenDeploy(false);
      setDepChangelog('');
      await queryClient.invalidateQueries({ queryKey: ['application-detail', appId] });
    },
  });

  const app = detailQuery.data;
  const canManageCreds = ['PLATFORM_ADMIN', 'ORG_OWNER', 'ORG_ADMIN'].includes(
    session?.activeRole || '',
  );

  return (
    <AppShell>
      <div className="space-y-6">
        <div className="flex items-center gap-2 text-xs text-slate-400">
          <Link href="/applications" className="flex items-center gap-1 hover:text-sky-400">
            <ArrowLeft className="h-3.5 w-3.5" /> Back to Application Registry
          </Link>
        </div>

        {detailQuery.isLoading && <LoadingState />}
        {detailQuery.isError && (
          <ErrorState
            message={(detailQuery.error as Error)?.message}
            onRetry={() => void detailQuery.refetch()}
          />
        )}

        {app && (
          <>
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div>
                <div className="flex items-center gap-3">
                  <h1 className="text-2xl font-bold text-slate-50">{app.name}</h1>
                  <Badge variant={healthVariant(app.connectionStatus)}>
                    {app.connectionStatus}
                  </Badge>
                </div>
                <p className="mt-1 text-xs text-slate-400">
                  Slug: <code className="font-mono text-slate-200">{app.slug}</code> · Namespace:{' '}
                  <code className="font-mono text-slate-200">{app.serviceNamespace}</code> · Team:{' '}
                  {app.ownerTeam}
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <Link href={`/logs?serviceName=${app.slug}`}>
                  <Button variant="outline" size="sm">
                    View Logs
                  </Button>
                </Link>
                <Link href={`/traces?serviceName=${app.slug}`}>
                  <Button variant="outline" size="sm">
                    View Traces
                  </Button>
                </Link>
                {session?.activeRole !== 'VIEWER' && (
                  <Button size="sm" onClick={() => setOpenDeploy(true)}>
                    <Rocket className="h-3.5 w-3.5" /> Record Deployment
                  </Button>
                )}
              </div>
            </div>

            {/* Environments & Deployments */}
            <div className="grid gap-6 lg:grid-cols-2">
              <Card className="p-5">
                <h2 className="text-sm font-semibold text-slate-100">Environments</h2>
                <div className="mt-3 space-y-2.5">
                  {app.environments.map((env: any) => (
                    <div
                      key={env.id}
                      className="flex items-center justify-between rounded-lg border border-slate-800 bg-[#070B14] p-3 text-xs"
                    >
                      <div>
                        <div className="font-semibold text-slate-100">{env.name}</div>
                        <div className="font-mono text-[11px] text-slate-400">
                          Region: {env.region} · Release: {env.currentVersion}
                        </div>
                      </div>
                      <Badge variant={healthVariant(env.healthStatus)}>{env.healthStatus}</Badge>
                    </div>
                  ))}
                </div>
              </Card>

              <Card className="p-5">
                <h2 className="text-sm font-semibold text-slate-100">Recent Deployments</h2>
                <div className="mt-3 space-y-2.5">
                  {app.deployments.length === 0 ? (
                    <p className="py-4 text-xs text-slate-500">No deployment events recorded.</p>
                  ) : (
                    app.deployments.map((d: any) => (
                      <div
                        key={d.id}
                        className="rounded-lg border border-slate-800 bg-[#070B14] p-3 text-xs"
                      >
                        <div className="flex items-center justify-between">
                          <span className="font-mono font-semibold text-sky-400">
                            {d.version} ({d.gitSha})
                          </span>
                          <span className="text-slate-400">{formatRelativeTime(d.deployedAt)}</span>
                        </div>
                        <div className="mt-1 text-slate-300">
                          {d.changelog || 'Standard release'}
                        </div>
                        <div className="mt-1 text-[11px] text-slate-500">By {d.triggeredBy}</div>
                      </div>
                    ))
                  )}
                </div>
              </Card>
            </div>

            {/* Ingestion Credentials */}
            <Card className="p-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="flex items-center gap-2 text-sm font-semibold text-slate-100">
                    <KeyRound className="h-4 w-4 text-sky-400" /> Server-Side Ingestion Credentials
                  </h2>
                  <p className="mt-0.5 text-xs text-slate-400">
                    SHA-256 hashed API keys. Never embed ingestion credentials in browser bundles.
                  </p>
                </div>
                {canManageCreds && (
                  <div className="flex items-center gap-2">
                    <Input
                      className="w-48 text-xs"
                      placeholder="Key label (e.g. prod-otel)"
                      value={newKeyName}
                      onChange={(e) => setNewKeyName(e.target.value)}
                    />
                    <Button
                      size="sm"
                      loading={createKeyMutation.isPending}
                      onClick={() => createKeyMutation.mutate()}
                    >
                      <Plus className="h-3.5 w-3.5" /> Create Key
                    </Button>
                  </div>
                )}
              </div>

              {revealedKey && (
                <div className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-emerald-500/40 bg-emerald-500/10 p-3 text-xs">
                  <div>
                    <strong className="text-emerald-300">New Plaintext Secret (copy once):</strong>{' '}
                    <code className="ml-2 font-mono text-emerald-200">{revealedKey}</code>
                  </div>
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => void navigator.clipboard?.writeText(revealedKey)}
                  >
                    <Copy className="h-3.5 w-3.5" /> Copy
                  </Button>
                </div>
              )}

              <div className="mt-4 overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-slate-800 text-slate-400">
                    <tr>
                      <th className="pb-2 font-medium">Name</th>
                      <th className="pb-2 font-medium">Prefix</th>
                      <th className="pb-2 font-medium">Scopes</th>
                      <th className="pb-2 font-medium">Last Used</th>
                      <th className="pb-2 font-medium">Status</th>
                      <th className="pb-2 font-medium">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/70">
                    {app.credentials.map((cred: any) => (
                      <tr key={cred.id}>
                        <td className="py-2.5 font-medium text-slate-200">{cred.name}</td>
                        <td className="py-2.5 font-mono text-slate-400">{cred.keyPrefix}••••</td>
                        <td className="py-2.5 text-slate-300">{cred.scopes.join(', ')}</td>
                        <td className="py-2.5 text-slate-400">
                          {formatRelativeTime(cred.lastUsedAt)}
                        </td>
                        <td className="py-2.5">
                          <Badge variant={cred.revokedAt ? 'critical' : 'healthy'}>
                            {cred.revokedAt ? 'REVOKED' : 'ACTIVE'}
                          </Badge>
                        </td>
                        <td className="py-2.5">
                          {canManageCreds && !cred.revokedAt && (
                            <Button
                              size="sm"
                              variant="danger"
                              onClick={() => revokeKeyMutation.mutate(cred.id)}
                            >
                              <Trash2 className="h-3 w-3" /> Revoke
                            </Button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>

            {/* OpenTelemetry & SDK Integration Snippets */}
            <Card className="p-5">
              <h2 className="flex items-center gap-2 text-sm font-semibold text-slate-100">
                <Code2 className="h-4 w-4 text-sky-400" /> OpenTelemetry & SDK Integration Guide
              </h2>
              <div className="mt-4 grid gap-4 lg:grid-cols-2">
                <div>
                  <div className="mb-1.5 text-xs font-medium text-slate-300">
                    TypeScript / Node.js SDK
                  </div>
                  <pre className="overflow-x-auto rounded-lg border border-slate-800 bg-[#070B14] p-3 font-mono text-[11px] text-slate-300">
                    {app.integrationInstructions.nodeSdk}
                  </pre>
                </div>
                <div className="space-y-4">
                  <div>
                    <div className="mb-1.5 text-xs font-medium text-slate-300">
                      OpenTelemetry Standard Env Vars
                    </div>
                    <pre className="overflow-x-auto rounded-lg border border-slate-800 bg-[#070B14] p-3 font-mono text-[11px] text-slate-300">
                      {app.integrationInstructions.openTelemetryEnv}
                    </pre>
                  </div>
                  <div>
                    <div className="mb-1.5 text-xs font-medium text-slate-300">
                      HTTP Ingestion Verification (cURL)
                    </div>
                    <pre className="overflow-x-auto rounded-lg border border-slate-800 bg-[#070B14] p-3 font-mono text-[11px] text-slate-300">
                      {app.integrationInstructions.curlExample}
                    </pre>
                  </div>
                </div>
              </div>
            </Card>

            <Modal
              open={openDeploy}
              onClose={() => setOpenDeploy(false)}
              title="Record Deployment Event"
              description="Tracked by the AI Investigation Engine when correlating incidents against code changes."
            >
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  deployMutation.mutate();
                }}
                className="space-y-4"
              >
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-300">
                    Environment
                  </label>
                  <Select
                    className="w-full"
                    value={depEnvId || app.environments[0]?.id || ''}
                    onChange={(e) => setDepEnvId(e.target.value)}
                  >
                    {app.environments.map((env: any) => (
                      <option key={env.id} value={env.id}>
                        {env.name}
                      </option>
                    ))}
                  </Select>
                </div>
                <div className="grid gap-3 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-300">Version</label>
                    <Input
                      required
                      value={depVersion}
                      onChange={(e) => setDepVersion(e.target.value)}
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-300">Git SHA</label>
                    <Input required value={depSha} onChange={(e) => setDepSha(e.target.value)} />
                  </div>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-300">Changelog</label>
                  <Input
                    value={depChangelog}
                    onChange={(e) => setDepChangelog(e.target.value)}
                    placeholder="Updated connection pool max_lifetime..."
                  />
                </div>
                <div className="flex justify-end gap-2">
                  <Button type="button" variant="ghost" onClick={() => setOpenDeploy(false)}>
                    Cancel
                  </Button>
                  <Button type="submit" loading={deployMutation.isPending}>
                    Save Deployment
                  </Button>
                </div>
              </form>
            </Modal>
          </>
        )}
      </div>
    </AppShell>
  );
}
