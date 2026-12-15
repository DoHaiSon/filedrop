// End to end over real WebRTC data channels (node-datachannel) and a real PeerJS
// relay running locally: relay registration, signaling, ICE, DTLS/SCTP, then the
// File Drop handshake, encryption and transfer.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { PeerServer } from 'peer';
import ndc from 'node-datachannel/polyfill';
import { createIdentity, keyHash } from '../../src/crypto.js';
import { newSessionId, buildReceiverLink, parseReceiverLink } from '../../src/id.js';
import { SenderSession, ReceiverSession } from '../../src/transfer.js';
import { randomBlob, memorySink, sameBytes } from '../unit/helpers.js';

Object.assign(globalThis, { RTCPeerConnection: ndc.RTCPeerConnection, RTCSessionDescription: ndc.RTCSessionDescription, RTCIceCandidate: ndc.RTCIceCandidate, window: globalThis });
const { startReceiver, connectSender } = await import('../../src/peer.js');

const PORT = 9300 + Math.floor(Math.random() * 500);
const options = { host: '127.0.0.1', port: PORT, secure: false, path: '/', key: 'peerjs', debug: 0, config: { iceServers: [] } };
let server;
const cleanup = [];

beforeAll(async () => { server = await new Promise((r) => { const s = PeerServer({ port: PORT, path: '/', host: '127.0.0.1' }, () => r(s)); }); });
afterAll(() => { for (const f of cleanup) try { f(); } catch { /* */ } server?.close?.(); });

// Starts a receiver page equivalent and returns its link plus what it received.
async function receiverPage({ decide = () => true } = {}) {
  const identity = await createIdentity();
  const sessionId = newSessionId();
  const link = buildReceiverLink('https://example.test/file-drop/', sessionId, await keyHash(identity.pub));
  const received = [];
  const sessions = [];
  const online = new Promise((resolve) => {
    const r = startReceiver(sessionId, {
      options,
      onStatus: (s) => { if (s === 'online') resolve(); },
      onChannel: (channel) => {
        const s = new ReceiverSession(channel, { identity, name: 'Máy tính' });
        sessions.push(s);
        s.on('offer', (o) => (decide(o) ? s.accept(o.batch, (meta) => { const m = memorySink(); received.push({ meta, m, from: s }); return m.sink; }) : s.reject(o.batch)));
        s.start().catch(() => {});
      },
    });
    cleanup.push(() => r.stop());
  });
  await online;
  return { link, received, sessions };
}

async function senderPage(link, name = 'Điện thoại') {
  const t = parseReceiverLink(link);
  const { channel } = await connectSender(t.sessionId, { options, timeoutMs: 15000 });
  const s = new SenderSession(channel, { identity: await createIdentity(), expectedKeyHash: t.keyHash, name });
  cleanup.push(() => s.close());
  await s.start();
  return s;
}

describe('end to end over WebRTC', () => {
  it('two senders on one QR transfer files at the same time, byte for byte', async () => {
    const rx = await receiverPage();
    const [s1, s2] = await Promise.all([senderPage(rx.link, 'Android'), senderPage(rx.link, 'iPhone')]);
    await new Promise((r) => setTimeout(r, 50));
    expect(rx.sessions.length).toBe(2);
    for (const s of [s1, s2]) expect(rx.sessions.some((r) => r.code === s.code && r.peerName === s.name)).toBe(true);
    const a = randomBlob(3 * 1024 * 1024 + 11, 'video.mp4');
    const b = randomBlob(700 * 1024, 'anh.jpg');
    const c = randomBlob(0, 'trong.txt');
    const [r1, r2] = await Promise.all([s1.sendBatch([a.file, c.file]), s2.sendBatch([b.file])]);
    expect(r1.accepted && r2.accepted).toBe(true);
    await new Promise((r) => setTimeout(r, 50));
    const byName = Object.fromEntries(rx.received.map((x) => [x.meta.name, x.m]));
    expect(sameBytes(byName['video.mp4'].bytes(), a.bytes)).toBe(true);
    expect(sameBytes(byName['anh.jpg'].bytes(), b.bytes)).toBe(true);
    expect(byName['trong.txt'].bytes().length).toBe(0);
  }, 60000);

  it('uses large chunks that fit the negotiated SCTP limit and moves 64 MiB', async () => {
    const rx = await receiverPage();
    const s = await senderPage(rx.link);
    expect(s.ch.maxMessageSize).toBeGreaterThanOrEqual(64 * 1024);
    const big = randomBlob(64 * 1024 * 1024, 'big.bin');
    const t0 = Date.now();
    await s.sendBatch([big.file]);
    const secs = (Date.now() - t0) / 1000;
    console.log(`64 MiB in ${secs.toFixed(1)} s, chunk ${rx.received[0].meta.cs} B, resends ${s.resends}`);
    expect(sameBytes(rx.received[0].m.bytes(), big.bytes)).toBe(true);
  }, 120000);

  it('a relay that answers with another receiver key is caught by the QR key hash', async () => {
    const rx = await receiverPage();
    const forged = parseReceiverLink(rx.link);
    const fake = buildReceiverLink('https://x/', forged.sessionId, await keyHash((await createIdentity()).pub));
    await expect(senderPage(fake)).rejects.toMatchObject({ code: 'keyMismatch' });
  }, 30000);

  it('over a relay, opens extra lanes and spreads the file across them', async () => {
    const rx = await receiverPage();
    const t = parseReceiverLink(rx.link);
    const { channel } = await connectSender(t.sessionId, { options, timeoutMs: 15000 });
    channel.route = async () => 'relay'; // pretend the path goes through a relay
    const s = new SenderSession(channel, { identity: await createIdentity(), expectedKeyHash: t.keyHash, name: 'Lanes' });
    cleanup.push(() => s.close());
    await s.start();
    const f = randomBlob(16 * 1024 * 1024 + 5, 'lanes.bin');
    await s.sendBatch([f.file]);
    const got = rx.received.find((r) => r.meta.name === 'lanes.bin');
    expect(sameBytes(got.m.bytes(), f.bytes)).toBe(true);
    // Lanes open in the background: wait for them, then send again through them.
    for (let k = 0; k < 100 && s.lanes.length < 3; k++) await new Promise((r) => setTimeout(r, 100));
    expect(s.lanes.length).toBe(3);
    const g = randomBlob(8 * 1024 * 1024 + 1, 'lanes2.bin');
    await s.sendBatch([g.file]);
    const got2 = rx.received.find((r) => r.meta.name === 'lanes2.bin');
    expect(sameBytes(got2.m.bytes(), g.bytes)).toBe(true);
    expect(rx.sessions[0].lanes.length).toBe(3);
  }, 60000);

  it('a rejected batch delivers nothing', async () => {
    const rx = await receiverPage({ decide: () => false });
    const s = await senderPage(rx.link);
    const res = await s.sendBatch([randomBlob(1000).file]);
    expect(res.accepted).toBe(false);
    expect(rx.received.length).toBe(0);
  }, 30000);

  it('a closed receiver page gives a clear error to the sender', async () => {
    const link = buildReceiverLink('https://x/', newSessionId(), new Uint8Array(16));
    await expect(senderPage(link)).rejects.toMatchObject({ code: 'notFound' });
  }, 30000);
});
