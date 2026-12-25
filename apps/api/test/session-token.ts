/**
 * The session token out of a sign-in response's cookie.
 *
 * The login answer no longer carries the token in its body - the HttpOnly `awcit_session` cookie
 * is the only copy - so a test that needs a Bearer token reads it from `Set-Cookie`, the way the
 * browser receives it.
 */
export function sessionToken(res: { headers: Record<string, unknown> }): string {
  const cookies = res.headers['set-cookie'];
  const list = Array.isArray(cookies) ? cookies : [cookies];
  for (const cookie of list) {
    const match = typeof cookie === 'string' ? cookie.match(/(?:^|;\s*)awcit_session=([^;]+)/) : null;
    if (match) return match[1];
  }
  throw new Error('sign-in response carried no awcit_session cookie');
}
