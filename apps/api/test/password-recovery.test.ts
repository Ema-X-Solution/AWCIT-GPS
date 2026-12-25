import { createHash } from 'node:crypto';
import { createServer, Server, Socket } from 'node:net';
import { AuthService } from '../src/auth/auth.service';
import { Mailer } from '../src/common/mailer.service';
import { UsersController } from '../src/users/users.controller';

/** A one-conversation SMTP relay that records what it was told. */
function fakeRelay(): Promise<{ server: Server; port: number; received: string[] }> {
  const received: string[] = [];
  const server = createServer((socket: Socket) => {
    socket.write('220 relay ESMTP\r\n');
    let data = false;
    let authStep = 0;
    socket.on('data', (chunk) => {
      for (const line of chunk.toString().split('\r\n').filter(Boolean)) {
        received.push(line);
        if (data) {
          if (line === '.') { data = false; socket.write('250 queued\r\n'); }
          continue;
        }
        if (line.startsWith('EHLO')) socket.write('250-relay\r\n250 AUTH LOGIN\r\n');
        else if (line === 'AUTH LOGIN') { authStep = 1; socket.write('334 VXNlcm5hbWU6\r\n'); }
        else if (line.startsWith('MAIL FROM') || line.startsWith('RCPT TO')) socket.write('250 ok\r\n');
        else if (line === 'DATA') { data = true; socket.write('354 go\r\n'); }
        else if (line === 'QUIT') socket.write('221 bye\r\n');
        else if (authStep === 1) { authStep = 2; socket.write('334 UGFzc3dvcmQ6\r\n'); }
        else if (authStep === 2) { authStep = 0; socket.write('235 ok\r\n'); }
        else socket.write('250 ok\r\n');
      }
    });
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => {
    resolve({ server, port: (server.address() as { port: number }).port, received });
  }));
}

describe('mailer', () => {
  const env = { ...process.env };
  afterEach(() => { process.env = { ...env }; });

  it('answers false and sends nothing when SMTP is not configured', async () => {
    delete process.env.SMTP_HOST;
    delete process.env.SMTP_FROM;
    expect(new Mailer().configured).toBe(false);
    await expect(new Mailer().send({ to: ['a@b.test'], subject: 'x', text: 'y' })).resolves.toBe(false);
  });

  it('hands the message to the relay with AUTH LOGIN and dot-stuffing', async () => {
    const relay = await fakeRelay();
    process.env.SMTP_HOST = '127.0.0.1';
    process.env.SMTP_PORT = String(relay.port);
    process.env.SMTP_FROM = 'AWCIT <no-reply@awcit.test>';
    process.env.SMTP_USER = 'relay-user';
    process.env.SMTP_PASS = 'relay-pass';
    const sent = await new Mailer().send({
      to: ['user@awcit.test'], subject: 'reset', text: 'line one\n.\nline three',
    });
    relay.server.close();
    expect(sent).toBe(true);
    expect(relay.received).toContain('MAIL FROM:<no-reply@awcit.test>');
    expect(relay.received).toContain('RCPT TO:<user@awcit.test>');
    expect(relay.received).toContain('..'); // the lone dot, stuffed
    expect(relay.received).toContain(Buffer.from('relay-user').toString('base64'));
  });
});

describe('password recovery', () => {
  function harness(user: { id: string; email: string } | null) {
    const tokens = new Map<string, { userId: string; expiresAt: Date; usedAt: Date | null }>();
    const sent: Array<{ to: string[]; text: string }> = [];
    const prisma: Record<string, unknown> = {
      user: {
        findUnique: jest.fn(async () => user),
        update: jest.fn(async () => ({})),
      },
      passwordResetToken: {
        updateMany: jest.fn(async ({ where, data }: never) => {
          let count = 0;
          for (const [hash, row] of tokens) {
            const w = where as { tokenHash?: string; userId?: string; usedAt?: null; expiresAt?: { gt: Date } };
            if (w.tokenHash && hash !== w.tokenHash) continue;
            if (w.userId && row.userId !== w.userId) continue;
            if (w.usedAt === null && row.usedAt) continue;
            if (w.expiresAt && row.expiresAt <= w.expiresAt.gt) continue;
            row.usedAt = (data as { usedAt: Date }).usedAt;
            count += 1;
          }
          return { count };
        }),
        create: jest.fn(async ({ data }: never) => {
          const d = data as { tokenHash: string; userId: string; expiresAt: Date };
          tokens.set(d.tokenHash, { userId: d.userId, expiresAt: d.expiresAt, usedAt: null });
          return {};
        }),
        deleteMany: jest.fn(async () => ({ count: 0 })),
        findUnique: jest.fn(async ({ where }: never) => {
          const row = tokens.get((where as { tokenHash: string }).tokenHash);
          return row ? { ...row } : null;
        }),
      },
      $transaction: jest.fn(async (arg: unknown) =>
        typeof arg === 'function' ? (arg as (tx: unknown) => Promise<void>)(prisma) : Promise.all(arg as Promise<unknown>[])),
    };
    const mailer = { send: jest.fn(async (m: { to: string[]; text: string }) => { sent.push(m); return true; }) };
    const service = new AuthService(prisma as never, {} as never, mailer as never);
    const prismaView = prisma as { user: { update: jest.Mock } };
    return { service, prisma: prismaView, tokens, sent };
  }

  it('emails a single-use link, stores only its hash, and the link resets once', async () => {
    process.env.APP_BASE_URL = 'https://gps.example.com';
    const { service, prisma, tokens, sent } = harness({ id: 'u1', email: 'a@awcit.test' });
    await service.requestPasswordReset(' A@awcit.test ');
    expect(sent).toHaveLength(1);
    const token = sent[0].text.match(/token=([A-Za-z0-9_-]+)/)?.[1] as string;
    expect(token).toBeTruthy();
    expect([...tokens.keys()]).toEqual([createHash('sha256').update(token).digest('hex')]);

    await service.resetPasswordWithToken(token, 'new-password-1');
    expect(prisma.user.update).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 'u1' },
      data: expect.objectContaining({ sessionVersion: { increment: 1 } }),
    }));
    // Single-use: the same link again is refused.
    await expect(service.resetPasswordWithToken(token, 'new-password-2')).rejects.toThrow(/invalid or has expired/);
    delete process.env.APP_BASE_URL;
  });

  it('an unknown address gets the same silence: no token, no mail', async () => {
    const { service, tokens, sent } = harness(null);
    await service.requestPasswordReset('nobody@awcit.test');
    expect(tokens.size).toBe(0);
    expect(sent).toHaveLength(0);
  });

  it('asking again invalidates the previous link', async () => {
    const { service, sent } = harness({ id: 'u1', email: 'a@awcit.test' });
    await service.requestPasswordReset('a@awcit.test');
    const first = sent[0].text.match(/\(valid one hour\): (\S+)|token=([A-Za-z0-9_-]+)/);
    await service.requestPasswordReset('a@awcit.test');
    const firstToken = (first?.[1] ?? first?.[2]) as string;
    await expect(service.resetPasswordWithToken(firstToken, 'new-password-1')).rejects.toThrow(/invalid or has expired/);
  });
});

describe('user deletion', () => {
  function controller(admins: string[], roles: Record<string, string>) {
    const deleted: string[] = [];
    const tx = {
      $queryRaw: jest.fn(async () => admins.map((id) => ({ id }))),
      user: {
        findUnique: jest.fn(async ({ where }: never) => {
          const role = roles[(where as { id: string }).id];
          return role ? { role } : null;
        }),
        delete: jest.fn(async ({ where }: never) => { deleted.push((where as { id: string }).id); }),
      },
    };
    const prisma = { $transaction: async (fn: (t: unknown) => Promise<void>) => fn(tx) };
    return { users: new UsersController(prisma as never, {} as never), deleted };
  }
  const as = (sub: string) => ({ user: { sub } });

  it('an admin deletes a viewer', async () => {
    const { users, deleted } = controller(['admin-1'], { 'viewer-1': 'viewer' });
    await users.remove(as('admin-1'), 'viewer-1');
    expect(deleted).toEqual(['viewer-1']);
  });

  it('self-deletion is refused', async () => {
    const { users } = controller(['admin-1', 'admin-2'], { 'admin-1': 'admin' });
    await expect(users.remove(as('admin-1'), 'admin-1')).rejects.toThrow(/your own account/);
  });

  it('the last admin cannot be deleted, another admin can', async () => {
    const one = controller(['admin-1'], { 'admin-1': 'admin' });
    await expect(one.users.remove(as('admin-9'), 'admin-1')).rejects.toThrow(/last admin/);
    const two = controller(['admin-1', 'admin-2'], { 'admin-2': 'admin' });
    await two.users.remove(as('admin-1'), 'admin-2');
    expect(two.deleted).toEqual(['admin-2']);
  });
});
