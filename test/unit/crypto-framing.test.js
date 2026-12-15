import { describe, it, expect } from 'vitest';
import { createIdentity, deriveSession, sealFrame, openFrame, keyHash, checkKeyHash } from '../../src/crypto.js';
import { encodeHeader, decodeHeader, nonceFor, chunkSizeFor, chunkCount, chunkLength, T_DATA, OVERHEAD, MAX_CHUNK } from '../../src/framing.js';

async function pair() {
  const r = await createIdentity();
  const s = await createIdentity();
  const rk = await deriveSession(r, s.pub, 'receiver');
  const sk = await deriveSession(s, r.pub, 'sender');
  return { r, s, rk, sk };
}

describe('framing', () => {
  it('header round trip', () => {
    const h = decodeHeader(encodeHeader(2, 0xfffffffe, 123456));
    expect([h.type, h.file, h.chunk]).toEqual([2, 0xfffffffe, 123456]);
    expect(() => decodeHeader(new Uint8Array(3))).toThrow();
  });
  it('nonce = 4-byte file index + 8-byte counter, all distinct', () => {
    expect([...nonceFor(1, 2)]).toEqual([0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 2]);
    expect([...nonceFor(0, 2 ** 32 + 5)]).toEqual([0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 5]);
    const seen = new Set();
    for (let f = 0; f < 5; f++) for (let c = 0; c < 50; c++) seen.add(nonceFor(f, c).join());
    expect(seen.size).toBe(250);
  });
  it('chunk size respects maxMessageSize', () => {
    expect(chunkSizeFor(256 * 1024)).toBe(256 * 1024 - OVERHEAD);
    expect(chunkSizeFor(64 * 1024) + OVERHEAD).toBe(64 * 1024);
    expect(chunkSizeFor(1073741823)).toBe(MAX_CHUNK);
    expect(chunkSizeFor(undefined)).toBe(MAX_CHUNK);
    expect(() => chunkSizeFor(100)).toThrow();
  });
  it('chunk count and lengths', () => {
    expect(chunkCount(0, 10)).toBe(0);
    expect(chunkCount(10, 10)).toBe(1);
    expect(chunkCount(11, 10)).toBe(2);
    expect(chunkLength(25, 10, 2)).toBe(5);
    expect(chunkLength(25, 10, 1)).toBe(10);
    expect(chunkLength(25, 10, 3)).toBe(-1);
  });
});

describe('crypto', () => {
  it('both sides derive the same 6-digit code and matching keys', async () => {
    const { rk, sk } = await pair();
    expect(rk.code).toMatch(/^\d{6}$/);
    expect(rk.code).toBe(sk.code);
    const msg = new TextEncoder().encode('xin chào');
    const fr = await sealFrame(sk.sendKey, T_DATA, 3, 7, 8, msg);
    expect(fr.length).toBe(msg.length + OVERHEAD);
    expect(await openFrame(rk.recvKey, decodeHeader(fr), 8)).toEqual(msg);
  });
  it('directions use different keys', async () => {
    const { rk, sk } = await pair();
    const fr = await sealFrame(sk.sendKey, T_DATA, 0, 0, 1, new Uint8Array([1, 2, 3]));
    await expect(openFrame(sk.recvKey, decodeHeader(fr), 1)).rejects.toThrow();
    await expect(openFrame(rk.sendKey, decodeHeader(fr), 1)).rejects.toThrow();
  });
  it('a moved chunk, a changed header or a flipped bit fails the tag', async () => {
    const { rk, sk } = await pair();
    const fr = await sealFrame(sk.sendKey, T_DATA, 1, 4, 5, new Uint8Array(100));
    const moved = fr.slice(); moved.set(encodeHeader(T_DATA, 1, 5), 0);
    await expect(openFrame(rk.recvKey, decodeHeader(moved), 6)).rejects.toThrow();
    const otherFile = fr.slice(); otherFile.set(encodeHeader(T_DATA, 2, 4), 0);
    await expect(openFrame(rk.recvKey, decodeHeader(otherFile), 5)).rejects.toThrow();
    const flipped = fr.slice(); flipped[20] ^= 1;
    await expect(openFrame(rk.recvKey, decodeHeader(flipped), 5)).rejects.toThrow();
  });
  it('a third key gives a different code (swapped key is visible)', async () => {
    const r = await createIdentity(), s = await createIdentity(), m = await createIdentity();
    const real = await deriveSession(r, s.pub, 'receiver');
    const mitm = await deriveSession(s, m.pub, 'sender');
    expect(real.code).not.toBe(mitm.code);
  });
  it('key hash detects a different receiver key', async () => {
    const r = await createIdentity(), m = await createIdentity();
    const kh = await keyHash(r.pub);
    expect(kh.length).toBe(16);
    expect(await checkKeyHash(r.pub, kh)).toBe(true);
    expect(await checkKeyHash(m.pub, kh)).toBe(false);
  });
  it('rejects malformed public keys', async () => {
    const r = await createIdentity();
    await expect(deriveSession(r, new Uint8Array(65), 'receiver')).rejects.toThrow();
    await expect(deriveSession(r, new Uint8Array(10), 'receiver')).rejects.toThrow();
  });
  it('keys are not extractable in normal mode', async () => {
    const { sk } = await pair();
    expect(sk.sendKey.extractable).toBe(false);
  });
});
