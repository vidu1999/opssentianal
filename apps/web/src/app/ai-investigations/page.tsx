'use client';

import React from 'react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { ArrowRight, Bot, ShieldAlert } from 'lucide-react';
import { AppShell } from '@/components/layout/app-shell';
import { useAuth } from '@/components/providers';
import { apiFetch, formatRelativeTime } from '@/lib/api';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorState,
  LoadingState,
  severityVariant,
} from '@/components/ui/primitives';

export default function AiInvestigationsIndexPage() {
  const { session } = useAuth();

  const runsQuery = useQuery({
    queryKey: ['ai-investigations', session?.activeOrganisation?.id],
    queryFn: () => apiFetch<{ items: any[] }>('/api/v1/ai-investigations'),
    enabled: Boolean(session),
  });

  const items = runsQuery.data?.items || [];

  return (
    <AppShell>
      <div className="space-y-6">
        <div>
          <h1 className="text-2xl font-bold text-slate-50">AI Root-Cause Investigations</h1>
          <p className="mt-0.5 text-xs text-slate-400">
            Historical ledger of 7-agent evidence-grounded incident investigations (Ollama local inference + deterministic fallback).
          </p>
        </div>

        {runsQuery.isLoading && <LoadingState />}
        {runsQuery.isError && (
          <ErrorState
            message={(runsQuery.error as Error)?.message}
            onRetry={() => void runsQuery.refetch()}
          />
        )}

        {runsQuery.data && items.length === 0 && (
          <EmptyState
            title="No AI investigations recorded yet"
            description="Open any incident in Incident Command and click 'Run 7-Agent AI Investigation'."
          />
        )}

        <div className="space-y-3">
          {items.map((run: any) => (
            <Card key={run.id} className="p-5 text-xs">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="max-w-3xl">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono font-bold text-sky-400">{run.incidentCode}</span>
                    <Badge variant={severityVariant(run.incidentSeverity)}>
                      {run.incidentSeverity}
                    </Badge>
                    <Badge variant="info">
                      <Bot className="h-3 w-3" /> {run.inferenceMode} ({run.modelName})
                    </Badge>
                    {run.promptInjectionDetected && (
                      <Badge variant="critical">
                        <ShieldAlert className="h-3 w-3" /> Prompt Injection Neutralized
                      </Badge>
                    )}
                  </div>
                  <h3 className="mt-2 text-sm font-semibold text-slate-100">
                    {run.incidentTitle}
                  </h3>
                  <p className="mt-1 text-slate-300">{run.executiveSummary}</p>
                  <div className="mt-2 text-[11px] text-slate-400">
                    Confidence {(run.confidenceScore * 100).toFixed(0)}% · Duration{' '}
                    {run.durationMs} ms · Completed {formatRelativeTime(run.completedAt)}
                  </div>
                </div>
                <Link href={`/incidents/${run.incidentId}/ai-report`}>
                  <Button size="sm" variant="outline">
                    Full Report <ArrowRight className="h-3.5 w-3.5" />
                  </Button>
                </Link>
              </div>
            </Card>
          ))}
        </div>
      </div>
    </AppShell>
  );
}
