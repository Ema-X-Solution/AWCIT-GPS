import { BadRequestException } from '@nestjs/common';
import { Prisma } from '@awcit/db';
import { CommandKind, CommandSortKey, PhotoSide } from './commands.dto';

/**
 * The camera requests, as they travel on the wire.
 *
 * `camreq:1,1` is the front camera and `camreq:1,3` is both, which is what the reference platform's own
 * network traffic shows for the same two buttons. They are plain text on the device's GPRS command
 * channel; Traccar wraps them in codec 12 (type 5) unchanged.
 */
export const PHOTO_PAYLOADS: Record<PhotoSide, string> = { front: 'camreq:1,1', both: 'camreq:1,3' };

/**
 * A text that Traccar would send as bytes instead of as text.
 *
 * Its Teltonika encoder treats an argument made only of hex digit pairs (`1234`, `00ff`) as raw bytes and
 * everything else as ASCII. A command that happens to be spelled like that would reach the device as four
 * bytes rather than as the four characters somebody typed, and the operator would have no way to tell
 * from the screen. It is refused here, with the reason, instead of being sent as something else.
 */
export function looksLikeHexBytes(text: string): boolean {
  return /^([0-9A-Fa-f]{2})+$/.test(text);
}

/** What a `custom` command will carry, trimmed, or a refusal the screen can show word for word. */
export function customPayload(text: string | undefined): string {
  const trimmed = (text ?? '').trim();
  if (!trimmed) throw new BadRequestException('نص الأمر مطلوب');
  if (looksLikeHexBytes(trimmed)) {
    throw new BadRequestException(
      'النص كله أرقام سادس عشرية، وتراكر يبعته بايتات مش حروف. غيّر النص أو أضف حرفًا غير سادس عشري.',
    );
  }
  return trimmed;
}

/** The payload for one kind, and nothing invented for a kind that is not built. */
export function payloadFor(kind: CommandKind, input: { text?: string; side?: PhotoSide }): string {
  if (kind === 'photo') {
    const side = input.side;
    if (!side || !(side in PHOTO_PAYLOADS)) throw new BadRequestException('اختر الكاميرا');
    return PHOTO_PAYLOADS[side];
  }
  return customPayload(input.text);
}

/** The four states a logged command can be in. */
export type CommandStatus = 'sent' | 'queued' | 'delivered' | 'answered' | 'failed';

/**
 * How long after a command an answer still counts as its answer.
 *
 * A device replies within seconds; ten minutes is generous for a device that was offline and answered as
 * soon as it connected, and short enough that an answer is never pinned to a command from another day.
 */
export const REPLY_WINDOW_MS = 10 * 60 * 1000;

/** The states a command can be in and still be the one an answer belongs to. */
export const AWAITING_ANSWER: CommandStatus[] = ['sent', 'queued', 'delivered'];

/** When the window opens for an answer that reached us at `receivedAt`. */
export function replyWindowStart(receivedAt: Date): Date {
  return new Date(receivedAt.getTime() - REPLY_WINDOW_MS);
}

/**
 * What Traccar's answer means.
 *
 * 200 is a command written to a live session. 202 is a command Traccar has taken and will send when the
 * device next connects - the queue the owner asked us to use - and its body is that queued row, whose
 * `id` is what its delivery event will name later. Everything else is a refusal.
 */
export function statusFromAnswer(httpStatus: number): CommandStatus {
  if (httpStatus === 202) return 'queued';
  return 'sent';
}

/** The body of Traccar's command POST, for one device. */
export function traccarCommandBody(
  traccarDeviceId: number,
  payload: string,
  queueWhenOffline: boolean,
): Record<string, unknown> {
  return {
    deviceId: traccarDeviceId,
    // `custom` is the one type whose text is ours: the rest are Traccar's own named commands, which
    // would each need their own arguments and are not what this screen sends.
    type: 'custom',
    // GPRS, not SMS: phase one has no message gateway, and `textChannel` is what selects the SMS path.
    textChannel: false,
    attributes: {
      data: payload,
      // Traccar refuses instead of queueing when this is set. It is the modal's checkbox read backwards.
      ...(queueWhenOffline ? {} : { noQueue: true }),
    },
  };
}

/** A queued command's id out of Traccar's 202 body, or null when it is not the shape we expect. */
export function queuedIdFromAnswer(body: unknown): number | null {
  const id = (body as { id?: unknown } | null)?.id;
  return typeof id === 'number' && Number.isFinite(id) ? id : null;
}

/** The one-line record of what the gateway answered, kept in the log. */
export function describeAnswer(httpStatus: number, note?: string): string {
  return note ? `HTTP ${httpStatus} — ${note}` : `HTTP ${httpStatus}`;
}

/**
 * The order the log is read in, from the header the operator clicked.
 *
 * The screen sends the column it draws, not a database name, so a rename in the schema cannot quietly
 * reorder the table. Newest first is the default and the tie-breaker is the same column, so a page of
 * commands sent in the same millisecond still has one stable order.
 */
export function orderByFor(
  sort: CommandSortKey | undefined,
  dir: 'asc' | 'desc' | undefined,
): Prisma.DeviceCommandOrderByWithRelationInput[] {
  // Stated, not inferred: a bare ternary widens to `string`, and Prisma's SortOrder is the two words.
  const direction: 'asc' | 'desc' = dir === 'asc' ? 'asc' : 'desc';
  switch (sort) {
    case 'attempts': return [{ attempts: direction }, { createdAt: 'desc' }];
    case 'status': return [{ status: direction }, { createdAt: 'desc' }];
    case 'command': return [{ payload: direction }, { createdAt: 'desc' }];
    case 'link': return [{ channel: direction }, { createdAt: 'desc' }];
    default: return [{ createdAt: direction }];
  }
}

/** A device with no Traccar id cannot be reached at all: the gateway never saw it. */
export const NO_TRACCAR_DEVICE = 'الجهاز غير مربوط بتراكر، فلا يمكن إرسال أمر إليه';
