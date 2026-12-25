import { newShareToken, openShareToken, sealShareToken, shareTokenLookup, shareTokenSupported } from '../src/shares/share-token';

const KEY = 'unit-test-share-key';

describe('share link tokens', () => {
  it('round-trips a token through the sealed column', () => {
    const token = newShareToken();
    const sealed = sealShareToken(token, KEY);
    expect(sealed).not.toContain(token);
    expect(openShareToken(sealed, KEY)).toBe(token);
  });

  it('seals the same token differently every time, and both copies open', () => {
    const token = newShareToken();
    const a = sealShareToken(token, KEY);
    const b = sealShareToken(token, KEY);
    expect(a).not.toBe(b);
    expect(openShareToken(a, KEY)).toBe(token);
    expect(openShareToken(b, KEY)).toBe(token);
  });

  it('finds a row by a value that is not the token, and the same token always finds the same row', () => {
    const token = newShareToken();
    const lookup = shareTokenLookup(token, KEY);
    expect(lookup).not.toContain(token);
    expect(shareTokenLookup(token, KEY)).toBe(lookup);
    expect(shareTokenLookup(newShareToken(), KEY)).not.toBe(lookup);
  });

  it('refuses a sealed value that was edited, rather than handing back a different link', () => {
    const sealed = sealShareToken(newShareToken(), KEY);
    const raw = Buffer.from(sealed, 'base64');
    raw[raw.length - 1] ^= 0xff;
    expect(openShareToken(raw.toString('base64'), KEY)).toBeNull();
  });

  it('refuses to read a token sealed under another key', () => {
    const sealed = sealShareToken(newShareToken(), KEY);
    expect(openShareToken(sealed, 'another-key')).toBeNull();
  });

  it('reports a deployment that has no key, and never stores a token without one', () => {
    const saved = process.env.SHARE_TOKEN_KEY;
    delete process.env.SHARE_TOKEN_KEY;
    try {
      expect(shareTokenSupported()).toBe(false);
      expect(() => sealShareToken('abc')).toThrow(/SHARE_TOKEN_KEY/);
      expect(() => shareTokenLookup('abc')).toThrow(/SHARE_TOKEN_KEY/);
      expect(openShareToken('whatever')).toBeNull();
    } finally {
      if (saved !== undefined) process.env.SHARE_TOKEN_KEY = saved;
    }
  });

  it('produces URL-safe tokens long enough not to be guessed', () => {
    const token = newShareToken();
    expect(token).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(token.length).toBeGreaterThanOrEqual(30);
  });
});
