// Preview build only: replaces src/peer.js. No relay, no WebRTC; the other device is
// simulated in this page with the real protocol, encryption and UI over a slowed-down
// in-memory channel, so the screens and the transfer progress can be seen anywhere.
import { createIdentity } from '../crypto.js';
import { parseReceiverLink } from '../id.js';
import { SenderSession, ReceiverSession } from '../transfer.js';
import { decodeHeader, T_DATA } from '../framing.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function memoryPair(delayPerData = 12) {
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
let keys = null;
export async function receiverKeys() { return (keys ||= await createIdentity()); }

// The simulated phone connects a few seconds after the first-visit guide is closed.
async function afterGuide() {
  while (document.querySelector('.tour')) await sleep(400);
  await sleep(3000);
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
      demoFile('conference-photo.jpg', 4 * 1024 * 1024, 'image/jpeg'),
      demoFile('progress-report.pdf', 1536 * 1024, 'application/pdf'),
      demoFile('notes.txt', 2048, 'text/plain'),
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
