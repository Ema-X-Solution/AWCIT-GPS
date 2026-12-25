import { connect, Socket } from 'node:net';
import { connect as tlsConnect, TLSSocket } from 'node:tls';
import { Injectable, Logger } from '@nestjs/common';

export interface MailMessage {
  to: string[];
  subject: string;
  text: string;
}

/**
 * Outgoing mail over SMTP, with no dependency: the deployment points it at its own relay.
 * The same small client the api uses for password recovery; the two apps share no server package,
 * so each carries its own copy and both read the same SMTP_* environment.
 *
 * Configured by environment, all of it: `SMTP_HOST`, `SMTP_PORT` (587 STARTTLS by default, 465 for
 * implicit TLS), `SMTP_USER` / `SMTP_PASS` when the relay wants AUTH LOGIN, `SMTP_FROM`, and
 * `SMTP_SECURE=1` to force implicit TLS on another port. Without `SMTP_HOST` and `SMTP_FROM` the
 * mailer is unconfigured and `send` answers false instead of pretending - callers log that, because
 * a password-reset or alert email that silently never leaves is worse than a loud one.
 */
@Injectable()
export class Mailer {
  private readonly log = new Logger(Mailer.name);

  get configured(): boolean {
    return Boolean(process.env.SMTP_HOST?.trim() && process.env.SMTP_FROM?.trim());
  }

  /** Sends one plain-text message. Answers whether it was handed to the relay. */
  async send(message: MailMessage): Promise<boolean> {
    if (!this.configured) {
      this.log.warn('mail not sent: SMTP_HOST/SMTP_FROM are not configured');
      return false;
    }
    const host = process.env.SMTP_HOST!.trim();
    const port = Number(process.env.SMTP_PORT ?? 587) || 587;
    const secure = process.env.SMTP_SECURE === '1' || port === 465;
    const from = process.env.SMTP_FROM!.trim();
    const user = process.env.SMTP_USER?.trim();
    const pass = process.env.SMTP_PASS ?? '';
    const recipients = message.to.map((to) => to.trim()).filter(Boolean);
    if (!recipients.length) return false;

    let socket: Socket | TLSSocket = secure
      ? tlsConnect({ host, port, servername: host })
      : connect({ host, port });
    socket.setTimeout(10_000);
    try {
      const session = new SmtpSession(socket);
      await session.expect(220);
      let extensions = await session.command(`EHLO ${ehloName()}`, 250);
      if (!secure && /STARTTLS/i.test(extensions)) {
        await session.command('STARTTLS', 220);
        socket = tlsConnect({ socket, servername: host });
        socket.setTimeout(10_000);
        session.attach(socket);
        extensions = await session.command(`EHLO ${ehloName()}`, 250);
      }
      if (user) {
        await session.command('AUTH LOGIN', 334);
        await session.command(Buffer.from(user).toString('base64'), 334);
        await session.command(Buffer.from(pass).toString('base64'), 235);
      }
      await session.command(`MAIL FROM:<${addressOf(from)}>`, 250);
      for (const to of recipients) await session.command(`RCPT TO:<${addressOf(to)}>`, 250);
      await session.command('DATA', 354);
      await session.command(dataOf(from, recipients, message), 250);
      await session.command('QUIT', 221).catch(() => '');
      return true;
    } catch (err) {
      // The class of the failure, never the message: it can carry a reset link.
      this.log.warn(`mail to ${recipients.length} recipient(s) failed: ${(err as Error).message}`);
      return false;
    } finally {
      socket.destroy();
    }
  }
}

function ehloName(): string {
  return (process.env.SMTP_EHLO ?? 'awcit.local').trim() || 'awcit.local';
}

/** The bare address out of `Name <a@b>` or `a@b`, with anything that could break the envelope cut. */
function addressOf(value: string): string {
  const match = value.match(/<([^<>]+)>/);
  return (match ? match[1] : value).trim().replace(/[\r\n<>]/g, '');
}

function header(value: string): string {
  // Non-ASCII subjects travel as an RFC 2047 encoded word; CR/LF never survives into a header.
  const clean = value.replace(/[\r\n]+/g, ' ');
  return /^[\x20-\x7e]*$/.test(clean) ? clean : `=?UTF-8?B?${Buffer.from(clean, 'utf8').toString('base64')}?=`;
}

function dataOf(from: string, recipients: string[], message: MailMessage): string {
  const lines = [
    `From: ${header(from)}`,
    `To: ${recipients.map(header).join(', ')}`,
    `Subject: ${header(message.subject)}`,
    `Date: ${new Date().toUTCString()}`,
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=utf-8',
    'Content-Transfer-Encoding: 8bit',
    '',
    ...message.text.replace(/\r\n/g, '\n').split('\n'),
  ];
  // Dot-stuffing: a body line that is a single dot would end DATA early.
  return lines.map((line) => (line.startsWith('.') ? `.${line}` : line)).join('\r\n') + '\r\n.';
}

/** One SMTP conversation: replies are read line by line, multi-line replies to their last line. */
class SmtpSession {
  private buffer = '';
  private waiters: Array<{ resolve: (line: string) => void; reject: (err: Error) => void }> = [];
  private lines: string[] = [];

  constructor(socket: Socket | TLSSocket) {
    this.attach(socket);
  }

  attach(socket: Socket | TLSSocket): void {
    this.buffer = '';
    socket.on('data', (chunk: Buffer) => {
      this.buffer += chunk.toString('utf8');
      let at = this.buffer.indexOf('\r\n');
      while (at >= 0) {
        const line = this.buffer.slice(0, at);
        this.buffer = this.buffer.slice(at + 2);
        const waiter = this.waiters.shift();
        if (waiter) waiter.resolve(line);
        else this.lines.push(line);
        at = this.buffer.indexOf('\r\n');
      }
    });
    const fail = (err: Error) => {
      for (const waiter of this.waiters.splice(0)) waiter.reject(err);
    };
    socket.on('error', fail);
    socket.on('timeout', () => fail(new Error('SMTP timeout')));
    this.socket = socket;
  }

  private socket!: Socket | TLSSocket;

  private nextLine(): Promise<string> {
    const line = this.lines.shift();
    if (line !== undefined) return Promise.resolve(line);
    return new Promise((resolve, reject) => this.waiters.push({ resolve, reject }));
  }

  /** Reads one reply (all its lines) and checks its code. */
  async expect(code: number): Promise<string> {
    const seen: string[] = [];
    for (;;) {
      const line = await this.nextLine();
      seen.push(line);
      const match = line.match(/^(\d{3})([ -])/);
      if (!match) throw new Error(`unexpected SMTP reply: ${line.slice(0, 80)}`);
      if (match[2] === ' ') {
        const answered = Number(match[1]);
        if (answered !== code && !(code === 250 && answered === 251)) {
          throw new Error(`SMTP answered ${match[1]}, expected ${code}`);
        }
        return seen.join('\n');
      }
    }
  }

  async command(line: string, code: number): Promise<string> {
    this.socket.write(`${line}\r\n`);
    return this.expect(code);
  }
}
