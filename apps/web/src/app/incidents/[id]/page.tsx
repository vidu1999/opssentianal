'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowLeft,
  Bot,
  CheckCircle2,
  FileText,
  GitFork,
  MessageSquarePlus,
  UserPlus,
  Wrench,
} from 'lucide-react';
import { AppShell } from '@/components/layout/app-shell';
import { useAuth } from '@/components/providers';
import { apiFetch, formatDurationSeconds } from '@/lib/api';
import {
  Badge,
  Button,
  Card,
  ErrorState,
  LoadingState,
  Select,
  Textarea,
  healthVariant,
  severityVariant,
} from '@/components/ui/primitives';

export default function IncidentWorkspacePage() {
  const params = useParams<{ id: string }>();
  const incidentId = params?.id || '';
  const router = useRouter();
  const { session } = useAuth();
  const queryClient = useQueryClient();

  const [note, setNote] = useState('');
  const [resolutionNotes, setResolutionNotes] = useState('');
  const [assigneeId, setAssigneeId] = useState('');

  const detailQuery = useQuery({
    queryKey: ['incident-detail', incidentId, session?.activeOrganisation?.id],
    queryFn: () => apiFetch(`/api/v1/incidents/${incidentId}`),
    enabled: Boolean(session && incidentId),
    refetchInterval: 8000,
  });

  const teamQuery = useQuery({
    queryKey: ['team', session?.activeOrganisation?.id],
    queryFn: () => apiFetch<{ members: any[] }>('/api/v1/team'),
    enabled: Boolean(session),
  });

  const updateMutation = useMutation({
    mutationFn: (payload: Record<string, unknown>) =>
      apiFetch(`/api/v1/incidents/${incidentId}`, {
        method: 'PATCH',
        body: JSON.stringify(payload),
      }),
    onSuccess: async () => {
      setResolutionNotes('');
      await queryClient.invalidateQueries({ queryKey: ['incident-detail', incidentId] });
      await queryClient.invalidateQueries({ queryKey: ['incidents'] });
    },
  });

  const noteMutation = useMutation({
    mutationFn: () =>
      apiFetch(`/api/v1/incidents/${incidentId}/notes`, {
        method: 'POST',
        body: JSON.stringify({ note }),
      }),
    onSuccess: async () => {
      setNote('');
      await queryClient.invalidateQueries({ queryKey: ['incident-detail', incidentId] });
    },
  });

  const assignMutation = useMutation({
    mutationFn: (userId: string) =>
      apiFetch(`/api/v1/incidents/${incidentId}/assignments`, {
        method: 'POST',
        body: JSON.stringify({ assigneeUserId: userId, role: 'INVESTIGATOR' }),
      }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['incident-detail', incidentId] });
    },
  });

  const aiInvestigateMutation = useMutation({
    mutationFn: () =>
      apiFetch(`/api/v1/incidents/${incidentId}/investigate`, { method: 'POST' }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['incident-detail', incidentId] });
      router.push(`/incidents/${incidentId}/ai-report`);
    },
  });

  const inc = detailQuery.data;
  const canWrite = session?.activeRole !== 'VIEWER';

  return (
    <AppShell>
      <div className="space-y-6">
        <div className="flex items-center justify-between text-xs text-slate-400">
          <Link href="/incidents" className="flex items-center gap-1 hover:text-sky-400">
            <ArrowLeft className="h-3.5 w-3.5" /> Back to Incident Command
          </Link>
          {inc?.investigations?.length > 0 && (
            <Link
              href={`/incidents/${incidentId}/ai-report`}
              className="flex items-center gap-1.5 font-semibold text-sky-400 hover:underline"
            >
              <FileText className="h-3.5 w-3.5" /> View Latest 7-Agent AI Investigation Report →
            </Link>
          )}
        </div>

        {detailQuery.isLoading && <LoadingState />}
        {detailQuery.isError && (
          <ErrorState
            message={(detailQuery.error as Error)?.message}
            onRetry={() => void detailQuery.refetch()}
          />
        )}

        {inc && (
          <>
            {/* War-Room Command Header */}
            <Card className="p-5">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-sm font-bold text-sky-400">{inc.code}</span>
                    <Badge variant={severityVariant(inc.severity)}>{inc.severity}</Badge>
                    <Badge variant={healthVariant(inc.status)}>{inc.status}</Badge>
                    <Badge>{inc.applicationSlug}</Badge>
                  </div>
                  <h1 className="mt-2 text-xl font-bold text-slate-50">{inc.title}</h1>
                  <p className="mt-1 text-xs text-slate-300">{inc.summary}</p>
                  <div className="mt-3 flex flex-wrap items-center gap-4 text-[11px] text-slate-400">
                    <span>Detected: {new Date(inc.detectedAt).toLocaleString()}</span>
                    <span>MTTA: {formatDurationSeconds(inc.mttaSeconds)}</span>
                    <span>MTTR: {formatDurationSeconds(inc.mttrSeconds)}</span>
                  </div>
                </div>

                {canWrite && (
                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      loading={aiInvestigateMutation.isPending}
                      onClick={() => aiInvestigateMutation.mutate()}
                    >
                      <Bot className="h-4 w-4" /> Run 7-Agent AI Investigation
                    </Button>
                    {inc.status === 'OPEN' && (
                      <Button
                        variant="secondary"
                        onClick={() => updateMutation.mutate({ status: 'ACKNOWLEDGED' })}
                      >
                        Acknowledge
                      </Button>
                    )}
                    {inc.status !== 'RESOLVED' && (
                      <Button
                        variant="outline"
                        onClick={() =>
                          updateMutation.mutate({
                            status: 'RESOLVED',
                            resolutionNotes:
                              resolutionNotes || 'Verified telemetry recovery in workspace.',
                          })
                        }
                      >
                        <CheckCircle2 className="h-4 w-4 text-emerald-400" /> Mark Resolved
                      </Button>
                    )}
                  </div>
                )}
              </div>

              {/* Assignments Bar */}
              <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-slate-800 pt-3 text-xs">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-slate-400">Responders:</span>
                  {inc.assignments.length === 0 ? (
                    <span className="text-slate-500">Unassigned</span>
                  ) : (
                    inc.assignments.map((a: any) => (
                      <Badge key={a.id} variant="info">
                        {a.fullName} ({a.role})
                      </Badge>
                    ))
                  )}
                </div>

                {canWrite && (
                  <div className="flex items-center gap-2">
                    <Select
                      className="h-8 text-xs"
                      value={assigneeId}
                      onChange={(e) => setAssigneeId(e.target.value)}
                    >
                      <option value="">Assign responder...</option>
                      {(teamQuery.data?.members || []).map((m: any) => (
                        <option key={m.userId} value={m.userId}>
                          {m.fullName} ({m.role})
                        </option>
                      ))}
                    </Select>
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={!assigneeId}
                      onClick={() => assignMutation.mutate(assigneeId)}
                    >
                      <UserPlus className="h-3.5 w-3.5" /> Assign
                    </Button>
                  </div>
                )}
              </div>
            </Card>

            {/* Main 2-Column Workspace */}
            <div className="grid gap-6 lg:grid-cols-12">
              {/* Timeline & Investigation Notes */}
              <div className="space-y-4 lg:col-span-7">
                <Card className="p-5">
                  <h2 className="text-sm font-semibold text-slate-100">
                    Incident Timeline & Audit Chronology
                  </h2>
                  <div className="mt-4 space-y-3">
                    {inc.timeline.map((ev: any) => (
                      <div
                        key={ev.id}
                        className="rounded-lg border border-slate-800 bg-[#070B14] p-3 text-xs"
                      >
                        <div className="flex items-center justify-between text-[11px] text-slate-400">
                          <span className="font-semibold text-slate-200">
                            {ev.actorName}{' '}
                            <span className="font-mono text-sky-400">[{ev.eventType}]</span>
                          </span>
                          <span>{new Date(ev.createdAt).toLocaleTimeString()}</span>
                        </div>
                        <p className="mt-1.5 text-slate-300">{ev.message}</p>
                      </div>
                    ))}
                  </div>

                  {canWrite && (
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        if (note.trim()) noteMutation.mutate();
                      }}
                      className="mt-4 space-y-2 border-t border-slate-800 pt-4"
                    >
                      <Textarea
                        rows={2}
                        placeholder="Add collaborative investigation finding or hypothesis..."
                        value={note}
                        onChange={(e) => setNote(e.target.value)}
                      />
                      <div className="flex justify-end">
                        <Button size="sm" type="submit" loading={noteMutation.isPending}>
                          <MessageSquarePlus className="h-3.5 w-3.5" /> Append Timeline Note
                        </Button>
                      </div>
                    </form>
                  )}
                </Card>

                {/* Correlated Error Logs */}
                <Card className="p-5">
                  <h2 className="text-sm font-semibold text-slate-100">
                    Correlated Error & Warning Logs ({inc.relatedLogs.length})
                  </h2>
                  <div className="mt-3 max-h-72 space-y-2 overflow-y-auto">
                    {inc.relatedLogs.map((lg: any) => (
                      <div
                        key={lg.id}
                        className="rounded border border-slate-800 bg-[#070B14] p-2.5 font-mono text-[11px]"
                      >
                        <div className="flex items-center justify-between">
                          <Badge variant={severityVariant(lg.severity)}>{lg.severity}</Badge>
                          {lg.traceId && (
                            <Link
                              href={`/traces?traceId=${lg.traceId}`}
                              className="text-sky-400 hover:underline"
                            >
                              Trace {lg.traceId.slice(0, 8)} →
                            </Link>
                          )}
                        </div>
                        <div className="mt-1 text-slate-200">{lg.message}</div>
                      </div>
                    ))}
                  </div>
                </Card>
              </div>

              {/* Right Column: AI Reports, Remediations, Alerts & Traces */}
              <div className="space-y-4 lg:col-span-5">
                {/* Pending / Completed Remediations */}
                <Card className="p-5">
                  <div className="flex items-center justify-between">
                    <h2 className="flex items-center gap-2 text-sm font-semibold text-slate-100">
                      <Wrench className="h-4 w-4 text-amber-400" /> Controlled Remediations
                    </h2>
                    <Link href="/remediation" className="text-xs text-sky-400 hover:underline">
                      Approval Center →
                    </Link>
                  </div>
                  <div className="mt-3 space-y-2">
                    {inc.remediations.length === 0 ? (
                      <p className="text-xs text-slate-500">
                        Run AI Investigation to generate allowlisted remediation proposals.
                      </p>
                    ) : (
                      inc.remediations.map((rem: any) => (
                        <div
                          key={rem.id}
                          className="flex items-center justify-between rounded-lg border border-slate-800 bg-[#070B14] p-3 text-xs"
                        >
                          <div>
                            <div className="font-mono font-semibold text-slate-100">
                              {rem.actionType}
                            </div>
                            <div className="text-[11px] text-slate-400">
                              Target: {rem.targetService} ({rem.executionMode})
                            </div>
                          </div>
                          <Badge variant={healthVariant(rem.status)}>{rem.status}</Badge>
                        </div>
                      ))
                    )}
                  </div>
                </Card>

                {/* Related Alerts */}
                <Card className="p-5">
                  <h2 className="text-sm font-semibold text-slate-100">
                    Linked Alert Events ({inc.relatedAlerts.length})
                  </h2>
                  <div className="mt-3 space-y-2">
                    {inc.relatedAlerts.map((al: any) => (
                      <div
                        key={al.id}
                        className="rounded-lg border border-slate-800 bg-[#070B14] p-3 text-xs"
                      >
                        <div className="flex items-center justify-between">
                          <Badge variant={severityVariant(al.severity)}>{al.severity}</Badge>
                          <Badge variant={healthVariant(al.status)}>{al.status}</Badge>
                        </div>
                        <div className="mt-1 font-medium text-slate-200">{al.title}</div>
                      </div>
                    ))}
                  </div>
                </Card>

                {/* Slow & Error Distributed Spans */}
                <Card className="p-5">
                  <h2 className="text-sm font-semibold text-slate-100">
                    Correlated Slow / Failing Spans ({inc.relatedTraces.length})
                  </h2>
                  <div className="mt-3 max-h-64 space-y-2 overflow-y-auto">
                    {inc.relatedTraces.map((sp: any) => (
                      <Link
                        key={sp.spanId}
                        href={`/traces?traceId=${sp.traceId}`}
                        className="block rounded-lg border border-slate-800 bg-[#070B14] p-2.5 text-xs hover:border-sky-500/40"
                      >
                        <div className="flex items-center justify-between">
                          <span className="flex items-center gap-1 font-mono text-sky-400">
                            <GitFork className="h-3 w-3" /> {sp.serviceName}
                          </span>
                          <Badge variant={sp.statusCode === 'ERROR' ? 'critical' : 'warning'}>
                            {sp.durationMs} ms
                          </Badge>
                        </div>
                        <div className="mt-1 truncate font-mono text-[11px] text-slate-300">
                          {sp.operationName}
                        </div>
                      </Link>
                    ))}
                  </div>
                </Card>
              </div>
            </div>
          </>
        )}
      </div>
    </AppShell>
  );
}
