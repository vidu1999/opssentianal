'use client';

import React from 'react';
import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';
import { AlertTriangle, Inbox, Loader2, X } from 'lucide-react';

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export function Card({
  className,
  children,
}: {
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <div
      className={cn(
        'rounded-xl border border-slate-800/90 bg-[#0D1321] shadow-sm',
        className,
      )}
    >
      {children}
    </div>
  );
}

export function Badge({
  variant = 'default',
  className,
  children,
}: {
  variant?: 'default' | 'healthy' | 'warning' | 'critical' | 'info' | 'purple';
  className?: string;
  children: React.ReactNode;
}) {
  const styles: Record<string, string> = {
    default: 'bg-slate-800/80 text-slate-300 border-slate-700',
    healthy: 'bg-emerald-500/10 text-emerald-400 border-emerald-500/30',
    warning: 'bg-amber-500/10 text-amber-400 border-amber-500/30',
    critical: 'bg-rose-500/10 text-rose-400 border-rose-500/30',
    info: 'bg-sky-500/10 text-sky-400 border-sky-500/30',
    purple: 'bg-indigo-500/10 text-indigo-300 border-indigo-500/30',
  };

  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-xs font-medium tracking-tight',
        styles[variant],
        className,
      )}
    >
      {children}
    </span>
  );
}

export function severityVariant(
  sev?: string | null,
): 'critical' | 'warning' | 'info' | 'default' {
  if (!sev) return 'default';
  if (sev.includes('SEV1') || sev === 'FATAL' || sev === 'ERROR' || sev === 'CRITICAL') {
    return 'critical';
  }
  if (sev.includes('SEV2') || sev === 'WARN' || sev === 'DEGRADED' || sev === 'HIGH') {
    return 'warning';
  }
  if (sev.includes('SEV3') || sev === 'INFO' || sev === 'MEDIUM') {
    return 'info';
  }
  return 'default';
}

export function healthVariant(
  status?: string | null,
): 'healthy' | 'warning' | 'critical' | 'default' {
  if (!status) return 'default';
  const s = status.toUpperCase();
  if (['HEALTHY', 'OK', 'CONNECTED', 'RUNNING', 'RESOLVED', 'SUCCEEDED', 'APPROVED', 'SUCCESS'].includes(s)) {
    return 'healthy';
  }
  if (['DEGRADED', 'ACKNOWLEDGED', 'INVESTIGATING', 'MITIGATING', 'PENDING_APPROVAL', 'PENDING', 'IDLE'].includes(s)) {
    return 'warning';
  }
  if (['CRITICAL', 'ERROR', 'FIRING', 'UNHEALTHY', 'FAILED', 'DENIED', 'REJECTED', 'OPEN'].includes(s)) {
    return 'critical';
  }
  return 'default';
}

export function Button({
  variant = 'primary',
  size = 'md',
  loading = false,
  className,
  disabled,
  children,
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'primary' | 'secondary' | 'danger' | 'ghost' | 'outline';
  size?: 'sm' | 'md' | 'lg';
  loading?: boolean;
}) {
  const variants = {
    primary:
      'bg-sky-500 hover:bg-sky-400 text-slate-950 font-semibold shadow-sm shadow-sky-500/10',
    secondary:
      'bg-slate-800 hover:bg-slate-700 text-slate-100 border border-slate-700',
    outline:
      'bg-transparent hover:bg-slate-800/70 text-slate-200 border border-slate-700',
    danger:
      'bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 border border-rose-500/40',
    ghost: 'bg-transparent hover:bg-slate-800/60 text-slate-300',
  };

  const sizes = {
    sm: 'h-8 px-3 text-xs rounded-lg',
    md: 'h-9 px-4 text-sm rounded-lg',
    lg: 'h-10 px-5 text-sm rounded-lg',
  };

  return (
    <button
      disabled={disabled || loading}
      className={cn(
        'inline-flex items-center justify-center gap-2 transition-colors disabled:opacity-50 disabled:cursor-not-allowed',
        variants[variant],
        sizes[size],
        className,
      )}
      {...props}
    >
      {loading && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
      {children}
    </button>
  );
}

export function Input({
  className,
  ...props
}: React.InputHTMLAttributes<HTMLInputElement>) {
  return (
    <input
      className={cn(
        'h-9 w-full rounded-lg border border-slate-700/90 bg-[#070B14] px-3 text-sm text-slate-100 placeholder:text-slate-500 focus:border-sky-500 focus:outline-none focus:ring-1 focus:ring-sky-500',
        className,
      )}
      {...props}
    />
  );
}

export function Select({
  className,
  children,
  ...props
}: React.SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select
      className={cn(
        'h-9 rounded-lg border border-slate-700/90 bg-[#070B14] px-3 text-sm text-slate-100 focus:border-sky-500 focus:outline-none focus:ring-1 focus:ring-sky-500',
        className,
      )}
      {...props}
    >
      {children}
    </select>
  );
}

export function Textarea({
  className,
  ...props
}: React.TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return (
    <textarea
      className={cn(
        'w-full rounded-lg border border-slate-700/90 bg-[#070B14] p-3 text-sm text-slate-100 placeholder:text-slate-500 focus:border-sky-500 focus:outline-none focus:ring-1 focus:ring-sky-500',
        className,
      )}
      {...props}
    />
  );
}

export function KpiCard({
  label,
  value,
  subtext,
  tone = 'default',
  icon,
}: {
  label: string;
  value: string | number;
  subtext?: string;
  tone?: 'default' | 'healthy' | 'warning' | 'critical' | 'info';
  icon?: React.ReactNode;
}) {
  const toneBorder = {
    default: 'border-slate-800/90',
    healthy: 'border-emerald-500/25',
    warning: 'border-amber-500/30',
    critical: 'border-rose-500/35',
    info: 'border-sky-500/25',
  };

  return (
    <Card className={cn('p-4', toneBorder[tone])}>
      <div className="flex items-center justify-between text-xs font-medium uppercase tracking-wider text-slate-400">
        <span>{label}</span>
        {icon && <span className="text-slate-400">{icon}</span>}
      </div>
      <div className="mt-2 text-2xl font-semibold tracking-tight text-slate-50 tabular-nums">
        {value}
      </div>
      {subtext && <div className="mt-1 text-xs text-slate-400">{subtext}</div>}
    </Card>
  );
}

export function Modal({
  open,
  onClose,
  title,
  description,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: string;
  children: React.ReactNode;
}) {
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-xs">
      <div className="max-h-[90vh] w-full max-w-xl overflow-y-auto rounded-xl border border-slate-700 bg-[#0D1321] p-6 shadow-2xl">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h3 className="text-lg font-semibold text-slate-100">{title}</h3>
            {description && <p className="mt-1 text-xs text-slate-400">{description}</p>}
          </div>
          <button
            onClick={onClose}
            className="rounded-lg p-1 text-slate-400 hover:bg-slate-800 hover:text-slate-100"
            aria-label="Close modal"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="mt-4">{children}</div>
      </div>
    </div>
  );
}

export function EmptyState({
  title,
  description,
  action,
}: {
  title: string;
  description: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-slate-800 bg-[#0D1321]/50 px-6 py-12 text-center">
      <Inbox className="h-8 w-8 text-slate-500" />
      <h4 className="mt-3 text-sm font-semibold text-slate-200">{title}</h4>
      <p className="mt-1 max-w-md text-xs text-slate-400">{description}</p>
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function ErrorState({
  message,
  onRetry,
}: {
  message: string;
  onRetry?: () => void;
}) {
  return (
    <div className="flex items-center justify-between gap-4 rounded-xl border border-rose-500/30 bg-rose-500/10 p-4 text-sm text-rose-200">
      <div className="flex items-center gap-3">
        <AlertTriangle className="h-5 w-5 shrink-0 text-rose-400" />
        <span>{message}</span>
      </div>
      {onRetry && (
        <Button variant="outline" size="sm" onClick={onRetry}>
          Retry
        </Button>
      )}
    </div>
  );
}

export function LoadingState({ label = 'Loading live operational telemetry...' }: { label?: string }) {
  return (
    <div className="flex items-center justify-center gap-3 py-16 text-sm text-slate-400">
      <Loader2 className="h-5 w-5 animate-spin text-sky-400" />
      <span>{label}</span>
    </div>
  );
}
