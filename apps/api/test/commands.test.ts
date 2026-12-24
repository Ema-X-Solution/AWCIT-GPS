import {
  AWAITING_ANSWER, PHOTO_PAYLOADS, REPLY_WINDOW_MS, customPayload, describeAnswer, looksLikeHexBytes, orderByFor,
  payloadFor, queuedIdFromAnswer, replyWindowStart, statusFromAnswer, traccarCommandBody,
} from '../src/commands/commands.logic';

/**
 * What a command turns into before it reaches the gateway.
 *
 * The two things worth holding here are the ones a wrong answer would hide: the camera strings, which are
 * what the device acts on, and the text that Traccar would send as bytes instead of as text.
 */
describe('commands', () => {
  describe('the payload', () => {
    it('sends the two camera requests the reference platform sends', () => {
      expect(payloadFor('photo', { side: 'front' })).toBe('camreq:1,1');
      expect(payloadFor('photo', { side: 'both' })).toBe('camreq:1,3');
      expect(PHOTO_PAYLOADS.front).toBe('camreq:1,1');
    });

    it('refuses a photo request with no side instead of guessing one', () => {
      expect(() => payloadFor('photo', {})).toThrow(/الكاميرا/);
    });

    it('sends free text as it was typed, trimmed', () => {
      expect(payloadFor('custom', { text: '  getinfo \n' })).toBe('getinfo');
    });

    it('refuses empty text', () => {
      expect(() => customPayload('   ')).toThrow(/مطلوب/);
      expect(() => customPayload(undefined)).toThrow(/مطلوب/);
    });

    it('refuses a text Traccar would send as bytes rather than as characters', () => {
      // Traccar's Teltonika encoder treats an argument of hex pairs as raw bytes, so `1234` would reach
      // the device as two bytes and never as four characters.
      expect(looksLikeHexBytes('1234')).toBe(true);
      expect(looksLikeHexBytes('00ff')).toBe(true);
      expect(looksLikeHexBytes('12345')).toBe(false);
      expect(looksLikeHexBytes('getinfo')).toBe(false);
      expect(looksLikeHexBytes('camreq:1,1')).toBe(false);
      expect(() => customPayload('1234')).toThrow(/سادس عشرية/);
    });
  });

  describe('what Traccar is asked for', () => {
    it('is a custom GPRS command carrying the text', () => {
      expect(traccarCommandBody(7, 'getinfo', true)).toEqual({
        deviceId: 7,
        type: 'custom',
        textChannel: false,
        attributes: { data: 'getinfo' },
      });
    });

    it('asks Traccar to refuse rather than queue when the checkbox is off', () => {
      // `noQueue` is the reference's checkbox read backwards: off means the gateway must not hold the
      // command for a device that is away.
      expect(traccarCommandBody(7, 'getinfo', false).attributes).toEqual({ data: 'getinfo', noQueue: true });
    });
  });

  describe('the order the header asked for', () => {
    it('orders by the column the screen draws, not by a database name', () => {
      expect(orderByFor('attempts', 'asc')).toEqual([{ attempts: 'asc' }, { createdAt: 'desc' }]);
      expect(orderByFor('command', 'desc')).toEqual([{ payload: 'desc' }, { createdAt: 'desc' }]);
      expect(orderByFor('link', 'asc')).toEqual([{ channel: 'asc' }, { createdAt: 'desc' }]);
    });

    it('is newest first when nothing was asked for', () => {
      expect(orderByFor(undefined, undefined)).toEqual([{ createdAt: 'desc' }]);
      expect(orderByFor('when', 'asc')).toEqual([{ createdAt: 'asc' }]);
    });
  });

  describe('the answer', () => {
    it('reads a live send and a queued command apart', () => {
      expect(statusFromAnswer(200)).toBe('sent');
      expect(statusFromAnswer(202)).toBe('queued');
    });

    it('takes the queue row id out of the 202 body', () => {
      expect(queuedIdFromAnswer({ id: 91, deviceId: 7 })).toBe(91);
      expect(queuedIdFromAnswer({})).toBeNull();
      expect(queuedIdFromAnswer(null)).toBeNull();
    });

    it('keeps one line of what happened, without the gateway body', () => {
      expect(describeAnswer(202)).toBe('HTTP 202');
      expect(describeAnswer(400, 'الجهاز غير متصل')).toBe('HTTP 400 — الجهاز غير متصل');
    });
  });

  describe('an answer from the device', () => {
    it('is looked for ten minutes back, and no further', () => {
      // The window is what keeps an answer from being pinned to a command from another day.
      const at = new Date('2026-12-22T21:15:04.120Z');
      expect(REPLY_WINDOW_MS).toBe(10 * 60 * 1000);
      expect(replyWindowStart(at).toISOString()).toBe('2026-12-22T21:05:04.120Z');
    });

    it('belongs to a command that was sent, queued or delivered - not to a failed or answered one', () => {
      expect(AWAITING_ANSWER).toEqual(['sent', 'queued', 'delivered']);
      expect(AWAITING_ANSWER).not.toContain('failed');
      expect(AWAITING_ANSWER).not.toContain('answered');
    });
  });

});
