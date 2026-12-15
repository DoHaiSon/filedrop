import { describe, it, expect } from 'vitest';
import { createIdentity, keyHash } from '../../src/crypto.js';
import { SenderSession, ReceiverSession, attachLane } from '../../src/transfer.js';
import { channelPair, randomBlob, memorySink, sameBytes } from './helpers.js';

async function setup({ laneFault } = {}) {
  const [sCh, rCh] = channelPair();
  sCh.route = async () => 'relay';
  sCh.bufferedAmount = 1; // the main connection looks busier, so lanes get chunks
  const lanes = [];
  sCh.openLane = async (token) => {
    const [a, b] = channelPair({ faultAtoB: laneFault ? (u8) => laneFault(a, u8) : undefined });
    lanes.push(a);
    attachLane(token, b);
    return a;
  };
  const rid = await createIdentity();
  const sid = await createIdentity();
  const receiver = new ReceiverSession(rCh, { identity: rid, name: 'R', opts: { meter: false } });
  const sender = new SenderSession(sCh, { identity: sid, expectedKeyHash: await keyHash(rid.pub), name: 'S', opts: { meter: false, resendMs: 300 } });
  const sinks = new Map();
  receiver.on('offer', (o) => receiver.accept(o.batch, (meta) => { const m = memorySink(); sinks.set(meta.name, m); return m.sink; }));
  await Promise.all([sender.start(), receiver.start()]);
  return { sender, receiver, sinks, lanes, sCh };
}

describe('lanes over a relay', () => {
  it('spreads chunks over extra connections and the file arrives whole', async () => {
    const t = await setup();
    const a = randomBlob(3 * 1024 * 1024 + 11, 'a.bin');
    const b = randomBlob(2 * 1024 * 1024, 'b.bin');
    await t.sender.sendBatch([a.file]);
    await t.sender.sendBatch([b.file]);
    expect(t.lanes.length).toBe(3);
    expect(t.receiver.lanes.length).toBe(3);
    expect(t.lanes.reduce((n, l) => n + l.sent, 0)).toBeGreaterThan(0);
    expect(sameBytes(t.sinks.get('a.bin').bytes(), a.bytes)).toBe(true);
    expect(sameBytes(t.sinks.get('b.bin').bytes(), b.bytes)).toBe(true);
  });

  it('a lane that drops and closes mid-file loses nothing', async () => {
    let n = 0;
    const t = await setup({ laneFault: (lane, u8) => { if (++n === 20) { lane.close(); return null; } return u8; } });
    const a = randomBlob(4 * 1024 * 1024 + 3, 'a.bin');
    await t.sender.sendBatch([a.file]);
    expect(sameBytes(t.sinks.get('a.bin').bytes(), a.bytes)).toBe(true);
    expect(t.sender.lanes.length).toBe(2);
  });

  it('a lane with an unknown token is closed', async () => {
    const [a, b] = channelPair();
    let closed = false;
    a.onClose(() => { closed = true; });
    expect(await attachLane('nobody', b)).toBe(false);
    await new Promise((r) => setTimeout(r, 10));
    expect(closed).toBe(true);
  }, 15000);
});

import { lanesFor } from '../../src/transfer.js';
describe('lanes for Apple devices', () => {
  it('opens more lanes when either end is Safari on an Apple device', () => {
    const chrome = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36 Edg/159.0.0.0';
    const iphone = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.2 Mobile/15E148 Safari/604.1';
    expect(lanesFor(3, chrome, 'Chrome · Windows')).toBe(3);
    expect(lanesFor(3, iphone, 'Edge · Windows')).toBe(5);
    expect(lanesFor(3, chrome, 'Safari · iPhone')).toBe(5);
  });
});
