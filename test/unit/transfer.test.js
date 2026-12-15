import { describe, it, expect } from 'vitest';
import { createIdentity, keyHash } from '../../src/crypto.js';
import { SenderSession, ReceiverSession, cleanName } from '../../src/transfer.js';
import { decodeHeader, T_DATA, T_CTRL } from '../../src/framing.js';
import { channelPair, randomBlob, memorySink, sameBytes } from './helpers.js';

async function setup({ fault, back, opts = {}, wrongKey = false, mms } = {}) {
  const [sCh, rCh] = channelPair({ faultAtoB: fault, faultBtoA: back, maxMessageSize: mms });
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

  it('a file spanning the small first reads and the large ones arrives byte for byte', async () => {
    const t = await setup();
    await handshake(t);
    const a = randomBlob(6 * 1024 * 1024 + 12345, 'big.bin');
    const res = await t.sender.sendBatch([a.file]);
    expect(res.accepted).toBe(true);
    await new Promise((r) => setTimeout(r, 20));
    expect(sameBytes(t.sinks.get('big.bin').bytes(), a.bytes)).toBe(true);
    expect(t.sender.stats.firstMs).toBeGreaterThanOrEqual(0);
  });

  it('uses 64 KB chunks over a relay', async () => {
    const t = await setup({ mms: 1024 * 1024 });
    t.sCh.route = async () => 'relay';
    await handshake(t);
    let cs = 0;
    t.receiver.on('offer', (o) => { cs = o.files[0].cs; });
    await t.sender.sendBatch([randomBlob(200 * 1024).file]);
    expect(cs).toBe(64 * 1024);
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

  it('resends the bytes it first sent, even when reading the file again gives other bytes', async () => {
    // Like a phone photo whose second read differs: the hash must still match.
    const dropped = new Set();
    const fault = (u8) => { const h = decodeHeader(u8); if (h.type === T_DATA && h.chunk % 4 === 1 && !dropped.has(h.chunk)) { dropped.add(h.chunk); return null; } return u8; };
    const t = await setup({ fault, mms: 16 * 1024, opts: { resendMs: 200 } });
    await handshake(t);
    const a = randomBlob(12 * (16 * 1024 - 25));
    let reads = 0;
    const realSlice = a.file.slice.bind(a.file);
    a.file.slice = (s, e) => {
      const blob = realSlice(s, e);
      if (++reads <= 12) return blob;
      return { arrayBuffer: async () => { const b = new Uint8Array(await blob.arrayBuffer()); b[0] ^= 0xff; return b.buffer; } };
    };
    const done = [];
    t.receiver.on('fileDone', (d) => done.push(d));
    await t.sender.sendBatch([a.file]);
    expect(dropped.size).toBeGreaterThan(0);
    expect(done[0].ok).toBe(true);
    expect(t.sinks.get('f.bin').bytes()).toEqual(a.bytes);
  });

  it('finishes when acknowledgements get lost: a repeated chunk is acknowledged again', async () => {
    const t = await setup({ mms: 16 * 1024, opts: { resendMs: 200 } });
    await handshake(t);
    let lost = 0;
    const orig = t.receiver.sendCtrl.bind(t.receiver);
    t.receiver.sendCtrl = (m) => (m.t === 'ack' && lost < 3 && ++lost ? Promise.resolve() : orig(m));
    const a = randomBlob(8 * (16 * 1024 - 25));
    await t.sender.sendBatch([a.file]);
    expect(lost).toBe(3);
    expect(t.sinks.get('f.bin').bytes()).toEqual(a.bytes);
  });

  it('sends control messages in sequence order even when sealing takes uneven time', async () => {
    const seqs = [];
    const back = (u8) => { const h = decodeHeader(u8); if (h.type === T_CTRL) seqs.push(h.chunk); return u8; };
    const t = await setup({ back });
    await handshake(t);
    seqs.length = 0;
    await Promise.all([1, 2, 3, 4, 5].map((k) => t.receiver.sendCtrl({ t: 'ping', k: 'x'.repeat(k * 5000) })));
    expect(seqs.length).toBe(5);
    expect(seqs).toEqual([...seqs].sort((x, y) => x - y));
  });

  it('a slow link gets one probe chunk, never the whole window again', async () => {
    // Hold every data frame for 400 ms (a slow relay). With resendMs 150 the old code
    // sent every unacknowledged chunk again, which buried a slow relay in duplicates.
    const [sCh, rCh] = channelPair({ maxMessageSize: 16 * 1024 });
    const orig = sCh.send.bind(sCh);
    sCh.send = (u8) => { if (decodeHeader(u8).type === T_DATA) setTimeout(() => orig(u8), 400); else orig(u8); };
    const rid = await createIdentity();
    const receiver = new ReceiverSession(rCh, { identity: rid, name: 'r', opts: { resendMs: 150 } });
    const sender = new SenderSession(sCh, { identity: await createIdentity(), expectedKeyHash: await keyHash(rid.pub), name: 's', opts: { resendMs: 150 } });
    const m = memorySink();
    receiver.on('offer', (o) => receiver.accept(o.batch, () => m.sink));
    await Promise.all([sender.start(), receiver.start()]);
    const a = randomBlob(20 * (16 * 1024 - 25));
    await sender.sendBatch([a.file]);
    expect(sameBytes(m.bytes(), a.bytes)).toBe(true);
    expect(sender.resends).toBeLessThanOrEqual(3);
  });

  it('treats a silent peer as gone, and a goodbye closes the other side at once', async () => {
    const t = await setup({ opts: { pingMs: 50, idleMs: 200 } });
    await handshake(t);
    // Pings keep a quiet but present peer connected.
    await new Promise((r) => setTimeout(r, 400));
    expect(t.sender.closed).toBe(false);
    expect(t.receiver.closed).toBe(false);
    const closed = new Promise((r) => t.receiver.on('closed', r));
    t.sender.leave();
    await closed;
    expect(t.receiver.closed).toBe(true);

    let silent = false;
    const u = await setup({ back: (x) => (silent ? null : x), opts: { pingMs: 50, idleMs: 200 } });
    await handshake(u);
    silent = true; // the receiver goes quiet without closing anything
    const gone = new Promise((r) => u.sender.on('closed', r));
    await gone;
    expect(u.sender.closed).toBe(true);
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
    await expect(t.sender.sendBatch([randomBlob(5000).file])).rejects.toMatchObject({ code: 'fileFailed', params: { reason: 'sha256' } });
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
