/**
 * The session itself is an HttpOnly cookie the api sets at sign-in, so no script on the page can read
 * the token. What is left here are two readable markers that hold nothing secret: whether a session
 * cookie is present, and the role, which the screens use to draw the right buttons. The api checks
 * the role on every request; these only decide what to show.
 */
const SIGNED_IN = 'awcit_signed_in';
const ROLE = 'awcit_role';

function cookie(name: string): string | null {
  if (typeof document === 'undefined') return null;
  const hit = document.cookie.split('; ').find((c) => c.startsWith(`${name}=`));
  return hit ? decodeURIComponent(hit.slice(name.length + 1)) : null;
}

export const isSignedIn = (): boolean => cookie(SIGNED_IN) === '1';

/** Drops the readable markers. The session cookie itself is cleared by POST /auth/logout. */
export function clearToken(): void {
  if (typeof document === 'undefined') return;
  document.cookie = `${SIGNED_IN}=; Path=/; Max-Age=0`;
  document.cookie = `${ROLE}=; Path=/; Max-Age=0`;
}

/** The role for display only: the api enforces permissions. */
export function tokenRole(): 'admin' | 'viewer' | null {
  const role = cookie(ROLE);
  return role === 'admin' || role === 'viewer' ? role : null;
}
