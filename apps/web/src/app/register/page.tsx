'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ShieldCheck } from 'lucide-react';
import { apiFetch } from '@/lib/api';
import { useAuth } from '@/components/providers';
import { Button, Card, Input } from '@/components/ui/primitives';

export default function RegisterPage() {
  const router = useRouter();
  const { setAuthFromLogin } = useAuth();
  const [fullName, setFullName] = useState('');
  const [organisationName, setOrganisationName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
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
      }>('/api/v1/auth/register', {
        method: 'POST',
        body: JSON.stringify({
          fullName,
          email,
          password,
          organisationName: organisationName || undefined,
        }),
      });
      await setAuthFromLogin(res);
      router.push('/onboarding');
    } catch (err: any) {
      setError(err?.message || 'Registration failed');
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
          <h1 className="mt-4 text-2xl font-bold tracking-tight text-slate-50">
            Create OpsSentinel Account
          </h1>
          <p className="mt-1 text-xs text-slate-400">
            Provision an isolated multi-tenant observability workspace.
          </p>
        </div>

        <Card className="p-6">
          {error && (
            <div className="mb-4 rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
              {error}
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-300">Full Name</label>
              <Input
                required
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                placeholder="Alex Rivera"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-slate-300">Work Email</label>
              <Input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="alex@engineering.io"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-slate-300">
                Initial Organisation Name
              </label>
              <Input
                value={organisationName}
                onChange={(e) => setOrganisationName(e.target.value)}
                placeholder="Core Platform Engineering"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-slate-300">
                Password (min 8 chars, upper, lower & number)
              </label>
              <Input
                type="password"
                required
                minLength={8}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="StrongPass#2026"
              />
            </div>

            <Button type="submit" className="w-full" loading={submitting}>
              Register & Continue
            </Button>
          </form>

          <p className="mt-5 text-center text-xs text-slate-400">
            Already registered?{' '}
            <Link href="/login" className="font-medium text-sky-400 hover:underline">
              Sign in
            </Link>
          </p>
        </Card>
      </div>
    </div>
  );
}
