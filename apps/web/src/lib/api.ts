// ============================================================================
// OpsSentinel Browser API Client
// Uses strictly relative URLs (/api/v1/*) proxied by Next.js to Core API.
// ============================================================================

const STORAGE_KEYS = {
  accessToken: 'opssentinel_access_token',
  refreshToken: 'opssentinel_refresh_token',
  activeOrgId: 'opssentinel_active_org_id',
} as const;

export function getStoredAccessToken(): string | null {
  if (typeof window === 'undefined') return null;
  return window.localStorage.getItem(STORAGE_KEYS.accessToken);
}

export function getStoredRefreshToken(): string | null {
  if (typeof window === 'undefined') return null;
  return window.localStorage.getItem(STORAGE_KEYS.refreshToken);
}

export function getStoredOrgId(): string | null {
  if (typeof window === 'undefined') return null;
  return window.localStorage.getItem(STORAGE_KEYS.activeOrgId);
}

export function saveSessionTokens(opts: {
  accessToken: string;
  refreshToken?: string;
  activeOrganisationId?: string;
}): void {
  if (typeof window === 'undefined') return;
  window.localStorage.setItem(STORAGE_KEYS.accessToken, opts.accessToken);
  if (opts.refreshToken) {
    window.localStorage.setItem(STORAGE_KEYS.refreshToken, opts.refreshToken);
  }
  if (opts.activeOrganisationId) {
    window.localStorage.setItem(STORAGE_KEYS.activeOrgId, opts.activeOrganisationId);
  }
}

export function setActiveOrgId(orgId: string): void {
  if (typeof window === 'undefined') return;
  window.localStorage.setItem(STORAGE_KEYS.activeOrgId, orgId);
}

export function clearSessionTokens(): void {
  if (typeof window === 'undefined') return;
  window.localStorage.removeItem(STORAGE_KEYS.accessToken);
  window.localStorage.removeItem(STORAGE_KEYS.refreshToken);
  window.localStorage.removeItem(STORAGE_KEYS.activeOrgId);
}

export class ApiError extends Error {
  public readonly status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

let refreshPromise: Promise<boolean> | null = null;

async function tryRefreshSession(): Promise<boolean> {
  if (refreshPromise) return refreshPromise;
  refreshPromise = (async () => {
    try {
      const refreshToken = getStoredRefreshToken();
      const resp = await fetch('/api/v1/auth/refresh', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify(refreshToken ? { refreshToken } : {}),
      });
      if (!resp.ok) return false;
      const data = await resp.json();
      if (data.accessToken) {
        saveSessionTokens({
          accessToken: data.accessToken,
          refreshToken: data.refreshToken,
          activeOrganisationId: data.activeOrganisationId,
        });
        return true;
      }
      return false;
    } catch {
      return false;
    } finally {
      refreshPromise = null;
    }
  })();
  return refreshPromise;
}

export async function apiFetch<T = any>(
  path: string,
  init: RequestInit = {},
  retryOn401 = true,
): Promise<T> {
  const headers = new Headers(init.headers || {});
  if (!headers.has('Content-Type') && init.body) {
    headers.set('Content-Type', 'application/json');
  }

  const token = getStoredAccessToken();
  if (token && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${token}`);
  }

  const orgId = getStoredOrgId();
  if (orgId && !headers.has('x-org-id')) {
    headers.set('x-org-id', orgId);
  }

  const resp = await fetch(path, {
    ...init,
    headers,
    credentials: 'include',
  });

  if (resp.status === 401 && retryOn401 && !path.includes('/auth/login') && !path.includes('/auth/refresh')) {
    const refreshed = await tryRefreshSession();
    if (refreshed) {
      return apiFetch<T>(path, init, false);
    }
  }

  if (!resp.ok) {
    let message = `Request failed (${resp.status})`;
    try {
      const errBody = await resp.json();
      message = errBody.message || errBody.error || message;
    } catch {
      // ignore json parse error
    }
    throw new ApiError(message, resp.status);
  }

  return (await resp.json()) as T;
}

export function formatRelativeTime(iso?: string | null): string {
  if (!iso) return 'Never';
  const diffSec = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 1000));
  if (diffSec < 10) return 'just now';
  if (diffSec < 60) return `${diffSec}s ago`;
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
  return `${Math.floor(diffSec / 86400)}d ago`;
}

export function formatDurationSeconds(seconds?: number | null): string {
  if (seconds === null || seconds === undefined || seconds === 0) return '—';
  if (seconds < 60) return `${seconds}s`;
  const mins = Math.floor(seconds / 60);
  const rem = seconds % 60;
  return rem > 0 ? `${mins}m ${rem}s` : `${mins}m`;
}
