import { AuthController } from '../src/auth/auth.controller';
import { sessionToken } from './session-token';

/** The sign-in answer: the account in the body, the token only in the HttpOnly cookie. */
describe('login response', () => {
  it('carries no token in the body and sets it as an HttpOnly cookie', async () => {
    const auth = {
      login: jest.fn(async () => ({
        token: 'the-session-token',
        user: { id: 'u1', email: 'a@awcit.test', role: 'admin' },
      })),
    };
    const controller = new AuthController(auth as never);
    let cookies: string[] = [];
    const res = { setHeader: (_name: string, value: string | string[]) => { cookies = value as string[]; } };
    const body = await controller.login(
      { email: 'a@awcit.test', password: 'pw-123456' } as never,
      { ip: '127.0.0.1', headers: {} } as never,
      res,
    );
    expect(body).toEqual({ user: { id: 'u1', email: 'a@awcit.test', role: 'admin' } });
    expect(JSON.stringify(body)).not.toContain('the-session-token');
    expect(cookies[0]).toContain('awcit_session=the-session-token');
    expect(cookies[0]).toContain('HttpOnly');
    // And the cookie is where a test (or any non-browser client) reads the token from now.
    expect(sessionToken({ headers: { 'set-cookie': cookies } })).toBe('the-session-token');
  });
});
