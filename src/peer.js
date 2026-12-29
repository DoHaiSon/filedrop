// PeerJS wrapper: signaling through a PeerJS relay, data over one WebRTC data channel.
import * as peerjs from 'peerjs';
import { createIdentity } from './crypto.js';

const Peer = peerjs.Peer || peerjs.default?.Peer;
import { receiverRelayId, senderRelayId } from './id.js';
import { codedError } from './transfer.js';

const DEFAULT_RELAY = 'wss://0.peerjs.com/';

// STUN finds each device's public address; TURN relays the (still end-to-end encrypted)
// data when the two networks block a direct path, e.g. a university Wi-Fi that keeps
// devices apart. See src/ice.js for which relays are offered and how they are checked.
import { STUN, PEERJS_TURN, staticTurn, pickServers, hasRelay, stunOnlyServers } from './ice.js';
import { enhanceIce } from './ice-tuning.js';

function directOnlyConfig(cfg) {
  return { ...cfg, iceServers: stunOnlyServers(cfg?.iceServers || []) };
}

// Servers chosen at start by loadIceServers, and whether one of our own relays answered.
let fetched = [];
let relayOk = false;
// One config object shared by every Peer. PeerJS reads it when each connection is made,
// so the page can draw and wait for the relay check at the same time.
const sharedConfig = { iceServers: [], bundlePolicy: 'max-bundle', iceCandidatePoolSize: 2 };
// Settles when the relay check is done (or straight away when none is running).
let iceReady = Promise.resolve();

export function iceServers(extra = import.meta.env?.VITE_ICE_SERVERS) {
  let more = [];
  try { if (extra) more = [].concat(JSON.parse(extra)); } catch { /* ignore a bad value */ }
  // PeerJS's free relay is unreliable, so it is kept only when none of ours works.
  return [...fetched, ...more, STUN, ...(relayOk ? [] : [PEERJS_TURN])];
}
sharedConfig.iceServers = iceServers();

// VITE_ICE_URL: an address that returns an RTCIceServer list as JSON, such as the
// Cloudflare Worker in cloudflare/. VITE_TURN_HOST/USERNAME/PASSWORD: a TURN server with
// fixed credentials (ExpressTURN and the like). Each relay is checked from this browser
// and only the ones that answer are used.
export function loadIceServers(...args) {
  iceReady = checkIceServers(...args).catch(() => fetched);
  return iceReady;
}

async function checkIceServers(url = import.meta.env?.VITE_ICE_URL, { fetchImpl = globalThis.fetch, timeoutMs = 4000, env = import.meta.env || {}, probe } = {}) {
  const providers = [];
  if (url && typeof fetchImpl === 'function') {
    const ctrl = typeof AbortController === 'function' ? new AbortController() : null;
    const timer = setTimeout(() => ctrl?.abort(), timeoutMs);
    try {
      const res = await fetchImpl(url, { cache: 'no-store', signal: ctrl?.signal, credentials: 'omit' });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const body = await res.json();
      const list = [].concat(Array.isArray(body) ? body : body?.iceServers || [])
        .filter((s) => s && (typeof s.urls === 'string' || Array.isArray(s.urls)));
      providers.push({ name: 'Cloudflare', servers: list });
    } catch { /* this provider is out for now */ } finally { clearTimeout(timer); }
  }
  const fixed = staticTurn(env);
  if (fixed.length) providers.push({ name: new URL('http://' + fixed[0].urls[0].replace(/^turns?:/, '').replace(/\?.*$/, '')).hostname, servers: fixed });
  const picked = await pickServers(providers, probe ? { probe } : undefined);
  fetched = picked.servers;
  relayOk = picked.relayOk;
  sharedConfig.iceServers = iceServers();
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
    config: sharedConfig,
  };
}


import { connectionRoute } from './peer-route.js';
import { attachLane } from './transfer.js';
import { noteTransfer } from './diag.js';
import { track } from './diag.js';
export { connectionRoute };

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
  dc.addEventListener('close', fireClose);
  conn.on('close', fireClose);
  conn.on('error', fireClose);
  const pc = conn.peerConnection;
  pc?.addEventListener?.('connectionstatechange', () => {
    if (pc.connectionState === 'failed' || pc.connectionState === 'closed') fireClose();
  });
  // 'disconnected' can recover by itself, so give it a few seconds before calling it gone.
  let lostTimer = null;
  pc?.addEventListener?.('iceconnectionstatechange', () => {
    const s = pc.iceConnectionState;
    if (s === 'disconnected') { if (!lostTimer) lostTimer = setTimeout(fireClose, 10000); }
    else { clearTimeout(lostTimer); lostTimer = null; if (s === 'failed' || s === 'closed') fireClose(); }
  });
  // Hold messages that arrive before anyone listens (a lane waits for its session).
  const early = [];
  let onMsg = null;
  dc.addEventListener('message', (e) => { if (onMsg) onMsg(e.data); else if (early.length < 4096) early.push(e.data); });
  let mms = pc?.sctp?.maxMessageSize;
  if (!mms) mms = 64 * 1024; // unknown: stay conservative
  return {
    peerId: conn.peer,
    route: () => connectionRoute(conn.peerConnection).catch(() => null),
    get bufferedAmount() { return dc.bufferedAmount; },
    maxMessageSize: mms,
    report(x) { noteTransfer(pc?.__fdDiag, x); },
    send(u8) { dc.send(u8); },
    onMessage(cb) { onMsg = cb; for (const d of early.splice(0)) cb(d); },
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
  // Honor phase-1 direct-only offers so the receiver also avoids allocating TURN.
  if (typeof peer._handleMessage === 'function') {
    const origHandle = peer._handleMessage.bind(peer);
    peer._handleMessage = (msg) => {
      if (msg?.type === 'OFFER' && msg?.payload?.metadata?.directOnly === true && peer.options?.config) {
        const origCfg = peer.options.config;
        peer.options.config = directOnlyConfig(origCfg);
        try {
          return origHandle(msg);
        } finally {
          peer.options.config = origCfg;
        }
      }
      return origHandle(msg);
    };
  }
  peer.on('open', () => onStatus?.('online'));
  peer.on('disconnected', () => {
    if (stopped) return;
    onStatus?.('reconnecting');
    setTimeout(() => { if (!stopped && peer.disconnected && !peer.destroyed) peer.reconnect(); }, 1500);
  });
  peer.on('error', (e) => onStatus?.('error', e));
  peer.on('connection', (conn) => {
    const lane = conn.metadata?.lane;
    if (typeof lane === 'string') {
      // Extra lanes are only opened when the path is already relayed, so skip delay.
      enhanceIce(conn.peerConnection, { relayDelayMs: 0 });
      whenOpen(conn).then((c) => attachLane(lane, wrapConnection(c))).catch(() => conn.close());
      return;
    }
    const isDirect = conn.metadata?.directOnly === true;
    enhanceIce(conn.peerConnection, { relayDelayMs: isDirect ? 0 : 2000 });
    track(conn.peerConnection, isDirect ? 'receiver (direct)' : 'receiver');
    whenOpen(conn).then((c) => onChannel(wrapConnection(c), c.peer)).catch(() => conn.close());
  });
  return { peer, stop() { stopped = true; peer.destroy(); } };
}

// Sender: registers qfs<random> and connects to the receiver.
export async function connectSender(sessionId, opts = {}) {
  // A sender usually connects right after the page opens: wait for the relay check
  // (it gives up after a few seconds) so the first try already has working relays.
  await Promise.race([iceReady, new Promise((r) => setTimeout(r, 5000))]);
  return connectNow(sessionId, opts);
}

// Wait for ICE gathering to finish (plus a short grace period) or a max cap before
// disconnecting signaling, so late trickled srflx/host candidates still arrive.
function disconnectAfterGathering(peer, pc) {
  let done = false;
  let grace = null;
  const finish = () => {
    if (done) return;
    done = true;
    clearTimeout(cap);
    clearTimeout(grace);
    pc?.removeEventListener?.('icegatheringstatechange', onState);
    if (!peer.destroyed) peer.disconnect();
  };
  const onState = () => {
    if (pc?.iceGatheringState === 'complete' && grace === null) {
      grace = setTimeout(finish, 1000);
    }
  };
  const cap = setTimeout(finish, 8000);
  if (!pc || pc.iceGatheringState === 'complete') grace = setTimeout(finish, 1000);
  else pc.addEventListener?.('icegatheringstatechange', onState);
}

function connectNow(sessionId, { PeerClass = Peer, options = relayOptions(), timeoutMs = 30000, directTimeoutMs = 4500 } = {}) {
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
      const fullCfg = peer.options?.config || options?.config;
      const tryDirectFirst = hasRelay(fullCfg?.iceServers || []);

      const openAttempt = ({ directOnly, attemptTimeoutMs }) => {
        let conn;
        if (directOnly && peer.options?.config) {
          const origCfg = peer.options.config;
          peer.options.config = directOnlyConfig(fullCfg);
          try {
            conn = peer.connect(receiverRelayId(sessionId), { reliable: true, serialization: 'raw', metadata: { directOnly: true } });
          } finally {
            peer.options.config = origCfg;
          }
        } else {
          conn = peer.connect(receiverRelayId(sessionId), { reliable: true, serialization: 'raw' });
        }
        enhanceIce(conn.peerConnection, { relayDelayMs: directOnly ? 0 : 2000 });
        track(conn.peerConnection, directOnly ? 'sender (direct)' : 'sender');
        return whenOpen(conn, attemptTimeoutMs).catch((err) => {
          try { conn.close(); } catch { /* already closed */ }
          throw err;
        });
      };

      const finish = (c) => {
        if (settled) return;
        settled = true;
        clearTimeout(t);
        // Keep signaling briefly until ICE gathering completes so trickled candidates arrive.
        disconnectAfterGathering(peer, c.peerConnection);
        const ch = wrapConnection(c);
        const close = ch.close;
        ch.close = () => { close(); peer.destroy(); };
        // Extra connections over a slow relay: signaling is needed again for a moment.
        let online = null;
        let idle = null;
        ch.openLane = (token) => {
          if (peer.destroyed) return Promise.reject(new Error('closed'));
          clearTimeout(idle);
          if (!online) {
            online = peer.disconnected
              ? new Promise((res, rej) => { peer.once('open', res); setTimeout(() => rej(new Error('signaling')), 10000); peer.reconnect(); })
              : Promise.resolve();
          }
          return online.then(() => {
            const lc = peer.connect(receiverRelayId(sessionId), { reliable: true, serialization: 'raw', metadata: { lane: token } });
            enhanceIce(lc.peerConnection, { relayDelayMs: 0 });
            return whenOpen(lc, 20000).then(wrapConnection);
          }).finally(() => {
            clearTimeout(idle);
            idle = setTimeout(() => { online = null; if (!peer.destroyed) peer.disconnect(); }, 5000);
          });
        };
        resolve({ channel: ch, peer });
      };

      if (tryDirectFirst) {
        openAttempt({ directOnly: true, attemptTimeoutMs: Math.min(directTimeoutMs, timeoutMs) })
          .then(finish)
          .catch((err) => {
            if (settled || peer.destroyed) return;
            // Phase 1 could not connect directly: immediately try full STUN+TURN on the same socket.
            openAttempt({ directOnly: false, attemptTimeoutMs: Math.max(5000, timeoutMs - directTimeoutMs) })
              .then(finish)
              .catch(() => fail(err));
          });
      } else {
        openAttempt({ directOnly: false, attemptTimeoutMs: timeoutMs }).then(finish).catch(fail);
      }
    });
  });
}

// Fresh keys for each receiver page. (The preview build shares them with its simulated sender.)
export const receiverKeys = () => createIdentity();
