'use client';

import React, { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ShieldAlert, ShieldCheck } from 'lucide-react';
import { AppShell } from '@/components/layout/app-shell';
import { useAuth } from '@/components/providers';
import { apiFetch } from '@/lib/api';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorState,
  Input,
  LoadingState,
  Select,
  healthVariant,
} from '@/components/ui/primitives';

export default function AuditLogsPage() {
  const { session } = useAuth();
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('ALL');

  const logsQuery = useQuery({
    queryKey: ['audit-logs', session?.activeOrganisation?.id, search, status],
    queryFn: () => {
      const qs = new URLSearchParams({ limit: '150' });
      if (search) qs.set('search', search);
      if (status !== 'ALL') qs.set('status', status);
      return apiFetch<{ items: any[] }>(`/api/v1/audit-logs?${qs.toString()}`);
    },
    enabled: Boolean(session),
  });

  const verifyQuery = useQuery({
    queryKey: ['audit-verify', session?.activeOrganisation?.id],
    queryFn: () =>
      apiFetch<{ valid: boolean; checkedEntries: number; brokenAtId: string | null }>(
        '/api/v1/audit-logs/verify',
      ),
    enabled: Boolean(session),
  });

  const items = logsQuery.data?.items || [];

  return (
    <AppShell>
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold text-slate-50">Immutable Security Audit Ledger</h1>
            <p className="mt-0.5 text-xs text-slate-400">
              Tamper-evident SHA-256 hash-chained ledger of authentication, RBAC, credentials, AI, and remediation actions.
            </p>
          </div>
          <Button
            size="sm"
            variant="secondary"
            loading={verifyQuery.isFetching}
            onClick={() => void verifyQuery.refetch()}
          >
            Re-verify SHA-256 Chain
          </Button>
        </div>

        {/* Cryptographic Integrity Banner */}
        {verifyQuery.data && (
          <Card
            className={`p-4 text-xs ${
              verifyQuery.data.valid
                ? 'border-emerald-500/30 bg-emerald-500/5'
                : 'border-rose-500/40 bg-rose-500/10'
            }`}
          >
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                {verifyQuery.data.valid ? (
                  <ShieldCheck className="h-5 w-5 text-emerald-400" />
                ) : (
                  <ShieldAlert className="h-5 w-5 text-rose-400" />
                )}
                <div>
                  <div className="font-semibold text-slate-100">
                    {verifyQuery.data.valid
                      ? 'SHA-256 Cryptographic Hash Chain Verified Intact'
                      : `Tamper Detected at Entry ${verifyQuery.data.brokenAtId}`}
                  </div>
                  <div className="text-slate-400">
                    Verified {verifyQuery.data.checkedEntries} sequential tenant ledger entries from GENESIS.
                  </div>
                </div>
              </div>
              <Badge variant={verifyQuery.data.valid ? 'healthy' : 'critical'}>
                {verifyQuery.data.valid ? 'INTEGRITY OK' : 'TAMPER ALERT'}
              </Badge>
            </div>
          </Card>
        )}

        <Card className="p-4">
          <div className="grid gap-3 md:grid-cols-3">
            <Input
              placeholder="Search actor email, action, or resource..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="md:col-span-2"
            />
            <Select value={status} onChange={(e) => setStatus(e.target.value)}>
              <option value="ALL">All Outcomes</option>
              <option value="SUCCESS">SUCCESS</option>
              <option value="DENIED">DENIED</option>
              <option value="FAILURE">FAILURE</option>
            </Select>
          </div>
        </Card>

        {logsQuery.isLoading && <LoadingState />}
        {logsQuery.isError && (
          <ErrorState
            message={(logsQuery.error as Error)?.message}
            onRetry={() => void logsQuery.refetch()}
          />
        )}

        {logsQuery.data && items.length === 0 && (
          <EmptyState
            title="No audit log entries matched"
            description="Adjust your search filter."
          />
        )}

        {items.length > 0 && (
          <Card className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-800 bg-[#0A0F1D] text-slate-400">
                <tr>
                  <th className="p-3 font-medium">Timestamp</th>
                  <th className="p-3 font-medium">Actor & Role</th>
                  <th className="p-3 font-medium">Action</th>
                  <th className="p-3 font-medium">Resource</th>
                  <th className="p-3 font-medium">Status</th>
                  <th className="p-3 font-medium">SHA-256 Entry Hash</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {items.map((row: any) => (
                  <tr key={row.id} className="hover:bg-slate-800/30">
                    <td className="p-3 font-mono text-[11px] text-slate-400">
                      {new Date(row.createdAt).toLocaleString()}
                    </td>
                    <td className="p-3">
                      <div className="font-medium text-slate-200">{row.actorEmail}</div>
                      <div className="font-mono text-[10px] text-slate-400">
                        {row.actorRole} · {row.ipAddress}
                      </div>
                    </td>
                    <td className="p-3 font-mono text-sky-300">{row.action}</td>
                    <td className="p-3 font-mono text-[11px] text-slate-300">
                      {row.resourceType}
                      {row.resourceId ? `:${row.resourceId.slice(0, 8)}` : ''}
                    </td>
                    <td className="p-3">
                      <Badge variant={healthVariant(row.status)}>{row.status}</Badge>
                    </td>
                    <td className="p-3 font-mono text-[11px] text-slate-500">
                      {row.entryHash.slice(0, 16)}…
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
        )}
      </div>
    </AppShell>
  );
}
