import { describe, it, expect } from 'vitest';
import { createIdentity, keyHash } from '../../src/crypto.js';
import { SenderSession, ReceiverSession, cleanName } from '../../src/transfer.js';
import { decodeHeader, T_DATA, T_CTRL } from '../../src/framing.js';
import { channelPair, randomBlob, memorySink } from './helpers.js';

async function setup({ fault, opts = {}, wrongKey = false, mms } = {}) {
  const [sCh, rCh] = channelPair({ faultAtoB: fault, maxMessageSize: mms });
  const rid = await createIdentity();
  const sid = await createIdentity();
  const expected = await keyHash(wrongKey ? (await createIdentity()).pub : rid.pub);
  const receiver = new ReceiverSession(rCh, { identity: rid, name: 'Máy nhận', opts });
  const sender = new SenderSession(sCh, { identity: sid, expectedKeyHash: expected, name: 'Điện thoại', opts });
  const sinks = new Map();
  receiver.on('offer', (o) => receiver.accept(o.batch, (meta) => { const m = memorySink(); sinks.set(meta.name, m); return m.sink; }));
  return { sender, receiver, sinks, sCh, rCh };
}

async function handshake(t) {
  const [a, b] = await Promise.all([t.sender.start(), t.receiver.start()]);
  return [a, b];
}

describe('transfer', () => {
  it('handshake shows the same code and names on both sides', async () => {
    const t = await setup();
    const [a, b] = await handshake(t);
    expect(a).toBe(b);
    expect(t.sender.peerName).toBe('Máy nhận');
    expect(t.receiver.peerName).toBe('Điện thoại');
  });

  it('sender aborts when the receiver key does not match the QR', async () => {
    const t = await setup({ wrongKey: true });
    t.receiver.start().catch(() => {});
    await expect(t.sender.start()).rejects.toMatchObject({ code: 'keyMismatch' });
  });

  it('transfers several files including an empty one, byte for byte', async () => {
    const t = await setup();
    await handshake(t);
    const a = randomBlob(300 * 1024 + 7, 'a.bin');
    const b = randomBlob(0, 'empty.txt');
    const c = randomBlob(1000, 'c.jpg');
    const done = [];
    t.receiver.on('fileDone', (d) => done.push(d));
    const res = await t.sender.sendBatch([a.file, b.file, c.file]);
    expect(res.accepted).toBe(true);
    await new Promise((r) => setTimeout(r, 20));
    expect(done.map((d) => [d.file.name, d.ok])).toEqual([['a.bin', true], ['empty.txt', true], ['c.jpg', true]]);
    expect(t.sinks.get('a.bin').bytes()).toEqual(a.bytes);
    expect(t.sinks.get('empty.txt').bytes().length).toBe(0);
    expect(t.sinks.get('c.jpg').bytes()).toEqual(c.bytes);
  });

  it('every data frame fits the channel limit', async () => {
    let max = 0;
    const t = await setup({ mms: 16 * 1024, fault: (u8) => { max = Math.max(max, u8.length); return u8; } });
    await handshake(t);
    const a = randomBlob(100 * 1024);
    await t.sender.sendBatch([a.file]);
    expect(max).toBeLessThanOrEqual(16 * 1024);
    expect(t.sinks.get('f.bin').bytes()).toEqual(a.bytes);
  });

  it('a rejected batch sends no data', async () => {
    const [sCh, rCh] = channelPair();
    const rid = await createIdentity();
    const receiver = new ReceiverSession(rCh, { identity: rid, name: 'R' });
    const sender = new SenderSession(sCh, { identity: await createIdentity(), expectedKeyHash: await keyHash(rid.pub), name: 'S' });
    receiver.on('offer', (o) => receiver.reject(o.batch));
    await Promise.all([sender.start(), receiver.start()]);
    const before = sCh.sent;
    const res = await sender.sendBatch([randomBlob(50000).file]);
    expect(res.accepted).toBe(false);
    expect(sCh.sent - before).toBe(1); // only the offer
  });

  it('recovers from corrupted chunks through NACK', async () => {
    let n = 0;
    const fault = (u8) => { const h = decodeHeader(u8); if (h.type === T_DATA && ++n % 3 === 0) { u8[30] ^= 0xff; } return u8; };
    const t = await setup({ fault, mms: 16 * 1024 });
    await handshake(t);
    const a = randomBlob(200 * 1024);
    await t.sender.sendBatch([a.file]);
    expect(t.sinks.get('f.bin').bytes()).toEqual(a.bytes);
    expect(t.sender.resends).toBeGreaterThan(0);
  });

  it('recovers from dropped chunks, including the last one, by gap NACK and stall resend', async () => {
    const dropped = new Set();
    const fault = (u8) => { const h = decodeHeader(u8); if (h.type === T_DATA && (h.chunk === 2 || h.chunk === 9) && !dropped.has(h.chunk)) { dropped.add(h.chunk); return null; } return u8; };
    const t = await setup({ fault, mms: 16 * 1024, opts: { resendMs: 200 } });
    await handshake(t);
    const a = randomBlob(10 * (16 * 1024 - 25)); // exactly 10 chunks, last index 9
    await t.sender.sendBatch([a.file]);
    expect(dropped.size).toBe(2);
    expect(t.sinks.get('f.bin').bytes()).toEqual(a.bytes);
  });

  it('keeps the window: never more than windowBytes unacknowledged', async () => {
    const t = await setup({ mms: 16 * 1024, opts: { windowBytes: 64 * 1024 } });
    await handshake(t);
    let peak = 0;
    const orig = t.sCh.send.bind(t.sCh);
    t.sCh.send = (u8) => {
      const h = decodeHeader(u8);
      if (h.type === T_DATA && t.sender.active) peak = Math.max(peak, h.chunk + 1 - t.sender.active.acked);
      orig(u8);
    };
    await t.sender.sendBatch([randomBlob(400 * 1024).file]);
    expect(peak).toBeLessThanOrEqual(Math.floor((64 * 1024) / (16 * 1024 - 25)));
  });

  it('detects a wrong whole-file hash', async () => {
    const t = await setup();
    await handshake(t);
    const done = [];
    t.receiver.on('fileDone', (d) => done.push(d));
    // tamper the "end" message hash by replacing sendCtrl for that one message
    const orig = t.sender.sendCtrl.bind(t.sender);
    t.sender.sendCtrl = (m) => orig(m.t === 'end' ? { ...m, sha256: '00'.repeat(32) } : m);
    await expect(t.sender.sendBatch([randomBlob(5000).file])).rejects.toThrow(/sha256/);
    expect(done[0].ok).toBe(false);
    expect(t.sinks.get('f.bin').state().aborted).toBe(true);
  });

  it('ignores replayed control messages', async () => {
    const frames = [];
    const t = await setup({ fault: (u8) => { if (decodeHeader(u8).type === T_CTRL) frames.push(u8.slice()); return u8; } });
    await handshake(t);
    let offers = 0;
    t.receiver.on('offer', () => offers++);
    await t.sender.sendBatch([randomBlob(10).file]);
    t.rCh; // replay the first control frame (the offer) into the receiver
    await t.receiver._incoming(frames[0]);
    expect(offers).toBe(1);
  });

  it('closing mid-transfer aborts the receiver sink and fails the sender', async () => {
    let count = 0;
    const t = await setup({ mms: 16 * 1024 });
    await handshake(t);
    t.receiver.on('progress', () => { if (++count === 3) t.receiver.close(); });
    const results = [];
    t.receiver.on('fileDone', (d) => results.push(d));
    await expect(t.sender.sendBatch([randomBlob(2 * 1024 * 1024).file])).rejects.toThrow();
    expect(results[0]?.ok).toBe(false);
    expect(t.sinks.get('f.bin').state().aborted).toBe(true);
  });

  it('two batches on one connection use new file indexes', async () => {
    const t = await setup();
    await handshake(t);
    const r1 = await t.sender.sendBatch([randomBlob(10, 'x').file]);
    const r2 = await t.sender.sendBatch([randomBlob(10, 'y').file]);
    expect(r2.files[0].i).toBeGreaterThan(r1.files[0].i);
  });
});

describe('cleanName', () => {
  it('removes path parts and control characters', () => {
    { const n = cleanName('../../etc/passwd'); expect(n).not.toMatch(/[\/]/); expect(n.startsWith('.')).toBe(false); }
    expect(cleanName('a/b\\c:d')).toBe('a_b_c_d');
    expect(cleanName('')).toBe('file');
    expect(cleanName('.bashrc')).toBe('_bashrc');
    expect(cleanName('ảnh đẹp.jpg')).toBe('ảnh đẹp.jpg');
    const long = cleanName('x'.repeat(300) + '.pdf');
    expect(long.length).toBe(200);
    expect(long.endsWith('.pdf')).toBe(true);
  });
});
