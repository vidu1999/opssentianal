'use client';

import React, { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Building2, CheckCircle2, Rocket } from 'lucide-react';
import { AppShell } from '@/components/layout/app-shell';
import { useAuth } from '@/components/providers';
import { apiFetch } from '@/lib/api';
import { Badge, Button, Card, Input } from '@/components/ui/primitives';

export default function OnboardingPage() {
  const router = useRouter();
  const { session, switchOrganisation } = useAuth();
  const [name, setName] = useState('');
  const [slug, setSlug] = useState('');
  const [telemetryRetentionDays, setTelemetryRetentionDays] = useState(7);
  const [logRetentionDays, setLogRetentionDays] = useState(14);
  const [traceRetentionDays, setTraceRetentionDays] = useState(7);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const created = await apiFetch<{ id: string }>('/api/v1/organisations', {
        method: 'POST',
        body: JSON.stringify({
          name,
          slug: slug || undefined,
          telemetryRetentionDays: Number(telemetryRetentionDays),
          logRetentionDays: Number(logRetentionDays),
          traceRetentionDays: Number(traceRetentionDays),
        }),
      });
      await switchOrganisation(created.id);
      router.push('/applications');
    } catch (err: any) {
      setError(err?.message || 'Could not create organisation');
    } finally {
      setLoading(false);
    }
  };

  return (
    <AppShell>
      <div className="mx-auto max-w-3xl space-y-6">
        <div>
          <Badge variant="info">Tenant Onboarding</Badge>
          <h1 className="mt-2 text-2xl font-bold text-slate-50">
            Organisation Onboarding & Isolation Setup
          </h1>
          <p className="mt-1 text-sm text-slate-400">
            Create a new tenant-isolated organisation or continue inside your active workspace (
            <strong className="text-slate-200">{session?.activeOrganisation?.name}</strong>).
          </p>
        </div>

        <div className="grid gap-4 md:grid-cols-3">
          {[
            {
              step: '01',
              title: 'Tenant Boundary',
              desc: 'Every metric, log, trace, alert, and audit record is isolated by organisation_id.',
            },
            {
              step: '02',
              title: 'Retention Controls',
              desc: 'Resource-conscious retention windows keep local 16 GB RAM workstations fast.',
            },
            {
              step: '03',
              title: 'OTel SDK Keys',
              desc: 'Register applications and generate SHA-256 hashed ingestion keys.',
            },
          ].map((item) => (
            <Card key={item.step} className="p-4">
              <div className="font-mono text-xs font-bold text-sky-400">STEP {item.step}</div>
              <div className="mt-1 text-sm font-semibold text-slate-100">{item.title}</div>
              <p className="mt-1 text-xs text-slate-400">{item.desc}</p>
            </Card>
          ))}
        </div>

        <Card className="p-6">
          <div className="flex items-center gap-2 text-base font-semibold text-slate-100">
            <Building2 className="h-5 w-5 text-sky-400" />
            <span>Create New Multi-Tenant Organisation</span>
          </div>

          {error && (
            <div className="mt-4 rounded-lg border border-rose-500/40 bg-rose-500/10 p-3 text-xs text-rose-200">
              {error}
            </div>
          )}

          <form onSubmit={handleCreate} className="mt-4 space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-300">
                  Organisation Name
                </label>
                <Input
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Cloud Reliability Guild"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-300">
                  URL Slug (optional)
                </label>
                <Input
                  value={slug}
                  onChange={(e) => setSlug(e.target.value)}
                  placeholder="cloud-reliability"
                />
              </div>
            </div>

            <div className="grid gap-4 sm:grid-cols-3">
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-300">
                  Metrics Retention (days)
                </label>
                <Input
                  type="number"
                  min={1}
                  max={90}
                  value={telemetryRetentionDays}
                  onChange={(e) => setTelemetryRetentionDays(Number(e.target.value))}
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-300">
                  Logs Retention (days)
                </label>
                <Input
                  type="number"
                  min={1}
                  max={90}
                  value={logRetentionDays}
                  onChange={(e) => setLogRetentionDays(Number(e.target.value))}
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-300">
                  Traces Retention (days)
                </label>
                <Input
                  type="number"
                  min={1}
                  max={90}
                  value={traceRetentionDays}
                  onChange={(e) => setTraceRetentionDays(Number(e.target.value))}
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => router.push('/dashboard')}
              >
                <CheckCircle2 className="h-4 w-4 text-emerald-400" />
                Continue with Current Workspace
              </Button>
              <Button type="submit" loading={loading}>
                <Rocket className="h-4 w-4" />
                Provision Organisation
              </Button>
            </div>
          </form>
        </Card>
      </div>
    </AppShell>
  );
}
