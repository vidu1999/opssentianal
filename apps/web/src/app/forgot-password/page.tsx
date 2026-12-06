'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { ShieldCheck } from 'lucide-react';
import { apiFetch } from '@/lib/api';
import { Button, Card, Input } from '@/components/ui/primitives';

export default function ForgotPasswordPage() {
  const [email, setEmail] = useState('');
  const [token, setToken] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [step, setStep] = useState<'request' | 'reset' | 'done'>('request');
  const [info, setInfo] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const handleRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await apiFetch<{ message: string; localDevResetToken?: string }>(
        '/api/v1/auth/forgot-password',
        {
          method: 'POST',
          body: JSON.stringify({ email }),
        },
      );
      setInfo(res.message);
      if (res.localDevResetToken) {
        setToken(res.localDevResetToken);
      }
      setStep('reset');
    } catch (err: any) {
      setError(err?.message || 'Request failed');
    } finally {
      setLoading(false);
    }
  };

  const handleReset = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      await apiFetch('/api/v1/auth/reset-password', {
        method: 'POST',
        body: JSON.stringify({ token, newPassword }),
      });
      setStep('done');
    } catch (err: any) {
      setError(err?.message || 'Reset failed');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-[#070B14] p-4">
      <div className="w-full max-w-md space-y-6">
        <div className="text-center">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl border border-sky-400/30 bg-sky-500/15 text-sky-400">
            <ShieldCheck className="h-7 w-7" />
          </div>
          <h1 className="mt-4 text-xl font-bold text-slate-50">Password Recovery</h1>
        </div>

        <Card className="p-6">
          {error && (
            <div className="mb-4 rounded-lg border border-rose-500/40 bg-rose-500/10 p-3 text-xs text-rose-200">
              {error}
            </div>
          )}
          {info && step === 'reset' && (
            <div className="mb-4 rounded-lg border border-sky-500/30 bg-sky-500/10 p-3 text-xs text-sky-200">
              {info}
            </div>
          )}

          {step === 'request' && (
            <form onSubmit={handleRequest} className="space-y-4">
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-300">
                  Account Email
                </label>
                <Input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="admin@opssentinel.local"
                />
              </div>
              <Button type="submit" className="w-full" loading={loading}>
                Generate Reset Token
              </Button>
            </form>
          )}

          {step === 'reset' && (
            <form onSubmit={handleReset} className="space-y-4">
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-300">Reset Token</label>
                <Input
                  required
                  value={token}
                  onChange={(e) => setToken(e.target.value)}
                  placeholder="ops_rst_..."
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-300">
                  New Strong Password
                </label>
                <Input
                  type="password"
                  required
                  minLength={8}
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  placeholder="NewStrongPass#2026"
                />
              </div>
              <Button type="submit" className="w-full" loading={loading}>
                Reset Password & Revoke Old Sessions
              </Button>
            </form>
          )}

          {step === 'done' && (
            <div className="space-y-4 text-center">
              <p className="text-sm text-emerald-400">
                Password updated and existing sessions revoked cleanly.
              </p>
              <Link href="/login">
                <Button className="w-full">Return to Login</Button>
              </Link>
            </div>
          )}

          <p className="mt-4 text-center text-xs text-slate-400">
            <Link href="/login" className="text-sky-400 hover:underline">
              Back to Sign In
            </Link>
          </p>
        </Card>
      </div>
    </div>
  );
}
