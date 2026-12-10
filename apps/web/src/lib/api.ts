import { clearToken } from './auth';

export class ApiError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

/** Signs the browser out everywhere: the api clears its HttpOnly cookie, the page drops the markers. */
async function signOut(): Promise<void> {
  await fetch('/api/auth/logout', { method: 'POST' }).catch(() => undefined);
  clearToken();
  window.location.href = '/login';
}

/**
 * One call to the api. The session rides in an HttpOnly cookie the browser sends on its own, so no
 * token is ever read here.
 */
export async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(`/api${path}`, {
    ...init,
    headers: { 'Content-Type': 'application/json', ...init.headers },
  });
  // A 401 means the session is gone (expired, or the account was deleted). A failed sign-in answers
  // 401 too, and the login screen shows that itself.
  if (res.status === 401 && path !== '/auth/login' && typeof window !== 'undefined') {
    await signOut();
  }
  if (!res.ok) throw new ApiError(res.status, await res.text());
  const text = await res.text();
  return (text ? JSON.parse(text) : undefined) as T;
}
