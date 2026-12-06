'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ChaosScenarioId } from '@opssentinel/shared-types';
import {
  Activity,
  BarChart3,
  Bell,
  Bot,
  Boxes,
  Building2,
  Cpu,
  FileText,
  Flame,
  GitFork,
  LayoutDashboard,
  LogOut,
  Menu,
  Network,
  Plus,
  ScrollText,
  Settings,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  User,
  Users,
  Wrench,
  X,
} from 'lucide-react';
import { useAuth } from '@/components/providers';
import { apiFetch } from '@/lib/api';
import { Badge, Button, Select, cn } from '@/components/ui/primitives';

interface NavGroup {
  label: string;
  items: Array<{
    href: string;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
  }>;
}

const NAV_GROUPS: NavGroup[] = [
  {
    label: 'Command',
    items: [
      { href: '/dashboard', label: 'Overview', icon: LayoutDashboard },
      { href: '/analytics', label: 'Operational Analytics', icon: BarChart3 },
    ],
  },
  {
    label: 'Observability',
    items: [
      { href: '/applications', label: 'Applications', icon: Boxes },
      { href: '/infrastructure', label: 'Infrastructure', icon: Cpu },
      { href: '/metrics', label: 'Metrics Explorer', icon: Activity },
      { href: '/logs', label: 'Log Explorer', icon: ScrollText },
      { href: '/traces', label: 'Distributed Traces', icon: GitFork },
      { href: '/dependencies', label: 'Dependency Map', icon: Network },
    ],
  },
  {
    label: 'Reliability & AI',
    items: [
      { href: '/alerts', label: 'Alert Management', icon: Bell },
      { href: '/incidents', label: 'Incident Command', icon: ShieldAlert },
      { href: '/ai-investigations', label: 'AI Investigations', icon: Bot },
      { href: '/remediation', label: 'Remediation Approval', icon: Wrench },
    ],
  },
  {
    label: 'Governance',
    items: [
      { href: '/team', label: 'Team & RBAC', icon: Users },
      { href: '/audit-logs', label: 'Audit Trail', icon: FileText },
      { href: '/settings', label: 'Settings', icon: Settings },
      { href: '/profile', label: 'User Profile', icon: User },
    ],
  },
];

export function AppShell({ children }: { children: React.ReactNode }) {
  const { session, loading, sseConnected, switchOrganisation, logout } = useAuth();
  const pathname = usePathname();
  const queryClient = useQueryClient();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [selectedScenario, setSelectedScenario] = useState<ChaosScenarioId>('db_connection_exhaustion');
  const [chaosBanner, setChaosBanner] = useState<string | null>(null);

  const demoQuery = useQuery({
    queryKey: ['demo-scenarios', session?.activeOrganisation?.id],
    queryFn: () => apiFetch<{ activeScenario: ChaosScenarioId; scenarios: any[] }>('/api/v1/demo/scenarios'),
    enabled: Boolean(session),
  });

  const triggerChaosMutation = useMutation({
    mutationFn: (scenarioId: ChaosScenarioId) =>
      apiFetch('/api/v1/demo/trigger', {
        method: 'POST',
        body: JSON.stringify({ scenarioId }),
      }),
    onSuccess: async (res: any) => {
      setChaosBanner(
        `Synthetic scenario '${res.activeScenario}' injected (${res.alertsTriggered} alert(s) triggered).`,
      );
      await queryClient.invalidateQueries();
      setTimeout(() => setChaosBanner(null), 6000);
    },
  });

  if (loading || !session) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#070B14] text-slate-400">
        <div className="flex items-center gap-3 text-sm">
          <Sparkles className="h-5 w-5 animate-pulse text-sky-400" />
          <span>Initialising OpsSentinel Enterprise Workspace...</span>
        </div>
      </div>
    );
  }

  return (
    <div className="flex min-h-screen bg-[#070B14] text-slate-100">
      {/* Sidebar */}
      <aside
        className={cn(
          'fixed inset-y-0 left-0 z-40 flex w-64 flex-col border-r border-slate-800/90 bg-[#0A0F1D] transition-transform lg:static lg:translate-x-0',
          mobileOpen ? 'translate-x-0' : '-translate-x-full',
        )}
      >
        <div className="flex h-16 items-center justify-between border-b border-slate-800/90 px-4">
          <Link href="/dashboard" className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-sky-500/15 border border-sky-400/30 text-sky-400">
              <ShieldCheck className="h-5 w-5" />
            </div>
            <div>
              <div className="text-sm font-bold tracking-tight text-slate-50">OpsSentinel</div>
              <div className="text-[10px] font-medium uppercase tracking-widest text-sky-400">
                Enterprise SRE & AI
              </div>
            </div>
          </Link>
          <button
            className="rounded p-1 text-slate-400 lg:hidden"
            onClick={() => setMobileOpen(false)}
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Active Org Selector */}
        <div className="border-b border-slate-800/80 p-3">
          <div className="mb-1.5 flex items-center justify-between text-[11px] font-medium uppercase tracking-wider text-slate-400">
            <span className="flex items-center gap-1">
              <Building2 className="h-3 w-3" /> Organisation
            </span>
            <Link href="/onboarding" className="flex items-center gap-0.5 text-sky-400 hover:underline">
              <Plus className="h-3 w-3" /> New
            </Link>
          </div>
          <Select
            className="w-full text-xs"
            value={session.activeOrganisation?.id || ''}
            onChange={(e) => void switchOrganisation(e.target.value)}
          >
            {session.organisations.map((org) => (
              <option key={org.id} value={org.id}>
                {org.name}
              </option>
            ))}
          </Select>
        </div>

        {/* Navigation Links */}
        <nav className="flex-1 space-y-5 overflow-y-auto px-3 py-4">
          {NAV_GROUPS.map((group) => (
            <div key={group.label}>
              <div className="mb-1.5 px-2.5 text-[10px] font-semibold uppercase tracking-widest text-slate-500">
                {group.label}
              </div>
              <div className="space-y-0.5">
                {group.items.map((item) => {
                  const Icon = item.icon;
                  const active =
                    pathname === item.href ||
                    (item.href !== '/dashboard' && pathname?.startsWith(`${item.href}/`));
                  return (
                    <Link
                      key={item.href}
                      href={item.href}
                      onClick={() => setMobileOpen(false)}
                      className={cn(
                        'flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-xs font-medium transition-colors',
                        active
                          ? 'bg-sky-500/15 text-sky-300 border border-sky-500/25'
                          : 'text-slate-400 hover:bg-slate-800/60 hover:text-slate-100',
                      )}
                    >
                      <Icon className={cn('h-4 w-4', active ? 'text-sky-400' : 'text-slate-400')} />
                      <span>{item.label}</span>
                    </Link>
                  );
                })}
              </div>
            </div>
          ))}
        </nav>

        {/* User Footer */}
        <div className="border-t border-slate-800/90 p-3">
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="truncate text-xs font-semibold text-slate-200">
                {session.user.fullName}
              </div>
              <div className="truncate text-[11px] text-slate-400">{session.user.email}</div>
            </div>
            <button
              onClick={() => void logout()}
              title="Sign out"
              className="rounded-lg p-2 text-slate-400 hover:bg-slate-800 hover:text-rose-400"
            >
              <LogOut className="h-4 w-4" />
            </button>
          </div>
          <div className="mt-2 flex items-center justify-between">
            <Badge variant="info">{session.activeRole}</Badge>
            <span className="flex items-center gap-1.5 text-[11px] text-slate-400">
              <span
                className={cn(
                  'h-2 w-2 rounded-full',
                  sseConnected ? 'bg-emerald-400 animate-pulse' : 'bg-amber-400',
                )}
              />
              {sseConnected ? 'Live Stream' : 'Polling'}
            </span>
          </div>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Top Command Header */}
        <header className="sticky top-0 z-30 flex flex-wrap items-center justify-between gap-3 border-b border-slate-800/90 bg-[#070B14]/95 px-4 py-2.5 backdrop-blur-md lg:px-6">
          <div className="flex items-center gap-3">
            <button
              className="rounded-lg border border-slate-800 p-1.5 text-slate-300 lg:hidden"
              onClick={() => setMobileOpen(true)}
            >
              <Menu className="h-4 w-4" />
            </button>
            <Badge variant="purple">SYNTHETIC DEMO LAB</Badge>
            <span className="hidden text-xs text-slate-400 xl:inline">
              Active Mode:{' '}
              <strong className="text-slate-200">
                {demoQuery.data?.activeScenario || 'normal'}
              </strong>
            </span>
          </div>

          {/* Deterministic Chaos Scenario Controller */}
          {session.activeRole !== 'VIEWER' && (
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center gap-1.5 text-xs text-slate-400">
                <Flame className="h-3.5 w-3.5 text-amber-400" />
                <span className="hidden sm:inline">Chaos Lab:</span>
              </div>
              <Select
                className="h-8 text-xs"
                value={selectedScenario}
                onChange={(e) => setSelectedScenario(e.target.value as ChaosScenarioId)}
              >
                <option value="normal">Normal Healthy Traffic</option>
                <option value="db_connection_exhaustion">DB Connection Pool Exhaustion</option>
                <option value="http_500_storm">HTTP 500 Canary Regression</option>
                <option value="latency_spike">Downstream Payment Latency Spike</option>
                <option value="memory_pressure">Container Memory Leak (94%)</option>
                <option value="service_unavailability">Service Unavailability (503)</option>
                <option value="dependency_failure">Cascading Dependency Timeout</option>
              </Select>
              <Button
                size="sm"
                variant="secondary"
                loading={triggerChaosMutation.isPending}
                onClick={() => triggerChaosMutation.mutate(selectedScenario)}
              >
                Inject Scenario
              </Button>
            </div>
          )}
        </header>

        {chaosBanner && (
          <div className="border-b border-sky-500/30 bg-sky-500/10 px-6 py-2 text-xs font-medium text-sky-200">
            {chaosBanner}
          </div>
        )}

        <main className="flex-1 p-4 lg:p-6">{children}</main>
      </div>
    </div>
  );
}
