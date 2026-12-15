// PeerJS wrapper: signaling through a PeerJS relay, data over one WebRTC data channel.
import * as peerjs from 'peerjs';
import { createIdentity } from './crypto.js';

const Peer = peerjs.Peer || peerjs.default?.Peer;
import { receiverRelayId, senderRelayId } from './id.js';
import { codedError } from './transfer.js';

const DEFAULT_RELAY = 'wss://0.peerjs.com/';

// STUN finds each device's public address; TURN relays the (still end-to-end encrypted) data
// when the two networks block a direct path, e.g. mobile data against a university Wi-Fi.
// These are PeerJS's free public servers. VITE_ICE_SERVERS (JSON, an RTCIceServer list) adds
// your own, for example a TURN server on port 443 over TLS, which gets through strict firewalls.
const DEFAULT_ICE = [
  { urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] },
  { urls: ['turn:eu-0.turn.peerjs.com:3478', 'turn:us-0.turn.peerjs.com:3478'], username: 'peerjs', credential: 'peerjsp' },
];

// Servers fetched at start from VITE_ICE_URL (see loadIceServers), placed first.
let fetched = [];

export function iceServers(extra = import.meta.env?.VITE_ICE_SERVERS) {
  let more = [];
  try { if (extra) more = [].concat(JSON.parse(extra)); } catch { /* ignore a bad value */ }
  return [...fetched, ...more, ...DEFAULT_ICE];
}

// VITE_ICE_URL: an address that returns an RTCIceServer list as JSON, such as a TURN
// provider's credentials endpoint (Metered) or a small Cloudflare Worker. TURN providers
// hand out short-lived passwords this way, so they can't be written into the build.
// Asked once when the page starts; if it fails or is slow, the defaults are used.
export async function loadIceServers(url = import.meta.env?.VITE_ICE_URL, { fetchImpl = globalThis.fetch, timeoutMs = 4000 } = {}) {
  if (!url || typeof fetchImpl !== 'function') return fetched;
  const ctrl = typeof AbortController === 'function' ? new AbortController() : null;
  const timer = setTimeout(() => ctrl?.abort(), timeoutMs);
  try {
    const res = await fetchImpl(url, { cache: 'no-store', signal: ctrl?.signal, credentials: 'omit' });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const body = await res.json();
    const list = [].concat(Array.isArray(body) ? body : body?.iceServers || []);
    fetched = list.filter((s) => s && (typeof s.urls === 'string' || Array.isArray(s.urls)));
  } catch { fetched = []; } finally { clearTimeout(timer); }
  return fetched;
}

export function relayOptions(url = import.meta.env?.VITE_RELAY_URL || DEFAULT_RELAY) {
  const u = new URL(url);
  const secure = u.protocol === 'wss:' || u.protocol === 'https:';
  return {
    host: u.hostname,
    port: Number(u.port) || (secure ? 443 : 80),
    secure,
    path: u.pathname || '/',
    key: u.searchParams.get('key') || 'peerjs',
    debug: 0,
    config: { iceServers: iceServers() },
  };
}

import { addEstimator } from './speed.js';

// Which path WebRTC picked: 'local' (same Wi-Fi or Ethernet), 'direct' (straight across
// the internet) or 'relay' (through a TURN server; the data stays end-to-end encrypted).
// WebRTC tries them in that order by itself; this only reports the result.
export async function connectionRoute(pc) {
  if (!pc?.getStats) return null;
  const stats = await pc.getStats();
  const all = new Map();
  stats.forEach((r) => all.set(r.id, r));
  let pair = null;
  stats.forEach((r) => { if (r.type === 'transport' && r.selectedCandidatePairId) pair = all.get(r.selectedCandidatePairId); });
  if (!pair) stats.forEach((r) => { if (!pair && r.type === 'candidate-pair' && r.nominated && r.state === 'succeeded') pair = r; });
  if (!pair) return null;
  const a = all.get(pair.localCandidateId)?.candidateType;
  const b = all.get(pair.remoteCandidateId)?.candidateType;
  if (!a || !b) return null;
  if (a === 'relay' || b === 'relay') return 'relay';
  if (a === 'host' && (b === 'host' || b === 'prflx')) return 'local';
  return 'direct';
}

// Turn a PeerJS DataConnection (serialization 'raw') into a channel for transfer.js.
export function wrapConnection(conn) {
  const dc = conn.dataChannel;
  dc.binaryType = 'arraybuffer';
  dc.bufferedAmountLowThreshold = 1024 * 1024;
  const closeCbs = [];
  let closed = false;
  const fireClose = () => {
    if (closed) return;
    closed = true;
    for (const f of closeCbs) f();
  };
  // WebRTC's own estimate of the bandwidth out of this device, for the header meter.
  const dropEstimator = addEstimator(async () => {
    const pcx = conn.peerConnection;
    if (!pcx?.getStats) return null;
    let up = null;
    (await pcx.getStats()).forEach((r) => { if (r.type === 'candidate-pair' && r.nominated && r.availableOutgoingBitrate) up = r.availableOutgoingBitrate; });
    return up ? { up } : null;
  });
  closeCbs.push(dropEstimator);
  dc.addEventListener('close', fireClose);
  conn.on('close', fireClose);
  conn.on('error', fireClose);
  const pc = conn.peerConnection;
  pc?.addEventListener?.('connectionstatechange', () => {
    if (pc.connectionState === 'failed' || pc.connectionState === 'closed') fireClose();
  });
  let mms = pc?.sctp?.maxMessageSize;
  if (!mms) mms = 64 * 1024; // unknown: stay conservative
  return {
    peerId: conn.peer,
    route: () => connectionRoute(conn.peerConnection).catch(() => null),
    get bufferedAmount() { return dc.bufferedAmount; },
    maxMessageSize: mms,
    send(u8) { dc.send(u8); },
    onMessage(cb) { dc.addEventListener('message', (e) => cb(e.data)); },
    onClose(cb) { closeCbs.push(cb); },
    drained() {
      return new Promise((resolve) => {
        if (dc.bufferedAmount <= dc.bufferedAmountLowThreshold) return resolve();
        const t = setTimeout(done, 200);
        function done() { clearTimeout(t); dc.removeEventListener('bufferedamountlow', done); resolve(); }
        dc.addEventListener('bufferedamountlow', done);
      });
    },
    close() { try { conn.close(); } catch { /* ignore */ } fireClose(); },
  };
}

function whenOpen(conn, ms = 30000) {
  return new Promise((resolve, reject) => {
    if (conn.open) return resolve(conn);
    const t = setTimeout(() => reject(codedError('direct', 'Could not open a direct connection')), ms);
    conn.on('open', () => { clearTimeout(t); resolve(conn); });
    // PeerJS reports a failed WebRTC negotiation as "Negotiation of connection to … failed":
    // no network path between the two devices. Say that, not PeerJS's wording.
    conn.on('error', (e) => { clearTimeout(t); reject(codedError('direct', String(e?.type || e?.message || e))); });
    // Fail as soon as WebRTC gives up on every path, instead of waiting for the timeout.
    const pc = conn.peerConnection;
    pc?.addEventListener?.('iceconnectionstatechange', () => {
      if (pc.iceConnectionState === 'failed') { clearTimeout(t); reject(codedError('direct', 'No network path between the devices')); }
    });
  });
}

// Receiver: registers qfd<hex> on the relay and hands every incoming connection to onChannel.
export function startReceiver(sessionId, { onChannel, onStatus, PeerClass = Peer, options = relayOptions() }) {
  const peer = new PeerClass(receiverRelayId(sessionId), options);
  let stopped = false;
  peer.on('open', () => onStatus?.('online'));
  peer.on('disconnected', () => {
    if (stopped) return;
    onStatus?.('reconnecting');
    setTimeout(() => { if (!stopped && peer.disconnected && !peer.destroyed) peer.reconnect(); }, 1500);
  });
  peer.on('error', (e) => onStatus?.('error', e));
  peer.on('connection', (conn) => {
    whenOpen(conn).then((c) => onChannel(wrapConnection(c), c.peer)).catch(() => conn.close());
  });
  return { peer, stop() { stopped = true; peer.destroy(); } };
}

// Sender: registers qfs<random> and connects to the receiver.
export function connectSender(sessionId, { PeerClass = Peer, options = relayOptions(), timeoutMs = 30000 } = {}) {
  return new Promise((resolve, reject) => {
    const peer = new PeerClass(senderRelayId(), options);
    let settled = false;
    const fail = (e) => { if (settled) return; settled = true; peer.destroy(); reject(e); };
    const t = setTimeout(() => fail(codedError('connTimeout', 'Timed out connecting to the receiver')), timeoutMs);
    peer.on('error', (e) => {
      if (e?.type === 'peer-unavailable') fail(codedError('notFound', 'Receiver not found'));
      else if (e?.type === 'negotiation-failed' || /negotiation/i.test(e?.message || '')) fail(codedError('direct', 'No network path between the devices'));
      else if (e?.type === 'network' || e?.type === 'server-error' || e?.type === 'socket-error') fail(codedError('relay', 'Cannot reach the relay server'));
      else fail(codedError('relay', String(e?.type || e?.message || e)));
    });
    peer.on('open', () => {
      const conn = peer.connect(receiverRelayId(sessionId), { reliable: true, serialization: 'raw' });
      whenOpen(conn, timeoutMs).then((c) => {
        if (settled) return;
        settled = true;
        clearTimeout(t);
        // Signaling is no longer needed once the data channel is open.
        setTimeout(() => peer.disconnect(), 1000);
        const ch = wrapConnection(c);
        const close = ch.close;
        ch.close = () => { close(); peer.destroy(); };
        resolve({ channel: ch, peer });
      }).catch(fail);
    });
  });
}

// Fresh keys for each receiver page. (The preview build shares them with its simulated sender.)
export const receiverKeys = () => createIdentity();
