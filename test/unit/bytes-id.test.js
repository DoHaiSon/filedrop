import { describe, it, expect } from 'vitest';
import { toHex, fromHex, toB64url, fromB64url, concat, equalBytes } from '../../src/bytes.js';
import { newSessionId, receiverRelayId, senderRelayId, buildReceiverLink, parseReceiverLink } from '../../src/id.js';

describe('bytes', () => {
  it('hex round trip', () => {
    const b = new Uint8Array([0, 1, 255, 16]);
    expect(toHex(b)).toBe('0001ff10');
    expect(fromHex('0001ff10')).toEqual(b);
    expect(() => fromHex('zz')).toThrow();
  });
  it('base64url round trip for every length', () => {
    for (let n = 0; n < 40; n++) {
      const b = crypto.getRandomValues(new Uint8Array(n));
      const s = toB64url(b);
      expect(s).not.toMatch(/[+/=]/);
      expect(fromB64url(s)).toEqual(b);
    }
    expect(() => fromB64url('a+b')).toThrow();
  });
  it('concat and equal', () => {
    expect(concat(new Uint8Array([1]), new Uint8Array([2, 3]))).toEqual(new Uint8Array([1, 2, 3]));
    expect(equalBytes(new Uint8Array([1, 2]), new Uint8Array([1, 2]))).toBe(true);
    expect(equalBytes(new Uint8Array([1, 2]), new Uint8Array([1, 3]))).toBe(false);
    expect(equalBytes(new Uint8Array([1]), new Uint8Array([1, 3]))).toBe(false);
  });
});

describe('ids and links', () => {
  it('relay ids start with a letter and are PeerJS-safe', () => {
    for (let k = 0; k < 50; k++) {
      const sid = newSessionId();
      expect(receiverRelayId(sid)).toMatch(/^qfd[0-9a-f]{32}$/);
    }
    expect(senderRelayId()).toMatch(/^qfs[0-9a-f]{24}$/);
  });
  it('link round trip, from a full URL or a bare fragment', () => {
    const sid = newSessionId();
    const kh = crypto.getRandomValues(new Uint8Array(16));
    const link = buildReceiverLink('https://example.github.io/file-drop/', sid, kh);
    expect(link.startsWith('https://example.github.io/file-drop/#r=')).toBe(true);
    for (const t of [link, ' ' + link + ' ', link.slice(link.indexOf('#'))]) {
      const p = parseReceiverLink(t);
      expect(p.sessionId).toBe(sid);
      expect(p.keyHash).toEqual(kh);
    }
  });
  it('rejects malformed links', () => {
    for (const t of ['', 'hello', 'https://x/#r=abc', 'https://x/#r=' + 'A'.repeat(22) + '.short', null]) {
      expect(parseReceiverLink(t)).toBeNull();
    }
  });
});
