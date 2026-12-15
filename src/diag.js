import { relayReport } from './ice.js';
// Connection details, for working out why two devices can't connect. Records what
// WebRTC does for the last few connections on this page: the ICE servers in use, the
// kinds of address each side offered, the ICE states and the path finally used.
// Nothing here leaves the page; the Copy button puts a plain-text summary on the clipboard.
import { connectionInfo } from './peer-route.js';

const KINDS = ['host', 'mdns', 'srflx', 'prflx', 'relay'];
const attempts = [];
const listeners = new Set();
const emit = () => { for (const f of listeners) f(attempts); };

export function onDiag(fn) { listeners.add(fn); fn(attempts); return () => listeners.delete(fn); }
export function _resetDiag() { attempts.length = 0; listeners.clear(); }

function kindOf(c) {
  const type = c.type || /\btyp (\w+)/.exec(c.candidate || '')?.[1];
  const addr = c.address || (c.candidate || '').split(' ')[4] || '';
  return type === 'host' && addr.endsWith('.local') ? 'mdns' : type;
}

const zero = () => Object.fromEntries(KINDS.map((k) => [k, 0]));

export function track(pc, role) {
  if (!pc?.addEventListener) return null;
  const servers = { stun: 0, turn: 0, turns: 0 };
  try {
    for (const s of pc.getConfiguration?.().iceServers || []) for (const u of [].concat(s.urls)) {
      const scheme = String(u).split(':')[0];
      if (scheme in servers) servers[scheme]++;
    }
  } catch { /* ignore */ }
  const a = { role, at: Date.now(), servers, local: zero(), remote: zero(), states: [], route: null, proto: null, rtt: null, xfer: null };
  try { pc.__fdDiag = a; } catch { /* ignore */ }
  attempts.unshift(a);
  if (attempts.length > 4) attempts.pop();
  emit();
  const push = (s) => { if (a.states.at(-1) !== s) { a.states.push(s); emit(); } };
  pc.addEventListener('icecandidate', (e) => {
    if (!e.candidate?.candidate) return;
    const k = kindOf(e.candidate);
    if (k in a.local) { a.local[k]++; emit(); }
  });
  // The other device's addresses, counted as they arrive (in the offer or answer, or one
  // by one later), so they show even when the connection never gets going.
  const seen = new Set();
  const addRemote = (c) => {
    const line = typeof c === 'string' ? c : c?.candidate;
    if (!line || seen.has(line)) return;
    seen.add(line);
    const k = kindOf({ candidate: line });
    if (k in a.remote) { a.remote[k]++; emit(); }
  };
  const fromSdp = () => {
    const sdp = pc.remoteDescription?.sdp || '';
    for (const m of sdp.matchAll(/^a=(candidate:[^\r\n]+)/gm)) addRemote(m[1]);
  };
  if (typeof pc.addIceCandidate === 'function') {
    const add = pc.addIceCandidate.bind(pc);
    pc.addIceCandidate = (c, ...rest) => { try { addRemote(c); } catch { /* counting only */ } return add(c, ...rest); };
  }
  pc.addEventListener('signalingstatechange', fromSdp);
  const collect = async () => {
    try {
      fromSdp();
      const stats = await pc.getStats();
      const remote = zero();
      stats.forEach((r) => {
        if (r.type !== 'remote-candidate') return;
        const k = r.candidateType === 'host' && String(r.address || '').endsWith('.local') ? 'mdns' : r.candidateType;
        if (k in remote) remote[k]++;
      });
      for (const k of KINDS) a.remote[k] = Math.max(a.remote[k], remote[k]);
      const info = await connectionInfo(pc);
      if (info) { a.route = info.route; a.proto = info.proto; a.rtt = info.rtt; }
    } catch { /* ignore */ }
    emit();
  };
  pc.addEventListener('iceconnectionstatechange', () => {
    push(pc.iceConnectionState);
    if (['connected', 'completed', 'failed', 'disconnected'].includes(pc.iceConnectionState)) {
      collect();
    }
  });
  return a;
}

// Timing of a transfer on this device, so a slow send shows where the time goes:
// reading the file, encrypting, or waiting for the network.
export function noteTransfer(a, x) {
  if (!a) return;
  a.xfer = x;
  emit();
}

export function xferText(x) {
  if (!x?.chunks) return '';
  const per = (ms) => (ms / x.chunks).toFixed(1);
  const first = x.firstMs != null ? `first data ${x.firstMs} ms after accept, ` : '';
  return `${first}${x.chunks} chunks of ${Math.round(x.cs / 1024)} KB, ${x.mbps} Mb/s, per chunk read ${per(x.readMs)} ms, encrypt ${per(x.sealMs)} ms, network wait ${per(x.waitMs)} ms, resent ${x.resends}${x.lanes ? `, extra connections ${x.lanes}` : ''}`;
}

export function summary(list = attempts) {
  const fmt = (o) => KINDS.map((k) => `${k} ${o[k]}`).join(', ');
  const ua = globalThis.navigator?.userAgent || '';
  const relays = relayReport().map((r) => `${r.name} ${r.ok ? `ok ${r.ms} ms` : r.ok === false ? 'no answer' : 'not checked'}`).join(', ') || 'public PeerJS only';
  return [`File Drop connection details (${new Date().toISOString()})`, ua, `relays: ${relays}`, ...list.map((a, i) => [
    `#${i + 1} ${a.role}`,
    `  servers: STUN ${a.servers.stun}, TURN ${a.servers.turn}, TURNS ${a.servers.turns}`,
    `  this device offered: ${fmt(a.local)}`,
    `  other device offered: ${fmt(a.remote)}`,
    `  states: ${a.states.join(' > ') || 'none'}`,
    `  path: ${a.route || 'none'}${a.proto ? ` over ${a.proto}` : ''}${a.rtt != null ? `, round trip ${a.rtt} ms` : ''}`,
    ...(a.xfer ? [`  sending: ${xferText(a.xfer)}`] : []),
  ].join('\n'))].join('\n');
}
