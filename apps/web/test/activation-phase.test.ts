import { activationPhase, contactState } from '@/lib/activation-phase';

/**
 * The two decisions the activation screen makes on its own, held to the boundaries the review named:
 * 299/300/899/900/960 seconds, and a device that connects after the fifteen-minute mark.
 */
describe('the activation phase', () => {
  it('waits for five minutes, guides until fifteen, then reports a stalled activation', () => {
    expect(activationPhase(0)).toBe('waiting');
    expect(activationPhase(299)).toBe('waiting');
    expect(activationPhase(300)).toBe('guidance');
    expect(activationPhase(899)).toBe('guidance');
    expect(activationPhase(900)).toBe('stalled');
    expect(activationPhase(960)).toBe('stalled');
  });

  it('keeps watching however late the device is', () => {
    // Nothing in the phase function says "stop": a device that connects at minute 16 must still be
    // shown as connected when the next poll answers.
    expect(activationPhase(3600)).toBe('stalled');
    expect(activationPhase(86_400)).toBe('stalled');
  });

  it('treats a missing or nonsensical clock as zero rather than as a phase', () => {
    expect(activationPhase(Number.NaN)).toBe('waiting');
    expect(activationPhase(-5)).toBe('waiting');
  });
});

describe('the contact state', () => {
  const base = { firstLiveReceivedAt: null, firstReplayedReceivedAt: null, hasValidFix: false };

  it('says never when nothing arrived', () => {
    expect(contactState(null)).toBe('never');
    expect(contactState(base)).toBe('never');
  });

  it('does not call a replayed record a connection', () => {
    expect(contactState({ ...base, firstReplayedReceivedAt: '2026-12-16T09:00:00Z' })).toBe('replayed-only');
  });

  it('says connected without a fix when the device called but has no position', () => {
    expect(contactState({ ...base, firstLiveReceivedAt: '2026-12-16T09:00:00Z' })).toBe('live-no-fix');
  });

  it('says connected with a fix when both are true', () => {
    expect(contactState({ ...base, firstLiveReceivedAt: '2026-12-16T09:00:00Z', hasValidFix: true })).toBe('live-with-fix');
  });
});
