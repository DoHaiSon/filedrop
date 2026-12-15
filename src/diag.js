import { relayReport } from './ice.js';
// Connection details, for working out why two devices can't connect. Records what
// WebRTC does for the last few connections on this page: the ICE servers in use, the
// kinds of address each side offered, the ICE states and the path finally used.
// Nothing here leaves the page; the Copy button puts a plain-text summary on the clipboard.
import { connectionRoute } from './peer-route.js';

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
  const a = { role, at: Date.now(), servers, local: zero(), remote: zero(), states: [], route: null };
  attempts.unshift(a);
  if (attempts.length > 4) attempts.pop();
  emit();
  const push = (s) => { if (a.states.at(-1) !== s) { a.states.push(s); emit(); } };
  pc.addEventListener('icecandidate', (e) => {
    if (!e.candidate?.candidate) return;
    const k = kindOf(e.candidate);
    if (k in a.local) { a.local[k]++; emit(); }
  });
  const collect = async () => {
    try {
      const stats = await pc.getStats();
      const remote = zero();
      stats.forEach((r) => {
        if (r.type !== 'remote-candidate') return;
        const k = r.candidateType === 'host' && String(r.address || '').endsWith('.local') ? 'mdns' : r.candidateType;
        if (k in remote) remote[k]++;
      });
      a.remote = remote;
      a.route = await connectionRoute(pc);
    } catch { /* ignore */ }
    emit();
  };
  pc.addEventListener('iceconnectionstatechange', () => {
    push(pc.iceConnectionState);
    if (['connected', 'completed', 'failed'].includes(pc.iceConnectionState)) collect();
  });
  return a;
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
    `  path: ${a.route || 'none'}`,
  ].join('\n'))].join('\n');
}
