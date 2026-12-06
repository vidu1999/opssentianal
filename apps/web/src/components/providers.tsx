'use client';

import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { usePathname, useRouter } from 'next/navigation';
import type { UserRole } from '@opssentinel/shared-types';
import {
  apiFetch,
  clearSessionTokens,
  getStoredAccessToken,
  saveSessionTokens,
  setActiveOrgId,
} from '@/lib/api';

export interface AuthSessionState {
  user: {
    id: string;
    email: string;
    fullName: string;
    jobTitle?: string | null;
    timezone?: string | null;
    avatarUrl?: string | null;
    platformRole: string;
    lastLoginAt?: string | null;
    createdAt: string;
  };
  activeOrganisation: {
    id: string;
    name: string;
    slug: string;
    plan_tier: string;
    role_name: UserRole;
  };
  activeRole: UserRole;
  organisations: Array<{
    id: string;
    name: string;
    slug: string;
    plan_tier: string;
    role_name: UserRole;
  }>;
}

interface AuthContextValue {
  session: AuthSessionState | null;
  loading: boolean;
  sseConnected: boolean;
  refreshMe: () => Promise<void>;
  switchOrganisation: (orgId: string) => Promise<void>;
  logout: () => Promise<void>;
  setAuthFromLogin: (payload: {
    accessToken: string;
    refreshToken: string;
    activeOrganisationId: string;
  }) => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

const PUBLIC_PATHS = ['/login', '/register', '/forgot-password'];

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside Providers');
  return ctx;
}

export function Providers({ children }: { children: React.ReactNode }) {
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            staleTime: 6000,
            refetchOnWindowFocus: false,
            retry: 1,
          },
        },
      }),
  );

  const [session, setSession] = useState<AuthSessionState | null>(null);
  const [loading, setLoading] = useState(true);
  const [sseConnected, setSseConnected] = useState(false);
  const router = useRouter();
  const pathname = usePathname();

  const refreshMe = useCallback(async () => {
    try {
      const me = await apiFetch<AuthSessionState>('/api/v1/auth/me');
      if (me?.activeOrganisation?.id) {
        setActiveOrgId(me.activeOrganisation.id);
      }
      setSession(me);
    } catch {
      setSession(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refreshMe();
  }, [refreshMe]);

  useEffect(() => {
    if (loading) return;
    const isPublic = PUBLIC_PATHS.some((p) => pathname?.startsWith(p));
    if (!session && !isPublic) {
      router.replace('/login');
    }
  }, [loading, session, pathname, router]);

  // Live SSE Event Stream invalidating queries when backend emits updates
  useEffect(() => {
    if (!session) {
      setSseConnected(false);
      return;
    }
    const token = getStoredAccessToken();
    if (!token) return;

    const es = new EventSource(
      `/api/v1/events/stream?access_token=${encodeURIComponent(token)}`,
    );
    es.onopen = () => setSseConnected(true);
    es.onerror = () => setSseConnected(false);
    es.onmessage = (ev) => {
      try {
        const parsed = JSON.parse(ev.data || '{}');
        if (parsed.type && parsed.type !== 'heartbeat') {
          void queryClient.invalidateQueries();
        }
      } catch {
        // ignore malformed heartbeat
      }
    };
    return () => {
      es.close();
    };
  }, [session, queryClient]);

  const switchOrganisation = useCallback(
    async (orgId: string) => {
      setActiveOrgId(orgId);
      await refreshMe();
      await queryClient.invalidateQueries();
    },
    [refreshMe, queryClient],
  );

  const setAuthFromLogin = useCallback(
    async (payload: {
      accessToken: string;
      refreshToken: string;
      activeOrganisationId: string;
    }) => {
      saveSessionTokens(payload);
      await refreshMe();
      queryClient.clear();
    },
    [refreshMe, queryClient],
  );

  const logout = useCallback(async () => {
    try {
      await apiFetch('/api/v1/auth/logout', { method: 'POST' });
    } catch {
      // ignore
    }
    clearSessionTokens();
    setSession(null);
    queryClient.clear();
    router.replace('/login');
  }, [queryClient, router]);

  return (
    <QueryClientProvider client={queryClient}>
      <AuthContext.Provider
        value={{
          session,
          loading,
          sseConnected,
          refreshMe,
          switchOrganisation,
          logout,
          setAuthFromLogin,
        }}
      >
        {children}
      </AuthContext.Provider>
    </QueryClientProvider>
  );
}
