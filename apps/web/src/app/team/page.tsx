'use client';

import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { MailPlus, Shield, Trash2 } from 'lucide-react';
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
} from '@/components/ui/primitives';

export default function TeamManagementPage() {
  const { session } = useAuth();
  const queryClient = useQueryClient();
  const [openInvite, setOpenInvite] = useState(false);
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRole, setInviteRole] = useState('ENGINEER');
  const [generatedToken, setGeneratedToken] = useState<string | null>(null);

  const teamQuery = useQuery({
    queryKey: ['team', session?.activeOrganisation?.id],
    queryFn: () => apiFetch('/api/v1/team'),
    enabled: Boolean(session),
  });

  const inviteMutation = useMutation({
    mutationFn: () =>
      apiFetch<{ invitationToken: string }>('/api/v1/team/invitations', {
        method: 'POST',
        body: JSON.stringify({ email: inviteEmail, role: inviteRole }),
      }),
    onSuccess: async (res) => {
      setGeneratedToken(res.invitationToken);
      setInviteEmail('');
      await queryClient.invalidateQueries({ queryKey: ['team'] });
    },
  });

  const roleMutation = useMutation({
    mutationFn: ({ memberId, role }: { memberId: string; role: string }) =>
      apiFetch(`/api/v1/team/members/${memberId}/role`, {
        method: 'PATCH',
        body: JSON.stringify({ role }),
      }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['team'] });
    },
  });

  const revokeMutation = useMutation({
    mutationFn: (id: string) =>
      apiFetch(`/api/v1/team/invitations/${id}`, { method: 'DELETE' }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['team'] });
    },
  });

  const canManage = ['PLATFORM_ADMIN', 'ORG_OWNER', 'ORG_ADMIN'].includes(
    session?.activeRole || '',
  );

  const data = teamQuery.data;

  return (
    <AppShell>
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold text-slate-50">Team & RBAC Access Control</h1>
            <p className="mt-0.5 text-xs text-slate-400">
              Manage workspace members, invitations, and 5-tier Role-Based Access Control enforcement.
            </p>
          </div>
          {canManage && (
            <Button
              onClick={() => {
                setGeneratedToken(null);
                setOpenInvite(true);
              }}
            >
              <MailPlus className="h-4 w-4" /> Invite Member
            </Button>
          )}
        </div>

        {teamQuery.isLoading && <LoadingState />}
        {teamQuery.isError && (
          <ErrorState
            message={(teamQuery.error as Error)?.message}
            onRetry={() => void teamQuery.refetch()}
          />
        )}

        {data && (
          <>
            {/* Active Members */}
            <Card className="overflow-x-auto p-5">
              <h2 className="mb-3 text-sm font-semibold text-slate-100">
                Workspace Members ({data.members.length})
              </h2>
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-800 text-slate-400">
                  <tr>
                    <th className="py-2.5 font-medium">Member</th>
                    <th className="py-2.5 font-medium">Email</th>
                    <th className="py-2.5 font-medium">Assigned Role</th>
                    <th className="py-2.5 font-medium">Last Login</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/70">
                  {data.members.map((m: any) => (
                    <tr key={m.id}>
                      <td className="py-3 font-medium text-slate-100">{m.fullName}</td>
                      <td className="py-3 font-mono text-slate-300">{m.email}</td>
                      <td className="py-3">
                        {canManage && m.userId !== session?.user.id ? (
                          <Select
                            className="h-8 text-xs"
                            value={m.role}
                            onChange={(e) =>
                              roleMutation.mutate({ memberId: m.id, role: e.target.value })
                            }
                          >
                            <option value="ORG_OWNER">ORG_OWNER</option>
                            <option value="ORG_ADMIN">ORG_ADMIN</option>
                            <option value="ENGINEER">ENGINEER</option>
                            <option value="VIEWER">VIEWER</option>
                          </Select>
                        ) : (
                          <Badge variant="info">{m.role}</Badge>
                        )}
                      </td>
                      <td className="py-3 text-slate-400">
                        {formatRelativeTime(m.lastLoginAt)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Card>

            {/* Pending Invitations */}
            {data.invitations.length > 0 && (
              <Card className="p-5">
                <h2 className="mb-3 text-sm font-semibold text-slate-100">
                  Organisation Invitations
                </h2>
                <div className="space-y-2 text-xs">
                  {data.invitations.map((inv: any) => (
                    <div
                      key={inv.id}
                      className="flex items-center justify-between rounded-lg border border-slate-800 bg-[#070B14] p-3"
                    >
                      <div>
                        <span className="font-mono text-slate-100">{inv.email}</span> ·{' '}
                        <Badge>{inv.role}</Badge> · <Badge variant="info">{inv.status}</Badge>
                      </div>
                      {canManage && inv.status === 'PENDING' && (
                        <Button
                          size="sm"
                          variant="danger"
                          onClick={() => revokeMutation.mutate(inv.id)}
                        >
                          <Trash2 className="h-3.5 w-3.5" /> Revoke
                        </Button>
                      )}
                    </div>
                  ))}
                </div>
              </Card>
            )}

            {/* 5-Role Permission Matrix */}
            <Card className="p-5">
              <h2 className="mb-3 flex items-center gap-2 text-sm font-semibold text-slate-100">
                <Shield className="h-4 w-4 text-sky-400" /> Enforced Backend Permission Matrix
              </h2>
              <div className="grid gap-3 md:grid-cols-5">
                {data.roleMatrix.map((rm: any) => (
                  <div
                    key={rm.role}
                    className="rounded-lg border border-slate-800 bg-[#070B14] p-3 text-xs"
                  >
                    <div className="font-mono font-bold text-sky-400">{rm.role}</div>
                    <div className="mt-2 flex flex-wrap gap-1">
                      {rm.permissions.map((p: string) => (
                        <span
                          key={p}
                          className="rounded bg-slate-800/80 px-1.5 py-0.5 font-mono text-[10px] text-slate-300"
                        >
                          {p}
                        </span>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </Card>
          </>
        )}

        <Modal
          open={openInvite}
          onClose={() => setOpenInvite(false)}
          title="Invite Team Member"
          description="Generates a cryptographically hashed one-time invitation token."
        >
          {generatedToken ? (
            <div className="space-y-4">
              <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-3 text-xs text-emerald-200">
                Invitation created! Share this one-time token locally:
              </div>
              <div className="rounded border border-slate-700 bg-[#070B14] p-3 font-mono text-xs text-sky-300">
                {generatedToken}
              </div>
              <Button className="w-full" onClick={() => setOpenInvite(false)}>
                Done
              </Button>
            </div>
          ) : (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                inviteMutation.mutate();
              }}
              className="space-y-4"
            >
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-300">
                  Colleague Email
                </label>
                <Input
                  type="email"
                  required
                  value={inviteEmail}
                  onChange={(e) => setInviteEmail(e.target.value)}
                  placeholder="oncall.engineer@company.com"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-300">Role</label>
                <Select
                  className="w-full"
                  value={inviteRole}
                  onChange={(e) => setInviteRole(e.target.value)}
                >
                  <option value="ORG_ADMIN">ORG_ADMIN</option>
                  <option value="ENGINEER">ENGINEER</option>
                  <option value="VIEWER">VIEWER</option>
                </Select>
              </div>
              <div className="flex justify-end gap-2">
                <Button type="button" variant="ghost" onClick={() => setOpenInvite(false)}>
                  Cancel
                </Button>
                <Button type="submit" loading={inviteMutation.isPending}>
                  Generate Invitation
                </Button>
              </div>
            </form>
          )}
        </Modal>
      </div>
    </AppShell>
  );
}
