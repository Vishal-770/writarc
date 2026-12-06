import { publicError } from '@writarc/policy-ir/transaction-message';

export class ApiError extends Error {
  constructor(message: string, readonly status: number, readonly code?: string) {
    super(message);
    this.name = 'ApiError';
  }
}

export function getCsrfToken(): string {
  if (typeof window === 'undefined') return '';
  const fromStorage =
    window.sessionStorage.getItem('gwc_csrf') ||
    window.localStorage.getItem('gwc_csrf');
  if (fromStorage) return fromStorage;
  const match = document.cookie.match(/(?:^|;\s*)gwc_csrf=([^;]+)/);
  return match ? decodeURIComponent(match[1]) : '';
}

export function setCsrfToken(token: string): void {
  if (typeof window !== 'undefined') {
    if (token) {
      window.sessionStorage.setItem('gwc_csrf', token);
      window.localStorage.setItem('gwc_csrf', token);
    } else {
      window.sessionStorage.removeItem('gwc_csrf');
      window.localStorage.removeItem('gwc_csrf');
    }
  }
}

export function getActiveWorkspaceId(): string {
  if (typeof window === 'undefined') return '';
  return window.localStorage.getItem('gwc_workspace_id') ?? '';
}

export function setActiveWorkspaceId(id: string): void {
  if (typeof window !== 'undefined') {
    window.localStorage.setItem('gwc_workspace_id', id);
  }
}

export async function apiFetch<T = any>(path: string, init?: RequestInit, _retried = false): Promise<T> {
  const method = (init?.method ?? 'GET').toUpperCase();
  const headers: Record<string, string> = {
    'content-type': 'application/json',
    ...((init?.headers as Record<string, string>) ?? {}),
  };
  if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(method)) {
    const csrf = getCsrfToken();
    if (csrf) headers['x-csrf-token'] = csrf;
  }
  const res = await fetch(`/api/v1${path}`, {
    ...init,
    headers,
    credentials: 'include',
    signal: init?.signal ?? AbortSignal.timeout(150_000),
  }).catch((error: unknown) => {
    if (init?.signal?.aborted) throw error;
    throw new ApiError(publicError(error), 0, 'NETWORK_UNAVAILABLE');
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (
      res.status === 403 &&
      !_retried &&
      ['POST', 'PUT', 'PATCH', 'DELETE'].includes(method) &&
      (data?.error?.code === 'E_CSRF' || String(data?.error?.message ?? '').toLowerCase().includes('csrf'))
    ) {
      const meRes = await fetch('/api/v1/me', { credentials: 'include', signal: AbortSignal.timeout(15_000) });
      const meData = await meRes.json().catch(() => ({}));
      if (meRes.ok && meData?.csrfToken) {
        setCsrfToken(meData.csrfToken);
        return apiFetch<T>(path, init, true);
      }
    }
    throw new ApiError(publicError(data?.error?.message ?? `HTTP ${res.status}`), res.status, data?.error?.code);
  }
  if (path === '/me' && data?.csrfToken) {
    setCsrfToken(data.csrfToken);
  }
  return data as T;
}
