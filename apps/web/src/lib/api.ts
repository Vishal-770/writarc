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

export async function apiFetch<T = any>(path: string, init?: RequestInit): Promise<T> {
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
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.error?.message ?? `HTTP ${res.status}`);
  }
  return data as T;
}
