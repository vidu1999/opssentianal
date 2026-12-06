'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ShieldCheck, Sparkles } from 'lucide-react';
import { apiFetch } from '@/lib/api';
import { useAuth } from '@/components/providers';
import { Badge, Button, Card, Input } from '@/components/ui/primitives';

const DEMO_ACCOUNTS = [
  {
    label: 'Org Owner (Full Admin)',
    email: 'admin@opssentinel.local',
    role: 'ORG_OWNER',
  },
  {
    label: 'Lead SRE (Engineer)',
    email: 'sre@opssentinel.local',
    role: 'ENGINEER',
  },
  {
    label: 'Read-Only Observer',
    email: 'viewer@opssentinel.local',
    role: 'VIEWER',
  },
];

export default function LoginPage() {
  const router = useRouter();
  const { setAuthFromLogin } = useAuth();
  const [email, setEmail] = useState('admin@opssentinel.local');
  const [password, setPassword] = useState('OpsSentinel#2026');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const res = await apiFetch<{
        accessToken: string;
        refreshToken: string;
        activeOrganisationId: string;
      }>('/api/v1/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email, password }),
      });
      await setAuthFromLogin(res);
      router.push('/dashboard');
    } catch (err: any) {
      setError(err?.message || 'Authentication failed');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-[#070B14] p-4">
      <div className="w-full max-w-md space-y-6">
        <div className="text-center">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl border border-sky-400/30 bg-sky-500/15 text-sky-400">
            <ShieldCheck className="h-7 w-7" />
          </div>
          <h1 className="mt-4 text-2xl font-bold tracking-tight text-slate-50">OpsSentinel</h1>
          <p className="mt-1 text-xs text-slate-400">
            Intelligent Observability. Proactive Reliability. Smarter Incident Response.
          </p>
        </div>

        <Card className="p-6">
          <h2 className="text-base font-semibold text-slate-100">Sign in to your workspace</h2>
          <p className="mt-1 text-xs text-slate-400">
            Authenticate with your organisation credentials or select a synthetic demo persona below.
          </p>

          {error && (
            <div className="mt-4 rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
              {error}
            </div>
          )}

          <form onSubmit={handleSubmit} className="mt-4 space-y-4">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-300">Email Address</label>
              <Input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@company.com"
              />
            </div>

            <div>
              <div className="mb-1 flex items-center justify-between">
                <label className="text-xs font-medium text-slate-300">Password</label>
                <Link href="/forgot-password" className="text-xs text-sky-400 hover:underline">
                  Forgot password?
                </Link>
              </div>
              <Input
                type="password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••••••"
              />
            </div>

            <Button type="submit" className="w-full" loading={submitting}>
              Sign In
            </Button>
          </form>

          <div className="mt-6 border-t border-slate-800 pt-4">
            <div className="mb-2 flex items-center justify-between">
              <span className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                <Sparkles className="h-3.5 w-3.5 text-sky-400" /> Synthetic Demo RBAC Personas
              </span>
              <Badge variant="purple">Local Demo</Badge>
            </div>
            <div className="grid gap-2">
              {DEMO_ACCOUNTS.map((acc) => (
                <button
                  key={acc.email}
                  type="button"
                  onClick={() => {
                    setEmail(acc.email);
                    setPassword('OpsSentinel#2026');
                  }}
                  className="flex items-center justify-between rounded-lg border border-slate-800 bg-[#070B14] px-3 py-2 text-left text-xs hover:border-sky-500/50"
                >
                  <div>
                    <div className="font-medium text-slate-200">{acc.label}</div>
                    <div className="font-mono text-[11px] text-slate-400">{acc.email}</div>
                  </div>
                  <Badge variant="info">{acc.role}</Badge>
                </button>
              ))}
            </div>
          </div>

          <p className="mt-5 text-center text-xs text-slate-400">
            New engineering team?{' '}
            <Link href="/register" className="font-medium text-sky-400 hover:underline">
              Create an account & workspace
            </Link>
          </p>
        </Card>
      </div>
    </div>
  );
}
