// Preview build only: replaces src/peer.js. No relay, no WebRTC; the other device is
// simulated in this page with the real protocol, encryption and UI over a slowed-down
// in-memory channel, so the screens and the transfer progress can be seen anywhere.
import { createIdentity } from '../crypto.js';
import { parseReceiverLink } from '../id.js';
import { SenderSession, ReceiverSession } from '../transfer.js';
import { decodeHeader, T_DATA } from '../framing.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Slower with ?demo so a recording shows the progress.
const DELAY = typeof location !== 'undefined' && (new URLSearchParams(location.search).has('demo') || import.meta.env.VITE_FLOW_PREVIEW === '1') ? 45 : 12;

function memoryPair(delayPerData = DELAY) {
  const mk = () => ({ cb: null, closeCbs: [], closed: false, q: Promise.resolve() });
  const a = mk(), b = mk();
  const make = (self, other) => ({
    bufferedAmount: 0,
    maxMessageSize: 64 * 1024,
    send(u8) {
      const copy = new Uint8Array(u8);
      const slow = decodeHeader(copy).type === T_DATA;
      other.q = other.q.then(() => (slow ? sleep(delayPerData) : null)).then(() => { if (!other.closed) other.cb?.(copy.buffer); });
    },
    onMessage(cb) { self.cb = cb; },
    onClose(cb) { self.closeCbs.push(cb); },
    drained: () => Promise.resolve(),
    route: async () => 'local',
    close() { if (self.closed) return; self.closed = other.closed = true; for (const f of other.closeCbs) f(); },
  });
  return [make(a, b), make(b, a)];
}

function demoFile(name, size, type) {
  const u8 = new Uint8Array(size);
  for (let i = 0; i < size; i += 4096) u8[i] = i & 255;
  return new File([u8], name, { type });
}


// One set of receiver keys for the whole preview, so a receiver link copied on the
// Receive screen can be pasted on the Send screen and verified like the real thing.
// A fixed demo-only key, so a link copied from one demo page also verifies on another.
const DEMO_KEY = {"kty":"EC","crv":"P-256","x":"Ss-laeLZkivOLmcqm6zZbEX7tnvB64XLGlMZVgBNTzU","y":"kfWMLj3Z-bWgEiASAbDudYk2ShgVNEwU8B-5pOMtMgY","d":"G4zAIaHht2XVNVT3iJdhW5mpWN5uD6WUsQriTx0rSBM"};
let keys = null;
export async function receiverKeys() {
  if (keys) return keys;
  const s = crypto.subtle;
  const keyPair = { privateKey: await s.importKey('jwk', DEMO_KEY, { name: 'ECDH', namedCurve: 'P-256' }, false, ['deriveBits']) };
  const pub = new Uint8Array(await s.exportKey('raw', await s.importKey('jwk', { kty: 'EC', crv: 'P-256', x: DEMO_KEY.x, y: DEMO_KEY.y }, { name: 'ECDH', namedCurve: 'P-256' }, true, [])));
  return (keys = { keyPair, pub });
}

// The simulated phone connects a few seconds after the first-visit guide is closed,
// and only while the page is on Receive.
async function afterGuide() {
  for (;;) {
    while (document.querySelector('.tour') || document.documentElement.dataset.role === 'sender') await sleep(400);
    await sleep(3000);
    if (document.documentElement.dataset.role !== 'sender') return;
  }
}

export function startReceiver(sessionId, { onChannel, onStatus }) {
  setTimeout(() => onStatus('online'), 500);
  afterGuide().then(async () => {
    const [phone, page] = memoryPair();
    onChannel(page);
    const target = parseReceiverLink(document.querySelector('input.link')?.value);
    const s = new SenderSession(phone, { identity: await createIdentity(), expectedKeyHash: target.keyHash, name: 'Chrome · Android', opts: { meter: false } });
    await s.start();
    await sleep(1200);
    await s.sendBatch([
      demoFile('holiday-video.mp4', 18 * 1024 * 1024, 'video/mp4'),
      demoFile('beach-photo.jpg', 4 * 1024 * 1024, 'image/jpeg'),
      demoFile('notes.pdf', 1536 * 1024, 'application/pdf'),
    ]).catch(() => {});
  });
  return { stop() {} };
}

// The simulated computer on the other end answers with the preview's receiver keys and
// accepts after 2 seconds. A link from anywhere else fails the key check, as it should.
export async function connectSender() {
  await sleep(900);
  const [mine, theirs] = memoryPair();
  const r = new ReceiverSession(theirs, { identity: await receiverKeys(), name: 'Chrome · Windows', opts: { meter: false } });
  r.on('offer', async (o) => { await sleep(2000); r.accept(o.batch, () => ({ write: async () => {}, close: async () => ({}) })); });
  r.start().catch(() => {});
  return { channel: mine };
}
