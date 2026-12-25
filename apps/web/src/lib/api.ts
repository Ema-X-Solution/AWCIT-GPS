import { clearToken } from './auth';

export class ApiError extends Error {
  /** The status the api answered with. */
  status: number;
  /** The body as it came, for the screens that read a field error out of it. */
  raw: string;
  /** The `message` the api put in its body, one entry per refusal it listed. */
  messages: string[];

  constructor(status: number, raw: string, messages: string[] = []) {
    super(raw);
    this.name = 'ApiError';
    this.status = status;
    this.raw = raw;
    this.messages = messages;
  }
}

/** The `message` field of a refusal body: one sentence, or one per field that failed. */
function refusalMessages(raw: string): string[] {
  try {
    const body = JSON.parse(raw) as { message?: unknown };
    if (typeof body?.message === 'string') return [body.message];
    if (Array.isArray(body?.message)) return body.message.filter((line): line is string => typeof line === 'string');
  } catch {
    // Not JSON: a proxy or a crash page. The raw text is all there is, and the caller logs it.
  }
  return [];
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
    // Every read here is live data: a list that the browser kept from an earlier read would answer a
    // reconnect with what was true before the socket dropped, which is exactly the gap the reconnect
    // refetch is meant to close.
    cache: 'no-store',
    headers: { 'Content-Type': 'application/json', ...init.headers },
  });
  // A 401 means the session is gone (expired, or the account was deleted). A failed sign-in answers
  // 401 too, and the login screen shows that itself.
  if (res.status === 401 && path !== '/auth/login' && typeof window !== 'undefined') {
    await signOut();
  }
  if (!res.ok) {
    const raw = await res.text();
    throw new ApiError(res.status, raw, refusalMessages(raw));
  }
  const text = await res.text();
  return (text ? JSON.parse(text) : undefined) as T;
}
