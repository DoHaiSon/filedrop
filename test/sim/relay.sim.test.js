// A rough lossy-relay simulation, for measuring, not a test: SIM_LOSS=0.09 npx vitest run test/sim
import { it } from 'vitest';
import { createIdentity, keyHash } from '../../src/crypto.js';
import { SenderSession, ReceiverSession, attachLane } from '../../src/transfer.js';
import { randomBlob, memorySink } from '../unit/helpers.js';

const SCALE = Number(process.env.SIM_SCALE || 10);
const D = 360 / SCALE, RTO = 1000 / SCALE, LOSS = Number(process.env.SIM_LOSS || 0.03);
const RATE = (Number(process.env.SIM_MBPS || 4) * 1e6 / 8 / 1000) * SCALE; // bytes per ms

function makeLink() {
  let busyUntil = 0;
  return { tx(size) { const t = Math.max(performance.now(), busyUntil) + size / RATE; busyUntil = t; return t - performance.now(); } };
}
function simPair(link) {
  const mk = () => ({ cb: null, early: [], closeCbs: [], closed: false });
  const a = mk(), b = mk();
  function side(self, other) {
    let seq = 0, next = 0; const arrived = new Map();
    let cwnd = 64 * 1024 * 4, inflight = 0; const queue = []; let waiters = [];
    const deliver = (s, buf) => { arrived.set(s, buf); while (arrived.has(next)) { const m = arrived.get(next); arrived.delete(next); next++; if (other.cb) other.cb(m); else other.early.push(m); } };
    const pump = () => {
      while (queue.length && inflight + queue[0].size <= cwnd) {
        const m = queue.shift(); inflight += m.size; api.bufferedAmount -= m.size;
        const wire = link.tx(m.size);
        const lost = Math.random() < LOSS;
        if (lost) cwnd = Math.max(2 * 64 * 1024, cwnd / 2);
        setTimeout(() => {
          if (self.closed) return;
          deliver(m.s, m.buf);
          setTimeout(() => { inflight -= m.size; cwnd += (m.size * m.size) / cwnd; pump(); }, D);
        }, wire + D + (lost ? RTO : 0));
      }
      if (api.bufferedAmount < 1024 * 1024) { const w = waiters; waiters = []; w.forEach((f) => f()); }
    };
    const api = {
      bufferedAmount: 0, maxMessageSize: 256 * 1024, sent: 0,
      route: async () => 'relay',
      send(u8) { if (self.closed) throw new Error('closed'); this.sent++; const buf = new Uint8Array(u8).buffer; queue.push({ s: seq++, buf, size: buf.byteLength }); this.bufferedAmount += buf.byteLength; pump(); },
      onMessage(cb) { self.cb = cb; for (const m of self.early.splice(0)) cb(m); },
      onClose(cb) { self.closeCbs.push(cb); },
      drained() { return new Promise((r) => { if (api.bufferedAmount < 1024 * 1024) r(); else { waiters.push(r); setTimeout(r, 200); } }); },
      close() { if (self.closed) return; self.closed = other.closed = true; setTimeout(() => [...self.closeCbs, ...other.closeCbs].forEach((f) => f()), 0); },
    };
    return api;
  }
  return [side(a, b), side(b, a)];
}

async function run(lanes, size) {
  const up = makeLink(), down = makeLink();
  const pair = () => { const [s, r] = simPair(up); const [r2, s2] = simPair(down); 
    // join: sender sends on s, receives on s2; receiver sends on r2, receives on r
    const S = { ...s, onMessage: s2.onMessage, close() { s.close(); s2.close(); }, onClose: s.onClose };
    Object.defineProperty(S, 'bufferedAmount', { get: () => s.bufferedAmount });
    S.send = (u8) => s.send(u8); S.drained = () => s.drained();
    const R = { ...r2, onMessage: r.onMessage, close() { r.close(); r2.close(); }, onClose: r.onClose };
    Object.defineProperty(R, 'bufferedAmount', { get: () => r2.bufferedAmount });
    R.send = (u8) => r2.send(u8); R.drained = () => r2.drained();
    return [S, R]; };
  const [sCh, rCh] = pair();
  const laneObjs=[]; sCh.openLane = async (token) => { const [a, b] = pair(); laneObjs.push(a); attachLane(token, b); return a; };
  const rid = await createIdentity(), sid = await createIdentity();
  const receiver = new ReceiverSession(rCh, { identity: rid, name: 'R', opts: { meter: false } });
  const sender = new SenderSession(sCh, { identity: sid, expectedKeyHash: await keyHash(rid.pub), name: 'S', opts: { meter: false, lanes } });
  receiver.on('offer', (o) => receiver.accept(o.batch, () => memorySink().sink));
  await Promise.all([sender.start(), receiver.start()]);
  const a = randomBlob(size, 'a.bin');
  const t0 = performance.now();
  await sender.sendBatch([a.file]);
  const ms = (performance.now() - t0) * SCALE;

  sender.close(); receiver.close();
  return (size * 8 / ms / 1000).toFixed(2);
}

it('relay sim', async () => {
  const size = Number(process.env.SIM_MB || 8) * 1024 * 1024;
  for (const lanes of [0, 3]) {
    const r = []; for (let k = 0; k < 3; k++) r.push(await run(lanes, size));
    console.log(`SIM lanes=${lanes} loss=${LOSS} -> Mb/s`, r.join(' '));
  }
}, 600000);
