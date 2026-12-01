const KEY = 'awcit.token';

export const getToken = (): string | null => (typeof window === 'undefined' ? null : localStorage.getItem(KEY));
export const setToken = (token: string): void => localStorage.setItem(KEY, token);
export const clearToken = (): void => localStorage.removeItem(KEY);

/** Reads the role from the JWT payload. Display only: the api enforces permissions. */
export function tokenRole(): 'admin' | 'viewer' | null {
  const token = getToken();
  if (!token) return null;
  try {
    return JSON.parse(atob(token.split('.')[1])).role ?? null;
  } catch {
    return null;
  }
}
