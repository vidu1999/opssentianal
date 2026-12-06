'use client';

import React from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  ArrowLeft,
  Bot,
  CheckCircle2,
  HelpCircle,
  Lightbulb,
  ShieldAlert,
  ShieldCheck,
  Wrench,
} from 'lucide-react';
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
  severityVariant,
} from '@/components/ui/primitives';

export default function IncidentAiReportPage() {
  const params = useParams<{ id: string }>();
  const incidentId = params?.id || '';
  const { session } = useAuth();
  const queryClient = useQueryClient();

  const reportQuery = useQuery({
    queryKey: ['incident-ai-report', incidentId, session?.activeOrganisation?.id],
    queryFn: () => apiFetch<{ report: any | null }>(`/api/v1/incidents/${incidentId}/ai-report`),
    enabled: Boolean(session && incidentId),
  });

  const rerunMutation = useMutation({
    mutationFn: () =>
      apiFetch(`/api/v1/incidents/${incidentId}/investigate`, { method: 'POST' }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['incident-ai-report', incidentId] });
    },
  });

  const report = reportQuery.data?.report;

  return (
    <AppShell>
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Link
            href={`/incidents/${incidentId}`}
            className="flex items-center gap-1 text-xs text-slate-400 hover:text-sky-400"
          >
            <ArrowLeft className="h-3.5 w-3.5" /> Back to Incident Workspace
          </Link>
          {session?.activeRole !== 'VIEWER' && (
            <Button
              size="sm"
              loading={rerunMutation.isPending}
              onClick={() => rerunMutation.mutate()}
            >
              <Bot className="h-4 w-4" /> Re-run 7-Agent Investigation
            </Button>
          )}
        </div>

        {reportQuery.isLoading && <LoadingState label="Loading structured AI report..." />}
        {reportQuery.isError && (
          <ErrorState
            message={(reportQuery.error as Error)?.message}
            onRetry={() => void reportQuery.refetch()}
          />
        )}

        {reportQuery.data && !report && (
          <EmptyState
            title="No AI Investigation has been executed yet"
            description="Launch the 7-agent orchestrator to analyze metrics, logs, traces, and deployments."
            action={
              <Button
                loading={rerunMutation.isPending}
                onClick={() => rerunMutation.mutate()}
              >
                Run AI Investigation Now
              </Button>
            }
          />
        )}

        {report && (
          <>
            {/* Executive Summary Header */}
            <Card className="p-6">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge variant="info">
                    <Bot className="h-3.5 w-3.5" /> {report.inferenceMode} ({report.modelName})
                  </Badge>
                  <Badge variant={severityVariant(report.incidentSeverity)}>
                    {report.incidentCode} · {report.incidentSeverity}
                  </Badge>
                  <Badge variant={report.promptInjectionDetected ? 'critical' : 'healthy'}>
                    {report.promptInjectionDetected ? (
                      <>
                        <ShieldAlert className="h-3 w-3" /> Untrusted Log Injection Neutralized
                      </>
                    ) : (
                      <>
                        <ShieldCheck className="h-3 w-3" /> Prompt-Injection Scan Clean
                      </>
                    )}
                  </Badge>
                </div>
                <span className="font-mono text-xs text-slate-400">
                  Confidence: {(report.confidenceScore * 100).toFixed(0)}% · {report.durationMs} ms
                </span>
              </div>

              <h1 className="mt-3 text-xl font-bold text-slate-50">
                AI Investigation Report: {report.incidentTitle}
              </h1>
              <p className="mt-2 rounded-lg border border-slate-800 bg-[#070B14] p-3.5 text-sm leading-relaxed text-slate-200">
                {report.executiveSummary}
              </p>

              {report.promptInjectionDetected && (
                <div className="mt-3 rounded-lg border border-rose-500/40 bg-rose-500/10 p-3 text-xs text-rose-200">
                  <strong>Security Notice:</strong> Untrusted directives detected inside telemetry payloads were stripped before reasoning:{' '}
                  {report.promptInjectionNotes.join(', ')}
                </div>
              )}
            </Card>

            {/* 7 Specialist Agents Trace */}
            <Card className="p-5">
              <h2 className="text-sm font-semibold text-slate-100">
                7-Agent Controlled Orchestration Pipeline
              </h2>
              <div className="mt-3 grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
                {report.agentSteps.map((step: any, idx: number) => (
                  <div
                    key={step.agent_id}
                    className="rounded-lg border border-slate-800 bg-[#070B14] p-3 text-xs"
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-mono text-[11px] font-bold text-sky-400">
                        0{idx + 1}
                      </span>
                      <Badge variant="healthy">{step.duration_ms} ms</Badge>
                    </div>
                    <div className="mt-1 font-semibold text-slate-100">{step.agent_name}</div>
                    <p className="mt-1 text-[11px] text-slate-400">{step.summary}</p>
                  </div>
                ))}
              </div>
            </Card>

            {/* Verified Facts vs Ranked Hypotheses */}
            <div className="grid gap-6 lg:grid-cols-2">
              <Card className="p-5">
                <h2 className="flex items-center gap-2 text-sm font-semibold text-emerald-300">
                  <CheckCircle2 className="h-4 w-4" /> Verified Facts (Evidence-Grounded)
                </h2>
                <p className="mt-0.5 text-xs text-slate-400">
                  Every statement below is backed by retrieved telemetry evidence IDs.
                </p>
                <div className="mt-3 space-y-2.5">
                  {report.verifiedFacts.length === 0 ? (
                    <p className="text-xs text-slate-500">
                      No verified anomalies present in queried telemetry window.
                    </p>
                  ) : (
                    report.verifiedFacts.map((fact: any) => (
                      <div
                        key={fact.fact_id}
                        className="rounded-lg border border-emerald-500/20 bg-[#070B14] p-3 text-xs"
                      >
                        <div className="text-slate-200">{fact.statement}</div>
                        <div className="mt-1.5 flex flex-wrap gap-1.5">
                          <Badge>{fact.source_type}</Badge>
                          {fact.evidence_refs.map((ref: string) => (
                            <Badge key={ref} variant="info" className="font-mono">
                              ref:{ref}
                            </Badge>
                          ))}
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </Card>

              <Card className="p-5">
                <h2 className="flex items-center gap-2 text-sm font-semibold text-amber-300">
                  <Lightbulb className="h-4 w-4" /> Ranked Root-Cause Hypotheses
                </h2>
                <p className="mt-0.5 text-xs text-slate-400">
                  Explicitly distinguished from verified facts with confidence & uncertainty bounds.
                </p>
                <div className="mt-3 space-y-3">
                  {report.hypotheses.map((hyp: any) => (
                    <div
                      key={hyp.hypothesis_id}
                      className="rounded-lg border border-amber-500/25 bg-[#070B14] p-3.5 text-xs"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-slate-100">
                          #{hyp.rank} {hyp.title}
                        </span>
                        <Badge variant="warning">
                          {(hyp.confidence * 100).toFixed(0)}% confidence
                        </Badge>
                      </div>
                      <p className="mt-1.5 text-slate-300">{hyp.explanation}</p>
                      {hyp.contradicting_or_missing?.length > 0 && (
                        <div className="mt-2 text-[11px] text-amber-300/90">
                          Missing / Unverified: {hyp.contradicting_or_missing.join('; ')}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </Card>
            </div>

            {/* Observed Evidence & Recommendations */}
            <div className="grid gap-6 lg:grid-cols-2">
              <Card className="p-5">
                <h2 className="text-sm font-semibold text-slate-100">
                  Retrieved Telemetry Evidence ({report.observedEvidence.length})
                </h2>
                <div className="mt-3 max-h-80 space-y-2 overflow-y-auto">
                  {report.observedEvidence.map((ev: any) => (
                    <div
                      key={ev.id}
                      className="rounded-lg border border-slate-800 bg-[#070B14] p-3 text-xs"
                    >
                      <div className="flex items-center justify-between">
                        <Badge variant="info" className="font-mono">
                          {ev.evidenceId} · {ev.evidenceType}
                        </Badge>
                        <span className="font-mono text-[11px] text-slate-400">
                          {ev.serviceName}
                        </span>
                      </div>
                      <div className="mt-1.5 font-mono text-slate-200">{ev.summary}</div>
                    </div>
                  ))}
                </div>
              </Card>

              <div className="space-y-4">
                <Card className="p-5">
                  <div className="flex items-center justify-between">
                    <h2 className="flex items-center gap-2 text-sm font-semibold text-sky-300">
                      <Wrench className="h-4 w-4" /> Recommended Actions & Safeguards
                    </h2>
                    <Link href="/remediation">
                      <Button size="sm">Open Approval Queue →</Button>
                    </Link>
                  </div>
                  <div className="mt-3 space-y-2.5">
                    {report.recommendations.map((rec: any) => (
                      <div
                        key={rec.id}
                        className="rounded-lg border border-slate-800 bg-[#070B14] p-3 text-xs"
                      >
                        <div className="flex items-center justify-between">
                          <Badge variant={rec.category === 'REMEDIATION_ACTION' ? 'warning' : 'default'}>
                            {rec.category}
                          </Badge>
                          <Badge>Risk: {rec.riskLevel}</Badge>
                        </div>
                        <div className="mt-1.5 font-semibold text-slate-100">{rec.title}</div>
                        <p className="mt-1 text-slate-400">{rec.rationale}</p>
                        {rec.actionType && (
                          <div className="mt-2 font-mono text-[11px] text-sky-400">
                            Allowlisted Action: {rec.actionType} (Requires Admin Human Approval)
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                </Card>

                <Card className="p-5">
                  <h2 className="flex items-center gap-2 text-sm font-semibold text-slate-200">
                    <HelpCircle className="h-4 w-4 text-slate-400" /> Unknown / Missing Evidence
                  </h2>
                  <ul className="mt-2 list-disc space-y-1 pl-5 text-xs text-slate-400">
                    {report.unknownInformation.map((u: string, i: number) => (
                      <li key={i}>{u}</li>
                    ))}
                  </ul>
                </Card>
              </div>
            </div>
          </>
        )}
      </div>
    </AppShell>
  );
}
