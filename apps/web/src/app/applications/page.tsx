'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Boxes, Check, Copy, KeyRound, Plus } from 'lucide-react';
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
  Textarea,
  healthVariant,
} from '@/components/ui/primitives';

export default function ApplicationsPage() {
  const { session } = useAuth();
  const queryClient = useQueryClient();
  const [search, setSearch] = useState('');
  const [openCreate, setOpenCreate] = useState(false);
  const [createdKeyReveal, setCreatedKeyReveal] = useState<{
    appName: string;
    plainKey: string;
  } | null>(null);
  const [copied, setCopied] = useState(false);

  const [name, setName] = useState('');
  const [language, setLanguage] = useState('TypeScript');
  const [framework, setFramework] = useState('NestJS / Node.js');
  const [ownerTeam, setOwnerTeam] = useState('Platform Engineering');
  const [description, setDescription] = useState('');
  const [formErr, setFormErr] = useState<string | null>(null);

  const appsQuery = useQuery({
    queryKey: ['applications', session?.activeOrganisation?.id],
    queryFn: () => apiFetch<{ items: any[] }>('/api/v1/applications'),
    enabled: Boolean(session),
  });

  const createMutation = useMutation({
    mutationFn: () =>
      apiFetch('/api/v1/applications', {
        method: 'POST',
        body: JSON.stringify({
          name,
          language,
          framework,
          ownerTeam,
          description,
          environments: ['production', 'staging'],
        }),
      }),
    onSuccess: async (res: any) => {
      setOpenCreate(false);
      setName('');
      setDescription('');
      setFormErr(null);
      if (res.initialPlainIngestionKey) {
        setCreatedKeyReveal({
          appName: res.name,
          plainKey: res.initialPlainIngestionKey,
        });
      }
      await queryClient.invalidateQueries({ queryKey: ['applications'] });
    },
    onError: (err: any) => setFormErr(err?.message || 'Failed to register application'),
  });

  const filtered = (appsQuery.data?.items || []).filter(
    (a) =>
      a.name.toLowerCase().includes(search.toLowerCase()) ||
      a.slug.toLowerCase().includes(search.toLowerCase()) ||
      a.ownerTeam.toLowerCase().includes(search.toLowerCase()),
  );

  return (
    <AppShell>
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold text-slate-50">Application Registry</h1>
            <p className="mt-0.5 text-xs text-slate-400">
              Register monitored services, manage environments, and govern OpenTelemetry ingestion credentials.
            </p>
          </div>
          {session?.activeRole !== 'VIEWER' && (
            <Button onClick={() => setOpenCreate(true)}>
              <Plus className="h-4 w-4" /> Register Application
            </Button>
          )}
        </div>

        {createdKeyReveal && (
          <Card className="border-emerald-500/40 bg-emerald-500/5 p-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="flex items-center gap-2 text-sm font-semibold text-emerald-300">
                  <KeyRound className="h-4 w-4" />
                  One-Time Ingestion Key for {createdKeyReveal.appName}
                </div>
                <p className="mt-1 text-xs text-slate-300">
                  Copy and store this server-side secret now. Only its SHA-256 hash is stored in OpsSentinel; it cannot be retrieved again.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <code className="rounded bg-[#070B14] px-3 py-1.5 font-mono text-xs text-emerald-300 border border-emerald-500/30">
                  {createdKeyReveal.plainKey}
                </code>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => {
                    void navigator.clipboard?.writeText(createdKeyReveal.plainKey);
                    setCopied(true);
                    setTimeout(() => setCopied(false), 2000);
                  }}
                >
                  {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                  {copied ? 'Copied' : 'Copy'}
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => setCreatedKeyReveal(null)}
                >
                  Dismiss
                </Button>
              </div>
            </div>
          </Card>
        )}

        <div className="max-w-sm">
          <Input
            placeholder="Filter by name, slug, or owning team..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>

        {appsQuery.isLoading && <LoadingState />}
        {appsQuery.isError && (
          <ErrorState
            message={(appsQuery.error as Error)?.message}
            onRetry={() => void appsQuery.refetch()}
          />
        )}

        {appsQuery.data && filtered.length === 0 && (
          <EmptyState
            title="No applications matched"
            description="Register a service to start collecting OpenTelemetry metrics, structured logs, and traces."
          />
        )}

        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {filtered.map((app) => (
            <Card key={app.id} className="flex flex-col justify-between p-5 hover:border-slate-700">
              <div>
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    <div className="rounded-lg border border-slate-700 bg-slate-800/70 p-2 text-sky-400">
                      <Boxes className="h-4 w-4" />
                    </div>
                    <div>
                      <Link
                        href={`/applications/${app.id}`}
                        className="text-sm font-semibold text-slate-100 hover:text-sky-400 hover:underline"
                      >
                        {app.name}
                      </Link>
                      <div className="font-mono text-[11px] text-slate-500">{app.slug}</div>
                    </div>
                  </div>
                  <Badge variant={healthVariant(app.connectionStatus)}>
                    {app.connectionStatus}
                  </Badge>
                </div>

                <p className="mt-3 line-clamp-2 text-xs text-slate-400">
                  {app.description || 'Monitored microservice'}
                </p>

                <div className="mt-4 flex flex-wrap gap-1.5">
                  <Badge>{app.language}</Badge>
                  <Badge>{app.framework}</Badge>
                  <Badge variant="info">{app.ownerTeam}</Badge>
                </div>

                <div className="mt-4 space-y-1.5 border-t border-slate-800/80 pt-3">
                  {app.environments.map((env: any) => (
                    <div key={env.id} className="flex items-center justify-between text-xs">
                      <span className="font-mono text-slate-300">
                        {env.name} ({env.currentVersion})
                      </span>
                      <Badge variant={healthVariant(env.healthStatus)}>{env.healthStatus}</Badge>
                    </div>
                  ))}
                </div>
              </div>

              <div className="mt-4 flex items-center justify-between border-t border-slate-800/80 pt-3 text-xs text-slate-400">
                <span>Last seen: {formatRelativeTime(app.lastTelemetryAt)}</span>
                <Link
                  href={`/applications/${app.id}`}
                  className="font-medium text-sky-400 hover:underline"
                >
                  Configure & SDK →
                </Link>
              </div>
            </Card>
          ))}
        </div>

        <Modal
          open={openCreate}
          onClose={() => setOpenCreate(false)}
          title="Register Monitored Application"
          description="Generates an isolated service identifier, environments, and a hashed server-side ingestion key."
        >
          {formErr && (
            <div className="mb-3 rounded-lg border border-rose-500/40 bg-rose-500/10 p-2.5 text-xs text-rose-200">
              {formErr}
            </div>
          )}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              createMutation.mutate();
            }}
            className="space-y-4"
          >
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-300">
                Application Name
              </label>
              <Input
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Order Fulfillment API"
              />
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-300">Language</label>
                <Input value={language} onChange={(e) => setLanguage(e.target.value)} />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-300">Framework</label>
                <Input value={framework} onChange={(e) => setFramework(e.target.value)} />
              </div>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-300">Owning Team</label>
              <Input value={ownerTeam} onChange={(e) => setOwnerTeam(e.target.value)} />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-300">Description</label>
              <Textarea
                rows={2}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Core service responsibilities and SLO tier..."
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="ghost" onClick={() => setOpenCreate(false)}>
                Cancel
              </Button>
              <Button type="submit" loading={createMutation.isPending}>
                Register & Generate Key
              </Button>
            </div>
          </form>
        </Modal>
      </div>
    </AppShell>
  );
}
