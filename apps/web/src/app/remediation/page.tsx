'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, Lock, RotateCcw, ShieldCheck, XCircle } from 'lucide-react';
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
  Modal,
  Select,
  Textarea,
  healthVariant,
} from '@/components/ui/primitives';

export default function RemediationApprovalPage() {
  const { session } = useAuth();
  const queryClient = useQueryClient();
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [decisionTarget, setDecisionTarget] = useState<{
    id: string;
    actionType: string;
    targetService: string;
    decision: 'APPROVED' | 'REJECTED';
  } | null>(null);
  const [comment, setComment] = useState('');

  const requestsQuery = useQuery({
    queryKey: ['remediation-requests', session?.activeOrganisation?.id, statusFilter],
    queryFn: () => apiFetch<{ items: any[] }>(`/api/v1/remediation/requests?status=${statusFilter}`),
    enabled: Boolean(session),
    refetchInterval: 8000,
  });

  const allowlistQuery = useQuery({
    queryKey: ['remediation-allowlist'],
    queryFn: () => apiFetch<{ defaultMode: string; actions: string[] }>('/api/v1/remediation/allowlist'),
    enabled: Boolean(session),
  });

  const decideMutation = useMutation({
    mutationFn: () =>
      apiFetch(`/api/v1/remediation/requests/${decisionTarget!.id}/decide`, {
        method: 'POST',
        body: JSON.stringify({
          decision: decisionTarget!.decision,
          comment: comment || `${decisionTarget!.decision} after operational review.`,
        }),
      }),
    onSuccess: async () => {
      setDecisionTarget(null);
      setComment('');
      await queryClient.invalidateQueries({ queryKey: ['remediation-requests'] });
      await queryClient.invalidateQueries({ queryKey: ['incidents'] });
    },
  });

  const rollbackMutation = useMutation({
    mutationFn: (id: string) =>
      apiFetch(`/api/v1/remediation/requests/${id}/rollback`, { method: 'POST' }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['remediation-requests'] });
    },
  });

  const canApprove = ['PLATFORM_ADMIN', 'ORG_OWNER', 'ORG_ADMIN'].includes(
    session?.activeRole || '',
  );

  const items = requestsQuery.data?.items || [];

  return (
    <AppShell>
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold text-slate-50">Human-Approved Remediation</h1>
            <p className="mt-0.5 text-xs text-slate-400">
              Strict allowlist, Simulation Mode safety lock, mandatory administrator approval, and post-action health checks.
            </p>
          </div>
          <Select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
            <option value="ALL">All Statuses</option>
            <option value="PENDING_APPROVAL">PENDING_APPROVAL</option>
            <option value="SUCCEEDED">SUCCEEDED</option>
            <option value="REJECTED">REJECTED</option>
            <option value="ROLLED_BACK">ROLLED_BACK</option>
          </Select>
        </div>

        {/* Safeguard Banner */}
        <Card className="border-sky-500/30 bg-sky-500/5 p-4 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <ShieldCheck className="h-5 w-5 text-sky-400" />
              <div>
                <div className="font-semibold text-slate-100">
                  Production Safety Lock Active — Default Mode: {allowlistQuery.data?.defaultMode || 'SIMULATION'}
                </div>
                <div className="text-slate-400">
                  AI agents can never execute shell commands, SQL, or unapproved mutations. Allowlist:{' '}
                  <span className="font-mono text-sky-300">
                    {(allowlistQuery.data?.actions || []).join(', ')}
                  </span>
                </div>
              </div>
            </div>
            {!canApprove && (
              <Badge variant="warning">
                <Lock className="h-3 w-3" /> Role {session?.activeRole} cannot approve actions
              </Badge>
            )}
          </div>
        </Card>

        {requestsQuery.isLoading && <LoadingState />}
        {requestsQuery.isError && (
          <ErrorState
            message={(requestsQuery.error as Error)?.message}
            onRetry={() => void requestsQuery.refetch()}
          />
        )}

        {requestsQuery.data && items.length === 0 && (
          <EmptyState
            title="No remediation requests in queue"
            description="AI Investigation Advisor creates pending requests automatically when incidents are analyzed."
          />
        )}

        <div className="space-y-4">
          {items.map((req: any) => (
            <Card key={req.id} className="p-5 text-xs">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge variant={healthVariant(req.status)}>{req.status}</Badge>
                    <Badge variant="info" className="font-mono">
                      {req.actionType}
                    </Badge>
                    <Badge variant="purple">{req.executionMode}</Badge>
                    <Badge>Risk: {req.riskLevel}</Badge>
                  </div>

                  <div className="text-sm font-semibold text-slate-100">
                    Target: <span className="font-mono text-sky-400">{req.targetService}</span> (
                    {req.targetEnvironment}) · Linked{' '}
                    <Link
                      href={`/incidents/${req.incidentId}`}
                      className="text-sky-400 hover:underline"
                    >
                      {req.incidentCode}: {req.incidentTitle}
                    </Link>
                  </div>

                  <div className="text-slate-400">
                    Requested by {req.requestedByName} · {formatRelativeTime(req.createdAt)}
                  </div>

                  <div className="rounded-lg border border-slate-800 bg-[#070B14] p-3">
                    <div className="font-semibold text-slate-200">Preconditions & Rollback Plan</div>
                    <ul className="mt-1 list-disc pl-4 text-[11px] text-slate-400">
                      {req.preconditions.map((p: string, idx: number) => (
                        <li key={idx}>{p}</li>
                      ))}
                    </ul>
                    <div className="mt-1.5 text-[11px] text-slate-300">
                      <strong>Rollback Procedure:</strong> {req.rollbackPlan}
                    </div>
                  </div>

                  {req.postHealthCheck && (
                    <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-3 text-[11px] text-emerald-200">
                      <strong>Post-Action Health Check PASSED:</strong> Container{' '}
                      {req.postHealthCheck.containerStatus} · Error Rate{' '}
                      {req.postHealthCheck.errorRatePercent}% · P95 Latency{' '}
                      {req.postHealthCheck.p95LatencyMs} ms
                    </div>
                  )}

                  {req.approvals?.length > 0 && (
                    <div className="text-[11px] text-slate-400">
                      Reviewed by <strong>{req.approvals[0].reviewerName}</strong> (
                      {req.approvals[0].decision}): &ldquo;{req.approvals[0].comment}&rdquo;
                    </div>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {canApprove && req.status === 'PENDING_APPROVAL' && (
                    <>
                      <Button
                        size="sm"
                        onClick={() =>
                          setDecisionTarget({
                            id: req.id,
                            actionType: req.actionType,
                            targetService: req.targetService,
                            decision: 'APPROVED',
                          })
                        }
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" /> Approve & Execute
                      </Button>
                      <Button
                        size="sm"
                        variant="danger"
                        onClick={() =>
                          setDecisionTarget({
                            id: req.id,
                            actionType: req.actionType,
                            targetService: req.targetService,
                            decision: 'REJECTED',
                          })
                        }
                      >
                        <XCircle className="h-3.5 w-3.5" /> Reject
                      </Button>
                    </>
                  )}
                  {canApprove && req.status === 'SUCCEEDED' && (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => rollbackMutation.mutate(req.id)}
                    >
                      <RotateCcw className="h-3.5 w-3.5" /> Trigger Rollback
                    </Button>
                  )}
                </div>
              </div>
            </Card>
          ))}
        </div>

        <Modal
          open={Boolean(decisionTarget)}
          onClose={() => setDecisionTarget(null)}
          title={`${decisionTarget?.decision === 'APPROVED' ? 'Approve & Execute' : 'Reject'} Remediation`}
          description={`${decisionTarget?.actionType} on ${decisionTarget?.targetService} (Simulation Mode)`}
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              decideMutation.mutate();
            }}
            className="space-y-4"
          >
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-300">
                Mandatory Audit Justification
              </label>
              <Textarea
                required
                minLength={3}
                rows={3}
                placeholder="Verified AI root-cause evidence and preconditions..."
                value={comment}
                onChange={(e) => setComment(e.target.value)}
              />
            </div>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="ghost" onClick={() => setDecisionTarget(null)}>
                Cancel
              </Button>
              <Button
                type="submit"
                variant={decisionTarget?.decision === 'REJECTED' ? 'danger' : 'primary'}
                loading={decideMutation.isPending}
              >
                Confirm {decisionTarget?.decision}
              </Button>
            </div>
          </form>
        </Modal>
      </div>
    </AppShell>
  );
}
