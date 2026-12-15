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
