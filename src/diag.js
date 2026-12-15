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

// Describe one candidate without giving its address away: its kind, IPv4 or IPv6, UDP or
// TCP, and for a private address only the network it sits in (192.168, 10, 172.x, link-local),
// so a log shows a virtual adapter or a second network without showing anyone's IP.
export function describeCandidate(c = {}) {
  const addr = String(c.address || c.ip || '');
  const type = c.candidateType || c.type || '?';
  const kind = type === 'host' && (!addr || addr.endsWith('.local')) ? 'mdns' : type;
  let fam = '';
  let net = '';
  if (addr.endsWith('.local') || !addr) fam = '';
  else if (addr.includes(':')) {
    fam = 'v6';
    const a = addr.toLowerCase();
    net = a.startsWith('fe80') ? 'link-local' : /^f[cd]/.test(a) ? 'ula' : 'global';
  } else {
    fam = 'v4';
    const [x, y] = addr.split('.').map(Number);
    net = x === 192 && y === 168 ? '192.168' : x === 10 ? '10.x' : x === 172 && y >= 16 && y <= 31 ? `172.${y}` : x === 169 && y === 254 ? 'link-local' : x === 100 && y >= 64 && y <= 127 ? 'cgnat' : 'public';
  }
  const proto = String(c.protocol || '').toLowerCase();
  return [kind, fam, kind === 'relay' || kind === 'srflx' ? '' : net, proto].filter(Boolean).join(' ');
}

export function pairText(p) {
  const tries = p.sent != null ? `, checks sent ${p.sent} answered ${p.recv ?? 0}, checks received ${p.got ?? 0}` : '';
  return `${p.local} > ${p.remote}: ${p.state}${p.nominated ? ', in use' : ''}${tries}`;
}

function readPairs(stats) {
  const cand = new Map();
  const pairs = [];
  stats.forEach((r) => {
    if (r.type === 'local-candidate' || r.type === 'remote-candidate') cand.set(r.id, r);
    else if (r.type === 'candidate-pair') pairs.push(r);
  });
  const rank = (p) => (p.local.startsWith('relay') || p.remote.startsWith('relay') ? 1 : 0);
  return pairs.map((r) => ({
    local: describeCandidate(cand.get(r.localCandidateId)),
    remote: describeCandidate(cand.get(r.remoteCandidateId)),
    state: r.state || '?',
    nominated: !!(r.nominated && r.state === 'succeeded'),
    sent: r.requestsSent,
    recv: r.responsesReceived,
    got: r.requestsReceived,
  })).sort((a, b) => rank(a) - rank(b)).slice(0, 12);
}

export function track(pc, role) {
  if (!pc?.addEventListener) return null;
  const servers = { stun: 0, turn: 0, turns: 0 };
  try {
    for (const s of pc.getConfiguration?.().iceServers || []) for (const u of [].concat(s.urls)) {
      const scheme = String(u).split(':')[0];
      if (scheme in servers) servers[scheme]++;
    }
  } catch { /* ignore */ }
  const a = { role, at: Date.now(), servers, local: zero(), remote: zero(), states: [], route: null, proto: null, rtt: null, xfer: null, pairs: [] };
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
      a.pairs = readPairs(stats);
      const info = await connectionInfo(pc);
      if (info) { a.route = info.route; a.proto = info.proto; a.rtt = info.rtt; }
    } catch { /* ignore */ }
    emit();
  };
  pc.addEventListener('iceconnectionstatechange', () => {
    push(pc.iceConnectionState);
    if (['connected', 'completed', 'failed', 'disconnected'].includes(pc.iceConnectionState)) {
      collect();
      // Other pairs keep being checked for a while after the first one works, so look
      // again later to see how the same-network pairs ended up.
      setTimeout(() => { if (pc.connectionState !== 'closed') collect(); }, 12000);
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
  return `${first}${x.chunks} chunks of ${Math.round(x.cs / 1024)} KB, ${x.mbps} Mb/s, per chunk read ${per(x.readMs)} ms, encrypt ${per(x.sealMs)} ms, network wait ${per(x.waitMs)} ms, resent ${x.resends}`;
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
    ...(a.pairs?.length ? ['  pairs tried (this device > other device):', ...a.pairs.map((p) => `    ${pairText(p)}`)] : []),
    ...(a.xfer ? [`  sending: ${xferText(a.xfer)}`] : []),
  ].join('\n'))].join('\n');
}
