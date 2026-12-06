'use client';

import React, { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { KeyRound, Laptop, LogOut, User } from 'lucide-react';
import { AppShell } from '@/components/layout/app-shell';
import { useAuth } from '@/components/providers';
import { apiFetch, formatRelativeTime } from '@/lib/api';
import {
  Badge,
  Button,
  Card,
  Input,
  LoadingState,
} from '@/components/ui/primitives';

export default function ProfilePage() {
  const { session, refreshMe } = useAuth();
  const queryClient = useQueryClient();

  const [fullName, setFullName] = useState('');
  const [avatarUrl, setAvatarUrl] = useState('');

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [feedback, setFeedback] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!session) return;
    setFullName(session.user.fullName);
    setAvatarUrl(session.user.avatarUrl || '');
  }, [session]);

  const sessionsQuery = useQuery({
    queryKey: ['profile-sessions'],
    queryFn: () => apiFetch<{ items: any[] }>('/api/v1/profile/sessions'),
    enabled: Boolean(session),
  });

  const profileMutation = useMutation({
    mutationFn: () =>
      apiFetch('/api/v1/profile', {
        method: 'PATCH',
        body: JSON.stringify({
          fullName,
          avatarUrl: avatarUrl.trim() ? avatarUrl.trim() : null,
        }),
      }),
    onSuccess: async () => {
      setFeedback('Profile updated.');
      setErrorMsg(null);
      await refreshMe();
    },
  });

  const passwordMutation = useMutation({
    mutationFn: () =>
      apiFetch('/api/v1/profile/change-password', {
        method: 'POST',
        body: JSON.stringify({ currentPassword, newPassword }),
      }),
    onSuccess: () => {
      setCurrentPassword('');
      setNewPassword('');
      setFeedback('Password updated and other sessions revoked.');
      setErrorMsg(null);
    },
    onError: (err: any) => setErrorMsg(err?.message || 'Password update failed'),
  });

  const revokeMutation = useMutation({
    mutationFn: (sessionId: string) =>
      apiFetch(`/api/v1/profile/sessions/${sessionId}`, { method: 'DELETE' }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['profile-sessions'] });
    },
  });

  const revokeOthersMutation = useMutation({
    mutationFn: () =>
      apiFetch('/api/v1/profile/sessions/revoke-others', { method: 'POST' }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['profile-sessions'] });
    },
  });

  return (
    <AppShell>
      <div className="space-y-6">
        <div>
          <h1 className="text-2xl font-bold text-slate-50">User Profile & Active Sessions</h1>
          <p className="mt-0.5 text-xs text-slate-400">
            Manage personal identity, scrypt password credentials, and active refresh-token sessions.
          </p>
        </div>

        {feedback && (
          <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-3 text-xs text-emerald-200">
            {feedback}
          </div>
        )}
        {errorMsg && (
          <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-200">
            {errorMsg}
          </div>
        )}

        <div className="grid gap-6 lg:grid-cols-2">
          <Card className="p-5">
            <h2 className="flex items-center gap-2 text-sm font-semibold text-slate-100">
              <User className="h-4 w-4 text-sky-400" /> Operator Identity
            </h2>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                profileMutation.mutate();
              }}
              className="mt-4 space-y-4 text-xs"
            >
              <div>
                <label className="mb-1 block font-medium text-slate-300">Email</label>
                <Input disabled value={session?.user.email || ''} />
              </div>
              <div>
                <label className="mb-1 block font-medium text-slate-300">Full Name</label>
                <Input
                  required
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                />
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block font-medium text-slate-300">Active Role</label>
                  <Input disabled value={session?.activeRole || session?.user.platformRole || ''} />
                </div>
                <div>
                  <label className="mb-1 block font-medium text-slate-300">
                    Avatar URL (Optional)
                  </label>
                  <Input
                    type="url"
                    placeholder="https://example.org/avatar.png"
                    value={avatarUrl}
                    onChange={(e) => setAvatarUrl(e.target.value)}
                  />
                </div>
              </div>
              <Button type="submit" size="sm" loading={profileMutation.isPending}>
                Save Profile
              </Button>
            </form>
          </Card>

          <Card className="p-5">
            <h2 className="flex items-center gap-2 text-sm font-semibold text-slate-100">
              <KeyRound className="h-4 w-4 text-amber-400" /> Rotate Password
            </h2>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                passwordMutation.mutate();
              }}
              className="mt-4 space-y-4 text-xs"
            >
              <div>
                <label className="mb-1 block font-medium text-slate-300">Current Password</label>
                <Input
                  type="password"
                  required
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                />
              </div>
              <div>
                <label className="mb-1 block font-medium text-slate-300">
                  New Password (min 10 chars, upper, lower, number)
                </label>
                <Input
                  type="password"
                  required
                  minLength={10}
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                />
              </div>
              <Button type="submit" size="sm" loading={passwordMutation.isPending}>
                Update Password
              </Button>
            </form>
          </Card>
        </div>

        {/* Active Sessions */}
        <Card className="p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="flex items-center gap-2 text-sm font-semibold text-slate-100">
              <Laptop className="h-4 w-4 text-sky-400" /> Active Refresh-Token Sessions
            </h2>
            <Button
              size="sm"
              variant="outline"
              loading={revokeOthersMutation.isPending}
              onClick={() => revokeOthersMutation.mutate()}
            >
              <LogOut className="h-3.5 w-3.5" /> Revoke Other Sessions
            </Button>
          </div>

          {sessionsQuery.isLoading ? (
            <LoadingState />
          ) : (
            <div className="mt-4 space-y-2 text-xs">
              {(sessionsQuery.data?.items || []).map((s: any) => (
                <div
                  key={s.id}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-800 bg-[#070B14] p-3"
                >
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-slate-200">{s.ipAddress || '127.0.0.1'}</span>
                      {s.isCurrent && <Badge variant="healthy">CURRENT SESSION</Badge>}
                      {s.revokedAt && <Badge variant="critical">REVOKED</Badge>}
                    </div>
                    <div className="mt-1 truncate text-[11px] text-slate-400">
                      {s.userAgent} · Created {formatRelativeTime(s.createdAt)} · Expires{' '}
                      {new Date(s.expiresAt).toLocaleDateString()}
                    </div>
                  </div>
                  {!s.isCurrent && !s.revokedAt && (
                    <Button
                      size="sm"
                      variant="danger"
                      onClick={() => revokeMutation.mutate(s.id)}
                    >
                      Revoke
                    </Button>
                  )}
                </div>
              ))}
            </div>
          )}
        </Card>
      </div>
    </AppShell>
  );
}
